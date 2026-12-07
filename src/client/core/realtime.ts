// Announcement subscriptions adapted from inertiaui/notifications (js/realtime.ts), MIT, © Protone
// Media B.V.
import type { AnnouncementMessage, RealtimeMessage } from '../../wire.js'
import { isAppliedAction } from './inbox_reducers.js'
import {
  catchUpBeforeLive,
  refreshAfterLoss,
  setInboxRealtime,
  type InboxApi,
} from './inbox_store.js'

/** What the inbox needs from a realtime transport. Transmit has a shipped adapter; any pub/sub client fits. */
export interface RealtimeAdapter {
  /**
   * Starts listening on a channel; the returned function stops it.
   * `onReady` should be called once the server confirmed the subscription:
   * the catch-up refresh waits for it.
   */
  subscribe(
    channel: string,
    onMessage: (msg: RealtimeMessage) => void,
    onReady?: () => void
  ): () => void
  /** This client's id, sent along with actions so the server skips the echo. */
  uid(): string | null
  /**
   * Called after the connection came back, when messages may have been
   * lost, once the channels are subscribed again.
   */
  onReconnect?(listener: () => void): () => void
  /**
   * Called with `false` when the connection drops and `true` when it is
   * back. A transport can stay down for good, so the client polls the
   * counts meanwhile.
   */
  onStatus?(listener: (up: boolean) => void): () => void
}

export interface TransmitSubscriptionLike {
  /** Transmit's `create()` resolves even when refused or failed; only this flag tells. */
  readonly isCreated?: boolean
  create(): Promise<void>
  /** Sends the subscription again; Transmit does it on reconnect without telling when it is done. */
  forceCreate?(): Promise<void>
  delete(): Promise<void>
  onMessage<T>(cb: (m: T) => void): () => void
}

/** The part of `@adonisjs/transmit-client`'s `Transmit` this adapter uses; the app passes its own instance. */
export interface TransmitLike {
  readonly uid: string
  subscription(channel: string): TransmitSubscriptionLike
  on(event: 'connected' | 'reconnecting', cb: () => void): void
  off?(event: 'connected' | 'reconnecting', cb: () => void): void
}

const LOG_PREFIX = '[adonis-inertia-notifications]'

/** Changes that only ever come for one item, never from a bulk or batch request. */
const PER_ITEM_ACTIONS = new Set(['complete', 'update', 'retract'])

/** Pausing and resuming change the user: no item, the end in the counts. */
const USER_ACTIONS = new Set(['pause', 'resume'])

const isTime = (value: unknown) => typeof value === 'string' && !Number.isNaN(Date.parse(value))

function isCounts(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const c = value as Record<string, unknown>
  // Absent (pausing off, older server), `null` (not paused) or a time.
  const pausedUntil = c.pausedUntil === undefined || c.pausedUntil === null || isTime(c.pausedUntil)
  return typeof c.unread === 'number' && typeof c.unseen === 'number' && pausedUntil
}

/**
 * Payloads come from the network or other tabs, possibly of another build:
 * anything this build cannot apply is dropped rather than fed to the store.
 */
export function isRealtimeMessage(value: unknown): value is RealtimeMessage {
  if (typeof value !== 'object' || value === null) return false
  const m = value as Record<string, unknown>
  if (!isCounts(m.counts)) return false
  if (m.event === 'arrived') {
    // `replaces` naming the arriving id would remove the new item with the old one.
    return (
      typeof m.id === 'string' &&
      (m.replaces === undefined || (typeof m.replaces === 'string' && m.replaces !== m.id)) &&
      (m.quiet === undefined || typeof m.quiet === 'boolean')
    )
  }
  if (m.event !== 'changed' || typeof m.change !== 'object' || m.change === null) return false
  const change = m.change as Record<string, unknown>
  if (typeof change.action !== 'string') return false
  if (USER_ACTIONS.has(change.action)) return Array.isArray(change.ids) && change.ids.length === 0
  if (!isAppliedAction(change.action)) return false
  if (!Array.isArray(change.ids) || !change.ids.every((id) => typeof id === 'string')) return false
  // Muting changes a group: empty `ids`, and the group must be named.
  const byGroup = change.action === 'mute' || change.action === 'unmute'
  if (byGroup) return typeof change.group === 'string' && change.group !== ''
  // Bulk and batch actions may change nothing; the others name their item.
  if (change.ids.length === 0 && PER_ITEM_ACTIONS.has(change.action)) return false
  if (change.group !== undefined && typeof change.group !== 'string') return false
  if (change.action === 'snooze') {
    return isTime(change.until)
  }
  return true
}

const ANNOUNCEMENT_ACTIONS = new Set(['published', 'updated', 'withdrawn'])

/**
 * What the announcement channels carry: an id and what happened to it. With
 * no counts, `isRealtimeMessage` refuses it, so an older client drops it.
 */
export function isAnnouncementMessage(value: unknown): value is AnnouncementMessage {
  if (typeof value !== 'object' || value === null) return false
  const m = value as Record<string, unknown>
  return (
    m.event === 'announcement' &&
    typeof m.id === 'string' &&
    m.id !== '' &&
    typeof m.action === 'string' &&
    ANNOUNCEMENT_ACTIONS.has(m.action)
  )
}

interface ChannelEntry {
  handlers: Set<(msg: RealtimeMessage) => void>
  /** Ready callbacks of handlers waiting for a live subscription. */
  waiting: Map<(msg: RealtimeMessage) => void, () => void>
  /** Create/delete calls run one after the other per channel. */
  tail: Promise<void>
  /** The subscription with our message listener, `null` when none. */
  sub: TransmitSubscriptionLike | null
  detach: (() => void) | null
  /** The server confirmed the subscription. */
  live: boolean
  /** A refusal was logged already; retries stay quiet. */
  warned: boolean
}

/**
 * Adapts a Transmit client.
 *
 * Transmit drops a subscription once deleted, and `delete()` does nothing
 * while `create()` is pending. So the adapter serializes create/delete per
 * channel and deletes only if no handler is left by then, which keeps a
 * quick A -> B -> A switch subscribed.
 *
 * Transmit only re-creates subscriptions that once succeeded, so one the
 * server refused is retried on every `connected`.
 *
 * The client may come lazily (a promise, or a factory returning one). A
 * factory is called once, on the first `subscribe`, so a logged-out page
 * opens no connection. Until it resolves `uid()` is `null`.
 *
 * A failing factory (usually a chunk that did not download) is called again
 * after 5s and 30s while something is subscribed, then waits for the next
 * `subscribe`. A rejected promise leaves the adapter inert.
 */
export type TransmitSource = TransmitLike | Promise<TransmitLike> | (() => Promise<TransmitLike>)

/** @internal Timers are injectable so tests do not wait for real seconds. */
export interface TransmitAdapterTimers {
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}

const RETRY_DELAYS = [5000, 30000]

export function transmitAdapter(
  source: TransmitSource,
  timers: TransmitAdapterTimers = {}
): RealtimeAdapter {
  const setTimer = timers.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = timers.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>))
  let retries = 0
  let retryTimer: unknown = null
  const entries = new Map<string, ChannelEntry>()
  let transmit: TransmitLike | null = null
  let loading: Promise<TransmitLike | null> | null = null
  // Reconnect listeners registered before anything loaded the client.
  const awaiting = new Set<(t: TransmitLike) => void>()
  // Settles once the live channels are subscribed again after a reconnect.
  let resubscribed: Promise<void> = Promise.resolve()

  // Starts optimistic so the first `connected` is not taken for a recovery.
  let up = true
  const statusListeners = new Set<(up: boolean) => void>()
  function reportStatus(next: boolean) {
    // Transmit repeats `reconnecting` on every failed attempt.
    if (next === up) return
    up = next
    for (const fn of [...statusListeners]) fn(next)
  }

  function adopt(instance: TransmitLike) {
    transmit = instance
    instance.on('reconnecting', () => reportStatus(false))
    instance.on('connected', () => {
      if (!up) resubscribed = resubscribe()
      reportStatus(true)
      for (const [channel, entry] of entries) {
        if (entry.handlers.size > 0 && entry.sub !== null && !entry.live) {
          schedule(channel, entry, () => ensure(channel, entry))
        }
      }
    })
    // After our `connected` listener, so theirs sees `resubscribed` set.
    for (const attach of awaiting) attach(instance)
    awaiting.clear()
    return instance
  }

  /**
   * Transmit re-sends each subscription after `connected`, with no way to
   * know when it is done; a refresh before that can miss a message. So the
   * adapter sends them again itself and waits.
   */
  function resubscribe(): Promise<void> {
    const runs: Promise<void>[] = []
    for (const [channel, entry] of entries) {
      const sub = entry.sub
      if (entry.handlers.size === 0 || !entry.live || !sub?.forceCreate) continue
      runs.push(schedule(channel, entry, () => sub.forceCreate!()))
    }
    return Promise.all(runs).then(() => {})
  }

  function load(): Promise<TransmitLike | null> {
    if (loading) return loading
    // Inside a `then`, so a factory that throws synchronously is a failed load.
    const attempt = Promise.resolve()
      .then(() => (typeof source === 'function' ? source() : source))
      .then(adopt, (error) => {
        console.error(`${LOG_PREFIX} could not load the Transmit client`, error)
        if (typeof source === 'function') {
          if (loading === attempt) loading = null
          retryLater()
        }
        return null
      })
    loading = attempt
    return attempt
  }

  function retryLater() {
    if (retryTimer !== null) return
    if (retries >= RETRY_DELAYS.length) {
      // Out of attempts and no connection to say so: report down, so the client polls.
      return reportStatus(false)
    }
    retryTimer = setTimer(() => {
      retryTimer = null
      for (const [channel, entry] of entries) {
        if (entry.handlers.size > 0 && !entry.live) {
          schedule(channel, entry, () => ensure(channel, entry))
        }
      }
    }, RETRY_DELAYS[retries++])
  }

  if (typeof source === 'object' && !('then' in source)) adopt(source)
  // Handle a promise's rejection here, or it surfaces unhandled on a page that never subscribes.
  else if (typeof source === 'object') void load()

  function schedule(channel: string, entry: ChannelEntry, op: () => Promise<void>): Promise<void> {
    // Log an error and keep the queue running.
    const run = entry.tail.then(op).catch((error) => {
      console.error(`${LOG_PREFIX} realtime operation failed on "${channel}"`, error)
    })
    entry.tail = run
    void run.then(() => {
      // Forget idle channels unless something was queued meanwhile.
      if (entry.tail === run && entry.handlers.size === 0 && entry.sub === null) {
        entries.delete(channel)
      }
    })
    return run
  }

  function flush(entry: ChannelEntry) {
    const callbacks = [...entry.waiting.values()]
    entry.waiting.clear()
    for (const fn of callbacks) {
      try {
        fn()
      } catch (error) {
        console.error(error)
      }
    }
  }

  async function ensure(channel: string, entry: ChannelEntry) {
    if (entry.handlers.size === 0) return
    if (entry.live) return flush(entry)

    const t = transmit ?? (await load())
    if (!t || entry.handlers.size === 0) return

    let sub = entry.sub
    let detach: (() => void) | null = null
    if (sub === null) {
      sub = t.subscription(channel)
      detach = sub.onMessage<unknown>((payload) => {
        for (const fn of [...entry.handlers]) fn(payload as RealtimeMessage)
      })
    }
    try {
      await sub.create()
    } catch (error) {
      // A retry that throws keeps its subscription for the next connection.
      if (!detach) return
      detach()
      console.error(`${LOG_PREFIX} could not subscribe to "${channel}"`, error)
      return
    }
    if (detach) {
      entry.sub = sub
      entry.detach = detach
    }
    // The last subscriber left while the request was out (e.g. the user
    // changed and the server refused the old channel): nothing to report.
    // The release queued behind this lets go of it.
    if (entry.handlers.size === 0) return
    if (sub.isCreated === false) {
      // Kept with its listener for the retry on the next connection.
      if (!entry.warned) {
        entry.warned = true
        console.error(
          `${LOG_PREFIX} the server refused or failed the subscription to "${channel}"; retrying on the next connection`
        )
      }
      return
    }
    entry.live = true
    flush(entry)
  }

  async function release(entry: ChannelEntry) {
    if (entry.handlers.size > 0 || entry.sub === null) return
    const sub = entry.sub
    entry.detach?.()
    entry.sub = null
    entry.detach = null
    entry.live = false
    try {
      await sub.delete()
    } catch {
      // The server drops it with the connection anyway.
    }
  }

  return {
    uid: () => transmit?.uid ?? null,

    subscribe(channel, onMessage, onReady) {
      let entry = entries.get(channel)
      if (!entry) {
        entry = {
          handlers: new Set(),
          waiting: new Map(),
          tail: Promise.resolve(),
          sub: null,
          detach: null,
          live: false,
          warned: false,
        }
        entries.set(channel, entry)
      }
      const current = entry
      // Wrapped so the same callback can be subscribed twice.
      const handler = (msg: RealtimeMessage) => onMessage(msg)
      current.handlers.add(handler)
      if (onReady) current.waiting.set(handler, onReady)
      // A new subscription is a fresh reason to retry a client that gave up.
      if (transmit === null && retryTimer === null) retries = 0
      schedule(channel, current, () => ensure(channel, current))

      let active = true
      return () => {
        if (!active) return
        active = false
        current.handlers.delete(handler)
        current.waiting.delete(handler)
        if (current.handlers.size === 0) schedule(channel, current, () => release(current))
        if (retryTimer !== null && ![...entries.values()].some((e) => e.handlers.size > 0)) {
          clearTimer(retryTimer)
          retryTimer = null
        }
      }
    },

    onReconnect(listener) {
      // `connected` also fires on the first connection; only one after
      // `reconnecting` means messages may have been missed.
      let lost = false
      let active = true
      const onLost = () => {
        lost = true
      }
      const onConnected = () => {
        if (!active || !lost) return
        lost = false
        void resubscribed.then(() => {
          if (active) listener()
        })
      }
      let attached: TransmitLike | null = null
      const attach = (t: TransmitLike | null) => {
        if (!t || !active) return
        attached = t
        t.on('reconnecting', onLost)
        t.on('connected', onConnected)
      }
      if (transmit) attach(transmit)
      else awaiting.add(attach)
      return () => {
        if (!active) return
        active = false
        awaiting.delete(attach)
        attached?.off?.('reconnecting', onLost)
        attached?.off?.('connected', onConnected)
      }
    },

    onStatus(listener) {
      statusListeners.add(listener)
      if (!up) listener(false)
      return () => {
        statusListeners.delete(listener)
      }
    },
  }
}

export interface ConnectRealtimeOptions {
  /** Called each time a channel subscription is confirmed live. */
  onLive?: () => void
}

/**
 * Keeps the inbox subscribed to its channel, which changes with the user,
 * and to the announcement channels the shared prop names, whose messages go
 * to `inbox.receiveAnnouncement`. Messages missed while disconnected are
 * not refetched: the reconnect's counts and the next page's revision catch up.
 */
export function connectRealtime(
  inbox: InboxApi,
  adapter: RealtimeAdapter,
  opts: ConnectRealtimeOptions = {}
): () => void {
  let channel: string | null = null
  let unsubscribe: (() => void) | null = null
  let disposed = false
  // Announcement channels with their unsubscribe; only those the prop names.
  const shared = new Map<string, () => void>()

  function syncAnnouncements() {
    const wanted = new Set(disposed ? [] : inbox.store.getSnapshot().announcementChannels)
    for (const [name, off] of [...shared]) {
      if (wanted.has(name)) continue
      shared.delete(name)
      off()
    }
    for (const name of wanted) {
      if (shared.has(name)) continue
      // Drops messages in flight from a subscription already let go of.
      let live = true
      try {
        const off = adapter.subscribe(name, (msg: unknown) => {
          if (live && isAnnouncementMessage(msg)) void inbox.receiveAnnouncement(msg)
        })
        shared.set(name, () => {
          live = false
          off()
        })
      } catch (error) {
        // Recorded, so a failure is not retried on every store update.
        shared.set(name, () => {})
        console.error(`${LOG_PREFIX} could not subscribe to "${name}"`, error)
      }
    }
  }

  function drop() {
    const off = unsubscribe
    unsubscribe = null
    setInboxRealtime(inbox, false)
    off?.()
  }

  function sync() {
    syncOwner()
    syncAnnouncements()
  }

  function syncOwner() {
    const next = inbox.store.getSnapshot().channel
    if (next === channel) return
    drop()
    // Recorded even on failure, so it is not retried on every store update.
    channel = next
    if (next === null) return
    // Messages in flight from an old subscription must not reach the store.
    let live = true
    try {
      const off = adapter.subscribe(
        next,
        (msg) => {
          if (live && isRealtimeMessage(msg)) void inbox.receive(msg, 'realtime')
        },
        () => {
          if (!live) return
          catchUpBeforeLive(inbox)
          setInboxRealtime(inbox, true)
          opts.onLive?.()
        }
      )
      unsubscribe = () => {
        live = false
        off()
      }
    } catch (error) {
      console.error(`${LOG_PREFIX} could not subscribe to "${next}"`, error)
    }
  }

  const offStore = inbox.store.subscribe(sync)
  // Messages may have been lost during the disconnect: reload the lists.
  const offReconnect = adapter.onReconnect?.(() => {
    if (unsubscribe !== null) setInboxRealtime(inbox, true)
    void refreshAfterLoss(inbox)
  })
  const offStatus = adapter.onStatus?.((up) => {
    if (!up) setInboxRealtime(inbox, false)
  })
  sync()

  return () => {
    if (disposed) return
    disposed = true
    offStore()
    offReconnect?.()
    offStatus?.()
    drop()
    syncAnnouncements()
    channel = null
  }
}

/**
 * Fallback without realtime: refreshes the counts every `ms` while the page
 * is visible (the list follows the shared prop revision on each visit). A
 * tab hidden for `ms` or more refreshes at once when shown. Does nothing
 * without a document (SSR).
 */
export function startPolling(inbox: InboxApi, ms: number): () => void {
  if (!(ms > 0)) throw new RangeError(`${LOG_PREFIX} polling interval must be positive`)
  if (typeof document === 'undefined') return () => {}

  let timer: ReturnType<typeof setInterval> | null = null
  let hiddenSince: number | null = null
  let disposed = false

  const poll = () => void inbox.refresh({ list: false })
  const stop = () => {
    if (timer !== null) clearInterval(timer)
    timer = null
  }

  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      if (hiddenSince !== null && Date.now() - hiddenSince >= ms) poll()
      hiddenSince = null
      if (timer === null) timer = setInterval(poll, ms)
      return
    }
    hiddenSince ??= Date.now()
    stop()
  }

  document.addEventListener('visibilitychange', onVisibility)
  onVisibility()

  return () => {
    if (disposed) return
    disposed = true
    document.removeEventListener('visibilitychange', onVisibility)
    stop()
  }
}

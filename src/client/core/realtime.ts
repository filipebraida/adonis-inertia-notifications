// Announcement subscriptions adapted from inertiaui/notifications (js/realtime.ts), MIT, © Protone
// Media B.V.
import type { AnnouncementMessage, RealtimeMessage } from '../../wire.js'
import { isAppliedAction } from './inbox_reducers.js'
import {
  catchUpBeforeLive,
  refreshAfterLoss,
  setInboxRealtime,
  type InboxCountsApi,
} from './inbox_counts.js'
import type { InboxItemsApi } from './inbox_items.js'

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
   * Called when realtime is back after being down (see `onStatus`), when
   * messages may have been lost, once every channel is subscribed again.
   */
  onReconnect?(listener: () => void): () => void
  /**
   * Called with `false` when the connection drops or a channel cannot be
   * subscribed, and `true` when all is back. A transport can stay down for
   * good, so the client polls the counts meanwhile.
   */
  onStatus?(listener: (up: boolean) => void): () => void
}

export interface TransmitSubscriptionLike {
  /** Transmit's `create()` resolves even when refused or failed; only this flag tells. */
  readonly isCreated?: boolean
  /** Likewise for `delete()`. */
  readonly isDeleted?: boolean
  create(): Promise<void>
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
  /** The server refused or failed it: realtime is down until a retry takes. */
  failed: boolean
  /** Confirmed before a reconnect: to delete and create again before trusting it. */
  stale: boolean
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
 * Transmit's own re-subscription after a reconnect says nothing when it
 * fails, so the adapter deletes and creates each subscription again and
 * reads the result. A subscription the server refused or failed reports
 * the adapter down, so the client polls, and is retried after 5s, 30s,
 * then every minute, and on every `connected`.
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
const CHANNEL_RETRY_DELAYS = [5000, 30000, 60000]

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
  // The channels are subscribed again after a reconnect, one run at a time.
  let recovering = 0
  let channelTimer: unknown = null
  let channelRetries = 0

  // The transport. Starts optimistic so the first `connected` is not taken for a recovery.
  let connected = true
  // The client could not be loaded and the retries ran out.
  let gaveUp = false
  let up = true
  const statusListeners = new Set<(up: boolean) => void>()
  const reconnectListeners = new Set<() => void>()

  const wanted = (entry: ChannelEntry) => entry.handlers.size > 0
  const anyFailed = () => [...entries.values()].some((e) => wanted(e) && e.failed)

  /** Reports the status when it changed; back up after being down is a reconnect. */
  function update() {
    const next = connected && !gaveUp && recovering === 0 && !anyFailed()
    planChannelRetry()
    if (next === up) return
    up = next
    for (const fn of [...statusListeners]) fn(next)
    if (next) for (const fn of [...reconnectListeners]) fn()
  }

  function planChannelRetry() {
    if (!connected || !anyFailed()) {
      if (channelTimer !== null) clearTimer(channelTimer)
      channelTimer = null
      if (!anyFailed()) channelRetries = 0
      return
    }
    if (channelTimer !== null) return
    const ms = CHANNEL_RETRY_DELAYS[Math.min(channelRetries++, CHANNEL_RETRY_DELAYS.length - 1)]
    channelTimer = setTimer(() => {
      channelTimer = null
      for (const [channel, entry] of entries) {
        if (wanted(entry) && entry.failed) schedule(channel, entry, () => ensure(channel, entry))
      }
    }, ms)
  }

  function adopt(instance: TransmitLike) {
    transmit = instance
    gaveUp = false
    instance.on('reconnecting', () => {
      connected = false
      update()
    })
    instance.on('connected', () => {
      const recovered = !connected
      connected = true
      const runs: Promise<void>[] = []
      for (const [channel, entry] of entries) {
        if (!wanted(entry)) continue
        if (entry.live && recovered) entry.stale = true
        // The live ones after a loss, and the ones the server refused or failed.
        if (entry.stale || entry.failed || (entry.sub !== null && !entry.live)) {
          entry.live = false
          runs.push(schedule(channel, entry, () => ensure(channel, entry)))
        }
      }
      if (!recovered || runs.length === 0) return update()
      // Down until the channels are back: a refresh before could miss a message.
      recovering++
      void Promise.all(runs).then(() => {
        recovering--
        update()
      })
    })
    update()
    return instance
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
      gaveUp = true
      return update()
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

  function fail(channel: string, entry: ChannelEntry, error?: unknown) {
    entry.failed = true
    if (!entry.warned) {
      entry.warned = true
      console.error(
        `${LOG_PREFIX} the server refused or failed the subscription to "${channel}"; retrying`,
        ...(error === undefined ? [] : [error])
      )
    }
    update()
  }

  async function ensure(channel: string, entry: ChannelEntry) {
    if (!wanted(entry)) return
    if (entry.live) return flush(entry)

    const t = transmit ?? (await load())
    if (!t || !wanted(entry)) return

    // Transmit would keep the old one as created whether or not the server
    // still has it: delete it first, then create it anew.
    const old = entry.stale ? entry.sub : null
    if (old) {
      try {
        await old.delete()
      } catch {
        // Told by the flags below.
      }
      if (!(old.isDeleted ?? old.isCreated !== true)) return fail(channel, entry)
      entry.detach?.()
      entry.sub = null
      entry.detach = null
      if (!wanted(entry)) return
    }
    entry.stale = false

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
      // A retry that throws keeps its subscription for the next try.
      detach?.()
      if (wanted(entry)) fail(channel, entry, error)
      return
    }
    if (detach) {
      entry.sub = sub
      entry.detach = detach
    }
    // The last subscriber left while the request was out (e.g. the user
    // changed and the server refused the old channel): nothing to report.
    // The release queued behind this lets go of it.
    if (!wanted(entry)) return
    // Kept with its listener for the retry.
    if (sub.isCreated === false) return fail(channel, entry)
    entry.live = true
    entry.failed = false
    entry.warned = false
    flush(entry)
    update()
  }

  async function release(entry: ChannelEntry) {
    if (wanted(entry) || entry.sub === null) return
    const sub = entry.sub
    entry.detach?.()
    entry.sub = null
    entry.detach = null
    entry.live = false
    entry.failed = false
    entry.stale = false
    update()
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
          failed: false,
          stale: false,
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
        if (current.handlers.size === 0) {
          schedule(channel, current, () => release(current))
          // A refused channel nobody wants no longer holds realtime down.
          update()
        }
        if (retryTimer !== null && ![...entries.values()].some((e) => e.handlers.size > 0)) {
          clearTimer(retryTimer)
          retryTimer = null
        }
      }
    },

    onReconnect(listener) {
      // Wrapped so the same listener can be added twice.
      const fn = () => listener()
      reconnectListeners.add(fn)
      return () => {
        reconnectListeners.delete(fn)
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
  inbox: InboxCountsApi & Pick<InboxItemsApi, 'receiveAnnouncement'>,
  adapter: RealtimeAdapter,
  opts: ConnectRealtimeOptions = {}
): () => void {
  let channel: string | null = null
  let unsubscribe: (() => void) | null = null
  // The server confirmed the owner channel's current subscription.
  let ownerLive = false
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
    ownerLive = false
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
          ownerLive = true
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
    if (unsubscribe !== null && ownerLive) setInboxRealtime(inbox, true)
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
export function startPolling(inbox: InboxCountsApi, ms: number): () => void {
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

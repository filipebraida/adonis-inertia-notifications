// Announcement subscriptions adapted from inertiaui/notifications (js/realtime.ts), MIT, © Protone Media B.V.
import type { AnnouncementMessage, RealtimeMessage } from '../../wire.js'
import { isAppliedAction } from './inbox_reducers.js'
import {
  catchUpBeforeLive,
  refreshAfterLoss,
  setInboxRealtime,
  type InboxApi,
} from './inbox_store.js'

/**
 * What the inbox needs from a realtime transport. Transmit is the one the
 * package ships an adapter for, but any pub/sub client fits.
 */
export interface RealtimeAdapter {
  /**
   * Starts listening on a channel; the returned function stops it.
   * `onReady` is called once the server confirmed the subscription, when
   * nothing published from then on can be missed. Adapters should call it:
   * the catch-up refresh waits for it, and without it there is none.
   */
  subscribe(
    channel: string,
    onMessage: (msg: RealtimeMessage) => void,
    onReady?: () => void
  ): () => void
  /** This client's id, sent along with actions so the server skips the echo. */
  uid(): string | null
  /** Called after the connection came back, when messages may have been lost. */
  onReconnect?(listener: () => void): () => void
  /**
   * Called with `false` when the connection drops and `true` when it is
   * back. A transport can stay down for good (a proxy answering the stream
   * with an error stops the browser from retrying), so the client polls
   * the counts in the meantime.
   */
  onStatus?(listener: (up: boolean) => void): () => void
}

export interface TransmitSubscriptionLike {
  /**
   * Transmit's `create()` resolves even when the server refused or the
   * request failed; only this flag tells. Optional for older clients.
   */
  readonly isCreated?: boolean
  create(): Promise<void>
  delete(): Promise<void>
  onMessage<T>(cb: (m: T) => void): () => void
}

/**
 * The part of `Transmit` from `@adonisjs/transmit-client` this adapter
 * uses. Structural, so the client bundle never imports the package: the
 * app passes its own instance.
 */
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
  // `pausedUntil` is absent (pausing off, or an older server), `null` (not
  // paused) or a time the client can set a timer for.
  const pausedUntil = c.pausedUntil === undefined || c.pausedUntil === null || isTime(c.pausedUntil)
  return typeof c.unread === 'number' && typeof c.unseen === 'number' && pausedUntil
}

/**
 * Payloads come from the network or from other tabs, possibly running an
 * older or newer build: anything that does not look like a message this
 * build can apply (an unknown action, ids that are not strings) is dropped
 * rather than fed to the store, where it would throw.
 */
export function isRealtimeMessage(value: unknown): value is RealtimeMessage {
  if (typeof value !== 'object' || value === null) return false
  const m = value as Record<string, unknown>
  if (!isCounts(m.counts)) return false
  if (m.event === 'arrived') {
    // `replaces` naming the arriving id itself would take the new item out
    // with the old one. `quiet` may be any boolean; only `true` is quiet.
    return (
      typeof m.id === 'string' &&
      (m.replaces === undefined || (typeof m.replaces === 'string' && m.replaces !== m.id)) &&
      (m.quiet === undefined || typeof m.quiet === 'boolean')
    )
  }
  if (m.event !== 'changed' || typeof m.change !== 'object' || m.change === null) return false
  const change = m.change as Record<string, unknown>
  if (typeof change.action !== 'string') return false
  // The store applies nothing to items for these, only their counts.
  if (USER_ACTIONS.has(change.action)) return Array.isArray(change.ids) && change.ids.length === 0
  if (!isAppliedAction(change.action)) return false
  if (!Array.isArray(change.ids) || !change.ids.every((id) => typeof id === 'string')) return false
  // Muting changes a group: its `ids` are empty and its group must be named,
  // or the store would apply a change to nothing it can find. Every other
  // change names the items it changed.
  const byGroup = change.action === 'mute' || change.action === 'unmute'
  if (byGroup) return typeof change.group === 'string' && change.group !== ''
  // A change of nothing is legitimate for the actions a bulk or batch
  // request makes (a "mark all" that found no row); the others name the
  // one item they changed.
  if (change.ids.length === 0 && PER_ITEM_ACTIONS.has(change.action)) return false
  if (change.group !== undefined && typeof change.group !== 'string') return false
  // A snooze without its time is not one the store can apply.
  if (change.action === 'snooze') {
    return isTime(change.until)
  }
  return true
}

const ANNOUNCEMENT_ACTIONS = new Set(['published', 'updated', 'withdrawn'])

/**
 * What the announcement channels carry (Stage 7): an id and what happened
 * to it, nothing else. Carrying no counts, it is never a message of the
 * inbox (`isRealtimeMessage` refuses it, so an older client drops it).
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
  /** Ready callbacks of the handlers still waiting for a live subscription. */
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
 * Transmit keeps one subscription object per channel and drops it once
 * deleted, and `delete()` does nothing while `create()` is pending. So the
 * adapter serializes create/delete per channel and only deletes when no
 * handler is left by the time the delete would run: a quick A → B → A
 * switch keeps A subscribed instead of deleting it under the new handler.
 *
 * Transmit only re-creates subscriptions that once succeeded when its
 * connection comes back. One the server refused (or that failed on the
 * network) would stay dead, so the adapter retries it on every
 * `connected` until it goes through.
 *
 * The client may come lazily (a promise, or a factory returning one, for
 * apps that load Transmit on demand). A factory is called once, on the
 * first `subscribe`, never by `onReconnect` or `uid()`: a page without a
 * channel (logged out) opens no connection. Until it resolves
 * `uid()` is `null`, and listeners attach when it does.
 *
 * A factory that fails (a chunk that did not download, usually) is called
 * again after 5s and then 30s while something is still subscribed: nothing
 * else would retry it, since there is no connection to come back and the
 * channel rarely changes. After that it waits for the next `subscribe`. A
 * promise that rejects cannot be asked again and leaves the adapter inert.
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

  // Whether the connection is believed to be up. Starts optimistic: the
  // first `connected` of a healthy client must not look like a recovery.
  let up = true
  const statusListeners = new Set<(up: boolean) => void>()
  function reportStatus(next: boolean) {
    // Transmit repeats `reconnecting` on every failed attempt; only the
    // change of state is reported.
    if (next === up) return
    up = next
    for (const fn of [...statusListeners]) fn(next)
  }

  // Status listeners attach here, once, whichever way the instance came.
  function adopt(instance: TransmitLike) {
    transmit = instance
    instance.on('reconnecting', () => reportStatus(false))
    for (const attach of awaiting) attach(instance)
    awaiting.clear()
    // Registered once for the adapter's lifetime, like the Transmit client.
    instance.on('connected', () => {
      reportStatus(true)
      for (const [channel, entry] of entries) {
        if (entry.handlers.size > 0 && entry.sub !== null && !entry.live) {
          schedule(channel, entry, () => ensure(channel, entry))
        }
      }
    })
    return instance
  }

  function load(): Promise<TransmitLike | null> {
    if (loading) return loading
    // Inside a `then`, so a factory that throws synchronously is a failed
    // load like any other instead of an exception in the channel queue.
    const attempt = Promise.resolve()
      .then(() => (typeof source === 'function' ? source() : source))
      .then(adopt, (error) => {
        console.error(`${LOG_PREFIX} could not load the Transmit client`, error)
        if (typeof source === 'function') {
          // Forgotten, so the next attempt calls the factory again.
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
      // Out of attempts: there is no connection, and nothing will say so.
      // Reported as down, so the client falls back to polling.
      return reportStatus(false)
    }
    retryTimer = setTimer(() => {
      retryTimer = null
      // Whoever is still subscribed gets another go; `ensure` loads again.
      for (const [channel, entry] of entries) {
        if (entry.handlers.size > 0 && !entry.live) {
          schedule(channel, entry, () => ensure(channel, entry))
        }
      }
    }, RETRY_DELAYS[retries++])
  }

  if (typeof source === 'object' && !('then' in source)) adopt(source)
  // A promise is already running: its rejection is handled here, or it
  // would surface as an unhandled one on a page that never subscribes.
  else if (typeof source === 'object') void load()

  function schedule(channel: string, entry: ChannelEntry, op: () => Promise<void>) {
    // The queue outlives any one operation: an error is logged and the
    // next one still runs, instead of every later op being skipped.
    const run = entry.tail.then(op).catch((error) => {
      console.error(`${LOG_PREFIX} realtime operation failed on "${channel}"`, error)
    })
    entry.tail = run
    void run.then(() => {
      // Forget idle channels, unless something was queued meanwhile.
      if (entry.tail === run && entry.handlers.size === 0 && entry.sub === null) {
        entries.delete(channel)
      }
    })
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
    // Disposed while the client was loading: nothing to subscribe.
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
      // A retry that throws keeps the subscription for the next connection.
      if (!detach) return
      // Logged once per failed attempt; the next subscribe tries again.
      detach()
      console.error(`${LOG_PREFIX} could not subscribe to "${channel}"`, error)
      return
    }
    if (detach) {
      entry.sub = sub
      entry.detach = detach
    }
    // The last subscriber left while the request was out (the user changed
    // behind an open stream, say, and the server refuses the previous
    // user's channel, as it should): nobody wants the channel, so a refusal
    // is nothing to report. The release queued behind this lets go of it.
    if (entry.handlers.size === 0) return
    if (sub.isCreated === false) {
      // Kept (with its listener) for the retry on the next connection.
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
      // A wrapper, so the same callback can be subscribed twice.
      const handler = (msg: RealtimeMessage) => onMessage(msg)
      current.handlers.add(handler)
      if (onReady) current.waiting.set(handler, onReady)
      // A new subscription is a fresh reason to try a client that gave up.
      if (transmit === null && retryTimer === null) retries = 0
      // On a live channel this only reports ready, in order with the queue.
      schedule(channel, current, () => ensure(channel, current))

      let active = true
      return () => {
        if (!active) return
        active = false
        current.handlers.delete(handler)
        current.waiting.delete(handler)
        if (current.handlers.size === 0) schedule(channel, current, () => release(current))
        // Nobody left to retry for.
        if (retryTimer !== null && ![...entries.values()].some((e) => e.handlers.size > 0)) {
          clearTimer(retryTimer)
          retryTimer = null
        }
      }
    },

    onReconnect(listener) {
      // Transmit fires `connected` on the first connection too; only one
      // that follows `reconnecting` means messages may have been missed.
      let lost = false
      let active = true
      const onLost = () => {
        lost = true
      }
      const onConnected = () => {
        if (!active || !lost) return
        lost = false
        listener()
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
      // A listener that arrives during an outage hears about it.
      if (!up) listener(false)
      return () => {
        statusListeners.delete(listener)
      }
    },
  }
}

export interface ConnectRealtimeOptions {
  /**
   * Called each time a channel subscription is confirmed live: the first
   * one, after a channel switch, after a refused one finally went through.
   */
  onLive?: () => void
}

/**
 * Keeps the inbox subscribed to its channel, which comes from the shared
 * prop and changes with the user (login, logout, tenant switch), and to
 * the announcement channels the prop names (`announcements.channels`):
 * their messages go to `inbox.receiveAnnouncement`. Messages missed while
 * disconnected are not asked for again: the reconnect's counts and the
 * next page's revision catch up.
 */
export function connectRealtime(
  inbox: InboxApi,
  adapter: RealtimeAdapter,
  opts: ConnectRealtimeOptions = {}
): () => void {
  let channel: string | null = null
  let unsubscribe: (() => void) | null = null
  let disposed = false
  // The announcement channels (Stage 7), each with its unsubscribe. Only
  // the ones the shared prop names: a client never builds a channel name.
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
      // In flight from a subscription already let go of: not delivered.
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
        // Recorded as subscribed, so a failure is not retried on every
        // store update; a change of the list tries again.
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
    // Recorded even when subscribing fails, so a failure is not retried on
    // every store update; the next channel change tries again.
    channel = next
    if (next === null) return
    // Messages still in flight from an old subscription must not reach
    // the store once it is gone.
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
  // Back after a disconnect: messages may have been lost meanwhile, so the
  // lists reload and the rows below a merged first page are to verify.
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
 * Fallback without a realtime transport: refreshes the counts every `ms`
 * while the page is visible. The list itself follows the shared prop
 * revision on each Inertia visit, so counts are all a poll needs.
 *
 * A tab coming back after being hidden for `ms` or more refreshes at once
 * instead of waiting a full interval. Without a document (SSR) it does
 * nothing.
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
    // Hidden tabs do not poll: they catch up when shown again.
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

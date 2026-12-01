import type { InboxChange, RealtimeMessage } from '../../wire.js'
import type { InboxApi } from './inbox_store.js'

/**
 * What the inbox needs from a realtime transport. Transmit is the one the
 * package ships an adapter for, but any pub/sub client fits.
 */
export interface RealtimeAdapter {
  /** Starts listening on a channel; the returned function stops it. */
  subscribe(channel: string, onMessage: (msg: RealtimeMessage) => void): () => void
  /** This client's id, sent along with actions so the server skips the echo. */
  uid(): string | null
  /** Called after the connection came back, when messages may have been lost. */
  onReconnect?(listener: () => void): () => void
}

export interface TransmitSubscriptionLike {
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

function isCounts(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const c = value as Record<string, unknown>
  return typeof c.unread === 'number' && typeof c.unseen === 'number'
}

/**
 * Every action the store knows how to apply. `satisfies` makes the build
 * fail when the wire type gains an action this list misses.
 */
const CHANGE_ACTIONS = new Set<string>(
  Object.keys({
    read: true,
    unread: true,
    seen: true,
    archive: true,
    unarchive: true,
    complete: true,
    delete: true,
    update: true,
    retract: true,
  } satisfies Record<InboxChange['action'], true>)
)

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
  if (m.event === 'arrived') return typeof m.id === 'string'
  if (m.event !== 'changed' || typeof m.change !== 'object' || m.change === null) return false
  const change = m.change as Record<string, unknown>
  return (
    typeof change.action === 'string' &&
    CHANGE_ACTIONS.has(change.action) &&
    Array.isArray(change.ids) &&
    change.ids.every((id) => typeof id === 'string')
  )
}

interface ChannelEntry {
  handlers: Set<(msg: RealtimeMessage) => void>
  /** Create/delete calls run one after the other per channel. */
  tail: Promise<void>
  /** The created subscription, `null` when none is live. */
  sub: TransmitSubscriptionLike | null
  detach: (() => void) | null
}

/**
 * Adapts a Transmit client.
 *
 * Transmit keeps one subscription object per channel and drops it once
 * deleted, and `delete()` does nothing while `create()` is pending. So the
 * adapter serializes create/delete per channel and only deletes when no
 * handler is left by the time the delete would run: a quick A → B → A
 * switch keeps A subscribed instead of deleting it under the new handler.
 */
export function transmitAdapter(transmit: TransmitLike): RealtimeAdapter {
  const entries = new Map<string, ChannelEntry>()

  function schedule(channel: string, entry: ChannelEntry, op: () => Promise<void>) {
    const run = entry.tail.then(op)
    entry.tail = run
    void run.then(() => {
      // Forget idle channels, unless something was queued meanwhile.
      if (entry.tail === run && entry.handlers.size === 0 && entry.sub === null) {
        entries.delete(channel)
      }
    })
  }

  async function ensure(channel: string, entry: ChannelEntry) {
    if (entry.handlers.size === 0 || entry.sub !== null) return
    const sub = transmit.subscription(channel)
    const detach = sub.onMessage<unknown>((payload) => {
      for (const fn of [...entry.handlers]) fn(payload as RealtimeMessage)
    })
    try {
      await sub.create()
      entry.sub = sub
      entry.detach = detach
    } catch (error) {
      // Logged once per failed attempt; the next subscribe tries again.
      detach()
      console.error(`${LOG_PREFIX} could not subscribe to "${channel}"`, error)
    }
  }

  async function release(entry: ChannelEntry) {
    if (entry.handlers.size > 0 || entry.sub === null) return
    const sub = entry.sub
    entry.detach?.()
    entry.sub = null
    entry.detach = null
    try {
      await sub.delete()
    } catch {
      // The server drops it with the connection anyway.
    }
  }

  return {
    uid: () => transmit.uid,

    subscribe(channel, onMessage) {
      let entry = entries.get(channel)
      if (!entry) {
        entry = { handlers: new Set(), tail: Promise.resolve(), sub: null, detach: null }
        entries.set(channel, entry)
      }
      const current = entry
      // A wrapper, so the same callback can be subscribed twice.
      const handler = (msg: RealtimeMessage) => onMessage(msg)
      current.handlers.add(handler)
      if (current.handlers.size === 1) schedule(channel, current, () => ensure(channel, current))

      let active = true
      return () => {
        if (!active) return
        active = false
        current.handlers.delete(handler)
        if (current.handlers.size === 0) schedule(channel, current, () => release(current))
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
      transmit.on('reconnecting', onLost)
      transmit.on('connected', onConnected)
      return () => {
        if (!active) return
        active = false
        transmit.off?.('reconnecting', onLost)
        transmit.off?.('connected', onConnected)
      }
    },
  }
}

/**
 * Keeps the inbox subscribed to its channel, which comes from the shared
 * prop and changes with the user (login, logout, tenant switch).
 */
export function connectRealtime(inbox: InboxApi, adapter: RealtimeAdapter): () => void {
  let channel: string | null = null
  let unsubscribe: (() => void) | null = null
  let disposed = false

  function drop() {
    const off = unsubscribe
    unsubscribe = null
    off?.()
  }

  function sync() {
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
      const off = adapter.subscribe(next, (msg) => {
        if (live && isRealtimeMessage(msg)) void inbox.receive(msg, 'realtime')
      })
      unsubscribe = () => {
        live = false
        off()
      }
    } catch (error) {
      console.error(`${LOG_PREFIX} could not subscribe to "${next}"`, error)
    }
  }

  const offStore = inbox.store.subscribe(sync)
  const offReconnect = adapter.onReconnect?.(() => void inbox.refresh())
  sync()

  return () => {
    if (disposed) return
    disposed = true
    offStore()
    offReconnect?.()
    drop()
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

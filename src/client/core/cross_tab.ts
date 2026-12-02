import type { RealtimeMessage } from '../../wire.js'
import type { InboxApi } from './inbox_store.js'
import { isRealtimeMessage } from './realtime.js'

export const CROSS_TAB_CHANNEL = 'adonis-inertia-notifications'

export interface CrossTabOptions {
  name?: string
  /** Defaults to the global one; injectable for tests and polyfills. */
  BroadcastChannel?: typeof BroadcastChannel
}

interface Envelope {
  tab: string
  /** Whose inbox the message is about, see `scopeOf`. */
  scope: string
  msg: RealtimeMessage
}

/**
 * Every tab of the browser shares one BroadcastChannel, but not always one
 * inbox: two tenants side by side, or a stale tab of the previous user.
 * The server's identity key names the notifiable and the tenant, on the
 * inbox's url (two apps on one origin); with a server that sends none, the
 * realtime channel does, and without realtime the url is the best
 * available tell. `null` until the shared prop is seen.
 */
function scopeOf(inbox: InboxApi): string | null {
  const s = inbox.store.getSnapshot()
  if (!s.ready) return null
  if (s.identity === null) return s.channel ?? s.url
  // The channel still counts: it may tell apart what an older server's
  // (or a custom) identity does not.
  return `${s.identity}|${s.channel ?? ''}|${s.url}`
}

function randomId() {
  // `crypto.randomUUID` only exists in secure contexts; an id that only
  // tells tabs apart does not need to be cryptographic.
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/**
 * Relays the local actions of this tab to the other tabs of the same
 * browser, so they update without waiting for the server.
 *
 * What comes from another tab goes through `inbox.receive`, which never
 * emits `onChange`, so it is not relayed again: no loops. Messages carry
 * absolute counts, so a tab that also gets the realtime echo of the same
 * change ends up with the same numbers, never counted twice.
 */
export function connectCrossTab(inbox: InboxApi, opts: CrossTabOptions = {}): () => void {
  const Ctor = opts.BroadcastChannel ?? globalThis.BroadcastChannel
  if (typeof Ctor !== 'function') return () => {}

  const tab = randomId()
  const channel = new Ctor(opts.name ?? CROSS_TAB_CHANNEL)
  let disposed = false

  channel.onmessage = (event: MessageEvent) => {
    const data = event.data as Partial<Envelope> | null
    if (typeof data !== 'object' || data === null || typeof data.tab !== 'string') return
    // A real channel never delivers to its sender; a polyfill might.
    if (data.tab === tab || !isRealtimeMessage(data.msg)) return
    // Someone else's inbox, or this tab does not know yet whose it is.
    const scope = scopeOf(inbox)
    if (scope === null || data.scope !== scope) return
    void inbox.receive(data.msg, 'tab')
  }

  const offChange = inbox.onChange((msg) => {
    // onChange only fires for the inbox the action was made in (the store
    // drops answers that outlive a switch), so the current scope is its own.
    const scope = scopeOf(inbox)
    if (scope === null) return
    try {
      channel.postMessage({ tab, scope, msg } satisfies Envelope)
    } catch {
      // Closed channel or uncloneable payload: the other tabs catch up on
      // their next realtime message or visit.
    }
  })

  return () => {
    if (disposed) return
    disposed = true
    offChange()
    channel.onmessage = null
    channel.close()
  }
}

import type { RealtimeMessage } from '../../wire.js'
import type { InboxCountsApi } from './inbox_counts.js'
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
 * Tabs share one BroadcastChannel but not always one inbox (two tenants, a
 * stale tab of the previous user), so messages carry a scope: the server's
 * identity key plus channel and url, falling back to the channel, then the
 * url. `null` until the shared prop is seen.
 */
function scopeOf(inbox: InboxCountsApi): string | null {
  const s = inbox.store.getSnapshot()
  if (!s.ready) return null
  if (s.identity === null) return s.channel ?? s.url
  return `${s.identity}|${s.channel ?? ''}|${s.url}`
}

function randomId() {
  // `crypto.randomUUID` only exists in secure contexts.
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/**
 * Relays this tab's local actions to the other tabs of the browser so they
 * update without waiting for the server. Incoming messages go through
 * `inbox.receive`, which never emits `onChange`, so they are not relayed
 * again. Messages carry absolute counts, so a realtime echo of the same
 * change is never counted twice.
 */
export function connectCrossTab(inbox: InboxCountsApi, opts: CrossTabOptions = {}): () => void {
  const Ctor = opts.BroadcastChannel ?? globalThis.BroadcastChannel
  if (typeof Ctor !== 'function') return () => {}

  const tab = randomId()
  let channel: BroadcastChannel
  try {
    channel = new Ctor(opts.name ?? CROSS_TAB_CHANNEL)
  } catch {
    // Firefox refuses it with site data blocked: as without the API.
    return () => {}
  }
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
    // onChange only fires for the inbox the action was made in.
    const scope = scopeOf(inbox)
    if (scope === null) return
    try {
      channel.postMessage({ tab, scope, msg } satisfies Envelope)
    } catch {
      // Closed channel or uncloneable payload: other tabs catch up later.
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

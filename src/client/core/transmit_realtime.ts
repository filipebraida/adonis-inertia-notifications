// Loads the Transmit client on first use, in a chunk of its own, and has an
// entry of its own: the barrels stay usable in an app without it.
import type { Transmit } from '@adonisjs/transmit-client'

import { transmitAdapter, type RealtimeAdapter } from './realtime.js'
import { reconnectingEventSource } from './reopening_event_source.js'

/** Options of the Transmit client `transmitRealtime` creates, over its defaults. */
export type TransmitRealtimeOptions = Partial<ConstructorParameters<typeof Transmit>[0]>

/**
 * A random v4 UUID. Transmit's own uses `crypto.randomUUID`, which only
 * exists in secure contexts: plain http on a LAN address (a phone on the
 * dev server) would throw. `getRandomValues` exists everywhere.
 */
export function clientUid(): string {
  if (typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID()
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * The realtime adapter on a Transmit client of its own, created in the
 * browser on first use with the options that keep realtime through an outage
 * and a deploy: `baseUrl` the page's origin, `maxReconnectAttempts` infinite
 * (Transmit's default gives up after about 15 s),
 * `eventSourceFactory: reconnectingEventSource()` (a proxy's 502 closes the
 * stream for good) and a `uidGenerator` that works over plain http.
 * `options` go over these.
 *
 * The stream closes once no channel is left (a logout), and the next
 * subscription opens another.
 *
 * Each call creates its own client, with its own connection. An app that
 * already has a Transmit client for its own channels passes it to
 * `transmitAdapter` instead.
 */
export function transmitRealtime(options: TransmitRealtimeOptions = {}): RealtimeAdapter {
  const create = async () => {
    const { Transmit } = await import('@adonisjs/transmit-client')
    return new Transmit({
      baseUrl: window.location.origin,
      maxReconnectAttempts: Number.POSITIVE_INFINITY,
      eventSourceFactory: reconnectingEventSource(),
      uidGenerator: clientUid,
      ...options,
    })
  }
  return transmitAdapter(create, { close: (client) => (client as Transmit).close() })
}

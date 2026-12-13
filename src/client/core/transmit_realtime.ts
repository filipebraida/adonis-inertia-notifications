// Imports the Transmit client, so it has an entry of its own: the barrels
// stay usable in an app without it.
import { Transmit } from '@adonisjs/transmit-client'

import { transmitAdapter, type RealtimeAdapter } from './realtime.js'
import { reconnectingEventSource } from './reopening_event_source.js'

/** Options of the Transmit client `transmitRealtime` creates, over its defaults. */
export type TransmitRealtimeOptions = Partial<ConstructorParameters<typeof Transmit>[0]>

/**
 * The realtime adapter on a Transmit client of its own, created in the
 * browser on first use with the options that keep realtime through an outage
 * and a deploy: `baseUrl` the page's origin, `maxReconnectAttempts` infinite
 * (Transmit's default gives up after about 15 s), and
 * `eventSourceFactory: reconnectingEventSource()` (a proxy's 502 closes the
 * stream for good). `options` go over these.
 */
export function transmitRealtime(options: TransmitRealtimeOptions = {}): RealtimeAdapter {
  return transmitAdapter(
    async () =>
      new Transmit({
        baseUrl: window.location.origin,
        maxReconnectAttempts: Number.POSITIVE_INFINITY,
        eventSourceFactory: reconnectingEventSource(),
        ...options,
      })
  )
}

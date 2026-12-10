/**
 * Compile-only mirror of the documentation's 0.6 init with every part, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import { Transmit } from '@adonisjs/transmit-client'
// #region readme
import { allParts } from 'adonis-inertia-notifications/client/all'
import {
  initNotifications,
  reconnectingEventSource,
  transmitAdapter,
} from 'adonis-inertia-notifications/react'

initNotifications({
  parts: allParts({
    realtime: transmitAdapter(
      new Transmit({
        baseUrl: window.location.origin,
        // The default gives up after ~15 s: keep retrying through an outage.
        maxReconnectAttempts: Number.POSITIVE_INFINITY,
        // A 502 from a proxy during a deploy closes the stream for good: open it again.
        eventSourceFactory: reconnectingEventSource(),
      })
    ),
    arrivalToasts: 'all',
    toasts: { limit: 3 },
  }),
})
// #endregion

export {}

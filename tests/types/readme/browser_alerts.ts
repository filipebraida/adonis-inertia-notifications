/**
 * Compile-only mirror of the documentation's browser alerts example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import { Transmit } from '@adonisjs/transmit-client'
import {
  allParts,
  initNotifications,
  reconnectingEventSource,
  transmitAdapter,
} from 'adonis-inertia-notifications/react'

// #region readme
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
    alerts: {
      titleCount: true, // "(3) Dashboard"
      appBadge: true, // the count on the installed app's icon
      desktopNotifications: true, // after the user allowed them (below)
      sound: true, // the built-in chime, or '/sounds/ping.mp3'
    },
  }),
})
// #endregion

export {}

/**
 * Compile-only mirror of the documentation's first-screen parts, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// inertia/app.tsx (browser entry): the toasts and a bell, no list
import { Transmit } from '@adonisjs/transmit-client'
import { arrivalToasts } from 'adonis-inertia-notifications/client/arrival-toasts'
import { counts } from 'adonis-inertia-notifications/client/counts'
import { crossTab } from 'adonis-inertia-notifications/client/cross-tab'
import { item } from 'adonis-inertia-notifications/client/item'
import {
  realtime,
  reconnectingEventSource,
  transmitAdapter,
} from 'adonis-inertia-notifications/client/realtime'
import { toasts } from 'adonis-inertia-notifications/client/toasts'
import { initNotifications } from 'adonis-inertia-notifications/react/toaster'

initNotifications({
  parts: [
    toasts(),
    counts(),
    item(),
    realtime(
      transmitAdapter(
        new Transmit({
          baseUrl: window.location.origin,
          // The default gives up after ~15 s: keep retrying through an outage.
          maxReconnectAttempts: Number.POSITIVE_INFINITY,
          // A 502 from a proxy during a deploy closes the stream for good: open it again.
          eventSourceFactory: reconnectingEventSource(),
        })
      )
    ),
    arrivalToasts(),
    crossTab(),
  ],
})
// #endregion

export {}

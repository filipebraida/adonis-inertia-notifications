/**
 * Compile-only mirror of the documentation's 0.6 init with every part, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
import { allParts } from 'adonis-inertia-notifications/client/all'
import { initNotifications } from 'adonis-inertia-notifications/react'
import { transmitRealtime } from 'adonis-inertia-notifications/client/transmit'

initNotifications({
  parts: allParts({
    realtime: transmitRealtime(),
    arrivalToasts: 'all',
    toasts: { limit: 3 },
  }),
})
// #endregion

export {}

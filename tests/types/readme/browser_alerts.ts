/**
 * Compile-only mirror of the documentation's browser alerts example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import { allParts, initNotifications } from 'adonis-inertia-notifications/react'
import { transmitRealtime } from 'adonis-inertia-notifications/client/transmit'

// #region readme
initNotifications({
  parts: allParts({
    realtime: transmitRealtime(),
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

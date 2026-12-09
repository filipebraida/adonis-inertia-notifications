/**
 * Compile-only mirror of the documentation's deferred center module, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// inertia/components/lazy_center.ts
import { getNotificationsClient } from 'adonis-inertia-notifications/client'
import { inbox } from 'adonis-inertia-notifications/client/inbox'

// Starts the lists when this module loads. A later load does nothing.
getNotificationsClient()?.use(inbox())

export { NotificationCenter as default } from 'adonis-inertia-notifications/react/inbox'
// #endregion

/**
 * Compile-only mirror of the documentation's toast-only browser entry, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// inertia/app.tsx (browser entry): toasts only
import { toasts } from 'adonis-inertia-notifications/client/toasts'
import { initNotifications } from 'adonis-inertia-notifications/react/toaster'

initNotifications({ parts: [toasts()] })
// #endregion

export {}

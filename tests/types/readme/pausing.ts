/**
 * Compile-only mirror of the documentation's pausing example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import inbox from 'adonis-inertia-notifications/services/main'
import type { NotifiableRef } from 'adonis-inertia-notifications'

declare const target: NotifiableRef

// #region readme
await inbox.pause(target, new Date(Date.now() + 60 * 60 * 1000)) // for an hour
await inbox.pausedUntil(target) // the Date it ends, or null
await inbox.resume(target) // true: a pause was running
// #endregion

export {}

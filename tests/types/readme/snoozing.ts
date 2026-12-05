/**
 * Compile-only mirror of the documentation's snoozing example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import type { HttpContext } from '@adonisjs/core/http'

declare const ctx: HttpContext
declare const id: string

// #region readme
import inbox from 'adonis-inertia-notifications/services/main'

const target = await inbox.targetFor(ctx)
if (target) {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
  await inbox.snooze(target, [id], tomorrow) // the ids that changed
  await inbox.unsnooze(target, [id]) // back in its place now, as it was
}
// #endregion

export {}

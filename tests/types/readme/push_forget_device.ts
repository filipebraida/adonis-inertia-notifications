/**
 * Compile-only mirror of the documentation's custom sign-out example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import type { HttpContext } from '@adonisjs/core/http'

declare function revokeToken(ctx: HttpContext): Promise<void>

// #region readme
import inbox from 'adonis-inertia-notifications/services/main'

// A sign-out the session guard does not see (an API token, an SSO logout).
export async function signOut(ctx: HttpContext) {
  // Clears the device cookie on this response and removes the device of
  // this browser; never throws.
  await inbox.push.forgetDevice(ctx)
  await revokeToken(ctx)
  return ctx.response.redirect('/')
}
// #endregion

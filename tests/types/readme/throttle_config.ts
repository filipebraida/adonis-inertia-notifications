/**
 * Compile-only mirror of the documentation's throttle configuration example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import { defineConfig } from 'adonis-inertia-notifications'

// #region readme
// config/inbox.ts
export default defineConfig({
  throttle: { comments: { limit: 5, seconds: 60 } },
  // throttleStore: 'redis', // a store of config/limiter.ts; its default one otherwise
})
// #endregion

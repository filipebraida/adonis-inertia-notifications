/**
 * Compile-only mirror of the documentation's `findNotifiable` hook (`inbox:send`), checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// config/inbox.ts
import { defineConfig } from 'adonis-inertia-notifications'

export default defineConfig({
  // Who `node ace inbox:send` sends to: an email or an id, as typed.
  async findNotifiable(search) {
    const { default: User } = await import('#models/user')
    return search.includes('@') ? User.findBy('email', search) : User.find(search)
  },
})
// #endregion

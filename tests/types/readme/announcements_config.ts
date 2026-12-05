/**
 * Compile-only mirror of the documentation's announcements configuration example,
 * checked by `pnpm typecheck` (tsconfig.types.json) and kept equal to the
 * documentation block tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// config/inbox.ts
import { defineConfig } from 'adonis-inertia-notifications'

// The model is imported when a predicate runs, not at the top: this config
// is read during the boot, and a model's imports must not hold it up.
async function userOf(owner: { id: string }) {
  const { default: User } = await import('#models/user')
  return User.find(owner.id)
}

export default defineConfig({
  categories: { product: { label: 'Product news' } },
  announcements: {
    audiences: {
      // { audience: ['role', 'admin'] }: the owner, not the request; true shows it.
      role: (owner, role) => userOf(owner).then((user) => user?.role === role),
      // { audience: ['plan', 'pro', 'business'] }: any of the plans given.
      plan: (owner, ...plans) => userOf(owner).then((user) => plans.includes(user?.plan ?? '')),
    },
    // Tell the open tabs at once (off by default: they see it on their next read).
    broadcast: true,
    // Each tab waits a random time up to this many ms before it fetches it.
    spread: 1000,
    // An audience that has not answered in this many ms hides it, as one that throws.
    audienceTimeout: 1000,
  },
  // The defaults; the published migrations hardcode them.
  announcementsTable: 'inbox_announcements',
  announcementStatesTable: 'inbox_announcement_states',
})
// #endregion

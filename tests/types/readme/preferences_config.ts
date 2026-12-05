/**
 * Compile-only mirror of the documentation's preferences configuration example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// config/inbox.ts
import { defineConfig } from 'adonis-inertia-notifications'

export default defineConfig({
  categories: {
    comments: { label: 'Comments', description: 'Replies on your issues', group: 'work' },
    deploys: { label: 'Deploys', channels: ['inbox'], group: 'work' },
    product: { label: 'Product news', optIn: true },
    account: { label: 'Account and security', locked: true },
  },
  preferences: {
    channels: {
      inbox: { label: 'In the app' },
      mail: { label: 'Email', via: ['mail'] },
    },
    groups: { work: { label: 'Work' } },
  },
})
// #endregion

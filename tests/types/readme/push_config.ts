/**
 * Compile-only mirror of the README's web push configuration example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the README block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// config/inbox.ts
import env from '#start/env'
import { defineConfig } from 'adonis-inertia-notifications'

export default defineConfig({
  categories: {
    invoices: { label: 'Invoices' },
    account: { label: 'Account and security', locked: true },
  },
  preferences: {
    channels: {
      inbox: { label: 'In the app' },
      // The push column: a switch per category for the pushes.
      push: { label: 'Push', via: ['push'] },
    },
  },
  push: {
    publicKey: env.get('VAPID_PUBLIC_KEY'),
    privateKey: env.get('VAPID_PRIVATE_KEY'),
    subject: env.get('VAPID_SUBJECT'),
    // The base of the links a push opens: set it in production.
    url: env.get('APP_URL'),
  },
})
// #endregion

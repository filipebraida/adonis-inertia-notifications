/**
 * Compile-only mirror of the documentation's web push owner example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import env from '#start/env'

// #region readme
// config/inbox.ts, for an app whose admins sign in with their own guard
// and are their own notifiable type (inbox.resolveNotifiableUsing(...)).
import { defineConfig } from 'adonis-inertia-notifications'

export default defineConfig({
  notifiableType: 'users',
  push: {
    publicKey: env.get('VAPID_PUBLIC_KEY'),
    privateKey: env.get('VAPID_PRIVATE_KEY'),
    subject: env.get('VAPID_SUBJECT'),
    // The owner the resolver gives for this user; null when it cannot say
    // (the device of this browser is then removed).
    ownerOf: (user, { guardName }) => {
      const id = (user as { id: number }).id
      return guardName === 'admin' ? { type: 'admins', id } : { type: 'users', id }
    },
  },
})
// #endregion

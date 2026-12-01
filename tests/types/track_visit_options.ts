/**
 * Compile-only: `pnpm typecheck` checks this file against the real
 * `@inertiajs/core` types (tsconfig.types.json, `bundler` resolution; the
 * package's NodeNext resolution degrades Inertia's types to `any`). It is
 * never executed.
 */
import { router } from '@inertiajs/core'

import { toast } from '../../src/client/react/index.js'

export function postWithTrack() {
  router.post('/x', {}, toast.track({ loading: 'x' }, { preserveScroll: true }))
  router.post('/x', {}, toast.track({ loading: 'x', success: 'ok', error: 'no' }))
  router.visit('/x', toast.track({ loading: 'x' }, { method: 'put', only: ['items'] }))
}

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

export function rejectsWhatInertiaRejects() {
  // The checks bite. `track()` keeps the type of each option it is given, so
  // Inertia's own types reject a wrong value when the result reaches it:
  // @ts-expect-error preserveScroll takes a boolean or a function
  router.post('/x', {}, toast.track({ loading: 'x' }, { preserveScroll: 'yes' }))
  // and `TrackVisitOptions` rejects a method Inertia does not know.
  // @ts-expect-error 'fetch' is not a visit method
  router.visit('/x', toast.track({ loading: 'x' }, { method: 'fetch' }))
}

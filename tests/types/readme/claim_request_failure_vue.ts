/**
 * Compile-only mirror of the documentation's useHttp call with an inline notice, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
import { ref } from 'vue'
import { useHttp } from '@inertiajs/vue3'
import { claimRequestFailure } from 'adonis-inertia-notifications/vue'

const offline = ref(false)
const search = useHttp({ term: '' })

function submit() {
  offline.value = false
  search
    .post('/search', {
      onNetworkError: (error) => {
        claimRequestFailure(error)
        offline.value = true
      },
    })
    .catch(() => {}) // useHttp also rejects with the failure
}
// #endregion

export { submit }

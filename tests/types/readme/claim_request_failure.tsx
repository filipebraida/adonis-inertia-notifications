/**
 * Compile-only mirror of the documentation's form with an inline notice, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
import { useState } from 'react'
import { useForm } from '@inertiajs/react'
import { claimRequestFailure } from 'adonis-inertia-notifications/react'

export function InviteForm() {
  const form = useForm({ email: '' })
  const [offline, setOffline] = useState(false)

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        form.post('/invites', {
          onStart: () => setOffline(false),
          onNetworkError: (error) => {
            claimRequestFailure(error) // the alert below replaces the toast
            setOffline(true)
            return false // Inertia's own: no `networkError` event, no unhandled rejection
          },
        })
      }}
    >
      <input value={form.data.email} onChange={(e) => form.setData('email', e.target.value)} />
      <button disabled={form.processing}>Invite</button>
      {offline && <p role="alert">No answer from the server. Check your connection.</p>}
    </form>
  )
}
// #endregion

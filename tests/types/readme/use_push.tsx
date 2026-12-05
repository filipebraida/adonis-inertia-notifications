/**
 * Compile-only mirror of the documentation's usePush() example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
import { usePush } from 'adonis-inertia-notifications/react'

// A control of your own, for a page without <NotificationPreferences>.
export function PushOnThisDevice() {
  const push = usePush()
  // null: the app sends no pushes, or this browser has no web push.
  if (push.deviceState === null) return null
  if (push.reason === 'blocked') {
    return <p>Notifications are blocked: allow them in the site settings.</p>
  }
  if (push.reason === 'home-screen' || push.reason === 'insecure') return null
  return (
    <button
      type="button"
      aria-disabled={push.busy}
      // From the click: enable() asks for the permission first.
      onClick={() => void (push.subscribed ? push.disable() : push.enable())}
    >
      {push.subscribed ? 'Turn off on this device' : 'Turn on on this device'}
    </button>
  )
}
// #endregion

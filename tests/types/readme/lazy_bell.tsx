/**
 * Compile-only mirror of the documentation's deferred center bell, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// inertia/components/bell.tsx
import { lazy, Suspense, useState } from 'react'
import { useCounts } from 'adonis-inertia-notifications/react/counts'

const loadCenter = () => import('./lazy_center')
const NotificationCenter = lazy(loadCenter)

export function Bell() {
  const { counts, signedOut } = useCounts()
  const [wanted, setWanted] = useState(false)
  const [open, setOpen] = useState(false)
  if (signedOut) return null

  const bell = (
    <button
      type="button"
      onPointerEnter={() => void loadCenter()}
      onFocus={() => void loadCenter()}
      onClick={() => {
        setWanted(true)
        setOpen(true)
      }}
    >
      Notifications
      {counts.unread > 0 && <span className="badge">{counts.unread}</span>}
    </button>
  )
  if (!wanted) return bell
  return (
    <Suspense fallback={bell}>
      <NotificationCenter open={open} onOpenChange={setOpen} href="/notifications" />
    </Suspense>
  )
}
// #endregion

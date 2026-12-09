/**
 * Compile-only mirror of the documentation's deferred center bell, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// inertia/components/bell.tsx
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useCounts } from 'adonis-inertia-notifications/react/counts'

const loadCenter = () => import('./lazy_center')
const NotificationCenter = lazy(loadCenter)

export function Bell() {
  const { counts, signedOut } = useCounts()
  const [wanted, setWanted] = useState(false)
  const [open, setOpen] = useState(false)
  if (signedOut) return null

  // The center's badge counts the unseen ones by default: show the same.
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
      {counts.unseen > 0 && <span className="badge">{counts.unseen}</span>}
    </button>
  )
  if (!wanted) return bell
  return (
    <Suspense fallback={bell}>
      <Center open={open} onOpenChange={setOpen} />
    </Suspense>
  )
}

// Mounts with the module, and puts the focus on the center's own bell: the
// plain one the user pressed is gone.
function Center(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('[data-inbox-bell]')?.focus()
  }, [])
  return (
    <span ref={box} style={{ display: 'contents' }}>
      <NotificationCenter {...props} href="/notifications" />
    </span>
  )
}
// #endregion

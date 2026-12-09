/**
 * Compile-only mirror of the documentation's useCounts() bell, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// inertia/components/bell.tsx
import { Link } from '@inertiajs/react'
import { useCounts } from 'adonis-inertia-notifications/react/counts'

export function Bell() {
  const { counts, signedOut } = useCounts()
  if (signedOut) return null
  return (
    <Link href="/notifications">
      Notifications
      {counts.unread > 0 && <span className="badge">{counts.unread}</span>}
    </Link>
  )
}
// #endregion

/**
 * Compile-only mirror of the documentation's hook that holds the arrival toasts, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// inertia/hooks/use_hold_arrival_toasts.ts
import { useEffect } from 'react'
import { getNotificationsClient, openPanel } from 'adonis-inertia-notifications/client'

/** While `open`, arrival toasts stay closed: the panel lists the item. */
export function useHoldArrivalToasts(open: boolean) {
  useEffect(() => {
    const counts = getNotificationsClient()?.counts
    if (!open || !counts) return
    return openPanel(counts)
  }, [open])
}
// #endregion

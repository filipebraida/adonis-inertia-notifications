/**
 * Compile-only mirror of the documentation's snooze menu example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
import { snoozeOptions, useNotifications, type InboxItem } from 'adonis-inertia-notifications/react'

function SnoozeMenu({ item }: { item: InboxItem }) {
  const { snooze, allowedActions } = useNotifications()
  if (!allowedActions.includes('snooze')) return null
  // Computed at render: recompute at the click for a menu left open long.
  return snoozeOptions(undefined, new Date()).map((option) => (
    <button key={option.key} type="button" onClick={() => void snooze(item.id, option.until)}>
      {option.label}
    </button>
  ))
}
// #endregion

export { SnoozeMenu }

/**
 * Compile-only mirror of the README's client examples of the item
 * lifecycle (a snooze menu of your own, the rows to verify), checked by
 * `pnpm typecheck` (tsconfig.types.json). Never executed.
 */
import {
  NotificationCenter,
  NotificationList,
  actorsText,
  isSnoozed,
  runBatchControl,
  runItemControl,
  snoozeOptions,
  snoozeTime,
  stackedActors,
  useNotifications,
  type InboxItem,
  type SnoozeOption,
} from '../../src/client/react/index.js'

export function SnoozeMenu({ item }: { item: InboxItem }) {
  const { snooze, allowedActions } = useNotifications()
  if (!allowedActions.includes('snooze')) return null
  // Computed at render: recompute at the click for a menu left open long.
  return snoozeOptions(undefined, new Date()).map((option) => (
    <button key={option.key} type="button" onClick={() => void snooze(item.id, option.until)}>
      {option.label}
    </button>
  ))
}

export function TailCheck() {
  const { items, verifyFrom, verify } = useNotifications({ view: 'page' })
  // The newest row to verify: observe its element, and call verify() when it shows.
  const firstToVerify = verifyFrom === null ? undefined : items.find((item) => item.id < verifyFrom)
  return firstToVerify ? <button onClick={() => void verify()}>{firstToVerify.title}</button> : null
}

// The `snooze` prop: the times of the rows and of the selection bar.
const times = (now: Date): SnoozeOption[] => [
  { key: 'inAnHour', label: 'In an hour', until: new Date(now.getTime() + 3_600_000) },
]
export const center = <NotificationCenter href="/notifications" snooze={times} />
export const list = <NotificationList snooze={times} />

export function Helpers({ item, now }: { item: InboxItem; now: number }) {
  const inbox = useNotifications()
  const until = snoozeOptions(undefined, new Date(now))[0].until
  void runItemControl(inbox, 'snooze', item, until)
  void runItemControl(inbox, 'mute', item)
  void runBatchControl(inbox, 'snooze', [item.id], until)
  void inbox.batch('snooze', [item.id], { until })
  void inbox.mute(item)
  return (
    <span>
      {isSnoozed(item, new Date(now)) && item.snoozedUntil
        ? snoozeTime(item.snoozedUntil, now, 'en')
        : null}
      {stackedActors(item).map((actor) => actor.name)}
      {actorsText(undefined, item)}
    </span>
  )
}

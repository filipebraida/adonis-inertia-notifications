/**
 * Compile-only check of the client API the documentation documents for the item
 * lifecycle (the `snooze` prop, the item and batch helpers), beyond its
 * mirrored examples (tests/types/readme). Checked by `pnpm typecheck`
 * (tsconfig.types.json). Never executed.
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

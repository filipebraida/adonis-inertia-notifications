// Adapted from inertiaui/notifications (js/actions.ts), MIT, © Protone Media B.V.
import type { InboxItem } from '../../wire.js'
import type { InboxCountsApi } from './inbox_counts.js'
import { listedItem, setPendingAction, type InboxItemsApi } from './inbox_items.js'
import { runAction, type ActionOutcome } from './run_action.js'
import { claimActionClick, type ActionClick } from './toast_store.js'
import type { InertiaBindings } from './inertia.js'

export {
  landsOnCurrentPage,
  linkTo,
  runAction,
  type ActionOutcome,
  type RunnableAction,
} from './run_action.js'

/**
 * Runs one of an inbox item's actions as a click: marks the item read and
 * runs the action through `runAction`. An action that declares a `result`
 * completes the item once it succeeded (`inbox.complete(id, index)`), so
 * the item shows that text in place of its actions. Success means:
 * - an Inertia visit: its `onSuccess`;
 * - a url loaded in this tab: leaving, which waits for the save;
 * - a new tab: opening it;
 * - an event-only action: dispatching it.
 * A refused or failed action saves nothing.
 *
 * Call it synchronously from the click handler, or a new tab is blocked as
 * a popup.
 *
 * Until the action and the save settle, the item is in `pendingActions` and
 * another call for it does nothing, as for an already completed item. A
 * failed save does not reject the promise (the row rolls back and
 * `actionError` is set).
 *
 * Pass the click `event` when the control is a link: a modified or middle
 * click is left to the browser (the item is only marked read and, with a
 * `result`, completed), a click while the action runs is swallowed, and any
 * other click is prevented and runs the action. Without an event, the
 * action runs.
 */
export function runItemAction(
  inbox: InboxCountsApi & InboxItemsApi,
  item: InboxItem,
  index: number,
  bindings: InertiaBindings | null | undefined,
  event?: ActionClick
): Promise<void> {
  const action = item.actions[index]
  if (!action) return Promise.resolve()
  const busy = item.id in inbox.store.getSnapshot().pendingActions
  const claim = claimActionClick(action, event, busy)
  if (claim === 'blocked') return Promise.resolve()
  // The listed copy may be newer than the caller's.
  const current = listedItem(inbox, item.id) ?? item
  if (current.result !== null) return Promise.resolve()
  if (claim === 'browser') {
    const saving: Array<Promise<void>> = []
    if (current.readAt === null) saving.push(inbox.read(item.id))
    if (action.result) saving.push(inbox.complete(item.id, index))
    return Promise.all(saving).then(() => {})
  }
  if (busy) return Promise.resolve()
  setPendingAction(inbox, item.id, index)

  if (current.readAt === null) void inbox.read(item.id)
  let saving: Promise<void> | undefined
  // Checked again: an arrival toast or another tab may have completed it meanwhile.
  const completed = () => (listedItem(inbox, item.id)?.result ?? null) !== null
  const save = action.result
    ? () => (saving ??= completed() ? Promise.resolve() : inbox.complete(item.id, index))
    : undefined
  return new Promise<void>((resolve) => {
    const release = () => {
      setPendingAction(inbox, item.id, null)
      resolve()
    }
    // A leaving link registered on `saving` first, so release follows the leave.
    const settle = () => void (saving ?? Promise.resolve()).then(release)
    let outcome: ActionOutcome
    try {
      outcome = runAction(action, bindings, settle, undefined, save)
    } catch (error) {
      // E.g. a browser refusing window.open: do not leave the item locked.
      setPendingAction(inbox, item.id, null)
      throw error
    }
    if (outcome !== 'pending') settle()
  })
}

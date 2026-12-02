// Adapted from inertiaui/notifications (js/toast.ts: `inboxStore.connect(inertia, { onFailure })`), MIT, © Protone Media B.V.
import { trans } from '../ui/translations.js'
import { isRetiredFailure, isUnpromptedFailure, type InboxApi } from './inbox_store.js'
import type { ToastApi } from './toast_store.js'

/**
 * The id of the toast of a failed inbox action. One id for every failure:
 * a second one while the toast is open replaces it instead of stacking.
 */
export const ACTION_ERROR_TOAST_ID = 'inbox:update-failed'

/** How many surfaces on screen show `actionError` themselves, per inbox. */
const claims = new WeakMap<InboxApi, number>()

/** The failures a toast already told the user about. */
const announced = new WeakSet<object>()

/**
 * Says that something on screen shows the inbox's `actionError` itself (a
 * list page, an open panel: their banner), until the returned function is
 * called. While any claim is held, a failed action raises no toast: the
 * banner is the feedback, and both would say the same thing twice.
 *
 * `<NotificationList>` claims while mounted and `<NotificationCenter>`
 * while its panel is open. A custom list built on `useNotifications()` that
 * renders `actionError` calls this in an effect and returns the release.
 */
export function claimActionErrors(inbox: InboxApi): () => void {
  claims.set(inbox, (claims.get(inbox) ?? 0) + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    claims.set(inbox, Math.max(0, (claims.get(inbox) ?? 0) - 1))
  }
}

/**
 * Whether a toast already reported this `actionError`: a list that shows
 * up later (the panel opened after the fact) leaves it out of its banner,
 * so the same failure is not announced a second time.
 */
export function actionErrorAnnounced(error: unknown): boolean {
  return typeof error === 'object' && error !== null && announced.has(error)
}

/**
 * Shows an error toast when an inbox action fails (`actionError`) while
 * nothing on screen would say so: an action run from an arrival toast with
 * the panel closed, a custom bell, a keyboard shortcut of the app. As in
 * the reference, the text is the `inbox_update_failed` translation, read at
 * the time of the failure. Load failures are each list's own (`error`) and
 * raise nothing; neither does a failed "seen" report, which nobody asked
 * for. Returns the disposer.
 */
export function connectActionErrorToasts(inbox: InboxApi, toast: ToastApi): () => void {
  let last = inbox.store.getSnapshot().actionError
  return inbox.store.subscribe(() => {
    const error = inbox.store.getSnapshot().actionError
    if (error === last) return
    const previous = last
    last = error
    // The failure turned out to be a row that had moved to the top (its 404
    // came before the arrival): nothing failed that the user should hear of.
    if (
      error === null &&
      previous !== null &&
      announced.has(previous) &&
      isRetiredFailure(previous)
    ) {
      toast.dismiss(ACTION_ERROR_TOAST_ID)
      return
    }
    if (error === null || (claims.get(inbox) ?? 0) > 0) return
    // A "seen" report the tracker sent on its own (often as its list goes
    // away): the user did nothing that failed.
    if (isUnpromptedFailure(error)) return
    announced.add(error)
    toast.error(trans('inbox_update_failed'), { id: ACTION_ERROR_TOAST_ID })
  })
}

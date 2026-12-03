// Adapted from inertiaui/notifications (js/toast.ts: `inboxStore.connect(inertia, { onFailure })`
// and `preferencesStore.connect(inertia, { onFailure })`), MIT, © Protone Media B.V.
import { trans } from '../ui/translations.js'
import { isRetiredFailure, type InboxApi } from './inbox_store.js'
import type { ToastApi } from './toast_store.js'

/**
 * The id of the toast of a failed inbox action. One id for every failure:
 * a second one while the toast is open replaces it instead of stacking.
 */
export const ACTION_ERROR_TOAST_ID = 'inbox:update-failed'

/**
 * The id of the toast of a preference that could not be saved: failures in
 * a row (two switches, a retry) replace it instead of stacking.
 */
export const PREFERENCES_ERROR_TOAST_ID = 'inbox:preferences-save-failed'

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
 * raise nothing; automatic actions (the "seen" reports, the snooze wake)
 * never set `actionError` at all, so they raise nothing either. Returns the
 * disposer.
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
    announced.add(error)
    toast.error(trans('inbox_update_failed'), { id: ACTION_ERROR_TOAST_ID })
  })
}

/**
 * The preferences store's `onFailure`: a switch could not be saved and went
 * back, which the table does not say by itself. As in the reference, the
 * text is the `inbox_preferences_save_failed` translation, read at the time
 * of the failure, whatever the status (the inbox's own requests never raise
 * the generic error toasts).
 */
export function preferencesFailureToast(toast: ToastApi): () => void {
  return () => {
    toast.error(trans('inbox_preferences_save_failed'), { id: PREFERENCES_ERROR_TOAST_ID })
  }
}

/**
 * The id of the toast of a push device that could not be removed (it came
 * back in the list): failures in a row replace it instead of stacking.
 */
export const PUSH_DEVICE_ERROR_TOAST_ID = 'inbox:push-remove-failed'

/**
 * The push store's `onFailure`: another device could not be removed, and
 * came back in the list, which does not say why by itself. The text is the
 * `inbox_push_remove_failed` translation, read at the time of the failure.
 */
export function pushFailureToast(toast: ToastApi): () => void {
  return () => {
    toast.error(trans('inbox_push_remove_failed'), { id: PUSH_DEVICE_ERROR_TOAST_ID })
  }
}

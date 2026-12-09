// Adapted from inertiaui/notifications (js/toast.ts: `inboxStore.connect(inertia, { onFailure })`
// and `preferencesStore.connect(inertia, { onFailure })`), MIT, © Protone Media B.V.
import { registerDefaults, trans } from '../ui/translations.js'
import { ITEM_TRANSLATIONS } from '../ui/translations/item.js'
import { isRetiredFailure, type InboxCountsApi } from './inbox_counts.js'
import type { ToastApi } from './toast_store.js'

/** The id of the failed-action toast; one id, so a repeat replaces it instead of stacking. */
export const ACTION_ERROR_TOAST_ID = 'inbox:update-failed'

/** The id of the preference-save-failed toast; repeats replace it. */
export const PREFERENCES_ERROR_TOAST_ID = 'inbox:preferences-save-failed'

/**
 * How many surfaces on screen show `actionError` themselves, per inbox: by its
 * counts' store, which the counts, the item and the whole inbox share.
 */
const claims = new WeakMap<object, number>()

/** The failures a toast already told the user about. */
const announced = new WeakSet<object>()

/**
 * Says that something on screen shows the inbox's `actionError` itself,
 * until the returned function is called. While a claim is held, a failed
 * action raises no toast.
 *
 * `<NotificationList>` and an open `<NotificationCenter>` claim it. A custom
 * list that renders `actionError` should call this in an effect.
 */
export function claimActionErrors(inbox: Pick<InboxCountsApi, 'store'>): () => void {
  const key = inbox.store
  claims.set(key, (claims.get(key) ?? 0) + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    claims.set(key, Math.max(0, (claims.get(key) ?? 0) - 1))
  }
}

/** Whether a toast already reported this `actionError`, so a list opened later can skip it. */
export function actionErrorAnnounced(error: unknown): boolean {
  return typeof error === 'object' && error !== null && announced.has(error)
}

/**
 * Shows an error toast (`inbox_update_failed`) when an inbox action fails
 * while nothing on screen would say so, such as an action run from an
 * arrival toast with the panel closed. Load failures and automatic actions
 * raise nothing. `toast` may be a lookup, read at each failure (`null`: no
 * toasts, nothing shows). Returns the disposer.
 */
export function connectActionErrorToasts(
  inbox: InboxCountsApi,
  toast: ToastApi | (() => ToastApi | null)
): () => void {
  registerDefaults(ITEM_TRANSLATIONS)
  const toasts = typeof toast === 'function' ? toast : () => toast
  let last = inbox.store.getSnapshot().actionError
  return inbox.store.subscribe(() => {
    const error = inbox.store.getSnapshot().actionError
    if (error === last) return
    const previous = last
    last = error
    // A 404 on a row that had moved to the top: nothing the user should hear of.
    if (
      error === null &&
      previous !== null &&
      announced.has(previous) &&
      isRetiredFailure(previous)
    ) {
      toasts()?.dismiss(ACTION_ERROR_TOAST_ID)
      return
    }
    if (error === null || (claims.get(inbox.store) ?? 0) > 0) return
    const current = toasts()
    if (!current) return
    announced.add(error)
    current.error(trans('inbox_update_failed'), { id: ACTION_ERROR_TOAST_ID })
  })
}

/**
 * The preferences store's `onFailure`: a switch could not be saved and went
 * back. Shows `inbox_preferences_save_failed` whatever the status, as the
 * inbox's own requests never raise the generic error toasts.
 */
export function preferencesFailureToast(toast: ToastApi): () => void {
  return () => {
    toast.error(trans('inbox_preferences_save_failed'), { id: PREFERENCES_ERROR_TOAST_ID })
  }
}

/** The id of the push-device-removal toast; repeats replace it. */
export const PUSH_DEVICE_ERROR_TOAST_ID = 'inbox:push-remove-failed'

/** The push store's `onFailure`: shows `inbox_push_remove_failed` when a device could not be removed. */
export function pushFailureToast(toast: ToastApi): () => void {
  return () => {
    toast.error(trans('inbox_push_remove_failed'), { id: PUSH_DEVICE_ERROR_TOAST_ID })
  }
}

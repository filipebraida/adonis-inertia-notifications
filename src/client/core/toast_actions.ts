// The toast functions `useToasts()` hands out, bound once per toast store.
import type { ToastApi } from './toast_store.js'

/**
 * What `useToasts()` returns besides the toasts: the `toast` helper's
 * functions, bound to this client.
 */
export type ToastActions = Omit<ToastApi, 'store' | 'clear' | 'destroy' | 'configure'>

const actionsCache = new WeakMap<ToastApi, ToastActions>()

/** Internal (components): a client's toast functions, bound once. */
export function toastActionsOf(api: ToastApi): ToastActions {
  let actions = actionsCache.get(api)
  if (!actions) {
    // Leave out the store and the client's setup and teardown, as the `toast` helper does.
    const { store, clear, destroy, configure, ...rest } = api
    void store
    void clear
    void destroy
    void configure
    actions = rest
    actionsCache.set(api, actions)
  }
  return actions
}

import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'

import type { ToastApi, ToastState, VisibleToast } from '../core/index.js'
import { attachToaster } from '../core/toast_store.js'
import { resolveClientStores, type ClientStores } from './client.js'

/**
 * What `useToasts()` returns besides the toasts: the same functions as the
 * `toast` helper, bound to this client. `runAction(id, index, event?)` runs
 * an action of one of the toasts, as the Toaster's buttons do.
 */
export type ToastActions = Omit<ToastApi, 'store' | 'clear' | 'destroy' | 'configure'>

/** Bound once per toast store, for stable identities across renders. */
const actionsCache = new WeakMap<ToastApi, ToastActions>()

function actionsOf({ toast: api }: ClientStores): ToastActions {
  let actions = actionsCache.get(api)
  if (!actions) {
    // Everything but the store and what belongs to the client's setup and
    // teardown (`configure`, `clear`, `destroy`), as the `toast` helper. The
    // api's functions close over their store, so they are already stable.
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

/**
 * The toasts of the Toaster with the given name, or of the unnamed Toaster
 * without one (`closing` ones included, for exit animations; the queued ones
 * are only counted in `state.queued`), and the functions that manage them:
 * for a Toaster with markup of your own. `state` is the whole store, every
 * Toaster's toasts.
 */
export function useToasts(
  name?: string | null
): { toasts: VisibleToast[]; state: ToastState } & ToastActions {
  const held = useRef<ClientStores | null>(null)
  const stores = (held.current = resolveClientStores(held.current))
  const { toast } = stores
  const state = useSyncExternalStore(
    toast.store.subscribe,
    toast.store.getSnapshot,
    toast.store.getServerSnapshot
  )
  // An empty name is the unnamed Toaster, as in `<Toaster name="">`.
  const own = name || null
  const toasts = useMemo(
    () => state.toasts.filter((item) => item.toaster === own),
    [state.toasts, own]
  )
  // Markup of your own shows these toasts: the store must not warn that
  // nothing shows them.
  useLayoutEffect(() => attachToaster(toast, own), [toast, own])
  return { toasts, state, ...actionsOf(stores) }
}

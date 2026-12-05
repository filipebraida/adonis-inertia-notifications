import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'

import { toastActionsOf, type ToastActions } from '../core/bound_actions.js'
import type { ToastState, VisibleToast } from '../core/index.js'
import { attachToaster } from '../core/toast_store.js'
import { resolveClientStores, type ClientStores } from '../core/client_stores.js'

export type { ToastActions } from '../core/bound_actions.js'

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
  return { toasts, state, ...toastActionsOf(stores) }
}

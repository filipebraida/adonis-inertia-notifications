import { useLayoutEffect, useMemo, useSyncExternalStore } from 'react'

import { toastActionsOf, type ToastActions } from '../core/toast_actions.js'
import type { ToastState, VisibleToast } from '../core/index.js'
import { attachToaster } from '../core/toast_store.js'
import { inertToasts } from '../core/inert/toasts.js'
import { useClientPart } from './use_part.js'

export type { ToastActions } from '../core/toast_actions.js'

/**
 * The toasts of the named Toaster (the unnamed one without a name) and the
 * functions that manage them, for a Toaster with markup of your own.
 * `closing` toasts are included for exit animations; queued ones are only
 * counted in `state.queued`. `state` is the whole store.
 */
export function useToasts(
  name?: string | null
): { toasts: VisibleToast[]; state: ToastState } & ToastActions {
  const toast = useClientPart('toasts', 'useToasts()', inertToasts)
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
  // Your own markup shows these toasts: the store must not warn that none does.
  useLayoutEffect(() => attachToaster(toast, own), [toast, own])
  return { toasts, state, ...toastActionsOf(toast) }
}

// Adapted from inertiaui/notifications (vue/src/useToasts.ts), MIT, © Protone Media B.V.
import { computed, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'

import type { ToastActions } from '../core/toast_actions.js'
import { attachToaster, type ToastState, type VisibleToast } from '../core/toast_store.js'
import { inertToasts } from '../core/inert/toasts.js'
import { startsFromServer } from './provided.js'
import { inSetup, useClient, useExternalStore, whileActive } from './use_store.js'

export type { ToastActions } from '../core/toast_actions.js'

/** What `useToasts` returns: two read-only refs, and the toast functions. */
export type UseToasts = {
  readonly toasts: Readonly<Ref<VisibleToast[]>>
  readonly state: Readonly<Ref<ToastState>>
} & ToastActions

/**
 * The toasts of the Toaster with the given name (the unnamed one without a name), including
 * `closing` ones for exit animations; queued ones are only counted in `state.queued`. Also the
 * functions that manage them, for a Toaster with your own markup. `state` is the whole store. A
 * ref or getter follows a changing name.
 */
export function useToasts(name?: MaybeRefOrGetter<string | null | undefined>): UseToasts {
  inSetup('useToasts')
  const client = useClient()
  const api = client.part('toasts', inertToasts, 'useToasts()')
  const fromServer = startsFromServer()
  const state = useExternalStore(
    () => api.value.store,
    () => (fromServer ? api.value.store.getServerSnapshot() : api.value.store.getSnapshot())
  )
  // An empty name is the unnamed Toaster, as in `<Toaster name="">`.
  const own = computed(() => toValue(name) || null)
  const toasts = computed(() => state.value.toasts.filter((item) => item.toaster === own.value))
  // Your own markup shows these toasts, so the store must not warn that nothing does. Browser
  // only, once mounted.
  whileActive(() =>
    watch(
      [api, own],
      ([current, toaster], _previous, onCleanup) => onCleanup(attachToaster(current, toaster)),
      { immediate: true, flush: 'sync' }
    )
  )
  return { toasts, state, ...client.toast }
}

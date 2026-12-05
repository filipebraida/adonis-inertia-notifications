// Adapted from inertiaui/notifications (vue/src/useToasts.ts), MIT, © Protone Media B.V.
import { computed, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'

import type { ToastActions } from '../core/bound_actions.js'
import { attachToaster, type ToastState, type VisibleToast } from '../core/toast_store.js'
import { startsFromServer } from './provider.js'
import { inSetup, useClient, useExternalStore, whileActive } from './use_store.js'

export type { ToastActions } from '../core/bound_actions.js'

/** What `useToasts` returns: two read-only refs, and the toast functions. */
export type UseToasts = {
  readonly toasts: Readonly<Ref<VisibleToast[]>>
  readonly state: Readonly<Ref<ToastState>>
} & ToastActions

/**
 * The toasts of the Toaster with the given name, or of the unnamed Toaster
 * without one (`closing` ones included, for exit animations; the queued ones
 * are only counted in `state.queued`), and the functions that manage them:
 * for a Toaster with markup of your own. `state` is the whole store, every
 * Toaster's toasts. A ref or a getter follows a name that changes.
 */
export function useToasts(name?: MaybeRefOrGetter<string | null | undefined>): UseToasts {
  inSetup('useToasts')
  const client = useClient()
  const api = computed(() => client.stores.value.toast)
  const fromServer = startsFromServer()
  const state = useExternalStore(
    () => api.value.store,
    () => (fromServer ? api.value.store.getServerSnapshot() : api.value.store.getSnapshot())
  )
  // An empty name is the unnamed Toaster, as in `<Toaster name="">`.
  const own = computed(() => toValue(name) || null)
  const toasts = computed(() => state.value.toasts.filter((item) => item.toaster === own.value))
  // Markup of your own shows these toasts: the store must not warn that
  // nothing shows them. In the browser only, once mounted.
  whileActive(() =>
    watch(
      [api, own],
      ([current, toaster], _previous, onCleanup) => onCleanup(attachToaster(current, toaster)),
      { immediate: true, flush: 'sync' }
    )
  )
  return { toasts, state, ...client.toast }
}

// Adapted from inertiaui/notifications (vue/src/useToasts.ts), MIT, © Protone Media B.V.
import {
  computed,
  onBeforeUnmount,
  onMounted,
  toValue,
  watch,
  type MaybeRefOrGetter,
  type Ref,
  type WatchStopHandle,
} from 'vue'

import { toastActionsOf, type ToastActions } from '../core/bound_actions.js'
import { resolveClientStores } from '../core/client_stores.js'
import { attachToaster, type ToastState, type VisibleToast } from '../core/toast_store.js'
import { startsFromServer } from './provider.js'
import { useExternalStore } from './use_store.js'

export type { ToastActions } from '../core/bound_actions.js'

/**
 * The toasts of the Toaster with the given name, or of the unnamed Toaster
 * without one (`closing` ones included, for exit animations; the queued ones
 * are only counted in `state.queued`), and the functions that manage them:
 * for a Toaster with markup of your own. `state` is the whole store, every
 * Toaster's toasts. A ref or a getter follows a name that changes.
 */
export function useToasts(name?: MaybeRefOrGetter<string | null | undefined>): {
  toasts: Readonly<Ref<VisibleToast[]>>
  state: Readonly<Ref<ToastState>>
} & ToastActions {
  const stores = resolveClientStores(null)
  const { toast } = stores
  const fromServer = startsFromServer()
  const state = useExternalStore(toast.store, () =>
    fromServer ? toast.store.getServerSnapshot() : toast.store.getSnapshot()
  )
  // An empty name is the unnamed Toaster, as in `<Toaster name="">`.
  const own = computed(() => toValue(name) || null)
  const toasts = computed(() => state.value.toasts.filter((item) => item.toaster === own.value))
  // Markup of your own shows these toasts: the store must not warn that
  // nothing shows them. In the browser only, once mounted.
  let stop: WatchStopHandle | undefined
  onMounted(() => {
    stop = watch(own, (current, _previous, onCleanup) => onCleanup(attachToaster(toast, current)), {
      immediate: true,
      flush: 'sync',
    })
  })
  onBeforeUnmount(() => stop?.())
  return { toasts, state, ...toastActionsOf(stores) }
}

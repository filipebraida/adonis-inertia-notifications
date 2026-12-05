// Adapted from inertiaui/notifications (vue/src/useNotifications.ts), MIT, © Protone Media B.V.
import {
  onBeforeUnmount,
  onMounted,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
  type ShallowRef,
  type WatchStopHandle,
} from 'vue'

import type { ExternalStore } from '../core/store.js'

/**
 * Internal: Vue's `useSyncExternalStore`. The state starts from `first()`
 * (the server's or the provider's snapshot during the app's first render,
 * the live one after: see `startsFromServer`), and follows the store once
 * the component is mounted: subscribed in `onMounted`, which never runs on
 * the server, and released in `onBeforeUnmount`. Right after subscribing it
 * reads the snapshot again, since `subscribe` may change it without
 * notifying (the minute clock does).
 *
 * `store` may be a ref or a getter (a view named by a prop): when it names
 * another store, the old one is released and the new one read at once.
 */
export function useExternalStore<T>(
  store: MaybeRefOrGetter<ExternalStore<T>>,
  first: () => T
): Readonly<ShallowRef<T>> {
  const state = shallowRef(first())
  let stop: WatchStopHandle | undefined
  onMounted(() => {
    stop = watch(
      () => toValue(store),
      (current, _previous, onCleanup) => {
        onCleanup(current.subscribe(() => (state.value = current.getSnapshot())))
        state.value = current.getSnapshot()
      },
      { immediate: true, flush: 'sync' }
    )
  })
  onBeforeUnmount(() => stop?.())
  return state
}

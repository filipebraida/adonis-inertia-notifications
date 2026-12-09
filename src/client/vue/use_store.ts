// Adapted from inertiaui/notifications (vue/src/useNotifications.ts), MIT, © Protone Media B.V.
import {
  computed,
  getCurrentInstance,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  shallowReadonly,
  shallowRef,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
  type ShallowRef,
} from 'vue'

import {
  sharedActionsOf,
  toastActionsOf,
  type InboxSharedActions,
  type ToastActions,
} from '../core/bound_actions.js'
import { resolveClientStores, type ClientStores } from '../core/client_stores.js'
import { activeClient } from '../core/active_client.js'
import type { InboxView } from '../core/inbox_store.js'
import type { ExternalStore } from '../core/store.js'

/**
 * Internal: Vue's `useSyncExternalStore`. It starts from `first()` (the server's or provider's
 * snapshot during the first render, the live one after; see `startsFromServer`), then follows the
 * store: subscribed in `onMounted`, released in `onBeforeUnmount`, and re-read right after
 * subscribing because `subscribe` may change the snapshot silently (the minute clock does).
 * `store` may be a ref or getter.
 */
export function useExternalStore<T>(
  store: MaybeRefOrGetter<ExternalStore<T>>,
  first: () => T
): Readonly<ShallowRef<T>> {
  const state = shallowRef(first())
  whileActive(() =>
    watch(
      () => toValue(store),
      (current, _previous, onCleanup) => {
        onCleanup(current.subscribe(() => (state.value = current.getSnapshot())))
        state.value = current.getSnapshot()
      },
      { immediate: true, flush: 'sync' }
    )
  )
  // Read-only at runtime too: a write from the app warns and changes nothing.
  return shallowReadonly(state) as Readonly<ShallowRef<T>>
}

/** What `useClient` gives a component: the stores, and the client's functions following them. */
export interface ClientHandle {
  /** The stores of the active client: a new client (hot reload) replaces them while mounted. */
  stores: Readonly<ShallowRef<ClientStores>>
  /** The inbox's shared functions, each calling the current client's. */
  readonly shared: InboxSharedActions
  /** The toast functions, each calling the current client's. */
  readonly toast: ToastActions
  /**
   * Bumped when `<KeepAlive>` brings the component back, before its stores subscribe again. Read
   * it where a view is resolved by name: the held view may have been released and its name reused.
   */
  readonly activations: Readonly<ShallowRef<number>>
}

const handles = new WeakMap<object, ClientHandle>()

/**
 /**
  * Internal: the client's stores for a component, resolved in `setup` (one handle per instance)
  * and followed once mounted, so after a hot reload (`destroy()`, then `initNotifications()`) the
  * component uses the new client. A destroyed client with no replacement is kept
  * (`resolveClientStores`). Nothing subscribes on the server.
  */
export function useClient(): ClientHandle {
  const instance = getCurrentInstance()
  const known = instance ? handles.get(instance) : undefined
  if (known) return known
  const stores = shallowRef(resolveClientStores(null))
  const activations = shallowRef(0)
  // Registered first so the instance's later hooks see it.
  if (instance) onActivated(() => activations.value++)
  let shared: InboxSharedActions | undefined
  let toast: ToastActions | undefined
  const handle: ClientHandle = {
    stores,
    activations: shallowReadonly(activations) as Readonly<ShallowRef<number>>,
    get shared() {
      return (shared ??= following(() => sharedActionsOf(stores.value)))
    },
    get toast() {
      return (toast ??= following(() => toastActionsOf(stores.value)))
    },
  }
  if (instance) handles.set(instance, handle)
  const follow = () => {
    const next = resolveClientStores(stores.value)
    if (next !== stores.value) stores.value = next
  }
  whileActive(() => {
    const stop = activeClient.subscribe(follow)
    // It may have changed between `setup` and now.
    follow()
    return stop
  })
  return handle
}

/** Functions with a stable identity that call the same-named one from `current()` at call time. */
export function following<T extends object>(current: () => T): T {
  const functions: Record<string, (...args: unknown[]) => unknown> = {}
  for (const key of Object.keys(current())) {
    functions[key] = (...args) =>
      (current() as Record<string, (...a: unknown[]) => unknown>)[key](...args)
  }
  return functions as T
}

/**
 * Throws when a composable runs outside a component's `setup` (a Pinia store, an `effectScope`,
 * after an `await` in a plain `setup`, an event handler): its refs would never follow the stores.
 * A call after a top-level `await` in `<script setup>` works.
 */
export function inSetup(name: string): void {
  const instance = getCurrentInstance()
  // In `setup` Vue has not set the render function yet; from `onBeforeMount` on it has.
  if (instance && !instance.isMounted && !(instance as { render?: unknown }).render) return
  throw new Error(
    `[adonis-inertia-notifications] ${name}() must be called in a component's setup (or after an await in <script setup>), not in a lifecycle hook or later`
  )
}

/**
 * Runs `start` while the component is in the page: from mount or `<KeepAlive>` activation to
 * deactivation or unmount (the function `start` returns stops it). Never on the server.
 */
export function whileActive(start: () => () => void): void {
  let stop: (() => void) | null = null
  const on = () => {
    stop ??= start()
  }
  const off = () => {
    stop?.()
    stop = null
  }
  onMounted(on)
  onActivated(on)
  onDeactivated(off)
  onBeforeUnmount(off)
}

/**
 * Internal: the view a component reads by name, resolved again on `<KeepAlive>` activation, since
 * the store releases a view on the microtask after its last reader leaves and its name may be
 * reused.
 */
export function useInboxView(client: ClientHandle, name: () => string): ComputedRef<InboxView> {
  return computed(() => {
    void client.activations.value
    return client.stores.value.inbox.view(name())
  })
}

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
import { activeClient } from '../core/init.js'
import type { InboxView } from '../core/inbox_store.js'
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
   * Bumped when `<KeepAlive>` brings the component back, before any of its
   * stores subscribe again: read it where a view is resolved by name
   * (`inbox.view(name)`), so the component takes the view that holds the
   * name now. The one it held may have been released meanwhile, and its
   * name taken by another component's view; React resolves the view at
   * each render.
   */
  readonly activations: Readonly<ShallowRef<number>>
}

const handles = new WeakMap<object, ClientHandle>()

/**
 * Internal: the client's stores for a component, resolved in `setup` (one
 * handle per component instance, however many composables ask) and
 * followed once mounted: after `destroy()` and a new `initNotifications()`
 * (hot reload), the component reads and acts on the new client, as a React
 * component does on its next render. A destroyed client with no new one is
 * kept (`resolveClientStores`), so a component still mounted at `destroy()`
 * shows its last state. Nothing subscribes on the server.
 */
export function useClient(): ClientHandle {
  const instance = getCurrentInstance()
  const known = instance ? handles.get(instance) : undefined
  if (known) return known
  const stores = shallowRef(resolveClientStores(null))
  const activations = shallowRef(0)
  // Registered first: the instance's later hooks (its subscriptions) see it.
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

/**
 * Functions with a stable identity, each calling the one of the same name
 * in `current()` at the call (a `view` getter, a new client).
 */
export function following<T extends object>(current: () => T): T {
  const functions: Record<string, (...args: unknown[]) => unknown> = {}
  for (const key of Object.keys(current())) {
    functions[key] = (...args) =>
      (current() as Record<string, (...a: unknown[]) => unknown>)[key](...args)
  }
  return functions as T
}

/**
 * Throws when a composable runs outside a component's `setup`: a Pinia
 * store, an `effectScope`, after an `await` in a plain `setup` (no
 * instance), or a lifecycle hook or event handler of a mounted component
 * (the hooks it registers would never run). Its refs would never follow
 * the stores. Vue's rule for lifecycle hooks: called synchronously while
 * the component sets up; `<script setup>` restores the instance after a
 * top-level `await`, so a call there works.
 */
export function inSetup(name: string): void {
  const instance = getCurrentInstance()
  // In `setup` (also after an `await` in `<script setup>`) Vue has not set
  // the render function yet; from `onBeforeMount` on, it has.
  if (instance && !instance.isMounted && !(instance as { render?: unknown }).render) return
  throw new Error(
    `[adonis-inertia-notifications] ${name}() must be called in a component's setup (or after an await in <script setup>), not in a lifecycle hook or later`
  )
}

/**
 * Runs `start` while the component is in the page: from its mount, or its
 * activation under `<KeepAlive>`, to its deactivation or unmount (the
 * function `start` returns stops it). Never on the server.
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
 * Internal: the view a component reads, by name, resolved again when
 * `<KeepAlive>` brings the component back (`activations`): the one it held
 * may have been released while it was away (the store releases a view on
 * the microtask after its last reader leaves, and empties it), and its name
 * taken by another component's view. React resolves it at each render.
 */
export function useInboxView(client: ClientHandle, name: () => string): ComputedRef<InboxView> {
  return computed(() => {
    void client.activations.value
    return client.stores.value.inbox.view(name())
  })
}

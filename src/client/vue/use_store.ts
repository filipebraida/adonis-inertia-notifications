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

import { toastActionsOf, type ToastActions } from '../core/toast_actions.js'
import { activeClient } from '../core/active_client.js'
import type { InboxApi, InboxView } from '../core/inbox_store.js'
import type { InertiaBindings } from '../core/inertia.js'
import type { NotificationsPart } from '../core/parts.js'
import type { ToastApi } from '../core/toast_store.js'
import {
  useBindings,
  useOptionalPart,
  usePart,
  type ClientPartName,
  type ClientParts,
} from '../core/part_lookup.js'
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

/** What `useClient` gives a component: the parts it asks for, and the client's functions. */
export interface ClientHandle {
  /**
   * The `name` part of the active client: a new client (hot reload) replaces it while mounted.
   * Throws in the browser when the client lacks it and there is no `start` to start it with; on
   * the server it is `inert()`. Ask in `setup`.
   */
  part<K extends ClientPartName>(
    name: K,
    inert: () => ClientParts[K],
    component?: string,
    start?: () => NotificationsPart
  ): Readonly<ShallowRef<ClientParts[K]>>
  /** Like `part`, for a component that can do without it: a client that lacks it gets `inert()`. */
  optionalPart<K extends ClientPartName>(
    name: K,
    inert: () => ClientParts[K]
  ): Readonly<ShallowRef<ClientParts[K]>>
  /** The bindings `runAction` visits through. */
  readonly bindings: Readonly<ShallowRef<InertiaBindings>>
  /** The toast functions, each calling the current client's. Ask for `toasts` first. */
  readonly toast: ToastActions
  /**
   * Bumped when `<KeepAlive>` brings the component back, before its stores subscribe again. Read
   * it where a view is resolved by name: the held view may have been released and its name reused.
   */
  readonly activations: Readonly<ShallowRef<number>>
}

interface Asked {
  ref: ShallowRef<unknown>
  inert: () => unknown
  component: string | undefined
  optional: boolean
  start?: () => NotificationsPart
}

const handles = new WeakMap<object, ClientHandle>()

/**
 * Internal: the client for a component, one handle per instance. Each part it asks for is resolved
 * then and followed once mounted, so after a hot reload (`destroy()`, then `initNotifications()`)
 * the component uses the new client; a destroyed client with no replacement is kept. Throws in the
 * browser before `initNotifications`. Nothing subscribes on the server.
 */
export function useClient(): ClientHandle {
  const instance = getCurrentInstance()
  const known = instance ? handles.get(instance) : undefined
  if (known) return known
  const bindings = shallowRef(useBindings(null))
  const asked = new Map<ClientPartName, Asked>()
  const activations = shallowRef(0)
  // Registered first so the instance's later hooks see it.
  if (instance) onActivated(() => activations.value++)
  let toast: ToastActions | undefined
  const handle: ClientHandle = {
    bindings: shallowReadonly(bindings) as Readonly<ShallowRef<InertiaBindings>>,
    activations: shallowReadonly(activations) as Readonly<ShallowRef<number>>,
    part(name, inert, component, start) {
      let entry = asked.get(name)
      if (!entry) {
        const ref = shallowRef<unknown>(usePart(name, null, component, inert, start))
        entry = { ref, inert, component, optional: false, start }
        asked.set(name, entry)
      }
      return entry.ref as Readonly<ShallowRef<ClientParts[typeof name]>>
    },
    optionalPart(name, inert) {
      let entry = asked.get(name)
      if (!entry) {
        const ref = shallowRef<unknown>(useOptionalPart(name, null, inert))
        entry = { ref, inert, component: undefined, optional: true }
        asked.set(name, entry)
      }
      return entry.ref as Readonly<ShallowRef<ClientParts[typeof name]>>
    },
    get toast() {
      const api = asked.get('toasts')?.ref as ShallowRef<ToastApi> | undefined
      if (!api) throw new Error('[adonis-inertia-notifications] ask for the "toasts" part first')
      return (toast ??= following(() => toastActionsOf(api.value)))
    },
  }
  if (instance) handles.set(instance, handle)
  const follow = () => {
    const nextBindings = useBindings(bindings.value)
    if (nextBindings !== bindings.value) bindings.value = nextBindings
    for (const [name, entry] of asked) {
      const held = entry.ref.value as ClientParts[typeof name]
      const inert = entry.inert as () => ClientParts[typeof name]
      const next = entry.optional
        ? useOptionalPart(name, held, inert)
        : usePart(name, held, entry.component, inert, entry.start)
      if (next !== entry.ref.value) entry.ref.value = next
    }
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
export function useInboxView(
  client: ClientHandle,
  inbox: Readonly<ShallowRef<InboxApi>>,
  name: () => string
): ComputedRef<InboxView> {
  return computed(() => {
    void client.activations.value
    return inbox.value.view(name())
  })
}

// Adapted from inertiaui/notifications (vue/src/usePush.ts), MIT, © Protone Media B.V.
import { computed, type ComputedRef, type Ref, type ShallowRef } from 'vue'

import type { PushState, PushStore } from '../core/push_store.js'
import { pushDeviceState, type PushDeviceState } from '../ui/push_device.js'
import { startsFromServer } from './provider.js'
import { following, inSetup, useClient, useExternalStore, type ClientHandle } from './use_store.js'

/** Web push on this device, one read-only ref per field, and the actions that change it. */
export type UsePush = {
  readonly [K in keyof PushState]: Readonly<Ref<PushState[K]>>
} & {
  /**
   * The `data-state` of the device control in this state, or `null` while
   * the app sends no pushes or the browser has no web push.
   */
  readonly deviceState: Readonly<Ref<PushDeviceState | null>>
  /**
   * Turns push on for this device. Call it from a click handler: it asks
   * for the notification permission first, which browsers only show after
   * a user gesture.
   */
  enable: PushStore['enable']
  /** Turns push off for this device: the server first, then the browser. */
  disable: PushStore['disable']
  /** Loads the user's devices into `devices`, such as when a list of them shows. */
  loadDevices: PushStore['loadDevices']
  /** Removes another device, which leaves `devices` at once; use `disable()` for this one. */
  removeDevice: PushStore['removeDevice']
}

/**
 * Whether this device receives push notifications, why it cannot, the
 * actions that turn push on and off, and the user's other devices, for a
 * device control of your own. Every component shares one store. The server
 * render (and the hydration) shows push as unavailable; the browser's state
 * follows once mounted: nothing reads the browser's push APIs on the
 * server. Call it in `setup`.
 */
export function usePush(): UsePush {
  inSetup('usePush')
  const { state, store } = usePushState(useClient())
  const fields: Record<string, Readonly<Ref<unknown>>> = {}
  for (const key of Object.keys(state.value)) {
    fields[key] = computed(() => (state.value as unknown as Record<string, unknown>)[key])
  }
  return {
    ...(fields as unknown as { readonly [K in keyof PushState]: Readonly<Ref<PushState[K]>> }),
    deviceState: computed(() => pushDeviceState(state.value)),
    ...pushActions(store),
  }
}

/**
 * Internal (components): the push store's state as one ref, the server's
 * until mounted when the component starts from the server.
 */
export function usePushState(client: ClientHandle): {
  state: Readonly<ShallowRef<PushState>>
  store: ComputedRef<PushStore>
} {
  const store = computed(() => client.stores.value.push)
  const fromServer = startsFromServer()
  const state = useExternalStore(
    () => store.value,
    () => (fromServer ? store.value.getServerSnapshot() : store.value.getSnapshot())
  )
  return { state, store }
}

/** Internal: the push actions, each calling the current client's store (a new client after a hot reload). */
export function pushActions(
  store: ComputedRef<PushStore>
): Pick<PushStore, 'enable' | 'disable' | 'loadDevices' | 'removeDevice'> {
  return following(() => {
    const current = store.value
    return {
      enable: current.enable,
      disable: current.disable,
      loadDevices: current.loadDevices,
      removeDevice: current.removeDevice,
    }
  })
}

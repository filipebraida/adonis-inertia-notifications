// Adapted from inertiaui/notifications (vue/src/usePush.ts), MIT, © Protone Media B.V.
import { computed, type Ref, type ShallowRef } from 'vue'

import type { PushState, PushStore } from '../core/push_store.js'
import { inertPush } from '../core/inert/push.js'
import { pushDeviceState, type PushDeviceState } from '../ui/push_device.js'
import { pushActions, usePushStateOf } from './push_state.js'
import { inSetup, useClient, type ClientHandle } from './use_store.js'

export { pushActions } from './push_state.js'

/** Web push on this device, one read-only ref per field, and the actions that change it. */
export type UsePush = {
  readonly [K in keyof PushState]: Readonly<Ref<PushState[K]>>
} & {
  /**
   * The `data-state` of the device control, or `null` while the app sends no pushes or the browser
   * lacks web push.
   */
  readonly deviceState: Readonly<Ref<PushDeviceState | null>>
  /**
   * Turns push on for this device. Call it from a click handler: browsers show the permission
   * prompt only after a user gesture.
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
 * Whether this device receives push, why it cannot, the actions that turn push on and off, and the
 * user's other devices, for a device control of your own. Every component shares one store. The
 * server render and hydration show push as unavailable; the browser's state follows once mounted.
 * Call it in `setup`.
 */
export function usePush(): UsePush {
  inSetup('usePush')
  const { state, store } = usePushState(useClient(), 'usePush()')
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

/** Internal (components): `usePushStateOf` over the client's push part. */
export function usePushState(
  client: ClientHandle,
  component: string
): {
  state: Readonly<ShallowRef<PushState>>
  store: Readonly<Ref<PushStore>>
} {
  const store = client.part('push', inertPush, component)
  return { state: usePushStateOf(store), store }
}

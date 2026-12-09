// Adapted from inertiaui/notifications (react/src/usePush.ts), MIT, © Protone Media B.V.
import { useMemo, useSyncExternalStore } from 'react'

import type { PushState, PushStore } from '../core/push_store.js'
import { pushDeviceState, type PushDeviceState } from '../ui/push_device.js'
import { inertPush } from '../core/inert/push.js'
import { useClientPart, useOptionalClientPart } from './use_part.js'

/** Web push on this device, and the actions that change it. */
export interface UsePush extends PushState {
  /** The `data-state` of the device control, or `null` while the app sends no pushes or the browser has no web push. */
  deviceState: PushDeviceState | null
  /** Turns push on for this device. Call it from a click handler: browsers only ask for the permission after a user gesture. */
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
 * render and hydration show push as unavailable.
 */
export function usePush(): UsePush {
  return usePushFor('usePush()')
}

/** Internal: `usePush`, with the component named in the missing-part message. */
export function usePushFor(component: string): UsePush {
  return usePushOf(useClientPart('push', component, inertPush))
}

/** Internal: `usePush` for the preferences screen, which shows no control for a client without push. */
export function useOptionalPush(): UsePush {
  return usePushOf(useOptionalClientPart('push', inertPush))
}

function usePushOf(store: PushStore): UsePush {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot)
  return useMemo(
    () => ({
      ...state,
      deviceState: pushDeviceState(state),
      enable: store.enable,
      disable: store.disable,
      loadDevices: store.loadDevices,
      removeDevice: store.removeDevice,
    }),
    [state, store]
  )
}

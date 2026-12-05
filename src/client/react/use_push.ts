// Adapted from inertiaui/notifications (react/src/usePush.ts), MIT, © Protone Media B.V.
import { useMemo, useRef, useSyncExternalStore } from 'react'

import type { PushState, PushStore } from '../core/push_store.js'
import { pushDeviceState, type PushDeviceState } from '../ui/push_device.js'
import { resolveClientStores, type ClientStores } from '../core/client_stores.js'

/** Web push on this device, and the actions that change it. */
export interface UsePush extends PushState {
  /**
   * The `data-state` of the device control in this state, or `null` while
   * the app sends no pushes or the browser has no web push.
   */
  deviceState: PushDeviceState | null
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
 * follows right after.
 */
export function usePush(): UsePush {
  const held = useRef<ClientStores | null>(null)
  const stores = (held.current = resolveClientStores(held.current))
  const store = stores.push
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

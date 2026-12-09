import { useMemo, useSyncExternalStore } from 'react'

import { pushOff } from '../core/push_off.js'
import type { PushStore } from '../core/push_store.js'
import { pushDeviceState } from '../ui/push_device.js'
import { useOptionalClientPart } from './use_part.js'
import type { UsePush } from './use_push.js'

/** Internal: `usePush` over a given store. */
export function usePushOf(store: PushStore): UsePush {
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

/**
 * Internal: `usePush` for the preferences screen. Without the push part it
 * reads push as off, so no device control shows and no store is built.
 */
export function useOptionalPush(): UsePush {
  return usePushOf(useOptionalClientPart('push', () => pushOff))
}

import type { Ref, ShallowRef } from 'vue'

import type { PushState, PushStore } from '../core/push_store.js'
import { startsFromServer } from './provided.js'
import { following, useExternalStore } from './use_store.js'

/**
 * Internal (components): the push store's state as one ref, starting from the server's state until
 * mounted.
 */
export function usePushStateOf(store: Readonly<Ref<PushStore>>): Readonly<ShallowRef<PushState>> {
  const fromServer = startsFromServer()
  return useExternalStore(
    () => store.value,
    () => (fromServer ? store.value.getServerSnapshot() : store.value.getSnapshot())
  )
}

/** Internal: the push actions, bound to the current client's store. */
export function pushActions(
  store: Readonly<Ref<PushStore>>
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

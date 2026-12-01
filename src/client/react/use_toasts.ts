import { useSyncExternalStore } from 'react'

import type { ToastData } from '../../wire.js'
import type { ToastApi } from '../core/index.js'
import { useClientStores } from './client.js'

export type ToastActions = Omit<ToastApi, 'store'>

/** Bound once per toast store, for stable identities across renders. */
const actionsCache = new WeakMap<ToastApi, ToastActions>()

function actionsOf(api: ToastApi): ToastActions {
  let actions = actionsCache.get(api)
  if (!actions) {
    actions = {
      show: api.show,
      success: api.success,
      info: api.info,
      warning: api.warning,
      error: api.error,
      dismiss: api.dismiss,
      pause: api.pause,
      resume: api.resume,
    }
    actionsCache.set(api, actions)
  }
  return actions
}

/** The visible toasts and the functions that manage them. */
export function useToasts(): { toasts: ToastData[] } & ToastActions {
  const { toast } = useClientStores()
  const state = useSyncExternalStore(
    toast.store.subscribe,
    toast.store.getSnapshot,
    toast.store.getServerSnapshot
  )
  return { toasts: state.toasts, ...actionsOf(toast) }
}

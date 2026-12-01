import { useRef, useSyncExternalStore } from 'react'

import type { ActionData, ToastData } from '../../wire.js'
import { runAction, type ToastApi } from '../core/index.js'
import { resolveClientStores, type ClientStores } from './client.js'

export type ToastActions = Omit<ToastApi, 'store'> & {
  /** Runs a toast action (visit, external link or DOM event) through this client. */
  runAction(action: ActionData): void
}

/** Bound once per toast store, for stable identities across renders. */
const actionsCache = new WeakMap<ToastApi, ToastActions>()

function actionsOf({ toast: api, bindings }: ClientStores): ToastActions {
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
      runAction: (action) => runAction(action, bindings),
    }
    actionsCache.set(api, actions)
  }
  return actions
}

/** The visible toasts and the functions that manage them. */
export function useToasts(): { toasts: ToastData[] } & ToastActions {
  const held = useRef<ClientStores | null>(null)
  const stores = (held.current = resolveClientStores(held.current))
  const { toast } = stores
  const state = useSyncExternalStore(
    toast.store.subscribe,
    toast.store.getSnapshot,
    toast.store.getServerSnapshot
  )
  return { toasts: state.toasts, ...actionsOf(stores) }
}

import { useRef, useSyncExternalStore } from 'react'

import type { ActionData } from '../../wire.js'
import { runAction, type ToastApi, type ToastState, type VisibleToast } from '../core/index.js'
import { resolveClientStores, type ClientStores } from './client.js'

export type ToastActions = Omit<ToastApi, 'store' | 'clear' | 'destroy'> & {
  /** Runs an action (visit, external link or DOM event) through this client, outside any toast. */
  runAction(action: ActionData): void
}

/** Bound once per toast store, for stable identities across renders. */
const actionsCache = new WeakMap<ToastApi, ToastActions>()

function actionsOf({ toast: api, bindings }: ClientStores): ToastActions {
  let actions = actionsCache.get(api)
  if (!actions) {
    // Everything but the store, `clear` and `destroy` (which belong to the
    // client's teardown). The api's functions close over their store, so
    // they are already stable.
    const { store, clear, destroy, ...rest } = api
    void store
    void clear
    void destroy
    actions = { ...rest, runAction: (action) => void runAction(action, bindings) }
    actionsCache.set(api, actions)
  }
  return actions
}

/**
 * The toasts on screen (`closing` ones included, for exit animations; the
 * queued ones are only counted in `state.queued`) and the functions that
 * manage them.
 */
export function useToasts(): { toasts: VisibleToast[]; state: ToastState } & ToastActions {
  const held = useRef<ClientStores | null>(null)
  const stores = (held.current = resolveClientStores(held.current))
  const { toast } = stores
  const state = useSyncExternalStore(
    toast.store.subscribe,
    toast.store.getSnapshot,
    toast.store.getServerSnapshot
  )
  return { toasts: state.toasts, state, ...actionsOf(stores) }
}

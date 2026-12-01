import { useRef, useSyncExternalStore } from 'react'

import type { ActionData } from '../../wire.js'
import { runAction, type InboxApi, type InboxState } from '../core/index.js'
import { resolveClientStores, type ClientStores } from './client.js'

export type InboxActions = Omit<InboxApi, 'store' | 'hydrate' | 'receive' | 'onChange'> & {
  /** Runs a notification action (visit, external link or DOM event) through this client. */
  runAction(action: ActionData): void
}

/**
 * Bound once per inbox, so the functions handed to components keep their
 * identity across renders and are safe in effect dependency lists.
 */
const actionsCache = new WeakMap<InboxApi, InboxActions>()

function actionsOf({ inbox, bindings }: ClientStores): InboxActions {
  let actions = actionsCache.get(inbox)
  if (!actions) {
    actions = {
      load: inbox.load,
      loadMore: inbox.loadMore,
      read: inbox.read,
      unread: inbox.unread,
      archive: inbox.archive,
      unarchive: inbox.unarchive,
      remove: inbox.remove,
      complete: inbox.complete,
      markAllRead: inbox.markAllRead,
      markAllSeen: inbox.markAllSeen,
      refresh: inbox.refresh,
      runAction: (action) => runAction(action, bindings),
    }
    actionsCache.set(inbox, actions)
  }
  return actions
}

/** The inbox state and its actions. */
export function useNotifications(): InboxState & InboxActions {
  const held = useRef<ClientStores | null>(null)
  const stores = (held.current = resolveClientStores(held.current))
  const { inbox } = stores
  const state = useSyncExternalStore(
    inbox.store.subscribe,
    inbox.store.getSnapshot,
    inbox.store.getServerSnapshot
  )
  return { ...state, ...actionsOf(stores) }
}

import { useSyncExternalStore } from 'react'

import type { InboxApi, InboxState } from '../core/index.js'
import { useClientStores } from './client.js'

export type InboxActions = Omit<InboxApi, 'store' | 'hydrate' | 'receive' | 'onChange'>

/**
 * Bound once per inbox, so the functions handed to components keep their
 * identity across renders and are safe in effect dependency lists.
 */
const actionsCache = new WeakMap<InboxApi, InboxActions>()

function actionsOf(inbox: InboxApi): InboxActions {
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
    }
    actionsCache.set(inbox, actions)
  }
  return actions
}

/** The inbox state and its actions. */
export function useNotifications(): InboxState & InboxActions {
  const { inbox } = useClientStores()
  const state = useSyncExternalStore(
    inbox.store.subscribe,
    inbox.store.getSnapshot,
    inbox.store.getServerSnapshot
  )
  return { ...state, ...actionsOf(inbox) }
}

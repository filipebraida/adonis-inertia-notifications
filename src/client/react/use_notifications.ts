import { useRef, useSyncExternalStore } from 'react'

import type { ActionData, InboxItem } from '../../wire.js'
import type { ActionClick } from '../core/toast_store.js'
import {
  runAction,
  runItemAction,
  type InboxApi,
  type InboxState,
  type InboxView,
} from '../core/index.js'
import { resolveClientStores, type ClientStores } from './client.js'

/** The actions every view shares (they apply to all of them). */
export type InboxSharedActions = Pick<
  InboxApi,
  'read' | 'unread' | 'archive' | 'unarchive' | 'remove' | 'complete' | 'batch' | 'open' | 'refresh'
> & {
  /** Runs a notification action (visit, external link or DOM event) through this client. */
  runAction(action: ActionData): void
  /**
   * Runs an item's action (`runItemAction` through this client): saves its
   * `result` once it succeeded; `pendingActions` shows it while it runs.
   * Pass the click event of a link action: a modified or middle click is
   * left to the browser and only marks the item read (and completes it).
   */
  runItemAction(item: InboxItem, index: number, event?: ActionClick): Promise<void>
  /** Clears `actionError`, the last failed action. */
  clearActionError(): void
}

/**
 * The actions of one view: its loads, its error, its arrivals pill, and the
 * bulk changes, bounded by what this view shows.
 */
export type InboxViewActions = Pick<
  InboxView,
  'load' | 'loadMore' | 'clearError' | 'holdArrivals' | 'showPending'
> & {
  markAllRead(scope?: { category?: string | null }): Promise<void>
  markAllSeen(): Promise<void>
  archiveAll(scope?: { category?: string | null }): Promise<void>
}

export type InboxActions = InboxSharedActions & InboxViewActions

export interface UseNotificationsOptions {
  /**
   * Which list to read; created on first use, released when the last
   * component reading it unmounts. Defaults to `'default'` (never released).
   */
  view?: string
}

/**
 * Bound once per inbox (and per view), so the functions handed to
 * components keep their identity across renders and are safe in effect
 * dependency lists.
 */
const sharedCache = new WeakMap<InboxApi, InboxSharedActions>()
const viewCache = new WeakMap<InboxView, InboxViewActions>()

/** Internal (components): the shared actions of a client, bound once. */
export function sharedActionsOf({ inbox, bindings }: ClientStores): InboxSharedActions {
  let actions = sharedCache.get(inbox)
  if (!actions) {
    actions = {
      read: inbox.read,
      unread: inbox.unread,
      archive: inbox.archive,
      unarchive: inbox.unarchive,
      remove: inbox.remove,
      complete: inbox.complete,
      batch: inbox.batch,
      open: inbox.open,
      refresh: inbox.refresh,
      clearActionError: inbox.clearError,
      runAction: (action) => runAction(action, bindings),
      runItemAction: (item, index, event) => runItemAction(inbox, item, index, bindings, event),
    }
    sharedCache.set(inbox, actions)
  }
  return actions
}

function viewActionsOf(inbox: InboxApi, view: InboxView): InboxViewActions {
  let actions = viewCache.get(view)
  if (!actions) {
    const scoped = { view: view.name }
    actions = {
      markAllRead: (scope) => inbox.markAllRead({ ...scope, ...scoped }),
      markAllSeen: () => inbox.markAllSeen(scoped),
      archiveAll: (scope) => inbox.archiveAll({ ...scope, ...scoped }),
      load: view.load,
      loadMore: view.loadMore,
      clearError: view.clearError,
      holdArrivals: view.holdArrivals,
      showPending: view.showPending,
    }
    viewCache.set(view, actions)
  }
  return actions
}

/**
 * The inbox state and its actions: what every list shares (counts, config,
 * `actionError`) merged with one list (`'default'` unless `view` names
 * another). `error` is that list's load error.
 */
export function useNotifications(opts: UseNotificationsOptions = {}): InboxState & InboxActions {
  const held = useRef<ClientStores | null>(null)
  const stores = (held.current = resolveClientStores(held.current))
  const { inbox } = stores
  // Idempotent: the view is created on first use and kept by name.
  const view = inbox.view(opts.view)
  const shared = useSyncExternalStore(
    inbox.store.subscribe,
    inbox.store.getSnapshot,
    inbox.store.getServerSnapshot
  )
  const list = useSyncExternalStore(
    view.store.subscribe,
    view.store.getSnapshot,
    view.store.getServerSnapshot
  )
  return { ...shared, ...list, ...sharedActionsOf(stores), ...viewActionsOf(inbox, view) }
}

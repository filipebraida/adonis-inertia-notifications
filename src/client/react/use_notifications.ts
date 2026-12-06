import { useCallback, useContext, useMemo, useRef, useSyncExternalStore } from 'react'

import { sharedActionsOf, viewActionsOf, type InboxActions } from '../core/bound_actions.js'
import type { InboxState } from '../core/index.js'
import {
  DEFAULT_VIEW,
  serverViewState,
  type InboxSharedState,
  type InboxViewInitial,
} from '../core/inbox_store.js'
import { resolveClientStores, type ClientStores } from '../core/client_stores.js'
import { InboxSnapshotContext, ViewInitialContext } from './notifications_provider.js'

export type { InboxActions, InboxSharedActions, InboxViewActions } from '../core/bound_actions.js'

export interface UseNotificationsOptions {
  /** Which list to read. Created on first use, released when its last reader unmounts. Defaults to `'default'`. */
  view?: string
  /**
   * Where the view starts when nothing renders it yet: its scope and the
   * first page the server rendered (`inbox.page()`). The server render and
   * hydration use it too. Ignored once the view is rendered or loaded. Keep
   * it stable (`useMemo`).
   *
   * Its `items` are kept without a request on hydration and on a visit the
   * server just sent with the same inbox `revision`. Elsewhere they show at
   * once and the view reloads once in the background.
   */
  initial?: InboxViewInitial
}

const subscribeNothing = () => () => {}
const notHydrating = () => false
const isHydrating = () => true

/**
 * The inbox state and its actions: what every list shares (counts, config,
 * `actionError`) merged with one list. `error` is that list's load error.
 */
export function useNotifications(opts: UseNotificationsOptions = {}): InboxState & InboxActions {
  const held = useRef<ClientStores | null>(null)
  const stores = (held.current = resolveClientStores(held.current))
  const { inbox } = stores
  const name = opts.view ?? DEFAULT_VIEW
  const view = inbox.view(name)
  const scoped = useContext(ViewInitialContext)
  const initial = opts.initial ?? (scoped?.view === name ? scoped.initial : undefined)
  // True while React hydrates the server's markup.
  const hydrating = useSyncExternalStore(subscribeNothing, notHydrating, isHydrating)
  // Before the first read, so the first browser render starts where the
  // server's did. Never on the server: its stores outlive the request.
  if (initial && typeof window !== 'undefined') view.prime(initial, { hydrating })
  const shared = useSharedState(stores)
  const serverView = useMemo(() => (initial ? serverViewState(initial) : null), [initial])
  const getServerView = useCallback(
    () => serverView ?? view.store.getServerSnapshot(),
    [serverView, view]
  )
  const list = useSyncExternalStore(view.store.subscribe, view.store.getSnapshot, getServerView)
  return { ...shared, ...list, ...sharedActionsOf(stores), ...viewActionsOf(inbox, view) }
}

/** Internal: the shared state, with the provider's snapshot as the server's. */
export function useSharedState({ inbox }: ClientStores): InboxSharedState {
  const snapshot = useContext(InboxSnapshotContext)
  const serverShared = snapshot?.shared
  const getServerShared = useCallback(
    () => serverShared ?? inbox.store.getServerSnapshot(),
    [serverShared, inbox]
  )
  return useSyncExternalStore(inbox.store.subscribe, inbox.store.getSnapshot, getServerShared)
}

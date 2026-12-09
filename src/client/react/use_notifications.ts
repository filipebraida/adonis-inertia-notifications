import { useCallback, useContext, useMemo, useSyncExternalStore } from 'react'

import { sharedActionsOf, viewActionsOf, type InboxActions } from '../core/bound_actions.js'
import type { InboxState } from '../core/index.js'
import {
  DEFAULT_VIEW,
  serverViewState,
  type InboxSharedState,
  type InboxViewInitial,
} from '../core/inbox_store.js'
import { inertInbox } from '../core/inert/inbox.js'
import type { ExternalStore } from '../core/store.js'
import { useClientBindings, useClientPart } from './use_part.js'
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
  const inbox = useClientPart('inbox', 'useNotifications()', inertInbox)
  const bindings = useClientBindings()
  const name = opts.view ?? DEFAULT_VIEW
  const view = inbox.view(name)
  const scoped = useContext(ViewInitialContext)
  const initial = opts.initial ?? (scoped?.view === name ? scoped.initial : undefined)
  // True while React hydrates the server's markup.
  const hydrating = useSyncExternalStore(subscribeNothing, notHydrating, isHydrating)
  // Before the first read, so the first browser render starts where the
  // server's did. Never on the server: its stores outlive the request.
  if (initial && typeof window !== 'undefined') view.prime(initial, { hydrating })
  const shared = useSharedState(inbox)
  const serverView = useMemo(() => (initial ? serverViewState(initial) : null), [initial])
  const getServerView = useCallback(
    () => serverView ?? view.store.getServerSnapshot(),
    [serverView, view]
  )
  const list = useSyncExternalStore(view.store.subscribe, view.store.getSnapshot, getServerView)
  return { ...shared, ...list, ...sharedActionsOf(inbox, bindings), ...viewActionsOf(inbox, view) }
}

/** Internal: the shared state, with the provider's snapshot as the server's. */
export function useSharedState(counts: {
  store: ExternalStore<InboxSharedState>
}): InboxSharedState {
  const { store } = counts
  const snapshot = useContext(InboxSnapshotContext)
  const serverShared = snapshot?.shared
  const getServerShared = useCallback(
    () => serverShared ?? store.getServerSnapshot(),
    [serverShared, store]
  )
  return useSyncExternalStore(store.subscribe, store.getSnapshot, getServerShared)
}

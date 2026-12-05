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
  /**
   * Which list to read; created on first use, released when the last
   * component reading it unmounts. Defaults to `'default'` (never released).
   */
  view?: string
  /**
   * Where the view starts when nothing renders it yet: its scope, and the
   * first page the server rendered (`inbox.page()`). It is also what the
   * server renders, and what the browser's hydration renders, so both agree
   * (with `NotificationsProvider` for the shared state). Ignored once the
   * view is rendered or loaded. Keep it stable (`useMemo`).
   *
   * Its `items` are kept without a request on the app's first render (the
   * hydration), and on a visit whose page the server just sent with the
   * same inbox `revision`. Anywhere else (a page restored from history or
   * the prefetch cache, a client-side visit, a component mounted later)
   * they show at once and the view reloads once in the background.
   */
  initial?: InboxViewInitial
}

const subscribeNothing = () => () => {}
const notHydrating = () => false
const isHydrating = () => true

/**
 * The inbox state and its actions: what every list shares (counts, config,
 * `actionError`) merged with one list (`'default'` unless `view` names
 * another). `error` is that list's load error.
 */
export function useNotifications(opts: UseNotificationsOptions = {}): InboxState & InboxActions {
  const held = useRef<ClientStores | null>(null)
  const stores = (held.current = resolveClientStores(held.current))
  const { inbox } = stores
  const name = opts.view ?? DEFAULT_VIEW
  // Idempotent: the view is created on first use and kept by name.
  const view = inbox.view(name)
  const scoped = useContext(ViewInitialContext)
  const initial = opts.initial ?? (scoped?.view === name ? scoped.initial : undefined)
  // Whether this render is React hydrating the server's markup: the page
  // load's own rows, which need no second look (see `InboxView.prime`).
  const hydrating = useSyncExternalStore(subscribeNothing, notHydrating, isHydrating)
  // Before the first read, so the browser's first render (the hydration
  // included) starts where the server's did. A no-op once anything renders
  // the view; never on the server, whose stores outlive the request.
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

/**
 * Internal (components): the shared state, with the provider's snapshot
 * (`NotificationsProvider`) as the server's and the hydration's.
 */
export function useSharedState({ inbox }: ClientStores): InboxSharedState {
  const snapshot = useContext(InboxSnapshotContext)
  const serverShared = snapshot?.shared
  const getServerShared = useCallback(
    () => serverShared ?? inbox.store.getServerSnapshot(),
    [serverShared, inbox]
  )
  return useSyncExternalStore(inbox.store.subscribe, inbox.store.getSnapshot, getServerShared)
}

import { useCallback, useContext, useMemo, useRef, useSyncExternalStore } from 'react'

import type { ActionData, InboxItem } from '../../wire.js'
import type { ActionClick } from '../core/toast_store.js'
import {
  runAction,
  runItemAction,
  type InboxApi,
  type InboxState,
  type InboxView,
} from '../core/index.js'
import {
  DEFAULT_VIEW,
  serverViewState,
  type InboxSharedState,
  type InboxViewInitial,
} from '../core/inbox_store.js'
import { resolveClientStores, type ClientStores } from './client.js'
import { InboxSnapshotContext, ViewInitialContext } from './notifications_provider.js'

/** The actions every view shares (they apply to all of them). */
export type InboxSharedActions = Pick<
  InboxApi,
  | 'read'
  | 'unread'
  | 'archive'
  | 'unarchive'
  | 'remove'
  | 'complete'
  | 'snooze'
  | 'unsnooze'
  | 'mute'
  | 'unmute'
  | 'mutes'
  | 'unmuteGroup'
  | 'batch'
  | 'open'
  | 'refresh'
  | 'pause'
  | 'resume'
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
  'load' | 'loadMore' | 'verify' | 'reload' | 'clearError' | 'holdArrivals' | 'showPending'
> & {
  markAllRead(scope?: { category?: string | null }): Promise<void>
  /** Silent: a failure sets no `actionError` (no banner, no toast). */
  markAllSeen(): Promise<void>
  /** With `onlyRead`, archives only what was read (the reference's "archive read"). */
  archiveAll(scope?: { category?: string | null; onlyRead?: boolean }): Promise<void>
}

export type InboxActions = InboxSharedActions & InboxViewActions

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
      snooze: inbox.snooze,
      unsnooze: inbox.unsnooze,
      mute: inbox.mute,
      unmute: inbox.unmute,
      mutes: inbox.mutes,
      unmuteGroup: inbox.unmuteGroup,
      batch: inbox.batch,
      open: inbox.open,
      refresh: inbox.refresh,
      pause: inbox.pause,
      resume: inbox.resume,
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
      verify: view.verify,
      reload: view.reload,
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

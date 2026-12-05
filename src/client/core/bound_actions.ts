// The action objects the framework layers hand out (`useNotifications`,
// `useToasts` and their twins): a client's store methods, bound once per
// store so their identity holds across renders.
import type { ActionData, InboxItem } from '../../wire.js'
import { runAction, runItemAction } from './actions.js'
import type { ClientStores } from './client_stores.js'
import type { InboxApi, InboxView } from './inbox_store.js'
import type { ActionClick, ToastApi } from './toast_store.js'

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

/**
 * What `useToasts()` returns besides the toasts: the same functions as the
 * `toast` helper, bound to this client. `runAction(id, index, event?)` runs
 * an action of one of the toasts, as the Toaster's buttons do.
 */
export type ToastActions = Omit<ToastApi, 'store' | 'clear' | 'destroy' | 'configure'>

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

/** Internal (components): the actions of one view, bound once. */
export function viewActionsOf(inbox: InboxApi, view: InboxView): InboxViewActions {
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

/** Bound once per toast store, for stable identities across renders. */
const actionsCache = new WeakMap<ToastApi, ToastActions>()

/** Internal (components): a client's toast functions, bound once. */
export function toastActionsOf({ toast: api }: ClientStores): ToastActions {
  let actions = actionsCache.get(api)
  if (!actions) {
    // Everything but the store and what belongs to the client's setup and
    // teardown (`configure`, `clear`, `destroy`), as the `toast` helper. The
    // api's functions close over their store, so they are already stable.
    const { store, clear, destroy, configure, ...rest } = api
    void store
    void clear
    void destroy
    void configure
    actions = rest
    actionsCache.set(api, actions)
  }
  return actions
}

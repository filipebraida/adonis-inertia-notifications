// The action objects the framework hooks hand out, bound once per store so
// their identity holds across renders.
import type { ActionData, InboxItem } from '../../wire.js'
import { runAction, runItemAction } from './actions.js'
import type { ClientStores } from './client_stores.js'
import type { InboxApi, InboxView } from './inbox_store.js'
import type { ActionClick, ToastApi } from './toast_store.js'

/** The actions every view shares. */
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
   * Runs an item's action (`runItemAction` through this client). Pass the
   * click event of a link action so a modified or middle click is left to
   * the browser.
   */
  runItemAction(item: InboxItem, index: number, event?: ActionClick): Promise<void>
  /** Clears `actionError`, the last failed action. */
  clearActionError(): void
}

/** The actions of one view: loads, error, arrivals pill and bulk changes scoped to it. */
export type InboxViewActions = Pick<
  InboxView,
  'load' | 'loadMore' | 'verify' | 'reload' | 'clearError' | 'holdArrivals' | 'showPending'
> & {
  markAllRead(scope?: { category?: string | null }): Promise<void>
  /** Silent: a failure sets no `actionError` (no banner, no toast). */
  markAllSeen(): Promise<void>
  /** With `onlyRead`, archives only what was read. */
  archiveAll(scope?: { category?: string | null; onlyRead?: boolean }): Promise<void>
}

export type InboxActions = InboxSharedActions & InboxViewActions

/**
 * What `useToasts()` returns besides the toasts: the `toast` helper's
 * functions, bound to this client.
 */
export type ToastActions = Omit<ToastApi, 'store' | 'clear' | 'destroy' | 'configure'>

/** Stable identities, so the functions are safe in effect dependency lists. */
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

const actionsCache = new WeakMap<ToastApi, ToastActions>()

/** Internal (components): a client's toast functions, bound once. */
export function toastActionsOf({ toast: api }: ClientStores): ToastActions {
  let actions = actionsCache.get(api)
  if (!actions) {
    // Leave out the store and the client's setup and teardown, as the `toast` helper does.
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

import type { InboxHttp } from './http.js'
import {
  aliasCounts,
  createInboxCounts,
  type CountsHandle,
  type InboxApiOptions,
  type InboxCountsApi,
  type InboxSharedState,
} from './inbox_counts.js'
import {
  aliasItems,
  createInboxItems,
  type InboxItemsApi,
  type ItemsHandle,
} from './inbox_items.js'
import { createInboxList, type InboxListApi, type InboxViewState } from './inbox_list.js'

export {
  SECOND_REREAD_MS,
  catchUpBeforeLive,
  isRetiredFailure,
  onInboxReset,
  refreshAfterLoss,
  serverSharedState,
  setInboxRealtime,
  unreadCount,
  type InboxApiOptions,
  type InboxClock,
  type InboxPage,
  type InboxPauseOptions,
  type InboxSharedState,
} from './inbox_counts.js'
export {
  fetchInboxItem,
  inboxStats,
  itemHref,
  listedItem,
  onAnnouncementEnd,
  onInboxReplace,
  onInboxSnooze,
  setPendingAction,
  type AnnouncementEnd,
  type OpenClick,
} from './inbox_items.js'
export {
  DEFAULT_VIEW,
  serverViewState,
  type InboxBatchAction,
  type InboxView,
  type InboxViewInitial,
  type InboxViewState,
  type LoadOptions,
  type MarkAllScope,
} from './inbox_list.js'

/** The shared state and the default view, merged (what `useNotifications()` returns). */
export type InboxState = InboxSharedState & InboxViewState

/** The whole inbox: the counts, the single-item actions and the lists. */
export interface InboxApi extends InboxCountsApi, InboxItemsApi, InboxListApi {}

/**
 * The inbox as the browser sees it: one shared state and any number of named lists
 * ("views"). An action, a realtime message or a reload reaches every view; each
 * decides whether an item enters it.
 *
 * Every change produces a new state; untouched items keep their identity. Errors
 * never reject: they land in `actionError` or the view's `error`.
 */
export function createInboxApi(http: InboxHttp, options: InboxApiOptions = {}): InboxApi {
  const counts = createInboxCounts(http, options)
  const items = createInboxItems(counts, http, options)
  return composeInboxApi(counts, items, createInboxList(counts, items, http, options))
}

/**
 * One object over the three parts, with the same functions. It stands for the counts
 * and the item wherever those take their own api.
 */
export function composeInboxApi(
  counts: CountsHandle,
  items: ItemsHandle,
  list: { api: InboxListApi }
): InboxApi {
  const api: InboxApi = { ...counts.api, ...items.api, ...list.api }
  aliasCounts(api, counts)
  aliasItems(api, items)
  return api
}

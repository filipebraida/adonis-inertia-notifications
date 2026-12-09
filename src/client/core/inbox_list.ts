import type { InboxItem, RealtimeMessage } from '../../wire.js'
import type { InboxHttpError } from './http.js'
import { normalizeItems, type InboxFilter } from './inbox_reducers.js'
import type { createStore, ExternalStore } from './store.js'

/** One list of the page (the panel, a full page, a widget), by name. */
export interface InboxViewState {
  filter: InboxFilter
  category: string | null
  /** A configured tab key, or `null` for the built-in filters alone. */
  tab: string | null
  items: InboxItem[]
  loaded: boolean
  nextCursor: string | null
  loading: boolean
  /** The last load of this list that failed. */
  error: InboxHttpError | Error | null
  /**
   * Whether `error` came from `loadMore()` (the next page): the rows loaded
   * so far are still the list. `false` for a failed first page or reload.
   */
  moreFailed: boolean
  /** Arrivals held behind the "N new" pill while `holdArrivals(true)`, newest first. */
  pending: InboxItem[]
  /** Whether `holdArrivals(true)` is on. */
  holding: boolean
  /**
   * Rows below this id are "to verify": a reload after missed messages read only the
   * first page, so they may be stale. `verify()` reads them again; `null` when none.
   * A list calls it when the first such row scrolls into view.
   */
  verifyFrom: string | null
}

/** What a list shows. Omitted fields keep their current value; `null` clears. */
export interface LoadOptions {
  filter?: InboxFilter
  category?: string | null
  tab?: string | null
}

export interface InboxView {
  readonly name: string
  store: ExternalStore<InboxViewState>
  /**
   * Loads the first page, replacing the items. A filter alone is accepted
   * (`load('unread')`). A new load supersedes one still in flight.
   */
  load(opts?: InboxFilter | LoadOptions): Promise<void>
  /** The next page. Rows "to verify" are checked in the background once it landed. */
  loadMore(): Promise<void>
  /**
   * Reads again every row "to verify" and merges them: rows read replace their
   * copies, listed rows of the range that they lack leave, and new rows enter where
   * they sort. Background: no `loading` or `error`. A call while a check runs joins
   * it.
   */
  verify(): Promise<void>
  /** Clears this view's load error. */
  clearError(): void
  /**
   * While on, new arrivals wait in `pending` instead of entering the list,
   * so rows do not move under the reader; turning it off shows them.
   * Counts move regardless.
   */
  holdArrivals(hold: boolean): void
  /** Moves `pending` to the top of the list. */
  showPending(): void
  /**
   * Starts an unused view on a scope, optionally with a first page the server
   * rendered (`inbox.page()`), shown without a request. Does nothing once the view
   * loaded, loads, or is rendered.
   *
   * The rows stay only if the next server page carries their `revision`; after any
   * other page, or none by the next macrotask, the view reloads once. `hydrating`
   * marks the app's first render over the server's markup.
   */
  prime(initial: InboxViewInitial, opts?: { hydrating?: boolean }): void
  /**
   * Reloads the view's scope in the background; the rows stay until the fresh first
   * page lands. With several pages loaded it merges instead of replacing, so a
   * reader deep in the list keeps the place. `load()` always replaces.
   */
  reload(): Promise<void>
}

/**
 * Where a view starts (`useNotifications({ view, initial })`): its scope,
 * and optionally the first page the server rendered with `inbox.page()`.
 */
export interface InboxViewInitial {
  filter?: InboxFilter
  tab?: string | null
  category?: string | null
  /** The first page, already rendered by the server: the view starts loaded with it. */
  items?: InboxItem[]
  /** The cursor of the page after `items` (`null`: there is none). */
  nextCursor?: string | null
  /** The inbox's revision when the server read `items`. Without it the rows are reloaded once. */
  revision?: string | null
  /**
   * The inbox's `latest` mark and `visible` count when `items` was read, to tell an
   * arrival the rows lack. Without them the first counts that carry a mark reload
   * the rows once.
   */
  latest?: string | null
  visible?: number
}

/** What `batch()` does. `'delete'` is `remove()` in bulk; `'snooze'` needs `until`. */
export type InboxBatchAction =
  'read' | 'unread' | 'seen' | 'archive' | 'unarchive' | 'delete' | 'snooze' | 'unsnooze'

/** What a bulk change covers. */
export interface MarkAllScope {
  category?: string | null
  /** The view acting (its rows set the `before` bound). */
  view?: string
}

/**
 * The most rows one tail check asks for: the server's default `maxPerPage`. A lower
 * one answers 422 and the check goes on in chunks.
 */
export const MAX_VERIFY_PAGE = 100

export const DEFAULT_VIEW = 'default'

export function initialView(): InboxViewState {
  return {
    filter: 'all',
    category: null,
    tab: null,
    items: [],
    loaded: false,
    nextCursor: null,
    loading: false,
    error: null,
    moreFailed: false,
    pending: [],
    holding: false,
    verifyFrom: null,
  }
}

/** A stable reference, like `SERVER_SHARED`. */
export const SERVER_VIEW: InboxViewState = Object.freeze(initialView())

/** The state a view starts in from `initial` (what `prime()` sets): its server snapshot. */
export function serverViewState(initial: InboxViewInitial): InboxViewState {
  return { ...initialView(), ...primed(initial) }
}

export function primed(initial: InboxViewInitial): Partial<InboxViewState> {
  const next: Partial<InboxViewState> = {}
  if (initial.filter !== undefined) next.filter = initial.filter
  if (initial.tab !== undefined) next.tab = initial.tab
  if (initial.category !== undefined) next.category = initial.category
  if (initial.items !== undefined) {
    // Rows a page rendered may come from an older server (a history entry).
    next.items = normalizeItems(initial.items)
    next.nextCursor = initial.nextCursor ?? null
    next.loaded = true
  }
  return next
}

/** Past this many messages during one fetch, reloading beats replaying. */
export const MAX_BUFFERED = 20
/** The server's limit of ids per batch request. */
export const BATCH_SIZE = 100

/** The newest (largest) id of a list; ids are UUIDv7, so they sort by time. */
export function newestId(items: InboxItem[]): string | undefined {
  let max: string | undefined
  for (const item of items) if (max === undefined || item.id > max) max = item.id
  return max
}

export type Scope = Pick<InboxViewState, 'filter' | 'category' | 'tab'>

/**
 * A message held for a view whose page is in flight, with the items the other views
 * listed when it came (an item archived in another list may enter this one on
 * replay).
 */
export interface Held {
  msg: RealtimeMessage
  known: Map<string, InboxItem>
}

/** A view's state and the bookkeeping of its fetches. */
export interface ViewCtl {
  core: ReturnType<typeof createStore<InboxViewState>>
  api: InboxView
  // Bumped by every list (re)load of this view and by a reset. A response
  // that comes back with an older number belongs to a superseded list.
  seq: number
  // Realtime messages (and this tab's own confirmed changes) received while a page
  // fetch is in flight. They are replayed on top of the page when it lands; `null`
  // when no fetch is pending. Past MAX_BUFFERED the replay gives way to a reload.
  buffered: Held[] | null
  overflowed: boolean
  // The fetches the buffer waits for; the replay runs once the last lands. A full
  // page supersedes earlier fetches and takes the buffer alone.
  owners: Set<number>
  nextOwner: number
  // Ids removed by delete/retract since this view's last full page. A late
  // item fetch or a failed action's restore must not bring them back.
  tombstones: Set<string>
  // A load asked for before the shared prop names the url (a mount effect can run
  // before Inertia's first page). It runs when the prop arrives (last scope wins),
  // or ends on a logout prop.
  waiting: { scope: Scope; done: Array<() => void> } | null
  // Who renders it. With none left, the view is dormant and released on the next
  // microtask; one never subscribed to (a prefetch) stays live.
  subscribers: number
  everSubscribed: boolean
  released: boolean
  name: string
  // How many pages the list was built from. Past one, a background reload merges its
  // first page instead of replacing the list.
  pages: number
  // Rows `prime()` put in that nothing has judged yet (see `judge`). Cleared by the
  // next page event, the deferred check, any load, release or logout.
  primed: PrimedRows | null
  // The size of a full first page that had a next one: the fallback chunk for tail
  // checks.
  pageSize: number | null
  // How many rows one tail check asks for at most (see `verifyTail`).
  verifyChunk: number
  // The tail check running, which a second `verify()` joins.
  verifying: Promise<void> | null
  // The filter the app asked for, when it differs from the fetched one: with
  // snoozing off a `snoozed` list fetches `all`.
  requested: InboxFilter | null
  // The newest `latest` mark this list was read with, from its own first pages only
  // (see `listsLatest`); `undefined` until one comes.
  latest: string | null | undefined
  // How many rows the visible list held when this list was read: set by its own
  // first pages, lowered by any reading with fewer (see `lowerVisible`).
  visible: number | undefined
  // Old ids of rows that moved to the top while arrivals were held: the row stays
  // (dead, actions on it do nothing) until `showPending()` swaps it for the new one.
  superseded: Set<string>
}

/** The revision primed rows came with, and whether the app's hydration rendered them. */
export interface PrimedRows {
  revision: string | null | undefined
  hydrating: boolean
}

import type { InboxCounts, InboxItem, InboxMuteEntry, RealtimeMessage } from '../../wire.js'
import {
  InboxAbortedError,
  type BatchRouteAction,
  type InboxHttp,
  type InboxHttpError,
} from './http.js'
import type { PageSource } from './inertia.js'
import {
  applyMute,
  applyToList,
  entersView,
  isSnoozed,
  replaceItem,
  restoreItem,
  staysInView,
  transitionItem,
  isAppliedAction,
  normalizeItems,
  type ChangeDetail,
  type IdAction,
  type InboxFilter,
} from './inbox_reducers.js'
import { createStore, type ExternalStore } from './store.js'
import {
  STUCK_WAKES,
  earliest,
  higherMark,
  newerMark,
  parseTime,
  toError,
  type CountsHandle,
  type InboxApiOptions,
} from './inbox_counts.js'
import {
  act,
  isAnnouncement,
  snoozeTime,
  type ItemsHandle,
  type ListParticipant,
} from './inbox_items.js'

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

/** The lists of the page, over the counts and the single-item actions. */
export interface InboxListApi {
  /**
   * The view of that name, created on first use. A non-default view is released on
   * the microtask after its last subscriber leaves; call `view(name)` again to get a
   * live one.
   */
  view(name?: string): InboxView
  /**
   * The user's muted threads (`GET /mutes`), newest first, at most 500. Rejects when
   * they cannot be read.
   */
  mutes(): Promise<InboxMuteEntry[]>
  /** Unmutes a thread by its group, with or without an item of it loaded. */
  unmuteGroup(group: string): Promise<void>
  /**
   * Marks every item read, or those of one category, up to the newest one shown by
   * the view in `view`, else by every loaded list outside the archive. Items in
   * `pending` never set the bound.
   */
  markAllRead(scope?: MarkAllScope): Promise<void>
  /**
   * Marks every item seen, bounded like `markAllRead`. Silent: a failure rolls back
   * and sets no `actionError`.
   */
  markAllSeen(scope?: Pick<MarkAllScope, 'view'>): Promise<void>
  /**
   * Archives every item, or those of one category, bounded like `markAllRead`. With
   * `onlyRead`, only items already read.
   */
  archiveAll(scope?: MarkAllScope & { onlyRead?: boolean }): Promise<void>
  /**
   * Applies an action to the given items, in requests of 100. `'seen'` fails
   * silently (no `actionError`). `'snooze'` needs `opts.until`. Resolves with the
   * ids the server took.
   */
  batch(action: InboxBatchAction, ids: string[], opts?: { until?: Date }): Promise<string[]>
  /** Forgets a view now: its answers in flight are ignored. `'default'` is never released. */
  releaseView(name: string): void
}

/**
 * The named lists ("views") over `counts` and `items`. They join the item as its
 * list participant and hook their part into the counts.
 */
export function createInboxList(
  countsPart: CountsHandle,
  itemsPart: ItemsHandle,
  http: InboxHttp,
  options: InboxApiOptions = {}
): { api: InboxListApi; destroy(): void } {
  const internal = countsPart.internal
  const {
    get,
    setCounts,
    takeAnswerCounts,
    clock,
    rearm,
    epoch,
    destroyed,
    realtimeLive,
    announcementsOn,
    writesInFlight,
  } = countsPart.internal
  const { serverNow } = countsPart.api
  const {
    runOptimistic,
    setGroupMute,
    groupUnmuted,
    startPageRead,
    endPageRead,
    isCached,
    fetchToPlace,
    muteSeq,
    withMutes,
    deleting,
    wasNotFound,
    isReplaced,
  } = itemsPart.internal
  const views = new Map<string, ViewCtl>()

  // What the list hooks into the counts, let go of by `destroy()`.
  const offs: Array<() => void> = []
  const track =
    <A extends unknown[]>(add: (...args: A) => () => void) =>
    (...args: A) => {
      offs.push(add(...args))
    }
  const onReset = track(internal.onReset)
  const onHydrate = track(internal.onHydrate)
  const onAnswer = track(internal.onAnswer)
  const onRefresh = track(internal.onRefresh)
  const onRealtime = track(internal.onRealtime)
  const onCatchUp = track(internal.onCatchUp)
  const onDestroy = track(internal.onDestroy)

  const defer = options.defer ?? ((fn: () => void) => void setTimeout(fn, 0))

  // Whether a page event reached the store yet. A part that hydrates after the first
  // one (a Suspense boundary, a lazy chunk) missed whatever happened since the page
  // loaded.
  let pageSeen = internal.pageSeen()

  /**
   * Arrivals without realtime, told by the `latest` mark of the counts. The largest
   * mark heard waits here until no page read or own write is in flight, then the
   * lists read with an older mark reload once (`settleArrivals`). A failed reload
   * leaves the list behind; the next answer tries again.
   */
  let heardLatest: string | undefined
  // The same for `InboxCounts.visible`: an item that comes back under its old id
  // (unarchived, unsnoozed elsewhere) raises it without moving the mark. The largest
  // heard above a list's.
  let heardVisible: number | undefined
  // The newest id an arrival message told: with realtime live, a newer `latest` that
  // no list holds came untold.
  let toldLatest: string | undefined
  // One entry per first page read in flight: the lowest `visible` any reading
  // carried since it started (see `lowerVisible`).
  const readsLow = new Set<{ low: number }>()
  // First page reads in flight (`fetchPage`): their marks may settle what was heard,
  // so nothing reloads before they land.
  let firstPagesInFlight = 0

  // The newest ids of the shared prop, the bound of "mark all" when no list is
  // loaded yet. Not state: nothing renders it.
  let latestIds: string[] = internal.lastProp()?.latestIds ?? []

  const vget = (v: ViewCtl) => v.core.get()
  const vpatch = (v: ViewCtl, next: Partial<InboxViewState>) => v.core.set({ ...vget(v), ...next })
  const scopeOf = (v: ViewCtl): Scope => {
    const { filter, category, tab } = vget(v)
    return { filter, category, tab }
  }
  const sameScope = (a: Scope, b: Scope) =>
    a.filter === b.filter && a.category === b.category && a.tab === b.tab

  /** The first copy of an item a view lists or holds, without building the whole map. */
  function findListed(id: string): InboxItem | undefined {
    for (const v of liveViews()) {
      const s = vget(v)
      const found = s.items.find((i) => i.id === id) ?? s.pending.find((i) => i.id === id)
      if (found) return found
    }
    return undefined
  }

  /** Every listed item (pending ones too), by id, as the views show it now. */
  function collectKnown(): Map<string, InboxItem> {
    const known = new Map<string, InboxItem>()
    for (const v of liveViews()) {
      const s = vget(v)
      for (const item of s.items) if (!known.has(item.id)) known.set(item.id, item)
      for (const item of s.pending) if (!known.has(item.id)) known.set(item.id, item)
    }
    return known
  }

  /**
   * Whether a view must not (re)list an item: deleted, or being deleted from here.
   * The latter is noted on the delete: if it fails, the item is fetched again.
   */
  function gone(v: ViewCtl, id: string) {
    return v.tombstones.has(id) || deleting(id)
  }

  // ---- buffering --------------------------------------------------------

  function openBuffer(v: ViewCtl, supersedes: boolean): number {
    const owner = ++v.nextOwner
    if (supersedes) v.owners.clear()
    v.owners.add(owner)
    if (v.buffered === null) v.buffered = []
    return owner
  }

  /** Replays the buffer once no fetch it waits for is left. */
  async function closeBuffer(v: ViewCtl, owner: number) {
    // A superseded fetch (or one from before a reset) leaves the buffer to its
    // owner.
    if (!v.owners.delete(owner) || v.owners.size > 0) return
    const held = v.buffered ?? []
    const reload = v.overflowed
    v.buffered = null
    v.overflowed = false
    if (reload) return reloadInBackground(v)
    // The counts were taken when each message came: taking them again would undo an
    // optimistic guess.
    for (const entry of held) await applyToView(v, entry)
  }

  function hold(v: ViewCtl, entry: Held) {
    if (v.overflowed || v.buffered === null) return
    v.buffered.push(entry)
    if (v.buffered.length > MAX_BUFFERED) {
      v.overflowed = true
      v.buffered = []
    }
  }

  // ---- loading ----------------------------------------------------------

  async function fetchPage(v: ViewCtl, given: Scope, background: boolean, markTail = false) {
    if (destroyed() || v.released) return
    // Snoozing off: the server lists `all` for `snoozed`, and so does this view.
    const scope: Scope =
      given.filter === 'snoozed' && !get().allowedActions.includes('snooze')
        ? { ...given, filter: 'all' }
        : given
    const mine = ++v.seq
    countsPart.internal.bumpPageSeq()
    firstPagesInFlight++
    // The lowest `visible` any reading carries while this page is out.
    const since = { low: Infinity }
    readsLow.add(since)
    // Whatever rows a page primed, this load replaces them.
    v.primed = null
    const owner = openBuffer(v, true)
    if (!background) {
      // Another list's rows must not show under this one while it loads.
      const switching = !sameScope(scope, scopeOf(v))
      vpatch(v, {
        loading: true,
        error: null,
        moreFailed: false,
        ...scope,
        ...(switching
          ? { items: [], loaded: false, nextCursor: null, pending: [], verifyFrom: null }
          : {}),
      })
    }
    const read = startPageRead()
    const muteStart = muteSeq()
    try {
      const res = await http.list({
        filter: scope.filter === 'all' ? undefined : scope.filter,
        tab: scope.tab,
        category: scope.category,
      })
      const listed = withMutes(
        endPageRead(read, normalizeItems(res.items), scope.filter),
        muteStart
      )
      if (mine === v.seq) {
        const s = vget(v)
        // A page read before an own delete reached the server may still hold the
        // item: it stays out until the answer.
        const page = listed.filter((i) => !deleting(i.id))
        // A background reload of a list several pages deep only knows the first
        // page. Replacing the list would cut the rows below from under the reader,
        // so the page is merged: it stands for every id down to `bottom`, and the
        // rows below stay with their cursor. Not when the page is the whole list,
        // nor when it ends above everything listed (rows may hide in the gap).
        const bottom = res.nextCursor
        const top = newestId([...s.items, ...s.pending])
        const merging =
          background &&
          s.loaded &&
          v.pages > 1 &&
          bottom !== null &&
          top !== undefined &&
          bottom <= top &&
          sameScope(scope, s)
        const below = (i: InboxItem) => merging && i.id < bottom!
        const tail = s.items.filter(below)
        let items = page
        let pending: InboxItem[] = []
        if (background && s.holding && s.loaded) {
          // A held list keeps its rows still: what the reload brings above the
          // newest row waits behind the pill. A held item the fresh page lacks was
          // deleted while its message was missed, so it must not come back.
          const shown = new Set(s.items.map((i) => i.id))
          const newest = newestId(s.items)
          const onPage = new Set(items.map((i) => i.id))
          pending = s.pending.filter((p) => onPage.has(p.id) || below(p))
          const held = new Set(pending.map((i) => i.id))
          for (const item of items) {
            if (shown.has(item.id) || held.has(item.id)) continue
            if (newest === undefined || item.id > newest) pending = restoreItem(pending, item)
          }
          const waiting = new Set(pending.map((i) => i.id))
          items = items.filter((i) => !waiting.has(i.id))
          // A superseded row (it moved to the top, its new one waits behind the
          // pill) is gone from the fresh page but stays until `showPending()`.
          for (const old of s.items) {
            if (v.superseded.has(old.id) && !below(old) && !items.some((i) => i.id === old.id)) {
              items = restoreItem(items, old)
            }
          }
          pending = pending.map((p) => page.find((i) => i.id === p.id) ?? p)
        }
        vpatch(v, {
          items: merging ? [...items, ...tail] : items,
          pending,
          nextCursor: merging ? s.nextCursor : res.nextCursor,
          // The rows below the fresh first page were not read again. If realtime
          // messages may have been lost (`markTail`), they are to verify
          // (`verify()`); a mark already there stays, never above the fresh page.
          verifyFrom:
            !merging || tail.length === 0
              ? null
              : markTail || (s.verifyFrom !== null && s.verifyFrom > bottom!)
                ? bottom
                : s.verifyFrom,
          loaded: true,
          loading: false,
          // A background reload that lands supersedes an earlier failure.
          error: null,
          moreFailed: false,
          ...scope,
        })
        setCounts(res.counts)
        // This list now shows what its mark stands for; lists read before it may
        // not.
        v.latest = higherMark(v.latest, res.counts.latest)
        // Never above what a reading said after this page was read.
        if (typeof res.counts.visible === 'number') {
          v.visible = Math.min(res.counts.visible, since.low)
        }
        hear(res.counts)
        rearm()
        if (!merging) {
          if (res.nextCursor !== null && res.items.length > 0) v.pageSize = res.items.length
          v.pages = 1
          // The rows below were not read again: what was deleted from them stays
          // deleted for a late fetch or a failed action's restore.
          v.tombstones.clear()
        }
      }
    } catch (error) {
      endPageRead(read, null, scope.filter)
      // A failed background refresh keeps the list it had; the next
      // revision change tries again.
      if (mine === v.seq) {
        vpatch(
          v,
          background
            ? { loading: false }
            : { loading: false, error: toError(error), moreFailed: false }
        )
      }
    }
    firstPagesInFlight--
    readsLow.delete(since)
    settleArrivals()
    await closeBuffer(v, owner)
  }

  /**
   * A view whose last subscriber left (released on the next microtask): it takes no
   * change, message or reload meanwhile. A view nobody ever subscribed to and the
   * default view stay live.
   */
  const dormant = (v: ViewCtl) => v.everSubscribed && v.subscribers === 0 && v.name !== DEFAULT_VIEW
  const liveViews = () => [...views.values()].filter((v) => !dormant(v))

  /** Forgets a view's list and fetch bookkeeping (on release). */
  function unload(v: ViewCtl) {
    v.seq++
    v.latest = undefined
    v.visible = undefined
    v.superseded.clear()
    v.primed = null
    v.pages = 0
    v.buffered = null
    v.overflowed = false
    v.owners.clear()
    v.tombstones.clear()
    const s = vget(v)
    if (s.loaded || s.items.length > 0 || s.pending.length > 0 || s.loading) {
      vpatch(v, {
        items: [],
        pending: [],
        loaded: false,
        nextCursor: null,
        loading: false,
        verifyFrom: null,
      })
    }
  }

  /**
   * Reloads a view without clearing what it shows; a dormant view is skipped.
   * `markTail`: realtime messages may have been lost, so the rows below a merged
   * first page are to verify.
   */
  function reloadInBackground(v: ViewCtl, markTail = false): Promise<void> {
    return dormant(v) ? Promise.resolve() : fetchPage(v, scopeOf(v), true, markTail)
  }

  function load(v: ViewCtl, opts: InboxFilter | LoadOptions = {}): Promise<void> {
    if (destroyed() || v.released) return Promise.resolve()
    const given = typeof opts === 'string' ? { filter: opts } : opts
    const current = scopeOf(v)
    const scope: Scope = {
      filter: given.filter ?? v.requested ?? current.filter,
      category: given.category === undefined ? current.category : given.category,
      tab: given.tab === undefined ? current.tab : given.tab,
    }
    v.requested = scope.filter
    if (get().ready) return fetchPage(v, scope, false)
    const switching = !sameScope(scope, current)
    vpatch(v, {
      loading: true,
      error: null,
      moreFailed: false,
      ...scope,
      ...(switching
        ? { items: [], loaded: false, nextCursor: null, pending: [], verifyFrom: null }
        : {}),
    })
    return new Promise((resolve) => {
      v.waiting = { scope, done: [...(v.waiting?.done ?? []), resolve] }
    })
  }

  function releaseWaiting(run: boolean) {
    for (const v of views.values()) {
      if (!v.waiting) continue
      const { scope, done } = v.waiting
      v.waiting = null
      const settle = () => done.forEach((resolve) => resolve())
      if (run) void fetchPage(v, scope, false).then(settle)
      else settle()
    }
  }

  async function loadMore(v: ViewCtl) {
    const s = vget(v)
    if (destroyed() || v.released) return
    if (!s.loaded || s.nextCursor === null || s.loading) return
    const mine = v.seq
    const cursor = s.nextCursor
    v.primed = null
    // The next page is read like a full page: messages wait for it and are replayed
    // on top.
    const owner = openBuffer(v, false)
    vpatch(v, { loading: true, error: null, moreFailed: false })
    const read = startPageRead()
    const muteStart = muteSeq()
    try {
      const res = await http.list({
        filter: s.filter === 'all' ? undefined : s.filter,
        tab: s.tab,
        category: s.category,
        cursor,
      })
      const listed = withMutes(endPageRead(read, normalizeItems(res.items), s.filter), muteStart)
      // Superseded by a load, which owns the loading flag from then on.
      if (mine === v.seq && vget(v).nextCursor !== cursor) {
        // A background reload replaced the first page (and the cursor) meanwhile:
        // this page follows a list that is no longer on screen.
        vpatch(v, { loading: false })
      } else if (mine === v.seq) {
        const current = vget(v)
        const known = new Set([...current.items, ...current.pending].map((i) => i.id))
        // A page read before a delete reached the server may still hold it.
        const fresh = listed.filter((i) => !known.has(i.id) && !gone(v, i.id))
        vpatch(v, {
          items: [...current.items, ...fresh],
          nextCursor: res.nextCursor,
          loading: false,
        })
        v.pages++
        // An arrival first seen here (no realtime): the first page is read
        // again, merged above the pages loaded, which stay.
        takeAnswerCounts(res.counts)
        rearm()
      }
    } catch (error) {
      endPageRead(read, null, s.filter)
      if (mine === v.seq) vpatch(v, { loading: false, error: toError(error), moreFailed: true })
    }
    await closeBuffer(v, owner)
    // The next page never waits for the tail check: it runs behind it.
    if (vget(v).verifyFrom !== null) void verifyTail(v)
  }

  /**
   * Reads again the rows to verify (below `verifyFrom`) and merges them (see
   * `InboxView.verify`): in one request when they fit the server's page size limit,
   * else in as few as needed. Background: a failure leaves the rows to verify. A
   * call while one runs joins it.
   */
  function verifyTail(v: ViewCtl): Promise<void> {
    if (destroyed() || v.released) return Promise.resolve()
    if (v.verifying) return v.verifying
    const s = vget(v)
    if (!s.loaded || s.verifyFrom === null) return Promise.resolve()
    const run = (async () => {
      try {
        while (await verifyStep(v)) {
          // Each step leaves `verifyFrom` where the next one starts.
        }
      } finally {
        v.verifying = null
      }
    })()
    v.verifying = run
    return run
  }

  /** One request of a tail check; `true` when rows below are still to verify. */
  async function verifyStep(v: ViewCtl): Promise<boolean> {
    const s = vget(v)
    if (destroyed() || v.released || !s.loaded || s.verifyFrom === null) return false
    const mine = v.seq
    const from = s.verifyFrom
    const count = s.items.filter((i) => i.id < from).length
    if (count === 0) {
      vpatch(v, { verifyFrom: null })
      return false
    }
    const perPage = Math.min(count, v.verifyChunk)
    const owner = openBuffer(v, false)
    const read = startPageRead()
    const muteStart = muteSeq()
    let again = false
    try {
      const res = await http.list({
        filter: s.filter === 'all' ? undefined : s.filter,
        tab: s.tab,
        category: s.category,
        cursor: from,
        perPage,
      })
      const listed = withMutes(endPageRead(read, normalizeItems(res.items), s.filter), muteStart)
      const current = vget(v)
      // A load or a reload since then decided what is to verify.
      if (mine === v.seq && current.verifyFrom === from) {
        // The page stands for every id from `from` down to its last row (`end`), or
        // to the end of the list.
        const end = res.nextCursor
        const inRange = (id: string) => id < from && (end === null || id >= end)
        const lowest = current.items[current.items.length - 1]?.id
        // Rows below the ones loaded belong to the next page (`loadMore`),
        // unless the list ends here.
        const loadedAll = end === null || current.nextCursor === null
        const held = new Set(current.pending.map((i) => i.id))
        const page = listed.filter(
          (i) =>
            !held.has(i.id) &&
            !gone(v, i.id) &&
            (loadedAll || lowest === undefined || i.id >= lowest)
        )
        const onPage = new Set(page.map((i) => i.id))
        // A listed row of the range the page lacks was deleted or moved out of this
        // list; the page's rows replace their copies or enter where they sort.
        let items = current.items.filter((i) => !inRange(i.id) || onPage.has(i.id))
        for (const item of page) items = restoreItem(items, item)
        const bottom = items[items.length - 1]?.id
        let verifyFrom: string | null = null
        if (end !== null && bottom !== undefined && end > bottom) {
          // Rows below the page are still to verify.
          verifyFrom = end
          again = true
        }
        vpatch(v, {
          items,
          verifyFrom,
          // The list ends here: nothing below to load.
          ...(end === null ? { nextCursor: null } : {}),
        })
        // An arrival first seen here (no realtime), as for a next page.
        takeAnswerCounts(res.counts)
        rearm()
      }
    } catch (error) {
      endPageRead(read, null, s.filter)
      // A server whose `maxPerPage` is below the request: use chunks of its page
      // size from now on, or, when unknown or no smaller, at most 20 rows and half
      // the refused size, down to one row, so the check never stops for good.
      const smaller =
        v.pageSize !== null && v.pageSize < perPage
          ? v.pageSize
          : Math.max(1, Math.min(20, Math.floor(perPage / 2)))
      if (
        error instanceof Error &&
        (error as InboxHttpError).status === 422 &&
        perPage > smaller &&
        mine === v.seq
      ) {
        v.verifyChunk = smaller
        again = true
      }
    }
    await closeBuffer(v, owner)
    return again
  }

  // ---- applying changes -------------------------------------------------

  /**
   * Applies a change to one view: its items change in place or leave; an item listed
   * elsewhere that now belongs here enters where it sorts, unless it is older than
   * the pages loaded so far.
   */
  function changeView(
    v: ViewCtl,
    action: IdAction,
    ids: Set<string>,
    known: Map<string, InboxItem>,
    now: string,
    detail: ChangeDetail = {}
  ) {
    const s = vget(v)
    const match = (i: InboxItem) => ids.has(i.id)
    let items = applyToList(s.items, s.filter, action, match, now, detail)
    let pending = applyToList(s.pending, s.filter, action, match, now, detail)
    if (s.loaded && action !== 'delete' && action !== 'retract') {
      const listed = new Set([...items, ...pending].map((i) => i.id))
      const oldest = s.nextCursor === null ? undefined : items[items.length - 1]?.id
      for (const id of ids) {
        const original = known.get(id)
        if (!original || listed.has(id) || gone(v, id)) continue
        const candidate =
          action === 'update'
            ? original
            : transitionItem(original, action, now, detail.result, detail.until)
        if (!entersView(candidate, s)) continue
        if (oldest !== undefined && candidate.id < oldest) continue
        // A held list keeps its rows still: what enters waits behind the pill.
        if (s.holding) pending = restoreItem(pending, candidate)
        else items = restoreItem(items, candidate)
      }
    }
    if (items !== s.items || pending !== s.pending) vpatch(v, { items, pending })
  }

  /** Whether an item at `id` sorts within the pages a view has loaded. */
  function withinLoaded(s: InboxViewState, id: string) {
    const oldest = s.nextCursor === null ? undefined : s.items[s.items.length - 1]?.id
    return oldest === undefined || id >= oldest
  }

  /**
   * Puts the server's copy of an item where it belongs in a view: in place, out (an
   * edit took it out of the category or tab) or in (an arrival or edit brought it
   * in). An item older than the pages loaded stays out; its page brings it, in
   * order.
   */
  function placeItem(v: ViewCtl, item: InboxItem, drop?: string) {
    const current = vget(v)
    // `drop`: a row that leaves in the same change (the old id of a row that moved
    // to the top), so no state shows the notification twice or not at all.
    const without = (list: InboxItem[]) =>
      drop !== undefined && list.some((i) => i.id === drop)
        ? list.filter((i) => i.id !== drop)
        : list
    // A held list keeps the old row where the reader sees it while the new one waits
    // behind the pill (see `superseded`).
    const keepOld = drop !== undefined && current.holding
    const s = {
      ...current,
      items: keepOld ? current.items : without(current.items),
      pending: without(current.pending),
    }
    let { items, pending } = s
    const place = () => {
      if (!s.loaded || gone(v, item.id)) return
      // The very copy is already there (two fetches ended on one answer).
      if (s.items.includes(item) || s.pending.includes(item)) return
      const inItems = s.items.some((i) => i.id === item.id)
      const inPending = s.pending.some((i) => i.id === item.id)
      if (inItems || inPending) {
        const listed =
          s.items.find((i) => i.id === item.id) ?? s.pending.find((i) => i.id === item.id)
        if (staysInView(item, s, listed)) {
          items = replaceItem(s.items, item)
          pending = replaceItem(s.pending, item)
        } else {
          if (inItems) items = s.items.filter((i) => i.id !== item.id)
          if (inPending) pending = s.pending.filter((i) => i.id !== item.id)
        }
      } else if (entersView(item, s) && withinLoaded(s, item.id)) {
        // Where it sorts (on top when newest). A held list keeps its rows still.
        if (s.holding) pending = restoreItem(s.pending, item)
        else items = restoreItem(s.items, item)
      }
    }
    place()
    if (keepOld) {
      const waits = pending.some((i) => i.id === item.id) && !items.some((i) => i.id === item.id)
      if (waits && items.some((i) => i.id === drop)) v.superseded.add(drop!)
      else items = without(items)
    }
    if (items !== current.items || pending !== current.pending) vpatch(v, { items, pending })
  }

  /** Fetches items again (one request each, shared by every view) and places them. */
  async function refetch(v: ViewCtl, ids: string[]) {
    const mine = v.seq
    await Promise.all(
      ids.map(async (id) => {
        const item = await fetchToPlace(id)
        if (item && mine === v.seq) placeItem(v, item)
      })
    )
  }

  async function arrivedInView(
    v: ViewCtl,
    id: string,
    replaces?: string,
    opts: { archivable?: boolean } = {}
  ) {
    const s = vget(v)
    // The row moved to the top under `id`: its old id leaves this view as a
    // retracted item does, and stays out. The counts came with the message, so
    // nothing is counted twice.
    let held = false
    if (replaces !== undefined) {
      held = s.items.some((i) => i.id === replaces) || s.pending.some((i) => i.id === replaces)
      v.tombstones.add(replaces)
    }
    // The old row leaves in the change that places the new one, or alone when there
    // is nothing to place, so an open list never shows the notification gone while
    // the request runs.
    const dropOld = () => {
      if (held) changeView(v, 'retract', new Set([replaces!]), new Map(), new Date().toISOString())
    }
    // Before the list is loaded only the bell matters.
    if (!s.loaded || v.tombstones.has(id)) return dropOld()
    // New items are never archived, but a `key()` re-send of a listed one (same id,
    // state reset, category or meta maybe changed) may have to leave an archived
    // list.
    const listed = held || s.items.some((i) => i.id === id) || s.pending.some((i) => i.id === id)
    // An announcement told in real time is the exception (`archivable`): an edit may
    // bring it back to someone who had archived it.
    if (!listed && s.filter === 'archived' && !opts.archivable) return
    const mine = v.seq
    const startEpoch = epoch()
    const item = await fetchToPlace(id)
    if (!item || mine !== v.seq) {
      // The new row could not be fetched (no answer, a 5xx): nothing else would
      // bring it, so the view reloads once. Not when it is gone (404) or moved
      // again.
      const failed = held && !item && !wasNotFound(id) && !isReplaced(id)
      const reloading = failed && mine === v.seq && epoch() === startEpoch && !destroyed()
      // A held list keeps the old row, superseded: the reload puts the new one
      // behind the pill.
      const now = vget(v)
      if (reloading && now.holding && now.items.some((i) => i.id === replaces)) {
        v.superseded.add(replaces!)
      } else dropOld()
      if (reloading) void reloadInBackground(v)
      return
    }
    // In place when it still belongs, out when it no longer does, on top
    // (or behind the pill) when it enters; the old row leaves with it.
    placeItem(v, item, held ? replaces : undefined)
  }

  /** Sets `muted` on the view's items of a group (a thread). */
  function muteView(v: ViewCtl, group: string, muted: boolean) {
    const s = vget(v)
    const items = applyMute(s.items, group, muted)
    const pending = applyMute(s.pending, group, muted)
    if (items !== s.items || pending !== s.pending) vpatch(v, { items, pending })
  }

  async function applyToView(v: ViewCtl, { msg, known }: Held) {
    if (msg.event === 'arrived') return arrivedInView(v, msg.id, msg.replaces)
    const { change } = msg
    // `pause` and `resume` change the user, not items; any other action the store
    // does not apply was dropped by `isRealtimeMessage`.
    if (!isAppliedAction(change.action)) return
    if (change.action === 'mute' || change.action === 'unmute') {
      // `isRealtimeMessage` made sure a group change names its group.
      if (change.group) muteView(v, change.group, change.action === 'mute')
      return
    }
    const ids = new Set(change.ids)
    if (change.action === 'delete' || change.action === 'retract') {
      for (const id of ids) v.tombstones.add(id)
    }
    changeView(v, change.action, ids, known, new Date().toISOString(), { until: change.until })
    // The local guess of a completed or edited item misses its new content: ask the
    // server. An edit may move an item into this view, so it is fetched even when
    // this view does not list it; a completion only for listed items.
    const s = vget(v)
    if (change.action === 'update' && s.loaded) await refetch(v, change.ids)
    else if (change.action === 'complete') {
      await refetch(
        v,
        [...s.items, ...s.pending].filter((i) => ids.has(i.id)).map((i) => i.id)
      )
    }
  }

  /**
   * Brings back the loaded announcements whose snooze ended (by the server's clock):
   * the same id, without the snooze, placed in every view where it sorts. Returns
   * how many came back.
   */
  function endAnnouncementSnoozes(): number {
    // By the server's clock: by the browser's, one an hour ahead would show it while
    // the server still holds it snoozed.
    const now = serverNow()
    const back = new Map<string, InboxItem>()
    for (const v of views.values()) {
      const s = vget(v)
      for (const item of [...s.items, ...s.pending]) {
        if (!isAnnouncement(item) || item.archivedAt !== null || back.has(item.id)) continue
        const until = parseTime(item.snoozedUntil)
        if (until !== null && until <= now) back.set(item.id, { ...item, snoozedUntil: null })
      }
    }
    for (const item of back.values()) {
      for (const v of liveViews()) placeItem(v, item)
    }
    return back.size
  }

  function markAll(
    kind: 'read' | 'seen' | 'archive',
    scope: MarkAllScope & { onlyRead?: boolean } = {}
  ) {
    // Only an archive can leave the unread items out.
    const onlyRead = kind === 'archive' && scope.onlyRead === true
    const actingView = scope.view === undefined ? undefined : views.get(scope.view)
    const acting = actingView ? vget(actingView) : undefined
    const category = scope.category !== undefined ? scope.category : (acting?.category ?? null)
    // The newest id the user could see bounds the bulk change, so whatever arrived
    // after is left alone: the newest row of the acting view, else of every list
    // outside the archive, else the newest id of the shared prop. An item held
    // behind a pill was not seen, so it never sets the bound.
    const lists = liveViews()
      .map(vget)
      .filter((s) => s.loaded)
    // Neither the archive nor the snoozed list: a bulk change leaves their
    // rows alone, so they never set its bound.
    const shown = lists.filter((s) => s.filter !== 'archived' && s.filter !== 'snoozed')
    const held = new Set(lists.flatMap((s) => s.pending.map((i) => i.id)))
    const seen = (ss: InboxViewState[]) =>
      newestId(ss.flatMap((s) => s.items).filter((i) => !held.has(i.id)))
    // The acting view's rows first; a view that shows nothing (empty, or the
    // archive) gives way to what the other lists show, then to the newest
    // ids the bell counted (the prop's newest id).
    const own =
      acting?.loaded && acting.filter !== 'archived' && acting.filter !== 'snoozed'
        ? seen([acting])
        : undefined
    const before = own ?? seen(shown) ?? latestIds.find((id) => !held.has(id))
    // The list on screen: the acting view's tab, and its category unless
    // the call names one.
    const tab = acting?.tab ?? null
    // The bound covers every counted item, including pages not loaded yet: counting
    // down only the loaded rows would leave the bell showing the rest until the
    // server answers. When only archived lists are loaded, the bound is a guess and
    // the counts wait for the server.
    const c = get().counts
    let counts: InboxCounts | undefined
    // From a tab, the counts the change touches are the server's to say: only the
    // rows it changes move them. The same goes for the unseen of one category.
    // Archiving read items moves no count that the changed rows do not.
    if (!onlyRead && tab === null && (lists.length === 0 || shown.length > 0)) {
      if (kind === 'seen') {
        if (category === null) counts = { ...c, unseen: 0 }
      } else if (category === null) {
        const zero = (m?: Record<string, number>) =>
          m && Object.fromEntries(Object.keys(m).map((k) => [k, 0]))
        counts = { ...c, unread: 0, unseen: 0 }
        if (c.categories) counts.categories = zero(c.categories)
        if (c.tabs) counts.tabs = zero(c.tabs)
      } else {
        // How many of the category are unseen is not known: the server says.
        const inCategory = c.categories?.[category] ?? 0
        counts = { ...c, unread: Math.max(0, c.unread - inCategory) }
        if (c.categories) counts.categories = { ...c.categories, [category]: 0 }
      }
    }
    const body: { before?: string; category?: string; tab?: string; onlyRead?: true } = {}
    if (before !== undefined) body.before = before
    if (category !== null) body.category = category
    if (tab !== null) body.tab = tab
    if (onlyRead) body.onlyRead = true
    const at = new Date()
    return runOptimistic(
      kind,
      (i) =>
        // Like the server, a bulk change leaves snoozed items alone.
        i.archivedAt === null &&
        !isSnoozed(i, at) &&
        (!onlyRead || i.readAt !== null) &&
        (before === undefined || i.id <= before) &&
        (category === null || i.category === category) &&
        (tab === null || (i.tabs ?? []).includes(tab)),
      () => http.bulk(kind, Object.keys(body).length > 0 ? body : undefined),
      { counts }
    )
  }

  /**
   * Whether a page event vouches for rows a page primed. Only the server's page for
   * this very visit does: its inbox prop carries the revision the rows were read at.
   * A `history` or `cached` page, a client-side visit and a server page at another
   * revision say nothing for them.
   */
  const vouched = (rows: PrimedRows, source: PageSource, revision: string | null) =>
    source === 'server' && rows.revision !== undefined && rows.revision === revision

  /**
   * A page event for the inbox the store holds: primed rows are judged (once) and
   * reloaded in the background unless the page vouches for them; with `stale` (a
   * server page that moved the revision), every other loaded list reloads too.
   *
   * Rows the app's hydration rendered came with the page load itself, so they stay
   * unless that page is a restored one (`history`) or the revision moved since the
   * store's or the rows' own read. Rows without a revision stay. Once judged they
   * are the view's own.
   */
  function judge(source: PageSource, revision: string | null, stale: boolean) {
    const old = source === 'history' || source === 'cached'
    for (const v of views.values()) {
      const rows = v.primed
      v.primed = null
      const keep = rows
        ? rows.hydrating
          ? !old && !stale && (rows.revision === undefined || rows.revision === revision)
          : vouched(rows, source, revision)
        : !stale || !vget(v).loaded
      // A revision that moved with no realtime to say what changed: the rows below
      // the first page may have missed it too.
      if (!keep) void reloadInBackground(v, stale && !realtimeLive())
    }
  }

  /**
   * Reloads every loaded list in the background (`markTail`: the rows
   * below a merged first page are to verify).
   */
  function reloadLoaded(markTail: boolean) {
    return [...views.values()]
      .filter((v) => vget(v).loaded)
      .map((v) => reloadInBackground(v, markTail))
  }

  /**
   * The mark list `v` was read with (see `heardLatest`): its own reads', or for
   * primed rows, the marks that page read before them (`null` when it carried none).
   * Never the shared prop's: it is read after the page's rows, so an arrival between
   * would be credited to rows that lack it. `undefined`: not known.
   */
  const listsLatest = (v: ViewCtl) => v.latest

  /** How many rows list `v` was read with: its own reads', or its page's. */
  const listsVisible = (v: ViewCtl) => v.visible

  /** Whether list `v` may lack what mark `mark` and number `visible` stand for. */
  const behind = (v: ViewCtl, mark: string | undefined, visible: number | undefined) => {
    const read = listsVisible(v)
    return (
      newerMark(mark, listsLatest(v)) ||
      (visible !== undefined && read !== undefined && visible > read)
    )
  }

  /**
   * Lowers what the lists were read with to a reading with fewer visible rows, and
   * what the pages in flight will be read with (`readsLow`): lowering can only make
   * a later reload more likely. Also with realtime live, so the numbers stand right
   * when the channel drops.
   */
  function lowerVisible(visible: number | undefined) {
    if (typeof visible !== 'number') return
    for (const read of readsLow) read.low = Math.min(read.low, visible)
    for (const v of views.values()) {
      if (v.visible !== undefined && visible < v.visible) v.visible = visible
    }
  }

  /**
   * Lowers the lists to a count with fewer rows; puts aside a mark newer than any
   * heard so far, and a visible count above a list's (never with realtime live).
   */
  function hear(counts: InboxCounts) {
    const visible = counts.visible
    lowerVisible(visible)
    if (realtimeLive()) {
      // No message tells an announcement while its broadcast is off: a newest entry
      // nothing told is one, and the lists reload for it as they would without
      // realtime.
      if (untold(counts.latest) && newerMark(counts.latest, heardLatest ?? null)) {
        heardLatest = counts.latest
      }
      return
    }
    if (newerMark(counts.latest, heardLatest ?? null)) heardLatest = counts.latest
    if (
      typeof visible === 'number' &&
      (heardVisible === undefined || visible > heardVisible) &&
      liveViews().some((v) => vget(v).loaded && behind(v, undefined, visible))
    ) {
      heardVisible = visible
    }
  }

  /**
   * Whether `latest` mark `mark` names an entry nothing told this tab of: realtime
   * is live, announcements are on, their broadcast is off, and the mark is newer
   * than every arrival message, no list holds it nor anything newer, and no fetch of
   * it runs. Only an announcement gets there. Only items `latest` ranges over count
   * as newer: an archived or snoozed one never names it.
   */
  function untold(mark: string | null | undefined): mark is string {
    if (typeof mark !== 'string' || !announcementsOn()) return false
    if (get().announcementChannels.length > 0) return false
    if (toldLatest !== undefined && mark <= toldLatest) return false
    if (isCached(mark)) return false
    const now = serverNow()
    for (const [id, known] of collectKnown()) {
      if (id < mark || known.archivedAt !== null) continue
      const until = known.snoozedUntil === null ? null : parseTime(known.snoozedUntil)
      if (until === null || until <= now) return false
    }
    return true
  }

  /**
   * Reloads, once, the live loaded lists read with a mark older than the one heard,
   * or with fewer visible rows. Waits for page reads and, unless `overWrites`, own
   * writes; `force` waits for neither. A failed reload leaves the list behind.
   */
  function settleArrivals(opts: { overWrites?: boolean; force?: boolean } = {}): Promise<void>[] {
    if (heardLatest === undefined && heardVisible === undefined) return []
    if (!opts.force && (firstPagesInFlight > 0 || (writesInFlight() > 0 && !opts.overWrites))) {
      return []
    }
    const mark = heardLatest
    const visible = heardVisible
    heardLatest = undefined
    heardVisible = undefined
    return liveViews()
      .filter((v) => vget(v).loaded && behind(v, mark, visible))
      .map((v) => reloadInBackground(v, true))
  }

  // ---- the snooze wake: the loaded rows ----------------------------------

  // Loaded rows still due after wake refreshes, by id, with the time they were due
  // by: after `STUCK_WAKES` the row no longer counts toward the timer until its data
  // changes.
  const stuck = new Map<string, { until: string; wakes: number }>()

  const stuckRow = (item: InboxItem) => {
    const entry = stuck.get(item.id)
    return entry !== undefined && entry.until === item.snoozedUntil && entry.wakes >= STUCK_WAKES
  }

  /** The loaded rows that may still come back, by the views that list them. */
  function snoozedRows(): InboxItem[] {
    const rows: InboxItem[] = []
    for (const v of liveViews()) {
      const s = vget(v)
      if (!s.loaded) continue
      for (const item of [...s.items, ...s.pending]) {
        // An archived item keeps its `snoozedUntil` but never comes back.
        if (item.archivedAt === null && item.snoozedUntil !== null) rows.push(item)
      }
    }
    return rows
  }

  function createView(name: string): ViewCtl {
    const core = createStore<InboxViewState>(initialView(), SERVER_VIEW)
    const v: ViewCtl = {
      core,
      api: null as unknown as InboxView,
      seq: 0,
      buffered: null,
      overflowed: false,
      owners: new Set(),
      nextOwner: 0,
      tombstones: new Set(),
      waiting: null,
      subscribers: 0,
      everSubscribed: false,
      released: false,
      name,
      pages: 0,
      primed: null,
      pageSize: null,
      verifyChunk: MAX_VERIFY_PAGE,
      verifying: null,
      requested: null,
      superseded: new Set(),
      latest: undefined,
      visible: undefined,
    }
    // Counts who renders the view (see `reloadInBackground`).
    const store: ExternalStore<InboxViewState> = {
      ...core.store,
      subscribe(fn) {
        // A component that kept a reference across a release brings the view back
        // rather than watching a dead one.
        if (v.released && !views.has(name) && !destroyed()) {
          v.released = false
          views.set(name, v)
        }
        v.subscribers++
        v.everSubscribed = true
        const off = core.store.subscribe(fn)
        let done = false
        return () => {
          if (done) return
          done = true
          v.subscribers--
          off()
          // Released once nobody renders it. Not at once: StrictMode and a
          // fast remount unsubscribe and subscribe again in the same task.
          if (v.subscribers === 0 && name !== DEFAULT_VIEW) {
            queueMicrotask(() => {
              if (v.subscribers === 0 && views.get(name) === v) api.releaseView(name)
            })
          }
        }
      },
    }
    const showPending = () => {
      const s = vget(v)
      const old = v.superseded
      v.superseded = new Set()
      if (s.pending.length === 0 && old.size === 0) return
      // The rows that moved to the top leave with their old ids now.
      const items = old.size === 0 ? s.items : s.items.filter((i) => !old.has(i.id))
      // Each held item goes where it sorts (newest on top).
      vpatch(v, { items: s.pending.reduce(restoreItem, items), pending: [] })
    }
    v.api = {
      name,
      store,
      load: (opts) => load(v, opts),
      loadMore: () => loadMore(v),
      verify: () => verifyTail(v),
      clearError: () => {
        if (vget(v).error !== null) vpatch(v, { error: null, moreFailed: false })
      },
      holdArrivals(on) {
        if (vget(v).holding !== on) vpatch(v, { holding: on })
        if (!on) showPending()
      },
      showPending,
      reload: () => reloadInBackground(v),
      prime(initial, opts = {}) {
        const s = vget(v)
        if (destroyed() || v.released || v.subscribers > 0 || v.waiting) return
        if (s.loaded || s.loading) return
        if (initial.filter !== undefined) v.requested = initial.filter
        vpatch(v, primed(initial))
        if (initial.items === undefined) return
        v.pages = 1
        // The marks are the ones their page read before them; without them (an older
        // server) none: the first counts with a mark reload the rows once.
        v.latest = initial.latest === undefined ? null : initial.latest
        v.visible = typeof initial.visible === 'number' ? initial.visible : undefined
        // A hydration after the first page event is a mount like any other.
        const rows = { revision: initial.revision, hydrating: opts.hydrating === true && !pageSeen }
        v.primed = rows
        // The first page load's own event may be late (history encryption) and its
        // rows need none.
        if (rows.hydrating) return
        // No page event may follow this render: a list mounted later (a drawer, a
        // lazy panel), or an app without Inertia's router. Inertia fires a visit's
        // event in the task that rendered the page, so a macrotask later none is
        // coming. Before the store knows the inbox, the prop's page event judges
        // them.
        defer(() => {
          if (v.primed !== rows || !get().ready) return
          v.primed = null
          void reloadInBackground(v)
        })
      },
    }
    return v
  }

  function view(name = DEFAULT_VIEW): InboxView {
    let v = views.get(name)
    if (!v) {
      v = createView(name)
      views.set(name, v)
    }
    return v.api
  }

  // ---- the lists, as the item reaches them --------------------------------

  const lists: ListParticipant = {
    known: collectKnown,
    find: findListed,
    apply({ action, ids, known, now, detail }) {
      const all = liveViews()
      const before = new Map(all.map((v) => [v, vget(v)]))
      const startSeq = new Map(all.map((v) => [v, v.seq]))
      for (const v of all) changeView(v, action, ids, known, now, detail)
      let applied = new Map(all.map((v) => [v, vget(v)]))
      return {
        mark() {
          applied = new Map(all.map((v) => [v, vget(v)]))
        },
        untouched: () =>
          all.every((v) => {
            const s = vget(v)
            const a = applied.get(v)!
            return s.items === a.items && s.pending === a.pending
          }),
        deletedMeanwhile: (originals) =>
          originals.some((o) => all.some((v) => v.tombstones.has(o.id))),
        confirm(res, msg, held) {
          if (action === 'delete') {
            for (const v of views.values()) {
              for (const id of ids) v.tombstones.add(id)
              for (const id of res.change.ids) v.tombstones.add(id)
            }
          }
          for (const v of liveViews()) {
            if (v.buffered !== null) {
              // A page is in flight and may have been read before this change:
              // replay it on top of the page, like a message from elsewhere.
              hold(v, { msg, known: held })
            } else if (v.seq !== startSeq.get(v)) {
              // A page landed since the optimistic step and may have been read before
              // the server applied the change: apply it again. A copy already completed
              // keeps its stored result.
              const s = vget(v)
              const done = new Set(
                action === 'complete'
                  ? [...s.items, ...s.pending].filter((i) => i.result !== null).map((i) => i.id)
                  : []
              )
              const again = new Set(res.change.ids.filter((id) => !done.has(id)))
              changeView(v, action, again, held, now, detail)
            }
          }
        },
        rollback(originals, whole) {
          if (whole) {
            for (const v of all) {
              const b = before.get(v)!
              vpatch(v, { items: b.items, pending: b.pending })
            }
            return
          }
          for (const v of all) {
            // A reload since the action already shows the server's truth.
            if (v.seq !== startSeq.get(v)) continue
            const b = before.get(v)!
            const s = vget(v)
            let items = s.items
            let pending = s.pending
            for (const original of originals) {
              if (v.tombstones.has(original.id)) continue
              // Lists that never had the item are left alone (no re-render).
              if (b.items.some((i) => i.id === original.id)) {
                if (!items.includes(original)) items = restoreItem(items, original)
              } else if (b.pending.some((i) => i.id === original.id)) {
                if (!pending.includes(original)) pending = restoreItem(pending, original)
              } else if (items.some((i) => i.id === original.id)) {
                // It entered this list with the action: it leaves with it.
                items = items.filter((i) => i.id !== original.id)
              } else if (pending.some((i) => i.id === original.id)) {
                pending = pending.filter((i) => i.id !== original.id)
              }
            }
            if (items !== s.items || pending !== s.pending) vpatch(v, { items, pending })
          }
        },
      }
    },
    place(item, drop) {
      for (const v of liveViews()) {
        if (drop !== undefined) v.tombstones.add(drop)
        placeItem(v, item, drop)
      }
    },
    drop(id, { tombstone }) {
      let had = false
      for (const v of views.values()) {
        if (tombstone) v.tombstones.add(id)
        const s = vget(v)
        if (s.items.some((i) => i.id === id) || s.pending.some((i) => i.id === id)) {
          had = true
          vpatch(v, {
            items: s.items.filter((i) => i.id !== id),
            pending: s.pending.filter((i) => i.id !== id),
          })
        }
      }
      return had
    },
    mute(group, muted) {
      for (const v of liveViews()) muteView(v, group, muted)
    },
    async arrived(id, { archivable, counts, refound }) {
      // A 404 an earlier reader got (the generic fetch tombstones it) is over.
      if (refound) for (const v of views.values()) v.tombstones.delete(id)
      if (counts) lowerVisible(counts.visible)
      const msg: RealtimeMessage = { event: 'arrived', id, counts: counts ?? get().counts }
      const known = collectKnown()
      const work: Array<Promise<void>> = []
      for (const v of liveViews()) {
        if (v.buffered !== null) hold(v, { msg, known })
        else work.push(arrivedInView(v, id, undefined, { archivable }))
      }
      await Promise.all(work)
    },
    async refetchLoaded(ids) {
      await Promise.all(
        liveViews()
          .filter((v) => vget(v).loaded)
          .map((v) => refetch(v, ids))
      )
    },
    reloadLoaded,
    announcementEnds() {
      let target: number | null = null
      for (const v of views.values()) {
        const s = vget(v)
        for (const item of [...s.items, ...s.pending]) {
          if (isAnnouncement(item)) target = earliest(target, parseTime(item.expiresAt))
        }
      }
      return target
    },
    dropEnded(now) {
      const ended = (item: InboxItem) => {
        if (!isAnnouncement(item)) return false
        const end = parseTime(item.expiresAt)
        return end !== null && end <= now
      }
      const ids: string[] = []
      for (const v of views.values()) {
        const s = vget(v)
        if (s.items.some(ended) || s.pending.some(ended)) {
          for (const item of [...s.items, ...s.pending]) if (ended(item)) ids.push(item.id)
          vpatch(v, {
            items: s.items.filter((i) => !ended(i)),
            pending: s.pending.filter((i) => !ended(i)),
          })
        }
      }
      return ids
    },
  }

  offs.push(itemsPart.internal.attach(lists))

  // ---- what the item and the lists hook into the counts -------------------

  /** Forgets whose inbox the lists held: answers in flight land nowhere. */
  function forget() {
    heardLatest = undefined
    toldLatest = undefined
    heardVisible = undefined
    for (const v of views.values()) {
      v.seq++
      v.latest = undefined
      v.visible = undefined
      v.superseded.clear()
      v.pages = 0
      v.buffered = null
      v.overflowed = false
      v.owners.clear()
      v.tombstones.clear()
    }
  }
  onReset(forget, 'list')

  onAnswer((next, { poll }) => {
    const heardBefore = heardLatest !== undefined || heardVisible !== undefined
    hear(next)
    return settleArrivals({ overWrites: poll && heardBefore })
  })
  onRefresh((opts, markTail) => (opts.list === false ? [] : reloadLoaded(markTail)))

  offs.push(
    internal.addWakeSource({
      // The loaded rows' snoozes: an own one the server has not counted yet, a row
      // listed with a time gone by. Stuck rows aside.
      target() {
        let target: number | null = null
        for (const item of snoozedRows()) {
          if (!stuckRow(item)) target = earliest(target, parseTime(item.snoozedUntil))
        }
        return target
      },
      before() {
        // An announcement's snooze ends in place, under its id, and nothing
        // tells it: the loaded rows come back here.
        const returned = endAnnouncementSnoozes()
        const visibleBefore = new Map(liveViews().map((v) => [v, v.visible]))
        return { returned, visibleBefore }
      },
      after({ returned, visibleBefore }) {
        // With realtime, a list that never held a returning announcement learns of it
        // only from the counts: more rows visible than it was read with, beyond those
        // brought back above. Only while announcements are on.
        const visible = get().counts.visible
        if (realtimeLive() && announcementsOn() && typeof visible === 'number') {
          for (const [v, read] of visibleBefore) {
            if (vget(v).loaded && read !== undefined && visible > read + returned) {
              void reloadInBackground(v)
            }
          }
        }
      },
      settle(_prepared, now) {
        // The loaded rows the wake left due: a row the server cannot wake stops
        // counting after a few.
        const due = new Set<string>()
        for (const item of snoozedRows()) {
          const until = parseTime(item.snoozedUntil)
          if (until === null || until > now) continue
          due.add(item.id)
          const entry = stuck.get(item.id)
          if (entry && entry.until === item.snoozedUntil) entry.wakes++
          else stuck.set(item.id, { until: item.snoozedUntil!, wakes: 1 })
        }
        for (const id of [...stuck.keys()]) if (!due.has(id)) stuck.delete(id)
      },
      reset: () => stuck.clear(),
    })
  )

  // The messages say what arrives from now on: what was heard before is caught
  // up first (`catchUpBeforeLive`).
  onRealtime((live) => {
    if (live) {
      heardLatest = undefined
      heardVisible = undefined
    }
  })
  onCatchUp(() => settleArrivals({ force: true }))

  offs.push(
    internal.addReceiveStage(
      {
        // A relay from another tab or a realtime message: fewer visible rows
        // lower what the lists were read with (see `lowerVisible`).
        filter(msg) {
          lowerVisible(msg.counts.visible)
          return msg
        },
        // What the lists held when the message came, before the item side took it.
        prepare: () => collectKnown(),
        apply(msg, _received, known) {
          const work: Array<Promise<void>> = []
          for (const v of liveViews()) {
            if (v.buffered !== null) hold(v, { msg, known })
            else work.push(applyToView(v, { msg, known }))
          }
          return work
        },
        // Once the item side announced it: what the message says arrived.
        settle(msg, received, known) {
          const work: Array<Promise<void>> = []
          // An unsnooze or unarchive made outside this store names a row no list holds.
          // The rise of `visible` says it is back; the lists read with fewer rows reload
          // once, as without realtime (`hear`).
          const visible = received.counts.visible
          if (
            realtimeLive() &&
            msg.event === 'changed' &&
            (msg.change.action === 'unsnooze' || msg.change.action === 'unarchive') &&
            msg.change.ids.some((id) => !known.has(id)) &&
            typeof visible === 'number' &&
            (heardVisible === undefined || visible > heardVisible) &&
            liveViews().some((v) => vget(v).loaded && behind(v, undefined, visible))
          ) {
            heardVisible = visible
            work.push(...settleArrivals())
          }
          // Its counts may name an announcement nothing told (their broadcast
          // off): the lists reload for it, as for an answer's (`hear`).
          if (realtimeLive() && untold(received.counts.latest)) {
            if (newerMark(received.counts.latest, heardLatest ?? null)) {
              heardLatest = received.counts.latest
            }
            work.push(...settleArrivals())
          }
          return work
        },
      },
      10
    )
  )
  offs.push(
    internal.addReceiveStage(
      {
        prepare(msg) {
          if (msg.event === 'arrived' && (toldLatest === undefined || msg.id > toldLatest)) {
            toldLatest = msg.id
          }
        },
      },
      30
    )
  )

  onHydrate((h) => {
    const { prop } = h
    if (!h.rendered) pageSeen = true
    if (prop === undefined) {
      for (const v of views.values()) if (v.waiting) vpatch(v, { loading: false })
      return
    }
    if (prop === null) {
      latestIds = []
      return
    }
    if (h.source !== 'server' && h.same) return
    latestIds = prop.latestIds
    // The prop's marks never stand for rows a page primed; a lower number still
    // lowers, on every server page: an archive made elsewhere after the rows were
    // read may leave the revision level.
    lowerVisible(prop.counts.visible)
  }, 'before')
  onHydrate((h) => {
    const { prop, next, switched } = h
    if (prop === undefined) return releaseWaiting(false)
    if (prop === null) {
      // A list keeps what it shows (filter, tab...), not whose it was.
      for (const v of views.values()) {
        v.primed = null
        v.core.set({ ...initialView(), ...scopeOf(v), holding: vget(v).holding })
      }
      releaseWaiting(false)
      return
    }
    if (h.source !== 'server' && h.same) {
      judge(h.source, prop.revision, false)
      releaseWaiting(true)
      return
    }
    // Snoozing turned off: a snoozed list becomes the inbox (see `fetchPage`).
    if (!switched && next.allowedActions && !next.allowedActions.includes('snooze')) {
      for (const v of liveViews()) {
        const shown = vget(v)
        if (shown.filter === 'snoozed' && (shown.loaded || shown.loading)) {
          void fetchPage(v, scopeOf(v), false)
        }
      }
    }
    // Snoozing turned on again: a list asked for as `snoozed` that fell
    // back to the inbox becomes the snoozed list it was asked to be.
    if (!switched && next.allowedActions?.includes('snooze')) {
      for (const v of liveViews()) {
        const shown = vget(v)
        if (
          v.requested === 'snoozed' &&
          shown.filter !== 'snoozed' &&
          (shown.loaded || shown.loading)
        ) {
          void fetchPage(v, { ...scopeOf(v), filter: 'snoozed' }, false)
        }
      }
    }
    if (switched) {
      const wiped = {
        items: [],
        pending: [],
        loaded: false,
        nextCursor: null,
        verifyFrom: null,
        loading: false,
        error: null,
        moreFailed: false,
      }
      for (const v of views.values()) {
        const rows = v.primed
        v.primed = null
        // The page that brought the new inbox rendered before this event: rows
        // primed at this prop's revision are already the new inbox's.
        if (rows && vouched(rows, h.source, prop.revision)) continue
        const shown = vget(v)
        // A list on screen is not left empty: nothing else would load it. One
        // whose load failed counts: its error goes with the old inbox.
        const again = v.subscribers > 0 && (shown.loaded || shown.loading || shown.error !== null)
        vpatch(v, { ...wiped, loading: again })
        if (again) void fetchPage(v, scopeOf(v), false)
      }
    } else {
      // The lists are stale: refreshed without clearing what is on screen.
      judge(h.source, prop.revision, h.stale)
    }
    releaseWaiting(true)
  }, 'after')

  const api: InboxListApi = {
    view,

    async mutes() {
      // Abandoned (a destroyed store, another inbox meanwhile): rejected, never
      // `[]`, which a screen would show as "no muted threads".
      if (destroyed()) throw new InboxAbortedError()
      const startEpoch = epoch()
      const res = await http.mutes()
      if (epoch() !== startEpoch || destroyed()) throw new InboxAbortedError()
      takeAnswerCounts(res.counts)
      return res.mutes
    },
    async unmuteGroup(group) {
      if (destroyed() || typeof group !== 'string' || group === '') return
      await setGroupMute(
        group,
        false,
        () => http.unmuteGroup(group),
        (startEpoch) => groupUnmuted(group, startEpoch)
      )
    },
    markAllRead: (scope) => act(markAll('read', scope)),
    markAllSeen: (scope) => act(markAll('seen', { view: scope?.view })),
    archiveAll: (scope) => act(markAll('archive', scope)),

    async batch(action, ids, opts = {}) {
      const until = action === 'snooze' ? snoozeTime(opts.until, clock.now()) : undefined
      if (destroyed()) return []
      const unique = [...new Set(ids)]
      const chunks: string[][] = []
      for (let i = 0; i < unique.length; i += BATCH_SIZE) {
        chunks.push(unique.slice(i, i + BATCH_SIZE))
      }
      // Each request is its own optimistic step: a failed one rolls back
      // only its items.
      const applied = await Promise.all(
        chunks.map((chunk) => {
          const set = new Set(chunk)
          return runOptimistic(
            action,
            (i) => set.has(i.id),
            () =>
              action === 'seen'
                ? http.seenItems(chunk)
                : http.batch(action as BatchRouteAction, chunk, until),
            { ids: chunk, until }
          )
        })
      )
      // The ids of the requests the server took (a timed-out one whose re-read shows
      // it applied counts), so the seen tracker knows which to try again.
      return chunks.filter((_, i) => applied[i]).flat()
    },

    releaseView(name) {
      // The default view is what `useNotifications()` and code reading
      // `view().store` without subscribing rely on: it is never released.
      if (name === DEFAULT_VIEW) return
      const v = views.get(name)
      if (!v) return
      views.delete(name)
      unload(v)
      v.released = true
      const waiting = v.waiting
      v.waiting = null
      waiting?.done.forEach((resolve) => resolve())
    },
  }
  /** Ends the loads waiting for a page: none will come for these lists. */
  function settleWaiting() {
    for (const v of views.values()) {
      const waiting = v.waiting
      v.waiting = null
      waiting?.done.forEach((resolve) => resolve())
    }
  }
  onDestroy(settleWaiting)
  return {
    api,
    // Runs ahead of the counts' destroy (parts stop in reverse), so it does
    // here what their reset and destroy would have reached it for.
    destroy() {
      if (offs.length === 0) return
      forget()
      settleWaiting()
      for (const v of views.values()) v.released = true
      for (const off of offs.splice(0)) off()
    },
  }
}

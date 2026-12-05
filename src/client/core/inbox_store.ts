import type {
  ActionData,
  AnnouncementMessage,
  ChangeResponse,
  InboxCategory,
  InboxCounts,
  InboxItem,
  InboxMuteEntry,
  InboxResult,
  InboxSharedProp,
  InboxTab,
  ItemResponse,
  RealtimeMessage,
} from '../../wire.js'
import { isSafeUrl } from '../../url_rule.js'
import { runAction } from './actions.js'
import {
  InboxAbortedError,
  InboxTimeoutError,
  type BatchRouteAction,
  type InboxHttp,
  type InboxHttpError,
} from './http.js'
import type { InertiaBindings, PageSource } from './inertia.js'
import {
  adjustCounts,
  applyMute,
  applyToList,
  entersView,
  isSnoozed,
  replaceItem,
  restoreItem,
  staysAfter,
  staysInView,
  transitionItem,
  isAppliedAction,
  normalizeItem,
  normalizeItems,
  pauseEnd,
  type ChangeDetail,
  type IdAction,
  type InboxFilter,
} from './inbox_reducers.js'
import { createStore, type ExternalStore } from './store.js'
import { isModifiedClick, type ActionClick } from './toast_store.js'

/** What every list of the page shares: one per client. */
export interface InboxSharedState {
  /** The shared prop was seen at least once. */
  ready: boolean
  url: string
  channel: string | null
  /**
   * Whose inbox this is, as the server's opaque key (`InboxSharedProp.identity`);
   * `null` before the prop is seen, and with a server that sends none.
   */
  identity: string | null
  allowedActions: string[]
  /** The server's latest counts, kept by their `at` stamp (never older ones). */
  counts: InboxCounts
  revision: string | null
  /** The configured categories, in order; `[]` when none. */
  categories: InboxCategory[]
  /** The configured tabs, in order; `[]` when none. */
  tabs: InboxTab[]
  /** Whether the panel shows category chips. */
  categoryFilter: boolean
  /**
   * The chips, in order: every configured category, or the subset (with
   * its own labels) the app's config chose; `[]` without chips.
   */
  filterCategories: InboxCategory[]
  /** Whether items can be selected for batch actions (`batch()` 404s otherwise, `'seen'` aside). */
  selectable: boolean
  /**
   * The last action that failed (read, archive, batch...), whichever list
   * it was made from. Actions touch every list at once, so their failure is
   * one too; the next action, or `clearError()`, clears it. Load failures
   * stay in each view's own `error`.
   */
  actionError: InboxHttpError | Error | null
  /**
   * The item actions running through `runItemAction`, by item id: the index
   * of the action, from the click until the action and the save of its
   * result settled. A component disables (or marks busy) that item's
   * actions meanwhile; another click on them does nothing anyway.
   */
  pendingActions: Readonly<Record<string, number>>
  /**
   * The changes asked for by item (read, unread, snooze, unsnooze, mute,
   * unmute, archive, unarchive, delete, complete; one item or a batch) that
   * wait for the server's answer, by item id: the name of the latest one.
   * A slow or timed-out request (and its re-read) keeps it here, so a row
   * can show it is still in flight. `seen` reports and the bulk "all"
   * changes (mark all read, archive all) are left out.
   */
  pendingChanges: Readonly<Record<string, string>>
  /**
   * The page said nothing about the inbox before any page shared it (the
   * prop is missing: a guest page, `shareInbox` not wired), or the user
   * logged out (`null`). A list then has nothing to wait for.
   */
  inboxAbsent: boolean
  /**
   * The page's inbox prop is `null`: nobody is signed in. Tells a page that
   * says so from one that says nothing (`inboxAbsent` alone: the prop is
   * missing, which is usually `shareInbox` not wired).
   */
  signedOut: boolean
  /**
   * The pause menu's presets while the app offers pausing (the shared
   * prop's `pause`); `null` while it does not (the key absent, or `null`).
   */
  pauseOptions: InboxPauseOptions | null
  /**
   * When the user's pause ends (ISO), while it has not: the newest
   * `pause()` or `resume()` still being saved, or else the server's
   * `counts.pausedUntil`. `null` when not paused, while pausing is off,
   * and with counts that do not say (an older server). A timer clears it
   * at its end, without a request. Judged by the store's estimate of the
   * server's clock (the newest `counts.at` plus the time since it came),
   * so a browser clock ahead or behind neither hides a running pause nor
   * shows an ended one; the server alone decides what a pause quiets.
   */
  pausedUntil: string | null
  /**
   * Whether the app offers notification preferences (the shared prop's
   * `preferences: true`): the preferences routes answer, so a settings
   * screen can show the table. `false` when the key is absent (preferences
   * off, or an older server).
   */
  preferences: boolean
  /**
   * The realtime channels announcements are told on (the shared prop's
   * `announcements.channels`): `[]` while announcements or their broadcast
   * are off, and with a server older than them.
   */
  announcementChannels: string[]
  /**
   * The most this tab waits (ms, at random) before it fetches an
   * announcement told in real time (`announcements.spread`); `0` without.
   */
  announcementSpread: number
}

/** The pause menu's presets: minutes, or `'tomorrow'` (see `pauseEnd`). */
export type InboxPauseOptions = NonNullable<InboxSharedProp['pause']>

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
   * The rows below this id (`id < verifyFrom`) are "to verify": realtime
   * messages may have been lost (a reconnect after a disconnect, a moved
   * revision without realtime) and the reload that followed read the first
   * page again, but not the pages below it, so they may show a row deleted,
   * archived or changed elsewhere meanwhile. `verify()` reads them again;
   * `null` when everything listed was read since. A list calls `verify()`
   * when the first such row scrolls into view (it may dim them meanwhile).
   */
  verifyFrom: string | null
}

/** The shared state and the default view, merged (what `useNotifications()` returns). */
export type InboxState = InboxSharedState & InboxViewState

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
   * for compatibility (`load('unread')`). Changing the filter, category or
   * tab clears the list while it loads; a new load supersedes a `load` or
   * `loadMore` of this view still in flight.
   */
  load(opts?: InboxFilter | LoadOptions): Promise<void>
  /**
   * The next page. It never waits for the rows "to verify" (`verifyFrom`):
   * once it landed, their check starts in the background (`verify()`).
   */
  loadMore(): Promise<void>
  /**
   * Reads again every row "to verify" (`verifyFrom`) through the list's own
   * paged request, in one request when they fit (`per_page`, at most 100,
   * fewer when the server's `maxPerPage` is lower), and merges them: the
   * rows read replace their copies, a listed row of the range read that
   * they lack leaves (deleted or moved elsewhere), a row they bring enters
   * where it sorts (never below the rows loaded: `loadMore` brings those).
   * In the background: no `loading`, no `error`; a failure leaves the rows
   * to verify. A call while a check runs joins it; none when no row is to
   * verify.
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
   * Starts a view nobody uses yet on a scope, and with `items` on a first
   * page the server already rendered (`inbox.page()`), shown without a
   * request. Does nothing once the view loaded, while it loads, or while a
   * component renders it: it is for the first render of the component that
   * will show it, so the browser starts where the server render was.
   *
   * Rows given this way are a guess until the page says where it came from:
   * they stay only if a page from the server follows whose inbox `revision`
   * is theirs. After any other page (history, prefetch cache, client-side
   * visit, another revision), or when none came by the next macrotask, the
   * view reloads once in the background. `hydrating` is the app's first
   * render over the server's markup: those rows are the page load's own,
   * and only a restored page (or a newer server page) reloads them.
   */
  prime(initial: InboxViewInitial, opts?: { hydrating?: boolean }): void
  /**
   * Loads the view's scope again in the background: the rows stay on
   * screen until the fresh first page lands. With one page loaded it
   * replaces the list (rows that went away leave). With several, it is
   * merged: its rows replace their copies, a listed id within its range
   * that it lacks leaves, new ones enter (behind the pill while holding),
   * and the rows below it stay with their cursor, so a reader deep in the
   * list keeps the place. For rows that may be old, such as a first page
   * restored from history. Every background reload works this way (a
   * moved revision, `refresh()`); `load()` always replaces.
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
  /**
   * The inbox's revision when the server read `items` (`inbox.page()`'s).
   * The rows are kept without a request only when the page event that
   * follows is the server's and carries this revision; without one
   * (`undefined`) they are reloaded once (see `InboxView.prime`).
   */
  revision?: string | null
  /**
   * The inbox's `latest` mark and `visible` count (see `InboxCounts`) read
   * before `items` (`inbox.page()`'s): what the rows are compared with to
   * tell an arrival they lack. Without them (a server from before them) the
   * rows have no mark, and the first counts that carry one reload them once.
   */
  latest?: string | null
  visible?: number
}

/** What `batch()` does. `'delete'` is `remove()` in bulk; `'snooze'` needs `until`. */
export type InboxBatchAction =
  'read' | 'unread' | 'seen' | 'archive' | 'unarchive' | 'delete' | 'snooze' | 'unsnooze'

/** A click as `open()` reads it: a DOM `MouseEvent` or React's fits. */
export type OpenClick = ActionClick & { defaultPrevented?: boolean }

export interface InboxApi {
  /** What every view shares; each view has its own store (`view(name).store`). */
  store: ExternalStore<InboxSharedState>
  /**
   * The view of that name, created on first use; `'default'` when omitted.
   * A view other than the default one is released on the microtask after
   * its last subscriber leaves (StrictMode's unmount/remount keeps it). A
   * reference kept across a release is dead until something subscribes to
   * it again while its name is free; call `view(name)` again to be sure.
   */
  view(name?: string): InboxView
  /**
   * Feeds the store from the shared prop; `null` clears it (logout). Only a
   * page that came from the server (the default) carries fresh counts: from
   * any other source the prop may be older than what the store already
   * knows, so it only counts for a first page or another inbox, and a
   * `history` or `cached` page asks the server for the counts instead.
   * `undefined` is a page that says nothing about the inbox (its props lack
   * the key): the store is left alone, but a `load()` waiting for the prop
   * ends there, since nothing says one will ever come.
   *
   * `rendered` marks a prop taken from the page being rendered (the
   * provider's first render), not from a page event: rows hydrated after
   * the first page event are no longer the page load's own (see `prime`).
   */
  hydrate(
    prop: InboxSharedProp | null | undefined,
    opts?: { source?: PageSource; rendered?: boolean }
  ): void
  read(id: string): Promise<void>
  unread(id: string): Promise<void>
  archive(id: string): Promise<void>
  unarchive(id: string): Promise<void>
  remove(id: string): Promise<void>
  /**
   * Completes an item with the result of its action at `action`: the row
   * shows that action's `result` at once. The server answers 422 (an
   * `actionError`, rolled back) when that action declares no result.
   */
  complete(id: string, action: number): Promise<void>
  /**
   * Snoozes an item until `until`: it leaves the inbox lists and the counts
   * (unread − 1 when unread, unseen − 1 when unseen) and enters a loaded
   * `snoozed` list, at once; the server's answer settles it, a failure rolls
   * it back. It comes back by itself at that time, on top as new (see the
   * wake timer). Rejects without any change or request: with a `TypeError`
   * when `until` is not a valid date, a `RangeError` when it is not in the
   * future. An archived item is left alone.
   */
  snooze(id: string, until: Date): Promise<void>
  /** Ends an item's snooze now: it goes back to the inbox lists and counts. */
  unsnooze(id: string): Promise<void>
  /**
   * Mutes the thread (`item.group`) of the item: every loaded item of the
   * group, in every list, shows `muted` at once; no count moves. New
   * notifications of the group are no longer stored (mentions and critical
   * ones aside). Nothing is sent for an item without a group, or a thread
   * that already is in that state.
   */
  mute(item: InboxItem): Promise<void>
  /** Unmutes the thread of the item, as `mute` does. */
  unmute(item: InboxItem): Promise<void>
  /**
   * The threads the user muted (`GET /mutes`), newest first, at most 500:
   * for a muted-threads screen, where a thread may have no item loaded.
   * Rejects when they cannot be read (the server answers 404 with muting
   * off), so the screen can say so; with an `InboxAbortedError` when the
   * store let go of it (a destroy, another signed-in user meanwhile).
   */
  mutes(): Promise<InboxMuteEntry[]>
  /**
   * Unmutes a thread by its group, as `unmute(item)` does (the loaded items
   * of the group, in every list, at once; a failure puts them back and sets
   * `actionError`), with or without an item of it loaded.
   */
  unmuteGroup(group: string): Promise<void>
  /**
   * Pauses the user's notifications until `until`: a preset of the menu
   * (`pauseOptions.presets`: a number of minutes, or `'tomorrow'`, 08:00 of
   * the next day in the browser's time zone; both counted from the store's
   * estimate of the server's clock, `serverNow()`), a `Date`, or an ISO string. `pausedUntil`
   * shows it at once, and the server's answer settles it. While paused, new
   * notifications are stored and counted but arrive quietly (no toast),
   * mentions included; locked categories and critical ones aside. The
   * server decides what is in the future (a refused time comes back as
   * `actionError`, and the pause goes). Rejects with a `TypeError`, without
   * any change or request, when `until` is not a valid date or a preset
   * is not a positive number of minutes; does nothing while the app does
   * not offer pausing (`pauseOptions` is `null`).
   */
  pause(until: number | 'tomorrow' | Date | string): Promise<void>
  /** Ends the pause now, as `pause()` does; nothing is sent while not paused. */
  resume(): Promise<void>
  /**
   * The store's estimate of the server's clock, in milliseconds: the
   * newest `counts.at` heard plus the time elapsed since it came (the
   * browser's clock before stamped counts). What `pausedUntil` is judged
   * by and what `pause(minutes)` counts from; give it as `now` to
   * `pauseChoices` and `pausedLine`, so the menu's "until 15:30" is the
   * time the request sends. Read-only: it sends nothing.
   */
  serverNow(): number
  /**
   * Marks every item read, or those of one category, up to the newest one
   * shown: by the view named in `view` (what the user acts from), else by
   * every loaded list outside the archive. Items a view holds in `pending`
   * were not seen and never set the bound.
   */
  markAllRead(scope?: MarkAllScope): Promise<void>
  /**
   * Marks every item seen, bounded like `markAllRead`; from a view on a
   * category or a tab, only that list's (the unseen count then moves by
   * the rows changed until the server answers). Silent, as the seen reports
   * of the lists are: a failure rolls back and sets no `actionError` (no
   * banner, no toast); the next report tries again.
   */
  markAllSeen(scope?: Pick<MarkAllScope, 'view'>): Promise<void>
  /**
   * Archives every item, or those of one category; bounded like
   * `markAllRead`. With `onlyRead`, only the items already read (the
   * unread ones stay, and so do the counts).
   */
  archiveAll(scope?: MarkAllScope & { onlyRead?: boolean }): Promise<void>
  /**
   * Applies an action to the given items, in requests of 100. `'seen'` uses
   * its own route, always available, and fails silently (no `actionError`:
   * nobody asked for it, the seen tracker sends it); the others answer 404
   * when the app turned `selectable` off, which lands in `actionError` like
   * any failure. `'snooze'` needs `opts.until` (a `TypeError` otherwise,
   * a `RangeError` when it is not in the future). Resolves with the ids
   * the server took: the seen tracker sends again those it lacks.
   */
  batch(action: InboxBatchAction, ids: string[], opts?: { until?: Date }): Promise<string[]>
  /**
   * Marks the item read (not awaited) and visits its url through the same
   * rules as an action (`runAction`): Inertia for this origin, a plain
   * navigation otherwise, unsafe urls refused. A click with a modifier key
   * is left to the browser (the row is a link); a prevented one does nothing.
   */
  open(item: InboxItem, event?: OpenClick): void
  /**
   * Called once per arrival message received in real time (a `key()`
   * re-send is a new message), with the item, fetched once and shared with
   * every view; a row that moved to the top under a new id arrives under
   * that id. Not for edits, quiet arrivals (throttled, or sent with
   * `quiet()`), items a page or `loadMore` brings, replays, or an item
   * deleted (or moved again) before it could be fetched. Returns a function
   * that stops it.
   */
  onArrival(listener: (item: InboxItem) => void): () => void
  /** Clears `actionError`. */
  clearError(): void
  /**
   * Forgets a view now (the hook's views release themselves): its answers
   * in flight are ignored and its functions do nothing from then on;
   * `view(name)` creates a fresh one. Does nothing for `'default'`, which
   * is never released.
   */
  releaseView(name: string): void
  /** Stops everything: answers in flight are ignored, later calls do nothing. */
  destroy(): void
  /** Applies a change that happened elsewhere (realtime channel or another tab). */
  receive(msg: RealtimeMessage, origin?: 'realtime' | 'tab'): Promise<void>
  /**
   * Takes a message of an announcement channel (Stage 7), which names an
   * announcement and carries no counts. `published` and `updated` wait a
   * random time up to `announcementSpread` (every open tab of everyone
   * fetches, so they spread), then fetch the item (`GET /:id`): a 404 means
   * it is not for this person, and changes nothing (an `updated` one that
   * was listed leaves the lists); a 200 takes its counts and puts it in the
   * lists where it sorts, like an arrival, and a `published` one is told to
   * `onArrival` unless the server answered `quiet`. `withdrawn` takes the
   * item out of the lists at once, and the counts are read again after the
   * same wait. Messages within one wait share it: one fetch per id, one
   * read of the counts. Resolves once the wait and its requests are over.
   */
  receiveAnnouncement(msg: AnnouncementMessage): Promise<void>
  /** Local changes that succeeded, for the cross-tab relay. */
  onChange(listener: (msg: RealtimeMessage) => void): () => void
  /**
   * Every message `receive()` applied (realtime or another tab), once the
   * views took it: a remote delete, an edit, an arrival. A listener that
   * throws does not stop the others. Returns a function that stops it.
   */
  onReceive(listener: (msg: RealtimeMessage) => void): () => void
  /**
   * Catches up after messages may have been missed (reconnect, polling):
   * fetches the counts and, unless `list` is false, reloads every loaded
   * view in the background. Without realtime, counts whose `latest` mark
   * is newer than a loaded view's reload that view too (once its page
   * reads landed): an arrival (or a snooze that came back) nothing
   * announced, or one an earlier answer put aside. Does nothing
   * before the shared prop is seen. A failure says nothing (no `error`, no
   * `actionError`): the next poll, reconnect or wake tries again.
   */
  refresh(opts?: { list?: boolean }): Promise<void>
}

/** What a bulk change covers. */
export interface MarkAllScope {
  category?: string | null
  /** The view acting (its rows set the `before` bound). */
  view?: string
}

export interface InboxApiOptions {
  /** What `open()` visits through; without it, urls load as plain navigations. */
  bindings?: InertiaBindings | null
  /**
   * Runs `fn` on a later macrotask (`setTimeout(fn, 0)` by default): how
   * long primed rows wait for their page event. Tests pass their own.
   */
  defer?: (fn: () => void) => void
  /**
   * The clock and timers of the snooze wake timer (`Date.now` and
   * `setTimeout` by default). Tests pass their own.
   */
  clock?: InboxClock
  /**
   * The draw of the wait before an announcement is fetched, in `[0, 1)`
   * (`Math.random` by default). Tests pass their own.
   */
  random?: () => number
  /**
   * Whether the tab is in front (`document` by default, nothing on the
   * server). A hidden tab draws that wait over a wider window. Tests pass
   * their own.
   */
  page?: InboxPage | null
}

/** What the store reads from the document: whether the tab is in front. */
export interface InboxPage {
  readonly visibilityState: DocumentVisibilityState
  addEventListener(type: 'visibilitychange', listener: () => void): void
  removeEventListener(type: 'visibilitychange', listener: () => void): void
}

/**
 * The window a hidden tab draws its announcement wait over, at least:
 * Chrome fires a hidden page's timers on aligned one-second wake-ups (the
 * same instant in every process), so a draw under a second would put every
 * hidden tab on one or two of them; over 5 s they land on about five.
 */
const HIDDEN_SPREAD_MS = 5_000

/** What the wake timer runs on. */
export interface InboxClock {
  now(): number
  /**
   * A clock no wall-clock change moves (`performance.now()` by default),
   * for the time elapsed since the server's last stamp. Without it, `now()`.
   */
  monotonic?(): number
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(handle: unknown): void
}

/** `setTimeout` takes at most 2^31 − 1 ms (24.8 days): a later wake is armed in steps. */
const MAX_TIMER_MS = 24 * 24 * 60 * 60 * 1000
/** Wakes that leave the same loaded row due before it stops counting toward the timer. */
const STUCK_WAKES = 3
/** The first wait before another wake when a snooze is still due after one, doubled each time. */
const WAKE_RETRY_MS = 5_000
/** The longest wait between wakes of a snooze that stays due. */
const WAKE_RETRY_MAX_MS = 5 * 60_000
/**
 * The most rows one tail check asks for: the server's default `maxPerPage`.
 * A server configured lower answers 422, and the check goes on in chunks
 * of the server's page size.
 */
const MAX_VERIFY_PAGE = 100
/** Past this many items, a timed-out action's re-read reloads the lists instead. */
const REREAD_MAX = 25
/**
 * How long a timed-out action whose re-read found it not applied waits
 * before reading once more: the slow request may still be committed.
 */
export const SECOND_REREAD_MS = 4_000
/** Groups whose mute the store remembers, for fetches read around it. */
const MAX_MUTES = 500

export const DEFAULT_VIEW = 'default'

const NO_CHANNELS: string[] = []

/**
 * The prop's announcement channels and spread: none and `0` while the key
 * is absent (announcements off, an older server) or malformed.
 */
function announcementsOf(prop: InboxSharedProp): { channels: string[]; spread: number } {
  const raw = prop.announcements as unknown
  if (typeof raw !== 'object' || raw === null) return { channels: NO_CHANNELS, spread: 0 }
  const { channels, spread } = raw as { channels?: unknown; spread?: unknown }
  const names = Array.isArray(channels)
    ? channels.filter((c): c is string => typeof c === 'string' && c !== '')
    : []
  return {
    channels: names.length === 0 ? NO_CHANNELS : names,
    spread: typeof spread === 'number' && Number.isFinite(spread) && spread > 0 ? spread : 0,
  }
}

function initialShared(): InboxSharedState {
  return {
    ready: false,
    url: '',
    channel: null,
    identity: null,
    allowedActions: [],
    counts: { unread: 0, unseen: 0, at: 0 },
    revision: null,
    categories: [],
    tabs: [],
    categoryFilter: false,
    filterCategories: [],
    selectable: true,
    actionError: null,
    pendingActions: {},
    pendingChanges: {},
    inboxAbsent: false,
    signedOut: false,
    pauseOptions: null,
    pausedUntil: null,
    preferences: false,
    announcementChannels: NO_CHANNELS,
    announcementSpread: 0,
  }
}

function initialView(): InboxViewState {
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

/** Stable references: `getServerSnapshot` must not return a new object each call. */
const SERVER_SHARED: InboxSharedState = Object.freeze(initialShared())
const SERVER_VIEW: InboxViewState = Object.freeze(initialView())
const SERVER_ABSENT: InboxSharedState = Object.freeze({ ...initialShared(), inboxAbsent: true })
const SERVER_SIGNED_OUT: InboxSharedState = Object.freeze({ ...SERVER_ABSENT, signedOut: true })

/**
 * The shared state a store reaches when `hydrate()` takes this prop first:
 * the server snapshot of a page rendered with it (the server has no store
 * of its own per request), and of the browser's hydration, so both render
 * the same counts, tabs and chips. A new object per call: memoize it on the
 * prop. Without a prop (missing, or `null` when logged out), the empty
 * state with `inboxAbsent`, as a store that hydrated such a page.
 */
export function serverSharedState(prop: InboxSharedProp | null | undefined): InboxSharedState {
  if (prop === null) return SERVER_SIGNED_OUT
  if (prop === undefined) return SERVER_ABSENT
  return {
    ...initialShared(),
    ready: true,
    url: prop.url,
    channel: prop.channel,
    identity: prop.identity ?? null,
    allowedActions: prop.allowedActions,
    counts: prop.counts,
    revision: prop.revision,
    // Fields a server from before categories and tabs leaves out default.
    categories: prop.categories ?? [],
    tabs: prop.tabs ?? [],
    categoryFilter: chipsOf(prop).length > 0,
    filterCategories: chipsOf(prop),
    selectable: prop.selectable ?? true,
    pauseOptions: pauseOf(prop),
    // By the server's clock (the stamp of the counts), so the server's
    // render and the browser's hydration agree whatever the browser's
    // clock says; the store's own state then follows the browser's.
    pausedUntil: pauseShown(
      pauseOf(prop),
      prop.counts.pausedUntil,
      typeof prop.counts.at === 'number' ? prop.counts.at : -Infinity
    ),
    preferences: prop.preferences === true,
    announcementChannels: announcementsOf(prop).channels,
    announcementSpread: announcementsOf(prop).spread,
  }
}

/**
 * The prop's pause options, `null` while it offers none (absent, `null`,
 * or not an object). Presets that are not a list read as none.
 */
function pauseOf(prop: InboxSharedProp): InboxPauseOptions | null {
  const pause = prop.pause as unknown
  if (typeof pause !== 'object' || pause === null) return null
  const presets = (pause as { presets?: unknown }).presets
  return Array.isArray(presets) ? (pause as InboxPauseOptions) : { presets: [] }
}

function samePause(a: InboxPauseOptions | null, b: InboxPauseOptions | null) {
  if (a === b) return true
  return a !== null && b !== null && sameEntries(a.presets, b.presets)
}

/**
 * The pause to show: `until` while pausing is offered and it is a time
 * after `now`; `null` otherwise (no pause, pausing off, counts that do
 * not say, a time gone by or not a time).
 */
function pauseShown(
  pause: InboxPauseOptions | null,
  until: string | null | undefined,
  now: number
): string | null {
  if (pause === null || typeof until !== 'string') return null
  const end = parseTime(until)
  return end !== null && end > now ? until : null
}

/** Whether two pause ends are the same instant (`null`: not paused). */
function samePauseEnd(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b
  const ta = parseTime(a)
  return ta !== null && ta === parseTime(b)
}

const NO_CHIPS: InboxCategory[] = []

/**
 * The category chips a prop asks for: its `filterCategories`, or, from a
 * server that predates the list, every category when `categoryFilter` is on.
 */
function chipsOf(prop: InboxSharedProp): InboxCategory[] {
  if (Array.isArray(prop.filterCategories)) return prop.filterCategories
  return prop.categoryFilter ? (prop.categories ?? NO_CHIPS) : NO_CHIPS
}

/**
 * Whether a prop names the inbox the store holds. The identity key says it
 * outright when both sides have one: without realtime the channel is `null`
 * for everyone and the url is the app's, so an impersonation or a tenant
 * switch with no guest page in between would otherwise pass for the same
 * inbox. The channel (it names the notifiable and the tenant) and the url
 * (the endpoint) still count, and are all there is with a server that sends
 * no identity.
 */
function sameInbox(
  prop: Pick<InboxSharedProp, 'url' | 'channel' | 'identity'>,
  held: Pick<InboxSharedState, 'url' | 'channel' | 'identity'>
): boolean {
  const identity = prop.identity ?? null
  if (identity !== null && held.identity !== null && identity !== held.identity) return false
  return prop.channel === held.channel && prop.url === held.url
}

/** The state a view starts in from `initial` (what `prime()` sets): its server snapshot. */
export function serverViewState(initial: InboxViewInitial): InboxViewState {
  return { ...initialView(), ...primed(initial) }
}

function primed(initial: InboxViewInitial): Partial<InboxViewState> {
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
const MAX_BUFFERED = 20
/** The server's limit of ids per batch request. */
const BATCH_SIZE = 100
/** Items fetched for arrivals and edits, kept so every view and listener shares one request. */
const MAX_CACHED = 100
/** Old ids of rows that moved to the top under a new one (`arrived.replaces`), remembered. */
const MAX_REPLACED = 500

/**
 * The unread count for a chip or a tab: the live map of the counts when the
 * server sends one, else the number the prop came with. Without a scope,
 * the inbox's.
 */
export function unreadCount(
  state: Pick<InboxSharedState, 'counts' | 'categories' | 'tabs'> &
    Partial<Pick<InboxSharedState, 'filterCategories'>>,
  scope: { category?: string | null; tab?: string | null } = {}
): number {
  if (scope.tab !== undefined && scope.tab !== null) {
    return (
      state.counts.tabs?.[scope.tab] ?? state.tabs.find((t) => t.key === scope.tab)?.unread ?? 0
    )
  }
  if (scope.category !== undefined && scope.category !== null) {
    const key = scope.category
    return (
      state.counts.categories?.[key] ??
      state.categories.find((c) => c.key === key)?.unread ??
      state.filterCategories?.find((c) => c.key === key)?.unread ??
      0
    )
  }
  return state.counts.unread
}

/**
 * The url an item's row may render as a link (`<a href>`), or `undefined`
 * when it has none or the url rule refuses it. `open(item, event)` leaves
 * modified clicks to the browser, so only a safe url may reach an `href`.
 */
export function itemHref(item: Pick<InboxItem, 'url'>): string | undefined {
  return isSafeUrl(item.url) ? item.url : undefined
}

/** Two optional per-key count maps (`categories`, `tabs`) hold the same numbers. */
function sameMap(a?: Record<string, number>, b?: Record<string, number>) {
  if (a === b) return true
  if (!a || !b) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key])
}

function sameCounts(a: InboxCounts, b: InboxCounts) {
  return (
    a.unread === b.unread &&
    a.unseen === b.unseen &&
    a.at === b.at &&
    a.latest === b.latest &&
    a.visible === b.visible &&
    a.wakeAt === b.wakeAt &&
    a.pausedUntil === b.pausedUntil &&
    sameMap(a.categories, b.categories) &&
    sameMap(a.tabs, b.tabs)
  )
}

/**
 * The counts to keep when new ones arrive: the ones the server read last.
 * A page rendered before a change was stored, a prefetched page, a message
 * delayed on the wire all carry an older stamp and lose to what is on
 * screen. The same stamp is taken, so a re-read of the same instant wins.
 */
function latest(current: InboxCounts, next: InboxCounts): InboxCounts {
  // Counts without a stamp (a hand-written payload) are taken as they come.
  if (typeof next.at === 'number' && next.at < current.at) return current
  return sameCounts(current, next) ? current : next
}

/**
 * Whether `latest` mark `a` is newer than `b` (see `InboxCounts.latest`):
 * any id is newer than no item (`null`); nothing is newer than a mark
 * that is not known (`undefined`, a server from before it).
 */
function newerMark(a: string | null | undefined, b: string | null | undefined): a is string {
  return typeof a === 'string' && (b === null || (typeof b === 'string' && a > b))
}

/** The newer of two marks; a known one over an unknown one. */
function higherMark(a: string | null | undefined, b: string | null | undefined) {
  if (a === undefined) return b
  return newerMark(b, a) ? b : a
}

function sameList(a: string[], b: string[]) {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

/** Small JSON-shaped prop entries (categories, tabs), compared by value. */
function sameEntries(a: unknown[], b: unknown[]) {
  return a.length === b.length && JSON.stringify(a) === JSON.stringify(b)
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

/** An ISO time as ms, or `null` (none, or not a date). */
function parseTime(value: string | null | undefined): number | null {
  if (typeof value !== 'string') return null
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : time
}

const earliest = (a: number | null, b: number | null) =>
  a === null ? b : b === null ? a : Math.min(a, b)

/**
 * A snooze's time as the server takes it: a `TypeError` for what is not a
 * valid date, a `RangeError` for a time already gone by (`now`, this
 * clock), both before anything changes.
 */
function snoozeTime(until: unknown, now: number): string {
  if (!(until instanceof Date) || Number.isNaN(until.getTime())) {
    throw new TypeError('[adonis-inertia-notifications] snooze needs a valid Date for `until`')
  }
  if (until.getTime() <= now) {
    throw new RangeError('[adonis-inertia-notifications] snooze needs an `until` in the future')
  }
  return until.toISOString()
}

/** An action's promise for the API, which resolves with nothing. */
const act = (running: Promise<boolean>): Promise<void> => running.then(() => undefined)

/** Whether a copy read from the server shows an action applied. */
function appliedTo(item: InboxItem, action: string): boolean {
  switch (action) {
    case 'read':
      return item.readAt !== null
    case 'unread':
      return item.readAt === null
    case 'seen':
      return item.seenAt !== null
    case 'archive':
      return item.archivedAt !== null
    case 'unarchive':
      return item.archivedAt === null
    case 'complete':
      return item.result !== null
    case 'snooze':
      return item.snoozedUntil !== null
    case 'unsnooze':
      return item.snoozedUntil === null
    default:
      return false
  }
}

/** The newest (largest) id of a list; ids are UUIDv7, so they sort by time. */
function newestId(items: InboxItem[]): string | undefined {
  let max: string | undefined
  for (const item of items) if (max === undefined || item.id > max) max = item.id
  return max
}

/** A plain link action, so `open()` follows the url rule and visit logic of every action. */
function linkTo(url: string): ActionData {
  return {
    label: '',
    url,
    method: 'get',
    data: null,
    external: false,
    newTab: false,
    event: null,
    payload: null,
    preserveScroll: null,
    preserveState: null,
    only: null,
    keepOpen: false,
    altText: null,
    result: null,
  }
}

type Scope = Pick<InboxViewState, 'filter' | 'category' | 'tab'>

type StateAction =
  'read' | 'unread' | 'seen' | 'archive' | 'unarchive' | 'complete' | 'snooze' | 'unsnooze'

const STATE_ACTIONS = new Set([
  'read',
  'unread',
  'seen',
  'archive',
  'unarchive',
  'complete',
  'snooze',
  'unsnooze',
])
const isStateAction = (action: string): action is StateAction => STATE_ACTIONS.has(action)

/**
 * A local change of one item that the lists already show (an own action,
 * or a state change received from elsewhere). A copy of the item fetched
 * around it may have been read before the server stored the change, so the
 * step is applied again on top of that copy.
 */
interface Step {
  action: StateAction | 'delete'
  now: string
  result?: InboxResult
  /** A snooze's time. */
  until?: string
  /** An own action still waiting for its answer: the server may not have it yet. */
  open: boolean
  /** The own action failed: no copy takes it from then on. */
  cancelled: boolean
  /** While it was open, a fetched copy took it, or it kept an item out of a list. */
  shown: boolean
}

/** A mute (or unmute) of a group the lists took, for the copies fetched around it. */
interface GroupMute {
  muted: boolean
  /** An own action still waiting for its answer. */
  open: boolean
  /** The `muteSeq` it closed at (answered, or received from elsewhere); `Infinity` while open. */
  closedAt: number
}

/**
 * What is going on with one item, kept only while something is: fetches
 * that will place it, own actions waiting for their answer.
 */
/** What re-reading the items of an action whose outcome is unknown found. */
interface Truth {
  /** The server's copy of each item read, `null` for one it no longer has. */
  copies: Map<string, InboxItem | null>
  applied: boolean
  /** Some item could not be read: nothing is known about it. */
  failed: boolean
  /** The counts, read along with the items (`null` when that failed). */
  counts: Promise<InboxCounts | null>
}

interface Pending {
  /**
   * Placing fetches in flight, each by the absolute index of the first step
   * it replays (`dropped` + its index in `steps`).
   */
  froms: number[]
  /** Moves with every event that makes a fetch in flight the older one. */
  gen: number
  /**
   * In the order the lists took them. Only the head is ever dropped (see
   * `compact`), below every index a fetch in flight or an open step needs.
   */
  steps: Step[]
  /** How many steps were dropped from the head so far. */
  dropped: number
}

/**
 * A message held for a view whose page is in flight, with the items the
 * other views listed when it came (an item archived in one list may enter
 * this one when the replay runs, after the other list dropped it).
 */
interface Held {
  msg: RealtimeMessage
  known: Map<string, InboxItem>
}

/** A view's state and the bookkeeping of its fetches. */
interface ViewCtl {
  core: ReturnType<typeof createStore<InboxViewState>>
  api: InboxView
  // Bumped by every list (re)load of this view and by a reset. A response
  // that comes back with an older number belongs to a superseded list.
  seq: number
  // Realtime messages (and this tab's own confirmed changes) received while
  // a page fetch of this view is in flight. The page was read before them,
  // so applying them right away would be undone when it lands: they are
  // replayed on top of it instead. `null` when no fetch is pending; past
  // MAX_BUFFERED the replay gives way to one more reload.
  buffered: Held[] | null
  overflowed: boolean
  // The fetches the buffer waits for (a full page and/or a loadMore). The
  // replay runs once the last one lands. A full page supersedes every
  // fetch before it, so it takes the buffer over alone.
  owners: Set<number>
  nextOwner: number
  // Ids removed by delete/retract since this view's last full page. A late
  // item fetch or a failed action's restore must not bring them back.
  tombstones: Set<string>
  // A load asked for before the shared prop names the url: a page's mount
  // effect can run before Inertia reports the first page. It runs once the
  // prop arrives (the last scope asked wins), or ends with a logout prop.
  waiting: { scope: Scope; done: Array<() => void> } | null
  // Who renders it. When the last subscriber leaves, the view is dormant
  // (no changes, no reloads) and released on the next microtask; a view
  // nobody ever subscribed to (a prefetch) stays live.
  subscribers: number
  everSubscribed: boolean
  released: boolean
  name: string
  // How many pages the list on screen was built from: 1 after a first page
  // (loaded or primed), one more for each `loadMore` that landed. Past one,
  // a background reload merges its first page instead of replacing the
  // list (see `fetchPage`).
  pages: number
  // Rows `prime()` put in (a page's server-rendered first page) that
  // nothing has judged or replaced yet: see `judge`. Cleared by the page
  // event that follows the render, by the deferred check when none came,
  // and by any load, `loadMore`, release or logout.
  primed: PrimedRows | null
  // The rows of a full first page that had a next one: the server's page
  // size, the fallback chunk when a tail check asks for more than the
  // server's `maxPerPage` allows.
  pageSize: number | null
  // How many rows one tail check asks for at most (see `verifyTail`).
  verifyChunk: number
  // The tail check running, which a second `verify()` joins.
  verifying: Promise<void> | null
  // The filter the app asked for, which may differ from the one fetched
  // (`InboxViewState.filter`): with snoozing off, a `snoozed` list fetches
  // `all` (see `fetchPage`), and goes back to `snoozed` once it is on.
  requested: InboxFilter | null
  // The newest `latest` mark this list was read with, from its own first
  // pages only (see `listsLatest`): an item it was given otherwise (a row
  // that moved to the top, an own unarchive) says nothing of what arrived
  // below that item's id. `undefined` until one comes.
  latest: string | null | undefined
  // How many rows the visible list held (`InboxCounts.visible`) when this
  // list was read: set by its own first pages only, never above a reading
  // made while that page was out, lowered by any reading with fewer (see
  // `lowerVisible`). `undefined` until one comes.
  visible: number | undefined
  // Old ids of rows that moved to the top while this view held arrivals:
  // the row stays where the reader sees it (dead: its id is retired, so an
  // action on it does nothing) until `showPending()` swaps it for the new
  // one waiting behind the pill.
  superseded: Set<string>
}

/** The revision primed rows came with, and whether the app's hydration rendered them. */
interface PrimedRows {
  revision: string | null | undefined
  hydrating: boolean
}

/**
 * Calls an app's listener. Its error is the app's bug, not the store's: it
 * is rethrown on a microtask (the console still shows it) so it cannot roll
 * back an action the server applied, skip the other listeners (the
 * cross-tab relay among them) or reject `receive()`.
 */
function callListener<T>(fn: (value: T) => void, value: T) {
  try {
    fn(value)
  } catch (error) {
    queueMicrotask(() => {
      throw error
    })
  }
}

/**
 * The inbox as the browser sees it: one shared state (counts, config) and
 * any number of named lists ("views"), each with its own filter, category,
 * tab, pages and fetch bookkeeping. An action, a realtime message and a
 * reload reach every view; each decides whether an item enters it.
 *
 * Every change produces a new state and a new items array, while untouched
 * items keep their identity. Errors never reject the returned promises:
 * they land in `actionError` (actions) or the view's `error` (loads).
 */
export function createInboxApi(http: InboxHttp, options: InboxApiOptions = {}): InboxApi {
  const shared = createStore<InboxSharedState>(initialShared(), SERVER_SHARED)
  const listeners = new Set<(msg: RealtimeMessage) => void>()
  const arrivalListeners = new Set<(item: InboxItem) => void>()
  const receiveListeners = new Set<(msg: RealtimeMessage) => void>()
  const resetListeners = new Set<() => void>()
  const replaceListeners = new Set<(moved: { id: string; replaces: string }) => void>()
  const snoozeListeners = new Set<(ids: string[]) => void>()
  // Announcements gone from this person's center (withdrawn, out of their
  // audience, ended): the browser alerts close theirs.
  const endListeners = new Set<(ended: AnnouncementEnd) => void>()
  function notifyEnded(ended: AnnouncementEnd) {
    for (const fn of [...endListeners]) callListener(fn, ended)
  }
  const notifySnoozed = (ids: string[]) => {
    for (const fn of [...snoozeListeners]) callListener(fn, ids)
  }
  const views = new Map<string, ViewCtl>()
  const get = shared.get

  // The clock and timers of the snooze wake and of the pause. Declared
  // before anything that writes the state, which reads it (`shownPause`).
  const clock: InboxClock = options.clock ?? {
    now: () => Date.now(),
    monotonic:
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? () => performance.now()
        : undefined,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  }

  // The store's estimate of the server's clock: the newest `counts.at`
  // heard plus the time elapsed since it came. The elapsed part takes the
  // larger of the monotonic clock (no wall-clock change moves it) and the
  // wall clock (which goes on while a laptop sleeps, when some browsers'
  // monotonic clock stops). A stamp is the moment the server read the
  // counts, at or before the moment they arrive, so each reading gives a
  // lower bound: the largest one is kept, and an old page (a history
  // entry, a delayed message) never pulls the estimate back. `null` until
  // counts with a stamp came: the browser's clock then.
  let serverAnchor: { at: number; mono: number; wall: number } | null = null
  const monotonic = () => clock.monotonic?.() ?? clock.now()
  function serverNow(): number {
    if (serverAnchor === null) return clock.now()
    const elapsed = Math.max(monotonic() - serverAnchor.mono, clock.now() - serverAnchor.wall, 0)
    return serverAnchor.at + elapsed
  }
  function noteServerTime(counts: InboxCounts) {
    const at = counts.at
    if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) return
    if (serverAnchor !== null && at <= serverNow()) return
    // Anchored on arrival, not when the server read the counts: the estimate starts
    // behind by the page's load time until newer counts come (known, not fixed).
    serverAnchor = { at, mono: monotonic(), wall: clock.now() }
  }

  // `pause()` and `resume()` waiting for their answer, oldest first: the
  // newest one shows over the server's value (see `pausedUntil`).
  const pauseOps: Array<{ until: string | null }> = []
  // The pause the state shows, worked out on every write of the state, so
  // it always matches the counts (and the operations) it sits next to. By
  // `serverNow()`, which reads `clock`: declared above for that reason.
  const shownPause = (s: InboxSharedState): string | null => {
    const pending = pauseOps.length > 0 ? pauseOps[pauseOps.length - 1].until : undefined
    const until = pending === undefined ? s.counts.pausedUntil : pending
    return pauseShown(s.pauseOptions, until, serverNow())
  }
  const setShared = (next: InboxSharedState) => {
    if (next.counts !== get().counts) noteServerTime(next.counts)
    const pausedUntil = shownPause(next)
    shared.set(pausedUntil === next.pausedUntil ? next : { ...next, pausedUntil })
    armPause()
  }
  const patch = (next: Partial<InboxSharedState>) => setShared({ ...get(), ...next })
  const setCounts = (next: InboxCounts) => {
    const counts = latest(get().counts, next)
    if (counts !== get().counts) patch({ counts })
  }

  const defer = options.defer ?? ((fn: () => void) => void setTimeout(fn, 0))

  // Whether a page event reached the store yet (the provider's own feed
  // aside). The app's hydration renders before Inertia's first one; a part
  // that hydrates after it (a Suspense boundary, a lazy chunk) missed
  // whatever happened since the page loaded.
  let pageSeen = false

  // Bumped when the inbox starts belonging to someone else (logout, another
  // user or tenant, another endpoint). An answer from before that describes
  // the previous inbox and must not touch the new one.
  let epoch = 0

  /**
   * Arrivals without realtime, told by the `latest` mark of the counts
   * (the newest id on top of the inbox: ids sort by time, and a row that
   * comes back on top gets a new id). Each list knows the mark it was read
   * with (`listsLatest`); an answer whose mark is newer than a list's means
   * something arrived that the list lacks. It is put aside here (the
   * largest heard) until no page read and no own write is in flight, then
   * the lists behind it reload once, with the tail marked
   * (`settleArrivals`). A write may hang until it times out: a poll stops
   * waiting for writes for what was heard before it, so an arrival waits
   * at most until the poll after the one that first carried it. A reload whose page carries the mark raises its list
   * to it, so the same mark never reloads again; one that fails leaves the
   * list behind, and the next answer tries again. `undefined`: nothing
   * heard.
   */
  let heardLatest: string | undefined
  // The same for `InboxCounts.visible`: an item that comes back under its
  // old id (unarchived, unsnoozed by hand, elsewhere) leaves the mark
  // level and raises this number. The largest heard above a list's.
  let heardVisible: number | undefined
  // The newest id an arrival message told (realtime or another tab): with
  // realtime live, a newer `latest` that no list holds came untold.
  let toldLatest: string | undefined
  // One entry per first page read in flight: the lowest `visible` any
  // reading carried since it started (see `lowerVisible`).
  const readsLow = new Set<{ low: number }>()
  // First page reads in flight (`fetchPage`): their marks may settle what
  // was heard, so nothing reloads before they land.
  let firstPagesInFlight = 0

  // Bumped by every page fetch of any view and by a reset: counts read
  // before one of them are not the latest word.
  let pageSeq = 0

  // The newest ids of the shared prop, the bound of "mark all" when no list
  // is loaded yet. Not part of the state: nothing renders it.
  let latestIds: string[] = []

  let destroyed = false

  // One fetch per item, shared by every view and arrival listener. A change
  // to the item drops its entry, so a later reader asks again.
  const itemCache = new Map<string, Promise<InboxItem | null>>()
  // Ids whose last fetch answered 404: the server no longer has them.
  // Bounded like the cache, and cleared with the inbox.
  const notFound = new Set<string>()
  // The waits before a second re-read (see `optimistic`), each with its
  // timer: a reset ends them.
  const sleeps = new Map<() => void, unknown>()

  // Announcements whose item is still being fetched, by id: a delete or
  // retract meanwhile cancels every one of them.
  const announcing = new Map<string, Set<{ cancelled: boolean }>>()

  // Old ids of rows that moved to the top under a new id (an arrival with
  // `replaces`), oldest first. Such an id is gone for good, as a deleted
  // one is, but nothing failed: an action on it ends quietly (see
  // `optimistic`). Bounded, and cleared with the inbox.
  const replaced = new Set<string>()

  // The counts stamp (`counts.at`) of the last change received for each id.
  // A realtime message and its cross-tab copy may land out of order (a
  // snooze then an unsnooze made fast in another tab): a change older than
  // the last one applied to an id is not applied to it again. Bounded, and
  // cleared with the inbox.
  const changedAt = new Map<string, number>()

  // The items something is going on with, by id (see `Pending`). The one
  // place that reconciles a fetched copy with what happened locally:
  // - a fetch that will be placed (an arrival, an edit) asks again when a
  //   newer event made it the older one (`gen`), so what it places is never
  //   older than what a later fetch placed;
  // - the copy it places gets every step since the first own action that
  //   was still unanswered when the fetch started (the server may have read
  //   the item before storing it), failed actions aside;
  // - a failed action whose step a placed copy took is fetched again.
  // An entry lasts while a fetch is in flight or an own action waits for
  // its answer, so nothing grows without bound.
  const tracked = new Map<string, Pending>()

  // Muting changes a group, not ids: the record by id above cannot hold it.
  // The same idea by group (the reference's per-group revisions): each mute
  // the lists took, own or from elsewhere, until it can no longer matter.
  // A fetch notes `muteSeq` when it starts; a copy it brings of an item of
  // a recorded group takes the recorded state when the mute was still open
  // (an own action unanswered: the server may not have it yet), or closed
  // after the fetch started (the server may have read the item before it).
  // A copy read after that is the server's word and is left alone.
  let muteSeq = 0
  const groupMutes = new Map<string, GroupMute>()
  // When each item fetch started, for the mutes recorded around it.
  const fetchStarts = new WeakMap<Promise<InboxItem | null>, number>()

  function recordMute(group: string, muted: boolean, open: boolean): GroupMute {
    const entry: GroupMute = { muted, open, closedAt: open ? Infinity : ++muteSeq }
    if (open) muteSeq++
    groupMutes.delete(group)
    groupMutes.set(group, entry)
    if (groupMutes.size > MAX_MUTES) groupMutes.delete(groupMutes.keys().next().value!)
    return entry
  }

  /** A copy fetched from `start` on, with the mutes recorded around its read. */
  function withMute(item: InboxItem, start: number): InboxItem {
    if (item.group === null) return item
    const entry = groupMutes.get(item.group)
    if (!entry || (!entry.open && start >= entry.closedAt) || item.muted === entry.muted) {
      return item
    }
    return { ...item, muted: entry.muted }
  }

  const withMutes = (items: InboxItem[], start: number) =>
    groupMutes.size === 0 ? items : items.map((item) => withMute(item, start))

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

  function fetchItem(id: string): Promise<InboxItem | null> {
    let entry = itemCache.get(id)
    if (!entry) {
      const startEpoch = epoch
      const fetched: Promise<InboxItem | null> = http.item(id).then(
        (res) => {
          notFound.delete(id)
          if (epoch !== startEpoch || destroyed) return null
          const copy = normalizeItem(res.item)
          // The server follows an old id to the row's new one (`GET /:id`):
          // the row moved to the top meanwhile, and this is how the client
          // learns it (its arrival was missed, or is still on its way).
          if (copy.id !== id) movedTo(id, copy, fetchStarts.get(fetched) ?? muteSeq)
          return copy
        },
        (error) => {
          // Gone or unreachable: the next reader may ask again.
          if (itemCache.get(id) === fetched) itemCache.delete(id)
          if (typeof error === 'object' && error !== null && isNotFound(error)) {
            notFound.delete(id)
            notFound.add(id)
            if (notFound.size > MAX_CACHED) notFound.delete(notFound.values().next().value!)
            // A plain item GET (never an action, whose 404 may only mean
            // the action is off): the item is gone on the server.
            if (epoch === startEpoch && !destroyed) dropEverywhere(id)
          }
          return null
        }
      )
      entry = fetched
      fetchStarts.set(fetched, muteSeq)
      itemCache.set(id, entry)
      if (itemCache.size > MAX_CACHED) itemCache.delete(itemCache.keys().next().value!)
    }
    return entry
  }

  /**
   * A fetch by `old` brought the row under a new id: `old` is retired as an
   * arrival with `replaces` retires it, and the copy takes its place in
   * every view (in the same change, so no state shows both or neither).
   */
  function movedTo(old: string, copy: InboxItem, start: number) {
    retire(old)
    for (const fn of [...replaceListeners]) callListener(fn, { id: copy.id, replaces: old })
    const placed = withMute(copy, start)
    for (const v of liveViews()) {
      v.tombstones.add(old)
      placeItem(v, placed, old)
    }
  }

  /** An item the server no longer has: out of every view, and kept out. */
  function dropEverywhere(id: string) {
    unannounce([id])
    for (const v of views.values()) {
      v.tombstones.add(id)
      const s = vget(v)
      if (s.items.some((i) => i.id === id) || s.pending.some((i) => i.id === id)) {
        vpatch(v, {
          items: s.items.filter((i) => i.id !== id),
          pending: s.pending.filter((i) => i.id !== id),
        })
      }
    }
  }

  /**
   * Drops an item's entry once nothing is going on with it, or else the
   * steps nothing can replay anymore: closed ones before the first open
   * step and before the first step of every fetch in flight. A record kept
   * alive by overlapping actions would otherwise grow without bound.
   */
  function prune(id: string) {
    const entry = tracked.get(id)
    if (!entry) return
    if (entry.froms.length === 0 && !entry.steps.some((s) => s.open)) {
      tracked.delete(id)
      return
    }
    const firstOpen = entry.steps.findIndex((s) => s.open)
    let limit = firstOpen === -1 ? entry.steps.length : firstOpen
    for (const from of entry.froms) limit = Math.min(limit, from - entry.dropped)
    if (limit > 0) {
      entry.steps.splice(0, limit)
      entry.dropped += limit
    }
  }

  const newPending = (): Pending => ({ froms: [], gen: 0, steps: [], dropped: 0 })

  /**
   * List pages in flight, each with the first step it replays for every
   * item something is going on with. The server may read a page before it
   * stores an own action sent meanwhile (a completion sent after a visit
   * answered, a read), even one answered before the page lands: the page's
   * copies take those steps again, as a placing fetch's copy does.
   */
  const pageReads = new Set<Map<string, number>>()

  function startPageRead(): Map<string, number> {
    const read = new Map<string, number>()
    for (const [id, entry] of tracked) {
      const firstOpen = entry.steps.findIndex((s) => s.open)
      if (firstOpen === -1) continue
      const from = entry.dropped + firstOpen
      read.set(id, from)
      entry.froms.push(from)
    }
    pageReads.add(read)
    return read
  }

  /**
   * The page's items with the steps they may lack; lets go of the steps it
   * held. A copy that a step takes out of the list (`filter`: archived by
   * an own action the server had not stored yet, say) is left out, so the
   * page does not show again what the user just sent away; should the
   * action fail, the step is noted as shown and the item is fetched again.
   */
  function endPageRead(
    read: Map<string, number>,
    items: InboxItem[] | null,
    filter: InboxFilter
  ): InboxItem[] {
    pageReads.delete(read)
    const byId = new Map<string, Step[]>()
    for (const [id, from] of read) {
      const entry = tracked.get(id)
      if (!entry) continue
      byId.set(id, entry.steps.slice(from - entry.dropped))
      entry.froms.splice(entry.froms.indexOf(from), 1)
      prune(id)
    }
    const out: InboxItem[] = []
    for (const item of items ?? []) {
      const steps = byId.get(item.id)
      if (!steps) {
        out.push(item)
        continue
      }
      const copy = replaySteps(item, steps)
      if (copy === item || staysAfter(item, copy, filter)) out.push(copy)
    }
    return out
  }

  /** A copy read from the server with local steps it may not have had applied on top. */
  function replaySteps(copy: InboxItem, steps: Step[]): InboxItem {
    let item = copy
    for (const step of steps) {
      if (step.cancelled) continue
      // Should the action fail, this copy showed (or hid) something false.
      if (step.open) step.shown = true
      if (step.action === 'delete') continue
      // A copy the server already completed carries the stored result (its
      // message, its time): the local guess must not replace it.
      const result = step.action === 'complete' && item.result !== null ? undefined : step.result
      item = transitionItem(item, step.action, step.now, result, step.until)
    }
    return item
  }

  /** Forgets the cached copy of these items: they changed. */
  function forget(ids: Iterable<string>) {
    for (const id of ids) itemCache.delete(id)
  }

  /**
   * These items must be fetched again (an arrival, an edit or a completion
   * elsewhere, a failed action): a fetch already in flight is the older
   * one, and asks again when it lands.
   */
  function supersede(ids: Iterable<string>) {
    for (const id of ids) {
      itemCache.delete(id)
      const entry = tracked.get(id)
      if (entry) entry.gen++
    }
  }

  /** These items are gone (delete, retract): nothing announces them anymore. */
  function unannounce(ids: Iterable<string>) {
    for (const id of ids) {
      for (const token of announcing.get(id) ?? []) token.cancelled = true
      announcing.delete(id)
    }
  }

  /**
   * A row moved to the top under a new id (`arrived.replaces`): its old id
   * is gone, the way a retracted item's is. Its cached copy and pending
   * announcement go, its record of steps ends (no copy of the old id is
   * fetched or placed again; the new id is fetched fresh, with whatever
   * the server applied before the move), and so does a lock an item action
   * held on it: the action on the old id ends as "gone". The views drop the
   * row in `arrivedInView`.
   */
  function retire(id: string) {
    replaced.delete(id)
    replaced.add(id)
    if (replaced.size > MAX_REPLACED) replaced.delete(replaced.values().next().value!)
    forget([id])
    unannounce([id])
    tracked.delete(id)
    const running = get().pendingActions
    if (id in running) {
      const rest = { ...running }
      delete rest[id]
      patch({ pendingActions: rest })
    }
    // A 404 that reached this tab before the arrival saying why: the action
    // asked for a row that had already moved to the top. Only a 404 whose
    // items are all replaced now is that (a disabled action answers 404
    // too, and stays an error).
    // The user's intent (read, archive...) is not applied to the new id:
    // acceptable, because the item visibly comes back on top as new, so
    // the user sees it and can act again.
    const failed = get().actionError
    if (failed !== null && isNotFound(failed)) {
      const of = failedIds.get(failed)
      if (of !== undefined && of.length > 0 && of.every((i) => replaced.has(i))) {
        retiredFailures.add(failed)
        patch({ actionError: null })
      }
    }
  }

  /**
   * Notes a change the lists just took, for the copies fetched around it.
   * An own action (`open`) is kept until its answer, and its steps are
   * returned by id; a change from elsewhere is already on the server, so
   * it only matters to items something is going on with.
   */
  function logStep(
    ids: Iterable<string>,
    step: Pick<Step, 'action' | 'now' | 'result' | 'until'>,
    open: boolean
  ): Map<string, Step> {
    const logged = new Map<string, Step>()
    for (const id of ids) {
      itemCache.delete(id)
      let entry = tracked.get(id)
      if (!entry) {
        if (!open) continue
        tracked.set(id, (entry = newPending()))
      }
      const own: Step = { ...step, open, cancelled: false, shown: false }
      entry.steps.push(own)
      logged.set(id, own)
      for (const read of pageReads) {
        if (read.has(id)) continue
        const from = entry.dropped + entry.steps.length - 1
        read.set(id, from)
        entry.froms.push(from)
      }
    }
    return logged
  }

  /**
   * Whether a view must not (re)list an item: deleted, or being deleted
   * from here (an own delete waits for its answer). The second case is
   * noted on the delete: should it fail, the item is fetched again, since
   * something was kept out of a list on its account.
   */
  function gone(v: ViewCtl, id: string) {
    return v.tombstones.has(id) || deleting(id)
  }

  /** Whether an own delete of the item waits for its answer (noted on it, see `gone`). */
  function deleting(id: string) {
    const leaving = tracked.get(id)?.steps.find((s) => s.open && s.action === 'delete')
    if (leaving) leaving.shown = true
    return leaving !== undefined
  }

  /**
   * Fetches an item to place it: the server's latest copy (a newer event
   * during the fetch makes it ask again) with the local steps the server
   * may not have had when it read the item applied on top, in the order the
   * lists took them. `null` when the fetch failed.
   */
  async function fetchToPlace(id: string): Promise<InboxItem | null> {
    let entry = tracked.get(id)
    if (!entry) tracked.set(id, (entry = newPending()))
    // Steps are absolute and idempotent, so taking one the server already
    // had changes nothing: everything from the first unanswered own action
    // on is replayed, and so is whatever comes while the fetch is out.
    const firstOpen = entry.steps.findIndex((s) => s.open)
    const from = entry.dropped + (firstOpen === -1 ? entry.steps.length : firstOpen)
    entry.froms.push(from)
    const startEpoch = epoch
    let item: InboxItem | null
    let replay: Step[]
    let start = muteSeq
    try {
      for (;;) {
        const gen = entry.gen
        const fetching = fetchItem(id)
        start = fetchStarts.get(fetching) ?? start
        item = await fetching
        if (entry.gen === gen || epoch !== startEpoch) break
      }
    } finally {
      // Taken before this fetch lets go of its steps, which may drop them.
      replay = entry.steps.slice(from - entry.dropped)
      entry.froms.splice(entry.froms.indexOf(from), 1)
      if (tracked.get(id) === entry) prune(id)
    }
    // A copy under another id (the row moved) was placed by `movedTo`; the
    // old id's steps are not the new row's.
    if (!item || destroyed || item.id !== id) return null
    return replaySteps(withMute(item, start), replay)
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
    // A superseded fetch (or one from before a reset) leaves the buffer to
    // whoever owns it now.
    if (!v.owners.delete(owner) || v.owners.size > 0) return
    const held = v.buffered ?? []
    const reload = v.overflowed
    v.buffered = null
    v.overflowed = false
    if (reload) return reloadInBackground(v)
    // The counts were taken when each message came: taking them again here
    // would undo an optimistic guess made since.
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
    if (destroyed || v.released) return
    // Snoozing off: the server lists `all` for `snoozed`, and so does this
    // view, whose rows would otherwise leave it at any change.
    const scope: Scope =
      given.filter === 'snoozed' && !get().allowedActions.includes('snooze')
        ? { ...given, filter: 'all' }
        : given
    const mine = ++v.seq
    pageSeq++
    firstPagesInFlight++
    // The lowest `visible` any reading carries while this page is out: a
    // page read before an own archive may land after its answer.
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
    const muteStart = muteSeq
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
        // A page read before an own delete reached the server may still
        // hold the item: it stays out until the answer (and comes back,
        // fetched again, if the delete fails).
        const page = listed.filter((i) => !deleting(i.id))
        // A background reload of a list several pages deep only knows the
        // first page again. Replacing the list with it would cut the rows
        // below from under the reader (and their scroll position with
        // them), so the fresh page is merged instead: it stands for every
        // id down to its last one (`bottom`), and the rows below that, with
        // the cursor that follows them, stay as they are. Not when the
        // fresh page is the whole list (no next page: what it lacks is
        // gone), nor when it ends above everything listed (rows may hide
        // in the gap, which no cursor would ever load).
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
          // A held list keeps its rows still: what the reload brings above
          // the newest row shown waits behind the pill with the rest. A held
          // item the fresh page lacks was deleted while its message was
          // missed: it must not come back with `showPending()`.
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
          // A superseded row (it moved to the top, its new one waits behind
          // the pill) is gone from the fresh page, but stays under the
          // reader until `showPending()`.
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
          // The rows below the fresh first page were not read again. When
          // realtime messages may have been lost (`markTail`: a reconnect, a
          // revision gap) a change missed meanwhile may still show there, so
          // they are to verify (`verify()`); a mark already there stays,
          // never above the fresh page.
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
        // This list now shows what its mark stands for; the lists read
        // before it may not (another view, a list read alone).
        v.latest = higherMark(v.latest, res.counts.latest)
        // Never above what a reading said after this page was read; an
        // answer without the number leaves the list's own as it was.
        if (typeof res.counts.visible === 'number') {
          v.visible = Math.min(res.counts.visible, since.low)
        }
        hear(res.counts)
        armWake()
        if (!merging) {
          if (res.nextCursor !== null && res.items.length > 0) v.pageSize = res.items.length
          v.pages = 1
          // The rows below were not read again: what was deleted from them
          // stays deleted for a late fetch or a failed action's restore.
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
   * A view whose last subscriber left (it is released on the next
   * microtask): it takes no change, message or reload meanwhile. A view
   * nobody ever subscribed to (`load()` called directly, a prefetch) and
   * the default view stay live.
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
   * Reloads a view without clearing what it shows; a dormant view is
   * skipped. `markTail`: realtime messages may have been lost, so the rows
   * below a merged first page are to verify.
   */
  function reloadInBackground(v: ViewCtl, markTail = false): Promise<void> {
    return dormant(v) ? Promise.resolve() : fetchPage(v, scopeOf(v), true, markTail)
  }

  function load(v: ViewCtl, opts: InboxFilter | LoadOptions = {}): Promise<void> {
    if (destroyed || v.released) return Promise.resolve()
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
    if (destroyed || v.released) return
    if (!s.loaded || s.nextCursor === null || s.loading) return
    const mine = v.seq
    const cursor = s.nextCursor
    v.primed = null
    // The next page is read before whatever arrives meanwhile, exactly
    // like a full page: messages wait for it and are replayed on top.
    const owner = openBuffer(v, false)
    vpatch(v, { loading: true, error: null, moreFailed: false })
    const read = startPageRead()
    const muteStart = muteSeq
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
        // A background reload that started before this page replaced the
        // first page (and the cursor) meanwhile: this page follows a list
        // that is no longer on screen.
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
        armWake()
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
   * Reads again the rows to verify (below `verifyFrom`) and merges them
   * (see `InboxView.verify`): in one request when they fit the server's
   * page size limit, through the list's own paged request (`cursor` and
   * `per_page`), else in as few as needed, one after the other. In the
   * background: no `loading`, no `error` (a failure leaves the rows to
   * verify for the next call). A call while one runs joins it.
   */
  function verifyTail(v: ViewCtl): Promise<void> {
    if (destroyed || v.released) return Promise.resolve()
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
    if (destroyed || v.released || !s.loaded || s.verifyFrom === null) return false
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
    const muteStart = muteSeq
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
        // The page stands for every id from `from` down to its last row
        // (`end`, the cursor after it), or to the end of the list.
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
        // A listed row of the range the page lacks was deleted, archived or
        // changed out of this list elsewhere; the page's rows replace their
        // copies, or enter where they sort.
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
        armWake()
      }
    } catch (error) {
      endPageRead(read, null, s.filter)
      // A server whose `maxPerPage` is below the request: in chunks of its
      // page size from now on, or, when that is unknown (a primed list) or
      // no smaller, of 20 rows at most and half the refused size, down to
      // one row: the check never stops for good on a small `maxPerPage`.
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
   * Applies a change to one view: the items it lists (and holds) change in
   * place or leave; an item listed elsewhere that now belongs here enters
   * where it sorts, unless it is older than the pages loaded so far (the
   * next page brings it).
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
   * Puts the server's copy of an item where it belongs in a view: in place
   * when it stays, out when an edit took it out of the view's category or
   * tab, in when an arrival or an edit brought it in. An item older than
   * the pages loaded so far stays out (a `key()` re-send keeps its old id):
   * the page it belongs to brings it, in order.
   */
  function placeItem(v: ViewCtl, item: InboxItem, drop?: string) {
    const current = vget(v)
    // `drop`: a row that leaves in the same change (the old id of a row
    // that moved to the top), so no state shows the notification twice or
    // not at all.
    const without = (list: InboxItem[]) =>
      drop !== undefined && list.some((i) => i.id === drop)
        ? list.filter((i) => i.id !== drop)
        : list
    // A held list keeps the old row where the reader sees it while the new
    // one waits behind the pill (see `superseded`); decided once placed.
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
        // Where it sorts (on top when it is the newest). A held list keeps its
        // rows still: whatever enters waits behind the pill.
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
    // The row moved to the top under `id`: its old id leaves this view the
    // way a retracted item does, and stays out (a late fetch, a restore).
    // The counts came with the message, absolute, so nothing is counted
    // twice.
    let held = false
    if (replaces !== undefined) {
      held = s.items.some((i) => i.id === replaces) || s.pending.some((i) => i.id === replaces)
      v.tombstones.add(replaces)
    }
    // The old row leaves in the change that places the new one (after its
    // fetch), or alone when there is nothing to place: an open list never
    // shows the notification gone for the length of a request.
    const dropOld = () => {
      if (held) changeView(v, 'retract', new Set([replaces!]), new Map(), new Date().toISOString())
    }
    // Before the list is loaded only the bell matters; the first load
    // brings the full list anyway.
    if (!s.loaded || v.tombstones.has(id)) return dropOld()
    // New items are never archived, but a `key()` re-send of a listed one
    // (the same id; the server resets its state and may change its
    // category or meta) may have to leave an archived list, and a row this
    // list held under its old id is asked for under the new one.
    const listed = held || s.items.some((i) => i.id === id) || s.pending.some((i) => i.id === id)
    // An announcement told in real time is the exception (`archivable`):
    // an edit may bring it back to someone who had archived it (Final
    // review B, m-12); `placeItem` decides where its copy belongs.
    if (!listed && s.filter === 'archived' && !opts.archivable) return
    const mine = v.seq
    const startEpoch = epoch
    const item = await fetchToPlace(id)
    if (!item || mine !== v.seq) {
      // The new row could not be fetched (no answer, a 5xx): nothing else
      // would bring it, so the view reloads once in the background. Not
      // when it is gone (404: its own message says why) or moved again.
      const failed = held && !item && !notFound.has(id) && !replaced.has(id)
      const reloading = failed && mine === v.seq && epoch === startEpoch && !destroyed
      // A held list keeps the old row where the reader sees it, superseded,
      // as when the fetch succeeds: the reload puts the new one behind the
      // pill, and `showPending()` swaps them.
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
    // `pause` and `resume` change the user, not items (their state is in
    // the counts, already taken); any other action the store does not
    // apply was already dropped by `isRealtimeMessage`.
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
    // The local guess of a completed or edited item misses its new
    // content (result, title...): ask the server for it.
    // An edit may also move an item into this view (a new category or
    // tab), so it is fetched even when this view does not list it. A
    // completion moves nothing in: only listed items are asked for (one
    // still on its way in has a fetch out, which asks again by itself).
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
   * Tells the arrival listeners about a new item (once per message), after
   * the views that are not loading a page show it.
   */
  async function announce(id: string) {
    if (arrivalListeners.size === 0 || !get().ready) return
    const token = { cancelled: false }
    let tokens = announcing.get(id)
    if (!tokens) announcing.set(id, (tokens = new Set()))
    tokens.add(token)
    const item = await fetchItem(id)
    tokens.delete(token)
    if (tokens.size === 0 && announcing.get(id) === tokens) announcing.delete(id)
    if (!item || token.cancelled || destroyed) return
    for (const fn of [...arrivalListeners]) callListener(fn, item)
  }

  // ---- announcements (Stage 7) -------------------------------------------
  // Adapted from inertiaui/notifications (js/realtime.ts: the announcement
  // spread; js/inbox.ts: `loadArrival` and `isExpired`), MIT, © Protone Media B.V.

  const random = options.random ?? Math.random
  const page: InboxPage | null =
    options.page !== undefined ? options.page : typeof document === 'undefined' ? null : document
  // Whether the current wait was drawn while the tab was hidden.
  let waitHidden = false

  // What the announcement messages of the current wait asked for, by id:
  // the latest action, a `published` kept over a later `updated` (it is
  // still an arrival). One wait for every message within it.
  const announcementQueue = new Map<string, AnnouncementMessage['action']>()
  let announcementTimer: unknown = null
  let announcementWait: { promise: Promise<void>; resolve: () => void } | null = null
  // The counts are to be read again at the end of the wait (a withdrawal,
  // an expiry), unless a fetch in it brought fresher ones.
  let announcementCounts = false
  // A counts read of the wait that failed (an end, a withdrawal): read
  // again after the wake's backoff, else the badge would keep counting what
  // left with nothing to try again (Final review B, m-4).
  let countsRetryTimer: unknown = null
  let countsRetryStreak = 0

  const isAnnouncement = (item: InboxItem) => item.announcement === true

  /**
   * Takes an announcement out of every list (withdrawn, gone for this
   * person, or ended), without a tombstone: an edit may bring it back to
   * this person, and its fetch must be able to place it. Whether any list
   * had it.
   */
  function dropAnnouncement(id: string): boolean {
    unannounce([id])
    notifyEnded({ ids: [id] })
    itemCache.delete(id)
    let had = false
    for (const v of views.values()) {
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
  }

  /** Starts the wait of the announcement messages, unless one runs. */
  function awaitAnnouncements(): Promise<void> {
    if (announcementWait !== null) return announcementWait.promise
    let resolve!: () => void
    const promise = new Promise<void>((r) => (resolve = r))
    announcementWait = { promise, resolve }
    const spread = get().announcementSpread
    waitHidden = page?.visibilityState === 'hidden'
    armAnnouncementTimer(drawWait(waitHidden ? Math.max(spread, HIDDEN_SPREAD_MS) : spread))
    return promise
  }

  /** A random wait in `[0, window)` ms. */
  function drawWait(window: number): number {
    const draw = random()
    return Math.floor((Number.isFinite(draw) ? Math.min(Math.max(draw, 0), 1) : 0) * window)
  }

  function armAnnouncementTimer(delay: number) {
    announcementTimer = clock.setTimer(() => {
      announcementTimer = null
      void flushAnnouncements()
    }, delay)
  }

  /**
   * A tab brought to the front during a wait drawn hidden: the rest of the
   * wait is drawn again over the visible spread (the tabs brought forward
   * together still spread).
   */
  const onPageShown = () => {
    if (page?.visibilityState === 'hidden' || !waitHidden || announcementTimer === null) return
    waitHidden = false
    clock.clearTimer(announcementTimer)
    armAnnouncementTimer(drawWait(get().announcementSpread))
  }
  page?.addEventListener('visibilitychange', onPageShown)

  /** Reads the counts of the wait again, after 5 s, then twice as long each time, up to 5 min. */
  function retryCounts() {
    if (countsRetryTimer !== null) return
    countsRetryStreak++
    const delay = Math.min(WAKE_RETRY_MS * 2 ** (countsRetryStreak - 1), WAKE_RETRY_MAX_MS)
    countsRetryTimer = clock.setTimer(() => {
      countsRetryTimer = null
      if (destroyed) return
      announcementCounts = true
      void awaitAnnouncements()
    }, delay)
  }

  /** Ends the wait without its requests (another inbox, destroy). */
  function cancelAnnouncements() {
    if (announcementTimer !== null) clock.clearTimer(announcementTimer)
    announcementTimer = null
    if (countsRetryTimer !== null) clock.clearTimer(countsRetryTimer)
    countsRetryTimer = null
    countsRetryStreak = 0
    announcementQueue.clear()
    announcementCounts = false
    const wait = announcementWait
    announcementWait = null
    wait?.resolve()
  }

  async function flushAnnouncements() {
    const wait = announcementWait
    announcementWait = null
    const asked = [...announcementQueue]
    announcementQueue.clear()
    let countsDue = announcementCounts
    announcementCounts = false
    const startEpoch = epoch
    try {
      // One after the other (Final review B, m-3): the spread keeps the
      // tabs apart, not the ids, and a burst of K would be K requests at
      // one instant, each running the audiences. The last answer's counts
      // are the ones that stay anyway.
      const fetched: Array<'placed' | 'gone' | 'failed'> = []
      for (const [id, action] of asked) {
        if (action === 'withdrawn') continue
        if (epoch !== startEpoch || destroyed) break
        fetched.push(await fetchAnnouncement(id, action))
      }
      if (fetched.includes('gone')) countsDue = true
      // A fetch that answered carries counts read after everything told
      // in this wait: no other read is needed.
      if (countsDue && !fetched.includes('placed') && epoch === startEpoch && !destroyed) {
        if (await refreshLists({ list: false }, false)) countsRetryStreak = 0
        else if (epoch === startEpoch && !destroyed) retryCounts()
      }
    } catch {
      // Nothing of a fetch is worth an unhandled rejection: the next read
      // catches up (Final review B, m-13).
    } finally {
      wait?.resolve()
    }
  }

  /**
   * Fetches an announcement told in real time and places it in every view
   * as an arrival places a notification (in place when listed, where it
   * sorts when it enters). `'gone'`: the server answered 404 (not for this
   * person, or no longer), and an `updated` one it may have counted leaves.
   * Nothing is remembered of a 404: a later edit may bring the person into
   * its audience. Any other failure is silent; the next read catches up.
   */
  async function fetchAnnouncement(
    id: string,
    action: 'published' | 'updated'
  ): Promise<'placed' | 'gone' | 'failed'> {
    const startEpoch = epoch
    // A fetch of it in flight is the older one, and asks again (this one).
    supersede([id])
    const response = http.item(id)
    // Shared with whatever asks for the item meanwhile (a placing fetch, an
    // arrival listener), like any item fetch.
    // A malformed answer (no `item`) reads as no copy, never a rejection
    // (Final review B, m-13).
    const fetched: Promise<InboxItem | null> = response.then(
      (res) =>
        epoch !== startEpoch || destroyed || !isItem(res?.item) ? null : normalizeItem(res.item),
      () => {
        if (itemCache.get(id) === fetched) itemCache.delete(id)
        return null
      }
    )
    fetchStarts.set(fetched, muteSeq)
    itemCache.set(id, fetched)
    if (itemCache.size > MAX_CACHED) itemCache.delete(itemCache.keys().next().value!)
    let res: ItemResponse
    try {
      res = await response
    } catch (error) {
      if (epoch !== startEpoch || destroyed) return 'failed'
      if (typeof error === 'object' && error !== null && isNotFound(error)) {
        // Not for me: nothing to undo for a new one; an edit took a listed
        // (or counted) one away from me.
        if (action === 'published') return dropAnnouncement(id) ? 'gone' : 'failed'
        dropAnnouncement(id)
        return 'gone'
      }
      return 'failed'
    }
    if (epoch !== startEpoch || destroyed) return 'failed'
    if (!isItem(res?.item)) {
      if (itemCache.get(id) === fetched) itemCache.delete(id)
      return 'failed'
    }
    // A 404 an earlier reader got (the generic fetch tombstones it) is
    // over: an edit brought the person back into its audience, and the
    // server says so now (Task 5 review m-8).
    if (notFound.has(id)) {
      notFound.delete(id)
      for (const v of views.values()) v.tombstones.delete(id)
    }
    // An answer without counts (a hand-written route) places the item only.
    const hasCounts = typeof res.counts === 'object' && res.counts !== null
    if (hasCounts) {
      noteServerTime(res.counts)
      setCounts(res.counts)
      rearmPause()
      lowerVisible(res.counts.visible)
    }
    const msg: RealtimeMessage = { event: 'arrived', id, counts: res.counts }
    const known = collectKnown()
    const work: Array<Promise<void>> = []
    for (const v of liveViews()) {
      if (v.buffered !== null) hold(v, { msg, known })
      else work.push(arrivedInView(v, id, undefined, { archivable: true }))
    }
    // Alerts, never a toast (`arrivalToast` gives none for an
    // announcement); not for an edit, nor while paused or outside the
    // person's hours.
    if (action === 'published' && res.quiet !== true) work.push(announce(id))
    await Promise.all(work)
    if (destroyed) return 'failed'
    armWake()
    return hasCounts ? 'placed' : 'failed'
  }

  // Whether the shared prop says announcements are on (its `announcements` key).
  let announcementsOn = false

  /**
   * Brings back the loaded announcements whose snooze ended (by the
   * server's clock): the same id, without the snooze, placed in every view where it
   * sorts (out of the snoozed list, into the inbox lists in its place).
   * How many came back.
   */
  function endAnnouncementSnoozes(): number {
    // The server's clock, as the end of an announcement (`expire`): by the
    // browser's, one an hour ahead would show it while the server still
    // holds it snoozed (Task 5 review m-5).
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

  // ---- the expiry timer (Stage 7) -----------------------------------------

  let expiryTimer: unknown = null
  let expiryFireAt: number | null = null
  // The server time up to which ended announcements were dealt with: counts
  // that still name an end at or before it (read before it) arm nothing.
  let expiredThrough = -Infinity

  /** When the next announcement ends: the counts' `nextExpiry` and the loaded ones' ends. */
  function expiryTarget(): number | null {
    if (!get().ready) return null
    let target = parseTime(get().counts.nextExpiry)
    if (target !== null && target <= expiredThrough) target = null
    for (const v of views.values()) {
      const s = vget(v)
      for (const item of [...s.items, ...s.pending]) {
        if (isAnnouncement(item)) target = earliest(target, parseTime(item.expiresAt))
      }
    }
    return target
  }

  /**
   * Arms the timer for the next end of an announcement, by the store's
   * estimate of the server's clock (the server hides it at that instant).
   * Every change of the counts and of the rows loaded calls it; it keeps a
   * timer armed for the same time. Past the longest timeout, it wakes up to
   * arm again, closer. Never armed while nothing ends (announcements off,
   * an older server).
   */
  function armExpiry() {
    if (destroyed || (options.clock === undefined && typeof window === 'undefined')) return
    const target = expiryTarget()
    if (target === null) return disarmExpiry()
    // A timer can sleep through its time (a laptop asleep): one whose time
    // is gone by is armed again (Final review B, I-3), as `armWake` does.
    if (expiryTimer !== null && expiryFireAt === target && target > serverNow()) return
    disarmExpiry()
    expiryFireAt = target
    const wait = Math.max(0, target - serverNow())
    const clamped = wait > MAX_TIMER_MS
    expiryTimer = clock.setTimer(
      () => {
        expiryTimer = null
        expiryFireAt = null
        if (clamped) armExpiry()
        else expire()
      },
      Math.min(wait, MAX_TIMER_MS)
    )
  }

  function disarmExpiry() {
    if (expiryTimer !== null) clock.clearTimer(expiryTimer)
    expiryTimer = null
    expiryFireAt = null
  }

  /**
   * Announcements ended: out of every list (the archive and the snoozed one
   * too) at once, and the counts read again after a random wait, as for a
   * withdrawal (every tab of everyone reaches the end at the same instant).
   * No list is read: what remains is right.
   */
  function expire() {
    if (destroyed) return
    const now = serverNow()
    const ended = (item: InboxItem) => {
      if (!isAnnouncement(item)) return false
      const end = parseTime(item.expiresAt)
      return end !== null && end <= now
    }
    let dropped = false
    for (const v of views.values()) {
      const s = vget(v)
      if (s.items.some(ended) || s.pending.some(ended)) {
        dropped = true
        for (const item of [...s.items, ...s.pending]) if (ended(item)) unannounce([item.id])
        vpatch(v, {
          items: s.items.filter((i) => !ended(i)),
          pending: s.pending.filter((i) => !ended(i)),
        })
      }
    }
    // Also those of no loaded list (an alert shown from a fetch): by their end.
    notifyEnded({ ids: [], through: now })
    const due = parseTime(get().counts.nextExpiry)
    if (due !== null && due <= now) expiredThrough = Math.max(expiredThrough, now)
    if (dropped || (due !== null && due <= now)) {
      announcementCounts = true
      void awaitAnnouncements()
    }
    armExpiry()
  }

  // ---- actions ----------------------------------------------------------

  function emit(msg: RealtimeMessage) {
    for (const fn of [...listeners]) callListener(fn, msg)
  }

  /**
   * Applies a change to every view, then asks the server. On success the
   * server counts win. On failure:
   * - when nothing else touched any list or the counts meanwhile, the exact
   *   previous lists and counts come back;
   * - otherwise (overlapping actions, realtime messages) only the items of
   *   this action are put back (and taken out of the lists they entered),
   *   and the counts are fetched again, since undoing a delta over someone
   *   else's change could drift;
   * - either way, an item that something else touched while the action
   *   was open (a copy fetched and placed with the action on top, another
   *   change of the same item) is fetched again: the row put back is the
   *   one from before all of it, and the server is the truth.
   * A timeout (the outcome is unknown) first reads the items again with the
   * optimistic state still on screen; a "not applied" answer is read once
   * more a few seconds later (the slow request may still commit), and only
   * then does the action settle as applied or roll back as above.
   *
   * `opts.ids` names the items when the caller knows them (one item, a
   * batch), so the action also reaches a copy of one that no list shows yet.
   */
  async function optimistic(
    action: Exclude<IdAction, 'retract' | 'update'>,
    match: (item: InboxItem) => boolean,
    call: () => Promise<ChangeResponse>,
    opts: { result?: InboxResult; until?: string; counts?: InboxCounts; ids?: string[] } = {}
  ): Promise<boolean> {
    // The items the caller named are in flight until it settles (see
    // `pendingChanges`); a seen report and a bulk change are not.
    const marked = destroyed || action === 'seen' || opts.ids === undefined ? [] : opts.ids
    beginChange(marked, action)
    try {
      return await applyOptimistic(action, match, call, opts)
    } finally {
      endChange(marked)
    }
  }

  // How many changes are in flight per item, behind `pendingChanges`.
  const inFlight = new Map<string, number>()

  function beginChange(ids: readonly string[], action: string) {
    if (ids.length === 0) return
    const next = { ...get().pendingChanges }
    for (const id of ids) {
      inFlight.set(id, (inFlight.get(id) ?? 0) + 1)
      next[id] = action
    }
    patch({ pendingChanges: next })
  }

  function endChange(ids: readonly string[]) {
    if (ids.length === 0) return
    const next = { ...get().pendingChanges }
    for (const id of ids) {
      const left = (inFlight.get(id) ?? 1) - 1
      if (left > 0) {
        inFlight.set(id, left)
        continue
      }
      inFlight.delete(id)
      delete next[id]
    }
    patch({ pendingChanges: next })
  }

  async function applyOptimistic(
    action: Exclude<IdAction, 'retract' | 'update'>,
    match: (item: InboxItem) => boolean,
    call: () => Promise<ChangeResponse>,
    opts: { result?: InboxResult; until?: string; counts?: InboxCounts; ids?: string[] } = {}
  ): Promise<boolean> {
    if (destroyed) return false
    // An item that moved to the top under a new id is gone under its old
    // one: an action a row or toast still holding that id asks for has
    // nothing to act on, and the server would only answer 404.
    if (opts.ids !== undefined && opts.ids.length > 0 && opts.ids.every((id) => replaced.has(id))) {
      return false
    }
    const startEpoch = epoch
    const all = liveViews()
    const before = new Map(all.map((v) => [v, vget(v)]))
    const startSeq = new Map(all.map((v) => [v, v.seq]))
    const beforeCounts = get().counts
    const known = collectKnown()
    const originals = [...known.values()].filter(match)
    const ids = new Set(originals.map((i) => i.id))
    const now = new Date().toISOString()
    const detail: ChangeDetail = { result: opts.result, until: opts.until }
    // Nobody asked for a "seen" report (the lists send it as rows come into
    // view, `markAllSeen()` alike): an automatic action. Its failure rolls
    // back without a word (no `actionError`, so no banner and no toast), and
    // it leaves the user's own last failure on screen; the next report
    // tries again.
    const silent = action === 'seen'
    if (action === 'delete') unannounce(ids)
    // Open until the answer: a copy fetched meanwhile takes these steps.
    const steps = logStep(
      opts.ids ?? ids,
      { action, now, result: opts.result, until: opts.until },
      true
    )
    const close = (failed: boolean) => {
      for (const [id, step] of steps) {
        step.open = false
        step.cancelled = failed
        prune(id)
      }
    }

    for (const v of all) changeView(v, action, ids, known, now, detail)
    patch({
      counts: opts.counts ?? adjustCounts(beforeCounts, originals, action, now, detail),
      actionError: silent ? get().actionError : null,
    })
    // Out of the inbox at once: its arrival toast goes too.
    if (action === 'snooze') notifySnoozed([...(opts.ids ?? ids)])
    armWake()
    const applied = new Map(all.map((v) => [v, vget(v)]))
    const appliedCounts = get().counts

    try {
      const res = await ownWrite(call)
      close(false)
      if (epoch !== startEpoch) return true
      if (action === 'delete') {
        for (const v of views.values()) {
          for (const id of ids) v.tombstones.add(id)
          for (const id of res.change.ids) v.tombstones.add(id)
        }
        unannounce(res.change.ids)
      }
      // The answer makes the cached copies stale.
      forget(res.change.ids)
      // The last change of these ids: an older message from elsewhere that
      // lands after it is not applied over it (see `changedAt`).
      freshChange({ event: 'changed', change: res.change, counts: res.counts })
      const msg: RealtimeMessage = { event: 'changed', change: res.change, counts: res.counts }
      // Last writer wins: with overlapping actions, each answer's counts
      // replace the previous ones, and the final answer is the freshest.
      takeAnswerCounts(res.counts)
      for (const v of liveViews()) {
        if (v.buffered !== null) {
          // A page is in flight and may have been read before this change:
          // replay it on top of the page, like a message from elsewhere.
          hold(v, { msg, known })
        } else if (v.seq !== startSeq.get(v)) {
          // A page landed since the optimistic step and may have been read
          // before the server applied the change: apply it again. A copy
          // the server already completed keeps its stored result.
          const s = vget(v)
          const done = new Set(
            action === 'complete'
              ? [...s.items, ...s.pending].filter((i) => i.result !== null).map((i) => i.id)
              : []
          )
          const again = new Set(res.change.ids.filter((id) => !done.has(id)))
          changeView(v, action, again, known, now, detail)
        }
      }
      emit(msg)
      return true
    } catch (error) {
      // No answer in time: the server may have applied it all the same, and
      // nothing else would say so (its late answer is dropped, and this
      // tab's own realtime echo is left out by its uid). The truth is read
      // again before anything is put back: the lists keep the optimistic
      // state, and the steps stay open (a page landing meanwhile still
      // takes them), so the row does not flicker back and forth.
      // Not for a report nobody asked for (`seen`): reading every item again
      // from a server that is already slow is not worth it, and the seen
      // tracker reports again what the server did not take.
      const unknown = error instanceof InboxTimeoutError && !silent
      let truth: Truth | null = null
      if (
        unknown &&
        steps.size > 0 &&
        steps.size <= REREAD_MAX &&
        ![...steps.keys()].every((id) => replaced.has(id))
      ) {
        const stepIds = [...steps.keys()]
        truth = await readTruth(stepIds, action, startEpoch)
        // The server answered "not applied": the slow request may still be
        // on its way to being committed. One more read, a little later.
        if (truth !== null && !truth.applied && !truth.failed) {
          await sleep(SECOND_REREAD_MS, startEpoch)
          truth = epoch === startEpoch ? await readTruth(stepIds, action, startEpoch) : null
        }
        if (epoch !== startEpoch || destroyed) {
          close(true)
          return false
        }
        if (truth?.applied) {
          close(false)
          await settleTruth(truth, startEpoch)
          return true
        }
      }
      // Every item of the action moved to the top under a new id meanwhile:
      // the old ids are gone (the lists dropped them, the counts came with
      // the arrival), and the failure says only that. It ends as a change
      // to an item that no longer exists, with nothing to put back.
      if (steps.size > 0 && [...steps.keys()].every((id) => replaced.has(id))) {
        close(true)
        if (epoch !== startEpoch) return false
        // No newer counts came since the guess: the server's word replaces it.
        if (get().counts === appliedCounts) {
          try {
            const fresh = await http.counts()
            if (epoch === startEpoch) takeAnswerCounts(fresh.counts)
          } catch {
            // Counts stay as they are until the next server answer.
          }
        }
        return false
      }
      // A 404 on announcements: the server may no longer show them to this
      // person (withdrawn, out of the audience, category off; decision 20),
      // which nothing told this tab. Each is read again: gone everywhere,
      // they leave the lists quietly and the counts are read, as for a
      // `withdrawn` message (a removal then did what was asked). One the
      // server still shows refused the action itself: the error stands.
      // Final review B, I-2.
      if (
        !unknown &&
        typeof error === 'object' &&
        error !== null &&
        isNotFound(error) &&
        steps.size > 0 &&
        [...steps.keys()].every((id) => originals.some((o) => o.id === id && isAnnouncement(o)))
      ) {
        const asked = [...steps.keys()]
        supersede(asked)
        const copies = await Promise.all(asked.map((id) => fetchItem(id)))
        if (
          epoch === startEpoch &&
          !destroyed &&
          asked.every((id, i) => copies[i] === null && notFound.has(id))
        ) {
          close(true)
          for (const id of asked) dropAnnouncement(id)
          try {
            const fresh = await http.counts()
            if (epoch === startEpoch) takeAnswerCounts(fresh.counts)
          } catch {
            // Counts stay as they are until the next server answer.
          }
          armWake()
          // Nothing is left to try again (the seen tracker, a batch).
          return true
        }
      }
      // No copy takes the failed steps from here on. The rows put back
      // below are the ones from before the action, which is not enough for
      // an item something else touched meanwhile: a copy fetched and placed
      // with the failed step on top, or a later change of the same item
      // (another action, a message), which the old row lacks.
      const crossed = [...steps]
        .filter(([id, step]) => {
          const log = tracked.get(id)?.steps
          return step.shown || log?.[log.length - 1] !== step
        })
        .map(([id]) => id)
      close(true)
      if (epoch !== startEpoch) return false
      supersede(crossed)
      const again = () =>
        Promise.all(
          liveViews()
            .filter((v) => vget(v).loaded)
            .map((v) => refetch(v, crossed))
        )
      // An item deleted elsewhere meanwhile is gone for good, even when
      // that left the lists and the counts looking untouched.
      const deleted = originals.some((o) => all.some((v) => v.tombstones.has(o.id)))
      const untouched =
        get().counts === appliedCounts &&
        all.every((v) => {
          const s = vget(v)
          const a = applied.get(v)!
          return s.items === a.items && s.pending === a.pending
        })
      const failure = toError(error)
      // Which items it was about, should they turn out to have moved (`retire`).
      failedIds.set(failure, [...steps.keys()])
      const reported = silent ? {} : { actionError: failure }
      // An unknown outcome the reads above found not applied: once rolled
      // back, the server's copies they brought are placed (see
      // `settleUnknown`); more items than a page: the lists reload.
      if (!deleted && untouched) {
        for (const v of all) {
          const b = before.get(v)!
          vpatch(v, { items: b.items, pending: b.pending })
        }
        patch({ counts: beforeCounts, ...reported })
        armWake()
        if (unknown) return settleUnknown(truth, again, startEpoch)
        await again()
        return false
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
      if (!silent) patch(reported)
      armWake()
      if (unknown) return settleUnknown(truth, again, startEpoch)
      const refetched = again()
      try {
        const fresh = await http.counts()
        if (epoch === startEpoch) takeAnswerCounts(fresh.counts)
      } catch {
        // Counts stay as they are until the next server answer.
      }
      await refetched
      return false
    }
  }

  /**
   * Reads the items of an action whose outcome is unknown again, straight
   * from the server (the shared item fetch, with no local step on top), and
   * tells whether they all show it applied. `failed`: some item could not
   * be read (no answer either), so nothing is known. `null` when the inbox
   * changed meanwhile.
   */
  async function readTruth(
    ids: string[],
    action: Exclude<IdAction, 'retract' | 'update'>,
    startEpoch: number
  ): Promise<Truth | null> {
    supersede(ids)
    const counts = http.counts().then(
      (res) => res.counts,
      () => null
    )
    const copies = new Map<string, InboxItem | null>()
    let failed = false
    let applied = ids.length > 0
    await Promise.all(
      ids.map(async (id) => {
        const item = await fetchItem(id)
        if (item) {
          copies.set(id, item)
          if (!appliedTo(item, action)) applied = false
        } else if (notFound.has(id)) {
          // Gone on the server (deleted there, by this very action or not).
          copies.set(id, null)
          if (action !== 'delete') applied = false
        } else {
          failed = true
          applied = false
        }
      })
    )
    if (destroyed || epoch !== startEpoch) return null
    return { copies, applied, failed, counts }
  }

  /** Waits `ms` on the store's clock; a reset or a destroy ends it early. */
  function sleep(ms: number, startEpoch: number): Promise<void> {
    return new Promise((resolve) => {
      if (destroyed || epoch !== startEpoch) return resolve()
      const done = () => {
        sleeps.delete(done)
        resolve()
      }
      const handle = clock.setTimer(done, ms)
      sleeps.set(done, handle)
    })
  }

  /**
   * Puts the server's copies a re-read brought into every list (through
   * the shared item fetch, which still holds them, so a step taken since
   * is replayed on top), takes out the items the server no longer has,
   * and takes the counts read with them: an answer that may show an
   * arrival (`takeAnswerCounts`).
   */
  async function settleTruth(truth: Truth, startEpoch: number) {
    const counting = truth.counts.then((counts) => {
      if (counts !== null && epoch === startEpoch) takeAnswerCounts(counts)
    })
    await Promise.all(
      [...truth.copies].map(async ([id, copy]) => {
        if (copy === null) {
          dropEverywhere(id)
          return
        }
        const item = await fetchToPlace(id)
        if (!item || destroyed || epoch !== startEpoch) return
        for (const v of liveViews()) placeItem(v, item)
      })
    )
    await counting
    armWake()
  }

  /**
   * After an action whose outcome is unknown was rolled back (the reads
   * found it not applied): the copies they brought are placed, so the rows
   * show the server's word, and the counts are read. More items than a
   * page (`truth` is null): the loaded lists reload in the background
   * instead, and the items a copy placed with the failed step on top (or a
   * later change) are fetched again (`again`), since a reload of the first
   * page does not reach a row below it. Without realtime that reload
   * marks the tail to verify, like any reload that may follow an arrival,
   * and the counts read beside it are an answer like any other: an
   * arrival between the two reads reloads once more when the pages land.
   * `actionError` stays.
   */
  async function settleUnknown(
    truth: Truth | null,
    again: () => Promise<unknown>,
    startEpoch: number
  ): Promise<boolean> {
    if (truth !== null) {
      await Promise.all([settleTruth(truth, startEpoch), again()])
      return false
    }
    const counting = http.counts().then(
      (res) => {
        if (epoch === startEpoch) takeAnswerCounts(res.counts)
      },
      () => {}
    )
    await Promise.all([counting, ...reloadLoaded(!realtimeLive)])
    // After the reloads: one landing would drop a copy placed before it.
    await again()
    armWake()
    return false
  }

  const byId = (id: string) => (item: InboxItem) => item.id === id

  /**
   * Mutes (or unmutes) the thread of an item: by group, not by id, in every
   * list at once and with no count moving; the server's answer settles it,
   * a failure puts the group back. The group's record (see `groupMutes`)
   * keeps a copy fetched around it from undoing it.
   */
  async function muteGroup(item: InboxItem, muted: boolean) {
    if (destroyed || item.group === null || replaced.has(item.id)) return
    // The copy a list shows may be newer than the caller's.
    const current = findListed(item.id) ?? item
    if (current.muted === muted) return
    beginChange([item.id], muted ? 'mute' : 'unmute')
    try {
      await setGroupMute(
        item.group,
        muted,
        () => http.act(item.id, muted ? 'mute' : 'unmute'),
        (startEpoch) => muteApplied(item.id, muted, startEpoch)
      )
    } finally {
      endChange([item.id])
    }
  }

  /**
   * Mutes or unmutes a group in every list at once, then asks the server
   * (`call`). A timeout asks `applied` whether the server took it all the
   * same; a failure otherwise puts the group back and sets `actionError`.
   */
  async function setGroupMute(
    group: string,
    muted: boolean,
    call: () => Promise<ChangeResponse>,
    applied: (startEpoch: number) => Promise<boolean>
  ) {
    const startEpoch = epoch
    const entry = recordMute(group, muted, true)
    // Copies read from now on are the server's word.
    const settle = () => {
      if (entry.open) {
        entry.open = false
        entry.closedAt = ++muteSeq
      }
    }
    for (const v of liveViews()) muteView(v, group, muted)
    patch({ actionError: null })
    try {
      const res = await ownWrite(call)
      if (epoch !== startEpoch) return
      settle()
      takeAnswerCounts(res.counts)
      emit({ event: 'changed', change: res.change, counts: res.counts })
    } catch (error) {
      if (epoch !== startEpoch) return
      // No answer in time: the server may have muted all the same, and this
      // tab gets no echo of its own change. It is read again, and the error
      // stays only if it was not applied.
      if (error instanceof InboxTimeoutError && (await applied(startEpoch))) {
        if (epoch !== startEpoch || destroyed) return
        settle()
        // Saved after all: the other tabs hear of it as they would have
        // from the answer, with the newest counts this tab holds (a mute
        // moves no count; `groupUnmuted` took the ones it read).
        const action = muted ? 'mute' : 'unmute'
        emit({ event: 'changed', change: { action, ids: [], group }, counts: get().counts })
        return
      }
      if (epoch !== startEpoch || destroyed) return
      // No copy takes it from here on. A later mute or unmute of the group
      // made since decides what the lists show; otherwise they go back.
      if (groupMutes.get(group) === entry) {
        groupMutes.delete(group)
        for (const v of liveViews()) muteView(v, group, !muted)
      }
      patch({ actionError: toError(error) })
    }
  }

  /**
   * Whether a timed-out `unmuteGroup` was applied: the group is off the
   * server's list. The counts read with it are an answer like any other.
   */
  async function groupUnmuted(group: string, startEpoch: number): Promise<boolean> {
    try {
      const res = await http.mutes()
      if (epoch !== startEpoch || destroyed) return false
      takeAnswerCounts(res.counts)
      return !res.mutes.some((m) => m.group === group)
    } catch {
      return false
    }
  }

  /**
   * The message with the ids whose last change received is newer left out
   * (see `changedAt`), and the stamp noted for the rest; `null` when none is
   * left. Only by-id changes with a stamp: an arrival, a group change and a
   * hand-written message without `at` pass as they are.
   */
  function freshChange(msg: RealtimeMessage): RealtimeMessage | null {
    if (msg.event !== 'changed' || msg.change.ids.length === 0) return msg
    const at = msg.counts.at
    if (typeof at !== 'number') return msg
    const ids = msg.change.ids.filter((id) => (changedAt.get(id) ?? -Infinity) <= at)
    for (const id of ids) {
      changedAt.delete(id)
      changedAt.set(id, at)
    }
    while (changedAt.size > MAX_REPLACED) changedAt.delete(changedAt.keys().next().value!)
    if (ids.length === msg.change.ids.length) return msg
    return ids.length === 0 ? null : { ...msg, change: { ...msg.change, ids } }
  }

  /**
   * Whether the server shows the thread of `id` in the state a timed-out
   * mute asked for: its copy read again (the shared item fetch, nothing
   * local on top), twice at most. `false` when it cannot be read.
   */
  async function muteApplied(id: string, muted: boolean, startEpoch: number): Promise<boolean> {
    for (let read = 0; read < 2; read++) {
      if (read > 0) await sleep(SECOND_REREAD_MS, startEpoch)
      if (destroyed || epoch !== startEpoch) return false
      supersede([id])
      const copy = await fetchItem(id)
      if (copy === null) return false
      if (copy.muted === muted) return true
    }
    return false
  }

  /** Forgets everything tied to the current inbox (logout or another one). */
  function reset() {
    epoch++
    pageSeq++
    heardLatest = undefined
    toldLatest = undefined
    heardVisible = undefined
    // The previous inbox's requests (or a destroyed store's) are not wanted:
    // aborted, so none runs on (or keeps its timer) for up to the timeout.
    // Their answers would be ignored anyway (`epoch`, each view's `seq`).
    http.abortAll()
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
    itemCache.clear()
    notFound.clear()
    for (const [done, handle] of [...sleeps]) {
      clock.clearTimer(handle)
      done()
    }
    for (const tokens of announcing.values()) for (const token of tokens) token.cancelled = true
    announcing.clear()
    tracked.clear()
    replaced.clear()
    changedAt.clear()
    groupMutes.clear()
    // Their answers are the previous inbox's (see `setPause`).
    pauseOps.length = 0
    serverAnchor = null
    resetWake()
    cancelAnnouncements()
    disarmExpiry()
    expiredThrough = -Infinity
    announcementsOn = false
    for (const fn of [...resetListeners]) callListener(fn, undefined)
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
    // The newest id the user could see bounds the bulk change, so whatever
    // arrived after that is left alone: the newest row of the acting view,
    // or of every list outside the archive, or the newest id of the shared
    // prop when none is loaded. An item any view holds behind its pill was
    // not seen there, so it never sets the bound, even if another list
    // shows it.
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
    // ids the bell counted (the reference bounds by "now" when no list
    // showed anything; the prop's newest id is the closer equivalent here).
    const own =
      acting?.loaded && acting.filter !== 'archived' && acting.filter !== 'snoozed'
        ? seen([acting])
        : undefined
    const before = own ?? seen(shown) ?? latestIds.find((id) => !held.has(id))
    // The list on screen: the acting view's tab, and its category unless
    // the call names one.
    const tab = acting?.tab ?? null
    // The bound covers every counted item (they all sort at or below the
    // newest one the user could see), including those on pages not loaded
    // yet: counting down only the loaded rows would leave the bell showing
    // the rest until the server answers. When only archived lists are
    // loaded, the bound is a guess and the counts wait for the server.
    const c = get().counts
    let counts: InboxCounts | undefined
    // From a tab, the counts the change touches are not known here (which
    // items of other tabs and categories it reaches is the server's to
    // say): only the rows it changes move them, and the answer settles it.
    // The same goes for the unseen of one category, which no count tells.
    // Archiving read items moves no count that the rows changed do not.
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
    return optimistic(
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
   * Whether a page event vouches for rows a page primed. Inertia fires it
   * after the new page rendered and mounted, never before, so it is asked
   * then. Only the server's page for this very visit does: its inbox prop
   * carries the revision the rows were read at. A page the browser or
   * Inertia kept (`history`, `cached`), a client-side visit and a server
   * page at another revision (some other page's event, or the inbox moved
   * between the two reads) say nothing for them.
   */
  const vouched = (rows: PrimedRows, source: PageSource, revision: string | null) =>
    source === 'server' && rows.revision !== undefined && rows.revision === revision

  /**
   * A page event for the inbox the store holds: primed rows are judged
   * (once: the mark goes either way) and reloaded in the background unless
   * the page vouches for them; with `stale` (a server page that moved the
   * revision), every other loaded list reloads too.
   *
   * Rows the app's hydration rendered came with the page load itself, like
   * the prop the store started from: they stay unless that page turns out
   * to be a restored one (a back/forward full load, which Inertia reports
   * as `history`) or the revision moved, since the store's or since the
   * rows' own read (`inbox.page()` reads them before the shared prop, so a
   * read or archive made elsewhere in between moves only the prop's). Rows
   * without a revision (made by hand) stay. Once judged they are the
   * view's own: they reload at most once for it.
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
      // A revision that moved with no realtime to say what changed: the
      // rows below the first page may have missed it too.
      if (!keep) void reloadInBackground(v, stale && !realtimeLive)
    }
  }

  const refresh = async (opts: { list?: boolean } = {}) => {
    await refreshLists(opts, false)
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
   * The mark list `v` was read with (see `heardLatest`): its own reads',
   * or for rows a page primed, the marks that page read before them
   * (`InboxViewInitial.latest`; `null`, behind any, when it carried none).
   * Never the shared prop's: it is read after the page's rows, so an
   * arrival between the two would be credited to rows that lack it.
   * `undefined`: not known.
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
   * Lowers what the lists were read with to a reading with fewer visible
   * rows (an own archive, a change elsewhere), and what the pages in flight
   * will be read with (`readsLow`): lowering can only make a later reload
   * more likely, never hide one. Also with realtime live, so that the
   * numbers stand right when the channel drops; only reloading waits for
   * realtime to be off.
   */
  function lowerVisible(visible: number | undefined) {
    if (typeof visible !== 'number') return
    for (const read of readsLow) read.low = Math.min(read.low, visible)
    for (const v of views.values()) {
      if (v.visible !== undefined && visible < v.visible) v.visible = visible
    }
  }

  /**
   * Lowers the lists to a count with fewer rows; puts aside a mark newer
   * than any heard so far, and a visible count above a list's (never with
   * realtime live).
   */
  function hear(counts: InboxCounts) {
    const visible = counts.visible
    lowerVisible(visible)
    if (realtimeLive) {
      // No message tells an announcement while its broadcast is off: a
      // newest entry nothing told is one, and the lists reload for it as
      // they would without realtime (decision 10; Final review B, I-1).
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
   * Whether `latest` mark `mark` names an entry nothing told this tab of,
   * while realtime is live, announcements are on and their broadcast is
   * off: newer than every arrival message, no list holds it nor anything
   * newer, and no fetch of it runs. Only an announcement gets there (a
   * notification comes with its message); a notification whose message is
   * still on its way costs one list read. Only the items `latest` ranges
   * over count as newer: an archived or snoozed one (the Archived or
   * Snoozed list) never names it (Final re-review m-6).
   */
  function untold(mark: string | null | undefined): mark is string {
    if (typeof mark !== 'string' || !announcementsOn) return false
    if (get().announcementChannels.length > 0) return false
    if (toldLatest !== undefined && mark <= toldLatest) return false
    if (itemCache.has(mark)) return false
    const now = serverNow()
    for (const [id, known] of collectKnown()) {
      if (id < mark || known.archivedAt !== null) continue
      const until = known.snoozedUntil === null ? null : parseTime(known.snoozedUntil)
      if (until === null || until <= now) return false
    }
    return true
  }

  /**
   * Reloads, once, the live loaded lists read with a mark older than the
   * one heard, or with fewer visible rows than heard: something arrived,
   * or came back under its old id, that they lack. Not while a page read
   * (whose counts may settle it) or, unless `overWrites`, an own write is
   * in flight; `force` (realtime about to go live, after which nothing
   * would) waits for neither. A reload raises its list only once its page
   * lands: one that fails leaves the list behind, and the next answer
   * tries again. Without realtime the rows below a merged first page may
   * have missed it too (a row of page 2 that moved to the top under a new
   * id would stay listed under its old one), so they are to verify.
   */
  function settleArrivals(opts: { overWrites?: boolean; force?: boolean } = {}): Promise<void>[] {
    if (heardLatest === undefined && heardVisible === undefined) return []
    if (!opts.force && (firstPagesInFlight > 0 || (writesInFlight > 0 && !opts.overWrites))) {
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

  /**
   * The counts of an answer that reloads no first page: a write, the muted
   * threads, a next page (`loadMore`), a tail check, a poll (`poll`).
   * Without realtime, a `latest` mark newer than a list's, or a `visible`
   * count above it, says something arrived that the list lacks (see
   * `heardLatest`); with realtime its own message does that. Returns the
   * reloads it started.
   */
  function takeAnswerCounts(next: InboxCounts, poll = false) {
    noteServerTime(next)
    setCounts(next)
    // Every counts answer works the pause out again with a fresh timer: a
    // timer that slept through part of the pause would fire late.
    rearmPause()
    const heardBefore = heardLatest !== undefined || heardVisible !== undefined
    hear(next)
    return settleArrivals({ overWrites: poll && heardBefore })
  }

  /**
   * Own writes waiting for their answer: a mark heard meanwhile waits for
   * them. Each answer settles it (`takeAnswerCounts`); a write that fails
   * reads the counts again or reloads the lists, and one that does neither
   * leaves it to the next answer or poll.
   */
  let writesInFlight = 0
  async function ownWrite<T>(call: () => Promise<T>): Promise<T> {
    writesInFlight++
    try {
      return await call()
    } finally {
      writesInFlight--
    }
  }

  /**
   * `refresh()`; `markTail` when realtime messages may have been lost (a
   * reconnect after a disconnect): the rows below a merged first page are
   * then to verify.
   */
  async function refreshLists(opts: { list?: boolean }, markTail: boolean): Promise<boolean> {
    if (destroyed || !get().ready) return false
    const loadedViews = () => [...views.values()].filter((v) => vget(v).loaded)
    const reloads =
      opts.list === false ? [] : loadedViews().map((v) => reloadInBackground(v, markTail))
    // Taken after the reloads start, so only a later load or a logout
    // makes this answer stale.
    const mine = pageSeq
    try {
      const res = await http.counts()
      // A logout or a newer load since then already decided the counts.
      // A newer mark than the lists' is an arrival no message announced
      // (no realtime), such as a snooze the read brought back; read beside
      // the reloads above, it waits for them to land.
      if (mine === pageSeq) reloads.push(...takeAnswerCounts(res.counts, true))
    } catch {
      // The next poll, reconnect or server answer tries again.
      await Promise.all(reloads)
      return false
    }
    await Promise.all(reloads)
    return true
  }

  // Whether the realtime channel is subscribed and connected (see
  // `setInboxRealtime`): then the server's messages keep the lists right.
  let realtimeLive = false

  // ---- the snooze wake timer ----------------------------------------------

  // The armed timer and the time it was armed for.
  let wakeTimer: unknown = null
  let wakeFireAt: number | null = null
  // A wake refresh in flight: the timer is armed again once it is over.
  let waking = false
  // How many wake refreshes in a row left a snooze due without bringing
  // anything back (whatever `wakeAt` said each time), and when the next one
  // may run. Back to 0 once nothing is due, or a wake brings a row back.
  let wakeStreak = 0
  let retryAt = 0
  // An arrival that moved a row to the top (`replaces`) came: a wake did
  // bring something back.
  let woke = false
  // Loaded rows still due after wake refreshes, by id, with the time they
  // were due by: after `STUCK_WAKES` of them the row no longer counts
  // toward the timer (the server cannot wake it), until its data changes.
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

  /**
   * When the next snooze ends: the earliest of `counts.wakeAt` (every
   * snooze the server holds, a due one included) and the `snoozedUntil` of
   * the items loaded (an own snooze the server has not counted yet, a row
   * the server listed with a time gone by), stuck rows aside. `null` when
   * none runs.
   */
  function wakeTarget(): number | null {
    if (!get().ready) return null
    let target = parseTime(get().counts.wakeAt)
    for (const item of snoozedRows()) {
      if (!stuckRow(item)) target = earliest(target, parseTime(item.snoozedUntil))
    }
    return target
  }

  /**
   * Arms the timer for the next snooze end, or for the wait a snooze still
   * due after a wake owes. Each change of the counts or of the rows loaded
   * calls it, and so does the page coming back to the front (a timer may
   * have slept through its time); it keeps a timer armed for the same time.
   */
  function armWake() {
    // The end of an announcement is watched on the same occasions.
    armExpiry()
    // A server render has no use for it, and a timer would hold its process.
    if (destroyed || waking || (options.clock === undefined && typeof window === 'undefined')) {
      return
    }
    const target = wakeTarget()
    const now = clock.now()
    // Nothing due any more: the next due snooze starts over.
    if (target === null || target > now) wakeStreak = 0
    if (target === null) return disarmWake()
    // Due already: at once (on the next tick), or after the wait it owes.
    const fireAt = target > now ? target : wakeStreak > 0 ? Math.max(now, retryAt) : now
    if (wakeTimer !== null && wakeFireAt === fireAt && fireAt > now) return
    disarmWake()
    wakeFireAt = fireAt
    // Past the longest timeout, it wakes up to arm again, closer.
    const delay = Math.min(Math.max(0, fireAt - now), MAX_TIMER_MS)
    const clamped = fireAt - now > MAX_TIMER_MS
    wakeTimer = clock.setTimer(() => {
      wakeTimer = null
      wakeFireAt = null
      if (clamped) armWake()
      else void wake()
    }, delay)
  }

  function disarmWake() {
    if (wakeTimer !== null) clock.clearTimer(wakeTimer)
    wakeTimer = null
    wakeFireAt = null
  }

  /** Forgets the timer and what the wakes so far learned (another inbox, destroy). */
  function resetWake() {
    disarmWake()
    wakeStreak = 0
    retryAt = 0
    woke = false
    stuck.clear()
  }

  /**
   * A snooze ended: the server's read brings it back on top as new (an
   * arrival that `replaces` it). With realtime connected the counts are
   * all it takes (that read wakes the rows, and the arrivals come as
   * messages); without, `refresh()` reloads the lists too, which is what
   * brings the row to an open one. An automatic action: a failure says
   * nothing (no `error`, no banner, no toast). A snooze still due after it
   * waits 5 s, then twice as long each wake that brings nothing back, up to
   * 5 minutes, whatever `wakeAt` says.
   */
  async function wake() {
    if (destroyed || waking) return
    waking = true
    woke = false
    const before = get().counts.unread
    // An announcement's snooze ends in place, under its id, and nothing
    // tells it (decision 8): the loaded rows come back here.
    const returned = endAnnouncementSnoozes()
    const visibleBefore = new Map(liveViews().map((v) => [v, v.visible]))
    try {
      // Without realtime the reload is what brings the row back, and the
      // rows below its first page are to verify: one there may be the old
      // id of the row that came back on top.
      await refreshLists({ list: !realtimeLive }, !realtimeLive)
    } finally {
      waking = false
    }
    if (destroyed) return
    // With realtime, a list that never held a returning announcement learns
    // of it only from the counts: more rows visible than it was read with,
    // beyond those brought back above. Only while announcements are on: a
    // notification comes back with a message.
    const visible = get().counts.visible
    if (realtimeLive && announcementsOn && typeof visible === 'number') {
      for (const [v, read] of visibleBefore) {
        if (vget(v).loaded && read !== undefined && visible > read + returned) {
          void reloadInBackground(v)
        }
      }
    }
    const now = clock.now()
    const target = wakeTarget()
    if (target !== null && target <= now) {
      if (woke || get().counts.unread > before) {
        wakeStreak = 0
      } else {
        wakeStreak++
        retryAt = now + Math.min(WAKE_RETRY_MS * 2 ** (wakeStreak - 1), WAKE_RETRY_MAX_MS)
      }
    }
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
    armWake()
  }

  // A timer can sleep through its time (a laptop asleep, a background tab):
  // the page coming back to the front arms it again.
  const onFront = () => {
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
      armWake()
      rearmPause()
    }
  }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onFront)
  if (typeof window !== 'undefined') {
    window.addEventListener('pageshow', onFront)
    window.addEventListener('focus', onFront)
  }
  const offFront = () => {
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onFront)
    if (typeof window !== 'undefined') {
      window.removeEventListener('pageshow', onFront)
      window.removeEventListener('focus', onFront)
    }
  }

  // ---- the pause --------------------------------------------------------
  // Adapted from inertiaui/notifications (js/inbox.ts: `pausedUntil`,
  // `watchPause`, `pause()` and `resume()`), MIT, © Protone Media B.V.

  // The timer that clears the pause at its end, and the end it waits for.
  let pauseTimer: unknown = null
  let pauseTimerFor: string | null = null

  /**
   * Arms the timer for the end of the pause shown (`pausedUntil`), or
   * disarms it when nothing is paused. Every write of the state calls it;
   * it keeps a timer armed for the same end. Past the longest timeout, it
   * wakes up to arm again, closer.
   */
  function armPause() {
    // A server render has no use for it, and a timer would hold its process.
    if (destroyed || (options.clock === undefined && typeof window === 'undefined')) return
    const until = get().pausedUntil
    if (until !== null && until === pauseTimerFor && pauseTimer !== null) return
    disarmPause()
    const end = parseTime(until)
    if (until === null || end === null) return
    pauseTimerFor = until
    pauseTimer = clock.setTimer(
      () => {
        pauseTimer = null
        pauseTimerFor = null
        refreshPause()
      },
      Math.min(Math.max(0, end - serverNow()), MAX_TIMER_MS)
    )
  }

  function disarmPause() {
    if (pauseTimer !== null) clock.clearTimer(pauseTimer)
    pauseTimer = null
    pauseTimerFor = null
  }

  /**
   * Works the pause out again (its end may have passed, an operation
   * settled): a new state only when what shows changes; the timer either way.
   */
  function refreshPause() {
    if (destroyed) return
    if (shownPause(get()) !== get().pausedUntil) patch({})
    else armPause()
  }

  /** `refreshPause` with a fresh timer (after a sleep, or a new reading of the clock). */
  function rearmPause() {
    if (destroyed) return
    disarmPause()
    refreshPause()
  }

  /**
   * Pauses until `until` (ISO), or resumes (`null`): shown at once, over
   * the server's value, until the answer. The answer's counts are taken
   * like any write's (`takeAnswerCounts`), and relayed to the other tabs.
   * A failure goes back to the server's value as last known (the newest
   * counts, nothing undone blindly) and sets `actionError`. A timeout reads
   * the counts again (twice, a few seconds apart, while the slow request
   * may still commit) before deciding: the pause stays on screen meanwhile.
   */
  async function setPause(until: string | null): Promise<void> {
    const startEpoch = epoch
    const op = { until }
    pauseOps.push(op)
    patch({ actionError: null })
    // An answer settles its operation and every one made before it: the
    // server read them first, or their own answers carry a newer `at`.
    const settle = (answered: boolean) => {
      const index = pauseOps.indexOf(op)
      if (index === -1) return
      pauseOps.splice(answered ? 0 : index, answered ? index + 1 : 1)
    }
    try {
      const res = await ownWrite(() => (until === null ? http.resume() : http.pause(until)))
      if (epoch !== startEpoch || destroyed) return
      settle(true)
      takeAnswerCounts(res.counts)
      refreshPause()
      emit({ event: 'changed', change: res.change, counts: res.counts })
    } catch (error) {
      // A newer operation answered meanwhile and settled this one: what
      // shows is that one's, and it reports for itself. Nothing to read
      // again, nothing to tell the user.
      const superseded = () => !pauseOps.includes(op)
      if (epoch !== startEpoch || destroyed || superseded()) return
      if (error instanceof InboxTimeoutError) {
        const counts = await pauseApplied(until, startEpoch)
        if (epoch !== startEpoch || destroyed || superseded()) return
        if (counts !== null) {
          settle(true)
          refreshPause()
          // Saved after all: the other tabs hear of it as they would have
          // from the answer.
          const action = until === null ? 'resume' : 'pause'
          emit({ event: 'changed', change: { action, ids: [] }, counts })
          return
        }
      }
      settle(false)
      patch({ actionError: toError(error) })
    }
  }

  /**
   * Whether a timed-out pause or resume was saved all the same: the
   * server's counts read again show its end (`null`: resumed), twice at
   * most. The counts read are an answer like any other. Resolves with the
   * counts that showed it, or `null` when none did, they cannot be read,
   * or the inbox changed meanwhile.
   */
  async function pauseApplied(
    until: string | null,
    startEpoch: number
  ): Promise<InboxCounts | null> {
    for (let read = 0; read < 2; read++) {
      if (read > 0) await sleep(SECOND_REREAD_MS, startEpoch)
      if (destroyed || epoch !== startEpoch) return null
      let counts: InboxCounts
      try {
        const res = await http.counts()
        counts = res.counts
      } catch {
        return null
      }
      if (destroyed || epoch !== startEpoch) return null
      takeAnswerCounts(counts)
      if (samePauseEnd(counts.pausedUntil ?? null, until)) return counts
    }
    return null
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
        // A component that kept the reference across a release (its name
        // is free again) brings the view back rather than watching a dead one.
        if (v.released && !views.has(name) && !destroyed) {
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
        if (destroyed || v.released || v.subscribers > 0 || v.waiting) return
        if (s.loaded || s.loading) return
        if (initial.filter !== undefined) v.requested = initial.filter
        vpatch(v, primed(initial))
        if (initial.items === undefined) return
        v.pages = 1
        // The rows' marks are the ones their page read before them; without
        // them (an older server) none: the first counts with a mark reload
        // the rows once, and their read brings marks of its own.
        v.latest = initial.latest === undefined ? null : initial.latest
        v.visible = typeof initial.visible === 'number' ? initial.visible : undefined
        // A hydration after the first page event is a mount like any other.
        const rows = { revision: initial.revision, hydrating: opts.hydrating === true && !pageSeen }
        v.primed = rows
        // The first page load's own event may be late (history encryption)
        // and its rows need none: no deadline.
        if (rows.hydrating) return
        // No page event may follow this render at all: a list mounted later
        // on its page (a drawer, a lazy panel), an app without Inertia's
        // router. Inertia fires a visit's event in the task that rendered
        // the page, so a macrotask later none is coming for these rows.
        // Before the store knows the inbox there is nothing to ask: the
        // prop's page event judges them then.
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

  const api: InboxApi = {
    store: shared.store,
    view,

    hydrate(prop, opts = {}) {
      if (destroyed) return
      if (!opts.rendered) pageSeen = true
      if (prop === undefined) {
        for (const v of views.values()) if (v.waiting) vpatch(v, { loading: false })
        if (!get().ready && !get().inboxAbsent) patch({ inboxAbsent: true })
        return releaseWaiting(false)
      }
      if (prop === null) {
        reset()
        latestIds = []
        // `pendingActions` is also the lock of the actions still running:
        // they release it themselves once they settle. Dropping it here
        // would let a second click run the same action again.
        setShared({
          ...initialShared(),
          pendingActions: get().pendingActions,
          pendingChanges: get().pendingChanges,
          inboxAbsent: true,
          signedOut: true,
        })
        // A list keeps what it shows (filter, tab...), not whose it was.
        for (const v of views.values()) {
          v.primed = null
          v.core.set({ ...initialView(), ...scopeOf(v), holding: vget(v).holding })
        }
        releaseWaiting(false)
        return
      }
      const s = get()
      const source = opts.source ?? 'server'
      const old = source === 'history' || source === 'cached'
      // Props that did not just come from the server (a client-side visit,
      // a history entry, a prefetched page) may predate a change this store
      // already confirmed: taking their counts would undo it on screen.
      // They still count when they are all there is (the first page) or
      // when they name another inbox.
      const same = s.ready && sameInbox(prop, s)
      if (source !== 'server' && same) {
        judge(source, prop.revision, false)
        releaseWaiting(true)
        if (old) void refresh({ list: false })
        return
      }
      latestIds = prop.latestIds
      // The identity key, the channel (it names the notifiable and the
      // tenant) and the url (the endpoint): when any changes, this is
      // someone else's inbox, even if both revisions happen to match (two
      // users without notifications both have none). Nothing of the
      // previous one may survive.
      const switched = s.ready && !same
      if (switched) reset()
      const stale = s.ready && !switched && prop.revision !== s.revision
      // The prop's marks never stand for rows a page primed (read before
      // this prop, they carry their own); a lower number still lowers, on
      // every server page (lowering never hides a reload): an archive made
      // elsewhere after the rows were read may leave the revision level.
      lowerVisible(prop.counts.visible)

      // The revision only says whether the lists are stale; the rest of the
      // prop is always the server's latest word. Equal values keep their
      // references, so a page visit that changes nothing re-renders nothing.
      // Fields a server from before categories and tabs leaves out default.
      const categories = prop.categories ?? []
      const tabs = prop.tabs ?? []
      const filterCategories = chipsOf(prop)
      const categoryFilter = filterCategories.length > 0
      const selectable = prop.selectable ?? true
      const identity = prop.identity ?? null
      const next: Partial<InboxSharedState> = {}
      if (!s.ready) next.ready = true
      if (s.inboxAbsent) next.inboxAbsent = false
      if (s.signedOut) next.signedOut = false
      // The server's page is the inbox as it is now: count from here.
      if (prop.url !== s.url) next.url = prop.url
      if (prop.channel !== s.channel) next.channel = prop.channel
      if (identity !== s.identity) next.identity = identity
      if (prop.revision !== s.revision) next.revision = prop.revision
      if (!sameList(prop.allowedActions, s.allowedActions)) {
        next.allowedActions = prop.allowedActions
      }
      if (!sameEntries(categories, s.categories)) next.categories = categories
      if (!sameEntries(tabs, s.tabs)) next.tabs = tabs
      if (categoryFilter !== s.categoryFilter) next.categoryFilter = categoryFilter
      if (!sameEntries(filterCategories, s.filterCategories)) {
        next.filterCategories = filterCategories
      }
      if (selectable !== s.selectable) next.selectable = selectable
      // Pausing and preferences turned on or off with the config: the
      // prop says so on every page (absent keys are off).
      const pauseOptions = pauseOf(prop)
      if (!samePause(pauseOptions, s.pauseOptions)) next.pauseOptions = pauseOptions
      const preferences = prop.preferences === true
      if (preferences !== s.preferences) next.preferences = preferences
      const announcements = announcementsOf(prop)
      announcementsOn = typeof prop.announcements === 'object' && prop.announcements !== null
      if (!sameList(announcements.channels, s.announcementChannels)) {
        next.announcementChannels = announcements.channels
      }
      if (announcements.spread !== s.announcementSpread) {
        next.announcementSpread = announcements.spread
      }
      // Another inbox starts from its own counts; the same one only moves
      // forward in time.
      const counts = switched || !s.ready ? prop.counts : latest(s.counts, prop.counts)
      if (!sameCounts(counts, s.counts)) next.counts = counts
      if (switched) next.actionError = null
      if (Object.keys(next).length > 0) patch(next)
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
          // The page that brought the new inbox rendered before this event:
          // rows it primed at this prop's revision are already the new
          // inbox's. Everything else was the previous one's.
          if (rows && vouched(rows, source, prop.revision)) continue
          const shown = vget(v)
          // A list on screen is not left empty: nothing else would load it
          // (its component saw neither the scope nor `ready` change).
          // One whose load failed counts: its error goes with the old inbox.
          const again = v.subscribers > 0 && (shown.loaded || shown.loading || shown.error !== null)
          vpatch(v, { ...wiped, loading: again })
          if (again) void fetchPage(v, scopeOf(v), false)
        }
      } else {
        // The lists are stale: refreshed without clearing what is on screen.
        judge(source, prop.revision, stale)
      }
      releaseWaiting(true)
      // Another inbox starts with no timer (`reset`): armed for its own
      // counts, even when they happen to equal the previous inbox's.
      if (switched) armWake()
      // Adopted for lack of anything better, but old: ask for the counts.
      if (old) void refresh({ list: false })
    },

    read: (id) => act(optimistic('read', byId(id), () => http.act(id, 'read'), { ids: [id] })),
    unread: (id) =>
      act(optimistic('unread', byId(id), () => http.act(id, 'unread'), { ids: [id] })),
    archive: (id) =>
      act(optimistic('archive', byId(id), () => http.act(id, 'archive'), { ids: [id] })),
    unarchive: (id) =>
      act(optimistic('unarchive', byId(id), () => http.act(id, 'unarchive'), { ids: [id] })),
    remove: (id) =>
      act(optimistic('delete', byId(id), () => http.act(id, 'delete'), { ids: [id] })),
    complete(id, action) {
      // The server reads the message from the action's `result`: the copy
      // a list shows has that text already, so the row shows it at once.
      const result: InboxResult = {
        action,
        message: findListed(id)?.actions[action]?.result ?? null,
        completedAt: new Date().toISOString(),
      }
      return act(
        optimistic('complete', byId(id), () => http.act(id, 'complete', { action }), {
          result,
          ids: [id],
        })
      )
    },
    async snooze(id, until) {
      const time = snoozeTime(until, clock.now())
      if (destroyed) return
      await optimistic('snooze', byId(id), () => http.act(id, 'snooze', { until: time }), {
        until: time,
        ids: [id],
      })
    },
    async unsnooze(id) {
      if (destroyed) return
      // A copy the lists show without a snooze is in the inbox already.
      const listed = findListed(id)
      if (listed !== undefined && listed.snoozedUntil === null) return
      await optimistic('unsnooze', byId(id), () => http.act(id, 'unsnooze'), { ids: [id] })
    },
    mute: (item) => muteGroup(item, true),
    unmute: (item) => muteGroup(item, false),
    async mutes() {
      // Abandoned (a destroyed store, another inbox meanwhile): rejected,
      // never `[]`, which a screen would show as "no muted threads", and
      // never the previous user's list.
      if (destroyed) throw new InboxAbortedError()
      const startEpoch = epoch
      const res = await http.mutes()
      if (epoch !== startEpoch || destroyed) throw new InboxAbortedError()
      takeAnswerCounts(res.counts)
      return res.mutes
    },
    async unmuteGroup(group) {
      if (destroyed || typeof group !== 'string' || group === '') return
      await setGroupMute(
        group,
        false,
        () => http.unmuteGroup(group),
        (startEpoch) => groupUnmuted(group, startEpoch)
      )
    },
    pause(until) {
      // A preset counts from the estimate of the server's clock, as the menu
      // that shows its end does (`pauseChoices` with `serverNow()`): minutes
      // from now, or 08:00 of the next day in the browser's time zone
      // (`'tomorrow'`), so a fast or slow browser clock never picks another
      // day than the one the menu showed. See `pauseEnd`.
      const time =
        until === 'tomorrow'
          ? pauseEnd('tomorrow', new Date(serverNow())).getTime()
          : typeof until === 'number'
            ? Number.isFinite(until) && until > 0
              ? pauseEnd(until, new Date(serverNow())).getTime()
              : Number.NaN
            : until instanceof Date
              ? until.getTime()
              : typeof until === 'string'
                ? Date.parse(until)
                : Number.NaN
      if (Number.isNaN(time)) {
        return Promise.reject(
          new TypeError('[adonis-inertia-notifications] pause needs a valid date for `until`')
        )
      }
      if (destroyed || !get().ready || get().pauseOptions === null) return Promise.resolve()
      return setPause(new Date(time).toISOString())
    },
    resume() {
      if (destroyed || get().pausedUntil === null) return Promise.resolve()
      return setPause(null)
    },
    markAllRead: (scope) => act(markAll('read', scope)),
    markAllSeen: (scope) => act(markAll('seen', { view: scope?.view })),
    archiveAll: (scope) => act(markAll('archive', scope)),

    async batch(action, ids, opts = {}) {
      const until = action === 'snooze' ? snoozeTime(opts.until, clock.now()) : undefined
      if (destroyed) return []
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
          return optimistic(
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
      // The ids of the requests the server took (a timed-out one whose
      // re-read shows it applied counts), for a caller that must know which
      // ones to try again: the seen tracker.
      return chunks.filter((_, i) => applied[i]).flat()
    },

    open(item, event) {
      if (destroyed || event?.defaultPrevented) return
      // The copy a list shows may be newer than the one the caller holds.
      const current = collectKnown().get(item.id) ?? item
      if (current.readAt === null) void api.read(item.id)
      // Only a url the rule accepts was rendered as a link and may be
      // visited; any other is no link at all (and not worth a warning).
      const href = itemHref(item)
      if (href === undefined) return
      // A modified click opens the row's link the browser's way (new tab...).
      if (event && isModifiedClick(event)) return
      event?.preventDefault()
      runAction(linkTo(href), options.bindings ?? null)
    },

    serverNow,

    onArrival(listener) {
      arrivalListeners.add(listener)
      return () => {
        arrivalListeners.delete(listener)
      }
    },

    clearError() {
      if (get().actionError !== null) patch({ actionError: null })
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

    destroy() {
      if (destroyed) return
      // Every view's seq moves, so whatever is in flight lands nowhere.
      reset()
      destroyed = true
      resetWake()
      disarmPause()
      offWake()
      offFront()
      page?.removeEventListener('visibilitychange', onPageShown)
      for (const v of views.values()) {
        const waiting = v.waiting
        v.waiting = null
        waiting?.done.forEach((resolve) => resolve())
      }
      listeners.clear()
      arrivalListeners.clear()
      receiveListeners.clear()
      resetListeners.clear()
      replaceListeners.clear()
      snoozeListeners.clear()
      endListeners.clear()
    },

    // Both origins are handled the same way; the parameter lets the
    // caller tell them apart without this store caring.
    async receive(received) {
      if (destroyed) return
      // The bell shows the new counts now; lists in flight wait for their page.
      noteServerTime(received.counts)
      setCounts(received.counts)
      rearmPause()
      // A relay from another tab or a realtime message: fewer visible rows
      // lower what the lists were read with (see `lowerVisible`).
      lowerVisible(received.counts.visible)
      const msg = freshChange(received)
      if (msg === null) return
      const known = collectKnown()
      if (msg.event === 'changed') {
        const { action } = msg.change
        if (action === 'delete' || action === 'retract') {
          forget(msg.change.ids)
          unannounce(msg.change.ids)
        } else if (action === 'update' || action === 'complete') supersede(msg.change.ids)
        else if (action === 'mute' || action === 'unmute') {
          // Already on the server: a copy read before it takes it, one read
          // after is left alone.
          if (msg.change.group) recordMute(msg.change.group, action === 'mute', false)
        } else if (isStateAction(action)) {
          const now = new Date().toISOString()
          logStep(msg.change.ids, { action, now, until: msg.change.until }, false)
          // Snoozed elsewhere: out of the inbox, its arrival toast too.
          if (action === 'snooze') notifySnoozed(msg.change.ids)
        }
      } else {
        // A row that moved to the top under a new id: the old id goes, the
        // new one arrives like any other.
        if (msg.replaces !== undefined) {
          // A row came back on top: if a snooze woke, the next wake need not wait.
          woke = true
          if (wakeStreak > 0) wakeStreak = 0
          retire(msg.replaces)
          const moved = { id: msg.id, replaces: msg.replaces }
          for (const fn of [...replaceListeners]) callListener(fn, moved)
        }
        if (toldLatest === undefined || msg.id > toldLatest) toldLatest = msg.id
        // Every arrival message is a new one: a `key()` re-send reuses the id
        // (with the same stamp, or none, when it comes fast) and its new
        // content must be fetched. The wire carries no message id, so a
        // duplicate delivery cannot be told from a re-send; Transmit
        // delivers each message once and other tabs never relay arrivals.
        supersede([msg.id])
      }
      const work: Array<Promise<void>> = []
      for (const v of liveViews()) {
        if (v.buffered !== null) hold(v, { msg, known })
        else work.push(applyToView(v, { msg, known }))
      }
      // Replays never come through here, so they are never announced. A
      // quiet arrival (throttled, or sent with `quiet()`) is counted and
      // listed, but nobody is told: no toast, no `onArrival`.
      if (msg.event === 'arrived' && msg.quiet !== true) work.push(announce(msg.id))
      // An unsnooze or an unarchive made outside this store names a row no
      // list here holds: nothing could put it back. The rise of `visible`
      // says it is back; the lists read with fewer rows reload, once, as
      // they do without realtime (`hear`).
      const visible = received.counts.visible
      if (
        realtimeLive &&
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
      if (realtimeLive && untold(received.counts.latest)) {
        if (newerMark(received.counts.latest, heardLatest ?? null)) {
          heardLatest = received.counts.latest
        }
        work.push(...settleArrivals())
      }
      armWake()
      await Promise.all(work)
      if (destroyed) return
      armWake()
      for (const fn of [...receiveListeners]) callListener(fn, msg)
    },

    refresh,

    receiveAnnouncement(msg) {
      if (destroyed || !get().ready) return Promise.resolve()
      const { id, action } = msg
      if (action === 'withdrawn') {
        dropAnnouncement(id)
        announcementQueue.set(id, action)
        announcementCounts = true
      } else if (announcementQueue.get(id) !== 'published') {
        announcementQueue.set(id, action)
      }
      return awaitAnnouncements()
    },

    onChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    onReceive(listener) {
      receiveListeners.add(listener)
      return () => {
        receiveListeners.delete(listener)
      }
    },
  }
  listed.set(api, findListed)
  internals.set(api, {
    fetchItem: (id) => (destroyed ? Promise.resolve(null) : fetchItem(id)),
    onReset(listener) {
      resetListeners.add(listener)
      return () => {
        resetListeners.delete(listener)
      }
    },
    onReplace(listener) {
      replaceListeners.add(listener)
      return () => {
        replaceListeners.delete(listener)
      }
    },
    onSnooze(listener) {
      snoozeListeners.add(listener)
      return () => {
        snoozeListeners.delete(listener)
      }
    },
    onAnnouncementEnd(listener) {
      endListeners.add(listener)
      return () => {
        endListeners.delete(listener)
      }
    },
    setRealtime(live) {
      realtimeLive = live
      // The messages say what arrives from now on (and the reconnect
      // reloads): what was heard before is caught up first
      // (`catchUpBeforeLive`).
      if (live) {
        heardLatest = undefined
        heardVisible = undefined
      }
    },
    catchUp: () => settleArrivals({ force: true }),
    refreshAfterLoss: async () => {
      await refreshLists({}, true)
    },
  })
  // Every new reading of the counts (a page, a message, an answer, a
  // refresh) arms the wake timer again for its `wakeAt`.
  let wokenFor = get().counts
  const offWake = shared.store.subscribe(() => {
    if (get().counts === wokenFor) return
    wokenFor = get().counts
    armWake()
  })
  pendingSetters.set(api, (id, index) => {
    if (destroyed) return
    const current = get().pendingActions
    if (index === null) {
      if (!(id in current)) return
      const rest = { ...current }
      delete rest[id]
      patch({ pendingActions: rest })
    } else if (current[id] !== index) {
      patch({ pendingActions: { ...current, [id]: index } })
    }
  })
  probes.set(api, () => ({
    tracked: tracked.size,
    cached: itemCache.size,
    steps: [...tracked.values()].reduce((n, entry) => n + entry.steps.length, 0),
    notFound: notFound.size,
  }))
  return api
}

interface InboxStats {
  /** Items with a record of fetches in flight or own actions awaiting their answer. */
  tracked: number
  /** Cached item fetches. */
  cached: number
  /** Steps kept across every tracked item. */
  steps: number
  /** Ids whose last fetch answered 404. */
  notFound: number
}

/** The items each failed action was about, by its `actionError`. */
const failedIds = new WeakMap<object, string[]>()

/** The `actionError`s cleared because every item they named moved to the top under a new id. */
const retiredFailures = new WeakSet<object>()

/** Whether an answer's `item` is an item at all (a hand-written route may send none). */
function isItem(value: unknown): value is InboxItem {
  return typeof value === 'object' && value !== null && typeof (value as InboxItem).id === 'string'
}

function isNotFound(error: object): boolean {
  return 'status' in error && (error as { status: unknown }).status === 404
}

/**
 * Whether an `actionError` was cleared because the items it was about had
 * moved to the top under new ids (its 404 came before the arrival saying
 * so): whatever told the user about it should take it back. Internal: not
 * exported from the entries.
 */
export function isRetiredFailure(error: unknown): boolean {
  return typeof error === 'object' && error !== null && retiredFailures.has(error)
}

/** Each store's setter of `pendingActions`, for `runItemAction` only. */
const pendingSetters = new WeakMap<InboxApi, (id: string, index: number | null) => void>()

/**
 * Marks an item's action as running (`index`) or done (`null`) in the
 * shared state. Internal: `runItemAction` owns it.
 */
export function setPendingAction(api: InboxApi, id: string, index: number | null): void {
  pendingSetters.get(api)?.(id, index)
}

/** Each store's lookup of a listed item, kept off `InboxApi` like `probes`. */
const listed = new WeakMap<InboxApi, (id: string) => InboxItem | undefined>()

interface Internals {
  fetchItem(id: string): Promise<InboxItem | null>
  onReset(listener: () => void): () => void
  onReplace(listener: (moved: { id: string; replaces: string }) => void): () => void
  onSnooze(listener: (ids: string[]) => void): () => void
  onAnnouncementEnd(listener: (ended: AnnouncementEnd) => void): () => void
  setRealtime(live: boolean): void
  catchUp(): Promise<void>[]
  refreshAfterLoss(): Promise<void>
}
const internals = new WeakMap<InboxApi, Internals>()

/**
 * The item, fetched through the store's shared cache (one request per id,
 * the same the views use). Internal: not exported from the entries.
 */
export function fetchInboxItem(api: InboxApi, id: string): Promise<InboxItem | null> {
  return internals.get(api)?.fetchItem(id) ?? Promise.resolve(null)
}

/**
 * Calls `listener` each time the store forgets whose inbox it held (logout,
 * another user or tenant). Internal: not exported from the entries.
 */
export function onInboxReset(api: InboxApi, listener: () => void): () => void {
  return internals.get(api)?.onReset(listener) ?? (() => {})
}

/**
 * Calls `listener` as soon as an arrival says a row moved to the top under
 * a new id (`replaces`), before the new item is fetched: the arrival
 * toasts close the old id's toast then. Internal: not exported from the
 * entries.
 */
export function onInboxReplace(
  api: InboxApi,
  listener: (moved: { id: string; replaces: string }) => void
): () => void {
  return internals.get(api)?.onReplace(listener) ?? (() => {})
}

/**
 * Tells the store whether its realtime channel is subscribed and connected
 * (`connectRealtime`): the wake then reads the counts only, and a moved
 * revision needs no tail check. Internal: not exported from the entries.
 */
export function setInboxRealtime(api: InboxApi, live: boolean): void {
  internals.get(api)?.setRealtime(live)
}

/**
 * Realtime is about to go live for the first time on this channel: an
 * arrival heard before (see `InboxCounts.latest`) is in no message to come,
 * so the lists behind it reload now. A reconnect needs none of this: it
 * reloads every list (`refreshAfterLoss`). Internal: not exported from the
 * entries.
 */
export function catchUpBeforeLive(api: InboxApi): void {
  internals.get(api)?.catchUp()
}

/**
 * `refresh()` after realtime messages may have been lost (a reconnect after
 * a disconnect): the rows below a merged first page are marked to verify.
 * Internal: not exported from the entries.
 */
export function refreshAfterLoss(api: InboxApi): Promise<void> {
  return internals.get(api)?.refreshAfterLoss() ?? Promise.resolve()
}

/**
 * Announcements gone from the person's center: `ids` (withdrawn, or out of
 * their audience after an edit), and with `through` (server time) every
 * one whose end is at or before it.
 */
export interface AnnouncementEnd {
  ids: string[]
  through?: number
}

/**
 * Calls `listener` when announcements leave the person's center (withdrawn,
 * out of their audience, ended): the browser alerts close theirs (Task 5
 * review m-6). Internal: not exported from the entries.
 */
export function onAnnouncementEnd(
  api: InboxApi,
  listener: (ended: AnnouncementEnd) => void
): () => void {
  return internals.get(api)?.onAnnouncementEnd(listener) ?? (() => {})
}

/**
 * Calls `listener` with the ids of items snoozed here (at once, before the
 * server answers) or elsewhere: the arrival toasts close theirs. Internal:
 * not exported from the entries.
 */
export function onInboxSnooze(api: InboxApi, listener: (ids: string[]) => void): () => void {
  return internals.get(api)?.onSnooze(listener) ?? (() => {})
}

/**
 * The copy of an item some view lists (or holds), as it shows now; for the
 * seen tracker, which is given ids. Internal: not exported from the entries.
 */
export function listedItem(api: InboxApi, id: string): InboxItem | undefined {
  return listed.get(api)?.(id)
}

/** Each store's bookkeeping sizes, kept off `InboxApi`: it is not app-facing. */
const probes = new WeakMap<InboxApi, () => InboxStats>()

/**
 * How much bookkeeping a store holds, so tests can check nothing outlives
 * its fetch or action. Internal: not exported from the package entries.
 */
export function inboxStats(api: InboxApi): InboxStats {
  return probes.get(api)?.() ?? { tracked: 0, cached: 0, steps: 0, notFound: 0 }
}

import type {
  InboxCategory,
  InboxCounts,
  InboxSharedProp,
  InboxTab,
  RealtimeMessage,
} from '../../wire.js'
import { InboxTimeoutError, type InboxHttp, type InboxHttpError } from './http.js'
import { pauseEnd } from './inbox_reducers.js'
import type { InertiaBindings, PageSource } from './inertia.js'
import { createStore, type ExternalStore } from './store.js'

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
   * The last action that failed, from any list; the next action or `clearError()`
   * clears it. Load failures stay in each view's `error`.
   */
  actionError: InboxHttpError | Error | null
  /**
   * The item actions running through `runItemAction`, by item id: the action's
   * index, until it and the save of its result settled.
   */
  pendingActions: Readonly<Record<string, number>>
  /**
   * The latest change asked for each item (read, archive, snooze...) that still
   * waits for the server's answer, by item id. `seen` reports and bulk "all" changes
   * are left out.
   */
  pendingChanges: Readonly<Record<string, string>>
  /**
   * No inbox prop was shared (a guest page, `shareInbox` not wired), or the user
   * logged out. A list then has nothing to wait for.
   */
  inboxAbsent: boolean
  /**
   * The inbox prop is `null`: nobody is signed in. Unlike `inboxAbsent` alone, where
   * the prop is missing.
   */
  signedOut: boolean
  /** The pause menu's presets, or `null` while the app does not offer pausing. */
  pauseOptions: InboxPauseOptions | null
  /**
   * When the user's pause ends (ISO), or `null` when not paused, pausing is off, or
   * the server does not say. A timer clears it at its end. Judged by `serverNow()`,
   * so a wrong browser clock does not show an ended pause.
   */
  pausedUntil: string | null
  /** Whether the app offers notification preferences (the shared prop's `preferences: true`). */
  preferences: boolean
  /** The realtime channels announcements are told on; `[]` when off. */
  announcementChannels: string[]
  /**
   * The most this tab waits (ms, at random) before fetching an announcement told in
   * real time; `0` without.
   */
  announcementSpread: number
  /** Whether the notification center's panel is open (`setPanelOpen`). Kept at logout. */
  panelOpen: boolean
}

/** The pause menu's presets: minutes, or `'tomorrow'` (see `pauseEnd`). */
export type InboxPauseOptions = NonNullable<InboxSharedProp['pause']>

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
   * Whether the tab is in front (`document` by default). A hidden tab draws that
   * wait over a wider window.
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
 * The least window a hidden tab draws its announcement wait over: Chrome aligns
 * hidden timers to one-second wake-ups, so a shorter draw would bunch the tabs.
 */
export const HIDDEN_SPREAD_MS = 5_000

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
export const MAX_TIMER_MS = 24 * 24 * 60 * 60 * 1000
/** Wakes that leave the same loaded row due before it stops counting toward the timer. */
export const STUCK_WAKES = 3
/** The first wait before another wake when a snooze is still due after one, doubled each time. */
export const WAKE_RETRY_MS = 5_000
/** The longest wait between wakes of a snooze that stays due. */
export const WAKE_RETRY_MAX_MS = 5 * 60_000

/**
 * How long a timed-out action whose re-read found it not applied waits
 * before reading once more: the slow request may still be committed.
 */
export const SECOND_REREAD_MS = 4_000

const NO_CHANNELS: string[] = []

/**
 * The prop's announcement channels and spread: none and `0` while the key
 * is absent (announcements off, an older server) or malformed.
 */
export function announcementsOf(prop: InboxSharedProp): { channels: string[]; spread: number } {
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

export function initialShared(): InboxSharedState {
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
    panelOpen: false,
  }
}

/** Stable references: `getServerSnapshot` must not return a new object each call. */
export const SERVER_SHARED: InboxSharedState = Object.freeze(initialShared())

const SERVER_ABSENT: InboxSharedState = Object.freeze({ ...initialShared(), inboxAbsent: true })
const SERVER_SIGNED_OUT: InboxSharedState = Object.freeze({ ...SERVER_ABSENT, signedOut: true })

/**
 * The shared state a store reaches when `hydrate()` takes this prop first: used for
 * the server render and the browser's hydration, so both show the same counts, tabs
 * and chips. A new object per call: memoize it on the prop. Without a prop, the
 * empty state with `inboxAbsent`.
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
    // By the server's clock, so the server render and hydration agree whatever the
    // browser's clock says.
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
export function pauseOf(prop: InboxSharedProp): InboxPauseOptions | null {
  const pause = prop.pause as unknown
  if (typeof pause !== 'object' || pause === null) return null
  const presets = (pause as { presets?: unknown }).presets
  return Array.isArray(presets) ? (pause as InboxPauseOptions) : { presets: [] }
}

export function samePause(a: InboxPauseOptions | null, b: InboxPauseOptions | null) {
  if (a === b) return true
  return a !== null && b !== null && sameEntries(a.presets, b.presets)
}

/**
 * The pause to show: `until` while pausing is offered and it is a time
 * after `now`; `null` otherwise (no pause, pausing off, counts that do
 * not say, a time gone by or not a time).
 */
export function pauseShown(
  pause: InboxPauseOptions | null,
  until: string | null | undefined,
  now: number
): string | null {
  if (pause === null || typeof until !== 'string') return null
  const end = parseTime(until)
  return end !== null && end > now ? until : null
}

/** Whether two pause ends are the same instant (`null`: not paused). */
export function samePauseEnd(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b
  const ta = parseTime(a)
  return ta !== null && ta === parseTime(b)
}

const NO_CHIPS: InboxCategory[] = []

/**
 * The category chips a prop asks for: its `filterCategories`, or, from a
 * server that predates the list, every category when `categoryFilter` is on.
 */
export function chipsOf(prop: InboxSharedProp): InboxCategory[] {
  if (Array.isArray(prop.filterCategories)) return prop.filterCategories
  return prop.categoryFilter ? (prop.categories ?? NO_CHIPS) : NO_CHIPS
}

/**
 * Whether a prop names the inbox the store holds. The identity key decides when both
 * sides have one: without realtime the channel is `null` and the url is the app's,
 * so an impersonation or tenant switch would otherwise look like the same inbox.
 * Channel and url still count, and are all there is without an identity.
 */
export function sameInbox(
  prop: Pick<InboxSharedProp, 'url' | 'channel' | 'identity'>,
  held: Pick<InboxSharedState, 'url' | 'channel' | 'identity'>
): boolean {
  const identity = prop.identity ?? null
  if (identity !== null && held.identity !== null && identity !== held.identity) return false
  return prop.channel === held.channel && prop.url === held.url
}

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

/** Two optional per-key count maps (`categories`, `tabs`) hold the same numbers. */
function sameMap(a?: Record<string, number>, b?: Record<string, number>) {
  if (a === b) return true
  if (!a || !b) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key])
}

export function sameCounts(a: InboxCounts, b: InboxCounts) {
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
 * The counts to keep when new ones arrive: the ones the server read last. Older
 * stamps (a page rendered earlier, a prefetch, a delayed message) lose; the same
 * stamp wins.
 */
export function latest(current: InboxCounts, next: InboxCounts): InboxCounts {
  // Counts without a stamp (a hand-written payload) are taken as they come.
  if (typeof next.at === 'number' && next.at < current.at) return current
  return sameCounts(current, next) ? current : next
}

/**
 * Whether `latest` mark `a` is newer than `b` (see `InboxCounts.latest`):
 * any id is newer than no item (`null`); nothing is newer than a mark
 * that is not known (`undefined`, a server from before it).
 */
export function newerMark(a: string | null | undefined, b: string | null | undefined): a is string {
  return typeof a === 'string' && (b === null || (typeof b === 'string' && a > b))
}

/** The newer of two marks; a known one over an unknown one. */
export function higherMark(a: string | null | undefined, b: string | null | undefined) {
  if (a === undefined) return b
  return newerMark(b, a) ? b : a
}

export function sameList(a: string[], b: string[]) {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

/** Small JSON-shaped prop entries (categories, tabs), compared by value. */
export function sameEntries(a: unknown[], b: unknown[]) {
  return a.length === b.length && JSON.stringify(a) === JSON.stringify(b)
}

export function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

/** An ISO time as ms, or `null` (none, or not a date). */
export function parseTime(value: string | null | undefined): number | null {
  if (typeof value !== 'string') return null
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : time
}

export const earliest = (a: number | null, b: number | null) =>
  a === null ? b : b === null ? a : Math.min(a, b)

/**
 * Calls an app's listener. Its error is the app's bug: it is rethrown on a microtask
 * so it cannot roll back an applied action, skip other listeners or reject
 * `receive()`.
 */
export function callListener<T>(fn: (value: T) => void, value: T) {
  try {
    fn(value)
  } catch (error) {
    queueMicrotask(() => {
      throw error
    })
  }
}

/**
 * When a reset runs a hook: the lists forget first, then the item records, then the
 * counts' own state, then the app's listeners (`onInboxReset`).
 */
export type ResetPhase = 'list' | 'items' | 'public'

/**
 * A part's share of `receive()`. Every stage's `filter` runs first (a `null` drops the
 * message), then every `prepare`, then every `apply`, then every `settle`, each in
 * stage order. What `prepare` returns comes back to that stage's `apply` and `settle`
 * for the same message only.
 */
export interface ReceiveStage<C = void> {
  filter?(msg: RealtimeMessage): RealtimeMessage | null
  prepare?(msg: RealtimeMessage): C
  apply?(msg: RealtimeMessage, received: RealtimeMessage, prepared: C): Array<Promise<void>>
  settle?(msg: RealtimeMessage, received: RealtimeMessage, prepared: C): Array<Promise<void>>
}

/** What `hydrate()` worked out, for the hooks of the other parts. */
export interface HydrateInfo {
  prop: InboxSharedProp | null | undefined
  source: PageSource
  same: boolean
  switched: boolean
  stale: boolean
  old: boolean
  next: Partial<InboxSharedState>
  rendered: boolean
}

/** `before` runs ahead of the shared state's write, `after` once it is written. */
export type HydratePhase = 'before' | 'after'

/** The `actionError`s cleared because every item they named moved to the top under a new id. */
export const retiredFailures = new WeakSet<object>()

/**
 * Whether an `actionError` was cleared because the items it was about moved to the
 * top under new ids (its 404 came before the arrival saying so): whatever told the
 * user about it should take it back. Internal.
 */
export function isRetiredFailure(error: unknown): boolean {
  return typeof error === 'object' && error !== null && retiredFailures.has(error)
}

/**
 * A part's share of the snooze wake. `target` adds its own due times to
 * `counts.wakeAt`. Around one wake: `before` runs ahead of the refresh, `after` once
 * it landed and before the streak is worked out, `settle` after it; what `before`
 * returns comes back to both. `reset` runs when the wake forgets what it learned.
 */
export interface WakeSource<C = unknown> {
  target(): number | null
  before?(): C
  after?(prepared: C): void
  settle?(prepared: C, now: number): void
  reset?(): void
}

/** What the item and the lists reach of the counts. */
export interface CountsInternal {
  get(): InboxSharedState
  /** Writes the shared state (the pause shown is worked out again). */
  patch(next: Partial<InboxSharedState>): void
  /** Takes counts when newer than the ones held. */
  setCounts(next: InboxCounts): void
  /** `setCounts` plus the server clock and the pause timer, as a message does. */
  takeCounts(next: InboxCounts): void
  /** The counts of an answer that reloads no first page; returns the reloads it started. */
  takeAnswerCounts(next: InboxCounts, poll?: boolean): Array<Promise<void>>
  /** Reads the counts and runs the refresh hooks; `false` when it could not. */
  refreshLists(opts: { list?: boolean }, markTail: boolean): Promise<boolean>
  epoch(): number
  destroyed(): boolean
  realtimeLive(): boolean
  /** Whether the shared prop says announcements are on (its `announcements` key). */
  announcementsOn(): boolean
  clock: InboxClock
  /** Waits `ms` on the store's clock; a reset or a destroy ends it early. */
  sleep(ms: number, startEpoch: number): Promise<void>
  /** Tells the `onChange` listeners (the cross-tab relay). */
  emit(msg: RealtimeMessage): void
  /** Runs an own write: a mark heard meanwhile waits for it. */
  ownWrite<T>(call: () => Promise<T>): Promise<T>
  writesInFlight(): number
  /** A page fetch started: counts read before it are not the latest word. */
  bumpPageSeq(): void
  /** Marks an `actionError` as taken back (see `isRetiredFailure`). */
  retireFailure(error: object): void
  /** Arms the wake timer and every timer armed with it. */
  rearm(): void
  onReset(fn: () => void, phase: ResetPhase): () => void
  onHydrate(fn: (info: HydrateInfo) => void, phase: HydratePhase): () => void
  onAnswer(fn: (counts: InboxCounts, opts: { poll: boolean }) => Array<Promise<void>>): () => void
  onRefresh(fn: (opts: { list?: boolean }, markTail: boolean) => Array<Promise<void>>): () => void
  addReceiveStage<C>(stage: ReceiveStage<C>, order: number): () => void
  addWakeSource<C>(source: WakeSource<C>): () => void
  /** Timers armed on the same occasions as the wake, ahead of it. */
  onRearm(fn: () => void): () => void
  /** Realtime went live or dropped (`setInboxRealtime`). */
  onRealtime(fn: (live: boolean) => void): () => void
  /** Realtime is about to go live for the first time (`catchUpBeforeLive`). */
  onCatchUp(fn: () => Array<Promise<void>>): () => void
  /** The store is being destroyed, after the counts stopped their timers. */
  onDestroy(fn: () => void): () => void
  /**
   * The last prop the store took as the server's word (`null`: signed out), for a
   * part that joins later. `undefined` before any.
   */
  lastProp(): InboxSharedProp | null | undefined
  /** Whether a page event reached `hydrate()`, not only the rendered page's prop. */
  pageSeen(): boolean
}

export interface InboxCountsApi {
  /** What every view shares; each view has its own store (`view(name).store`). */
  store: ExternalStore<InboxSharedState>
  /**
   * Feeds the store from the shared prop; `null` clears it (logout). Only a page
   * from the server (the default) carries fresh counts; from another source the prop
   * only counts for a first page or another inbox, and a `history` or `cached` page
   * asks the server for counts. `undefined` is a page without the key: the store is
   * left alone, but a `load()` waiting for the prop ends.
   *
   * `rendered` marks a prop from the page being rendered, not from a page event.
   */
  hydrate(
    prop: InboxSharedProp | null | undefined,
    opts?: { source?: PageSource; rendered?: boolean }
  ): void
  /** Applies a change that happened elsewhere (realtime channel or another tab). */
  receive(msg: RealtimeMessage, origin?: 'realtime' | 'tab'): Promise<void>
  /**
   * Catches up after missed messages (reconnect, polling): fetches the counts and,
   * unless `list` is false, reloads every loaded view in the background. Without
   * realtime, a newer `latest` mark reloads a view too. A failure is silent; the
   * next poll tries again.
   */
  refresh(opts?: { list?: boolean }): Promise<void>
  /**
   * Pauses notifications until `until`: a preset (minutes, or `'tomorrow'`: 08:00
   * next day, browser zone), a `Date` or an ISO string. `pausedUntil` shows it at
   * once. While paused, new notifications are stored and counted but arrive quietly;
   * locked and critical ones aside. Rejects with a `TypeError` for an invalid date
   * or preset; does nothing while `pauseOptions` is `null`.
   */
  pause(until: number | 'tomorrow' | Date | string): Promise<void>
  /** Ends the pause now, as `pause()` does; nothing is sent while not paused. */
  resume(): Promise<void>
  /**
   * The store's estimate of the server's clock (ms): the newest `counts.at` plus the
   * time since it came. Give it as `now` to `pauseChoices` and `pausedLine`.
   */
  serverNow(): number
  /** Clears `actionError`. */
  clearError(): void
  /** Local changes that succeeded, for the cross-tab relay. */
  onChange(listener: (msg: RealtimeMessage) => void): () => void
  /**
   * Every message `receive()` applied, once the views took it. Returns a function
   * that stops it.
   */
  onReceive(listener: (msg: RealtimeMessage) => void): () => void
  /** Whether the notification center's panel is open (`panelOpen`). */
  setPanelOpen(open: boolean): void
  /** Stops everything: answers in flight are ignored, later calls do nothing. */
  destroy(): void
}

export interface CountsHandle {
  api: InboxCountsApi
  internal: CountsInternal
}

interface Internals {
  onReset(listener: () => void): () => void
  setRealtime(live: boolean): void
  catchUp(): Promise<void>[]
  refreshAfterLoss(): Promise<void>
}
/**
 * Each store's counts hooks, by its api. A composed store registers its own api
 * too, with the same entry, so these functions take either.
 */
export const internals = new WeakMap<object, Internals>()

/** Lets `alias` (a store built on these counts) stand for them in the functions below. */
export function aliasCounts(alias: object, counts: CountsHandle) {
  const entry = internals.get(counts.api)
  if (entry) internals.set(alias, entry)
}

/**
 * Calls `listener` each time the store forgets whose inbox it held (logout, another
 * user or tenant). Internal.
 */
export function onInboxReset(api: InboxCountsApi, listener: () => void): () => void {
  return internals.get(api)?.onReset(listener) ?? (() => {})
}

/**
 * Tells the store whether its realtime channel is subscribed and connected: the wake
 * then reads only the counts, and a moved revision needs no tail check. Internal.
 */
export function setInboxRealtime(api: InboxCountsApi, live: boolean): void {
  internals.get(api)?.setRealtime(live)
}

/**
 * Realtime is about to go live for the first time: an arrival heard before (see
 * `InboxCounts.latest`) is in no message to come, so the lists behind it reload now.
 * A reconnect uses `refreshAfterLoss`. Internal.
 */
export function catchUpBeforeLive(api: InboxCountsApi): void {
  internals.get(api)?.catchUp()
}

/**
 * `refresh()` after realtime messages may have been lost (a reconnect): the rows
 * below a merged first page are marked to verify. Internal.
 */
export function refreshAfterLoss(api: InboxCountsApi): Promise<void> {
  return internals.get(api)?.refreshAfterLoss() ?? Promise.resolve()
}

/** A list of hooks; `add` returns the function that removes one. */
function hooks<F>() {
  const set = new Set<F>()
  return {
    set,
    add(fn: F): () => void {
      set.add(fn)
      return () => {
        set.delete(fn)
      }
    },
    list: () => [...set],
  }
}

/**
 * The counts of the inbox on their own: the shared state, the server clock, the
 * pause, the snooze wake, `refresh` and the entry of realtime messages. The item and
 * the lists hook into it (`internal`); without them it is a bell.
 */
export function createInboxCounts(http: InboxHttp, options: InboxApiOptions = {}): CountsHandle {
  const shared = createStore<InboxSharedState>(initialShared(), SERVER_SHARED)
  const get = shared.get
  const changeListeners = hooks<(msg: RealtimeMessage) => void>()
  const receiveListeners = hooks<(msg: RealtimeMessage) => void>()

  const resetHooks: Record<ResetPhase, ReturnType<typeof hooks<() => void>>> = {
    list: hooks(),
    items: hooks(),
    public: hooks(),
  }
  const answerHooks =
    hooks<(counts: InboxCounts, opts: { poll: boolean }) => Array<Promise<void>>>()
  const refreshHooks =
    hooks<(opts: { list?: boolean }, markTail: boolean) => Array<Promise<void>>>()
  const hydrateHooks: Record<
    HydratePhase,
    ReturnType<typeof hooks<(info: HydrateInfo) => void>>
  > = { before: hooks(), after: hooks() }
  const runHydrate = (phase: HydratePhase, info: HydrateInfo) => {
    for (const fn of hydrateHooks[phase].list()) fn(info)
  }
  const rearmHooks = hooks<() => void>()
  const realtimeHooks = hooks<(live: boolean) => void>()
  const catchUpHooks = hooks<() => Array<Promise<void>>>()
  const destroyHooks = hooks<() => void>()
  const wakeSources = hooks<WakeSource<unknown>>()

  // Kept sorted by `order`; equal orders run in the order they were added.
  const receiveStages: Array<{ stage: ReceiveStage<unknown>; order: number }> = []
  function addReceiveStage<C>(stage: ReceiveStage<C>, order: number): () => void {
    const entry = { stage: stage as ReceiveStage<unknown>, order }
    const at = receiveStages.findIndex((e) => e.order > order)
    receiveStages.splice(at === -1 ? receiveStages.length : at, 0, entry)
    return () => {
      const i = receiveStages.indexOf(entry)
      if (i !== -1) receiveStages.splice(i, 1)
    }
  }

  /** Arms the wake timer and every timer armed with it. */
  function rearm() {
    for (const fn of rearmHooks.list()) fn()
    armWake()
  }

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

  // The store's estimate of the server's clock: the newest `counts.at` plus the time
  // since it came, taking the larger of the monotonic and wall clocks (in some
  // browsers the monotonic one stops while a laptop sleeps). Each stamp is a lower
  // bound, so the largest is kept and an old page never pulls it back. `null` until
  // stamped counts come.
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
  // The pause the state shows, worked out on every write so it matches the counts
  // and operations. Uses `serverNow()`, so `clock` is declared above.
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
  const takeCounts = (next: InboxCounts) => {
    noteServerTime(next)
    setCounts(next)
    rearmPause()
  }

  // Bumped when the inbox starts belonging to someone else (logout, another
  // user or tenant, another endpoint). An answer from before that describes
  // the previous inbox and must not touch the new one.
  let epoch = 0

  // Bumped by every page fetch of any view and by a reset: counts read
  // before one of them are not the latest word.
  let pageSeq = 0

  let destroyed = false

  // The waits before a second re-read (see `optimistic`), each with its timer: a
  // reset ends them.
  const sleeps = new Map<() => void, unknown>()

  // Whether the shared prop says announcements are on (its `announcements` key).
  let announcementsOn = false

  // What a part added later starts from: the last prop taken (`null` after a
  // logout) and whether a page event came, not just a rendered prop.
  let lastProp: InboxSharedProp | null | undefined
  let pageSeen = false

  function emit(msg: RealtimeMessage) {
    for (const fn of changeListeners.list()) callListener(fn, msg)
  }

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

  /** Forgets everything tied to the current inbox (logout or another one). */
  function reset() {
    epoch++
    pageSeq++
    // The previous inbox's requests are aborted so none runs on, or keeps its timer,
    // up to the timeout. Their answers would be ignored anyway (`epoch`, `seq`).
    http.abortAll()
    // The lists first, then the item records, then the counts, then the app.
    for (const fn of resetHooks.list.list()) fn()
    for (const fn of resetHooks.items.list()) fn()
    for (const [done, handle] of [...sleeps]) {
      clock.clearTimer(handle)
      done()
    }
    // Their answers are the previous inbox's (see `setPause`).
    pauseOps.length = 0
    serverAnchor = null
    resetWake()
    announcementsOn = false
    for (const fn of resetHooks.public.list()) callListener(fn, undefined)
  }

  const refresh = async (opts: { list?: boolean } = {}) => {
    await refreshLists(opts, false)
  }

  /**
   * The counts of an answer that reloads no first page: a write, the muted threads,
   * `loadMore`, a tail check, a poll. Without realtime, a newer `latest` mark or a
   * higher `visible` count than a list's says something arrived that it lacks (see
   * `heardLatest`). Returns the reloads it started.
   */
  function takeAnswerCounts(next: InboxCounts, poll = false) {
    noteServerTime(next)
    setCounts(next)
    // Every counts answer works the pause out again with a fresh timer: one that
    // slept through part of the pause would fire late.
    rearmPause()
    return answerHooks.list().flatMap((fn) => fn(next, { poll }))
  }

  /**
   * Own writes waiting for their answer: a mark heard meanwhile waits for them. Each
   * answer settles it (`takeAnswerCounts`); a write that fails reads the counts
   * again or reloads the lists, or else leaves it to the next answer or poll.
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
   * `refresh()`; `markTail` when realtime messages may have been lost (a reconnect):
   * the rows below a merged first page are then to verify.
   */
  async function refreshLists(opts: { list?: boolean }, markTail: boolean): Promise<boolean> {
    if (destroyed || !get().ready) return false
    const reloads = refreshHooks.list().flatMap((fn) => fn(opts, markTail))
    // Taken after the reloads start, so only a later load or a logout
    // makes this answer stale.
    const mine = pageSeq
    try {
      const res = await http.counts()
      // A logout or a newer load since then already decided the counts. A newer mark
      // than the lists' is an arrival no message announced; it waits for the reloads
      // above to land.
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
  // How many wake refreshes in a row left a snooze due without bringing anything
  // back, and when the next may run. Back to 0 once nothing is due or a wake brings
  // a row back.
  let wakeStreak = 0
  let retryAt = 0
  // An arrival that moved a row to the top (`replaces`) came: a wake did
  // bring something back.
  let woke = false

  /**
   * When the next snooze ends: the earliest of `counts.wakeAt` and what the other
   * parts know (the loaded rows). `null` when none runs.
   */
  function wakeTarget(): number | null {
    if (!get().ready) return null
    let target = parseTime(get().counts.wakeAt)
    for (const source of wakeSources.list()) target = earliest(target, source.target())
    return target
  }

  /**
   * Arms the timer for the next snooze end, or for the wait a snooze still due after
   * a wake owes. The counts, the loaded rows and the page coming back to the front
   * call it.
   */
  function armWake() {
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
      if (clamped) rearm()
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
    for (const source of wakeSources.list()) source.reset?.()
  }

  /**
   * A snooze ended: the server's read brings it back on top as new. With realtime
   * the counts are all it takes; without, `refresh()` reloads the lists too. An
   * automatic action: a failure is silent. A snooze still due after it waits 5 s,
   * then twice as long each wake that brings nothing back, up to 5 minutes.
   */
  async function wake() {
    if (destroyed || waking) return
    waking = true
    woke = false
    const before = get().counts.unread
    const sources = wakeSources.list()
    const prepared = sources.map((source) => source.before?.())
    try {
      // Without realtime the reload brings the row back, and the rows below its
      // first page are to verify: one may be the old id of the row that came back on
      // top.
      await refreshLists({ list: !realtimeLive }, !realtimeLive)
    } finally {
      waking = false
    }
    if (destroyed) return
    sources.forEach((source, i) => source.after?.(prepared[i]))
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
    sources.forEach((source, i) => source.settle?.(prepared[i], now))
    rearm()
  }

  // A timer can sleep through its time (a laptop asleep, a background tab):
  // the page coming back to the front arms it again.
  const onFront = () => {
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
      rearm()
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
   * Arms the timer for the end of the pause shown (`pausedUntil`), or disarms it
   * when nothing is paused. Every write of the state calls it.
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
   * Works the pause out again (its end may have passed, an operation settled): a new
   * state only when what shows changes.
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
   * Pauses until `until` (ISO), or resumes (`null`): shown at once over the server's
   * value, until the answer. The answer's counts are taken like any write's and
   * relayed to the other tabs. A failure goes back to the last known server value
   * and sets `actionError`. A timeout reads the counts again (twice, a few seconds
   * apart) before deciding; the pause stays on screen meanwhile.
   */
  async function setPause(until: string | null): Promise<void> {
    const startEpoch = epoch
    const op = { until }
    pauseOps.push(op)
    patch({ actionError: null })
    // An answer settles its operation and every one made before it: the server read
    // them first.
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
      // A newer operation answered meanwhile and settled this one: it reports for
      // itself.
      const superseded = () => !pauseOps.includes(op)
      if (epoch !== startEpoch || destroyed || superseded()) return
      if (error instanceof InboxTimeoutError) {
        const counts = await pauseApplied(until, startEpoch)
        if (epoch !== startEpoch || destroyed || superseded()) return
        if (counts !== null) {
          settle(true)
          refreshPause()
          // Saved after all: the other tabs hear of it as they would from the
          // answer.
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
   * Whether a timed-out pause or resume was saved anyway: the server's counts read
   * again show its end (`null`: resumed), twice at most. Resolves with the counts
   * that showed it, or `null` when none did, they cannot be read, or the inbox
   * changed meanwhile.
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

  const api: InboxCountsApi = {
    store: shared.store,

    hydrate(prop, opts = {}) {
      if (destroyed) return
      const rendered = opts.rendered === true
      if (!rendered) pageSeen = true
      const s = get()
      const source = opts.source ?? 'server'
      const info: HydrateInfo = {
        prop,
        source,
        same: false,
        switched: false,
        stale: false,
        old: source === 'history' || source === 'cached',
        next: {},
        rendered,
      }
      if (prop === undefined) {
        runHydrate('before', info)
        if (!s.ready && !s.inboxAbsent) patch({ inboxAbsent: true })
        runHydrate('after', info)
        return
      }
      if (prop === null) {
        lastProp = null
        reset()
        runHydrate('before', info)
        // `pendingActions` also locks the actions still running; they release it
        // when they settle. Dropping it here would let a second click run the action
        // again. The panel is the page's, not the inbox's.
        setShared({
          ...initialShared(),
          pendingActions: get().pendingActions,
          pendingChanges: get().pendingChanges,
          panelOpen: get().panelOpen,
          inboxAbsent: true,
          signedOut: true,
        })
        runHydrate('after', info)
        return
      }
      // Props that did not just come from the server (client-side visit, history,
      // prefetch) may predate a change this store confirmed: taking their counts
      // would undo it. They still count as the first page or when they name another
      // inbox.
      info.same = s.ready && sameInbox(prop, s)
      if (source !== 'server' && info.same) {
        runHydrate('before', info)
        runHydrate('after', info)
        if (info.old) void refresh({ list: false })
        return
      }
      // The identity key, the channel and the url: when any changes this is someone
      // else's inbox, even if both revisions match (two users without notifications
      // both have none). Nothing of the previous one may survive.
      lastProp = prop
      const switched = s.ready && !info.same
      info.switched = switched
      if (switched) reset()
      info.stale = s.ready && !switched && prop.revision !== s.revision
      // The lists lower what they were read with before the write below: its
      // notification arms the wake, which reads them.
      runHydrate('before', info)

      // The revision only says whether the lists are stale; the rest of the prop is
      // always the server's latest word. Equal values keep their references, so an
      // unchanged visit re-renders nothing.
      const categories = prop.categories ?? []
      const tabs = prop.tabs ?? []
      const filterCategories = chipsOf(prop)
      const categoryFilter = filterCategories.length > 0
      const selectable = prop.selectable ?? true
      const identity = prop.identity ?? null
      const next = info.next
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
      runHydrate('after', info)
      // Another inbox starts with no timer (`reset`): armed for its own counts even
      // if they equal the previous inbox's.
      if (switched) rearm()
      // Adopted for lack of anything better, but old: ask for the counts.
      if (info.old) void refresh({ list: false })
    },

    // Both origins are handled the same way; the parameter lets the caller tell them
    // apart.
    async receive(received) {
      if (destroyed) return
      // The bell shows the new counts now; lists in flight wait for their page.
      takeCounts(received.counts)
      const stages = receiveStages.map((e) => e.stage)
      let msg: RealtimeMessage | null = received
      for (const stage of stages) {
        if (stage.filter) msg = stage.filter(msg)
        if (msg === null) return
      }
      if (msg.event === 'arrived' && msg.replaces !== undefined) {
        // A row came back on top: if a snooze woke, the next wake need not wait.
        woke = true
        if (wakeStreak > 0) wakeStreak = 0
      }
      // Per message: a listener a prepare calls may hand the store another one.
      const prepared = stages.map((stage) => stage.prepare?.(msg))
      const work: Array<Promise<void>> = []
      stages.forEach((stage, i) => {
        if (stage.apply) work.push(...stage.apply(msg, received, prepared[i]))
      })
      stages.forEach((stage, i) => {
        if (stage.settle) work.push(...stage.settle(msg, received, prepared[i]))
      })
      rearm()
      await Promise.all(work)
      if (destroyed) return
      rearm()
      for (const fn of receiveListeners.list()) callListener(fn, msg)
    },

    refresh,

    pause(until) {
      // A preset counts from the server clock estimate, as the menu showing its end
      // does (`pauseChoices` with `serverNow()`), so a wrong browser clock never
      // picks another day than the menu showed. See `pauseEnd`.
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

    serverNow,

    clearError() {
      if (get().actionError !== null) patch({ actionError: null })
    },

    onChange: changeListeners.add,

    onReceive: receiveListeners.add,

    setPanelOpen(open) {
      if (destroyed || get().panelOpen === open) return
      patch({ panelOpen: open })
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
      for (const fn of destroyHooks.list()) fn()
      changeListeners.set.clear()
      receiveListeners.set.clear()
      resetHooks.public.set.clear()
    },
  }

  internals.set(api, {
    onReset: (listener) => resetHooks.public.add(listener),
    setRealtime(live) {
      realtimeLive = live
      for (const fn of realtimeHooks.list()) fn(live)
    },
    catchUp: () => catchUpHooks.list().flatMap((fn) => fn()),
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
    rearm()
  })

  const internal: CountsInternal = {
    get,
    patch,
    setCounts,
    takeCounts,
    takeAnswerCounts,
    refreshLists,
    epoch: () => epoch,
    destroyed: () => destroyed,
    realtimeLive: () => realtimeLive,
    announcementsOn: () => announcementsOn,
    clock,
    sleep,
    emit,
    ownWrite,
    writesInFlight: () => writesInFlight,
    bumpPageSeq: () => {
      pageSeq++
    },
    retireFailure: (error) => {
      retiredFailures.add(error)
    },
    rearm,
    onReset: (fn, phase) => resetHooks[phase].add(fn),
    onHydrate: (fn, phase) => hydrateHooks[phase].add(fn),
    onAnswer: answerHooks.add,
    onRefresh: refreshHooks.add,
    addReceiveStage,
    addWakeSource: (source) => wakeSources.add(source as WakeSource<unknown>),
    onRearm: rearmHooks.add,
    onRealtime: realtimeHooks.add,
    onCatchUp: catchUpHooks.add,
    onDestroy: destroyHooks.add,
    lastProp: () => lastProp,
    pageSeen: () => pageSeen,
  }
  return { api, internal }
}

import type {
  InboxCategory,
  InboxCounts,
  InboxItem,
  InboxSharedProp,
  InboxTab,
  RealtimeMessage,
} from '../../wire.js'
import type { InboxHttpError } from './http.js'
import type { AnnouncementEnd } from './inbox_items.js'
import type { InboxApi } from './inbox_store.js'
import type { InertiaBindings, PageSource } from './inertia.js'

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
export const internals = new WeakMap<InboxApi, Internals>()

/**
 * Calls `listener` each time the store forgets whose inbox it held (logout, another
 * user or tenant). Internal.
 */
export function onInboxReset(api: InboxApi, listener: () => void): () => void {
  return internals.get(api)?.onReset(listener) ?? (() => {})
}

/**
 * Tells the store whether its realtime channel is subscribed and connected: the wake
 * then reads only the counts, and a moved revision needs no tail check. Internal.
 */
export function setInboxRealtime(api: InboxApi, live: boolean): void {
  internals.get(api)?.setRealtime(live)
}

/**
 * Realtime is about to go live for the first time: an arrival heard before (see
 * `InboxCounts.latest`) is in no message to come, so the lists behind it reload now.
 * A reconnect uses `refreshAfterLoss`. Internal.
 */
export function catchUpBeforeLive(api: InboxApi): void {
  internals.get(api)?.catchUp()
}

/**
 * `refresh()` after realtime messages may have been lost (a reconnect): the rows
 * below a merged first page are marked to verify. Internal.
 */
export function refreshAfterLoss(api: InboxApi): Promise<void> {
  return internals.get(api)?.refreshAfterLoss() ?? Promise.resolve()
}

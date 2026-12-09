import type { ActionData, InboxCounts, InboxItem, InboxResult } from '../../wire.js'
import { isSafeUrl } from '../../url_rule.js'
import type { InboxApi } from './inbox_store.js'
import type { ActionClick } from './toast_store.js'

/** A click as `open()` reads it: a DOM `MouseEvent` or React's fits. */
export type OpenClick = ActionClick & { defaultPrevented?: boolean }

/** Past this many items, a timed-out action's re-read reloads the lists instead. */
export const REREAD_MAX = 25

/** Groups whose mute the store remembers, for fetches read around it. */
export const MAX_MUTES = 500

/** Items fetched for arrivals and edits, kept so every view and listener shares one request. */
export const MAX_CACHED = 100
/** Old ids of rows that moved to the top under a new one (`arrived.replaces`), remembered. */
export const MAX_REPLACED = 500

/**
 * The url an item's row may render as a link (`<a href>`), or `undefined`
 * when it has none or the url rule refuses it. `open(item, event)` leaves
 * modified clicks to the browser, so only a safe url may reach an `href`.
 */
export function itemHref(item: Pick<InboxItem, 'url'>): string | undefined {
  return isSafeUrl(item.url) ? item.url : undefined
}

/**
 * A snooze's time as the server takes it: a `TypeError` for an invalid date, a
 * `RangeError` for a past one, both before anything changes.
 */
export function snoozeTime(until: unknown, now: number): string {
  if (!(until instanceof Date) || Number.isNaN(until.getTime())) {
    throw new TypeError('[adonis-inertia-notifications] snooze needs a valid Date for `until`')
  }
  if (until.getTime() <= now) {
    throw new RangeError('[adonis-inertia-notifications] snooze needs an `until` in the future')
  }
  return until.toISOString()
}

/** An action's promise for the API, which resolves with nothing. */
export const act = (running: Promise<boolean>): Promise<void> => running.then(() => undefined)

/** Whether a copy read from the server shows an action applied. */
export function appliedTo(item: InboxItem, action: string): boolean {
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

/** A plain link action, so `open()` follows the url rule and visit logic of every action. */
export function linkTo(url: string): ActionData {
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
export const isStateAction = (action: string): action is StateAction => STATE_ACTIONS.has(action)

/**
 * A local change of one item that the lists already show. A copy fetched around it
 * may predate the server storing it, so the step is applied again on top of that
 * copy.
 */
export interface Step {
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
export interface GroupMute {
  muted: boolean
  /** An own action still waiting for its answer. */
  open: boolean
  /** The `muteSeq` it closed at (answered, or received from elsewhere); `Infinity` while open. */
  closedAt: number
}

/** What re-reading the items of an action whose outcome is unknown found. */
export interface Truth {
  /** The server's copy of each item read, `null` for one it no longer has. */
  copies: Map<string, InboxItem | null>
  applied: boolean
  /** Some item could not be read: nothing is known about it. */
  failed: boolean
  /** The counts, read along with the items (`null` when that failed). */
  counts: Promise<InboxCounts | null>
}

/** What is going on with one item, kept only while something is: fetches that will place it, own actions waiting for their answer. */
export interface Pending {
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
export const failedIds = new WeakMap<object, string[]>()

/** Whether an answer's `item` is an item at all (a hand-written route may send none). */
export function isItem(value: unknown): value is InboxItem {
  return typeof value === 'object' && value !== null && typeof (value as InboxItem).id === 'string'
}

export function isNotFound(error: object): boolean {
  return 'status' in error && (error as { status: unknown }).status === 404
}

/** Each store's setter of `pendingActions`, for `runItemAction` only. */
export const pendingSetters = new WeakMap<InboxApi, (id: string, index: number | null) => void>()

/**
 * Marks an item's action as running (`index`) or done (`null`) in the shared state.
 * Internal: `runItemAction` owns it.
 */
export function setPendingAction(api: InboxApi, id: string, index: number | null): void {
  pendingSetters.get(api)?.(id, index)
}

/** Each store's lookup of a listed item, kept off `InboxApi` like `probes`. */
export const listed = new WeakMap<InboxApi, (id: string) => InboxItem | undefined>()

interface ItemInternals {
  fetchItem(id: string): Promise<InboxItem | null>
  onReplace(listener: (moved: { id: string; replaces: string }) => void): () => void
  onSnooze(listener: (ids: string[]) => void): () => void
  onAnnouncementEnd(listener: (ended: AnnouncementEnd) => void): () => void
}
/** Each store's item hooks, by its api. */
export const internals = new WeakMap<InboxApi, ItemInternals>()

/** The item, fetched through the store's shared cache (one request per id). Internal. */
export function fetchInboxItem(api: InboxApi, id: string): Promise<InboxItem | null> {
  return internals.get(api)?.fetchItem(id) ?? Promise.resolve(null)
}

/**
 * Calls `listener` as soon as an arrival says a row moved to the top under a new id
 * (`replaces`), before the new item is fetched: the arrival toasts close the old
 * id's toast. Internal.
 */
export function onInboxReplace(
  api: InboxApi,
  listener: (moved: { id: string; replaces: string }) => void
): () => void {
  return internals.get(api)?.onReplace(listener) ?? (() => {})
}

/**
 * Announcements gone from the person's center: `ids` (withdrawn, or out of their
 * audience after an edit), and with `through` (server time) every one whose end is
 * at or before it.
 */
export interface AnnouncementEnd {
  ids: string[]
  through?: number
}

/**
 * Calls `listener` when announcements leave the person's center (withdrawn, out of
 * their audience, ended): the browser alerts close theirs. Internal.
 */
export function onAnnouncementEnd(
  api: InboxApi,
  listener: (ended: AnnouncementEnd) => void
): () => void {
  return internals.get(api)?.onAnnouncementEnd(listener) ?? (() => {})
}

/**
 * Calls `listener` with the ids of items snoozed here or elsewhere: the arrival
 * toasts close theirs. Internal.
 */
export function onInboxSnooze(api: InboxApi, listener: (ids: string[]) => void): () => void {
  return internals.get(api)?.onSnooze(listener) ?? (() => {})
}

/**
 * The copy of an item some view lists (or holds), as it shows now; for the seen
 * tracker. Internal.
 */
export function listedItem(api: InboxApi, id: string): InboxItem | undefined {
  return listed.get(api)?.(id)
}

/** Each store's bookkeeping sizes, kept off `InboxApi`: it is not app-facing. */
export const probes = new WeakMap<InboxApi, () => InboxStats>()

/**
 * How much bookkeeping a store holds, so tests can check nothing outlives its fetch
 * or action. Internal.
 */
export function inboxStats(api: InboxApi): InboxStats {
  return probes.get(api)?.() ?? { tracked: 0, cached: 0, steps: 0, notFound: 0 }
}

import type {
  AnnouncementMessage,
  ChangeResponse,
  InboxCounts,
  InboxItem,
  InboxResult,
  ItemResponse,
  RealtimeMessage,
} from '../../wire.js'
import { isSafeUrl } from '../../url_rule.js'
import { linkTo, runAction } from './run_action.js'
import { InboxTimeoutError, type InboxHttp } from './http.js'
import {
  HIDDEN_SPREAD_MS,
  MAX_TIMER_MS,
  SECOND_REREAD_MS,
  WAKE_RETRY_MAX_MS,
  WAKE_RETRY_MS,
  aliasCounts,
  callListener,
  earliest,
  parseTime,
  toError,
  type CountsHandle,
  type InboxApiOptions,
  type InboxCountsApi,
  type InboxPage,
} from './inbox_counts.js'
import {
  adjustCounts,
  normalizeItem,
  staysAfter,
  transitionItem,
  type ChangeDetail,
  type IdAction,
  type InboxFilter,
} from './inbox_reducers.js'
import { isModifiedClick, type ActionClick } from './toast_store.js'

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

/** An own change of some items, as the lists take it before the server answers. */
export interface OptimisticChange {
  action: Exclude<IdAction, 'retract' | 'update'>
  ids: Set<string>
  /** Every listed item by id, as the lists showed it before the change. */
  known: Map<string, InboxItem>
  now: string
  detail: ChangeDetail
}

/** What the lists keep of one own change until its answer. */
export interface ListChangeHandle {
  /** What the lists show now is the change applied (`untouched` compares with it). */
  mark(): void
  /** Whether nothing else changed the lists since `mark`. */
  untouched(): boolean
  /** Whether one of these items was deleted from a list meanwhile. */
  deletedMeanwhile(originals: InboxItem[]): boolean
  /** The server took it: a list read meanwhile takes it again. */
  confirm(res: ChangeResponse, msg: RealtimeMessage, known: Map<string, InboxItem>): void
  /** The server refused it: the whole lists come back, or (`whole: false`) only these items. */
  rollback(originals: InboxItem[], whole: boolean): void
}

/**
 * The lists, as the item reaches them. Without one attached nothing is listed: an
 * action still goes to the server, but no count moves before its answer.
 */
export interface ListParticipant {
  /** Every listed item (held ones too), by id, as the lists show it now. */
  known(): Map<string, InboxItem>
  /** The first copy of an item a list shows or holds. */
  find(id: string): InboxItem | undefined
  apply(change: OptimisticChange): ListChangeHandle
  /** Puts the server's copy where it belongs in every list; `drop` leaves with it. */
  place(item: InboxItem, drop?: string): void
  /** Takes an item out of every list; `tombstone` keeps it out. Whether any had it. */
  drop(id: string, opts: { tombstone: boolean }): boolean
  mute(group: string, muted: boolean): void
  /**
   * An arrival told outside a message (an announcement): the lists place it.
   * `counts` came with it (fewer visible rows lower what the lists were read with);
   * `refound`: its 404 is over, so a list that kept it out takes it again.
   */
  arrived(
    id: string,
    opts: { archivable?: boolean; counts?: InboxCounts; refound?: boolean }
  ): Promise<void>
  /** Fetches these items again in every loaded list. */
  refetchLoaded(ids: string[]): Promise<void>
  reloadLoaded(markTail: boolean): Array<Promise<void>>
  /** When the next listed announcement ends (server time), `null` for none. */
  announcementEnds(): number | null
  /** Takes the listed announcements ended by `now` out; returns their ids. */
  dropEnded(now: number): string[]
}

/** The lists of a store with none: nothing listed, nothing to change. */
export const noList: ListParticipant = {
  known: () => new Map(),
  find: () => undefined,
  apply: () => ({
    mark() {},
    untouched: () => true,
    deletedMeanwhile: () => false,
    confirm() {},
    rollback() {},
  }),
  place() {},
  drop: () => false,
  mute() {},
  arrived: () => Promise.resolve(),
  refetchLoaded: () => Promise.resolve(),
  reloadLoaded: () => [],
  announcementEnds: () => null,
  dropEnded: () => [],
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

export const isAnnouncement = (item: InboxItem) => item.announcement === true

/** Whether an answer's `item` is an item at all (a hand-written route may send none). */
export function isItem(value: unknown): value is InboxItem {
  return typeof value === 'object' && value !== null && typeof (value as InboxItem).id === 'string'
}

export function isNotFound(error: object): boolean {
  return 'status' in error && (error as { status: unknown }).status === 404
}

/** Each store's setter of `pendingActions`, for `runItemAction` only. */
export const pendingSetters = new WeakMap<object, (id: string, index: number | null) => void>()

/**
 * Marks an item's action as running (`index`) or done (`null`) in the shared state.
 * Internal: `runItemAction` owns it.
 */
export function setPendingAction(api: InboxItemsApi, id: string, index: number | null): void {
  pendingSetters.get(api)?.(id, index)
}

/** Each store's lookup of a listed item, kept off its api like `probes`. */
export const listed = new WeakMap<object, (id: string) => InboxItem | undefined>()

interface ItemInternals {
  fetchItem(id: string): Promise<InboxItem | null>
  onReplace(listener: (moved: { id: string; replaces: string }) => void): () => void
  onSnooze(listener: (ids: string[]) => void): () => void
  onAnnouncementEnd(listener: (ended: AnnouncementEnd) => void): () => void
}
/** Each store's item hooks, by its api. */
export const internals = new WeakMap<object, ItemInternals>()

/** The item, fetched through the store's shared cache (one request per id). Internal. */
export function fetchInboxItem(api: InboxItemsApi, id: string): Promise<InboxItem | null> {
  return internals.get(api)?.fetchItem(id) ?? Promise.resolve(null)
}

/**
 * Calls `listener` as soon as an arrival says a row moved to the top under a new id
 * (`replaces`), before the new item is fetched: the arrival toasts close the old
 * id's toast. Internal.
 */
export function onInboxReplace(
  api: InboxItemsApi,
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
  api: InboxItemsApi,
  listener: (ended: AnnouncementEnd) => void
): () => void {
  return internals.get(api)?.onAnnouncementEnd(listener) ?? (() => {})
}

/**
 * Calls `listener` with the ids of items snoozed here or elsewhere: the arrival
 * toasts close theirs. Internal.
 */
export function onInboxSnooze(api: InboxItemsApi, listener: (ids: string[]) => void): () => void {
  return internals.get(api)?.onSnooze(listener) ?? (() => {})
}

/**
 * The copy of an item some view lists (or holds), as it shows now; for the seen
 * tracker. Internal.
 */
export function listedItem(api: InboxItemsApi, id: string): InboxItem | undefined {
  return listed.get(api)?.(id)
}

/** Each store's bookkeeping sizes, kept off its api: they are not app-facing. */
export const probes = new WeakMap<object, () => InboxStats>()

/**
 * How much bookkeeping a store holds, so tests can check nothing outlives its fetch
 * or action. Internal.
 */
export function inboxStats(api: InboxItemsApi): InboxStats {
  return probes.get(api)?.() ?? { tracked: 0, cached: 0, steps: 0, notFound: 0 }
}

/** The single-item actions: they change one item, wherever the lists show it. */
export interface InboxItemsApi {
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
   * Snoozes an item until `until`: it leaves the lists and counts at once and comes
   * back on top as new at that time. A failure rolls back. Rejects without a request
   * with a `TypeError` for an invalid date and a `RangeError` for a past one. An
   * archived item is left alone.
   */
  snooze(id: string, until: Date): Promise<void>
  /** Ends an item's snooze now: it goes back to the inbox lists and counts. */
  unsnooze(id: string): Promise<void>
  /**
   * Mutes the item's thread (`item.group`): every loaded item of the group shows
   * `muted` at once; no count moves. Does nothing for an item without a group, or
   * already in that state.
   */
  mute(item: InboxItem): Promise<void>
  /** Unmutes the thread of the item, as `mute` does. */
  unmute(item: InboxItem): Promise<void>
  /**
   * Marks the item read and visits its url like an action (`runAction`). A click
   * with a modifier key is left to the browser; a prevented one does nothing.
   */
  open(item: InboxItem, event?: OpenClick): void
  /**
   * Called once per arrival received in real time, with the item (fetched once,
   * shared by every view). Not for edits, quiet arrivals, items a page or `loadMore`
   * brings, or replays. Returns a function that stops it.
   */
  onArrival(listener: (item: InboxItem) => void): () => void
  /**
   * Takes a message of an announcement channel (an id and what happened, no counts).
   * `published` and `updated` wait a random time up to `announcementSpread`, then
   * fetch the item: a 404 means it is not for this person; a 200 puts it in the
   * lists like an arrival. `withdrawn` removes it at once, and the counts are read
   * after the same wait. Messages within one wait share one fetch per id. Resolves
   * when its requests are over.
   */
  receiveAnnouncement(msg: AnnouncementMessage): Promise<void>
}

type OwnAction = Exclude<IdAction, 'retract' | 'update'>

/** What the lists reach of the item. */
export interface ItemsInternal {
  /** Lets the lists take the item's changes; returns the function that lets go. */
  attach(participant: ListParticipant): () => void
  /**
   * Applies a change to the lists (through the participant) and the counts at once,
   * then asks the server (`call`); see `optimistic`. Resolves with whether it took it.
   */
  runOptimistic(
    action: OwnAction,
    match: (item: InboxItem) => boolean,
    call: () => Promise<ChangeResponse>,
    opts?: { result?: InboxResult; until?: string; counts?: InboxCounts; ids?: string[] }
  ): Promise<boolean>
  /** Mutes or unmutes a group in every list at once, then asks the server. */
  setGroupMute(
    group: string,
    muted: boolean,
    call: () => Promise<ChangeResponse>,
    applied: (startEpoch: number) => Promise<boolean>
  ): Promise<void>
  /** Whether a timed-out unmute of a group was applied. */
  groupUnmuted(group: string, startEpoch: number): Promise<boolean>
  startPageRead(): Map<string, number>
  endPageRead(
    read: Map<string, number>,
    items: InboxItem[] | null,
    filter: InboxFilter
  ): InboxItem[]
  isCached(id: string): boolean
  fetchItem(id: string): Promise<InboxItem | null>
  /** The server's latest copy with the local steps it may lack; `null` when it failed. */
  fetchToPlace(id: string): Promise<InboxItem | null>
  /** Where the mutes stand now: a fetch notes it when it starts. */
  muteSeq(): number
  /** Copies fetched from `start` on, with the mutes recorded around their read. */
  withMutes(items: InboxItem[], start: number): InboxItem[]
  /** Whether an own delete of the item waits for its answer. */
  deleting(id: string): boolean
  /** Whether the last fetch of the item answered 404. */
  wasNotFound(id: string): boolean
  /** Whether the id moved to the top under a new one. */
  isReplaced(id: string): boolean
}

export interface ItemsHandle {
  api: InboxItemsApi
  internal: ItemsInternal
}

/** Lets `alias` (a store built on this item) stand for it in the functions above. */
export function aliasItems(alias: object, items: ItemsHandle) {
  const entry = internals.get(items.api)
  if (entry) internals.set(alias, entry)
  const lookup = listed.get(items.api)
  if (lookup) listed.set(alias, lookup)
  const probe = probes.get(items.api)
  if (probe) probes.set(alias, probe)
  const setter = pendingSetters.get(items.api)
  if (setter) pendingSetters.set(alias, setter)
}

const joined = new WeakMap<ItemsHandle, InboxCountsApi & InboxItemsApi>()

/**
 * The counts and the item as one object, which every function above and those of
 * the counts take. One per item store, so what is keyed by it stays the same.
 */
export function countsWithItem(
  counts: CountsHandle,
  items: ItemsHandle
): InboxCountsApi & InboxItemsApi {
  let both = joined.get(items)
  if (!both) {
    both = { ...counts.api, ...items.api }
    aliasCounts(both, counts)
    aliasItems(both, items)
    joined.set(items, both)
  }
  return both
}

/**
 * The single item: fetching it, the record of what happens to it locally, and the
 * changes it takes. The lists attach to it (`internal.attach`); without them an
 * action still reaches the server.
 */
export function createInboxItems(
  countsPart: CountsHandle,
  http: InboxHttp,
  options: InboxApiOptions = {}
): ItemsHandle {
  const {
    get,
    patch,
    epoch,
    destroyed,
    realtimeLive,
    retireFailure,
    takeAnswerCounts,
    ownWrite,
    emit,
    sleep,
    rearm,
    clock,
    takeCounts,
    refreshLists,
    onReset,
    addReceiveStage,
    onRearm,
    onDestroy,
  } = countsPart.internal
  const { serverNow } = countsPart.api
  let lists: ListParticipant = noList

  const replaceListeners = new Set<(moved: { id: string; replaces: string }) => void>()
  const snoozeListeners = new Set<(ids: string[]) => void>()
  // Announcements gone from this person's center (withdrawn, out of their
  // audience, ended): the browser alerts close theirs.
  const endListeners = new Set<(ended: AnnouncementEnd) => void>()
  const arrivalListeners = new Set<(item: InboxItem) => void>()
  function notifyEnded(ended: AnnouncementEnd) {
    for (const fn of [...endListeners]) callListener(fn, ended)
  }
  const notifySnoozed = (ids: string[]) => {
    for (const fn of [...snoozeListeners]) callListener(fn, ids)
  }

  // One fetch per item, shared by every view and arrival listener. A change to the
  // item drops its entry.
  const itemCache = new Map<string, Promise<InboxItem | null>>()
  // Ids whose last fetch answered 404: the server no longer has them.
  // Bounded like the cache, and cleared with the inbox.
  const notFound = new Set<string>()

  // Announcements whose item is still being fetched, by id: a delete or retract
  // meanwhile cancels them.
  const announcing = new Map<string, Set<{ cancelled: boolean }>>()

  // Old ids of rows that moved to the top under a new id (an arrival with
  // `replaces`), oldest first. Such an id is gone for good, but nothing failed: an
  // action on it ends quietly (see `optimistic`). Bounded, and cleared with the
  // inbox.
  const replaced = new Set<string>()

  // The counts stamp (`counts.at`) of the last change received for each id. A
  // realtime message and its cross-tab copy may land out of order, so a change older
  // than the last one applied to an id is skipped. Bounded, and cleared with the
  // inbox.
  const changedAt = new Map<string, number>()

  // The items something is going on with, by id (see `Pending`): the one place that
  // reconciles a fetched copy with what happened locally. A placing fetch asks again
  // when a newer event made it the older one; the copy it places gets every step
  // since the first own action still unanswered when it started; a failed action
  // whose step a placed copy took is fetched again. An entry lasts only while a
  // fetch is in flight or an own action waits.
  const tracked = new Map<string, Pending>()

  // Muting changes a group, not ids, so the record by id cannot hold it: each mute
  // the lists took, own or from elsewhere, is recorded by group until it can no
  // longer matter. A fetch notes `muteSeq` when it starts. A copy it brings of an
  // item of a recorded group takes the recorded state if the mute was still open, or
  // closed after the fetch started (the server may have read the item before it). A
  // copy read after that is the server's word.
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

  function fetchItem(id: string): Promise<InboxItem | null> {
    let entry = itemCache.get(id)
    if (!entry) {
      const startEpoch = epoch()
      const fetched: Promise<InboxItem | null> = http.item(id).then(
        (res) => {
          notFound.delete(id)
          if (epoch() !== startEpoch || destroyed()) return null
          const copy = normalizeItem(res.item)
          // The server follows an old id to the row's new one (`GET /:id`): the row
          // moved to the top and its arrival was missed or is on its way.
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
            // A plain item GET (never an action, whose 404 may only mean the action
            // is off): the item is gone.
            if (epoch() === startEpoch && !destroyed()) dropEverywhere(id)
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
   * A fetch by `old` brought the row under a new id: `old` is retired, and the copy
   * takes its place in every view in one change.
   */
  function movedTo(old: string, copy: InboxItem, start: number) {
    retire(old)
    for (const fn of [...replaceListeners]) callListener(fn, { id: copy.id, replaces: old })
    lists.place(withMute(copy, start), old)
  }

  /** An item the server no longer has: out of every view, and kept out. */
  function dropEverywhere(id: string) {
    unannounce([id])
    lists.drop(id, { tombstone: true })
  }

  /**
   * Drops an item's entry once nothing is going on with it, or else the steps
   * nothing can replay anymore.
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
   * List pages in flight, each with the first step it replays for every item
   * something is going on with. The server may read a page before it stores an own
   * action sent meanwhile, so the page's copies take those steps again.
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
   * The page's items with the steps they may lack. A copy that a step takes out of
   * the list (archived by an own action the server had not stored yet) is left out;
   * if the action fails, the item is fetched again.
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
      // A copy the server already completed carries the stored result: the local
      // guess must not replace it.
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
   * These items must be fetched again (an arrival, an edit, a failed action): a
   * fetch in flight is the older one and asks again when it lands.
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
   * A row moved to the top under a new id (`arrived.replaces`): its old id is gone,
   * as a retracted item's is. Its cached copy, announcement, record of steps and
   * item-action lock end; the new id is fetched fresh. The views drop the row in
   * `arrivedInView`.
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
    // A 404 that reached this tab before the arrival saying why: the action asked
    // for a row that had already moved to the top. Only a 404 whose items are all
    // replaced is that (a disabled action answers 404 too, and stays an error). The
    // user's intent is not applied to the new id; the item visibly comes back on top
    // as new.
    const failed = get().actionError
    if (failed !== null && isNotFound(failed)) {
      const of = failedIds.get(failed)
      if (of !== undefined && of.length > 0 && of.every((i) => replaced.has(i))) {
        retireFailure(failed)
        patch({ actionError: null })
      }
    }
  }

  /**
   * Notes a change the lists just took, for the copies fetched around it. An own
   * action (`open`) is kept until its answer; a change from elsewhere only matters
   * to items something is going on with.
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

  /** Whether an own delete of the item waits for its answer (noted on it, see `gone`). */
  function deleting(id: string) {
    const leaving = tracked.get(id)?.steps.find((s) => s.open && s.action === 'delete')
    if (leaving) leaving.shown = true
    return leaving !== undefined
  }

  /**
   * Fetches an item to place it: the server's latest copy (a newer event during the
   * fetch makes it ask again) with the local steps the server may have missed
   * applied on top. `null` when the fetch failed.
   */
  async function fetchToPlace(id: string): Promise<InboxItem | null> {
    let entry = tracked.get(id)
    if (!entry) tracked.set(id, (entry = newPending()))
    // Steps are absolute and idempotent: everything from the first unanswered own
    // action on is replayed, and whatever comes while the fetch is out.
    const firstOpen = entry.steps.findIndex((s) => s.open)
    const from = entry.dropped + (firstOpen === -1 ? entry.steps.length : firstOpen)
    entry.froms.push(from)
    const startEpoch = epoch()
    let item: InboxItem | null
    let replay: Step[]
    let start = muteSeq
    try {
      for (;;) {
        const gen = entry.gen
        const fetching = fetchItem(id)
        start = fetchStarts.get(fetching) ?? start
        item = await fetching
        if (entry.gen === gen || epoch() !== startEpoch) break
      }
    } finally {
      // Taken before this fetch lets go of its steps, which may drop them.
      replay = entry.steps.slice(from - entry.dropped)
      entry.froms.splice(entry.froms.indexOf(from), 1)
      if (tracked.get(id) === entry) prune(id)
    }
    // A copy under another id (the row moved) was placed by `movedTo`.
    if (!item || destroyed() || item.id !== id) return null
    return replaySteps(withMute(item, start), replay)
  }

  /**
   * Takes an announcement out of every list (withdrawn, gone for this person, or
   * ended), without a tombstone: an edit may bring it back and its fetch must be
   * able to place it. Returns whether any list had it.
   */
  function dropAnnouncement(id: string): boolean {
    unannounce([id])
    notifyEnded({ ids: [id] })
    itemCache.delete(id)
    return lists.drop(id, { tombstone: false })
  }

  /**
   * The message with the ids whose last change received is newer left out (see
   * `changedAt`), and the stamp noted for the rest; `null` when none is left. Only
   * by-id changes with a stamp are filtered.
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

  // ---- the optimistic engine -------------------------------------------

  /**
   * Applies a change to every view, then asks the server. On success the server
   * counts win. On failure, when nothing else touched any list or the counts
   * meanwhile, the previous lists and counts come back; otherwise only this action's
   * items are put back and the counts are fetched again, since undoing a delta over
   * another change could drift. Either way, an item something else touched while the
   * action was open is fetched again: the row put back predates all of it.
   *
   * A timeout (outcome unknown) first reads the items again with the optimistic
   * state still on screen; a "not applied" answer is read once more a few seconds
   * later (the slow request may still commit), and only then does the action settle
   * or roll back.
   *
   * `opts.ids` names the items when the caller knows them, so the action also
   * reaches a copy no list shows yet.
   */
  async function optimistic(
    action: Exclude<IdAction, 'retract' | 'update'>,
    match: (item: InboxItem) => boolean,
    call: () => Promise<ChangeResponse>,
    opts: { result?: InboxResult; until?: string; counts?: InboxCounts; ids?: string[] } = {}
  ): Promise<boolean> {
    // The items the caller named are in flight until it settles (see
    // `pendingChanges`).
    const marked = destroyed() || action === 'seen' || opts.ids === undefined ? [] : opts.ids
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
    if (destroyed()) return false
    // An item that moved to the top under a new id is gone under its old one: the
    // server would only answer 404.
    if (opts.ids !== undefined && opts.ids.length > 0 && opts.ids.every((id) => replaced.has(id))) {
      return false
    }
    const startEpoch = epoch()
    const beforeCounts = get().counts
    const known = lists.known()
    const originals = [...known.values()].filter(match)
    const ids = new Set(originals.map((i) => i.id))
    const now = new Date().toISOString()
    const detail: ChangeDetail = { result: opts.result, until: opts.until }
    // A "seen" report is automatic, nobody asked for it: its failure rolls back
    // silently (no `actionError`), leaves the user's own last failure on screen, and
    // the next report tries again.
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

    const onLists = lists.apply({ action, ids, known, now, detail })
    patch({
      counts: opts.counts ?? adjustCounts(beforeCounts, originals, action, now, detail),
      actionError: silent ? get().actionError : null,
    })
    // Out of the inbox at once: its arrival toast goes too.
    if (action === 'snooze') notifySnoozed([...(opts.ids ?? ids)])
    rearm()
    onLists.mark()
    const appliedCounts = get().counts

    try {
      const res = await ownWrite(call)
      close(false)
      if (epoch() !== startEpoch) return true
      if (action === 'delete') unannounce(res.change.ids)
      // The answer makes the cached copies stale.
      forget(res.change.ids)
      // The last change of these ids: an older message from elsewhere that lands
      // after it is not applied (see `changedAt`).
      freshChange({ event: 'changed', change: res.change, counts: res.counts })
      const msg: RealtimeMessage = { event: 'changed', change: res.change, counts: res.counts }
      // Last writer wins: with overlapping actions each answer's counts replace the
      // previous ones.
      takeAnswerCounts(res.counts)
      onLists.confirm(res, msg, known)
      emit(msg)
      return true
    } catch (error) {
      // No answer in time: the server may have applied it anyway, and nothing else
      // would say so (the late answer is dropped, and this tab's own realtime echo
      // is skipped by its uid). The truth is read again before anything is put back,
      // with the optimistic state and open steps kept, so the row does not flicker.
      // Not for a `seen` report: the tracker reports again what the server did not
      // take.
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
          truth = epoch() === startEpoch ? await readTruth(stepIds, action, startEpoch) : null
        }
        if (epoch() !== startEpoch || destroyed()) {
          close(true)
          return false
        }
        if (truth?.applied) {
          close(false)
          await settleTruth(truth, startEpoch)
          return true
        }
      }
      // Every item of the action moved to the top under a new id meanwhile: the old
      // ids are gone and the failure says only that. It ends as a change to an item
      // that no longer exists.
      if (steps.size > 0 && [...steps.keys()].every((id) => replaced.has(id))) {
        close(true)
        if (epoch() !== startEpoch) return false
        // No newer counts came since the guess: the server's word replaces it.
        if (get().counts === appliedCounts) {
          try {
            const fresh = await http.counts()
            if (epoch() === startEpoch) takeAnswerCounts(fresh.counts)
          } catch {
            // Counts stay as they are until the next server answer.
          }
        }
        return false
      }
      // A 404 on announcements: the server may no longer show them to this person
      // (withdrawn, out of the audience, category off), which nothing told this tab.
      // Each is read again: if gone everywhere, they leave the lists quietly and the
      // counts are read. One the server still shows refused the action itself: the
      // error stands.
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
          epoch() === startEpoch &&
          !destroyed() &&
          asked.every((id, i) => copies[i] === null && notFound.has(id))
        ) {
          close(true)
          for (const id of asked) dropAnnouncement(id)
          try {
            const fresh = await http.counts()
            if (epoch() === startEpoch) takeAnswerCounts(fresh.counts)
          } catch {
            // Counts stay as they are until the next server answer.
          }
          rearm()
          // Nothing is left to try again (the seen tracker, a batch).
          return true
        }
      }
      // No copy takes the failed steps from here on. An item something else touched
      // meanwhile (a copy placed with the failed step on top, or a later change) is
      // not restored correctly by the old row, so it is fetched again below.
      const crossed = [...steps]
        .filter(([id, step]) => {
          const log = tracked.get(id)?.steps
          return step.shown || log?.[log.length - 1] !== step
        })
        .map(([id]) => id)
      close(true)
      if (epoch() !== startEpoch) return false
      supersede(crossed)
      const again = () => lists.refetchLoaded(crossed)
      // An item deleted elsewhere meanwhile is gone for good, even if the lists and
      // counts look untouched.
      const deleted = onLists.deletedMeanwhile(originals)
      const untouched = get().counts === appliedCounts && onLists.untouched()
      const failure = toError(error)
      // Which items it was about, should they turn out to have moved (`retire`).
      failedIds.set(failure, [...steps.keys()])
      const reported = silent ? {} : { actionError: failure }
      // An unknown outcome the reads found not applied: once rolled back, the
      // server's copies they brought are placed (see `settleUnknown`); with more
      // items than a page, the lists reload.
      if (!deleted && untouched) {
        onLists.rollback(originals, true)
        patch({ counts: beforeCounts, ...reported })
        rearm()
        if (unknown) return settleUnknown(truth, again, startEpoch)
        await again()
        return false
      }
      onLists.rollback(originals, false)
      if (!silent) patch(reported)
      rearm()
      if (unknown) return settleUnknown(truth, again, startEpoch)
      const refetched = again()
      try {
        const fresh = await http.counts()
        if (epoch() === startEpoch) takeAnswerCounts(fresh.counts)
      } catch {
        // Counts stay as they are until the next server answer.
      }
      await refetched
      return false
    }
  }

  /**
   * Reads the items of an action whose outcome is unknown again, straight from the
   * server (no local step on top), and tells whether they all show it applied.
   * `failed`: some item could not be read. `null` when the inbox changed meanwhile.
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
    if (destroyed() || epoch() !== startEpoch) return null
    return { copies, applied, failed, counts }
  }

  /**
   * Puts the server's copies a re-read brought into every list (steps taken since
   * are replayed on top), takes out the items the server no longer has, and takes
   * the counts read with them.
   */
  async function settleTruth(truth: Truth, startEpoch: number) {
    const counting = truth.counts.then((counts) => {
      if (counts !== null && epoch() === startEpoch) takeAnswerCounts(counts)
    })
    await Promise.all(
      [...truth.copies].map(async ([id, copy]) => {
        if (copy === null) {
          dropEverywhere(id)
          return
        }
        const item = await fetchToPlace(id)
        if (!item || destroyed() || epoch() !== startEpoch) return
        lists.place(item)
      })
    )
    await counting
    rearm()
  }

  /**
   * After an action of unknown outcome was rolled back: the server's copies the
   * reads brought are placed and the counts are read. With more items than a page,
   * the lists reload instead, and items a copy placed with the failed step on top
   * are fetched again. `actionError` stays.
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
        if (epoch() === startEpoch) takeAnswerCounts(res.counts)
      },
      () => {}
    )
    await Promise.all([counting, ...lists.reloadLoaded(!realtimeLive())])
    // After the reloads: one landing would drop a copy placed before it.
    await again()
    rearm()
    return false
  }

  const byId = (id: string) => (item: InboxItem) => item.id === id

  /**
   * Mutes (or unmutes) the thread of an item: by group, in every list at once, with
   * no count moving; a failure puts the group back. The group's record (see
   * `groupMutes`) keeps a copy fetched around it from undoing it.
   */
  async function muteGroup(item: InboxItem, muted: boolean) {
    if (destroyed() || item.group === null || replaced.has(item.id)) return
    // The copy a list shows may be newer than the caller's.
    const current = lists.find(item.id) ?? item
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
   * Mutes or unmutes a group in every list at once, then asks the server (`call`). A
   * timeout asks `applied` whether the server took it anyway; a failure otherwise
   * puts the group back and sets `actionError`.
   */
  async function setGroupMute(
    group: string,
    muted: boolean,
    call: () => Promise<ChangeResponse>,
    applied: (startEpoch: number) => Promise<boolean>
  ) {
    const startEpoch = epoch()
    const entry = recordMute(group, muted, true)
    // Copies read from now on are the server's word.
    const settle = () => {
      if (entry.open) {
        entry.open = false
        entry.closedAt = ++muteSeq
      }
    }
    lists.mute(group, muted)
    patch({ actionError: null })
    try {
      const res = await ownWrite(call)
      if (epoch() !== startEpoch) return
      settle()
      takeAnswerCounts(res.counts)
      emit({ event: 'changed', change: res.change, counts: res.counts })
    } catch (error) {
      if (epoch() !== startEpoch) return
      // No answer in time: the server may have muted anyway, and this tab gets no
      // echo of its own change. It is read again, and the error stays only if it was
      // not applied.
      if (error instanceof InboxTimeoutError && (await applied(startEpoch))) {
        if (epoch() !== startEpoch || destroyed()) return
        settle()
        // Saved after all: the other tabs hear of it with the newest counts this tab
        // holds.
        const action = muted ? 'mute' : 'unmute'
        emit({ event: 'changed', change: { action, ids: [], group }, counts: get().counts })
        return
      }
      if (epoch() !== startEpoch || destroyed()) return
      // No copy takes it from here on. A later mute or unmute of the group decides
      // what the lists show; otherwise they go back.
      if (groupMutes.get(group) === entry) {
        groupMutes.delete(group)
        lists.mute(group, !muted)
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
      if (epoch() !== startEpoch || destroyed()) return false
      takeAnswerCounts(res.counts)
      return !res.mutes.some((m) => m.group === group)
    } catch {
      return false
    }
  }

  /**
   * Whether the server shows the thread of `id` in the state a timed-out mute asked
   * for: its copy read again (nothing local on top), twice at most. `false` when it
   * cannot be read.
   */
  async function muteApplied(id: string, muted: boolean, startEpoch: number): Promise<boolean> {
    for (let read = 0; read < 2; read++) {
      if (read > 0) await sleep(SECOND_REREAD_MS, startEpoch)
      if (destroyed() || epoch() !== startEpoch) return false
      supersede([id])
      const copy = await fetchItem(id)
      if (copy === null) return false
      if (copy.muted === muted) return true
    }
    return false
  }

  /**
   * Tells the arrival listeners about a new item (once per message), after the views
   * that are not loading a page show it.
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
    if (!item || token.cancelled || destroyed()) return
    for (const fn of [...arrivalListeners]) callListener(fn, item)
  }

  // ---- announcements -----------------------------------------------------
  // Adapted from inertiaui/notifications (js/realtime.ts: the announcement
  // spread; js/inbox.ts: `loadArrival` and `isExpired`), MIT, © Protone Media B.V.

  const random = options.random ?? Math.random
  const page: InboxPage | null =
    options.page !== undefined ? options.page : typeof document === 'undefined' ? null : document
  // Whether the current wait was drawn while the tab was hidden.
  let waitHidden = false

  // What the announcement messages of the current wait asked for, by id: the latest
  // action, but a `published` stays over a later `updated`.
  const announcementQueue = new Map<string, AnnouncementMessage['action']>()
  let announcementTimer: unknown = null
  let announcementWait: { promise: Promise<void>; resolve: () => void } | null = null
  // The counts are read again at the end of the wait (a withdrawal, an expiry),
  // unless a fetch in it brought fresher ones.
  let announcementCounts = false
  // A counts read of the wait that failed: read again after the wake's backoff, else
  // the badge would keep counting what left.
  let countsRetryTimer: unknown = null
  let countsRetryStreak = 0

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
   * A tab brought to the front during a wait drawn hidden draws the rest of the wait
   * again over the visible spread.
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
      if (destroyed()) return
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
    const startEpoch = epoch()
    try {
      // One after the other: the spread keeps tabs apart, not ids, and a burst of K
      // would be K requests at one instant, each running the audiences.
      const fetched: Array<'placed' | 'gone' | 'failed'> = []
      for (const [id, action] of asked) {
        if (action === 'withdrawn') continue
        if (epoch() !== startEpoch || destroyed()) break
        fetched.push(await fetchAnnouncement(id, action))
      }
      if (fetched.includes('gone')) countsDue = true
      // A fetch that answered carries counts read after everything told
      // in this wait: no other read is needed.
      if (countsDue && !fetched.includes('placed') && epoch() === startEpoch && !destroyed()) {
        if (await refreshLists({ list: false }, false)) countsRetryStreak = 0
        else if (epoch() === startEpoch && !destroyed()) retryCounts()
      }
    } catch {
      // Nothing of a fetch is worth an unhandled rejection: the next read
      // catches up.
    } finally {
      wait?.resolve()
    }
  }

  /**
   * Fetches an announcement told in real time and places it in every view as an
   * arrival would. `'gone'`: the server answered 404 (not for this person, or no
   * longer), and an `updated` one it may have counted leaves. Nothing is remembered
   * of a 404: a later edit may bring the person into its audience. Any other failure
   * is silent.
   */
  async function fetchAnnouncement(
    id: string,
    action: 'published' | 'updated'
  ): Promise<'placed' | 'gone' | 'failed'> {
    const startEpoch = epoch()
    // A fetch of it in flight is the older one, and asks again (this one).
    supersede([id])
    const response = http.item(id)
    // Shared with whatever asks for the item meanwhile. A malformed answer (no
    // `item`) reads as no copy, never a rejection.
    const fetched: Promise<InboxItem | null> = response.then(
      (res) =>
        epoch() !== startEpoch || destroyed() || !isItem(res?.item)
          ? null
          : normalizeItem(res.item),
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
      if (epoch() !== startEpoch || destroyed()) return 'failed'
      if (typeof error === 'object' && error !== null && isNotFound(error)) {
        // Not for me: nothing to undo for a new one; an edit took a listed
        // (or counted) one away from me.
        if (action === 'published') return dropAnnouncement(id) ? 'gone' : 'failed'
        dropAnnouncement(id)
        return 'gone'
      }
      return 'failed'
    }
    if (epoch() !== startEpoch || destroyed()) return 'failed'
    if (!isItem(res?.item)) {
      if (itemCache.get(id) === fetched) itemCache.delete(id)
      return 'failed'
    }
    // A 404 an earlier reader got is over: an edit brought the person back into its
    // audience.
    const refound = notFound.delete(id)
    // An answer without counts (a hand-written route) places the item only.
    const hasCounts = typeof res.counts === 'object' && res.counts !== null
    if (hasCounts) takeCounts(res.counts)
    const work: Array<Promise<void>> = [
      lists.arrived(id, {
        archivable: true,
        counts: hasCounts ? res.counts : undefined,
        refound,
      }),
    ]
    // Alerts, never a toast (`arrivalToast` gives none for an announcement); not for
    // an edit, nor while paused or outside the person's hours.
    if (action === 'published' && res.quiet !== true) work.push(announce(id))
    await Promise.all(work)
    if (destroyed()) return 'failed'
    rearm()
    return hasCounts ? 'placed' : 'failed'
  }

  // ---- the expiry timer --------------------------------------------------

  let expiryTimer: unknown = null
  let expiryFireAt: number | null = null
  // The server time up to which ended announcements were dealt with: counts
  // that still name an end at or before it (read before it) arm nothing.
  let expiredThrough = -Infinity

  /** When the next announcement ends: the counts' `nextExpiry` and the listed ones' ends. */
  function expiryTarget(): number | null {
    if (!get().ready) return null
    let target = parseTime(get().counts.nextExpiry)
    if (target !== null && target <= expiredThrough) target = null
    return earliest(target, lists.announcementEnds())
  }

  /**
   * Arms the timer for the next end of an announcement, by the server clock
   * estimate. Every change of the counts and of the loaded rows calls it. Past the
   * longest timeout it wakes up to arm again, closer. Never armed while nothing
   * ends.
   */
  function armExpiry() {
    if (destroyed() || (options.clock === undefined && typeof window === 'undefined')) return
    const target = expiryTarget()
    if (target === null) return disarmExpiry()
    // A timer can sleep through its time (a laptop asleep): one whose time
    // is gone by is armed again, as `armWake` does.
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
   * Announcements ended: out of every list at once, and the counts read again after
   * a random wait, as for a withdrawal. No list is read: what remains is right.
   */
  function expire() {
    if (destroyed()) return
    const now = serverNow()
    const gone = lists.dropEnded(now)
    unannounce(gone)
    // Also those of no loaded list (an alert shown from a fetch): by their end.
    notifyEnded({ ids: [], through: now })
    const due = parseTime(get().counts.nextExpiry)
    if (due !== null && due <= now) expiredThrough = Math.max(expiredThrough, now)
    if (gone.length > 0 || (due !== null && due <= now)) {
      announcementCounts = true
      void awaitAnnouncements()
    }
    armExpiry()
  }

  onReset(() => {
    itemCache.clear()
    notFound.clear()
    for (const tokens of announcing.values()) for (const token of tokens) token.cancelled = true
    announcing.clear()
    tracked.clear()
    replaced.clear()
    changedAt.clear()
    groupMutes.clear()
    cancelAnnouncements()
    disarmExpiry()
    expiredThrough = -Infinity
  }, 'items')

  // The end of an announcement is watched on the same occasions as the wake.
  onRearm(armExpiry)

  addReceiveStage(
    {
      filter: freshChange,
      prepare(msg) {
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
          return
        }
        // A row that moved to the top under a new id: the old id goes, the
        // new one arrives like any other. Its listeners hear it before the lists
        // apply the message.
        if (msg.replaces !== undefined) {
          retire(msg.replaces)
          const moved = { id: msg.id, replaces: msg.replaces }
          for (const fn of [...replaceListeners]) callListener(fn, moved)
        }
        // Every arrival message is a new one: a `key()` re-send reuses the id and
        // its new content must be fetched. The wire carries no message id, so a
        // duplicate delivery cannot be told from a re-send; Transmit delivers each
        // once and other tabs never relay arrivals.
        supersede([msg.id])
      },
      // Replays never come through here, so they are never announced. A quiet
      // arrival is counted and listed, but nobody is told.
      apply: (msg) => (msg.event === 'arrived' && msg.quiet !== true ? [announce(msg.id)] : []),
    },
    20
  )

  onDestroy(() => {
    page?.removeEventListener('visibilitychange', onPageShown)
    replaceListeners.clear()
    snoozeListeners.clear()
    endListeners.clear()
    arrivalListeners.clear()
  })

  const api: InboxItemsApi = {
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
      // The server reads the message from the action's `result`; the copy a list
      // shows has that text already.
      const result: InboxResult = {
        action,
        message: lists.find(id)?.actions[action]?.result ?? null,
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
      if (destroyed()) return
      await optimistic('snooze', byId(id), () => http.act(id, 'snooze', { until: time }), {
        until: time,
        ids: [id],
      })
    },
    async unsnooze(id) {
      if (destroyed()) return
      // A copy the lists show without a snooze is in the inbox already.
      const shown = lists.find(id)
      if (shown !== undefined && shown.snoozedUntil === null) return
      await optimistic('unsnooze', byId(id), () => http.act(id, 'unsnooze'), { ids: [id] })
    },
    mute: (item) => muteGroup(item, true),
    unmute: (item) => muteGroup(item, false),
    open(item, event) {
      if (destroyed() || event?.defaultPrevented) return
      // The copy a list shows may be newer than the one the caller holds.
      const current = lists.known().get(item.id) ?? item
      if (current.readAt === null) void api.read(item.id)
      // Only a url the rule accepts was rendered as a link and may be visited; any
      // other is no link at all.
      const href = itemHref(item)
      if (href === undefined) return
      // A modified click opens the row's link the browser's way (new tab...).
      if (event && isModifiedClick(event)) return
      event?.preventDefault()
      runAction(linkTo(href), options.bindings ?? null)
    },
    onArrival(listener) {
      arrivalListeners.add(listener)
      return () => {
        arrivalListeners.delete(listener)
      }
    },
    receiveAnnouncement(msg) {
      if (destroyed() || !get().ready) return Promise.resolve()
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
  }
  internals.set(api, {
    fetchItem: (id) => (destroyed() ? Promise.resolve(null) : fetchItem(id)),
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
  })
  listed.set(api, (id) => lists.find(id))
  pendingSetters.set(api, (id, index) => {
    if (destroyed()) return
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

  return {
    api,
    internal: {
      attach(participant) {
        // Two lists would each think they hold every listed row.
        if (lists !== noList && lists !== participant) {
          throw new Error(
            '[adonis-inertia-notifications] this item store already has a list: one inbox part per client'
          )
        }
        lists = participant
        return () => {
          if (lists === participant) lists = noList
        }
      },
      runOptimistic: optimistic,
      setGroupMute,
      groupUnmuted,
      startPageRead,
      endPageRead,
      isCached: (id) => itemCache.has(id),
      fetchItem,
      fetchToPlace,
      muteSeq: () => muteSeq,
      withMutes,
      deleting,
      wasNotFound: (id) => notFound.has(id),
      isReplaced: (id) => replaced.has(id),
    },
  }
}

import type {
  ActionData,
  ChangeResponse,
  InboxCounts,
  InboxItem,
  InboxResult,
  RealtimeMessage,
} from '../../wire.js'
import { isSafeUrl } from '../../url_rule.js'
import type { InboxHttp } from './http.js'
import { callListener, type CountsHandle, type InboxApiOptions } from './inbox_counts.js'
import {
  normalizeItem,
  staysAfter,
  transitionItem,
  type ChangeDetail,
  type IdAction,
  type InboxFilter,
} from './inbox_reducers.js'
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
  /** An arrival told outside a message (an announcement): the lists place it. */
  arrived(id: string, opts: { archivable?: boolean }): Promise<void>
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
export function setPendingAction(api: object, id: string, index: number | null): void {
  pendingSetters.get(api)?.(id, index)
}

/** Each store's lookup of a listed item, kept off `InboxApi` like `probes`. */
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
export function fetchInboxItem(api: object, id: string): Promise<InboxItem | null> {
  return internals.get(api)?.fetchItem(id) ?? Promise.resolve(null)
}

/**
 * Calls `listener` as soon as an arrival says a row moved to the top under a new id
 * (`replaces`), before the new item is fetched: the arrival toasts close the old
 * id's toast. Internal.
 */
export function onInboxReplace(
  api: object,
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
  api: object,
  listener: (ended: AnnouncementEnd) => void
): () => void {
  return internals.get(api)?.onAnnouncementEnd(listener) ?? (() => {})
}

/**
 * Calls `listener` with the ids of items snoozed here or elsewhere: the arrival
 * toasts close theirs. Internal.
 */
export function onInboxSnooze(api: object, listener: (ids: string[]) => void): () => void {
  return internals.get(api)?.onSnooze(listener) ?? (() => {})
}

/**
 * The copy of an item some view lists (or holds), as it shows now; for the seen
 * tracker. Internal.
 */
export function listedItem(api: object, id: string): InboxItem | undefined {
  return listed.get(api)?.(id)
}

/** Each store's bookkeeping sizes, kept off `InboxApi`: it is not app-facing. */
export const probes = new WeakMap<object, () => InboxStats>()

/**
 * How much bookkeeping a store holds, so tests can check nothing outlives its fetch
 * or action. Internal.
 */
export function inboxStats(api: object): InboxStats {
  return probes.get(api)?.() ?? { tracked: 0, cached: 0, steps: 0, notFound: 0 }
}

/** What the item keeps that the optimistic engine, still with the lists, reads. */
interface Ledger {
  itemCache: Map<string, Promise<InboxItem | null>>
  notFound: Set<string>
  replaced: Set<string>
  tracked: Map<string, Pending>
  groupMutes: Map<string, GroupMute>
  nextMuteSeq(): number
  notifySnoozed(ids: string[]): void
  recordMute(group: string, muted: boolean, open: boolean): GroupMute
  prune(id: string): void
  logStep(
    ids: Iterable<string>,
    step: Pick<Step, 'action' | 'now' | 'result' | 'until'>,
    open: boolean
  ): Map<string, Step>
  forget(ids: Iterable<string>): void
  supersede(ids: Iterable<string>): void
  freshChange(msg: RealtimeMessage): RealtimeMessage | null
  dropEverywhere(id: string): void
  dropAnnouncement(id: string): boolean
}

/** What the lists and the arrivals reach of the item. */
export interface ItemsInternal {
  /** Lets the lists take the item's changes; returns the function that lets go. */
  attach(participant: ListParticipant): () => void
  fetchItem(id: string): Promise<InboxItem | null>
  /** The server's latest copy with the local steps it may lack; `null` when it failed. */
  fetchToPlace(id: string): Promise<InboxItem | null>
  startPageRead(): Map<string, number>
  endPageRead(
    read: Map<string, number>,
    items: InboxItem[] | null,
    filter: InboxFilter
  ): InboxItem[]
  /** Where the mutes stand now: a fetch notes it when it starts. */
  muteSeq(): number
  /** Copies fetched from `start` on, with the mutes recorded around their read. */
  withMutes(items: InboxItem[], start: number): InboxItem[]
  /** Whether an own delete of the item waits for its answer. */
  deleting(id: string): boolean
  isCached(id: string): boolean
  /** Caches a fetch of the item that someone else started. */
  cacheItem(id: string, fetched: Promise<InboxItem | null>): void
  notifyEnded(ended: AnnouncementEnd): void
  /** These items are gone: nothing announces them anymore. */
  unannounce(ids: Iterable<string>): void
  /** Announcements whose item is still being fetched, by id. */
  announcing: Map<string, Set<{ cancelled: boolean }>>
  ledger: Ledger
}

export interface ItemsHandle {
  api: object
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
}

/**
 * The single item: fetching it, the record of what happens to it locally, and the
 * changes it takes. The lists attach to it (`internal.attach`); without them an
 * action still reaches the server.
 */
export function createInboxItems(
  counts: CountsHandle,
  http: InboxHttp,
  _options: InboxApiOptions = {}
): ItemsHandle {
  const { get, patch, epoch, destroyed, retireFailure, onReset, addReceiveStage, onDestroy } =
    counts.internal
  let lists: ListParticipant = noList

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

  onReset(() => {
    itemCache.clear()
    notFound.clear()
    for (const tokens of announcing.values()) for (const token of tokens) token.cancelled = true
    announcing.clear()
    tracked.clear()
    replaced.clear()
    changedAt.clear()
    groupMutes.clear()
  }, 'items')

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
    },
    20
  )

  onDestroy(() => {
    replaceListeners.clear()
    snoozeListeners.clear()
    endListeners.clear()
  })

  const api = {}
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
        lists = participant
        return () => {
          if (lists === participant) lists = noList
        }
      },
      fetchItem,
      fetchToPlace,
      startPageRead,
      endPageRead,
      muteSeq: () => muteSeq,
      withMutes,
      deleting,
      isCached: (id) => itemCache.has(id),
      cacheItem(id, fetched) {
        fetchStarts.set(fetched, muteSeq)
        itemCache.set(id, fetched)
        if (itemCache.size > MAX_CACHED) itemCache.delete(itemCache.keys().next().value!)
      },
      notifyEnded,
      unannounce,
      announcing,
      ledger: {
        itemCache,
        notFound,
        replaced,
        tracked,
        groupMutes,
        nextMuteSeq: () => ++muteSeq,
        notifySnoozed,
        recordMute,
        prune,
        logStep,
        forget,
        supersede,
        freshChange,
        dropEverywhere,
        dropAnnouncement,
      },
    },
  }
}

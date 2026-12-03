import type { InboxChange, InboxCounts, InboxItem, InboxResult } from '../../wire.js'

export type InboxFilter = 'all' | 'unread' | 'snoozed' | 'archived'

/**
 * Pure state transitions of the inbox, mirroring what the server does to a
 * row, so the store can apply a change before (optimistic) or without
 * (realtime) asking the server. Every function returns its input untouched
 * when nothing changes, so React rows keep their identity.
 */

/**
 * The change actions the store applies to items: every one of the wire but
 * `pause` and `resume`, which change the user, not items. Their state
 * travels in the counts (`pausedUntil`), which every message carries.
 */
export type AppliedAction = Exclude<InboxChange['action'], 'pause' | 'resume'>

/**
 * The actions that change items by id. Muting changes a group (`ids` is
 * empty), which the store applies on its own (see `applyMute`).
 */
export type IdAction = Exclude<AppliedAction, 'mute' | 'unmute'>

/**
 * Every item action of the wire, `true` when the store knows how to apply
 * it. `satisfies` makes the build fail when the wire type gains an action
 * this list misses. Today the store applies them all; an action added to the wire
 * starts `false` (dropped like an unknown action) until the store code that
 * applies it turns it `true`.
 */
const ACTIONS = {
  read: true,
  unread: true,
  seen: true,
  archive: true,
  unarchive: true,
  complete: true,
  delete: true,
  update: true,
  retract: true,
  snooze: true,
  unsnooze: true,
  mute: true,
  unmute: true,
} satisfies Record<AppliedAction, boolean>

/**
 * Whether the store applies this action. Own keys only, so a name such as
 * `toString` from the network is not taken for one.
 */
export function isAppliedAction(action: string): action is AppliedAction {
  return Object.hasOwn(ACTIONS, action) && ACTIONS[action as keyof typeof ACTIONS]
}

/**
 * An item as this client reads it: one from a server that predates a field
 * (a page restored from history after a deploy, a mixed-version deploy) gets
 * a neutral value for it, so nothing that renders a row reads `undefined`
 * where the wire promises a value. A complete item is returned as it is, so
 * rows keep their identity. The store calls it once, where items enter it.
 */
export function normalizeItem(item: InboxItem): InboxItem {
  const raw = item as Partial<InboxItem>
  if (
    Array.isArray(raw.actors) &&
    typeof raw.actorCount === 'number' &&
    typeof raw.total === 'number' &&
    typeof raw.muted === 'boolean' &&
    raw.snoozedUntil !== undefined &&
    Array.isArray(raw.tabs)
  ) {
    return item
  }
  const actors = Array.isArray(raw.actors) ? raw.actors : item.actor ? [item.actor] : []
  return {
    ...item,
    actors,
    actorCount: typeof raw.actorCount === 'number' ? raw.actorCount : actors.length,
    total: typeof raw.total === 'number' ? raw.total : 1,
    muted: typeof raw.muted === 'boolean' ? raw.muted : false,
    snoozedUntil: raw.snoozedUntil ?? null,
    tabs: Array.isArray(raw.tabs) ? raw.tabs : [],
  }
}

/** `normalizeItem` over a list; the same array when every item is complete. */
export function normalizeItems(items: InboxItem[]): InboxItem[] {
  let changed = false
  const out = items.map((item) => {
    const next = normalizeItem(item)
    if (next !== item) changed = true
    return next
  })
  return changed ? out : items
}

/** Item state changes, without the ones that remove the item or need a refetch. */
export type ItemTransition =
  'read' | 'unread' | 'seen' | 'archive' | 'unarchive' | 'complete' | 'snooze' | 'unsnooze'

/**
 * Whether the item's snooze is still running at `now`, by this clock. For
 * drawing only (a "snoozed until" line, a timer): which list an item is in
 * is the server's to say, so the lists go by `snoozedUntil` being set (see
 * `belongsTo`), and an item the server lists as snoozed stays in the
 * snoozed list even when this clock says its time passed, until a refresh
 * brings it back.
 */
export function isSnoozed(item: Pick<InboxItem, 'snoozedUntil'>, now: Date): boolean {
  if (item.snoozedUntil === null || item.snoozedUntil === undefined) return false
  const until = Date.parse(item.snoozedUntil)
  return Number.isNaN(until) || until > now.getTime()
}

/**
 * When a pause of the preset ends, counted from `now` (the moment of the
 * call by default, so a menu left open does not shorten it): after its
 * number of minutes, or for `'tomorrow'`, at 08:00 the next day in the
 * browser's time zone (across a year end and a change of the clocks, as
 * the browser's calendar says). The server only receives the instant.
 * Adapted from inertiaui/notifications (js/inbox.ts, `pauseEnd`), MIT,
 * © Protone Media B.V.
 */
export function pauseEnd(preset: number | 'tomorrow', now: Date = new Date()): Date {
  if (preset !== 'tomorrow') return new Date(now.getTime() + preset * 60_000)
  const end = new Date(now.getTime())
  end.setDate(now.getDate() + 1)
  end.setHours(8, 0, 0, 0)
  return end
}

/** `snoozedUntil` set: held out of the inbox (the server's word, see `isSnoozed`). */
const held = (item: InboxItem) => item.snoozedUntil !== null && item.snoozedUntil !== undefined

/**
 * Applies a state change to one item. `until` is the time a `snooze` lasts
 * until (ISO); the change from the server carries it.
 */
export function transitionItem(
  item: InboxItem,
  action: ItemTransition,
  now: string,
  result?: InboxResult,
  until?: string
): InboxItem {
  switch (action) {
    case 'read':
      // Reading implies seeing, as on the server.
      if (item.readAt !== null && item.seenAt !== null) return item
      return { ...item, readAt: item.readAt ?? now, seenAt: item.seenAt ?? now }
    case 'unread':
      return item.readAt === null ? item : { ...item, readAt: null }
    case 'seen':
      return item.seenAt !== null ? item : { ...item, seenAt: now }
    case 'archive':
      return item.archivedAt !== null ? item : { ...item, archivedAt: now }
    case 'unarchive':
      return item.archivedAt === null ? item : { ...item, archivedAt: null }
    case 'complete':
      // A completed item is also read; the result is only known locally
      // when this tab did the completing.
      return {
        ...item,
        readAt: item.readAt ?? now,
        seenAt: item.seenAt ?? now,
        result: result ?? item.result,
      }
    case 'snooze':
      // The server leaves archived items alone, and a snooze needs its time.
      if (item.archivedAt !== null || until === undefined || item.snoozedUntil === until) {
        return item
      }
      return { ...item, snoozedUntil: until }
    case 'unsnooze':
      return held(item) ? { ...item, snoozedUntil: null } : item
  }
}

/**
 * What one item adds to the counts: only active items count, outside the
 * archive and not snoozed. A snooze whose time passed by this clock counts,
 * as the server counts it (its row is active again before it is woken):
 * a guess the server's answer settles either way.
 */
function weight(item: InboxItem | null, now: Date): Pick<InboxCounts, 'unread' | 'unseen'> {
  if (item === null || item.archivedAt !== null || isSnoozed(item, now)) {
    return { unread: 0, unseen: 0 }
  }
  return { unread: item.readAt === null ? 1 : 0, unseen: item.seenAt === null ? 1 : 0 }
}

/**
 * Whether an item belongs in the list of a filter. `unread` keeps read items
 * on purpose. The snoozed list holds the items with a `snoozedUntil` that
 * are not archived (an archived one shows only in the archive); the others
 * the items without one.
 */
export function belongsTo(item: InboxItem, filter: InboxFilter): boolean {
  if (filter === 'archived') return item.archivedAt !== null
  if (item.archivedAt !== null) return false
  return filter === 'snoozed' ? held(item) : !held(item)
}

/**
 * Whether a listed item stays in a list once it became `next`. As
 * `belongsTo`, except that a row the server listed with a snooze that
 * already ended (a due row it had not woken yet: it wakes a few per read)
 * stays in an inbox list as long as nothing snoozes it again.
 */
export function staysAfter(item: InboxItem, next: InboxItem, filter: InboxFilter): boolean {
  if (belongsTo(next, filter)) return true
  return (
    filter !== 'archived' &&
    filter !== 'snoozed' &&
    next.archivedAt === null &&
    next.snoozedUntil === item.snoozedUntil
  )
}

/** What decides whether a new item enters a list, for the lists the client can judge alone. */
export interface ViewScope {
  filter: InboxFilter
  category: string | null
  /** A configured tab key; the item's `tabs` (from the server) must name it. */
  tab?: string | null
}

/** The category and tab of a list, which every item in it must match. */
function inScope(item: InboxItem, scope: ViewScope): boolean {
  if (scope.category !== null && item.category !== scope.category) return false
  // `?? []`: items from a server that predates `tabs` match no tab.
  return !scope.tab || (item.tabs ?? []).includes(scope.tab)
}

/**
 * Whether an item already listed stays after it changed (an edit can move
 * it to another category or tab). Like `belongsTo`, `unread` keeps a read
 * item, so rows do not jump out under the cursor. `listed` is the copy the
 * list shows (see `staysAfter`).
 */
export function staysInView(item: InboxItem, scope: ViewScope, listed: InboxItem = item): boolean {
  return inScope(item, scope) && staysAfter(listed, item, scope.filter)
}

/**
 * Whether an item that is not listed yet (an arrival, or one changed in
 * another list) enters a list. Stricter than `belongsTo` for `unread`: a
 * read item stays in the unread list once listed, but never enters it.
 * A tab is judged by the item's `tabs`, which the server computes (a tab's
 * meta stays on the server).
 */
export function entersView(item: InboxItem, scope: ViewScope): boolean {
  if (!inScope(item, scope)) return false
  if (scope.filter === 'archived') return item.archivedAt !== null
  if (item.archivedAt !== null) return false
  // A snoozed item enters only the snoozed list, and only while it is held
  // there: never an inbox list, whatever this clock says of its time.
  if (scope.filter === 'snoozed') return held(item)
  if (held(item)) return false
  return scope.filter !== 'unread' || item.readAt === null
}

/** What a change brings with it besides the action: a completion's result, a snooze's time. */
export interface ChangeDetail {
  result?: InboxResult
  until?: string
}

/** What a change makes of one item: `null` when it removes it. */
function nextOf(
  item: InboxItem,
  action: IdAction,
  now: string,
  detail: ChangeDetail = {}
): InboxItem | null {
  if (action === 'delete' || action === 'retract') return null
  if (action === 'update') return item
  return transitionItem(item, action, now, detail.result, detail.until)
}

/**
 * Applies a change to the matching items of one list. Items that leave the
 * filter (or are deleted) are dropped. Reading an item in the `unread`
 * filter keeps it, so rows do not jump out under the cursor.
 */
export function applyToList(
  items: InboxItem[],
  filter: InboxFilter,
  action: IdAction,
  match: (item: InboxItem) => boolean,
  now: string,
  detail: ChangeDetail = {}
): InboxItem[] {
  let changed = false
  const out: InboxItem[] = []
  for (const item of items) {
    if (!match(item)) {
      out.push(item)
      continue
    }
    const next = nextOf(item, action, now, detail)
    if (next !== item) changed = true
    if (next !== null && staysAfter(item, next, filter)) out.push(next)
    else changed = true
  }
  return changed ? out : items
}

/**
 * The counts after a change of the given items (each one once, however
 * many lists show it): what they contributed before and after. The map of
 * each category follows `unread`; the tab map cannot, since which items a
 * tab holds is the server's to say, so it waits for the server's answer.
 * A local guess, not a newer reading: it keeps the stamp.
 */
export function adjustCounts(
  counts: InboxCounts,
  originals: InboxItem[],
  action: IdAction,
  now: string,
  detail: ChangeDetail = {}
): InboxCounts {
  let unread = 0
  let unseen = 0
  const byCategory = new Map<string, number>()
  const clock = new Date(now)
  for (const item of originals) {
    const before = weight(item, clock)
    const after = weight(nextOf(item, action, now, detail), clock)
    const delta = after.unread - before.unread
    unread += delta
    unseen += after.unseen - before.unseen
    if (delta !== 0 && item.category !== null) {
      byCategory.set(item.category, (byCategory.get(item.category) ?? 0) + delta)
    }
  }
  if (unread === 0 && unseen === 0) return counts
  const next: InboxCounts = {
    ...counts,
    unread: Math.max(0, counts.unread + unread),
    unseen: Math.max(0, counts.unseen + unseen),
  }
  if (counts.categories && byCategory.size > 0) {
    const categories = { ...counts.categories }
    for (const [key, delta] of byCategory) {
      if (key in categories) categories[key] = Math.max(0, categories[key] + delta)
    }
    next.categories = categories
  }
  return next
}

/**
 * Sets `muted` on every item of `group` (a thread): muting changes a group,
 * not ids, and moves no count. The same array when nothing changes.
 */
export function applyMute(items: InboxItem[], group: string, muted: boolean): InboxItem[] {
  let changed = false
  const out = items.map((item) => {
    if (item.group !== group || item.muted === muted) return item
    changed = true
    return { ...item, muted }
  })
  return changed ? out : items
}

/** Replaces an item in place by id; returns the same array when the id is absent. */
export function replaceItem(items: InboxItem[], next: InboxItem): InboxItem[] {
  const index = items.findIndex((i) => i.id === next.id)
  if (index === -1) return items
  const copy = items.slice()
  copy[index] = next
  return copy
}

/**
 * Puts an item back where it sorts (newest id first, as the server lists
 * them), replacing a copy with the same id when there is one.
 */
export function restoreItem(items: InboxItem[], original: InboxItem): InboxItem[] {
  if (items.some((i) => i.id === original.id)) return replaceItem(items, original)
  const index = items.findIndex((i) => i.id < original.id)
  const copy = items.slice()
  copy.splice(index === -1 ? copy.length : index, 0, original)
  return copy
}

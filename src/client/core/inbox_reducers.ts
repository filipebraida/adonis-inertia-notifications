import type { InboxChange, InboxCounts, InboxItem, InboxResult } from '../../wire.js'

export type InboxFilter = 'all' | 'unread' | 'snoozed' | 'archived'

/**
 * Pure state transitions of the inbox, mirroring what the server does to a
 * row, so the store can apply a change optimistically or from realtime.
 * Every function returns its input untouched when nothing changes, so rows
 * keep their identity.
 */

/** The wire's change actions that apply to items: all but `pause` and `resume` (state in `counts.pausedUntil`). */
export type AppliedAction = Exclude<InboxChange['action'], 'pause' | 'resume'>

/** The actions that change items by id; muting changes a group (see `applyMute`). */
export type IdAction = Exclude<AppliedAction, 'mute' | 'unmute'>

/**
 * Every item action of the wire, `true` when the store applies it.
 * `satisfies` fails the build when the wire gains an action this list
 * misses; a new one starts `false` (dropped like an unknown action).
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

/** Whether the store applies this action. Own keys only, so `toString` is not one. */
export function isAppliedAction(action: string): action is AppliedAction {
  return Object.hasOwn(ACTIONS, action) && ACTIONS[action as keyof typeof ACTIONS]
}

/**
 * Fills a neutral value for any field a server that predates it left out
 * (a page restored after a deploy), so rows never read `undefined`. A
 * complete item is returned as is. The store calls it where items enter.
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
 * drawing only: which list an item is in is the server's to say (lists go
 * by `snoozedUntil` being set, see `belongsTo`).
 */
export function isSnoozed(item: Pick<InboxItem, 'snoozedUntil'>, now: Date): boolean {
  if (item.snoozedUntil === null || item.snoozedUntil === undefined) return false
  const until = Date.parse(item.snoozedUntil)
  return Number.isNaN(until) || until > now.getTime()
}

/**
 * When a pause of the preset ends, counted from `now` (the moment of the
 * call, so a menu left open does not shorten it): its number of minutes, or
 * 08:00 the next day in the browser's time zone for `'tomorrow'`. Adapted from
 * inertiaui/notifications (js/inbox.ts, `pauseEnd`), MIT,
 * © Protone Media B.V.
 */
export function pauseEnd(preset: number | 'tomorrow', now: Date = new Date()): Date {
  if (preset !== 'tomorrow') return new Date(now.getTime() + preset * 60_000)
  const end = new Date(now.getTime())
  end.setDate(now.getDate() + 1)
  end.setHours(8, 0, 0, 0)
  return end
}

/** `snoozedUntil` set: held out of the inbox. */
const held = (item: InboxItem) => item.snoozedUntil !== null && item.snoozedUntil !== undefined

/** Applies a state change to one item. `until` (ISO) is the end of a `snooze`. */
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
      // Completing implies reading; the result is only known if this tab completed it.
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
 * What one item adds to the counts: only active items (not archived or
 * snoozed). A snooze already past by this clock counts, as on the server.
 */
function weight(item: InboxItem | null, now: Date): Pick<InboxCounts, 'unread' | 'unseen'> {
  if (item === null || item.archivedAt !== null || isSnoozed(item, now)) {
    return { unread: 0, unseen: 0 }
  }
  return { unread: item.readAt === null ? 1 : 0, unseen: item.seenAt === null ? 1 : 0 }
}

/**
 * Whether an item belongs in the list of a filter. `unread` keeps read
 * items on purpose. Snoozed means a `snoozedUntil` and not archived.
 */
export function belongsTo(item: InboxItem, filter: InboxFilter): boolean {
  if (filter === 'archived') return item.archivedAt !== null
  if (item.archivedAt !== null) return false
  return filter === 'snoozed' ? held(item) : !held(item)
}

/**
 * Whether a listed item stays in a list once it became `next`. As
 * `belongsTo`, except that a row listed with an already ended snooze (not
 * yet woken by the server) stays until something snoozes it again.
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

/** What decides whether a new item enters a list the client can judge alone. */
export interface ViewScope {
  filter: InboxFilter
  category: string | null
  /** A configured tab key; the item's server-computed `tabs` must name it. */
  tab?: string | null
}

/** The category and tab of a list, which every item in it must match. */
function inScope(item: InboxItem, scope: ViewScope): boolean {
  if (scope.category !== null && item.category !== scope.category) return false
  // `?? []`: items from a server that predates `tabs` match no tab.
  return !scope.tab || (item.tabs ?? []).includes(scope.tab)
}

/**
 * Whether a listed item stays after it changed (an edit can move it to
 * another category or tab). `unread` keeps a read item. `listed` is the
 * copy the list shows (see `staysAfter`).
 */
export function staysInView(item: InboxItem, scope: ViewScope, listed: InboxItem = item): boolean {
  return inScope(item, scope) && staysAfter(listed, item, scope.filter)
}

/**
 * Whether an item that is not listed yet enters a list. Stricter than
 * `belongsTo` for `unread`: a read item stays once listed but never enters.
 */
export function entersView(item: InboxItem, scope: ViewScope): boolean {
  if (!inScope(item, scope)) return false
  if (scope.filter === 'archived') return item.archivedAt !== null
  if (item.archivedAt !== null) return false
  // Held items enter only the snoozed list, whatever this clock says.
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

/** Applies a change to the matching items of one list, dropping those that leave the filter or are deleted. */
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
 * The counts after a change of the given items (each once, however many
 * lists show it). Categories follow `unread`; the tab counts wait for the
 * server. A local guess, so it keeps the stamp.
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

/** Sets `muted` on every item of `group` (a thread); moves no count. */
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

/** Puts an item back where it sorts (newest id first), replacing a copy with the same id. */
export function restoreItem(items: InboxItem[], original: InboxItem): InboxItem[] {
  if (items.some((i) => i.id === original.id)) return replaceItem(items, original)
  const index = items.findIndex((i) => i.id < original.id)
  const copy = items.slice()
  copy.splice(index === -1 ? copy.length : index, 0, original)
  return copy
}

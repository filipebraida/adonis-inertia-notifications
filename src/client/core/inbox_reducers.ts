import type { InboxChange, InboxCounts, InboxItem, InboxResult } from '../../wire.js'

export type InboxFilter = 'all' | 'unread' | 'snoozed' | 'archived'

/**
 * Pure state transitions of the inbox, mirroring what the server does to a
 * row, so the store can apply a change before (optimistic) or without
 * (realtime) asking the server. Every function returns its input untouched
 * when nothing changes, so React rows keep their identity.
 */

/**
 * The change actions the store applies. Snoozing and muting are in the
 * wire before the store learns them; until then `isRealtimeMessage` drops
 * them and nothing here sees them.
 */
export type AppliedAction = Exclude<
  InboxChange['action'],
  'snooze' | 'unsnooze' | 'mute' | 'unmute'
>

/**
 * Every action of the wire, `true` when the store knows how to apply it.
 * `satisfies` makes the build fail when the wire type gains an action this
 * list misses. The ones still `false` are dropped like unknown actions:
 * each turns `true` with the store code that applies it.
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
  // TODO(etapa-3 task 9): the store applies these four.
  snooze: false,
  unsnooze: false,
  mute: false,
  unmute: false,
} satisfies Record<InboxChange['action'], boolean>

/**
 * Whether the store applies this action. Own keys only, so a name such as
 * `toString` from the network is not taken for one.
 */
export function isAppliedAction(action: string): action is AppliedAction {
  return Object.hasOwn(ACTIONS, action) && ACTIONS[action as keyof typeof ACTIONS]
}

/** Item state changes, without the ones that remove the item or need a refetch. */
export type ItemTransition = 'read' | 'unread' | 'seen' | 'archive' | 'unarchive' | 'complete'

export function transitionItem(
  item: InboxItem,
  action: ItemTransition,
  now: string,
  result?: InboxResult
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
  }
}

/** What one item adds to the counts: only items outside the archive count. */
function weight(item: InboxItem | null): Pick<InboxCounts, 'unread' | 'unseen'> {
  if (item === null || item.archivedAt !== null) return { unread: 0, unseen: 0 }
  return { unread: item.readAt === null ? 1 : 0, unseen: item.seenAt === null ? 1 : 0 }
}

/** Whether an item belongs in the list of a filter. `unread` keeps read items on purpose. */
export function belongsTo(item: InboxItem, filter: InboxFilter): boolean {
  return filter === 'archived' ? item.archivedAt !== null : item.archivedAt === null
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
 * item, so rows do not jump out under the cursor.
 */
export function staysInView(item: InboxItem, scope: ViewScope): boolean {
  return inScope(item, scope) && belongsTo(item, scope.filter)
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
  return scope.filter !== 'unread' || item.readAt === null
}

export interface ListState {
  items: InboxItem[]
  counts: InboxCounts
  filter: InboxFilter
}

/** What a change makes of one item: `null` when it removes it. */
function nextOf(
  item: InboxItem,
  action: AppliedAction,
  now: string,
  result?: InboxResult
): InboxItem | null {
  if (action === 'delete' || action === 'retract') return null
  if (action === 'update') return item
  return transitionItem(item, action, now, result)
}

/**
 * Applies a change to the matching items of one list. Items that leave the
 * filter (or are deleted) are dropped. Reading an item in the `unread`
 * filter keeps it, so rows do not jump out under the cursor.
 */
export function applyToList(
  items: InboxItem[],
  filter: InboxFilter,
  action: AppliedAction,
  match: (item: InboxItem) => boolean,
  now: string,
  result?: InboxResult
): InboxItem[] {
  let changed = false
  const out: InboxItem[] = []
  for (const item of items) {
    if (!match(item)) {
      out.push(item)
      continue
    }
    const next = nextOf(item, action, now, result)
    if (next !== item) changed = true
    if (next !== null && belongsTo(next, filter)) out.push(next)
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
  action: AppliedAction,
  now: string,
  result?: InboxResult
): InboxCounts {
  let unread = 0
  let unseen = 0
  const byCategory = new Map<string, number>()
  for (const item of originals) {
    const before = weight(item)
    const after = weight(nextOf(item, action, now, result))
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
 * Applies a change to one list and adjusts the counts by what the matching
 * items of that list contributed before and after.
 */
export function applyChange(
  state: ListState,
  action: AppliedAction,
  match: (item: InboxItem) => boolean,
  now: string,
  result?: InboxResult
): { items: InboxItem[]; counts: InboxCounts } {
  return {
    items: applyToList(state.items, state.filter, action, match, now, result),
    counts: adjustCounts(state.counts, state.items.filter(match), action, now, result),
  }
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

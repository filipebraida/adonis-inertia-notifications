import type { InboxChange, InboxCounts, InboxItem, InboxResult } from '../../wire.js'

export type InboxFilter = 'all' | 'unread' | 'archived'

/**
 * Pure state transitions of the inbox, mirroring what the server does to a
 * row, so the store can apply a change before (optimistic) or without
 * (realtime) asking the server. Every function returns its input untouched
 * when nothing changes, so React rows keep their identity.
 */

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

export interface ListState {
  items: InboxItem[]
  counts: InboxCounts
  filter: InboxFilter
}

/**
 * Applies a change to the matching items of a list and adjusts the counts
 * by what those items contributed before and after. Items that leave the
 * filter (or are deleted) are dropped from the list. Reading an item in
 * the `unread` filter keeps it, so rows do not jump out under the cursor.
 */
export function applyChange(
  state: ListState,
  action: InboxChange['action'],
  match: (item: InboxItem) => boolean,
  now: string,
  result?: InboxResult
): { items: InboxItem[]; counts: InboxCounts } {
  let unread = 0
  let unseen = 0
  let changed = false
  const items: InboxItem[] = []

  for (const item of state.items) {
    if (!match(item)) {
      items.push(item)
      continue
    }
    let next: InboxItem | null
    if (action === 'delete' || action === 'retract') next = null
    else if (action === 'update') next = item
    else next = transitionItem(item, action, now, result)

    const before = weight(item)
    const after = weight(next)
    unread += after.unread - before.unread
    unseen += after.unseen - before.unseen
    if (next !== item) changed = true

    if (next !== null && belongsTo(next, state.filter)) items.push(next)
    else changed = true
  }

  const counts =
    unread === 0 && unseen === 0
      ? state.counts
      : {
          // A local guess, not a newer reading: it keeps the stamp.
          ...state.counts,
          unread: Math.max(0, state.counts.unread + unread),
          unseen: Math.max(0, state.counts.unseen + unseen),
        }
  return { items: changed ? items : state.items, counts }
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

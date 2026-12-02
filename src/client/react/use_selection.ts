import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'

import type { InboxItem } from '../../wire.js'
import type { InboxViewInitial } from '../core/inbox_store.js'
import { toggleSelected } from '../ui/inbox_header.js'
import { useNotifications } from './use_notifications.js'

/** The items a user selected in one view, for the checkboxes of the list and the `SelectionBar`. */
export interface Selection {
  /** The selected ids, in the order they were selected; only items the view lists. */
  selected: string[]
  /** The same ids as a set; a new set only when the selection changes. */
  selectedIds: ReadonlySet<string>
  /** Whether anything is selected: put `data-inbox-selecting` on the list then. */
  selecting: boolean
  /** Whether an item is selected; a new function only when the selection changes. */
  isSelected(id: string): boolean
  /** Replaces the selection (the bar's `onChange`); ids the view does not list are dropped. */
  onChange(next: Iterable<string>): void
  /**
   * An item's checkbox changed, with `NotificationItem`'s `onSelect`
   * signature: pass it as is (stable), so only that item renders again.
   */
  select(selected: boolean, item: InboxItem): void
  /** The same by id (`ItemGroup`'s `onSelect`): a checked item moves to the end, an unchecked one leaves. */
  toggle(id: string, checked: boolean): void
  clear(): void
}

/** One empty selection, so an empty one keeps its identity. */
const NONE: string[] = []

/** Which list the view shows; a change starts a new, empty selection. */
const scopeKey = (s: { filter: string; tab: string | null; category: string | null }) =>
  JSON.stringify([s.filter, s.tab, s.category])

/**
 * The selection of a view's items. It keeps only what the view lists, so an
 * item that leaves (deleted, archived out of the list, moved by another
 * tab) leaves the selection; it empties when the view's filter, tab or
 * category changes, and when the app turns `selectable` off. The bar clears
 * it after a batch through `onChange([])`. Every function keeps its
 * identity across renders. `initial` is the view's (`useNotifications`),
 * for a list rendered on the server.
 */
export function useSelection(view?: string, opts: { initial?: InboxViewInitial } = {}): Selection {
  const state = useNotifications({ view, initial: opts.initial })
  const key = scopeKey(state)
  const listed = useMemo(() => new Set(state.items.map((item) => item.id)), [state.items])
  const [held, setHeld] = useState<{ key: string; ids: string[] }>(() => ({ key, ids: [] }))

  // Pruned while rendering (React re-renders at once), so no frame shows a
  // selection of items that are gone or of another list.
  const valid = state.selectable && held.key === key
  const pruned = valid ? held.ids.filter((id) => listed.has(id)) : NONE
  const unchanged = valid && pruned.length === held.ids.length
  if (!unchanged && (held.key !== key || held.ids.length > 0)) {
    setHeld({ key, ids: pruned })
  }
  const selected = unchanged ? held.ids : pruned

  // The callbacks read the latest committed render, so they keep their
  // identity; they only run from events, after it committed.
  const latest = useRef({ key, listed, selectable: state.selectable })
  useLayoutEffect(() => {
    latest.current = { key, listed, selectable: state.selectable }
  }, [key, listed, state.selectable])

  const onChange = useCallback((next: Iterable<string>) => {
    const { key: current, listed: ids, selectable } = latest.current
    const kept = selectable ? [...new Set(next)].filter((id) => ids.has(id)) : []
    setHeld({ key: current, ids: kept })
  }, [])
  const toggle = useCallback((id: string, checked: boolean) => {
    const { key: current, listed: ids, selectable } = latest.current
    setHeld((prev) => {
      const base = prev.key === current ? prev.ids : []
      const next = selectable ? toggleSelected(base, id, checked) : []
      return { key: current, ids: next.filter((other) => ids.has(other)) }
    })
  }, [])
  const select = useCallback(
    (checked: boolean, item: InboxItem) => toggle(item.id, checked),
    [toggle]
  )
  const clear = useCallback(() => setHeld({ key: latest.current.key, ids: [] }), [])

  // Read during render by the list, so it follows the set (not a ref that
  // only updates after the commit).
  const selectedIds = useMemo(() => new Set(selected), [selected])
  const isSelected = useCallback((id: string) => selectedIds.has(id), [selectedIds])

  return {
    selected,
    selectedIds,
    selecting: selected.length > 0,
    isSelected,
    onChange,
    select,
    toggle,
    clear,
  }
}

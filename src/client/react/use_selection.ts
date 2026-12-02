import { useCallback, useMemo, useRef, useState } from 'react'

import { toggleSelected } from '../ui/inbox_header.js'
import { useNotifications } from './use_notifications.js'

/** The items a user selected in one view, for the checkboxes of the list and the `SelectionBar`. */
export interface Selection {
  /** The selected ids, in the order they were selected; only items the view lists. */
  selected: string[]
  /** Whether anything is selected: put `data-inbox-selecting` on the list then. */
  selecting: boolean
  isSelected(id: string): boolean
  /** Replaces the selection (the bar's `onChange`); ids the view does not list are dropped. */
  onChange(next: Iterable<string>): void
  /** An item's checkbox changed: a checked item moves to the end, an unchecked one leaves. */
  toggle(id: string, checked: boolean): void
  clear(): void
}

/** Which list the view shows; a change starts a new, empty selection. */
const scopeKey = (s: { filter: string; tab: string | null; category: string | null }) =>
  JSON.stringify([s.filter, s.tab, s.category])

/**
 * The selection of a view's items. It keeps only what the view lists, so an
 * item that leaves (deleted, archived out of the list, moved by another
 * tab) leaves the selection; it empties when the view's filter, tab or
 * category changes, and when the app turns `selectable` off. The bar clears
 * it after a batch through `onChange([])`.
 */
export function useSelection(view?: string): Selection {
  const state = useNotifications({ view })
  const key = scopeKey(state)
  const listed = useMemo(() => new Set(state.items.map((item) => item.id)), [state.items])
  const [held, setHeld] = useState<{ key: string; ids: string[] }>(() => ({ key, ids: [] }))

  // Pruned while rendering (React re-renders at once), so no frame shows a
  // selection of items that are gone or of another list.
  const valid = state.selectable && held.key === key
  const pruned = valid ? held.ids.filter((id) => listed.has(id)) : []
  if (held.key !== key || pruned.length !== held.ids.length) {
    setHeld({ key, ids: pruned })
  }

  // The callbacks read the latest render, so they keep their identity.
  const latest = useRef({ key, listed, selectable: state.selectable })
  latest.current = { key, listed, selectable: state.selectable }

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
  const clear = useCallback(() => setHeld({ key: latest.current.key, ids: [] }), [])

  const selected = pruned.length === held.ids.length && valid ? held.ids : pruned
  return {
    selected,
    selecting: selected.length > 0,
    isSelected: (id) => selected.includes(id),
    onChange,
    toggle,
    clear,
  }
}

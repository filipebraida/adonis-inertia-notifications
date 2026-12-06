// Pure functions for the selection of a view's items (checkboxes and `SelectionBar`).
import { toggleSelected } from './inbox_header.js'

/** Which list the view shows; a change starts a new, empty selection. */
export function selectionScopeKey(scope: {
  filter: string
  tab: string | null
  category: string | null
}): string {
  return JSON.stringify([scope.filter, scope.tab, scope.category])
}

/**
 * The selection held for the list shown now (`key`): only listed ids,
 * nothing after a scope change or while not `selectable`. Returns `held`
 * itself when nothing changes; an emptied selection gets a fresh array.
 */
export function pruneSelection(
  held: { key: string; ids: readonly string[] },
  key: string,
  listed: ReadonlySet<string>,
  selectable: boolean
): { key: string; ids: readonly string[] } {
  const valid = selectable && held.key === key
  const pruned = valid ? held.ids.filter((id) => listed.has(id)) : []
  const unchanged = valid && pruned.length === held.ids.length
  if (!unchanged && (held.key !== key || held.ids.length > 0)) return { key, ids: pruned }
  return held
}

/**
 * An item's checkbox changed: a checked item moves to the end of `base`, an
 * unchecked one leaves; only listed ids stay, none while not `selectable`.
 */
export function toggledSelection(
  base: readonly string[],
  id: string,
  checked: boolean,
  listed: ReadonlySet<string>,
  selectable: boolean
): string[] {
  const next = selectable ? toggleSelected(base, id, checked) : []
  return next.filter((other) => listed.has(other))
}

/** A new selection (the bar's `onChange`): each listed id once, none while not `selectable`. */
export function replacedSelection(
  next: Iterable<string>,
  listed: ReadonlySet<string>,
  selectable: boolean
): string[] {
  return selectable ? [...new Set(next)].filter((id) => listed.has(id)) : []
}

/** An item's checkbox changed: builds on the held ids only while they belong to the list shown (`key`). */
export function toggledHeldSelection(
  held: { key: string; ids: readonly string[] },
  key: string,
  id: string,
  checked: boolean,
  listed: ReadonlySet<string>,
  selectable: boolean
): { key: string; ids: string[] } {
  const base = held.key === key ? held.ids : []
  return { key, ids: toggledSelection(base, id, checked, listed, selectable) }
}

/** Nothing selected in the list shown now (`key`). */
export function clearedSelection(key: string): { key: string; ids: string[] } {
  return { key, ids: [] }
}

// The selection model of a view's items (the list's checkboxes and the
// `SelectionBar`), as pure functions a framework layer keeps state with.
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
 * The selection held for the list the view shows now (`key`): only ids the
 * view lists, nothing after a scope change or while the app turns
 * `selectable` off. `held` itself comes back when nothing changes, so a
 * framework layer stores the result only when it is a new object. An
 * emptied selection gets an array of its own: no array is shared between
 * selections (or between server requests), so changing one changes no other.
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

/**
 * An item's checkbox changed, on the held selection: it builds on the held
 * ids while they are of the list shown now (`key`), else on nothing.
 */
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

// The selection model of a view's items (the list's checkboxes and the
// `SelectionBar`), as pure functions a framework layer keeps state with.
import { toggleSelected } from './inbox_header.js'

/** One empty selection, so an empty one keeps its identity. */
const NONE: readonly string[] = []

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
 * framework layer stores the result only when it is a new object.
 */
export function pruneSelection(
  held: { key: string; ids: readonly string[] },
  key: string,
  listed: ReadonlySet<string>,
  selectable: boolean
): { key: string; ids: readonly string[] } {
  const valid = selectable && held.key === key
  const pruned = valid ? held.ids.filter((id) => listed.has(id)) : NONE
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

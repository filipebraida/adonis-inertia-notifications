import { computed, shallowRef, watch, type MaybeRefOrGetter, type Ref } from 'vue'

import type { InboxItem } from '../../wire.js'
import type { InboxViewInitial } from '../core/inbox_store.js'
import {
  clearedSelection,
  pruneSelection,
  replacedSelection,
  selectionScopeKey,
  toggledHeldSelection,
} from '../ui/selection.js'
import { useNotifications } from './use_notifications.js'
import { inSetup } from './use_store.js'

/** The items a user selected in one view, for the checkboxes of the list and the `SelectionBar`. */
export interface Selection {
  /**
   * The selected ids, in the order they were selected; only items the view
   * lists. Writable for `v-model:selected="selected"` on the `SelectionBar`:
   * a write replaces the selection as `onChange` does (ids the view does
   * not list are dropped).
   */
  selected: Ref<readonly string[]>
  /** The same ids as a set; a new set only when the selection changes. */
  selectedIds: Readonly<Ref<ReadonlySet<string>>>
  /** Whether anything is selected: put `data-inbox-selecting` on the list then. */
  selecting: Readonly<Ref<boolean>>
  /** Whether an item is selected (reactive when read while rendering). */
  isSelected(id: string): boolean
  /** Replaces the selection (`v-model:selected` of the bar); ids the view does not list are dropped. */
  onChange(next: Iterable<string>): void
  /** An item's checkbox changed, with `NotificationItem`'s `select` event arguments. */
  select(selected: boolean, item: InboxItem): void
  /** The same by id (`ItemGroup`'s `select` event): a checked item moves to the end, an unchecked one leaves. */
  toggle(id: string, checked: boolean): void
  clear(): void
}

/**
 * The selection of a view's items. It keeps only what the view lists, so an
 * item that leaves (deleted, archived out of the list, moved by another
 * tab) leaves the selection; it empties when the view's filter, tab or
 * category changes, and when the app turns `selectable` off. `initial` is
 * the view's (`useNotifications`), for a list rendered on the server.
 */
export function useSelection(
  view?: MaybeRefOrGetter<string | undefined>,
  opts: { initial?: MaybeRefOrGetter<InboxViewInitial | undefined> } = {}
): Selection {
  inSetup('useSelection')
  // `opts.initial` read when the view starts, not now: a getter follows the page.
  const state = useNotifications({
    view,
    get initial() {
      return opts.initial
    },
  })
  const key = computed(() =>
    selectionScopeKey({
      filter: state.filter.value,
      tab: state.tab.value,
      category: state.category.value,
    })
  )
  const listed = computed(() => new Set(state.items.value.map((item) => item.id)))
  const held = shallowRef<{ key: string; ids: readonly string[] }>({ key: key.value, ids: [] })
  // Pruned as it is read, so no render shows a selection of items that are
  // gone or of another list; kept once pruned, so a scope that comes back
  // does not bring its old selection back.
  const pruned = computed(() =>
    pruneSelection(held.value, key.value, listed.value, state.selectable.value)
  )
  watch(
    pruned,
    (next) => {
      if (next !== held.value) held.value = next
    },
    { flush: 'sync' }
  )
  const onChange = (next: Iterable<string>) => {
    held.value = {
      key: key.value,
      ids: replacedSelection(next, listed.value, state.selectable.value),
    }
  }
  const selected = computed<readonly string[]>({
    get: () => pruned.value.ids,
    set: onChange,
  })
  const selectedIds = computed<ReadonlySet<string>>(() => new Set(selected.value))

  const toggle = (id: string, checked: boolean) => {
    held.value = toggledHeldSelection(
      pruned.value,
      key.value,
      id,
      checked,
      listed.value,
      state.selectable.value
    )
  }
  return {
    selected,
    selectedIds,
    selecting: computed(() => selected.value.length > 0),
    isSelected: (id) => selectedIds.value.has(id),
    onChange,
    select: (checked, item) => toggle(item.id, checked),
    toggle,
    clear: () => (held.value = clearedSelection(key.value)),
  }
}

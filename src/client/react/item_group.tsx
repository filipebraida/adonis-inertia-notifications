// Adapted from inertiaui/notifications (react/src/ItemGroup.tsx), MIT, © Protone Media B.V.
import { memo, useCallback, useId, useState, type ReactNode, type Ref } from 'react'

import type { InboxItem } from '../../wire.js'
import { itemLabel, type InboxGroup } from '../ui/inbox_item.js'
import * as styles from './classes.js'
import { NotificationItem, type NotificationItemProps } from './notification_item.js'

export interface ItemGroupProps extends Omit<
  NotificationItemProps,
  'item' | 'selected' | 'onSelect'
> {
  /**
   * An item and the others of its group, from `groupItems(items)`. Memoize
   * that call (`useMemo(() => groupItems(items), [items])`): each call
   * builds new groups, which would render every group again.
   */
  group: InboxGroup
  /**
   * The ids of the selected items (with `selectable`): `useSelection().selectedIds`,
   * a set whose identity changes only with the selection.
   */
  selectedIds?: ReadonlySet<string>
  /**
   * Called when the user checks or unchecks one of the group's items. Keep
   * it stable (`useCallback`): the items are memoized.
   */
  onSelect?: (id: string, selected: boolean) => void
  /**
   * Replaces each item's content. Keep it stable.
   * Receives the item, the current time and
   * the props of the built-in item, so it may fall back to
   * `<NotificationItem {...props} />`.
   */
  renderItem?: (item: InboxItem, now: number, props: NotificationItemProps) => ReactNode
  /**
   * A ref for each item's list element, such as one that hands it to the
   * seen tracker. Return the same callback for an id across renders, or
   * React detaches and re-attaches it every time.
   */
  itemRef?: (item: InboxItem) => Ref<HTMLLIElement> | undefined
}

/**
 * A list item of the notification center (`<li>`, to place in a list):
 * an item, and the other items of its group behind a "Show N more" toggle.
 * Each list item is focusable (`[data-inbox-item][data-inbox-id]`) for the
 * list's keyboard shortcuts.
 *
 * Memoized like `NotificationItem`; the items inside get one stable
 * `onSelect`, so selecting an item renders only that item again.
 */
export const ItemGroup = memo(function ItemGroupComponent({
  group,
  selectedIds,
  onSelect,
  renderItem,
  itemRef,
  ...shared
}: ItemGroupProps) {
  const [expanded, setExpanded] = useState(false)
  const id = useId()
  // One callback for every item (the item says which one), so the memoized
  // items keep their props while the selection changes elsewhere.
  const select = useCallback(
    (value: boolean, item: InboxItem) => onSelect?.(item.id, value),
    [onSelect]
  )

  // A group whose other items all left starts collapsed when the next one arrives.
  if (expanded && group.others.length === 0) setExpanded(false)

  const entry = (item: InboxItem, children?: ReactNode) => {
    // The built-in item's props, which a custom item receives too.
    const props: NotificationItemProps = {
      ...shared,
      item,
      selected: selectedIds?.has(item.id) ?? false,
      onSelect: onSelect ? select : undefined,
    }
    return (
      <li
        key={item.id}
        ref={itemRef?.(item)}
        tabIndex={0}
        data-inbox-item=""
        data-inbox-id={item.id}
        data-read={String(item.readAt !== null)}
        data-seen={String(item.seenAt !== null)}
        data-archived={String(item.archivedAt !== null)}
        className={styles.listItemClass}
      >
        {renderItem ? renderItem(item, shared.now, props) : <NotificationItem {...props} />}
        {children}
      </li>
    )
  }

  return entry(
    group.item,
    group.others.length > 0 && (
      <>
        <button
          type="button"
          data-inbox-group-toggle=""
          aria-expanded={expanded}
          aria-controls={expanded ? id : undefined}
          className={styles.groupToggleClass}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded
            ? itemLabel(shared.labels, 'showLess')
            : itemLabel(shared.labels, 'showMore', { count: group.others.length })}
        </button>
        {expanded && (
          <ul id={id} role="list" className={styles.groupListClass}>
            {group.others.map((other) => entry(other))}
          </ul>
        )}
      </>
    )
  )
})

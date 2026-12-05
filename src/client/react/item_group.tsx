// Adapted from inertiaui/notifications (react/src/ItemGroup.tsx, js/notificationCenter.ts clickTarget), MIT, © Protone Media B.V.
import {
  memo,
  useCallback,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react'

import type { InboxItem } from '../../wire.js'
import { ITEM_LABEL_KEYS, itemLabel, type InboxGroup } from '../ui/inbox_item.js'
import * as styles from '../ui/classes.js'
import { sharedActionsOf } from '../core/bound_actions.js'
import { resolveClientStores, type ClientStores } from '../core/client_stores.js'
import { NotificationItem, type NotificationItemProps } from './notification_item.js'
import { useLabels, useLocale } from './notifications_provider.js'

/** A link or an action of a custom item (`renderItem`), which the list handles. */
const CUSTOM_CONTROL = '[data-inbox-link], [data-inbox-action]'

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
   *
   * Custom markup needs no click handlers of its own for the two things an
   * item does: mark its link `data-inbox-link` (an `<a href>`; a click opens
   * the item: marks it read and visits its url through Inertia, modified
   * clicks left to the browser) and each action `data-inbox-action="<index>"`
   * (a click runs that action of `item.actions`, with its lock and its
   * result). `onItemClick` and `onAction` hear those clicks first and may
   * `preventDefault()` them. A handler of yours that already handled the
   * click (`open(item, event)` prevents the default) is not doubled.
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
  ...given
}: ItemGroupProps) {
  const [expanded, setExpanded] = useState(false)
  const id = useId()
  // The group's own texts, then the provider's, then the global translations.
  const labels = useLabels(given.labels, ITEM_LABEL_KEYS)
  const locale = useLocale(given.locale)
  const shared =
    labels === given.labels && locale === given.locale ? given : { ...given, labels, locale }
  const held = useRef<ClientStores | null>(null)
  const stores = (held.current = resolveClientStores(held.current))

  // The reference handles the clicks of custom items in one place, by
  // attribute (js/notificationCenter.ts `clickTarget`): here, on the row,
  // for the panel and the list page alike. The app's listeners hear the
  // click on its way down (capture), before the item's own handlers...
  const { onItemClick, onAction } = given
  const customControl = (event: MouseEvent<HTMLLIElement>) => {
    const target = event.target instanceof Element ? event.target : null
    const control = target?.closest(CUSTOM_CONTROL) ?? null
    // Not a control, one of another row (a group's inner rows are rows
    // too), or the built-in item's, which handles its own clicks.
    if (!control || control.closest('[data-inbox-item]') !== event.currentTarget) return null
    if (control.closest('[data-inbox-builtin]')) return null
    return control
  }
  const actionIndex = (control: Element, item: InboxItem): number | null => {
    const value = control.getAttribute('data-inbox-action')
    if (value === null || value === '') return null
    const index = Number(value)
    return Number.isInteger(index) && item.actions[index] !== undefined ? index : null
  }
  const onCustomClickCapture = (item: InboxItem) => (event: MouseEvent<HTMLLIElement>) => {
    const control = customControl(event)
    if (!control) return
    if (!control.hasAttribute('data-inbox-action')) return onItemClick?.(item, event)
    const index = actionIndex(control, item)
    if (index === null) return
    // While an action of the item runs, the click is swallowed before the
    // app's handler hears of it, as on the built-in item.
    if (item.id in stores.inbox.store.getSnapshot().pendingActions) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    onAction?.(item, index, event)
  }
  // ...and what is left unprevented on its way back up is opened or run.
  const onCustomClick = (item: InboxItem) => (event: MouseEvent<HTMLLIElement>) => {
    const control = customControl(event)
    if (!control || event.defaultPrevented) return
    const actions = sharedActionsOf(stores)
    if (!control.hasAttribute('data-inbox-action')) return actions.open(item, event.nativeEvent)
    const index = actionIndex(control, item)
    // Synchronously, within the click: a new tab opened later would be blocked.
    if (index !== null) void actions.runItemAction(item, index, event)
  }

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
        // An announcement's row, for styling (Stage 7); absent on a notification.
        data-announcement={item.announcement === true ? 'true' : undefined}
        className={styles.listItemClass}
        onClickCapture={renderItem ? onCustomClickCapture(item) : undefined}
        onClick={renderItem ? onCustomClick(item) : undefined}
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

// Adapted from inertiaui/notifications (react/src/ItemGroup.tsx, js/notificationCenter.ts
// clickTarget), MIT, © Protone Media B.V.
import {
  memo,
  useCallback,
  useId,
  useState,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react'

import type { InboxItem } from '../../wire.js'
import { ITEM_LABEL_KEYS, itemLabel, type InboxGroup } from '../ui/inbox_item.js'
import * as styles from '../ui/classes.js'
import { sharedActionsOf } from '../core/bound_actions.js'
import { inertInbox } from '../core/inert/inbox.js'
import { inbox as startInbox } from '../parts/inbox.js'
import { useClientBindings, useClientPart } from './use_part.js'
import { rootProps, useMergedRef, type RootAttributes } from './root_props.js'
import { NotificationItem, type NotificationItemProps } from './notification_item.js'
import { useLabels, useLocale } from './notifications_provider.js'

/** A link or an action of a custom item (`renderItem`), which the list handles. */
const CUSTOM_CONTROL = '[data-inbox-link], [data-inbox-action]'

export interface ItemGroupProps
  extends
    Omit<
      NotificationItemProps,
      'item' | 'selected' | 'onSelect' | keyof RootAttributes<HTMLDivElement>
    >,
    RootAttributes<HTMLLIElement, 'onSelect' | 'itemRef'> {
  /** An item and the others of its group, from `groupItems(items)`. Memoize that call, or every group renders again. */
  group: InboxGroup
  /** The ids of the selected items (with `selectable`): `useSelection().selectedIds`. */
  selectedIds?: ReadonlySet<string>
  /** Called when the user checks or unchecks one of the group's items. Keep it stable: the items are memoized. */
  onSelect?: (id: string, selected: boolean) => void
  /**
   * Replaces each item's content. Keep it stable. It receives the item, the
   * current time and the props of the built-in item, so it may fall back to
   * `<NotificationItem {...props} />`.
   *
   * Custom markup needs no click handlers: mark the link `data-inbox-link`
   * (an `<a href>`; a click marks the item read and visits its url) and each
   * action `data-inbox-action="<index>"` (a click runs that action of
   * `item.actions`). `onItemClick` and `onAction` hear those clicks first
   * and may `preventDefault()` them.
   */
  renderItem?: (item: InboxItem, now: number, props: NotificationItemProps) => ReactNode
  /**
   * A ref for each item's list element, such as one that hands it to the
   * seen tracker. Return the same callback for an id across renders.
   */
  itemRef?: (item: InboxItem) => Ref<HTMLLIElement> | undefined
}

/**
 * A list item (`<li>`) of the notification center: an item, and the other
 * items of its group behind a "Show N more" toggle. It is focusable
 * (`[data-inbox-item][data-inbox-id]`) for the list's keyboard shortcuts.
 * Memoized like `NotificationItem`.
 */
export const ItemGroup = memo(function ItemGroupComponent({
  group,
  selectedIds,
  onSelect,
  renderItem,
  itemRef,
  now,
  locale: localeProp,
  allowedActions,
  filter,
  snooze,
  selectable,
  onItemClick,
  onAction,
  labels: labelsProp,
  classes,
  icons,
  iconResolver,
  ref,
  ...attributes
}: ItemGroupProps) {
  const [expanded, setExpanded] = useState(false)
  const id = useId()
  const labels = useLabels(labelsProp, ITEM_LABEL_KEYS)
  const locale = useLocale(localeProp)
  // What every item gets, the item's own props only.
  const shared = {
    now,
    locale,
    allowedActions,
    filter,
    snooze,
    selectable,
    onItemClick,
    onAction,
    labels,
    classes,
    icons,
    iconResolver,
  }
  const inbox = useClientPart('inbox', 'ItemGroup', inertInbox, startInbox)
  const bindings = useClientBindings()

  // Custom items are handled on the row, by attribute. The app's listeners
  // hear the click on its way down (capture) and may prevent it...
  const customControl = (event: MouseEvent<HTMLLIElement>) => {
    const target = event.target instanceof Element ? event.target : null
    const control = target?.closest(CUSTOM_CONTROL) ?? null
    // Not a control, one of another row (inner rows of a group), or the
    // built-in item's.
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
    if (!control.hasAttribute('data-inbox-action')) return onItemClick?.(event, item)
    const index = actionIndex(control, item)
    if (index === null) return
    // While an action of the item runs, swallow the click, as the built-in item does.
    if (item.id in inbox.store.getSnapshot().pendingActions) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    onAction?.(event, item, index)
  }
  // ...and what is left unprevented on its way back up is opened or run.
  const onCustomClick = (item: InboxItem) => (event: MouseEvent<HTMLLIElement>) => {
    const control = customControl(event)
    if (!control || event.defaultPrevented) return
    const actions = sharedActionsOf(inbox, bindings)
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

  // The app's attributes and ref go on the group's own row only.
  const rowRef = useMergedRef(ref, itemRef?.(group.item))
  const entry = (item: InboxItem, children?: ReactNode, row?: boolean) => {
    // The built-in item's props, which a custom item receives too.
    const props: NotificationItemProps = {
      ...shared,
      item,
      selected: selectedIds?.has(item.id) ?? false,
      onSelect: onSelect ? select : undefined,
    }
    const liProps = {
      'ref': row ? rowRef : itemRef?.(item),
      'tabIndex': 0,
      'data-inbox-item': '',
      'data-inbox-id': item.id,
      'data-read': String(item.readAt !== null),
      'data-seen': String(item.seenAt !== null),
      'data-archived': String(item.archivedAt !== null),
      // An announcement's row, for styling; absent on a notification.
      'data-announcement': item.announcement === true ? 'true' : undefined,
      'className': styles.listItemClass,
      'onClickCapture': renderItem ? onCustomClickCapture(item) : undefined,
      'onClick': renderItem ? onCustomClick(item) : undefined,
    }
    return (
      <li key={item.id} {...(row ? rootProps(attributes, liProps) : liProps)}>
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
    ),
    true
  )
})

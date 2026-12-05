// Adapted from inertiaui/notifications (vue/src/ItemGroup.vue, js/notificationCenter.ts clickTarget), MIT, © Protone Media B.V.
// The twin of `react/item_group.tsx`: the same `<li>` rows and group toggle;
// the `item` slot in place of `renderItem`.
import {
  defineComponent,
  h,
  ref,
  useId,
  watch,
  type PropType,
  type SlotsType,
  type VNode,
  type VNodeChild,
  type VNodeRef,
} from 'vue'

import type { InboxItem } from '../../wire.js'
import * as styles from '../ui/classes.js'
import { ITEM_LABEL_KEYS, itemLabel, type InboxGroup } from '../ui/inbox_item.js'
import {
  NotificationItem,
  itemPropsOptions,
  type NotificationItemProps,
} from './notification_item.js'
import { useLabels, useLocale } from './provider.js'
import { useClient } from './use_store.js'

/** A link or an action of a custom item (the `item` slot), which the list handles. */
const CUSTOM_CONTROL = '[data-inbox-link], [data-inbox-action]'

export interface ItemGroupProps extends Omit<
  NotificationItemProps,
  'item' | 'selected' | 'onSelect'
> {
  /**
   * An item and the others of its group, from `groupItems(items)`. Keep the
   * result in a `computed`: each call builds new groups, which would render
   * every group again.
   */
  group: InboxGroup
  /**
   * The ids of the selected items (with `selectable`): `useSelection().selectedIds`,
   * a set whose identity changes only with the selection.
   */
  selectedIds?: ReadonlySet<string>
  /**
   * A function ref for each item's list element, such as one that hands it
   * to the seen tracker. Return the same function for an id across renders,
   * or Vue detaches and re-attaches it every time.
   */
  itemRef?: (item: InboxItem) => ((el: Element | null) => void) | undefined
  /**
   * The listener of the `select` event (`@select`), as `h()` takes it: the
   * user checked or unchecked one of the group's items.
   */
  onSelect?: (id: string, selected: boolean) => void
  /**
   * `@select.once`, as the template compiler names it: heard on the first
   * selection only, as an emitted event's `.once` would be.
   */
  onSelectOnce?: (id: string, selected: boolean) => void
}

/** What the `item` slot receives: the item, the current time and the built-in item's props. */
export interface ItemSlotProps {
  item: InboxItem
  now: number
  /** The props of the built-in item: `h(NotificationItem, props)` falls back to it. */
  props: NotificationItemProps
}

/**
 * A list item of the notification center (`<li>`, to place in a list): an
 * item, and the other items of its group behind a "Show N more" toggle. Each
 * list item is focusable (`[data-inbox-item][data-inbox-id]`) for the list's
 * keyboard shortcuts.
 *
 * The `item` slot replaces each item's content. Custom markup needs no click
 * handlers of its own for the two things an item does: mark its link
 * `data-inbox-link` (an `<a href>`; a click opens the item) and each action
 * `data-inbox-action="<index>"` (a click runs that action of `item.actions`,
 * with its lock and its result). The `item-click` and `action` events hear
 * those clicks first and may `preventDefault()` them.
 */
export const ItemGroup = defineComponent({
  name: 'ItemGroup',
  props: {
    group: { type: Object as PropType<InboxGroup>, required: true },
    selectedIds: { type: Object as PropType<ReadonlySet<string>>, default: undefined },
    itemRef: {
      type: Function as PropType<(item: InboxItem) => ((el: Element | null) => void) | undefined>,
      default: undefined,
    },
    ...itemPropsOptions,
    /**
     * The `select` listener (`@select`), declared as a prop so that a
     * listener that alone comes or goes renders the group again: the item
     * slot's `props.onSelect` is set exactly while the app listens.
     */
    onSelect: {
      type: Function as PropType<(id: string, selected: boolean) => void>,
      default: undefined,
    },
    /** `@select.once` (the compiler's `onSelectOnce`): declared too, or it would fall through to the row. */
    onSelectOnce: {
      type: Function as PropType<(id: string, selected: boolean) => void>,
      default: undefined,
    },
  },
  emits: {
    itemClick: (_event: MouseEvent, _item: InboxItem) => true,
    action: (_event: MouseEvent, _item: InboxItem, _index: number) => true,
  },
  slots: Object as SlotsType<{ item?: (props: ItemSlotProps) => VNode[] }>,
  setup(props, { emit, slots }) {
    // `.once` as Vue's `emit` keeps it: per instance, for good. As there, the
    // listener stays (the items keep their `select` listener at every
    // render); only the call happens once.
    let selectedOnce = false
    const listensToSelect = () =>
      typeof props.onSelect === 'function' || typeof props.onSelectOnce === 'function'
    const expanded = ref(false)
    const id = useId()
    const client = useClient()
    // The group's own texts, then the provider's, then the global translations.
    const labels = useLabels(() => props.labels, ITEM_LABEL_KEYS)
    const locale = useLocale(() => props.locale)

    // A group whose other items all left starts collapsed when the next one arrives.
    watch(
      () => props.group.others.length === 0,
      (alone) => {
        if (alone) expanded.value = false
      }
    )

    // The reference handles the clicks of custom items in one place, by
    // attribute: here, on the row. The app's listeners hear the click on its
    // way down (capture), before the item's own handlers...
    const customControl = (event: MouseEvent): Element | null => {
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
    const onCustomClickCapture = (item: InboxItem) => (event: MouseEvent) => {
      const control = customControl(event)
      if (!control) return
      if (!control.hasAttribute('data-inbox-action')) return emit('itemClick', event, item)
      const index = actionIndex(control, item)
      if (index === null) return
      // While an action of the item runs, the click is swallowed before the
      // app's listener hears of it, as on the built-in item.
      if (item.id in client.stores.value.inbox.store.getSnapshot().pendingActions) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      emit('action', event, item, index)
    }
    // ...and what is left unprevented on its way back up is opened or run.
    const onCustomClick = (item: InboxItem) => (event: MouseEvent) => {
      const control = customControl(event)
      if (!control || event.defaultPrevented) return
      if (!control.hasAttribute('data-inbox-action')) return client.shared.open(item, event)
      const index = actionIndex(control, item)
      // Synchronously, within the click: a new tab opened later would be blocked.
      if (index !== null) void client.shared.runItemAction(item, index, event)
    }

    // One listener for every item (the item says which one).
    const select = (value: boolean, item: InboxItem) => {
      props.onSelect?.(item.id, value)
      if (props.onSelectOnce && !selectedOnce) {
        selectedOnce = true
        props.onSelectOnce(item.id, value)
      }
    }
    const itemClick = (event: MouseEvent, item: InboxItem) => emit('itemClick', event, item)
    const action = (event: MouseEvent, item: InboxItem, index: number) =>
      emit('action', event, item, index)

    return () => {
      const custom = slots.item
      const entry = (item: InboxItem, children: VNodeChild[] = []) => {
        // The built-in item's props, which a custom item receives too.
        const itemProps: NotificationItemProps = {
          item,
          now: props.now,
          locale: locale.value,
          allowedActions: props.allowedActions,
          filter: props.filter,
          snooze: props.snooze,
          selectable: props.selectable,
          selected: props.selectedIds?.has(item.id) ?? false,
          labels: labels.value,
          classes: props.classes,
          icons: props.icons,
          iconResolver: props.iconResolver,
          // As React's `onSelect ? select : undefined`: only while the app listens.
          onSelect: listensToSelect() ? select : undefined,
          onItemClick: itemClick,
          onAction: action,
        }
        return h(
          'li',
          {
            'key': item.id,
            'ref': props.itemRef?.(item) as VNodeRef | undefined,
            'tabindex': 0,
            'data-inbox-item': '',
            'data-inbox-id': item.id,
            'data-read': String(item.readAt !== null),
            'data-seen': String(item.seenAt !== null),
            'data-archived': String(item.archivedAt !== null),
            // An announcement's row, for styling (Stage 7); absent on a notification.
            'data-announcement': item.announcement === true ? 'true' : undefined,
            'class': styles.listItemClass,
            'onClickCapture': custom ? onCustomClickCapture(item) : undefined,
            'onClick': custom ? onCustomClick(item) : undefined,
          },
          [
            custom
              ? custom({ item, now: props.now, props: itemProps })
              : h(NotificationItem, itemProps),
            ...children,
          ]
        )
      }

      const others = props.group.others
      if (others.length === 0) return entry(props.group.item)
      const toggle = h(
        'button',
        {
          'type': 'button',
          'data-inbox-group-toggle': '',
          'aria-expanded': String(expanded.value),
          'aria-controls': expanded.value ? id : undefined,
          'class': styles.groupToggleClass,
          'onClick': () => (expanded.value = !expanded.value),
        },
        expanded.value
          ? itemLabel(labels.value, 'showLess')
          : itemLabel(labels.value, 'showMore', { count: others.length })
      )
      const list = expanded.value
        ? [
            h(
              'ul',
              { id, role: 'list', class: styles.groupListClass },
              others.map((other) => entry(other))
            ),
          ]
        : []
      return entry(props.group.item, [toggle, ...list])
    }
  },
})

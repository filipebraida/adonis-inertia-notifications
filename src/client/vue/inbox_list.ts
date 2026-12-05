// Adapted from inertiaui/notifications (vue/src/NotificationCenter.vue, vue/src/NotificationList.vue), MIT, © Protone Media B.V.
//
// The twin of `react/inbox_list.tsx`: the list of the notification center,
// shared by the panel and the list page (its states, the items with their
// groups, the "N new" button, the sentinel of the infinite scroll, the
// message of a failed action) and the composables that drive it (one minute
// clock, the seen tracker, the tail verification, the keyboard handlers),
// over the same core. Internal: not exported from the package entry.
import {
  computed,
  defineComponent,
  h,
  watch,
  type ComputedRef,
  type PropType,
  type Ref,
  type SlotsType,
  type VNode,
  type VNodeChild,
  type VNodeRef,
} from 'vue'

import type { InboxItem } from '../../wire.js'
import type { InboxApi, InboxView } from '../core/inbox_store.js'
import type { InboxFilter } from '../core/inbox_reducers.js'
import * as styles from '../ui/classes.js'
import type { NotificationCenterClasses, NotificationListClasses } from '../ui/classes.js'
import { minuteClock, pageVisibility, type ExternalStore } from '../ui/clock.js'
import { cn } from '../ui/cn.js'
import { groupByDay } from '../ui/day_groups.js'
import { groupItems, type InboxItemLabels, type SnoozeOption } from '../ui/inbox_item.js'
import {
  emptyText,
  listKeyCapabilities,
  listKeyHandlers,
  listLabel,
  listState,
  type InboxListLabels,
  type KeyListState,
  type ListKeyHandlers,
} from '../ui/notification_center.js'
import { createSeenTracker, type SeenTracker } from '../ui/seen_tracker.js'
import { createTailVerifier, firstToVerify } from '../ui/tail_verifier.js'
import { ItemGroup, type ItemSlotProps } from './item_group.js'
import { forwardedSlots, Icon, type IconValue, type VueIconResolver } from './parts.js'
import { startsFromServer } from './provider.js'
import type { UseNotifications } from './use_notifications.js'
import type { Selection } from './use_selection.js'
import { useExternalStore } from './use_store.js'

/** What the `empty` slot receives: the scope of the empty list. */
export interface InboxListEmptyProps {
  filter: InboxFilter
  tab: string | null
  category: string | null
}

/** What the `error` slot receives: loading the list failed, or with `more`, its next page. */
export interface InboxListErrorProps {
  more: boolean
  error: Error
  /** Loads again: the first page, or the next one (the rows shown stay). */
  retry(): void
}

/** The slots of the list's parts, in place of React's `renderItem`, `renderEmpty`, `renderLoading`, `renderError`. */
export interface InboxListSlots {
  /** Replaces each item's content; `props` are the built-in item's (`h(NotificationItem, props)`). */
  item?: (props: ItemSlotProps) => VNode[]
  /** Replaces the empty text. */
  empty?: (props: InboxListEmptyProps) => VNode[]
  /** Replaces the spinner while the list loads. */
  loading?: () => VNode[]
  /** Replaces the message and the button shown when loading the list, or its next page, failed. */
  error?: (props: InboxListErrorProps) => VNode[]
}

// ---- a minute clock -----------------------------------------------------

/** The minute clock's time without its timer: what a list reads while inactive. */
const stillClock: ExternalStore<number> = {
  subscribe: () => () => {},
  getSnapshot: minuteClock.getSnapshot,
  getServerSnapshot: minuteClock.getServerSnapshot,
}

/**
 * The current time for the relative times of a list, updated each minute
 * while `active()` (an open panel, a page on screen). Items start no timer.
 * `serverNow()` is the time of a server render and of the browser's
 * hydration of it (a time both agree on, such as the page's `counts.at`):
 * the live clock takes over once mounted.
 */
export function useMinuteClock(
  active: () => boolean,
  serverNow: () => number | undefined = () => undefined
): Readonly<Ref<number>> {
  const server = startsFromServer()
  return useExternalStore(
    () => (active() ? minuteClock : stillClock),
    () => (server ? (serverNow() ?? minuteClock.getServerSnapshot()) : minuteClock.getSnapshot())
  )
}

/**
 * Whether the page is in front, for the minute clock: a hidden tab starts no
 * timer and reads the current time when it shows again. `true` on the
 * server and while hydrating.
 */
export function usePageVisible(): Readonly<Ref<boolean>> {
  const server = startsFromServer()
  return useExternalStore(pageVisibility, () =>
    server ? pageVisibility.getServerSnapshot() : pageVisibility.getSnapshot()
  )
}

// ---- seen tracking ----------------------------------------------------------

/**
 * The items a user saw are marked seen, one by one: a tracker
 * (`createSeenTracker`) rooted at `root()` runs while `active()` (the panel
 * is open) and watches every row. Returns the `itemRef` for `ItemGroup`:
 * one stable function per id.
 *
 * Vue calls a row's function with its element before that element is in
 * the document, and with `null` when the row unmounts (possibly after the
 * same id's new row got its element), so the rows are reconciled once the
 * patch is done (a microtask): every connected row watched once, every
 * other one let go.
 */
export function useSeenTracking(
  inbox: () => InboxApi,
  root: () => Element | null,
  active: () => boolean
): (item: InboxItem) => (el: unknown) => void {
  const elements = new Map<string, Element>()
  const watched = new Map<string, { element: Element; stop: () => void }>()
  const refs = new Map<string, (el: unknown) => void>()
  /** Ids whose ref was last called with `null`: their row unmounted, unless a new one came. */
  const unmounted = new Set<string>()
  let tracker: SeenTracker | null = null
  let queued = false

  const sync = () => {
    queued = false
    for (const [id, element] of elements) {
      // Out of the document is not gone (a page under `<KeepAlive>`, a host
      // taken out with its dialog): only a row whose ref said so leaves.
      if (element.isConnected) unmounted.delete(id)
      else if (unmounted.has(id)) {
        elements.delete(id)
        refs.delete(id)
        unmounted.delete(id)
      }
    }
    for (const [id, entry] of watched) {
      if (tracker && elements.get(id) === entry.element && entry.element.isConnected) continue
      entry.stop()
      watched.delete(id)
    }
    if (!tracker) return
    for (const [id, element] of elements) {
      if (element.isConnected && !watched.has(id)) {
        watched.set(id, { element, stop: tracker.observe(element, id) })
      }
    }
  }
  const schedule = () => {
    if (queued) return
    queued = true
    queueMicrotask(sync)
  }

  watch(
    [active, inbox],
    ([on, api], _previous, onCleanup) => {
      if (!on) return
      const current = createSeenTracker(api, { root: root() })
      tracker = current
      // Rows rendered while the panel was closed are watched from now on.
      sync()
      onCleanup(() => {
        tracker = null
        watched.forEach((entry) => entry.stop())
        watched.clear()
        current.dispose()
      })
    },
    { flush: 'post' }
  )

  return (item) => {
    const id = item.id
    let ref = refs.get(id)
    if (!ref) {
      ref = (el) => {
        if (el instanceof Element) {
          // Called on every patch: the same element changes nothing.
          if (elements.get(id) === el) return
          elements.set(id, el)
        } else {
          unmounted.add(id)
        }
        schedule()
      }
      refs.set(id, ref)
    }
    return ref
  }
}

// ---- tail verification ---------------------------------------------------

/**
 * Verifies the rows below `verifyFrom` (`view.verify()`) once the first of
 * them comes into view, or is above the view already, while `active()`
 * (`createTailVerifier`). Started after the rows rendered; again when the
 * first row to verify or the view changes.
 */
export function useTailVerification(
  view: () => Pick<InboxView, 'verify' | 'store'>,
  verifyFrom: () => string | null,
  items: () => readonly InboxItem[],
  group: () => boolean,
  container: () => Element | null,
  root: () => Element | null,
  active: () => boolean
): void {
  const first = computed(() => firstToVerify(items(), group(), verifyFrom()))
  watch(
    [active, first, view],
    ([on, row, current], _previous, onCleanup) => {
      // The `verifyFrom` of the render that computed `first`.
      const from = verifyFrom()
      if (!on || row === undefined || from === null) return
      onCleanup(
        createTailVerifier({ view: current, first: row, verifyFrom: from, container, root })
      )
    },
    { flush: 'post' }
  )
}

// ---- keyboard -------------------------------------------------------------

/**
 * The handlers of `handleListKeydown` for a list (`listKeyHandlers`): they
 * read the latest state and selection at each key press, and are built
 * again only when what the server allows changes.
 */
export function useListKeyHandlers(
  state: UseNotifications,
  selection: Pick<Selection, 'selectedIds' | 'toggle'>
): ComputedRef<ListKeyHandlers> {
  const keyState: KeyListState = {
    get items() {
      return state.items.value
    },
    get allowedActions() {
      return state.allowedActions.value
    },
    get selectable() {
      return state.selectable.value
    },
    get filter() {
      return state.filter.value
    },
    read: state.read,
    unread: state.unread,
    archive: state.archive,
    unarchive: state.unarchive,
    remove: state.remove,
    open: state.open,
    snooze: state.snooze,
    unsnooze: state.unsnooze,
    mute: state.mute,
    unmute: state.unmute,
  }
  const keySelection = {
    get selectedIds() {
      return selection.selectedIds.value
    },
    toggle: selection.toggle,
  }
  const caps = computed(() => {
    const c = listKeyCapabilities(state.allowedActions.value, state.selectable.value)
    return `${c.read}|${c.archive}|${c.snooze}|${c.select}`
  })
  return computed(() => {
    const [read, archive, snooze, select] = caps.value.split('|').map((flag) => flag === 'true')
    return listKeyHandlers(() => ({ state: keyState, selection: keySelection }), {
      read: read!,
      archive: archive!,
      snooze: snooze!,
      select: select!,
    })
  })
}

// ---- the list -------------------------------------------------------------

/** Texts of the list and its items. */
export type InboxListBodyLabels = InboxItemLabels & InboxListLabels

const NO_CLASSES: NotificationCenterClasses & NotificationListClasses = {}

/**
 * The content of a list's scroller: the "N new" button, then the spinner,
 * the error, the empty text, or the items (with a failed next page's
 * message, or the sentinel). Each state is a direct child of the scroller
 * (`role="status"`, `[data-inbox-error]`, `[data-inbox-empty]`), as the
 * theme expects. Events: `item-click`, `action` (as the items'), and
 * `show-pending` (the "N new" button).
 */
export const InboxListBody = defineComponent({
  name: 'InboxListBody',
  props: {
    /** The view's state and actions (`useNotifications({ view })`). */
    state: { type: Object as PropType<UseNotifications>, required: true },
    selection: { type: Object as PropType<Selection>, required: true },
    now: { type: Number, required: true },
    /** Show the items of a group as one, with a toggle for the others. */
    group: { type: Boolean, required: true },
    locale: { type: String, default: undefined },
    labels: { type: Object as PropType<InboxListBodyLabels>, default: undefined },
    classes: {
      type: Object as PropType<NotificationCenterClasses & NotificationListClasses>,
      default: undefined,
    },
    icons: { type: Object as PropType<Readonly<Record<string, IconValue>>>, default: undefined },
    iconResolver: { type: Function as PropType<VueIconResolver | null>, default: undefined },
    /** The rows' function refs (`useSeenTracking`). */
    itemRef: {
      type: Function as PropType<(item: InboxItem) => ((el: unknown) => void) | undefined>,
      default: undefined,
    },
    /** The function ref of the element the infinite scroll watches, at the end of the list. */
    sentinelRef: { type: Function as PropType<(el: unknown) => void>, required: true },
    /** `scroll` renders the sentinel, `button` a "Load more" button. */
    loadMore: { type: String as PropType<'scroll' | 'button'>, default: 'scroll' },
    /** Splits the items under day headings, in this time zone; `idPrefix` names the headings. */
    byDay: {
      type: Object as PropType<{ timeZone: string; idPrefix: string } | null>,
      default: null,
    },
    /** The list page: the "N new" row sticks below the app's sticky header. */
    sticky: { type: Boolean, default: false },
    /** The snooze times the items offer, in place of the built-in ones. */
    snooze: { type: Function as PropType<(now: Date) => SnoozeOption[]>, default: undefined },
  },
  emits: {
    itemClick: (_event: MouseEvent, _item: InboxItem) => true,
    action: (_event: MouseEvent, _item: InboxItem, _index: number) => true,
    showPending: () => true,
  },
  slots: Object as SlotsType<InboxListSlots>,
  setup(props, { emit, slots }) {
    const groups = computed(() => groupItems(props.state.items.value, props.group))
    const days = computed(() => {
      const timeZone = props.byDay?.timeZone
      if (timeZone === undefined) return null
      return groupByDay(groups.value, (entry) => entry.item.createdAt, {
        now: props.now,
        timeZone,
        locale: props.locale,
        labels: {
          today: listLabel(props.labels, 'today'),
          yesterday: listLabel(props.labels, 'yesterday'),
        },
      })
    })
    const itemClick = (event: MouseEvent, item: InboxItem) => emit('itemClick', event, item)
    const action = (event: MouseEvent, item: InboxItem, index: number) =>
      emit('action', event, item, index)
    // The item slot handed to each group: the same while the app's is.
    const forwardItem = forwardedSlots()

    return () => {
      const state = props.state
      const selection = props.selection
      const labels = props.labels
      const classes = props.classes ?? NO_CLASSES
      const icons = props.icons
      const resolver = props.iconResolver
      const icon = (name: string, className: string) =>
        h(Icon, { name, context: 'inbox', icons, resolver, className })
      const list = listState({
        loaded: state.loaded.value,
        loading: state.loading.value,
        error: state.error.value,
        moreFailed: state.moreFailed.value,
        items: state.items.value,
      })

      const errorBlock = (more: boolean, error: Error, retry: () => void): VNodeChild[] =>
        slots.error
          ? slots.error({ more, error, retry })
          : [
              h('p', { role: 'alert' }, listLabel(labels, 'error')),
              h(
                'button',
                {
                  'type': 'button',
                  'data-inbox-retry': '',
                  'class': styles.itemSecondaryActionClass,
                  'onClick': retry,
                },
                listLabel(labels, 'retry')
              ),
            ]

      const content: VNodeChild[] = []
      if (list === 'loading') {
        content.push(
          h(
            'div',
            { role: 'status', class: styles.stateClass },
            slots.loading
              ? slots.loading()
              : [
                  icon('spinner', styles.stateSpinnerClass),
                  h('span', { class: styles.srOnlyClass }, listLabel(labels, 'loading')),
                ]
          )
        )
      } else if (list === 'error') {
        content.push(
          h(
            'div',
            { 'data-inbox-error': '', 'class': styles.stateClass },
            errorBlock(false, state.error.value!, () => void state.load())
          )
        )
      } else if (list === 'empty') {
        content.push(
          h(
            'div',
            { 'data-inbox-empty': '', 'class': styles.stateClass },
            slots.empty
              ? slots.empty({
                  filter: state.filter.value,
                  tab: state.tab.value,
                  category: state.category.value,
                })
              : [
                  icon('empty', styles.stateIconClass),
                  h('p', emptyText(state.filter.value, labels)),
                ]
          )
        )
      } else {
        // A failed next page keeps the rows, with its own retry of that page.
        const failed = state.moreFailed.value && !state.loading.value ? state.error.value : null
        const selectable = state.selectable.value
        const itemSlots = forwardItem({ item: slots.item })
        const itemGroups = (entries: typeof groups.value) =>
          entries.map((entry) =>
            h(
              ItemGroup,
              {
                key: entry.key,
                group: entry,
                now: props.now,
                locale: props.locale,
                filter: state.filter.value,
                snooze: props.snooze,
                selectable,
                selectedIds: selection.selectedIds.value,
                onSelect: selectable ? selection.toggle : undefined,
                labels,
                classes,
                icons,
                iconResolver: resolver,
                onItemClick: itemClick,
                onAction: action,
                itemRef: props.itemRef,
              },
              itemSlots
            )
          )
        const listProps = {
          'role': 'list',
          'data-inbox-list': '',
          'data-inbox-selecting': selection.selecting.value ? '' : undefined,
          'class': cn(styles.inboxListClass, classes.list),
        }
        const byDay = props.byDay
        if (days.value === null || byDay === null) {
          content.push(h('ul', listProps, itemGroups(groups.value)))
        } else {
          // One list per day, named by its heading: J/K still walk every item.
          for (const day of days.value) {
            const headingId = `${byDay.idPrefix}-${day.key}`
            content.push(
              h('div', { 'key': day.key, 'data-inbox-day': day.key, 'class': classes.day }, [
                h(
                  'h2',
                  {
                    'id': headingId,
                    // The date's text follows the locale, which a server may not share.
                    'data-allow-mismatch': 'text',
                    'class': cn(styles.dayHeadingClass, classes.dayHeading),
                  },
                  day.label
                ),
                h('ul', { ...listProps, 'aria-labelledby': headingId }, itemGroups(day.entries)),
              ])
            )
          }
        }
        if (failed !== null) {
          content.push(
            h(
              'div',
              { 'data-inbox-more-failed': '', 'class': styles.stateClass },
              errorBlock(true, failed, () => void state.loadMore())
            )
          )
        } else if (state.nextCursor.value !== null && props.loadMore === 'button') {
          content.push(
            h('div', { class: styles.loadingMoreClass }, [
              h(
                'button',
                {
                  'type': 'button',
                  'data-inbox-load-more': '',
                  'aria-busy': state.loading.value || undefined,
                  'aria-disabled': state.loading.value || undefined,
                  'class': styles.itemSecondaryActionClass,
                  'onClick': () => void state.loadMore(),
                },
                listLabel(labels, 'loadMore')
              ),
            ])
          )
        } else if (state.nextCursor.value !== null) {
          content.push(
            h(
              'div',
              {
                'ref': props.sentinelRef as VNodeRef,
                'aria-hidden': 'true',
                'data-inbox-sentinel': '',
                'class': styles.loadingMoreClass,
              },
              state.loading.value ? [icon('spinner', styles.spinnerClass)] : []
            )
          )
        }
      }

      const pending = state.pending.value.length
      return [
        h(
          'div',
          {
            'aria-live': 'polite',
            'class': props.sticky ? styles.pagePillRowClass : styles.newPillRowClass,
          },
          pending > 0
            ? [
                h(
                  'button',
                  {
                    'type': 'button',
                    'data-inbox-show-new': '',
                    'class': styles.newPillClass,
                    'onClick': () => emit('showPending'),
                  },
                  listLabel(labels, 'showNew', { count: pending })
                ),
              ]
            : []
        ),
        ...content,
      ]
    }
  },
})

/**
 * The message of a failed action (`actionError`, shared by every list),
 * with a button that clears it (`dismiss`). Nothing while no action failed.
 */
export const ActionErrorBanner = defineComponent({
  name: 'ActionErrorBanner',
  props: {
    error: { type: null as unknown as PropType<Error | null>, default: null },
    labels: { type: Object as PropType<InboxListLabels>, default: undefined },
  },
  emits: { dismiss: () => true },
  setup(props, { emit }) {
    return () =>
      props.error === null
        ? null
        : h(
            'div',
            { 'role': 'alert', 'data-inbox-action-error': '', 'class': styles.actionErrorClass },
            [
              h('span', listLabel(props.labels, 'updateFailed')),
              h(
                'button',
                { type: 'button', class: styles.textButtonClass, onClick: () => emit('dismiss') },
                listLabel(props.labels, 'dismissError')
              ),
            ]
          )
  },
})

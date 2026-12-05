// Adapted from inertiaui/notifications (vue/src/NotificationCenter.vue, react/src/NotificationCenter.tsx), MIT, © Protone Media B.V.
// The twin of `react/notification_center.tsx`: the same bell, panel, markup,
// classes, names, keyboard and focus over the same core (the center's
// controller and session, `ui/notification_center.ts`); slots in place of
// the render props, `v-model:open` in place of `open` + `onOpenChange`, and
// the `item-click` / `action` events in place of `onItemClick` / `onAction`.
import {
  Teleport,
  computed,
  defineComponent,
  h,
  onMounted,
  ref,
  shallowRef,
  useId,
  watch,
  type PropType,
  type SlotsType,
  type VNode,
  type VNodeChild,
} from 'vue'

import type { InboxCounts, InboxItem } from '../../wire.js'
import { actionErrorAnnounced } from '../core/action_error_toasts.js'
import { isModifiedClick } from '../core/toast_store.js'
import * as styles from '../ui/classes.js'
import type { NotificationCenterClasses } from '../ui/classes.js'
import { cn } from '../ui/cn.js'
import {
  inboxTabId,
  type InboxHeaderLabels,
  type InboxScope,
  type InboxTabProps,
  type SelectionBarLabels,
} from '../ui/inbox_header.js'
import type { InboxItemLabels, SnoozeOption } from '../ui/inbox_item.js'
import {
  badgeText,
  bellKind,
  bellLabel,
  CENTER_LABEL_KEYS,
  createCenterSession,
  createNotificationCenterController,
  handleListKeydown,
  keepFocus,
  listLabel,
  supportsPopover,
  type InboxListLabels,
  type Placement,
} from '../ui/notification_center.js'
import { InboxHeader, type InboxHeaderRenderProps } from './inbox_header.js'
import {
  ActionErrorBanner,
  InboxListBody,
  useListKeyHandlers,
  useMinuteClock,
  usePageVisible,
  useSeenTracking,
  useTailVerification,
  type InboxListEmptyProps,
  type InboxListErrorProps,
} from './inbox_list.js'
import type { ItemSlotProps } from './item_group.js'
import { forwardedSlots, Icon, type IconValue, type VueIconResolver } from './parts.js'
import { startsFromServer, useLabels, useLocale } from './provider.js'
import { SelectionBar } from './selection_bar.js'
import { useNotifications } from './use_notifications.js'
import { useSelection } from './use_selection.js'
import { useClient, whileActive } from './use_store.js'

export type {
  InboxListEmptyProps as NotificationCenterEmptyProps,
  InboxListErrorProps as NotificationCenterErrorProps,
} from './inbox_list.js'

/** The view a panel reads unless told otherwise: its own list, paged apart from a list page's. */
const DEFAULT_CENTER_VIEW = 'center'

/**
 * Texts of the notification center, in place of the `inbox_*`
 * translations: the bell's name, the panel's header and list, its items
 * and its selection bar. `{count}` and `{title}` are replaced.
 */
export interface NotificationCenterLabels
  extends InboxItemLabels, InboxHeaderLabels, SelectionBarLabels, InboxListLabels {
  /** The bell's accessible name without new notifications (`inbox_bell`). */
  bell?: InboxListLabels['empty']
  /** With new ones (`inbox_bell_new`); `{count}` is the count as the badge shows it. */
  bellNew?: InboxListLabels['empty']
  /** While notifications are paused (`inbox_bell_paused`); `{label}` is the name above. */
  bellPaused?: InboxListLabels['empty']
}

/** What the `trigger` slot receives: the content of the bell button. */
export interface NotificationCenterTriggerProps {
  open: boolean
  /** The count the badge shows, as chosen with the `count` prop. */
  count: number
  counts: InboxCounts
}

/** What the `badge` slot receives. It renders only while the count is above zero (and `badge` is not `none`). */
export interface NotificationCenterBadgeProps {
  count: number
  /** The count as the built-in badge shows it, such as "99+". */
  text: string
}

/**
 * What the `header` slot receives: everything the header row (the title,
 * "Mark all as read" and the "More actions" menu) needs, plus `close()`.
 * Only that row is replaced: the tabs and the category chips stay below
 * it. Give your heading `:id="titleId"`: it names the panel and its tab list.
 */
export interface NotificationCenterHeaderProps extends InboxHeaderRenderProps {
  close(): void
}

/** What the `footer` slot receives: the bottom of the panel. */
export interface NotificationCenterFooterProps {
  href: string | undefined
  close(): void
}

export interface NotificationCenterProps {
  /**
   * The view the panel reads (its list, tab, pages, held arrivals and seen
   * tracking). Defaults to `center`. Two bells on the same view share all
   * of that on purpose; give each its own view when they must not follow
   * each other, such as a mobile and a desktop header mounted together.
   */
  'view'?: string
  /** The url of the page with every notification: the panel's footer links to it. */
  'href'?: string
  /** What the bell shows when there are notifications: the number, a dot, or nothing. Defaults to `count`. */
  'badge'?: 'count' | 'dot' | 'none'
  /** What the badge counts: those not seen yet (the default), or every unread one. */
  'count'?: 'unseen' | 'unread'
  /** The highest number the badge, the tabs and the chips show; above it, "99+". Defaults to 99. */
  'maxCount'?: number
  /** Show the items with the same `group` key as one, with a toggle for the others. Defaults to true. */
  'group'?: boolean
  /** Where the panel opens next to the bell, such as `bottom-end` (the default). It flips when there is no room. */
  'placement'?: Placement
  /** Opens or closes the panel from elsewhere: `v-model:open` (or a one-way `:open`). */
  'open'?: boolean
  /** Texts, in place of the translations. */
  'labels'?: NotificationCenterLabels
  /** Class names added to the parts. */
  'classes'?: NotificationCenterClasses
  /** Icons by name: for the items' `icon`, or replacing a built-in one (`bell`, `empty`, `spinner`…): Vue components or VNodes. */
  'icons'?: Readonly<Record<string, IconValue>>
  /** Resolves the icons that `icons` does not have, in place of the global `setIconResolver()`. */
  'iconResolver'?: VueIconResolver | null
  /** The locale of the relative times and the numbers; the provider's, else the browser's. */
  'locale'?: string
  /**
   * The snooze times the items and the selection bar offer, from the
   * current time, in place of the built-in ones (`snoozeOptions`).
   */
  'snooze'?: (now: Date) => SnoozeOption[]
  /** The listener of `update:open` (`v-model:open`), as `h()` takes it: the panel opened or closed. */
  'onUpdate:open'?: (open: boolean) => void
  /**
   * The listener of `item-click` (`@item-click`): a click on an item, before
   * it opens. `event.preventDefault()` (or `@item-click.prevent`) keeps it
   * from opening, before any `await`.
   */
  'onItemClick'?: (event: MouseEvent, item: InboxItem) => void
  /**
   * The listener of `action` (`@action`): a click on an item's action,
   * before it runs. `event.preventDefault()` (or `@action.prevent`) keeps it
   * from running, before any `await`.
   */
  'onAction'?: (event: MouseEvent, item: InboxItem, index: number) => void
}

/** The center's slots, in place of React's render props of the same names. */
interface NotificationCenterSlots {
  /** Replaces the content of the bell button (the icon and the badge). */
  trigger?: (props: NotificationCenterTriggerProps) => VNode[]
  /** Replaces the badge. */
  badge?: (props: NotificationCenterBadgeProps) => VNode[]
  /** Replaces the header row; the tabs and the category chips stay below it. */
  header?: (props: NotificationCenterHeaderProps) => VNode[]
  /** Replaces the content of each tab of the built-in header. */
  tab?: (tab: InboxTabProps) => VNode[]
  /** Replaces the bottom of the panel, which links to `href` by default. */
  footer?: (props: NotificationCenterFooterProps) => VNode[]
  /** Replaces each item's content; `props` are the built-in item's (`h(NotificationItem, props)`). */
  item?: (props: ItemSlotProps) => VNode[]
  /** Replaces the empty text. */
  empty?: (props: InboxListEmptyProps) => VNode[]
  /** Replaces the spinner while the list loads. */
  loading?: () => VNode[]
  /** Replaces the message and the button shown when loading the list, or its next page, failed. */
  error?: (props: InboxListErrorProps) => VNode[]
}

const NO_CLASSES: NotificationCenterClasses = {}

/**
 * A bell that opens a panel with the user's notifications. The bell counts
 * the unseen ones; an item counts as seen once it was in view in the panel
 * for a second. The panel (a `popover="auto"` dialog next to the bell, a
 * sheet on narrow screens) has the header (tabs, category chips, bulk
 * actions), the list (infinite scroll, a "N new" button for the arrivals
 * while scrolled), the selection bar and a link to `href`.
 *
 * The bell renders on the server too. Inside `<NotificationsProvider>` it
 * renders the count of the page's inbox prop, badge and name included;
 * without it, the server renders the empty state (no badge) and the badge
 * shows once mounted. Either way the markup matches. The panel renders only
 * in the browser, once mounted, teleported into an element of its own that
 * follows the bell into an open modal dialog. Without the Popover API the
 * bell is a link to `href`. An app's `class` and other attributes go on the
 * root around the bell.
 */
export const NotificationCenter = defineComponent({
  name: 'NotificationCenter',
  props: {
    view: { type: String, default: DEFAULT_CENTER_VIEW },
    href: { type: String, default: undefined },
    badge: { type: String as PropType<'count' | 'dot' | 'none'>, default: 'count' },
    count: { type: String as PropType<'unseen' | 'unread'>, default: 'unseen' },
    maxCount: { type: Number, default: 99 },
    group: { type: Boolean, default: true },
    placement: { type: String as PropType<Placement>, default: 'bottom-end' },
    open: { type: Boolean, default: undefined },
    labels: { type: Object as PropType<NotificationCenterLabels>, default: undefined },
    classes: { type: Object as PropType<NotificationCenterClasses>, default: undefined },
    icons: { type: Object as PropType<Readonly<Record<string, IconValue>>>, default: undefined },
    iconResolver: { type: Function as PropType<VueIconResolver | null>, default: undefined },
    locale: { type: String, default: undefined },
    snooze: { type: Function as PropType<(now: Date) => SnoozeOption[]>, default: undefined },
  },
  emits: {
    'update:open': (_open: boolean) => true,
    'itemClick': (_event: MouseEvent, _item: InboxItem) => true,
    'action': (_event: MouseEvent, _item: InboxItem, _index: number) => true,
  },
  slots: Object as SlotsType<NotificationCenterSlots>,
  setup(props, { emit, slots }) {
    const client = useClient()
    const state = useNotifications({ view: () => props.view })
    const selection = useSelection(() => props.view)
    // Resolved again after a `<KeepAlive>` activation (`activations`).
    const view = computed(() => {
      void client.activations.value
      return client.stores.value.inbox.view(props.view)
    })

    // The server's and the hydration's render: no panel, and the Popover API
    // taken as there (read once mounted), so both draw the same bell.
    const fromServer = startsFromServer()
    const hydrated = ref(false)
    const popover = ref(fromServer ? true : supportsPopover())
    // Created here, never placed by Vue: the controller appends it and moves
    // it into a modal dialog around the bell. `null` on the server.
    const host =
      typeof window === 'undefined' || typeof document === 'undefined'
        ? null
        : document.createElement('div')

    const id = useId()
    const ids = {
      panel: `${id}-panel`,
      title: `${id}-title`,
      list: `${id}-list`,
      tabs: `${id}-tab`,
    }

    const isOpen = ref(false)
    // Ticks while the panel is open and the page is in front.
    const visible = usePageVisible()
    const now = useMinuteClock(() => isOpen.value && visible.value)
    // The texts: this bell's own, then the provider's, then the global ones.
    const labels = useLabels(() => props.labels, CENTER_LABEL_KEYS)
    const locale = useLocale(() => props.locale)

    const trigger = shallowRef<HTMLElement | null>(null)
    const panel = shallowRef<HTMLElement | null>(null)
    const scroller = shallowRef<HTMLElement | null>(null)
    const sentinel = shallowRef<HTMLElement | null>(null)
    const sentinelRef = (el: unknown) => {
      const next = el instanceof HTMLElement ? el : null
      if (sentinel.value !== next) sentinel.value = next
    }

    // The arrival toasts' hold while this panel is open, and its claim on
    // failed actions: the open panel's banner tells them, so no toast does.
    const session = createCenterSession({
      get inbox() {
        return client.stores.value.inbox
      },
      read: () => ({
        loaded: state.loaded.value,
        loading: state.loading.value,
        actionError: state.actionError.value,
        load: state.load,
        clearActionError: state.clearActionError,
        clearSelection: selection.clear,
        onOpenChange: (next) => emit('update:open', next),
      }),
    })
    const changeOpen = (next: boolean) => {
      isOpen.value = next
      session.change(next)
    }
    const controller = createNotificationCenterController({
      trigger: () => trigger.value,
      panel: () => panel.value,
      host: () => host,
      placement: () => props.placement,
      onOpenChange: changeOpen,
      onEnd: () => void state.loadMore(),
      // Arrivals wait behind the "N new" button while the list is scrolled away from its top.
      onScrolledChange: (scrolled) => state.holdArrivals(scrolled),
      onNavigate: (listener) => client.stores.value.bindings.onPage(() => listener()),
    })

    // The controller and the focus keeper, while the panel is in the page:
    // from its mount (or a `<KeepAlive>` activation) to its unmount (or a
    // deactivation), which also takes the host out and lets the session go.
    const live = ref(false)
    const wired = ref(0)
    let unwire: (() => void) | null = null
    const unwirePanel = () => {
      unwire?.()
      unwire = null
    }
    onMounted(() => {
      hydrated.value = true
      popover.value = supportsPopover()
    })
    whileActive(() => {
      live.value = true
      return () => {
        live.value = false
        unwirePanel()
        host?.remove()
        session.dispose()
      }
    })
    watch(
      [live, panel],
      ([on, element]) => {
        if (!on) return
        unwirePanel()
        if (!host || !element) return
        const dispose = controller.mount()
        const stop = keepFocus(element)
        unwire = () => {
          stop()
          dispose()
        }
        wired.value++
      },
      { flush: 'post' }
    )

    // The `open` prop opens or closes the panel, once it is wired.
    watch(
      [() => props.open, wired],
      ([wanted]) => {
        if (unwire === null) return
        if (wanted === true) controller.open()
        else if (wanted === false) controller.close()
      },
      { flush: 'post' }
    )

    watch(
      () => props.placement,
      () => controller.place(),
      { flush: 'post' }
    )

    // Another tab or category starts at the top, with the held arrivals shown.
    watch(
      () => `${state.filter.value}|${state.tab.value ?? ''}|${state.category.value ?? ''}`,
      () => controller.scrollToTop(),
      { flush: 'post' }
    )

    // The sentinel comes and goes with the list's state: watched again after each change.
    watch(
      [state.items, state.nextCursor, state.error, state.loading, isOpen, sentinel],
      () => controller.observe(isOpen.value ? sentinel.value : null),
      { flush: 'post' }
    )

    const itemRef = useSeenTracking(
      () => client.stores.value.inbox,
      () => scroller.value,
      () => isOpen.value
    )
    // Rows that may hold changes missed while realtime was down are read
    // again once the first of them scrolls into view.
    useTailVerification(
      () => view.value,
      () => state.verifyFrom.value,
      () => state.items.value,
      () => props.group,
      () => scroller.value,
      () => scroller.value,
      () => isOpen.value
    )
    const keyHandlers = useListKeyHandlers(state, selection)

    const close = () => controller.close()
    // The slots handed to the header and the list: the same while the app's are
    // (`forwardedSlots`), so a render of the center alone does not render them.
    const forwardHeader = forwardedSlots()
    const forwardList = forwardedSlots()
    let headerOf: { slot: unknown; row: (row: InboxHeaderRenderProps) => VNode[] } | null = null
    const headerRow = (slot: NotificationCenterSlots['header']) => {
      if (!slot) return undefined
      if (headerOf?.slot !== slot) {
        headerOf = { slot, row: (row) => slot({ ...row, close }) }
      }
      return headerOf.row
    }
    const showPending = () => {
      state.showPending()
      controller.scrollToTop({ focusFirst: true })
    }
    // After a batch or a clear, the bar leaves with the focused button: focus goes back to the list.
    const focusList = () => {
      const root = panel.value
      const target = root?.querySelector<HTMLElement>('[data-inbox-item]') ?? root ?? null
      target?.focus({ preventScroll: true })
    }

    // Escape first (the controller stops it there), then the list's keys.
    const onPanelKeydown = (event: KeyboardEvent) => {
      if (controller.handleKeydown(event)) return
      handleListKeydown(event, keyHandlers.value, panel.value)
    }
    const onBellKeydown = (event: KeyboardEvent) => void controller.handleKeydown(event)

    const itemClick = (event: MouseEvent, item: InboxItem) => emit('itemClick', event, item)
    const action = (event: MouseEvent, item: InboxItem, index: number) =>
      emit('action', event, item, index)
    const visitAll = (event: MouseEvent) => {
      // A plain click visits through Inertia; a modified one is the browser's.
      if (event.defaultPrevented || isModifiedClick(event) || props.href === undefined) return
      event.preventDefault()
      client.stores.value.bindings.visit(props.href, {})
    }

    return () => {
      const classes = props.classes ?? NO_CLASSES
      const icons = props.icons
      const resolver = props.iconResolver
      const counts = state.counts.value
      const maxCount = props.maxCount

      // ---- the bell ---------------------------------------------------------

      const badgeCount = counts[props.count]
      // "Paused" on the first render is the server's (its snapshot judges the
      // pause by the counts' stamp); the live store takes over once mounted.
      const paused = state.pausedUntil.value !== null
      const bellName = bellLabel(counts, {
        count: props.count,
        max: maxCount,
        locale: locale.value,
        paused,
        labels: {
          bell: labels.value?.bell,
          bellNew: labels.value?.bellNew,
          bellPaused: labels.value?.bellPaused,
        },
      })
      const shownBadge = props.badge !== 'none' && badgeCount > 0
      let bellContent: VNodeChild[]
      if (slots.trigger) {
        bellContent = slots.trigger({ open: isOpen.value, count: badgeCount, counts })
      } else {
        bellContent = [
          h(Icon, {
            name: paused ? 'paused' : 'bell',
            context: 'inbox',
            icons,
            resolver,
            className: styles.bellIconClass,
          }),
        ]
        const text = () => badgeText(badgeCount, maxCount, locale.value)
        if (shownBadge && slots.badge) {
          bellContent.push(...slots.badge({ count: badgeCount, text: text() }))
        } else if (shownBadge && props.badge === 'count') {
          bellContent.push(
            h(
              'span',
              {
                'data-inbox-badge': '',
                'aria-hidden': 'true',
                'class': cn(styles.badgeClass, classes.badge),
              },
              text()
            )
          )
        } else if (shownBadge && props.badge === 'dot') {
          bellContent.push(
            h('span', {
              'data-inbox-badge': '',
              'aria-hidden': 'true',
              'class': cn(styles.badgeDotClass, classes.badge),
            })
          )
        }
      }

      const bellClass = cn(styles.bellClass, classes.bell)
      const pausedMark = paused ? '' : undefined
      const kind = bellKind(popover.value, props.href)
      let bell: VNode
      if (kind === 'button') {
        bell = h(
          'button',
          {
            'ref': trigger,
            'type': 'button',
            // The attribute: Vue would look for a DOM property of that name.
            'popovertarget': ids.panel,
            'aria-haspopup': 'dialog',
            'aria-controls': ids.panel,
            'aria-label': bellName,
            'data-inbox-bell': '',
            'data-inbox-paused': pausedMark,
            'class': bellClass,
            'onKeydown': onBellKeydown,
          },
          bellContent
        )
      } else if (kind === 'link') {
        // Without the Popover API the panel cannot open: the bell leads to the full page.
        bell = h(
          'a',
          {
            'href': props.href,
            'aria-label': bellName,
            'data-inbox-bell': '',
            'data-inbox-paused': pausedMark,
            'class': bellClass,
          },
          bellContent
        )
      } else {
        bell = h(
          'button',
          {
            'type': 'button',
            'aria-label': bellName,
            'aria-disabled': 'true',
            'data-inbox-bell': '',
            'data-inbox-paused': pausedMark,
            'class': bellClass,
          },
          bellContent
        )
      }

      const children: VNodeChild[] = [bell]
      if (host && hydrated.value && popover.value) {
        // ---- the panel ------------------------------------------------------

        const scope: InboxScope = {
          filter: state.filter.value,
          tab: state.tab.value,
          category: state.category.value,
        }
        const headerSlots = forwardHeader({ tab: slots.tab, header: headerRow(slots.header) })
        const header = h(
          InboxHeader,
          {
            variant: 'panel',
            view: props.view,
            titleId: ids.title,
            idPrefix: ids.tabs,
            listId: ids.list,
            open: isOpen.value,
            maxCount,
            locale: locale.value,
            labels: labels.value,
            classes,
            icons,
            iconResolver: resolver,
          },
          headerSlots
        )

        const listSlots = forwardList({
          item: slots.item,
          empty: slots.empty,
          loading: slots.loading,
          error: slots.error,
        })

        const footer: VNodeChild[] = slots.footer
          ? slots.footer({ href: props.href, close })
          : props.href !== undefined
            ? [
                h(
                  'a',
                  {
                    'href': props.href,
                    'data-inbox-view-all': '',
                    'class': cn(styles.footerClass, classes.footer),
                    'onClick': visitAll,
                  },
                  listLabel(labels.value, 'viewAll')
                ),
              ]
            : []

        const actionError = state.actionError.value
        const panelElement = h(
          'div',
          {
            'id': ids.panel,
            'ref': panel,
            'popover': 'auto',
            'role': 'dialog',
            'aria-labelledby': ids.title,
            'tabindex': -1,
            'data-inbox-panel': '',
            'class': cn(styles.panelClass, classes.panel),
            'onKeydown': onPanelKeydown,
          },
          [
            h('div', { class: styles.panelBodyClass }, [
              header,
              h(ActionErrorBanner, {
                // A failure a toast already told (the panel was closed) is not told again.
                error: actionErrorAnnounced(actionError) ? null : (actionError as Error | null),
                labels: labels.value,
                onDismiss: state.clearActionError,
              }),
              h(
                'div',
                {
                  'id': ids.list,
                  'ref': scroller,
                  'data-inbox-scroller': '',
                  // The header's tabs control it (a custom header row keeps them).
                  'role': 'tabpanel',
                  'aria-labelledby': inboxTabId(ids.tabs, scope),
                  'aria-busy': state.loading.value || undefined,
                  'class': styles.scrollerClass,
                },
                [
                  h(
                    InboxListBody,
                    {
                      state,
                      selection,
                      now: now.value,
                      group: props.group,
                      locale: locale.value,
                      labels: labels.value,
                      classes,
                      icons,
                      iconResolver: resolver,
                      itemRef,
                      sentinelRef,
                      snooze: props.snooze,
                      onItemClick: itemClick,
                      onAction: action,
                      onShowPending: showPending,
                    },
                    listSlots
                  ),
                ]
              ),
              h(SelectionBar, {
                'view': props.view,
                'selected': selection.selected.value,
                'onUpdate:selected': selection.onChange,
                'onDone': focusList,
                'labels': labels.value,
                'classes': classes,
                'icons': icons,
                'iconResolver': resolver,
                'snooze': props.snooze,
                'locale': locale.value,
              }),
              ...footer,
            ]),
          ]
        )
        children.push(h(Teleport, { to: host }, [panelElement]))
      }

      return h('div', { 'data-inbox': '', 'class': styles.centerClass }, children)
    }
  },
})

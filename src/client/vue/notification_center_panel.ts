// Adapted from inertiaui/notifications (vue/src/NotificationCenter.vue,
// react/src/NotificationCenter.tsx), MIT, © Protone Media B.V.
// The center's panel: everything that reads the list. The bell lives in `notification_center.ts`
// and reads only the counts. The twin of `react/notification_center_panel.tsx`.
import {
  Teleport,
  defineComponent,
  h,
  onBeforeUnmount,
  ref,
  shallowRef,
  watch,
  type PropType,
  type Ref,
  type ShallowRef,
  type VNode,
  type VNodeChild,
} from 'vue'

import type { InboxItem } from '../../wire.js'
import { actionErrorAnnounced } from '../core/action_error_toasts.js'
import { isModifiedClick } from '../core/toast_store.js'
import { inertInbox } from '../core/inert/inbox.js'
import { inbox as startInbox } from '../parts/inbox.js'
import * as styles from '../ui/classes.js'
import type { NotificationCenterClasses } from '../ui/classes.js'
import { cn } from '../ui/cn.js'
import { inboxTabId, type InboxScope } from '../ui/inbox_header.js'
import type { SnoozeOption } from '../ui/inbox_item.js'
import {
  CENTER_LABEL_KEYS,
  createCenterSession,
  createNotificationCenterController,
  handleListKeydown,
  keepFocus,
  listLabel,
  type Placement,
} from '../ui/notification_center.js'
import { rovingRows } from '../ui/roving_rows.js'
import { InboxHeader, type InboxHeaderRenderProps } from './inbox_header.js'
import {
  ActionErrorBanner,
  InboxListBody,
  useListKeyHandlers,
  useMinuteClock,
  usePageVisible,
  useSeenTracking,
  useTailVerification,
} from './inbox_list.js'
import type { NotificationCenterLabels, NotificationCenterSlots } from './notification_center.js'
import { forwardedSlots, type IconValue, type VueIconResolver } from './parts.js'
import { useLabels, useLocale } from './provided.js'
import { SelectionBar } from './selection_bar.js'
import { useNotifications } from './use_notifications.js'
import { useSelection } from './use_selection.js'
import { useClient, useInboxView, whileActive } from './use_store.js'

/** The ids the bell and the panel share. */
export interface CenterIds {
  panel: string
  title: string
  list: string
  tabs: string
}

/** Internal: where the bell finds the panel's Escape handling, once it is there. */
export interface CenterKeys {
  handle: ((event: KeyboardEvent) => boolean) | null
}

/** The app's slots the panel renders: the center's, apart from the bell's. */
export type CenterPanelSlots = Pick<
  NotificationCenterSlots,
  'header' | 'tab' | 'footer' | 'item' | 'empty' | 'loading' | 'error'
>

const NO_CLASSES: NotificationCenterClasses = {}

/**
 * Internal: the center's panel, a `popover="auto"` dialog teleported into an element that follows
 * the bell into an open modal dialog. Rendered by the bell once mounted, with the Popover API.
 * While open it holds the arrival toasts (`panelOpen` in the counts) and claims failed actions.
 */
export const NotificationCenterPanel = defineComponent({
  name: 'NotificationCenterPanel',
  props: {
    view: { type: String, required: true },
    href: { type: String, default: undefined },
    maxCount: { type: Number, required: true },
    group: { type: Boolean, required: true },
    placement: { type: String as PropType<Placement>, required: true },
    open: { type: Boolean, default: undefined },
    labels: { type: Object as PropType<NotificationCenterLabels>, default: undefined },
    classes: { type: Object as PropType<NotificationCenterClasses>, default: undefined },
    icons: { type: Object as PropType<Readonly<Record<string, IconValue>>>, default: undefined },
    iconResolver: { type: Function as PropType<VueIconResolver | null>, default: undefined },
    locale: { type: String, default: undefined },
    snooze: { type: Function as PropType<(now: Date) => SnoozeOption[]>, default: undefined },
    ids: { type: Object as PropType<CenterIds>, required: true },
    /** The bell button. */
    trigger: { type: Object as PropType<ShallowRef<HTMLElement | null>>, required: true },
    /** Whether the panel is open: the bell's, so its `trigger` slot sees it too. */
    shown: { type: Object as PropType<Ref<boolean>>, required: true },
    keys: { type: Object as PropType<CenterKeys>, required: true },
    /** Set when the bell was clicked before the panel loaded: it opens once wired. */
    openOnMount: { type: Object as PropType<{ current: boolean }>, default: undefined },
    appSlots: { type: Object as PropType<CenterPanelSlots>, required: true },
  },
  emits: {
    'update:open': (_open: boolean) => true,
    'itemClick': (_event: MouseEvent, _item: InboxItem) => true,
    'action': (_event: MouseEvent, _item: InboxItem, _index: number) => true,
  },
  setup(props, { emit }) {
    const client = useClient()
    const inbox = client.part('inbox', inertInbox, 'NotificationCenter', startInbox)
    const state = useNotifications({ view: () => props.view })
    const selection = useSelection(() => props.view)
    // Resolved again after a `<KeepAlive>` activation (`useInboxView`).
    const view = useInboxView(client, inbox, () => props.view)

    // Created here, never placed by Vue: the controller appends it and moves
    // it into a modal dialog around the bell.
    const host = document.createElement('div')
    const ids = props.ids
    const isOpen = props.shown

    // Ticks while the panel is open and the page is in front.
    const visible = usePageVisible()
    const now = useMinuteClock(() => isOpen.value && visible.value)
    // The texts: this bell's own, then the provider's, then the global ones.
    const labels = useLabels(() => props.labels, CENTER_LABEL_KEYS)
    const locale = useLocale(() => props.locale)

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
        return inbox.value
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
      trigger: () => props.trigger.value,
      panel: () => panel.value,
      host: () => host,
      placement: () => props.placement,
      onOpenChange: changeOpen,
      onEnd: () => void state.loadMore(),
      // Arrivals wait behind the "N new" button while the list is scrolled away from its top.
      onScrolledChange: (scrolled) => state.holdArrivals(scrolled),
      onNavigate: (listener) => client.bindings.value.onPage(() => listener()),
    })
    props.keys.handle = controller.handleKeydown
    onBeforeUnmount(() => {
      if (props.keys.handle === controller.handleKeydown) props.keys.handle = null
    })

    // The controller and focus keeper, while the panel is in the page (mount or `<KeepAlive>`
    // activation to unmount or deactivation); that also removes the host and releases the session.
    const live = ref(false)
    const wired = ref(0)
    let unwire: (() => void) | null = null
    const unwirePanel = () => {
      unwire?.()
      unwire = null
    }
    whileActive(() => {
      live.value = true
      return () => {
        live.value = false
        unwirePanel()
        host.remove()
        session.dispose()
      }
    })
    watch(
      [live, panel],
      ([on, element]) => {
        if (!on) return
        unwirePanel()
        if (!element) return
        const dispose = controller.mount()
        const stop = keepFocus(element)
        const stopRows = rovingRows(element)
        unwire = () => {
          stopRows()
          stop()
          dispose()
        }
        wired.value++
        if (props.openOnMount?.current) {
          props.openOnMount.current = false
          controller.open()
        }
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
      () => inbox.value,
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
    const headerRow = (slot: CenterPanelSlots['header']) => {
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
    // After a batch or a clear, the bar leaves with the focused button: focus goes back to the
    // list.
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

    const itemClick = (event: MouseEvent, item: InboxItem) => emit('itemClick', event, item)
    const action = (event: MouseEvent, item: InboxItem, index: number) =>
      emit('action', event, item, index)
    const visitAll = (event: MouseEvent) => {
      // A plain click visits through Inertia; a modified one is the browser's.
      if (event.defaultPrevented || isModifiedClick(event) || props.href === undefined) return
      event.preventDefault()
      client.bindings.value.visit(props.href, {})
    }

    return () => {
      const slots = props.appSlots
      const classes = props.classes ?? NO_CLASSES
      const icons = props.icons
      const resolver = props.iconResolver
      const maxCount = props.maxCount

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
      return h(Teleport, { to: host }, [panelElement])
    }
  },
})

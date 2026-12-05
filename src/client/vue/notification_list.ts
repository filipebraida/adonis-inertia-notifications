// Adapted from inertiaui/notifications (vue/src/NotificationList.vue, react/src/NotificationList.tsx), MIT, © Protone Media B.V.
// The twin of `react/notification_list.tsx`: the same page, markup, classes,
// names, url, keyboard and focus over the same core (`ui/list_page.ts`: where
// the page starts, its controller); slots in place of the render props, and
// the `item-click` / `action` events in place of `onItemClick` / `onAction`.
import {
  computed,
  defineComponent,
  h,
  onBeforeUpdate,
  onMounted,
  onUpdated,
  provide,
  ref,
  shallowRef,
  useId,
  watch,
  type PropType,
  type SlotsType,
  type VNode,
} from 'vue'

import type { InboxItem } from '../../wire.js'
import { actionErrorAnnounced } from '../core/action_error_toasts.js'
import type { InboxViewInitial } from '../core/inbox_store.js'
import * as styles from '../ui/classes.js'
import type { NotificationListClasses } from '../ui/classes.js'
import { cn } from '../ui/cn.js'
import type { InboxTabProps } from '../ui/inbox_header.js'
import type { SnoozeOption } from '../ui/inbox_item.js'
import {
  browserZone,
  claimListErrors,
  createListPageController,
  listPageStart,
  locationUrl,
  pageUrl,
  sameStart,
  scrollerOf,
  warnInboxPropMissing,
  writtenServed,
  type ListPageStart,
  type NotificationListInitial,
  type WrittenUrl,
} from '../ui/list_page.js'
import { CENTER_LABEL_KEYS, handleListKeydown, keepFocus } from '../ui/notification_center.js'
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
import type { NotificationCenterLabels } from './notification_center.js'
import { forwardedSlots, type IconValue, type VueIconResolver } from './parts.js'
import { useFirstRender, useInboxSnapshot, useLabels, useLocale, VIEW_INITIAL } from './provider.js'
import { SelectionBar } from './selection_bar.js'
import { useNotifications, useSharedState, type UseNotifications } from './use_notifications.js'
import { useSelection } from './use_selection.js'
import { useClient, useInboxView, whileActive } from './use_store.js'

export type { NotificationListInitial } from '../ui/list_page.js'
export type {
  InboxListEmptyProps as NotificationListEmptyProps,
  InboxListErrorProps as NotificationListErrorProps,
} from './inbox_list.js'

/**
 * Texts of the list page, in place of the `inbox_*` translations: its
 * header, its list and day headings, its items and its selection bar.
 */
export type NotificationListLabels = Omit<NotificationCenterLabels, 'bell' | 'bellNew' | 'viewAll'>

export interface NotificationListProps {
  /** The view the page reads, apart from the panel's. Defaults to `page`. */
  view?: string
  /**
   * Reads the tab and category from the url (`?filter=`, `?tab=`,
   * `?category=`) and writes them back as they change, without a request: a
   * tab or chip adds a history entry, back and forward come back to it.
   * Defaults to true. Off, the url is left alone and the list starts on
   * `initial`'s scope, or the view's.
   */
  syncUrl?: boolean
  /** The cursor parameter of the url, which a link to another tab leaves out. Defaults to `cursor` (`inbox.page()`'s). */
  pageName?: string
  /** Load the next page when the end of the list scrolls into view (the default), or with a "Load more" button. */
  loadMore?: 'scroll' | 'button'
  /** How far below the window (or the scroller), in pixels, the end of the list starts the next page. Defaults to 250. */
  buffer?: number
  /**
   * What scrolls the list, when the list should not find it by itself: a
   * function that returns the element (`() => shell.value`), or `null` for
   * the window. Asked each time it matters, so it may answer `null` until
   * the element exists. Without it the list uses its nearest ancestor that
   * really scrolls, else the window. Keep it stable (a module function, or
   * one made once in `setup`).
   */
  scrollRoot?: () => HTMLElement | null
  /** Headings by day: Today, Yesterday, then the date. Defaults to true. */
  groupByDay?: boolean
  /**
   * The time zone of the days. Defaults to the provider's, else the
   * browser's once the page hydrated; a server render (and the hydration)
   * groups in UTC unless one is given.
   */
  timeZone?: string
  /** Show the items with the same `group` key as one, with a toggle for the others. Defaults to true. */
  group?: boolean
  /** The highest number the tabs and the chips show; above it, "99+". Defaults to 99. */
  maxCount?: number
  /** The locale of the relative times, the dates and the numbers; the provider's, else the browser's. */
  locale?: string
  /**
   * The first page as the server rendered it (`inbox.page()`): shown at
   * once, server-rendered. Not loaded again on the first page load, nor on
   * a visit the server just answered (its inbox prop carries the rows'
   * `revision`); a page restored from history or the prefetch cache, or a
   * list mounted any other way, shows them and reloads once in the
   * background. Taken only when its scope is the url's.
   */
  initial?: NotificationListInitial | null
  /** Texts, in place of the translations. */
  labels?: NotificationListLabels
  /** Class names added to the parts. */
  classes?: NotificationListClasses
  /** Icons by name: for the items' `icon`, or replacing a built-in one (`empty`, `spinner`…): Vue components or VNodes. */
  icons?: Readonly<Record<string, IconValue>>
  /** Resolves the icons that `icons` does not have, in place of the global `setIconResolver()`. */
  iconResolver?: VueIconResolver | null
  /**
   * The snooze times the items and the selection bar offer, from the
   * current time, in place of the built-in ones (`snoozeOptions`).
   */
  snooze?: (now: Date) => SnoozeOption[]
  /**
   * The listener of `item-click` (`@item-click`): a click on an item, before
   * it opens. `event.preventDefault()` (or `@item-click.prevent`) keeps it
   * from opening, before any `await`.
   */
  onItemClick?: (event: MouseEvent, item: InboxItem) => void
  /**
   * The listener of `action` (`@action`): a click on an item's action,
   * before it runs. `event.preventDefault()` (or `@action.prevent`) keeps it
   * from running, before any `await`.
   */
  onAction?: (event: MouseEvent, item: InboxItem, index: number) => void
}

/** The page's slots, in place of React's render props of the same names. */
interface NotificationListSlots {
  /** Replaces the bulk actions next to the tabs ("Mark all as read", the menu); the tabs stay. */
  header?: (props: InboxHeaderRenderProps) => VNode[]
  /** Replaces the content of each tab. */
  tab?: (tab: InboxTabProps) => VNode[]
  /** Replaces each item's content; `props` are the built-in item's (`h(NotificationItem, props)`). */
  item?: (props: ItemSlotProps) => VNode[]
  /** Replaces the empty text. */
  empty?: (props: InboxListEmptyProps) => VNode[]
  /** Replaces the spinner while the list loads. */
  loading?: () => VNode[]
  /** Replaces the message and the button shown when loading the list, or its next page, failed. */
  error?: (props: InboxListErrorProps) => VNode[]
}

const NO_CLASSES: NotificationListClasses = {}

/**
 * Every notification on a page of its own: the header (tabs and category
 * chips as links, "Mark all as read", "Archive all"), the list with day
 * headings and infinite scroll (or a "Load more" button), a "N new" button
 * for what arrives while the page is scrolled down, and a selection bar
 * that stays at the bottom of the window.
 *
 * The list comes from the client's store (the inbox's JSON routes), so
 * actions and real-time changes show at once; the tab and category live in
 * the url, which changes without a request. Inside `<NotificationsProvider>`
 * the server renders the header with every tab and the right one current,
 * and with `initial` the first page too; the browser hydrates the same
 * markup. An app's `class` and other attributes go on the page's root.
 */
export const NotificationList = defineComponent({
  name: 'NotificationList',
  props: {
    view: { type: String, default: 'page' },
    syncUrl: { type: Boolean, default: true },
    pageName: { type: String, default: 'cursor' },
    loadMore: { type: String as PropType<'scroll' | 'button'>, default: 'scroll' },
    buffer: { type: Number, default: 250 },
    scrollRoot: { type: Function as PropType<() => HTMLElement | null>, default: undefined },
    groupByDay: { type: Boolean, default: true },
    timeZone: { type: String, default: undefined },
    group: { type: Boolean, default: true },
    maxCount: { type: Number, default: 99 },
    locale: { type: String, default: undefined },
    initial: { type: Object as PropType<NotificationListInitial | null>, default: undefined },
    labels: { type: Object as PropType<NotificationListLabels>, default: undefined },
    classes: { type: Object as PropType<NotificationListClasses>, default: undefined },
    icons: { type: Object as PropType<Readonly<Record<string, IconValue>>>, default: undefined },
    iconResolver: { type: Function as PropType<VueIconResolver | null>, default: undefined },
    snooze: { type: Function as PropType<(now: Date) => SnoozeOption[]>, default: undefined },
  },
  emits: {
    itemClick: (_event: MouseEvent, _item: InboxItem) => true,
    action: (_event: MouseEvent, _item: InboxItem, _index: number) => true,
  },
  slots: Object as SlotsType<NotificationListSlots>,
  setup(props, { emit, slots }) {
    const client = useClient()
    const snapshot = useInboxSnapshot()
    const shared = useSharedState(client.stores)

    // `false` on the server and while hydrating (the provider's first render,
    // or this component hydrating), `true` after, and at once for a list the
    // browser mounts on its own: React's `hydrated`.
    const hydrated = ref(typeof window !== 'undefined' && !useFirstRender())

    // ---- where the page starts --------------------------------------------------

    // The address bar, read once hydrated and again whenever the page may
    // have moved: a render, Inertia's page event, back and forward, a write.
    const location = shallowRef<string | undefined>(hydrated.value ? locationUrl() : undefined)
    const readLocation = () => {
      if (!hydrated.value) return
      const next = locationUrl()
      if (location.value !== next) location.value = next
    }
    const written = shallowRef<WrittenUrl | null>(null)
    const url = computed(() => pageUrl(location.value, snapshot?.url, written.value))

    // The scope the url asks for follows the url; the view's start is held:
    // equal starts keep the first one, so an inline `initial` object
    // rendered again does not start the view over (`sameStart`).
    const fresh = computed(() =>
      listPageStart({
        given: props.initial,
        url: url.value,
        syncUrl: props.syncUrl,
        pageName: props.pageName,
        shared: shared.value,
      })
    )
    let held: ListPageStart | null = null
    const start = computed(() => {
      const next = fresh.value
      if (held !== null && sameStart(held, next)) return held
      return (held = next)
    })
    const initial = (): InboxViewInitial | undefined => start.value.initial

    // Read when a view starts: the page's own, and the blocks below it (the
    // header and the selection bar, which read the same view).
    const state = useNotifications({
      view: () => props.view,
      get initial() {
        return initial()
      },
    })
    const selection = useSelection(() => props.view, {
      get initial() {
        return initial()
      },
    })
    provide(VIEW_INITIAL, {
      get view() {
        return props.view
      },
      get initial() {
        return initial()
      },
    })

    const inbox = computed(() => client.stores.value.inbox)
    const bindings = computed(() => client.stores.value.bindings)
    // Resolved again after a `<KeepAlive>` activation (`useInboxView`).
    const view = useInboxView(client, () => props.view)

    // The texts: this list's own, then the provider's, then the global ones.
    const labels = useLabels(() => props.labels, CENTER_LABEL_KEYS)
    const locale = useLocale(() => props.locale)

    const id = useId()
    const ids = { list: `${id}-list`, tabs: `${id}-tab`, days: `${id}-day` }

    // The time of the server render until hydrated: the provider's (the
    // page's counts.at), else when this list first rendered.
    const mountedAt = Date.now()
    // Ticks while the page is in front: a hidden tab starts no timer, and
    // reads the current time when it shows again.
    const visible = usePageVisible()
    const now = useMinuteClock(
      () => visible.value,
      () => {
        const at = inbox.value.store.getSnapshot().counts.at
        return snapshot?.now ?? (at > 0 ? at : mountedAt)
      }
    )
    const zone = computed(
      () => props.timeZone ?? snapshot?.timeZone ?? (hydrated.value ? browserZone() : 'UTC')
    )
    const byDay = computed(() =>
      props.groupByDay ? { timeZone: zone.value, idPrefix: ids.days } : null
    )

    // The page has no inbox (its prop is missing, or the user logged out):
    // nothing will load, so the list is empty rather than loading forever.
    const absent = computed(() => state.inboxAbsent.value && !state.ready.value)
    const missing = computed(() => absent.value && !state.signedOut.value)
    const shown: UseNotifications = {
      ...state,
      loaded: computed(() => absent.value || state.loaded.value),
      loading: computed(() => !absent.value && state.loading.value),
      error: computed(() => (absent.value ? null : state.error.value)),
    }

    const root = shallowRef<HTMLElement | null>(null)
    const sentinel = shallowRef<HTMLElement | null>(null)
    const sentinelRef = (el: unknown) => {
      const next = el instanceof HTMLElement ? el : null
      if (sentinel.value !== next) sentinel.value = next
    }

    // The url, back and forward, the arrivals held while scrolled and the
    // infinite scroll (`createListPageController`): one per view, inbox and
    // bindings. Creating one starts nothing.
    const controller = computed(() =>
      createListPageController({
        view: view.value,
        inbox: inbox.value,
        bindings: bindings.value,
        root: () => root.value,
        sentinel: () => sentinel.value,
        settings: () => ({
          syncUrl: props.syncUrl,
          pageName: props.pageName,
          scrollRoot: props.scrollRoot,
          loadMore: props.loadMore,
          buffer: props.buffer,
        }),
        onWritten: (next, forgotten) => {
          if (forgotten !== undefined && written.value !== forgotten) return
          written.value = next
          readLocation()
          // Inertia writes the history entry a moment later (history
          // encryption): read the address again one task after, rather
          // than wait for a render that may not come.
          if (next !== null) laterRead()
        },
      })
    )

    // While the page is in the page: from its mount (or a `<KeepAlive>`
    // activation) to its unmount (or a deactivation). Every listener on the
    // window, the claim on failed actions and the focus keeper live there.
    const live = ref(false)
    let laterTimer: ReturnType<typeof setTimeout> | undefined
    const laterRead = () => {
      clearTimeout(laterTimer)
      laterTimer = setTimeout(() => {
        laterTimer = undefined
        if (live.value) readLocation()
      })
    }
    onMounted(() => {
      hydrated.value = true
      readLocation()
    })
    whileActive(() => {
      live.value = true
      readLocation()
      const element = root.value
      const stopFocus = element ? keepFocus(element) : () => {}
      // Inertia's page event: a visit to this page again (`preserveState`)
      // may have moved the address bar. On the current client's bindings (a
      // hot reload brings new ones).
      const offPage = watch(
        bindings,
        (current, _previous, onCleanup) => onCleanup(current.onPage(() => readLocation())),
        { immediate: true, flush: 'sync' }
      )
      return () => {
        live.value = false
        clearTimeout(laterTimer)
        stopFocus()
        offPage()
      }
    })
    // React reads the address bar at each render.
    onBeforeUpdate(readLocation)

    // Once the address bar left where it was, the written url has served:
    // a later visit back to that address (`preserveState`) is the page's.
    watch([written, location], ([current, address]) => {
      if (writtenServed(current, address)) written.value = null
    })

    // ---- loading ----------------------------------------------------------------

    // Once the config is known, the view loads the url's scope unless it
    // already shows (or loads) it. The header's fallback, which runs first,
    // loads the same scope, so a stale link costs one request.
    watch(
      [live, state.ready, () => fresh.value.wantedKey, controller],
      ([on]) => {
        if (on) controller.value.loadScope(fresh.value.wanted)
      },
      { flush: 'post' }
    )

    // ---- the url ----------------------------------------------------------------

    // A click on a tab or chip (`navigated`) makes the next change of scope
    // add a history entry; any other change replaces the current one.
    watch(
      [
        live,
        () => `${state.filter.value}|${state.tab.value ?? ''}|${state.category.value ?? ''}`,
        () => props.syncUrl,
        hydrated,
      ],
      ([on, _key, sync, isHydrated]) => {
        if (!on || !sync || !isHydrated) return
        controller.value.writeScope({
          filter: state.filter.value,
          tab: state.tab.value,
          category: state.category.value,
        })
      },
      { flush: 'post' }
    )

    // Back and forward follow the url on the page's own path (`mount`),
    // which `afterRender` records after each render.
    onMounted(() => controller.value.afterRender())
    onUpdated(() => controller.value.afterRender())

    // Arrivals wait while the list's top is scrolled out of view, and back
    // and forward are heard, while the page shows (`mount`).
    watch(
      [live, controller],
      ([on, current], _previous, onCleanup) => {
        if (!on) return
        current.afterRender()
        onCleanup(current.mount())
      },
      { flush: 'post' }
    )
    // A failed action's message is the inbox's (every list shows it):
    // claimed while the page shows, cleared once it leaves; a change of
    // `view` keeps it.
    watch(
      [live, inbox],
      ([on, api], _previous, onCleanup) => {
        if (on) onCleanup(claimListErrors(api))
      },
      { flush: 'post' }
    )
    // Worth a warning only when the page says nothing at all (the prop is
    // missing). A `null` prop is the server saying nobody is signed in.
    watch(
      [live, missing, inbox],
      ([on, isMissing, api]) => {
        if (on && isMissing) warnInboxPropMissing(api)
      },
      { flush: 'post' }
    )

    // The end of the list in view (or `buffer` pixels below it) loads the
    // next page. Watched again after each change, so a page that does not
    // fill the window loads the next one too, and the root follows the
    // scroller; `loadMore` ignores a call while a page loads.
    watch(
      [
        live,
        sentinel,
        () => props.loadMore,
        () => props.buffer,
        () => props.scrollRoot,
        controller,
        state.items,
        state.nextCursor,
        state.loading,
      ],
      ([on], _previous, onCleanup) => {
        if (on) onCleanup(controller.value.observeSentinel())
      },
      { flush: 'post' }
    )

    // A notification counts as seen once it was in the window for a second.
    const active = () => hydrated.value && live.value
    const itemRef = useSeenTracking(
      () => inbox.value,
      () => null,
      active
    )
    // Rows that may hold changes missed while realtime was down are read
    // again once the first of them scrolls into view.
    useTailVerification(
      () => view.value,
      () => state.verifyFrom.value,
      () => state.items.value,
      () => props.group,
      () => root.value,
      () => (root.value ? scrollerOf(root.value, props.scrollRoot) : null),
      active
    )

    // ---- focus and keyboard -----------------------------------------------------

    const keyHandlers = useListKeyHandlers(state, selection)
    const onKeydown = (event: KeyboardEvent) =>
      handleListKeydown(event, keyHandlers.value, root.value)

    const navigated = () => controller.value.navigated()
    const focusFirst = () => controller.value.focusFirst()
    const showPending = () => controller.value.showPending()
    const itemClick = (event: MouseEvent, item: InboxItem) => emit('itemClick', event, item)
    const action = (event: MouseEvent, item: InboxItem, index: number) =>
      emit('action', event, item, index)

    // The slots handed down: the same while the app's are (`forwardedSlots`).
    const forwardHeader = forwardedSlots()
    const forwardList = forwardedSlots()

    return () => {
      const classes = props.classes ?? NO_CLASSES
      const icons = props.icons
      const resolver = props.iconResolver
      const actionError = state.actionError.value
      return h(
        'div',
        {
          'ref': root,
          'tabindex': -1,
          'data-inbox-page': '',
          'class': cn(styles.pageClass, classes.page),
          'onKeydown': onKeydown,
        },
        [
          h(
            InboxHeader,
            {
              variant: 'page',
              view: props.view,
              idPrefix: ids.tabs,
              listId: ids.list,
              url: props.syncUrl ? url.value : undefined,
              pageName: props.pageName,
              onNavigate: navigated,
              maxCount: props.maxCount,
              locale: locale.value,
              labels: labels.value,
              classes,
              icons,
              iconResolver: resolver,
            },
            forwardHeader({ tab: slots.tab, header: slots.header })
          ),
          h(ActionErrorBanner, {
            // A failure a toast already told (before the page mounted) is not told again.
            error: actionErrorAnnounced(actionError) ? null : (actionError as Error | null),
            labels: labels.value,
            onDismiss: state.clearActionError,
          }),
          h(
            'div',
            {
              'id': ids.list,
              'data-inbox-items': '',
              'aria-busy': state.loading.value || undefined,
            },
            [
              h(
                InboxListBody,
                {
                  state: shown,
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
                  loadMore: props.loadMore,
                  sticky: true,
                  snooze: props.snooze,
                  byDay: byDay.value,
                  onItemClick: itemClick,
                  onAction: action,
                  onShowPending: showPending,
                },
                forwardList({
                  item: slots.item,
                  empty: slots.empty,
                  loading: slots.loading,
                  error: slots.error,
                })
              ),
            ]
          ),
          selection.selecting.value
            ? h('div', { class: styles.listSelectionClass }, [
                h(SelectionBar, {
                  'view': props.view,
                  'selected': selection.selected.value,
                  'onUpdate:selected': selection.onChange,
                  'onDone': focusFirst,
                  'labels': labels.value,
                  'classes': classes,
                  'icons': icons,
                  'iconResolver': resolver,
                  'snooze': props.snooze,
                  'locale': locale.value,
                }),
              ])
            : null,
        ]
      )
    }
  },
})

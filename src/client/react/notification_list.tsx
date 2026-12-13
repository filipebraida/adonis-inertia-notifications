// Adapted from inertiaui/notifications (react/src/NotificationList.tsx), MIT, © Protone Media B.V.
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from 'react'

import type { SnoozeOption } from '../ui/inbox_item.js'
import { actionErrorAnnounced } from '../core/action_error_toasts.js'
import { cn } from '../ui/cn.js'
import type { InboxTabProps } from '../ui/inbox_header.js'
import {
  browserZone,
  claimListErrors,
  createListPageController,
  listPageStart,
  locationUrl,
  pageUrl,
  scrollerOf,
  warnInboxPropMissing,
  writtenServed,
  type NotificationListInitial,
  type WrittenUrl,
} from '../ui/list_page.js'
import { CENTER_LABEL_KEYS, handleListKeydown, keepFocus } from '../ui/notification_center.js'
import { rovingRows } from '../ui/roving_rows.js'
import * as styles from '../ui/classes.js'
import type { NotificationListClasses } from '../ui/classes.js'
import { inertInbox } from '../core/inert/inbox.js'
import { inbox as startInbox } from '../parts/inbox.js'
import { useClientBindings, useClientPart } from './use_part.js'
import { InboxHeader, type InboxHeaderRenderProps } from './inbox_header.js'
import {
  ActionErrorBanner,
  InboxListBody,
  useEventHandler,
  useListKeyHandlers,
  useMinuteClock,
  usePageVisible,
  useSeenTracking,
  useShallowStable,
  useTailVerification,
  type InboxListRenderProps,
} from './inbox_list.js'
import type { NotificationCenterLabels } from './notification_center.js'
import type { NotificationItemProps } from './notification_item.js'
import {
  InboxSnapshotContext,
  ViewInitialContext,
  useLabels,
  useLocale,
} from './notifications_provider.js'
import type { IconValue, ReactIconResolver } from './parts.js'
import { rootProps, useMergedRef, type RootAttributes } from './root_props.js'
import { SelectionBar } from './selection_bar.js'
import { useNotifications, useSharedState } from './use_notifications.js'
import { useSelection } from './use_selection.js'

export type { NotificationListInitial } from '../ui/list_page.js'
export type {
  InboxListEmptyProps as NotificationListEmptyProps,
  InboxListErrorProps as NotificationListErrorProps,
} from './inbox_list.js'

/** Texts of the list page, in place of the `inbox_*` translations. */
export type NotificationListLabels = Omit<NotificationCenterLabels, 'bell' | 'bellNew' | 'viewAll'>

export interface NotificationListProps
  extends InboxListRenderProps, RootAttributes<HTMLDivElement> {
  /** The view the page reads, apart from the panel's. Defaults to `page`. */
  view?: string
  /**
   * Reads the tab and category from the url (`?filter=`, `?tab=`,
   * `?category=`) and writes them back as they change, without a request.
   * Defaults to true. Off, the url is left alone.
   */
  syncUrl?: boolean
  /** The cursor parameter of the url, which a link to another tab leaves out. Defaults to `cursor` (`inbox.page()`'s). */
  pageName?: string
  /** Load the next page when the end of the list scrolls into view (the default), or with a "Load more" button. */
  loadMore?: 'scroll' | 'button'
  /** How far below the window (or the scroller), in pixels, the end of the list starts the next page. Defaults to 250. */
  buffer?: number
  /**
   * What scrolls the list, when it should not find it by itself: a function
   * that returns the element (`() => ref.current`), or `null` for the
   * window. It may answer `null` until the element exists. Without it the
   * list uses its nearest scrolling ancestor, else the window. Keep it stable.
   */
  scrollRoot?: () => HTMLElement | null
  /** Headings by day: Today, Yesterday, then the date. Defaults to true. */
  groupByDay?: boolean
  /**
   * The time zone of the days. Defaults to the browser's once hydrated; the
   * server render and hydration use the provider's `timeZone`, else UTC.
   */
  timeZone?: string
  /** Show the items with the same `group` key as one, with a toggle for the others. Defaults to true. */
  group?: boolean
  /** The highest number the tabs and the chips show; above it, "99+". Defaults to 99. */
  maxCount?: number
  /** The locale of the relative times, the dates and the numbers; the browser's by default. */
  locale?: string
  /**
   * The first page as the server rendered it (`inbox.page()`). Not loaded
   * again on the first page load or on a visit the server just answered;
   * otherwise it shows and reloads once in the background. Used only when
   * its scope is the url's.
   */
  initial?: NotificationListInitial | null
  labels?: NotificationListLabels
  classes?: NotificationListClasses
  /** Icons by name: for the items' `icon`, or replacing a built-in one (`empty`, `spinner`…). */
  icons?: Readonly<Record<string, IconValue>>
  /** Resolves the icons that `icons` does not have. Keep it stable: the items are memoized. */
  iconResolver?: ReactIconResolver | null
  /** A click on an item, before it opens. `event.preventDefault()` keeps it from opening. */
  onItemClick?: NotificationItemProps['onItemClick']
  /** A click on an item's action, before it runs. `event.preventDefault()` keeps it from running. */
  onAction?: NotificationItemProps['onAction']
  /** Replaces the bulk actions next to the tabs ("Mark all as read", the menu); the tabs stay. */
  renderHeader?: (props: InboxHeaderRenderProps) => ReactNode
  /** Replaces the content of each tab. */
  renderTab?: (tab: InboxTabProps) => ReactNode
  /** The snooze times the items and the selection bar offer, in place of the built-in ones. */
  snooze?: (now: Date) => SnoozeOption[]
}

const subscribeNothing = () => () => {}

const NO_CLASSES: NotificationListClasses = {}

/**
 * Every notification on a page of its own: the header (tabs and category
 * chips as links, bulk actions), the list with day headings and infinite
 * scroll (or a "Load more" button), a "N new" button for arrivals, and a
 * selection bar at the bottom of the window.
 *
 * The list comes from the client's store, so actions and real-time changes
 * show at once; the tab and category live in the url. With
 * `NotificationsProvider` the server renders the header, and with `initial`
 * the first page too.
 */
export function NotificationList({
  view: viewName = 'page',
  syncUrl = true,
  pageName = 'cursor',
  loadMore = 'scroll',
  buffer = 250,
  scrollRoot,
  groupByDay = true,
  timeZone,
  group = true,
  maxCount = 99,
  locale: localeProp,
  initial: initialProp,
  labels: labelsProp,
  classes: classesProp,
  icons: iconsProp,
  iconResolver,
  onItemClick,
  onAction,
  renderItem,
  renderEmpty,
  renderLoading,
  renderError,
  renderHeader,
  renderTab,
  snooze: snoozeProp,
  ref,
  ...attributes
}: NotificationListProps) {
  const inbox = useClientPart('inbox', 'NotificationList', inertInbox, startInbox)
  const bindings = useClientBindings()
  const snapshot = useContext(InboxSnapshotContext)
  const hydrated = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false
  )
  const shared = useSharedState(inbox)

  // The provider's url on the server and while hydrating, then the address bar or the url this list
  // wrote.
  const [written, setWritten] = useState<WrittenUrl | null>(null)
  const location = hydrated ? locationUrl() : undefined
  const url = pageUrl(location, snapshot?.url, written)

  // Once the address bar moves on, a later visit back to that address is the page's.
  useEffect(() => {
    if (writtenServed(written, location)) setWritten(null)
  }, [written, location])

  // The view starts on the url's scope, with the server's first page if it matches.
  const start = listPageStart({ given: initialProp, url, syncUrl, pageName, shared })
  const { wanted, wantedKey } = start
  // The scope by value, the page by identity: an inline `initial` does not restart the view.
  const initial = useMemo(() => start.initial, [start.key, start.items])
  const scoped = useMemo(() => (initial ? { view: viewName, initial } : null), [viewName, initial])

  const state = useNotifications({ view: viewName, initial })
  const selection = useSelection(viewName, { initial })
  const view = inbox.view(viewName)

  // Items are memoized: keep these inputs stable.
  const labels = useLabels(useShallowStable(labelsProp), CENTER_LABEL_KEYS)
  const locale = useLocale(localeProp)
  const classes = useShallowStable(classesProp) ?? NO_CLASSES
  const icons = useShallowStable(iconsProp)
  const itemClick = useEventHandler(onItemClick)
  const action = useEventHandler(onAction)
  // Called from clicks only, so one stable function serves the memoized items.
  const snooze = useEventHandler(snoozeProp)

  const id = useId()
  const ids = { list: `${id}-list`, tabs: `${id}-tab`, days: `${id}-day` }

  // The time until hydrated: the provider's (`counts.at`), else the store's
  // counts, else when this list first rendered.
  const [mountedAt] = useState(Date.now)
  const at = inbox.store.getSnapshot().counts.at
  // Ticks while the page is in front.
  const visible = usePageVisible()
  const now = useMinuteClock(visible, snapshot?.now ?? (at > 0 ? at : mountedAt))
  // Like the rows' times: the provider's zone (else UTC) until hydrated, then the browser's.
  const zone = timeZone ?? (hydrated ? browserZone() : (snapshot?.timeZone ?? 'UTC'))

  // No inbox (missing prop, or logged out): nothing will load, so show empty, not a spinner.
  const absent = state.inboxAbsent && !state.ready
  // Warn only when the prop is missing (`shareInbox` not wired). A `null`
  // prop means nobody is signed in.
  const missing = absent && !state.signedOut
  useEffect(() => {
    if (missing) warnInboxPropMissing(inbox)
  }, [missing, inbox])
  const shown = useMemo(
    () => (absent ? { ...state, loaded: true, loading: false, error: null } : state),
    [absent, state]
  )

  const root = useRef<HTMLDivElement | null>(null)
  const rootRef = useMergedRef(ref, root)
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null)

  const latest = useRef({ syncUrl, pageName, scrollRoot, loadMore, buffer, sentinel })
  useLayoutEffect(() => {
    latest.current = { syncUrl, pageName, scrollRoot, loadMore, buffer, sentinel }
  })
  // One controller per view, inbox and bindings, held in state: a memo
  // could be dropped, and with it the controller's history flag. Creating
  // one starts nothing.
  const create = () => ({
    view,
    inbox,
    bindings,
    controller: createListPageController({
      view,
      inbox,
      bindings,
      root: () => root.current,
      sentinel: () => latest.current.sentinel,
      settings: () => latest.current,
      onWritten: (next, forgotten) =>
        setWritten((kept) => (forgotten === undefined || kept === forgotten ? next : kept)),
    }),
  })
  const [page, setPage] = useState(create)
  let current = page
  if (page.view !== view || page.inbox !== inbox || page.bindings !== bindings) {
    current = create()
    setPage(current)
  }
  const controller = current.controller

  // Once the config is known, load the url's scope unless it already shows
  // it. The header's fallback runs first and loads the same scope.
  const ready = state.ready
  useEffect(() => {
    controller.loadScope(wanted)
    // `wanted` changes with `wantedKey`.
  }, [ready, wantedKey, controller])

  // A click on a tab or chip makes the next scope change add a history entry; others replace it.
  const scopeKey = `${state.filter}|${state.tab ?? ''}|${state.category ?? ''}`
  useEffect(() => {
    if (!syncUrl || !hydrated) return
    controller.writeScope({ filter: state.filter, tab: state.tab, category: state.category })
    // Only a change of scope writes the url.
  }, [scopeKey, syncUrl, hydrated])

  // Back and forward follow the url on the page's own path.
  useEffect(() => controller.afterRender())

  const onNavigate = useCallback(() => controller.navigated(), [controller])

  // Arrivals wait while the top is scrolled away; failed actions are this page's to tell.
  useEffect(() => controller.mount(), [controller])
  // Claimed while the page shows, cleared when it leaves; a change of `view` keeps it.
  useEffect(() => claimListErrors(inbox), [inbox])

  // Watched again after each change, so a page that does not fill the window
  // loads the next one too, and the root follows the scroller.
  useLayoutEffect(
    () => controller.observeSentinel(),
    [
      sentinel,
      loadMore,
      buffer,
      scrollRoot,
      controller,
      state.items,
      state.nextCursor,
      state.loading,
    ]
  )

  // A notification counts as seen once it was in the window for a second.
  const itemRef = useSeenTracking(inbox, () => null, hydrated)
  // Rows that may hold changes missed while realtime was down are re-read once in view.
  useTailVerification(
    view,
    state.verifyFrom,
    state.items,
    group,
    () => root.current,
    () => (root.current ? scrollerOf(root.current, latest.current.scrollRoot) : null),
    hydrated
  )

  useLayoutEffect(() => {
    const element = root.current
    if (!element) return
    const stopFocus = keepFocus(element)
    const stopRows = rovingRows(element)
    return () => {
      stopRows()
      stopFocus()
    }
  }, [])

  const keyHandlers = useListKeyHandlers(state, selection)
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) =>
    handleListKeydown(event.nativeEvent, keyHandlers, root.current)

  const focusFirst = useCallback(() => controller.focusFirst(), [controller])
  const showPending = useCallback(() => controller.showPending(), [controller])

  return (
    <ViewInitialContext.Provider value={scoped}>
      <div
        {...rootProps(attributes, {
          'ref': rootRef,
          'tabIndex': -1,
          'data-inbox-page': '',
          'className': cn(styles.pageClass, classes.page),
          'onKeyDown': onKeyDown,
        })}
      >
        <InboxHeader
          variant="page"
          view={viewName}
          idPrefix={ids.tabs}
          listId={ids.list}
          url={syncUrl ? url : undefined}
          pageName={pageName}
          onNavigate={onNavigate}
          maxCount={maxCount}
          locale={locale}
          labels={labels}
          classes={classes}
          icons={icons}
          iconResolver={iconResolver}
          renderTab={renderTab}
          renderHeader={renderHeader}
        />
        <ActionErrorBanner
          // A failure a toast already told (before the page mounted) is not told again.
          error={actionErrorAnnounced(state.actionError) ? null : state.actionError}
          onDismiss={state.clearActionError}
          labels={labels}
        />
        <div id={ids.list} data-inbox-items="" aria-busy={state.loading || undefined}>
          <InboxListBody
            state={shown}
            selection={selection}
            now={now}
            group={group}
            locale={locale}
            labels={labels}
            classes={classes}
            icons={icons}
            iconResolver={iconResolver}
            onItemClick={itemClick}
            onAction={action}
            itemRef={itemRef}
            sentinelRef={setSentinel}
            onShowPending={showPending}
            loadMore={loadMore}
            sticky
            snooze={snooze}
            byDay={groupByDay ? { timeZone: zone, idPrefix: ids.days } : null}
            renderItem={renderItem}
            renderEmpty={renderEmpty}
            renderLoading={renderLoading}
            renderError={renderError}
          />
        </div>
        {selection.selecting && (
          <div className={styles.listSelectionClass}>
            <SelectionBar
              view={viewName}
              selected={selection.selected}
              onChange={selection.onChange}
              onDone={focusFirst}
              labels={labels}
              classes={classes}
              icons={icons}
              iconResolver={iconResolver}
              snooze={snooze}
              locale={locale}
            />
          </div>
        )}
      </div>
    </ViewInitialContext.Provider>
  )
}

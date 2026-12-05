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

import type { InboxItem } from '../../wire.js'
import type { InboxFilter } from '../core/inbox_reducers.js'
import type { InboxViewInitial } from '../core/inbox_store.js'
import type { SnoozeOption } from '../ui/inbox_item.js'
import { actionErrorAnnounced } from '../core/action_error_toasts.js'
import { cn } from '../ui/cn.js'
import { listScope, type InboxTabProps } from '../ui/inbox_header.js'
import {
  browserZone,
  claimListErrors,
  createListPageController,
  hasCursor,
  locationUrl,
  sameScope,
  scrollerOf,
  warnInboxPropMissing,
} from '../ui/list_page.js'
import { CENTER_LABEL_KEYS, handleListKeydown, keepFocus } from '../ui/notification_center.js'
import * as styles from '../ui/classes.js'
import type { NotificationListClasses } from '../ui/classes.js'
import { resolveClientStores, type ClientStores } from '../core/client_stores.js'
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
import { SelectionBar } from './selection_bar.js'
import { useNotifications, useSharedState } from './use_notifications.js'
import { useSelection } from './use_selection.js'

export type {
  InboxListEmptyProps as NotificationListEmptyProps,
  InboxListErrorProps as NotificationListErrorProps,
} from './inbox_list.js'

/**
 * Texts of the list page, in place of the `inbox_*` translations: its
 * header, its list and day headings, its items and its selection bar.
 */
export type NotificationListLabels = Omit<NotificationCenterLabels, 'bell' | 'bellNew' | 'viewAll'>

/**
 * The first page the server rendered: what `inbox.page()` returns (its
 * scope and the `notifications` scroll prop), with the cursor of the next
 * page from the page's `scrollProps`.
 */
export interface NotificationListInitial {
  filter: InboxFilter
  tab: string | null
  category: string | null
  /** The `notifications` prop of `inbox.page()` (`{ data }`), or the items themselves. */
  notifications: { data: InboxItem[] } | InboxItem[]
  /** The cursor of the next page (`inbox.page()`'s `nextCursor`): `null` when there is none. */
  nextCursor?: string | null
  /**
   * The inbox's revision when the page was read (`inbox.page()`'s): what
   * tells the rows of a page the server just sent (kept) from any other
   * (reloaded once in the background).
   */
  revision?: string | null
  /** `inbox.page()`'s arrival marks, read before the rows (see `InboxViewInitial`). */
  latest?: string | null
  visible?: number
}

export interface NotificationListProps extends InboxListRenderProps {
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
   * What scrolls the list, when the list should not find it by itself:
   * a function that returns the element (`() => ref.current`,
   * `() => document.querySelector('#content')`), or `null` for the window.
   * Asked each time it matters, so it may answer `null` until the element
   * exists. Without it the list uses its nearest ancestor that really
   * scrolls (it clips and its content overflows it), else the window. Keep
   * it stable (a module function or `useCallback`).
   */
  scrollRoot?: () => HTMLElement | null
  /** Headings by day: Today, Yesterday, then the date. Defaults to true. */
  groupByDay?: boolean
  /**
   * The time zone of the days. Defaults to the browser's, once the page
   * hydrated; a server render (and the hydration) groups in UTC unless it
   * is given, so pass the user's when the server knows it.
   */
  timeZone?: string
  /** Show the items with the same `group` key as one, with a toggle for the others. Defaults to true. */
  group?: boolean
  /** The highest number the tabs and the chips show; above it, "99+". Defaults to 99. */
  maxCount?: number
  /** The locale of the relative times, the dates and the numbers; the browser's by default. */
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
  /**
   * The snooze times the items and the selection bar offer, from the
   * current time, in place of the built-in ones (`snoozeOptions`).
   */
  snooze?: (now: Date) => SnoozeOption[]
}

const subscribeNothing = () => () => {}

const NO_CLASSES: NotificationListClasses = {}

/** The scope a url asks for, as is (before the config says what exists). */
/**
 * Every notification on a page of its own: the header (tabs and category
 * chips as links, "Mark all as read", "Archive all"), the list with day
 * headings and infinite scroll (or a "Load more" button), a "N new" button
 * for what arrives while the page is scrolled down, and a selection bar
 * that stays at the bottom of the window.
 *
 * The list comes from the client's store (the inbox's JSON routes), so
 * actions and real-time changes show at once; the tab and category live in
 * the url, which changes without a request. With `NotificationsProvider`
 * the server renders the header with every tab and the right one current,
 * and with `initial` the first page too.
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
}: NotificationListProps) {
  const held = useRef<ClientStores | null>(null)
  const stores = (held.current = resolveClientStores(held.current))
  const snapshot = useContext(InboxSnapshotContext)
  const hydrated = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false
  )
  const shared = useSharedState(stores)

  // The page's url: the provider's on the server and while hydrating (what
  // the server rendered from), the address bar after. Right after this list
  // wrote one, Inertia writes it to the history a moment later: until the
  // address bar moves away from where it was, the written one counts.
  const [written, setWritten] = useState<{ href: string; from: string } | null>(null)
  const location = hydrated ? locationUrl() : undefined
  const url =
    location === undefined
      ? snapshot?.url
      : written !== null && written.from === location
        ? written.href
        : location

  // Once the address bar left where it was, the written url has served:
  // a later visit back to that address (`preserveState`) is the page's.
  useEffect(() => {
    if (written !== null && location !== undefined && location !== written.from) setWritten(null)
  }, [written, location])

  const wanted = syncUrl && url !== undefined ? listScope(url, shared) : null
  const wantedKey = wanted && `${wanted.filter}|${wanted.tab ?? ''}|${wanted.category ?? ''}`

  // Where the view starts: the url's scope, with the server's first page
  // when it is of that scope.
  const given = initialProp ?? null
  const givenItems = given
    ? Array.isArray(given.notifications)
      ? given.notifications
      : given.notifications?.data
    : undefined
  // Not a page reached through its cursor: those rows are not the list's top.
  const takesGiven =
    given !== null &&
    (wanted === null || sameScope(given, wanted)) &&
    !(syncUrl && url !== undefined && hasCursor(url, pageName))
  const initial = useMemo<InboxViewInitial | undefined>(() => {
    const scope = takesGiven ? given : wanted
    if (!scope) return undefined
    const start: InboxViewInitial = {
      filter: scope.filter,
      tab: scope.tab,
      category: scope.category,
    }
    if (takesGiven && Array.isArray(givenItems)) {
      start.items = givenItems
      start.nextCursor = given?.nextCursor ?? null
      start.revision = given?.revision
      if (given?.latest !== undefined) start.latest = given.latest
      if (given?.visible !== undefined) start.visible = given.visible
    }
    return start
    // The scope by value, the page by identity: an inline `initial` object
    // does not start the view over.
  }, [
    wantedKey,
    takesGiven,
    given?.filter,
    given?.tab,
    given?.category,
    givenItems,
    given?.nextCursor,
    given?.revision,
    given?.latest,
    given?.visible,
  ])
  const scoped = useMemo(() => (initial ? { view: viewName, initial } : null), [viewName, initial])

  const state = useNotifications({ view: viewName, initial })
  const selection = useSelection(viewName, { initial })
  const { inbox, bindings } = stores
  const view = inbox.view(viewName)

  // Items are memoized: inline objects and handlers keep their identity.
  // The texts: this list's own, then the provider's, then the global ones.
  const labels = useLabels(useShallowStable(labelsProp), CENTER_LABEL_KEYS)
  const locale = useLocale(localeProp)
  const classes = useShallowStable(classesProp) ?? NO_CLASSES
  const icons = useShallowStable(iconsProp)
  const itemClick = useEventHandler(onItemClick)
  const action = useEventHandler(onAction)
  // Called from clicks only: one stable function for the memoized items.
  const snooze = useEventHandler(snoozeProp)

  const id = useId()
  const ids = { list: `${id}-list`, tabs: `${id}-tab`, days: `${id}-day` }

  // The time of the server render until hydrated: the provider's (the
  // page's counts.at), else when this list first rendered.
  // Without a provider, the store's counts (a client render) or the time
  // this list first rendered: server-rendered rows need the provider.
  const [mountedAt] = useState(Date.now)
  const at = inbox.store.getSnapshot().counts.at
  // Ticks while the page is in front: a hidden tab starts no timer, and
  // reads the current time when it shows again.
  const visible = usePageVisible()
  const now = useMinuteClock(visible, snapshot?.now ?? (at > 0 ? at : mountedAt))
  const zone = timeZone ?? snapshot?.timeZone ?? (hydrated ? browserZone() : 'UTC')

  // The page has no inbox (its prop is missing, or the user logged out):
  // nothing will load, so the list is empty rather than loading forever.
  const absent = state.inboxAbsent && !state.ready
  // Worth a warning only when the page says nothing at all (the prop is
  // missing: `shareInbox` not wired, a page outside the middleware). A
  // `null` prop is the server saying nobody is signed in: nothing to fix.
  const missing = absent && !state.signedOut
  useEffect(() => {
    if (missing) warnInboxPropMissing(inbox)
  }, [missing, inbox])
  const shown = useMemo(
    () => (absent ? { ...state, loaded: true, loading: false, error: null } : state),
    [absent, state]
  )

  const root = useRef<HTMLDivElement | null>(null)
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null)

  const latest = useRef({ syncUrl, pageName, scrollRoot, loadMore, buffer, sentinel })
  useLayoutEffect(() => {
    latest.current = { syncUrl, pageName, scrollRoot, loadMore, buffer, sentinel }
  })
  // The url, back and forward, the arrivals held while scrolled and the
  // infinite scroll (`createListPageController`): one controller per view,
  // inbox and bindings, held in state (a memo is a cache React may drop,
  // and with it the controller's history flag). Creating one starts nothing,
  // so a new one is made while rendering when they change.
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
      onWritten: setWritten,
    }),
  })
  const [page, setPage] = useState(create)
  let current = page
  if (page.view !== view || page.inbox !== inbox || page.bindings !== bindings) {
    current = create()
    setPage(current)
  }
  const controller = current.controller

  // ---- loading --------------------------------------------------------------

  // Once the config is known, the view loads the url's scope unless it
  // already shows (or loads) it. The header's fallback, which runs first,
  // loads the same scope (`listScope`), so a stale link costs one request.
  const ready = state.ready
  useEffect(() => {
    controller.loadScope(wanted)
    // `wanted` changes with `wantedKey`.
  }, [ready, wantedKey, controller])

  // Whether the given rows are current is the store's to decide (`prime`):
  // kept on the first page load and when the server's page event for this
  // visit follows with their revision, reloaded once in every other case.

  // ---- the url --------------------------------------------------------------

  // A click on a tab or chip (`navigated`) makes the next change of scope
  // add a history entry; any other change replaces the current one.
  const scopeKey = `${state.filter}|${state.tab ?? ''}|${state.category ?? ''}`
  useEffect(() => {
    if (!syncUrl || !hydrated) return
    controller.writeScope({ filter: state.filter, tab: state.tab, category: state.category })
    // Only a change of scope writes the url.
  }, [scopeKey, syncUrl, hydrated])

  // Back and forward follow the url on the page's own path (`mount`).
  useEffect(() => controller.afterRender())

  const onNavigate = useCallback(() => controller.navigated(), [controller])

  // ---- the window (or the app's scrolling box): arrivals, infinite scroll, seen

  // Arrivals wait while the list's top is scrolled out of view, and failed
  // actions are this page's to tell while it shows (`mount`).
  useEffect(() => controller.mount(), [controller])
  // A failed action's message is the inbox's (every list shows it): claimed
  // while the page shows, cleared once it leaves; a change of `view` keeps it.
  useEffect(() => claimListErrors(inbox), [inbox])

  // The end of the list in view (or `buffer` pixels below it) loads the
  // next page. Watched again after each change, so a page that does not
  // fill the window loads the next one too, and so the root follows the
  // scroller (a box starts to scroll once the rows outgrow it); `loadMore`
  // ignores a call while a page loads.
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
  // Rows that may hold changes missed while realtime was down are read
  // again once the first of them scrolls into view.
  useTailVerification(
    view,
    state.verifyFrom,
    state.items,
    group,
    () => root.current,
    () => (root.current ? scrollerOf(root.current, latest.current.scrollRoot) : null),
    hydrated
  )

  // ---- focus and keyboard ------------------------------------------------------

  useLayoutEffect(() => {
    const element = root.current
    return element ? keepFocus(element) : undefined
  }, [])

  const keyHandlers = useListKeyHandlers(state, selection)
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) =>
    handleListKeydown(event.nativeEvent, keyHandlers, root.current)

  const focusFirst = useCallback(() => controller.focusFirst(), [controller])
  const showPending = useCallback(() => controller.showPending(), [controller])

  return (
    <ViewInitialContext.Provider value={scoped}>
      <div
        ref={root}
        tabIndex={-1}
        data-inbox-page=""
        className={cn(styles.pageClass, classes.page)}
        onKeyDown={onKeyDown}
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

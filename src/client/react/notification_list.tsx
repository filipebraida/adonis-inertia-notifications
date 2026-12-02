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
import { cn } from '../ui/cn.js'
import { listHref, listScope, type InboxScope, type InboxTabProps } from '../ui/inbox_header.js'
import { handleListKeydown, keepFocus } from '../ui/notification_center.js'
import * as styles from './classes.js'
import type { NotificationListClasses } from './classes.js'
import { resolveClientStores, type ClientStores } from './client.js'
import { InboxHeader, type InboxHeaderRenderProps } from './inbox_header.js'
import {
  ActionErrorBanner,
  InboxListBody,
  useEventHandler,
  useListKeyHandlers,
  useMinuteClock,
  useSeenTracking,
  useShallowStable,
  type InboxListRenderProps,
} from './inbox_list.js'
import type { NotificationCenterLabels } from './notification_center.js'
import type { NotificationItemProps } from './notification_item.js'
import { InboxSnapshotContext, ViewInitialContext } from './notifications_provider.js'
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
   * The inbox's revision when the page was read (`inbox.page()`'s). When the
   * store knows a newer one (a page restored from history), the rows show at
   * once and reload in the background.
   */
  revision?: string | null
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
  /** How far below the window, in pixels, the end of the list starts the next page. Defaults to 250. */
  buffer?: number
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
   * once, server-rendered, and not loaded again. Taken only when its scope
   * is the url's.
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
}

const subscribeNothing = () => () => {}

const NO_CLASSES: NotificationListClasses = {}

/** The scope a url asks for, as is (before the config says what exists). */
const urlScope = (url: string): InboxScope => listScope(url, NOT_READY)
const NOT_READY = { ready: false, tabs: [], allowedActions: [], categories: [] }

/** Whether a url carries the cursor parameter: it points into the list, not at its top. */
const hasCursor = (url: string, pageName: string) =>
  new URL(url, 'http://localhost').searchParams.has(pageName)

/** The missing inbox prop is reported once per page load. */
let warnedAbsent = false

const sameScope = (
  a: { filter: InboxFilter; tab: string | null; category: string | null },
  b: { filter: InboxFilter; tab: string | null; category: string | null }
) => a.filter === b.filter && a.tab === b.tab && a.category === b.category

const locationUrl = () => `${window.location.pathname}${window.location.search}`
const pathOf = (url: string) => new URL(url, 'http://localhost').pathname

/** The browser's time zone, read after hydration. */
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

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
  groupByDay = true,
  timeZone,
  group = true,
  maxCount = 99,
  locale,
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
  // Mounted while the page hydrates: the rows given are the server's, fresh.
  const [mountedHydrating] = useState(!hydrated)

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
  ])
  const scoped = useMemo(() => (initial ? { view: viewName, initial } : null), [viewName, initial])

  const state = useNotifications({ view: viewName, initial })
  const selection = useSelection(viewName, { initial })
  const { inbox, bindings } = stores
  const view = inbox.view(viewName)

  // Items are memoized: inline objects and handlers keep their identity.
  const labels = useShallowStable(labelsProp)
  const classes = useShallowStable(classesProp) ?? NO_CLASSES
  const icons = useShallowStable(iconsProp)
  const itemClick = useEventHandler(onItemClick)
  const action = useEventHandler(onAction)

  const id = useId()
  const ids = { list: `${id}-list`, tabs: `${id}-tab`, days: `${id}-day` }

  // The time of the server render until hydrated: the provider's (the
  // page's counts.at), else when this list first rendered.
  // Without a provider, the store's counts (a client render) or the time
  // this list first rendered: server-rendered rows need the provider.
  const [mountedAt] = useState(Date.now)
  const at = inbox.store.getSnapshot().counts.at
  const now = useMinuteClock(true, snapshot?.now ?? (at > 0 ? at : mountedAt))
  const zone = timeZone ?? snapshot?.timeZone ?? (hydrated ? browserZone() : 'UTC')

  // The page has no inbox (its prop is missing, or the user logged out):
  // nothing will load, so the list is empty rather than loading forever.
  const absent = state.inboxAbsent && !state.ready
  useEffect(() => {
    if (!absent || warnedAbsent) return
    warnedAbsent = true
    console.warn(
      '[adonis-inertia-notifications] inbox prop missing: wire shareInbox(ctx) or check auth'
    )
  }, [absent])
  const shown = useMemo(
    () => (absent ? { ...state, loaded: true, loading: false, error: null } : state),
    [absent, state]
  )

  const root = useRef<HTMLDivElement | null>(null)
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null)

  const latest = useRef({ state, selection, syncUrl, pageName })
  useLayoutEffect(() => {
    latest.current = { state, selection, syncUrl, pageName }
  })

  // ---- loading --------------------------------------------------------------

  // Once the config is known, the view loads the url's scope unless it
  // already shows (or loads) it. The header's fallback, which runs first,
  // loads the same scope (`listScope`), so a stale link costs one request.
  const ready = state.ready
  useEffect(() => {
    if (!inbox.store.getSnapshot().ready) return
    const live = view.store.getSnapshot()
    const target = wanted ?? { filter: live.filter, tab: live.tab, category: live.category }
    if (sameScope(live, target) && (live.loaded || live.loading)) return
    void view.load(target)
    // `wanted` changes with `wantedKey`.
  }, [ready, wantedKey, view, inbox])

  // Rows given by a page that may be old (one Inertia restored from the
  // history after the list left): shown at once, then loaded again in the
  // background, once. Old when the store knows another revision than the
  // page's, or saw changes since the server's last page (an action from
  // the bell, a realtime message while the list was away); without a
  // revision, whenever the list mounts after the app hydrated.
  const reloaded = useRef(false)
  const givenRevision = given?.revision
  useEffect(() => {
    if (reloaded.current || !takesGiven || !Array.isArray(givenItems)) return
    const live = view.store.getSnapshot()
    // Only rows this mount put in the view.
    if (live.items !== givenItems) return
    const store = inbox.store.getSnapshot()
    if (givenRevision !== undefined) {
      // Current while the revision matches and nothing changed since the
      // server's last page: a page the server just sent for this visit
      // resets `changes`, one restored from history does not.
      if (!store.ready) return
      // Restored by the browser or Inertia (back, forward, a prefetch): the
      // rows may predate changes this tab never heard of. Refreshed always.
      const restored = store.pageSource === 'history' || store.pageSource === 'cached'
      // The server's page for this visit is current as it is.
      if (!restored && store.pageSource === 'server') return
      if (!restored && store.revision === givenRevision && store.changes === 0) return
    } else if (mountedHydrating) {
      return
    }
    reloaded.current = true
    void view.reload()
  }, [ready, takesGiven, givenItems, givenRevision, mountedHydrating, view, inbox])

  // ---- the url --------------------------------------------------------------

  // Set by a click on a tab or chip: the next change of scope adds a
  // history entry. Any other change (the fallback of a stale link, a custom
  // header's `load`) replaces the current one.
  const pushNext = useRef(false)
  const scopeKey = `${state.filter}|${state.tab ?? ''}|${state.category ?? ''}`
  useEffect(() => {
    if (!syncUrl || !hydrated) return
    const current = locationUrl()
    const scope = { filter: state.filter, tab: state.tab, category: state.category }
    const push = pushNext.current
    pushNext.current = false
    // The url names the list shown, from its top (no cursor).
    if (sameScope(urlScope(current), scope) && !hasCursor(current, pageName)) return
    const href = `${listHref(scope, current, pageName)}${window.location.hash}`
    if (bindings.setUrl) bindings.setUrl(href, { replace: !push })
    else if (push) window.history.pushState(window.history.state, '', href)
    else window.history.replaceState(window.history.state, '', href)
    setWritten({ href, from: current })
    // Only a change of scope writes the url.
  }, [scopeKey, syncUrl, hydrated])

  // Back and forward: the list follows the url. Inertia 3.11 also renders
  // the page again from the history entry (`preserveState: false`: a new
  // list, which starts on the same scope and finds it loading), but only
  // after decrypting it, later; this covers history entries Inertia does
  // not restore. An entry of another page is that page's business.
  const ownPath = useRef<string | null>(null)
  useEffect(() => {
    ownPath.current = pathOf(locationUrl())
  })
  useEffect(() => {
    if (!syncUrl) return
    const onPopState = () => {
      const current = locationUrl()
      if (pathOf(current) !== ownPath.current) return
      setWritten(null)
      const live = view.store.getSnapshot()
      const target = listScope(current, inbox.store.getSnapshot())
      if (!sameScope(live, target) || (!live.loaded && !live.loading)) void view.load(target)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [syncUrl, view, inbox])

  const onNavigate = useCallback(() => {
    pushNext.current = true
    // Another tab starts at its top, as a visit to its link would.
    const element = root.current
    if (element && element.getBoundingClientRect().top < 0) {
      window.scrollBy({ top: element.getBoundingClientRect().top })
    }
  }, [])

  // ---- the window: arrivals, infinite scroll, seen ---------------------------

  // Arrivals wait behind the "N new" button while the top of the list is
  // scrolled out of the window, so rows do not move under the reader.
  useEffect(() => {
    let holding = false
    const check = () => {
      const element = root.current
      const scrolled = element !== null && element.getBoundingClientRect().top < 0
      if (scrolled === holding) return
      holding = scrolled
      view.holdArrivals(scrolled)
    }
    check()
    window.addEventListener('scroll', check, { passive: true })
    window.addEventListener('resize', check, { passive: true })
    return () => {
      window.removeEventListener('scroll', check)
      window.removeEventListener('resize', check)
      if (holding) view.holdArrivals(false)
    }
  }, [view])

  // The end of the list in view (or `buffer` pixels below it) loads the
  // next page. Watched again after each change, so a page that does not
  // fill the window loads the next one too; `loadMore` ignores a call while
  // a page loads.
  useLayoutEffect(() => {
    if (loadMore !== 'scroll' || !sentinel || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void view.loadMore()
      },
      { rootMargin: `0px 0px ${buffer}px 0px` }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [sentinel, loadMore, buffer, view, state.items, state.nextCursor, state.loading])

  // A notification counts as seen once it was in the window for a second.
  const itemRef = useSeenTracking(inbox, () => null, hydrated)

  // ---- focus and keyboard ------------------------------------------------------

  useLayoutEffect(() => {
    const element = root.current
    return element ? keepFocus(element) : undefined
  }, [])

  const keyHandlers = useListKeyHandlers(state, selection)
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) =>
    handleListKeydown(event.nativeEvent, keyHandlers, root.current)

  const focusFirst = useCallback(() => {
    const element = root.current
    const target = element?.querySelector<HTMLElement>('[data-inbox-item]') ?? element
    target?.focus({ preventScroll: true })
  }, [])

  const showPending = useCallback(() => {
    view.showPending()
    const element = root.current
    if (element) window.scrollBy({ top: element.getBoundingClientRect().top })
    requestAnimationFrame(focusFirst)
  }, [view, focusFirst])

  // A failed action's message is the store's (every list shows it): dealt
  // with once the page that showed it leaves.
  useEffect(
    () => () => {
      if (inbox.store.getSnapshot().actionError !== null) inbox.clearError()
    },
    [inbox]
  )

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
          error={state.actionError}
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
            />
          </div>
        )}
      </div>
    </ViewInitialContext.Provider>
  )
}

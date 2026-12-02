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
import type { InboxSharedState, InboxViewInitial } from '../core/inbox_store.js'
import { cn } from '../ui/cn.js'
import { fallbackScope, listHref, type InboxScope, type InboxTabProps } from '../ui/inbox_header.js'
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
  /** `usePage().scrollProps?.notifications?.nextPage`: `null` when there is no next page. */
  nextCursor?: string | null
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

const FILTERS: readonly string[] = ['all', 'unread', 'archived']

/** The scope a url asks for, before the config says which tab or category exists. */
function urlScope(url: string): InboxScope {
  const query = new URL(url, 'http://localhost').searchParams
  const filter = query.get('filter')
  return {
    filter: filter !== null && FILTERS.includes(filter) ? (filter as InboxFilter) : 'all',
    tab: query.get('tab') || null,
    category: query.get('category') || null,
  }
}

/**
 * The scope the page shows for a url: what it asks for, moved to every item
 * when the app does not offer it (an unknown tab, the archive without
 * archiving, a dropped category). The same rule as the header's fallback,
 * so the two never load different scopes. Before the shared prop is known,
 * the url's as is.
 */
function pageScope(url: string, shared: InboxSharedState): InboxScope {
  const asked = urlScope(url)
  return shared.ready ? (fallbackScope(shared, asked) ?? asked) : asked
}

const sameScope = (
  a: { filter: InboxFilter; tab: string | null; category: string | null },
  b: { filter: InboxFilter; tab: string | null; category: string | null }
) => a.filter === b.filter && a.tab === b.tab && a.category === b.category

const locationUrl = () => `${window.location.pathname}${window.location.search}`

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

  // The page's url: the provider's on the server and while hydrating (what
  // the server rendered from), the address bar after, or the last one this
  // list wrote (Inertia writes it to the history a moment later).
  const [ownUrl, setOwnUrl] = useState<string | null>(null)
  const url = ownUrl ?? (hydrated ? locationUrl() : snapshot?.url)

  const wanted = syncUrl && url !== undefined ? pageScope(url, shared) : null
  const wantedKey = wanted && `${wanted.filter}|${wanted.tab ?? ''}|${wanted.category ?? ''}`

  // Where the view starts: the url's scope, with the server's first page
  // when it is of that scope.
  const given = initialProp ?? null
  const givenItems = given
    ? Array.isArray(given.notifications)
      ? given.notifications
      : given.notifications?.data
    : undefined
  const takesGiven = given !== null && (wanted === null || sameScope(given, wanted))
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
  const selection = useSelection(viewName)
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
  const [mountedAt] = useState(Date.now)
  const now = useMinuteClock(true, snapshot?.now ?? mountedAt)
  const zone = timeZone ?? (hydrated ? browserZone() : 'UTC')

  const root = useRef<HTMLDivElement | null>(null)
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null)

  const latest = useRef({ state, selection, syncUrl, pageName })
  useLayoutEffect(() => {
    latest.current = { state, selection, syncUrl, pageName }
  })

  // ---- loading --------------------------------------------------------------

  // Once the config is known, the view loads the url's scope unless it
  // already shows (or loads) it. The header's fallback, which runs first,
  // loads the same scope (`pageScope`), so a stale link costs one request.
  const ready = state.ready
  useEffect(() => {
    if (!inbox.store.getSnapshot().ready) return
    const live = view.store.getSnapshot()
    const target = wanted ?? { filter: live.filter, tab: live.tab, category: live.category }
    if (sameScope(live, target) && (live.loaded || live.loading)) return
    void view.load(target)
    // `wanted` changes with `wantedKey`.
  }, [ready, wantedKey, view, inbox])

  // ---- the url --------------------------------------------------------------

  // Set by a click on a tab or chip: the next change of scope adds a
  // history entry. Any other change (the fallback of a stale link, a custom
  // header's `load`) replaces the current one.
  const pushNext = useRef(false)
  const scopeKey = `${state.filter}|${state.tab ?? ''}|${state.category ?? ''}`
  useEffect(() => {
    if (!syncUrl || !hydrated) return
    const current = locationUrl()
    const shown = { filter: state.filter, tab: state.tab, category: state.category }
    const push = pushNext.current
    pushNext.current = false
    if (sameScope(urlScope(current), shown)) return
    const href = listHref(shown, current, pageName)
    if (bindings.setUrl) bindings.setUrl(href, { replace: !push })
    else if (push) window.history.pushState(window.history.state, '', href)
    else window.history.replaceState(window.history.state, '', href)
    setOwnUrl(href)
    // Only a change of scope writes the url.
  }, [scopeKey, syncUrl, hydrated])

  // Back and forward: the list follows the url (Inertia also renders the
  // page again from the history entry, which starts on the same scope).
  useEffect(() => {
    if (!syncUrl) return
    const onPopState = () => {
      setOwnUrl(null)
      const live = view.store.getSnapshot()
      const target = pageScope(locationUrl(), inbox.store.getSnapshot())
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
    return () => {
      window.removeEventListener('scroll', check)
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
            state={state}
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

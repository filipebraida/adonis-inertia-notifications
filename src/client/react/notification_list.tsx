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
import { actionErrorAnnounced, claimActionErrors } from '../core/action_error_toasts.js'
import { cn } from '../ui/cn.js'
import { listHref, listScope, type InboxScope, type InboxTabProps } from '../ui/inbox_header.js'
import { CENTER_LABEL_KEYS, handleListKeydown, keepFocus } from '../ui/notification_center.js'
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
const urlScope = (url: string): InboxScope => listScope(url, NOT_READY)
const NOT_READY = { ready: false, tabs: [], allowedActions: [], categories: [] }

/** Whether a url carries the cursor parameter: it points into the list, not at its top. */
const hasCursor = (url: string, pageName: string) =>
  new URL(url, 'http://localhost').searchParams.has(pageName)

/** The clients whose missing inbox prop was reported: once per client (a page load). */
const warnedAbsent = new WeakSet<object>()

const sameScope = (
  a: { filter: InboxFilter; tab: string | null; category: string | null },
  b: { filter: InboxFilter; tab: string | null; category: string | null }
) => a.filter === b.filter && a.tab === b.tab && a.category === b.category

const locationUrl = () => `${window.location.pathname}${window.location.search}`
const pathOf = (url: string) => new URL(url, 'http://localhost').pathname

type ScrollRoot = (() => HTMLElement | null) | undefined

/**
 * What scrolls the list right now: the element `scrollRoot` names (`null`
 * from it is the window), or the nearest ancestor that is a real scroll
 * box, or `null` for the window.
 *
 * A real scroll box clips its content (`overflow-y: auto | scroll`) and has
 * more content than height. The second half matters: `overflow-x: hidden`
 * alone makes the computed `overflow-y` `auto` (CSS), so a wrapper that
 * only hides horizontal overflow would pass for a scroller while it grows
 * with its content and never scrolls. Taken for one, the end of the list
 * would always be "in view" inside it (every page loads at once), its
 * scroll events would never come, and scrolling it back would do nothing.
 * Asked each time (never cached): a box starts to scroll when the list
 * outgrows it, and a layout may change.
 */
function scrollerOf(element: HTMLElement, scrollRoot: ScrollRoot): HTMLElement | null {
  if (scrollRoot) return scrollRoot()
  for (let el = element.parentElement; el; el = el.parentElement) {
    if (el === document.body || el === document.documentElement) break
    if (el.scrollHeight <= el.clientHeight) continue
    if (/(auto|scroll|overlay)/.test(getComputedStyle(el).overflowY)) return el
  }
  return null
}

/** How far the list's top is below the top of what scrolls it (negative once scrolled past). */
function offsetInScroller(element: HTMLElement, scrollRoot: ScrollRoot): number {
  const scroller = scrollerOf(element, scrollRoot)
  const top = scroller ? scroller.getBoundingClientRect().top : 0
  return element.getBoundingClientRect().top - top
}

/** Scrolls what scrolls the list so its top is at the top again. */
function scrollToList(element: HTMLElement, scrollRoot: ScrollRoot) {
  const by = { top: offsetInScroller(element, scrollRoot) }
  const scroller = scrollerOf(element, scrollRoot)
  if (scroller) scroller.scrollBy(by)
  else window.scrollBy(by)
}

/** Whether the page is in front (`document.visibilityState`). */
const pageVisible = () => document.visibilityState !== 'hidden'

function subscribeVisibility(listener: () => void) {
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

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
  const visible = useSyncExternalStore(subscribeVisibility, pageVisible, () => true)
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
    if (!missing || warnedAbsent.has(inbox)) return
    warnedAbsent.add(inbox)
    console.warn(
      '[adonis-inertia-notifications] inbox prop missing: wire shareInbox(ctx) or check auth'
    )
  }, [missing, inbox])
  const shown = useMemo(
    () => (absent ? { ...state, loaded: true, loading: false, error: null } : state),
    [absent, state]
  )

  const root = useRef<HTMLDivElement | null>(null)
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null)

  const latest = useRef({ state, selection, syncUrl, pageName, scrollRoot })
  useLayoutEffect(() => {
    latest.current = { state, selection, syncUrl, pageName, scrollRoot }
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

  // Whether the given rows are current is the store's to decide (`prime`):
  // kept on the first page load and when the server's page event for this
  // visit follows with their revision, reloaded once in every other case.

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
    const { scrollRoot: named } = latest.current
    if (element && offsetInScroller(element, named) < 0) scrollToList(element, named)
  }, [])

  // ---- the window (or the app's scrolling box): arrivals, infinite scroll, seen

  // Arrivals wait behind the "N new" button while the top of the list is
  // scrolled out of view, so rows do not move under the reader. Which
  // element scrolls is asked at each check, and the scroll is heard in the
  // capture phase at the window: it sees the window's own scroll and the
  // scroll of any element (which does not bubble), whichever ancestor turns
  // out to scroll the list, now or after the layout changed.
  //
  // That listener hears every scroll of the page, and a check walks the
  // ancestors reading layout (scrollHeight, computed styles), so it is kept
  // cheap: a scroll of a box that does not contain the list (a sidebar, a
  // code block) cannot move it and is ignored, and the rest are coalesced
  // into one check per animation frame.
  useEffect(() => {
    let holding = false
    let frame: number | null = null
    const check = () => {
      frame = null
      const element = root.current
      const scrolled = element !== null && offsetInScroller(element, latest.current.scrollRoot) < 0
      if (scrolled === holding) return
      holding = scrolled
      view.holdArrivals(scrolled)
    }
    const schedule = () => {
      if (frame === null) frame = requestAnimationFrame(check)
    }
    const onScroll = (event: Event) => {
      // The window is not a Node; the document and its root element contain the list.
      const target = event.target
      const element = root.current
      if (target instanceof Node && element !== null && !target.contains(element)) return
      schedule()
    }
    check()
    const options = { capture: true, passive: true }
    window.addEventListener('scroll', onScroll, options)
    window.addEventListener('resize', schedule, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll, options)
      window.removeEventListener('resize', schedule)
      if (frame !== null) cancelAnimationFrame(frame)
      if (holding) view.holdArrivals(false)
    }
  }, [view])

  // The end of the list in view (or `buffer` pixels below it) loads the
  // next page. Watched again after each change, so a page that does not
  // fill the window loads the next one too, and so the root follows the
  // scroller (a box starts to scroll once the rows outgrow it); `loadMore`
  // ignores a call while a page loads.
  useLayoutEffect(() => {
    if (loadMore !== 'scroll' || !sentinel || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void view.loadMore()
      },
      {
        root: scrollerOf(sentinel, scrollRoot) ?? undefined,
        rootMargin: `0px 0px ${buffer}px 0px`,
      }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [sentinel, loadMore, buffer, scrollRoot, view, state.items, state.nextCursor, state.loading])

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

  const focusFirst = useCallback(() => {
    const element = root.current
    const target = element?.querySelector<HTMLElement>('[data-inbox-item]') ?? element
    target?.focus({ preventScroll: true })
  }, [])

  const showPending = useCallback(() => {
    view.showPending()
    const element = root.current
    if (element) scrollToList(element, latest.current.scrollRoot)
    requestAnimationFrame(focusFirst)
  }, [view, focusFirst])

  // A failed action's message is the store's (every list shows it): dealt
  // with once the page that showed it leaves. While the page is on screen
  // its banner tells a failure, so the failed action's toast stays away.
  useEffect(() => {
    const release = claimActionErrors(inbox)
    return () => {
      release()
      if (inbox.store.getSnapshot().actionError !== null) inbox.clearError()
    }
  }, [inbox])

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

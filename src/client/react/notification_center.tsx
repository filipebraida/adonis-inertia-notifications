// Adapted from inertiaui/notifications (react/src/NotificationCenter.tsx), MIT, © Protone Media B.V.
import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'

import type { InboxCounts } from '../../wire.js'
import { actionErrorAnnounced, claimActionErrors } from '../core/action_error_toasts.js'
import { openPanel } from '../core/arrival_toasts.js'
import { isModifiedClick } from '../core/toast_store.js'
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
  bellLabel,
  CENTER_LABEL_KEYS,
  createNotificationCenterController,
  handleListKeydown,
  keepFocus,
  listLabel,
  supportsPopover,
  type InboxListLabels,
  type Placement,
} from '../ui/notification_center.js'
import * as styles from '../ui/classes.js'
import type { NotificationCenterClasses } from '../ui/classes.js'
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
import type { NotificationItemProps } from './notification_item.js'
import { useLabels, useLocale } from './notifications_provider.js'
import { Icon, type IconValue, type ReactIconResolver } from './parts.js'
import { SelectionBar } from './selection_bar.js'
import { useNotifications } from './use_notifications.js'
import { useSelection } from './use_selection.js'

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

/** What `renderTrigger` receives: the content of the bell button. */
export interface NotificationCenterTriggerProps {
  open: boolean
  /** The count the badge shows, as chosen with the `count` prop. */
  count: number
  counts: InboxCounts
}

/** What `renderBadge` receives. It renders only while the count is above zero (and `badge` is not `none`). */
export interface NotificationCenterBadgeProps {
  count: number
  /** The count as the built-in badge shows it, such as "99+". */
  text: string
}

/**
 * What `renderHeader` receives: everything the header row (the title, "Mark
 * all as read" and the "More actions" menu) needs, plus `close()`. Only
 * that row is replaced: the tabs and the category chips stay below it.
 * Give your heading `id={titleId}`: it names the panel and its tab list.
 */
export interface NotificationCenterHeaderProps extends InboxHeaderRenderProps {
  close(): void
}

/** What `renderFooter` receives: the bottom of the panel. */
export interface NotificationCenterFooterProps {
  href: string | undefined
  close(): void
}

export interface NotificationCenterProps extends InboxListRenderProps {
  /**
   * The view the panel reads (its list, tab, pages, held arrivals and seen
   * tracking). Defaults to `center`. Two bells on the same view share all
   * of that on purpose: the same component rendered twice (a header and a
   * sidebar) shows one list, loaded once. Give each its own view when they
   * must not follow each other, such as a mobile and a desktop header
   * mounted together: `<NotificationCenter view="mobile" />`.
   */
  view?: string
  /** The url of the page with every notification: the panel's footer links to it. */
  href?: string
  /** What the bell shows when there are notifications: the number, a dot, or nothing. Defaults to `count`. */
  badge?: 'count' | 'dot' | 'none'
  /** What the badge counts: those not seen yet (the default), or every unread one. */
  count?: 'unseen' | 'unread'
  /** The highest number the badge, the tabs and the chips show; above it, "99+". Defaults to 99. */
  maxCount?: number
  /** Show the items with the same `group` key as one, with a toggle for the others. Defaults to true. */
  group?: boolean
  /** Where the panel opens next to the bell, such as `bottom-end` (the default). It flips when there is no room. */
  placement?: Placement
  /** Opens or closes the panel from elsewhere. Pair it with `onOpenChange`. */
  open?: boolean
  /** Runs after the panel opened or closed. */
  onOpenChange?: (open: boolean) => void
  /** Texts, in place of the translations. */
  labels?: NotificationCenterLabels
  /** Class names added to the parts. */
  classes?: NotificationCenterClasses
  /** Icons by name: for the items' `icon`, or replacing a built-in one (`bell`, `empty`, `spinner`…). */
  icons?: Readonly<Record<string, IconValue>>
  /**
   * Resolves the icons that `icons` does not have, in place of the global
   * `setIconResolver()`. Keep it stable (a module function or `useCallback`):
   * the items are memoized.
   */
  iconResolver?: ReactIconResolver | null
  /** The locale of the relative times and the numbers; the browser's by default. */
  locale?: string
  /** A click on an item, before it opens. `event.preventDefault()` keeps it from opening. */
  onItemClick?: NotificationItemProps['onItemClick']
  /** A click on an item's action, before it runs. `event.preventDefault()` keeps it from running. */
  onAction?: NotificationItemProps['onAction']
  /** Replaces the content of the bell button (the icon and the badge). */
  renderTrigger?: (props: NotificationCenterTriggerProps) => ReactNode
  /** Replaces the badge. */
  renderBadge?: (props: NotificationCenterBadgeProps) => ReactNode
  /**
   * Replaces the header row: the title, "Mark all as read" and the "More
   * actions" menu. The tabs and the category chips stay below it.
   */
  renderHeader?: (props: NotificationCenterHeaderProps) => ReactNode
  /** Replaces the content of each tab of the built-in header. */
  renderTab?: (tab: InboxTabProps) => ReactNode
  /** Replaces the bottom of the panel, which links to `href` by default. */
  renderFooter?: (props: NotificationCenterFooterProps) => ReactNode
  /**
   * The snooze times the items and the selection bar offer, from the
   * current time, in place of the built-in ones (`snoozeOptions`).
   */
  snooze?: (now: Date) => SnoozeOption[]
}

const subscribeNothing = () => () => {}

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
 * shows once the page hydrated. Either way the markup matches. The panel
 * renders only in the browser, through a
 * portal into an element of its own that follows the bell into an open
 * modal dialog. Without the Popover API the bell is a link to `href`.
 */
export function NotificationCenter({
  view: viewName = DEFAULT_CENTER_VIEW,
  href,
  badge = 'count',
  count = 'unseen',
  maxCount = 99,
  group = true,
  placement = 'bottom-end',
  open: openProp,
  onOpenChange,
  labels: labelsProp,
  classes: classesProp,
  icons: iconsProp,
  iconResolver,
  locale: localeProp,
  onItemClick,
  onAction,
  renderItem,
  renderEmpty,
  renderLoading,
  renderError,
  renderTrigger,
  renderBadge,
  renderHeader,
  renderTab,
  renderFooter,
  snooze: snoozeProp,
}: NotificationCenterProps) {
  const held = useRef<ClientStores | null>(null)
  const stores = (held.current = resolveClientStores(held.current))
  const state = useNotifications({ view: viewName })
  const selection = useSelection(viewName)

  const hydrated = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false
  )
  // Read after hydration, so the server's bell and the first client render agree.
  const popover = useSyncExternalStore(subscribeNothing, supportsPopover, () => true)
  // Created here, never placed by React: the controller appends it and
  // moves it into a modal dialog around the bell. `null` on the server.
  const [host] = useState(() =>
    typeof window === 'undefined' || typeof document === 'undefined'
      ? null
      : document.createElement('div')
  )

  const id = useId()
  const ids = {
    panel: `${id}-panel`,
    title: `${id}-title`,
    list: `${id}-list`,
    tabs: `${id}-tab`,
  }

  const [open, setOpen] = useState(false)
  // Ticks while the panel is open and the page is in front.
  const visible = usePageVisible()
  const now = useMinuteClock(open && visible)

  // Items are memoized: inline objects and handlers keep their identity.
  // The texts: this bell's own, then the provider's, then the global ones.
  const labels = useLabels(useShallowStable(labelsProp), CENTER_LABEL_KEYS)
  const locale = useLocale(localeProp)
  const classes = useShallowStable(classesProp) ?? NO_CLASSES
  const icons = useShallowStable(iconsProp)
  // Called while rendering, so passed as given (keep it stable): a wrapper
  // reading a ref would lag one render behind. Only event handlers go
  // through `useEventHandler`.
  const resolver = iconResolver
  const itemClick = useEventHandler(onItemClick)
  const action = useEventHandler(onAction)
  // Called from clicks only: one stable function for the memoized items.
  const snooze = useEventHandler(snoozeProp)

  const trigger = useRef<HTMLElement | null>(null)
  const panel = useRef<HTMLDivElement | null>(null)
  const scroller = useRef<HTMLDivElement | null>(null)
  const sentinel = useRef<HTMLDivElement | null>(null)
  const bellRef = useCallback((el: HTMLElement | null) => {
    trigger.current = el
  }, [])

  // What the controller's callbacks read: the latest render's values.
  const latest = useRef({ state, selection, onOpenChange, placement, stores })
  useLayoutEffect(() => {
    latest.current = { state, selection, onOpenChange, placement, stores }
  })

  // The arrival toasts' hold while this panel is open, and its claim on
  // failed actions: the open panel's banner tells them, so no toast does.
  const releasePanel = useRef<(() => void) | null>(null)
  const releaseErrors = useRef<(() => void) | null>(null)
  // Reads only refs and state setters, so one function serves every render.
  const changeOpen = useCallback((next: boolean) => {
    const current = latest.current
    setOpen(next)
    if (next) {
      releasePanel.current ??= openPanel(current.stores.inbox)
      releaseErrors.current ??= claimActionErrors(current.stores.inbox)
      // The panel keeps what it loaded: arrivals and changes reach it while closed.
      if (!current.state.loaded && !current.state.loading) void current.state.load()
    } else {
      releasePanel.current?.()
      releasePanel.current = null
      releaseErrors.current?.()
      releaseErrors.current = null
      // The selection lasts while the panel shows (as the reference).
      current.selection.clear()
      // A failed action's message is the store's (every list shows the same
      // one): it is dealt with once the panel that showed it closes.
      if (current.state.actionError !== null) current.state.clearActionError()
    }
    current.onOpenChange?.(next)
  }, [])

  const [controller] = useState(() =>
    createNotificationCenterController({
      trigger: () => trigger.current,
      panel: () => panel.current,
      host: () => host,
      placement: () => latest.current.placement,
      onOpenChange: changeOpen,
      onEnd: () => void latest.current.state.loadMore(),
      // Arrivals wait behind the "N new" button while the list is scrolled away from its top.
      onScrolledChange: (scrolled) => latest.current.state.holdArrivals(scrolled),
      onNavigate: (listener) => latest.current.stores.bindings.onPage(() => listener()),
    })
  )

  useLayoutEffect(() => {
    if (!host || !hydrated) return
    const dispose = controller.mount()
    const element = panel.current
    const stop = element ? keepFocus(element) : () => {}
    return () => {
      stop()
      dispose()
      host.remove()
      releasePanel.current?.()
      releasePanel.current = null
      releaseErrors.current?.()
      releaseErrors.current = null
    }
  }, [host, hydrated, controller])

  // The `open` prop opens or closes the panel.
  useLayoutEffect(() => {
    if (!hydrated) return
    if (openProp === true) controller.open()
    else if (openProp === false) controller.close()
  }, [openProp, hydrated, controller])

  useLayoutEffect(() => controller.place(), [placement, controller])

  // Another tab or category starts at the top, with the held arrivals shown.
  const scopeKey = `${state.filter}|${state.tab ?? ''}|${state.category ?? ''}`
  const shownScope = useRef(scopeKey)
  useLayoutEffect(() => {
    if (shownScope.current === scopeKey) return
    shownScope.current = scopeKey
    controller.scrollToTop()
  }, [scopeKey, controller])

  // The sentinel comes and goes with the list's state: watched again after each change.
  const hasItems = state.items.length > 0
  useLayoutEffect(
    () => controller.observe(open ? sentinel.current : null),
    [state.items, state.nextCursor, state.error, state.loading, hasItems, open, controller]
  )

  const itemRef = useSeenTracking(stores.inbox, () => scroller.current, open)
  // Rows that may hold changes missed while realtime was down are read
  // again once the first of them scrolls into view.
  useTailVerification(
    stores.inbox.view(viewName),
    state.verifyFrom,
    state.items,
    group,
    () => scroller.current,
    () => scroller.current,
    open
  )
  const keyHandlers = useListKeyHandlers(state, selection)

  const close = useCallback(() => controller.close(), [controller])
  const showPending = useCallback(() => {
    latest.current.state.showPending()
    controller.scrollToTop({ focusFirst: true })
  }, [controller])
  // After a batch or a clear, the bar leaves with the focused button: focus goes back to the list.
  const focusList = useCallback(() => {
    const root = panel.current
    const target = root?.querySelector<HTMLElement>('[data-inbox-item]') ?? root ?? null
    target?.focus({ preventScroll: true })
  }, [])

  const onPanelKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (controller.handleKeydown(event.nativeEvent)) {
      event.stopPropagation()
      return
    }
    handleListKeydown(event.nativeEvent, keyHandlers, panel.current)
  }
  const onBellKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (controller.handleKeydown(event.nativeEvent)) event.stopPropagation()
  }

  // ---- the bell -----------------------------------------------------------

  const badgeCount = state.counts[count]
  // "Paused" on the first render is the server's (its snapshot judges the
  // pause by the counts' stamp), so a pause that ended before hydration
  // leaves only after it; the store's timer ends it on time afterwards.
  const paused = state.pausedUntil !== null
  const bellName = bellLabel(state.counts, {
    count,
    max: maxCount,
    locale,
    paused,
    labels: { bell: labels?.bell, bellNew: labels?.bellNew, bellPaused: labels?.bellPaused },
  })
  const shownBadge = badge !== 'none' && badgeCount > 0
  const bellContent = renderTrigger ? (
    renderTrigger({ open, count: badgeCount, counts: state.counts })
  ) : (
    <>
      <Icon
        name={paused ? 'paused' : 'bell'}
        context="inbox"
        icons={icons}
        resolver={resolver}
        className={styles.bellIconClass}
      />
      {shownBadge && renderBadge
        ? renderBadge({ count: badgeCount, text: badgeText(badgeCount, maxCount, locale) })
        : null}
      {shownBadge && !renderBadge && badge === 'count' && (
        <span
          data-inbox-badge=""
          aria-hidden="true"
          className={cn(styles.badgeClass, classes.badge)}
        >
          {badgeText(badgeCount, maxCount, locale)}
        </span>
      )}
      {shownBadge && !renderBadge && badge === 'dot' && (
        <span
          data-inbox-badge=""
          aria-hidden="true"
          className={cn(styles.badgeDotClass, classes.badge)}
        />
      )}
    </>
  )

  const bellClass = cn(styles.bellClass, classes.bell)
  let bell: ReactNode
  if (popover) {
    bell = (
      <button
        ref={bellRef}
        type="button"
        popoverTarget={ids.panel}
        aria-haspopup="dialog"
        aria-controls={ids.panel}
        aria-label={bellName}
        data-inbox-bell=""
        data-inbox-paused={paused ? '' : undefined}
        className={bellClass}
        onKeyDown={onBellKeyDown}
      >
        {bellContent}
      </button>
    )
  } else if (href !== undefined) {
    // Without the Popover API the panel cannot open: the bell leads to the full page.
    bell = (
      <a
        href={href}
        aria-label={bellName}
        data-inbox-bell=""
        data-inbox-paused={paused ? '' : undefined}
        className={bellClass}
      >
        {bellContent}
      </a>
    )
  } else {
    bell = (
      <button
        type="button"
        aria-label={bellName}
        aria-disabled="true"
        data-inbox-bell=""
        data-inbox-paused={paused ? '' : undefined}
        className={bellClass}
      >
        {bellContent}
      </button>
    )
  }

  // ---- the panel ----------------------------------------------------------

  const scope: InboxScope = { filter: state.filter, tab: state.tab, category: state.category }
  const header = (
    <InboxHeader
      variant="panel"
      view={viewName}
      titleId={ids.title}
      idPrefix={ids.tabs}
      listId={ids.list}
      open={open}
      maxCount={maxCount}
      locale={locale}
      labels={labels}
      classes={classes}
      icons={icons}
      iconResolver={resolver}
      renderTab={renderTab}
      renderHeader={renderHeader && ((props) => renderHeader({ ...props, close }))}
    />
  )

  const footer = renderFooter
    ? renderFooter({ href, close })
    : href !== undefined && (
        <a
          href={href}
          data-inbox-view-all=""
          className={cn(styles.footerClass, classes.footer)}
          onClick={(event: MouseEvent<HTMLAnchorElement>) => {
            // A plain click visits through Inertia; a modified one is the browser's.
            if (event.defaultPrevented || isModifiedClick(event)) return
            event.preventDefault()
            stores.bindings.visit(href, {})
          }}
        >
          {listLabel(labels, 'viewAll')}
        </a>
      )

  const panelElement = (
    <div
      id={ids.panel}
      ref={panel}
      popover="auto"
      role="dialog"
      aria-labelledby={ids.title}
      tabIndex={-1}
      data-inbox-panel=""
      className={cn(styles.panelClass, classes.panel)}
      onKeyDown={onPanelKeyDown}
    >
      <div className={styles.panelBodyClass}>
        {header}
        <ActionErrorBanner
          // A failure a toast already told (the panel was closed) is not told again.
          error={actionErrorAnnounced(state.actionError) ? null : state.actionError}
          onDismiss={state.clearActionError}
          labels={labels}
        />
        <div
          id={ids.list}
          ref={scroller}
          data-inbox-scroller=""
          // The header's tabs control it (a custom header row keeps them).
          role="tabpanel"
          aria-labelledby={inboxTabId(ids.tabs, scope)}
          aria-busy={state.loading || undefined}
          className={styles.scrollerClass}
        >
          <InboxListBody
            state={state}
            selection={selection}
            now={now}
            group={group}
            locale={locale}
            labels={labels}
            classes={classes}
            icons={icons}
            iconResolver={resolver}
            onItemClick={itemClick}
            onAction={action}
            itemRef={itemRef}
            sentinelRef={sentinel}
            onShowPending={showPending}
            snooze={snooze}
            renderItem={renderItem}
            renderEmpty={renderEmpty}
            renderLoading={renderLoading}
            renderError={renderError}
          />
        </div>
        <SelectionBar
          view={viewName}
          selected={selection.selected}
          onChange={selection.onChange}
          onDone={focusList}
          labels={labels}
          classes={classes}
          icons={icons}
          iconResolver={resolver}
          snooze={snooze}
          locale={locale}
        />
        {footer}
      </div>
    </div>
  )

  return (
    <div data-inbox="" className="inline-flex">
      {bell}
      {host && hydrated && popover && createPortal(panelElement, host)}
    </div>
  )
}

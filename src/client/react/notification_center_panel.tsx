// Adapted from inertiaui/notifications (react/src/NotificationCenter.tsx), MIT, © Protone Media
// B.V.
// The center's panel: everything that reads the list. The bell lives in `notification_center.tsx`
// and reads only the counts.
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'

import { actionErrorAnnounced } from '../core/action_error_toasts.js'
import { isModifiedClick } from '../core/toast_store.js'
import { cn } from '../ui/cn.js'
import { inboxTabId, type InboxScope } from '../ui/inbox_header.js'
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
import * as styles from '../ui/classes.js'
import type { NotificationCenterClasses } from '../ui/classes.js'
import { inertInbox } from '../core/inert/inbox.js'
import { inbox as startInbox } from '../parts/inbox.js'
import { useClientBindings, useClientPart } from './use_part.js'
import { InboxHeader } from './inbox_header.js'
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
} from './inbox_list.js'
import type { NotificationCenterProps } from './notification_center.js'
import type { RootAttributes } from './root_props.js'
import { useLabels, useLocale } from './provided.js'
import { SelectionBar } from './selection_bar.js'
import { useNotifications } from './use_notifications.js'
import { useSelection } from './use_selection.js'

/** The ids the bell and the panel share. */
export interface CenterIds {
  panel: string
  title: string
  list: string
  tabs: string
}

/** Internal: what the bell hands its panel, besides the center's own props. */
export interface NotificationCenterPanelProps extends Omit<
  NotificationCenterProps,
  | 'badge'
  | 'count'
  | 'renderTrigger'
  | 'renderBadge'
  | 'view'
  | 'maxCount'
  | 'group'
  | 'placement'
  | keyof RootAttributes<HTMLDivElement>
> {
  view: string
  maxCount: number
  group: boolean
  placement: Placement
  ids: CenterIds
  /** The bell button. */
  trigger: RefObject<HTMLElement | null>
  /** Whether the panel is open: the bell's state, so its `renderTrigger` sees it too. */
  shown: boolean
  onShownChange(open: boolean): void
  /** Filled with the panel's Escape handling, which the bell's keydown calls. */
  keys: { current: ((event: globalThis.KeyboardEvent) => boolean) | null }
  /** Set when the bell was clicked before the panel loaded: it opens once mounted. */
  openOnMount?: { current: boolean }
}

const NO_CLASSES: NotificationCenterClasses = {}

/**
 * Internal: the center's panel, a `popover="auto"` dialog in a portal that
 * follows the bell into an open modal dialog. Rendered by the bell once
 * hydrated, with the Popover API. While open it holds the arrival toasts
 * (`panelOpen` in the counts) and claims failed actions.
 */
export function NotificationCenterPanel({
  view: viewName,
  href,
  group,
  placement,
  maxCount,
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
  renderHeader,
  renderTab,
  renderFooter,
  snooze: snoozeProp,
  ids,
  trigger,
  shown: open,
  onShownChange,
  keys,
  openOnMount,
}: NotificationCenterPanelProps) {
  const inbox = useClientPart('inbox', 'NotificationCenter', inertInbox, startInbox)
  const bindings = useClientBindings()
  const state = useNotifications({ view: viewName })
  const selection = useSelection(viewName)

  // Never placed by React: the controller appends it, and moves it into a modal dialog.
  const [host] = useState(() => document.createElement('div'))

  // Ticks while the panel is open and the page is in front.
  const visible = usePageVisible()
  const now = useMinuteClock(open && visible)

  // Items are memoized: keep these inputs stable.
  const labels = useLabels(useShallowStable(labelsProp), CENTER_LABEL_KEYS)
  const locale = useLocale(localeProp)
  const classes = useShallowStable(classesProp) ?? NO_CLASSES
  const icons = useShallowStable(iconsProp)
  // Called while rendering, so not wrapped in `useEventHandler`: that would lag a render.
  const resolver = iconResolver
  const itemClick = useEventHandler(onItemClick)
  const action = useEventHandler(onAction)
  // Called from clicks only, so one stable function serves the memoized items.
  const snooze = useEventHandler(snoozeProp)

  const panel = useRef<HTMLDivElement | null>(null)
  const scroller = useRef<HTMLDivElement | null>(null)
  const sentinel = useRef<HTMLDivElement | null>(null)

  // What the controller's callbacks read: the latest render's values.
  const latest = useRef({
    state,
    selection,
    onOpenChange,
    onShownChange,
    placement,
    inbox,
    bindings,
  })
  useLayoutEffect(() => {
    latest.current = { state, selection, onOpenChange, onShownChange, placement, inbox, bindings }
  })

  // While open, the panel holds arrival toasts and claims failed actions:
  // its banner tells them instead.
  const [session] = useState(() =>
    createCenterSession({
      get inbox() {
        return latest.current.inbox
      },
      read: () => {
        const current = latest.current
        return {
          loaded: current.state.loaded,
          loading: current.state.loading,
          actionError: current.state.actionError,
          load: current.state.load,
          clearActionError: current.state.clearActionError,
          clearSelection: current.selection.clear,
          onOpenChange: current.onOpenChange,
        }
      },
    })
  )
  // Reads only refs, so one function serves every render.
  const changeOpen = useCallback(
    (next: boolean) => {
      latest.current.onShownChange(next)
      session.change(next)
    },
    [session]
  )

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
      onNavigate: (listener) => latest.current.bindings.onPage(() => listener()),
    })
  )

  useLayoutEffect(() => {
    keys.current = controller.handleKeydown
    const dispose = controller.mount()
    const element = panel.current
    const stop = element ? keepFocus(element) : () => {}
    const stopRows = element ? rovingRows(element) : () => {}
    if (openOnMount?.current) {
      openOnMount.current = false
      controller.open()
    }
    return () => {
      keys.current = null
      stopRows()
      stop()
      dispose()
      host.remove()
      session.dispose()
    }
  }, [host, controller, session, keys, openOnMount])

  // The `open` prop opens or closes the panel.
  useLayoutEffect(() => {
    if (openProp === true) controller.open()
    else if (openProp === false) controller.close()
  }, [openProp, controller])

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

  const itemRef = useSeenTracking(inbox, () => scroller.current, open)
  // Rows that may hold changes missed while realtime was down are read
  // again once the first of them scrolls into view.
  useTailVerification(
    inbox.view(viewName),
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
            // A modified click is the browser's.
            if (event.defaultPrevented || isModifiedClick(event)) return
            event.preventDefault()
            bindings.visit(href, {})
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

  return createPortal(panelElement, host)
}

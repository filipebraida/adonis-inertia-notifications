// Adapted from inertiaui/notifications (react/src/NotificationCenter.tsx), MIT, © Protone Media
// B.V.
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from 'react'

import type { InboxCounts } from '../../wire.js'
import { inertCounts } from '../core/inert/counts.js'
import { BELL_LABEL_KEYS, bellKind, bellLabel } from '../ui/bell.js'
import { badgeText } from '../ui/badge_text.js'
import { supportsPopover } from '../ui/dom.js'
import { cn } from '../ui/cn.js'
import type { InboxHeaderLabels, InboxTabProps, SelectionBarLabels } from '../ui/inbox_header.js'
import type { InboxItemLabels, SnoozeOption } from '../ui/inbox_item.js'
import type { InboxListLabels, Placement } from '../ui/notification_center.js'
import * as styles from '../ui/classes.js'
import type { NotificationCenterClasses } from '../ui/classes.js'
import type { InboxHeaderRenderProps } from './inbox_header.js'
import type { InboxListRenderProps } from './inbox_list.js'
import type { NotificationCenterPanel } from './notification_center_panel.js'
import type { NotificationItemProps } from './notification_item.js'
import { useLabels, useLocale } from './provided.js'
import { Icon, type IconValue, type ReactIconResolver } from './parts.js'
import { rootProps, type RootAttributes } from './root_props.js'
import { useSharedState } from './use_counts.js'
import { useClientPart } from './use_part.js'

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
 * What `renderHeader` receives: everything the header row needs, plus
 * `close()`. Give your heading `id={titleId}`: it names the panel.
 */
export interface NotificationCenterHeaderProps extends InboxHeaderRenderProps {
  close(): void
}

/** What `renderFooter` receives: the bottom of the panel. */
export interface NotificationCenterFooterProps {
  href: string | undefined
  close(): void
}

export interface NotificationCenterProps
  extends InboxListRenderProps, RootAttributes<HTMLDivElement> {
  /**
   * The view the panel reads (its list, tab, pages and seen tracking).
   * Defaults to `center`. Two bells on the same view share all of it. Give
   * each its own view when they must not follow each other, such as a
   * mobile and a desktop header: `<NotificationCenter view="mobile" />`.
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
  /** Resolves the icons that `icons` does not have, in place of the global `setIconResolver()`. Keep it stable. */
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
  /** Replaces the header row. The tabs and category chips stay below it. */
  renderHeader?: (props: NotificationCenterHeaderProps) => ReactNode
  /** Replaces the content of each tab of the built-in header. */
  renderTab?: (tab: InboxTabProps) => ReactNode
  /** Replaces the bottom of the panel, which links to `href` by default. */
  renderFooter?: (props: NotificationCenterFooterProps) => ReactNode
  /** The snooze times the items and the selection bar offer, in place of the built-in ones. */
  snooze?: (now: Date) => SnoozeOption[]
}

const subscribeNothing = () => () => {}

const NO_CLASSES: NotificationCenterClasses = {}

type Panel = typeof NotificationCenterPanel
let loadedPanel: Panel | null = null
let loadingPanel: Promise<Panel> | null = null
let importPanel = () => import('./notification_center_panel.js')

/** Internal: the panel's module, fetched once, when the user reaches for the bell. A failed fetch is tried again next time. */
export function loadPanel(): Promise<Panel> {
  loadingPanel ??= importPanel().then(
    (module) => (loadedPanel = module.NotificationCenterPanel),
    (error: unknown) => {
      loadingPanel = null
      throw error
    }
  )
  return loadingPanel
}

/** Internal, for tests: the next bell fetches the panel again, with `load` in place of the import. */
export function forgetPanel(load?: () => Promise<{ NotificationCenterPanel: Panel }>): void {
  loadedPanel = null
  loadingPanel = null
  importPanel = load ?? (() => import('./notification_center_panel.js'))
}

/**
 * A bell that opens a panel with the user's notifications. The bell counts
 * the unseen ones; an item counts as seen once it was in view in the panel
 * for a second. The panel (a `popover="auto"` dialog next to the bell, a
 * sheet on narrow screens) has the header (tabs, category chips, bulk
 * actions), the list, the selection bar and a link to `href`.
 *
 * The bell renders on the server too: inside `<NotificationsProvider>` with
 * the page's count, otherwise without a badge until hydration. The panel
 * renders only in the browser, in a portal that follows the bell into an
 * open modal dialog. Without the Popover API the bell links to `href`.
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
  icons,
  iconResolver: resolver,
  locale: localeProp,
  onItemClick,
  onAction,
  renderTrigger,
  renderBadge,
  renderHeader,
  renderTab,
  renderFooter,
  renderItem,
  renderEmpty,
  renderLoading,
  renderError,
  snooze,
  ...attributes
}: NotificationCenterProps) {
  const counts = useClientPart('counts', 'NotificationCenter', inertCounts)
  const shared = useSharedState(counts)

  const hydrated = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false
  )
  // False on the server and during hydration, so both renders agree.
  const popover = useSyncExternalStore(subscribeNothing, supportsPopover, () => true)

  const id = useId()
  const ids = {
    panel: `${id}-panel`,
    title: `${id}-title`,
    list: `${id}-list`,
    tabs: `${id}-tab`,
  }

  const [open, setOpen] = useState(false)
  // The panel loads on the first hover, focus or click of the bell. A click
  // before it is there opens it once it is.
  const [Panel, setPanel] = useState<Panel | null>(() => loadedPanel)
  const openOnMount = useRef(false)
  const loadPanelNow = useCallback(() => {
    loadPanel().then(
      (loaded) => setPanel(() => loaded),
      () => {
        openOnMount.current = false
      }
    )
  }, [])
  useEffect(() => {
    if (openProp === true && !Panel) loadPanelNow()
  }, [openProp, Panel, loadPanelNow])
  const labels = useLabels(labelsProp, BELL_LABEL_KEYS)
  const locale = useLocale(localeProp)
  const classes = classesProp ?? NO_CLASSES

  const trigger = useRef<HTMLElement | null>(null)
  const bellRef = useCallback((el: HTMLElement | null) => {
    trigger.current = el
  }, [])
  // The panel's Escape handling, once it is there.
  const keys = useRef<((event: globalThis.KeyboardEvent) => boolean) | null>(null)
  const onBellKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (keys.current?.(event.nativeEvent)) event.stopPropagation()
  }

  const badgeCount = shared.counts[count]
  // The first render uses the server's snapshot, so a pause that ended before hydration clears
  // afterwards.
  const paused = shared.pausedUntil !== null
  const bellName = bellLabel(shared.counts, {
    count,
    max: maxCount,
    locale,
    paused,
    labels: { bell: labels?.bell, bellNew: labels?.bellNew, bellPaused: labels?.bellPaused },
  })
  const shownBadge = badge !== 'none' && badgeCount > 0
  const bellContent = renderTrigger ? (
    renderTrigger({ open, count: badgeCount, counts: shared.counts })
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
  const kind = bellKind(popover, href)
  if (kind === 'button') {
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
        onPointerEnter={Panel ? undefined : loadPanelNow}
        onFocus={Panel ? undefined : loadPanelNow}
        onClick={
          Panel
            ? undefined
            : () => {
                openOnMount.current = true
                loadPanelNow()
              }
        }
      >
        {bellContent}
      </button>
    )
  } else if (kind === 'link') {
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

  return (
    <div {...rootProps(attributes, { 'data-inbox': '', 'className': styles.centerClass })}>
      {bell}
      {hydrated && popover && Panel && (
        <Panel
          href={href}
          open={openProp}
          onOpenChange={onOpenChange}
          labels={labelsProp}
          classes={classesProp}
          icons={icons}
          iconResolver={resolver}
          locale={localeProp}
          onItemClick={onItemClick}
          onAction={onAction}
          renderItem={renderItem}
          renderEmpty={renderEmpty}
          renderLoading={renderLoading}
          renderError={renderError}
          renderHeader={renderHeader}
          renderTab={renderTab}
          renderFooter={renderFooter}
          snooze={snooze}
          view={viewName}
          maxCount={maxCount}
          group={group}
          placement={placement}
          ids={ids}
          trigger={trigger}
          shown={open}
          onShownChange={setOpen}
          keys={keys}
          openOnMount={openOnMount}
        />
      )}
    </div>
  )
}

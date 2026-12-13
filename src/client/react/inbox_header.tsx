// Adapted from inertiaui/notifications (react/src/InboxHeader.tsx), MIT, © Protone Media B.V.
import { createPopoverController, isRightToLeft, type PopoverController } from '@inertiaui/vanilla'
import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'

import { pauseEnd, type InboxFilter } from '../core/inbox_reducers.js'
import { isModifiedClick } from '../core/toast_store.js'
import { createChangeAnnouncer } from '../ui/announcer.js'
import { cn } from '../ui/cn.js'
import {
  canArchiveAll,
  canMarkAllRead,
  fallbackScope,
  HEADER_LABEL_KEYS,
  headerLabel,
  headerMenu,
  inboxTabId,
  inboxTabs,
  listHref,
  pausedLine,
  scopeUnread,
  tabForKey,
  type InboxHeaderLabels,
  type InboxScope,
  type InboxTabProps,
  type PauseChoice,
} from '../ui/inbox_header.js'
import { badgeText } from '../ui/notification_center.js'
import { focusQuietly, holdQuietFocus, releaseQuietFocus, supportsPopover } from '../ui/overlay.js'
import * as styles from '../ui/classes.js'
import type { InboxHeaderClasses } from '../ui/classes.js'
import { inertInbox } from '../core/inert/inbox.js'
import { inbox as startInbox } from '../parts/inbox.js'
import { useClientPart } from './use_part.js'
import { InboxSnapshotContext, useLabels, useLocale } from './notifications_provider.js'
import { Icon, type IconValue, type ReactIconResolver } from './parts.js'
import { rootProps, useMergedRef, type RootAttributes } from './root_props.js'
import { Tooltip } from './tooltip.js'
import { useNotifications } from './use_notifications.js'

export interface InboxHeaderProps extends RootAttributes<HTMLDivElement> {
  /**
   * `panel`: a title, a tab list and category toggles that switch the view
   * in place. `page`: no title, and links with `aria-current`, so the tabs
   * work without JavaScript; a plain click switches the view in place and
   * calls `onNavigate`.
   */
  variant: 'panel' | 'page'
  /** The id of the panel's title, which names the panel and its tab list. */
  titleId?: string
  /** The view the header shows and changes (`useNotifications({ view })`). */
  view: string
  /** The id of the list the panel's tabs control (`aria-controls`): render it as the `tabpanel`. */
  listId?: string
  /**
   * The prefix of the tab ids (`inboxTabId(idPrefix, tab)`), so the parent
   * can name its tabpanel after the selected tab. Defaults to an id of the
   * header's own.
   */
  idPrefix?: string
  /** The page's current url (such as `usePage().url`), whose other query parameters the links keep. */
  url?: string
  /** The cursor parameter of the page's url, left out of the links so the new list starts at its top. */
  pageName?: string
  /** Builds the page's links instead of `listHref(scope, url, pageName)`. */
  hrefFor?: (scope: InboxScope) => string
  /** Called after a plain click on a page link switched the view in place. Sync the address bar here. */
  onNavigate?: (scope: InboxScope, href: string) => void
  /** Whether the panel shows; the menu closes when it turns false. */
  open?: boolean
  /** The largest count a tab or chip shows; above it, "99+". */
  maxCount?: number
  locale?: string
  labels?: InboxHeaderLabels
  classes?: InboxHeaderClasses
  /** Icons by name, replacing the built-in `more` and `archive`. */
  icons?: Readonly<Record<string, IconValue>>
  iconResolver?: ReactIconResolver | null
  /** The content of each tab, in place of its label and count. */
  renderTab?: (tab: InboxTabProps) => ReactNode
  /**
   * Replaces the header row (title, "Mark all as read" and the "More
   * actions" menu). The tabs and category chips stay. In the panel, give
   * your heading `id={titleId}`.
   */
  renderHeader?: (props: InboxHeaderRenderProps) => ReactNode
}

/** Warned once per page: a custom header row without the title's id. */
let warnedTitleId = false

const subscribeNothing = () => () => {}

/** What `renderHeader` receives to build the header row. */
export interface InboxHeaderRenderProps {
  /** The id the panel's title must carry (`aria-labelledby` of the panel and of the tab list). */
  titleId: string
  title: string
  filter: InboxFilter
  tab: string | null
  category: string | null
  /** The unread items of the shown tab or category, which `markAllRead()` changes. */
  unread: number
  /** Whether the built-in header offers "Mark all as read". A custom row should show its button only while true. */
  canMarkAllRead: boolean
  /** Marks the shown tab or category read. Ignored while one is in flight, nothing is unread, or `canMarkAllRead` is false. */
  markAllRead(): void
  /** Whether a "Mark all as read" is in flight. */
  markAllReadPending: boolean
  /** Whether the built-in header offers "Archive all". A custom row should offer it only while true. */
  canArchiveAll: boolean
  /** Archives the shown tab or category; ignored when it shows nothing or `canArchiveAll` is false. */
  archiveAll(): void
  allowedActions: readonly string[]
  /** Loads another scope in the view, as the tabs and chips do. */
  load(scope: Partial<InboxScope>): void
  /** The pause times as the built-in menu shows them, `null` while the app offers no pausing. */
  pauseMenu: null | { label: string; choices: InboxHeaderPauseChoice[] }
  /** When the pause ends (ISO), `null` when not paused (or pausing is off). */
  pausedUntil: string | null
  /** The paused line's text, such as "Notifications paused until 3:30 PM", `null` when not paused. */
  pausedText: string | null
  /** Pauses with one of `pauseMenu`'s choices. */
  pause(choice: PauseChoice): void
  /** Ends the pause; ignored when not paused. Moves no focus. */
  resume(): void
}

/** A pause time of `InboxHeaderRenderProps.pauseMenu`, with the function that chooses it. */
export interface InboxHeaderPauseChoice extends PauseChoice {
  choose(): void
}

/**
 * The top of the notification center, shared by the panel and the list
 * page: the title, "Mark all as read", the "More actions" menu, the tabs
 * with their counts and, when `categoryFilter` is on, the category chips.
 * Every change loads the view with the new scope.
 */
export function InboxHeader({
  variant,
  titleId,
  view: viewName,
  listId,
  idPrefix,
  url,
  pageName,
  hrefFor,
  onNavigate,
  open = true,
  maxCount = 99,
  locale: localeProp,
  labels: labelsProp,
  classes = {},
  icons,
  iconResolver,
  renderTab,
  renderHeader,
  ref,
  ...attributes
}: InboxHeaderProps) {
  const state = useNotifications({ view: viewName })
  const inbox = useClientPart('inbox', 'InboxHeader', inertInbox, startInbox)
  const snapshot = useContext(InboxSnapshotContext)
  // `false` on the server and while hydrating.
  const hydrated = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false
  )
  const labels = useLabels(labelsProp, HEADER_LABEL_KEYS)
  const locale = useLocale(localeProp)
  const ownTitleId = useId()
  const ownIdPrefix = useId()
  const tabIdPrefix = idPrefix ?? ownIdPrefix
  const menuId = useId()
  const title = titleId ?? ownTitleId
  const panel = variant === 'panel'
  const t = (name: keyof InboxHeaderLabels): string => headerLabel(labels, name)

  const scope: InboxScope = { filter: state.filter, tab: state.tab, category: state.category }
  const tabs = inboxTabs(state, scope, labels)
  // The chips the server chose: every category, or a subset with its own labels.
  const categories: Array<[string | null, string]> =
    state.filterCategories.length > 0
      ? [
          [null, t('allCategories')],
          ...state.filterCategories.map((c) => [c.key, c.label] as [string, string]),
        ]
      : []
  const unread = scopeUnread(state, scope)
  const readable = canMarkAllRead(scope)
  const archivable = canArchiveAll(scope, state.allowedActions)
  // Pause ends are counted from the store's estimate of the server's clock.
  const menuItems = headerMenu(state, scope, inbox.serverNow(), labels, locale)
  const hasMenu = menuItems !== null
  const pauseLabelId = useId()

  const menuButton = useRef<HTMLButtonElement>(null)
  const menuElement = useRef<HTMLDivElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  // Created on first use; it touches no DOM before.
  const menuController = useRef<PopoverController | null>(null)
  const menu = (): PopoverController =>
    (menuController.current ??= createPopoverController({
      reference: () => menuButton.current,
      popover: () => menuElement.current,
      position: { placement: 'bottom-end', offset: 4 },
      menu: true,
      // Closing refocuses the button, which must not show its tooltip.
      onOpenChange: (next) => {
        if (!next) holdQuietFocus(menuButton.current)
        setMenuOpen(next)
      },
      onClosed: () => releaseQuietFocus(menuButton.current),
    }))

  useLayoutEffect(() => {
    const controller = menuController.current
    if (!menuOpen || !controller) return
    controller.mount()
    return () => controller.cleanup()
  }, [menuOpen])

  // Close the menu with the panel or when it offers nothing: its button
  // leaves, and it must not come back already open.
  useEffect(() => {
    if (open && hasMenu) return
    menuController.current?.close(false)
    setMenuOpen(false)
  }, [open, hasMenu])

  // A scope nobody offers anymore (removed tab, dropped category) would
  // 422 or sit empty with no tab selected: move to All.
  const fallback = state.ready ? fallbackScope(state, scope) : null
  const fallbackKey = fallback && JSON.stringify(fallback)
  const load = state.load
  useEffect(() => {
    if (fallbackKey) void load(JSON.parse(fallbackKey) as InboxScope)
  }, [fallbackKey, load])

  // The button stays enabled while in flight, so a second click would send a second bulk request.
  const marking = useRef(false)
  const [markPending, setMarkPending] = useState(false)
  // A request that settles after unmount touches nothing.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const select = (next: InboxScope): Promise<void> => state.load(next)
  const scopeOf = (tab: Pick<InboxTabProps, 'filter' | 'tab'>): InboxScope => ({
    filter: tab.filter,
    tab: tab.tab,
    category: scope.category,
  })
  const href = (next: InboxScope): string =>
    hrefFor ? hrefFor(next) : listHref(next, url, pageName)

  // A modified click (a new tab) is left to the browser; a plain one switches in place.
  const navigate = (event: MouseEvent<HTMLAnchorElement>, next: InboxScope) => {
    if (event.defaultPrevented || isModifiedClick(event)) return
    event.preventDefault()
    void select(next)
    onNavigate?.(next, event.currentTarget.getAttribute('href') ?? href(next))
  }

  // Guarded here too: a custom header row may call this whatever it shows.
  const markAllRead = () => {
    if (!readable || unread === 0 || marking.current) return
    marking.current = true
    setMarkPending(true)
    void state.markAllRead().finally(() => {
      marking.current = false
      if (mounted.current) setMarkPending(false)
    })
  }
  const archiveAll = () => {
    if (archivable && state.items.length > 0) void state.archiveAll()
  }
  // "Until tomorrow" sends the end its item showed, unless the menu stayed
  // open past it: then the next one, which the server would not refuse as past.
  const pause = (choice: PauseChoice) => {
    if (choice.preset !== 'tomorrow') return void state.pause(choice.preset)
    const now = inbox.serverNow()
    void state.pause(
      choice.until.getTime() > now ? choice.until : pauseEnd('tomorrow', new Date(now))
    )
  }
  // The line leaves with its Resume button: focus falls back to the menu
  // button, the surrounding panel or page, then the header.
  const headerElement = useRef<HTMLDivElement>(null)
  const headerRef = useMergedRef(ref, headerElement)
  const resume = (event: MouseEvent<HTMLButtonElement>) => {
    const around = event.currentTarget.closest<HTMLElement>('[data-inbox-panel], [data-inbox-page]')
    void state.resume()
    focusQuietly(menuButton.current ?? around ?? headerElement.current)
  }

  // The server's time (the counts' stamp) until hydrated, in the provider's
  // `timeZone` if any, then the store's estimate in the browser's zone.
  const lineNow = hydrated
    ? inbox.serverNow()
    : (snapshot?.now ?? (state.counts.at > 0 ? state.counts.at : 0))
  const lineZone = hydrated ? undefined : snapshot?.timeZone
  const pausedText =
    state.pausedUntil === null
      ? null
      : pausedLine(state.pausedUntil, lineNow, labels, locale, lineZone)
  const pauseMenu = menuItems?.pause
    ? {
        label: menuItems.pause.label,
        choices: menuItems.pause.choices.map((choice) => ({
          ...choice,
          choose: () => pause(choice),
        })),
      }
    : null

  // The live region announces changes made while the page is open, not the state it arrived with.
  const resumedText = t('resumed')
  const pausing = state.pauseOptions !== null
  const [announcement, setAnnouncement] = useState('')
  const [announcer] = useState(createChangeAnnouncer)
  useEffect(() => {
    if (!hydrated || !pausing) return
    const said = announcer.next(pausedText ?? resumedText)
    if (said !== null) setAnnouncement(said)
  }, [announcer, hydrated, pausing, pausedText, resumedText])

  const rowProps: InboxHeaderRenderProps = {
    titleId: title,
    title: t('title'),
    filter: state.filter,
    tab: state.tab,
    category: state.category,
    unread,
    canMarkAllRead: readable,
    markAllRead,
    markAllReadPending: markPending,
    canArchiveAll: archivable,
    archiveAll,
    allowedActions: state.allowedActions,
    load: (next) => void state.load(next),
    pauseMenu,
    pausedUntil: state.pausedUntil,
    pausedText,
    pause,
    resume: () => void state.resume(),
  }

  // Without the title id, the panel and tab list have no name.
  const customPanelRow = panel && renderHeader !== undefined
  useEffect(() => {
    if (!customPanelRow || warnedTitleId || document.getElementById(title)) return
    warnedTitleId = true
    console.warn(
      `[adonis-inertia-notifications] renderHeader rendered no element with id={titleId} ("${title}"): the panel and its tabs have no accessible name`
    )
  })

  const tabId = (tab: InboxTabProps) => inboxTabId(tabIdPrefix, tab)
  // The roving tab stop: the selected tab, or the first if none matches.
  const stop = tabs.find((tab) => tab.selected) ?? tabs[0]

  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = tabForKey(event.key, stop, tabs, isRightToLeft(event.currentTarget))
    if (next === undefined) return
    event.preventDefault()
    // Selection follows focus.
    void select(scopeOf(next))
    document.getElementById(tabId(next))?.focus()
  }

  const tabContent = (tab: InboxTabProps): ReactNode =>
    renderTab ? (
      renderTab(tab)
    ) : (
      <>
        {tab.label}
        {tab.count !== null && tab.count > 0 && (
          <>
            {' '}
            <span className={styles.tabCountClass}>{badgeText(tab.count, maxCount, locale)}</span>
          </>
        )}
      </>
    )

  const categoryContent = (key: string | null, name: string): ReactNode => {
    const count = key === null ? 0 : scopeUnread(state, { tab: null, category: key })
    return (
      <>
        {name}
        {count > 0 && (
          <>
            {' '}
            <span className={styles.categoryCountClass}>{badgeText(count, maxCount, locale)}</span>
          </>
        )}
      </>
    )
  }

  const actions = (readable || hasMenu) && (
    <div className={panel ? styles.panelActionsClass : styles.listActionsClass}>
      {readable && (
        <button
          type="button"
          data-inbox-read-all=""
          aria-disabled={unread === 0 || markPending || undefined}
          aria-busy={markPending || undefined}
          className={styles.textButtonClass}
          onClick={markAllRead}
        >
          {t('markAllAsRead')}
        </button>
      )}
      {menuItems && (
        <>
          <Tooltip text={t('moreActions')}>
            <button
              ref={menuButton}
              type="button"
              data-inbox-menu-button=""
              aria-haspopup="menu"
              aria-label={t('moreActions')}
              aria-expanded={menuOpen}
              aria-controls={menuOpen ? menuId : undefined}
              className={cn(styles.controlClass, classes.control)}
              onClick={(event) => menu().toggle(event.nativeEvent)}
              onPointerDown={() => menu().onPointerDown()}
              onKeyDown={(event) => menu().onKeydown(event.nativeEvent)}
              onBlur={(event) => menu().onFocusOut(event.nativeEvent)}
            >
              <Icon
                name="more"
                context="inbox"
                icons={icons}
                resolver={iconResolver}
                className={styles.menuButtonIconClass}
              />
            </button>
          </Tooltip>
          {menuOpen && (
            // Inside the panel's DOM, so its popover nests in the panel's.
            <div
              id={menuId}
              ref={menuElement}
              role="menu"
              aria-label={t('moreActions')}
              popover={supportsPopover() ? 'auto' : undefined}
              data-inbox-menu=""
              className={cn(styles.menuClass, classes.menu)}
              onKeyDown={(event) => {
                // Escape closes the menu only: the panel's handler must not see it.
                if (event.key !== 'Escape') return
                event.preventDefault()
                event.stopPropagation()
                menu().close(true)
              }}
            >
              {menuItems.archiveAll && (
                <button
                  type="button"
                  role="menuitem"
                  data-inbox-archive-all=""
                  aria-disabled={state.items.length === 0 || undefined}
                  className={styles.menuItemClass}
                  onClick={archiveAll}
                >
                  <Icon
                    name="archive"
                    context="inbox"
                    icons={icons}
                    resolver={iconResolver}
                    className={styles.menuIconClass}
                  />
                  {t('archiveAll')}
                </button>
              )}
              {menuItems.archiveAll && menuItems.pause && (
                <div role="separator" className={styles.menuSeparatorClass} />
              )}
              {menuItems.pause && (
                <div role="group" aria-labelledby={pauseLabelId}>
                  <div id={pauseLabelId} className={styles.menuLabelClass}>
                    <Icon
                      name="paused"
                      context="inbox"
                      icons={icons}
                      resolver={iconResolver}
                      className={styles.menuIconClass}
                    />
                    {menuItems.pause.label}
                  </div>
                  {menuItems.pause.choices.map((choice) => (
                    <button
                      key={choice.key}
                      type="button"
                      role="menuitem"
                      data-inbox-pause-option={choice.key}
                      className={styles.menuPresetClass}
                      onClick={() => pause(choice)}
                    >
                      {choice.label}{' '}
                      <span data-inbox-pause-time="" className={styles.pauseTimeClass}>
                        {choice.time}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )

  // While the app offers pausing: the live region, then the line.
  const pausedRow = pausing && (
    <>
      <div aria-live="polite" data-inbox-pause-announcer="" className={styles.srOnlyClass}>
        {announcement}
      </div>
      {pausedText !== null && (
        <p data-inbox-paused-until="" className={styles.pausedClass}>
          <Icon
            name="paused"
            context="inbox"
            icons={icons}
            resolver={iconResolver}
            className={styles.pausedIconClass}
          />
          {/* A new node once hydrated: hydration keeps the server's text. */}
          <span
            key={hydrated ? 'browser' : 'server'}
            suppressHydrationWarning
            className={styles.pausedTextClass}
          >
            {pausedText}
          </span>
          <button
            type="button"
            data-inbox-resume=""
            className={styles.resumeClass}
            onClick={resume}
          >
            {t('resume')}
          </button>
        </p>
      )}
    </>
  )

  return (
    <div
      {...rootProps(attributes, {
        'ref': headerRef,
        'data-inbox-header': '',
        // Takes focus when Resume leaves with nothing else to go to.
        'tabIndex': pausing ? -1 : undefined,
        'className': cn(styles.headerClass, classes.header),
      })}
    >
      {!panel && pausedRow}
      {panel ? (
        <>
          {renderHeader ? (
            renderHeader(rowProps)
          ) : (
            <div className={styles.panelHeaderClass}>
              <h2 id={title} className={styles.panelTitleClass}>
                {t('title')}
              </h2>
              {actions}
            </div>
          )}
          {pausedRow}
          <div
            role="tablist"
            aria-labelledby={title}
            className={styles.tabListClass}
            onKeyDown={onTabKeyDown}
          >
            {tabs.map((tab) => (
              <button
                key={`${tab.filter}:${tab.tab ?? ''}`}
                id={tabId(tab)}
                type="button"
                role="tab"
                aria-selected={tab.selected}
                aria-controls={listId}
                tabIndex={tab === stop ? 0 : -1}
                data-inbox-tab={tab.key}
                className={cn(styles.tabClass, classes.tab)}
                onClick={() => void select(scopeOf(tab))}
              >
                {tabContent(tab)}
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className={styles.listToolbarClass}>
          <div className={styles.listTabListClass}>
            {tabs.map((tab) => {
              const next = scopeOf(tab)
              return (
                <a
                  key={`${tab.filter}:${tab.tab ?? ''}`}
                  href={href(next)}
                  aria-current={tab.selected ? 'page' : undefined}
                  data-inbox-tab={tab.key}
                  className={cn(styles.tabClass, classes.tab)}
                  onClick={(event) => navigate(event, next)}
                >
                  {tabContent(tab)}
                </a>
              )
            })}
          </div>
          {renderHeader ? renderHeader(rowProps) : actions}
        </div>
      )}
      {categories.length > 1 && (
        <div role="group" aria-label={t('categories')} className={styles.categoryListClass}>
          {categories.map(([key, name]) => {
            const next: InboxScope = { ...scope, category: key }
            const selected = scope.category === key
            return panel ? (
              <button
                key={key ?? ''}
                type="button"
                data-inbox-category={key ?? ''}
                aria-pressed={selected}
                className={cn(styles.categoryClass, classes.category)}
                onClick={() => void select(next)}
              >
                {categoryContent(key, name)}
              </button>
            ) : (
              <a
                key={key ?? ''}
                href={href(next)}
                data-inbox-category={key ?? ''}
                aria-current={selected ? 'page' : undefined}
                className={cn(styles.categoryClass, classes.category)}
                onClick={(event) => navigate(event, next)}
              >
                {categoryContent(key, name)}
              </a>
            )
          })}
        </div>
      )}
    </div>
  )
}

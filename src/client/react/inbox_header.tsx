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
import * as styles from './classes.js'
import type { InboxHeaderClasses } from './classes.js'
import { resolveClientStores, type ClientStores } from './client.js'
import { InboxSnapshotContext, useLabels, useLocale } from './notifications_provider.js'
import { Icon, type IconValue, type ReactIconResolver } from './parts.js'
import { Tooltip } from './tooltip.js'
import { useNotifications } from './use_notifications.js'

export interface InboxHeaderProps {
  /**
   * `panel`: the panel's title, a tab list (`role="tablist"`) and category
   * toggles, which switch the view in place. `page`: no title (the page has
   * its own heading), and links with `aria-current`, so the tabs work
   * without JavaScript and open in a new tab; a plain click switches the
   * view in place and calls `onNavigate`.
   */
  variant: 'panel' | 'page'
  /** The id of the panel's title, which the panel's `aria-labelledby` and the tab list name. */
  titleId?: string
  /** The view the header shows and changes (`useNotifications({ view })`). */
  view: string
  /** The id of the list the panel's tabs control (`aria-controls`): render it as the `tabpanel`. */
  listId?: string
  /**
   * The prefix of the tab ids (`inboxTabId(idPrefix, tab)`), so the parent
   * can name its tabpanel after the selected tab:
   * `aria-labelledby={inboxTabId(idPrefix, { filter, tab })}` of the view.
   * Defaults to an id of the header's own, which the parent cannot know.
   */
  idPrefix?: string
  /**
   * The page's current url (such as `usePage().url`), whose other query
   * parameters the page's links keep. Without it, the links are the query
   * alone (`?filter=unread`).
   */
  url?: string
  /** The cursor parameter of the page's url, left out of the links so the new list starts at its top. */
  pageName?: string
  /** Builds the page's links instead of `listHref(scope, url, pageName)`. */
  hrefFor?: (scope: InboxScope) => string
  /**
   * Called after a plain click on a page link switched the view in place,
   * with the new scope and the link's href: sync the address bar here (such
   * as `history.replaceState` or an Inertia visit with `preserveState`).
   */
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
   * Replaces the header row: in the panel, the title with "Mark all as
   * read" and the "More actions" menu; on the page, those actions. The tabs
   * and the category chips stay. In the panel, give your heading
   * `id={titleId}`: it names the panel and its tab list.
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
  /**
   * Whether the built-in header offers "Mark all as read" (not in the
   * archive or the Snoozed list). A custom row should show its own button
   * only while it is true: `markAllRead()` does nothing otherwise.
   */
  canMarkAllRead: boolean
  /**
   * Marks the shown tab or category read; ignored while one is in flight,
   * nothing is unread, or `canMarkAllRead` is false.
   */
  markAllRead(): void
  /** Whether a "Mark all as read" is in flight. */
  markAllReadPending: boolean
  /**
   * Whether the built-in header offers "Archive all" (All or a configured
   * tab, archiving allowed). A custom row should offer it only while it is
   * true: `archiveAll()` does nothing otherwise.
   */
  canArchiveAll: boolean
  /** Archives the shown tab or category; ignored when it shows nothing or `canArchiveAll` is false. */
  archiveAll(): void
  allowedActions: readonly string[]
  /** Loads another scope in the view, as the tabs and chips do. */
  load(scope: Partial<InboxScope>): void
  /**
   * The pause times as the built-in menu shows them (its group's name, and
   * each time's label and end), `null` while the app offers no pausing.
   * Each choice's `choose()` pauses with it, as the built-in item does.
   */
  pauseMenu: null | { label: string; choices: InboxHeaderPauseChoice[] }
  /** When the pause ends (ISO), `null` when not paused (or pausing is off). */
  pausedUntil: string | null
  /**
   * The paused line's text, such as "Notifications paused until 3:30 PM",
   * `null` when not paused. The built-in line (with its Resume button)
   * still shows below a custom row.
   */
  pausedText: string | null
  /**
   * Pauses with one of `pauseMenu`'s choices: a number of minutes counts
   * from the call, "Until tomorrow" ends at the time the choice shows.
   */
  pause(choice: PauseChoice): void
  /** Ends the pause; ignored when not paused. Moves no focus. */
  resume(): void
}

/** A pause time of `InboxHeaderRenderProps.pauseMenu`, with the function that chooses it. */
export interface InboxHeaderPauseChoice extends PauseChoice {
  choose(): void
}

/**
 * The top of the notification center, which the panel and the list page
 * share: the panel's title, "Mark all as read", the "More actions" menu
 * with "Archive all", the tabs (All, Unread, Archived and the configured
 * ones, with their counts) and, when `categoryFilter` is on, the category
 * chips (every category, or the subset the config chose). Every change loads the view with the new scope.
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
}: InboxHeaderProps) {
  const state = useNotifications({ view: viewName })
  const held = useRef<ClientStores | null>(null)
  const stores = (held.current = resolveClientStores(held.current))
  const snapshot = useContext(InboxSnapshotContext)
  // `false` on the server and while hydrating.
  const hydrated = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false
  )
  // Its own texts, then the provider's, then the global translations.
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
  // "Archive all" and the pause times. Their ends are counted from the
  // store's estimate of the server's clock, the one a preset counts from;
  // the menu shows only in the browser, after a click.
  const menuItems = headerMenu(state, scope, stores.inbox.serverNow(), labels, locale)
  const hasMenu = menuItems !== null
  const pauseLabelId = useId()

  const menuButton = useRef<HTMLButtonElement>(null)
  const menuElement = useRef<HTMLDivElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  // A menu button: the arrow keys move between the items, and choosing one
  // or pressing Escape closes it and focuses the button. Created on first
  // use; it touches no DOM before.
  const menuController = useRef<PopoverController | null>(null)
  const menu = (): PopoverController =>
    (menuController.current ??= createPopoverController({
      reference: () => menuButton.current,
      popover: () => menuElement.current,
      position: { placement: 'bottom-end', offset: 4 },
      menu: true,
      // Closing gives the focus back to the button right after this, and
      // that focus shows no tooltip (see `holdQuietFocus`).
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

  // The menu closes with the panel, and when it no longer offers anything
  // (another tab, or the server stopped allowing archiving and pausing): its
  // button leaves, and the menu must not come back already open with it.
  useEffect(() => {
    if (open && hasMenu) return
    menuController.current?.close(false)
    setMenuOpen(false)
  }, [open, hasMenu])

  // A view on a scope nobody offers anymore (a tab removed from the config,
  // the archive without archiving, a dropped category) would sit on a 422
  // or an empty list with no tab selected: it moves to All.
  const fallback = state.ready ? fallbackScope(state, scope) : null
  const fallbackKey = fallback && JSON.stringify(fallback)
  const load = state.load
  useEffect(() => {
    if (fallbackKey) void load(JSON.parse(fallbackKey) as InboxScope)
  }, [fallbackKey, load])

  // One "mark all as read" at a time per header: a second click while the
  // first is in flight (the counts of a tab or category wait for the
  // server, so the button stays enabled) would send a second bulk request.
  const marking = useRef(false)
  const [markPending, setMarkPending] = useState(false)
  // A request that settles after the header left (the panel unmounted)
  // touches nothing of it.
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

  // A page link: the browser's for a modified click (a new tab), in place otherwise.
  const navigate = (event: MouseEvent<HTMLAnchorElement>, next: InboxScope) => {
    if (event.defaultPrevented || isModifiedClick(event)) return
    event.preventDefault()
    void select(next)
    onNavigate?.(next, event.currentTarget.getAttribute('href') ?? href(next))
  }

  // Guarded here too: a custom header row may call them whatever it shows.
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
  // A number of minutes counts from the click; "Until tomorrow" sends the
  // end its item showed, so the time shown is the time sent, unless the menu
  // stayed open past that end (8:00): then the next one, from the store's
  // clock, which the server would otherwise refuse as past.
  const pause = (choice: PauseChoice) => {
    if (choice.preset !== 'tomorrow') return void state.pause(choice.preset)
    const now = stores.inbox.serverNow()
    void state.pause(
      choice.until.getTime() > now ? choice.until : pauseEnd('tomorrow', new Date(now))
    )
  }
  // The line leaves with its Resume button, so focus moves to the menu
  // button, or else to the panel or the page around the header, or else to
  // the header itself, which always exists.
  const headerElement = useRef<HTMLDivElement>(null)
  const resume = (event: MouseEvent<HTMLButtonElement>) => {
    const around = event.currentTarget.closest<HTMLElement>('[data-inbox-panel], [data-inbox-page]')
    void state.resume()
    focusQuietly(menuButton.current ?? around ?? headerElement.current)
  }

  // The paused line's time: the server's (the counts' stamp) on the server
  // and while hydrating, then the store's estimate of the server's clock,
  // in the browser's time zone. Until hydrated, in the provider's
  // `timeZone` when it names one (the user's, known to the server): the
  // server's own zone would show another hour until hydration. The menus
  // open only once hydrated, in the browser's zone, as the line then.
  const lineNow = hydrated
    ? stores.inbox.serverNow()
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

  // The live region tells a change made while the page is open (a pause
  // starting, its end moving, a resume), never the state the page arrived
  // with: the first state seen after hydration is only remembered.
  const resumedText = t('resumed')
  const pausing = state.pauseOptions !== null
  const [announcement, setAnnouncement] = useState('')
  const lastState = useRef<string | null>(null)
  useEffect(() => {
    if (!hydrated || !pausing) return
    const said = pausedText ?? resumedText
    if (lastState.current === null) {
      lastState.current = said
      return
    }
    if (lastState.current === said) return
    lastState.current = said
    setAnnouncement(said)
  }, [hydrated, pausing, pausedText, resumedText])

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

  // A custom row that drops the title id leaves the panel and the tab list
  // without a name (their `aria-labelledby` points at nothing).
  const customPanelRow = panel && renderHeader !== undefined
  useEffect(() => {
    if (!customPanelRow || warnedTitleId || document.getElementById(title)) return
    warnedTitleId = true
    console.warn(
      `[adonis-inertia-notifications] renderHeader rendered no element with id={titleId} ("${title}"): the panel and its tabs have no accessible name`
    )
  })

  const tabId = (tab: InboxTabProps) => inboxTabId(tabIdPrefix, tab)
  // The roving tab stop: the selected tab, or the first when the view's
  // scope matches none (so the tab list stays reachable).
  const stop = tabs.find((tab) => tab.selected) ?? tabs[0]

  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = tabForKey(event.key, stop, tabs, isRightToLeft(event.currentTarget))
    if (next === undefined) return
    event.preventDefault()
    // Selection follows focus, as in the reference.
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
            // In the header's DOM, so inside the panel: its popover nests in
            // the panel's, and focus in it stays "in the panel".
            <div
              id={menuId}
              ref={menuElement}
              role="menu"
              aria-label={t('moreActions')}
              popover={supportsPopover() ? 'auto' : undefined}
              data-inbox-menu=""
              className={cn(styles.menuClass, classes.menu)}
              onKeyDown={(event) => {
                // Escape closes the menu only: the panel's handler (and a
                // modal's around it) must not see it. The controller's own
                // listener usually claimed it already.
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

  // While the app offers pausing: the live region (see `announcement`),
  // then the line. "Paused" on the first render is the server's (its
  // snapshot judges the pause by the counts' stamp), so a pause that ended
  // before hydration leaves only after it.
  const pausedRow = pausing && (
    <>
      <div aria-live="polite" data-inbox-pause-announcer="" className="sr-only">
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
            className="min-w-0 flex-1"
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
      ref={headerElement}
      data-inbox-header=""
      // Takes focus when Resume leaves with nothing else to go to; only while
      // pausing is offered, so a header without it keeps its markup.
      tabIndex={pausing ? -1 : undefined}
      className={cn(styles.headerClass, classes.header)}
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

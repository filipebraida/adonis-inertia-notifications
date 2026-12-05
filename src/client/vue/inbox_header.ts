// Adapted from inertiaui/notifications (vue/src/InboxHeader.vue, react/src/InboxHeader.tsx), MIT, © Protone Media B.V.
// The twin of `react/inbox_header.tsx`: the same markup, classes, names and
// keyboard over the same core (`ui/inbox_header.ts`, `ui/announcer.ts`,
// the popover controller of `@inertiaui/vanilla`); the `tab` and `header`
// slots in place of `renderTab` and `renderHeader`.
import { createPopoverController, isRightToLeft, type PopoverController } from '@inertiaui/vanilla'
import {
  computed,
  defineComponent,
  h,
  onBeforeUnmount,
  onMounted,
  onUpdated,
  ref,
  useId,
  watch,
  type PropType,
  type SlotsType,
  type VNode,
  type VNodeChild,
} from 'vue'

import { pauseEnd, type InboxFilter } from '../core/inbox_reducers.js'
import { isModifiedClick } from '../core/toast_store.js'
import { createChangeAnnouncer } from '../ui/announcer.js'
import * as styles from '../ui/classes.js'
import type { InboxHeaderClasses } from '../ui/classes.js'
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
import { Icon, type IconValue, type VueIconResolver } from './parts.js'
import { startsFromServer, useInboxSnapshot, useLabels, useLocale } from './provider.js'
import { Tooltip } from './tooltip.js'
import { useNotifications } from './use_notifications.js'
import { useClient, whileActive } from './use_store.js'

export interface InboxHeaderProps {
  /**
   * `panel`: the panel's title, a tab list (`role="tablist"`) and category
   * toggles, which switch the view in place. `page`: no title (the page has
   * its own heading), and links with `aria-current`, so the tabs work
   * without JavaScript and open in a new tab; a plain click switches the
   * view in place and emits `navigate`.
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
   * can name its tabpanel after the selected tab. Defaults to an id of the
   * header's own, which the parent cannot know.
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
  /** Whether the panel shows; the menu closes when it turns false. */
  open?: boolean
  /** The largest count a tab or chip shows; above it, "99+". */
  maxCount?: number
  locale?: string
  labels?: InboxHeaderLabels
  classes?: InboxHeaderClasses
  /** Icons by name, replacing the built-in `more` and `archive`: Vue components or VNodes. */
  icons?: Readonly<Record<string, IconValue>>
  iconResolver?: VueIconResolver | null
  /**
   * The listener of the `navigate` event (`@navigate`), as `h()` takes it:
   * a plain click on a page link switched the view in place, with the new
   * scope and the link's href. Sync the address bar here (such as
   * `history.replaceState` or an Inertia visit with `preserveState`).
   */
  onNavigate?: (scope: InboxScope, href: string) => void
}

/** What the `header` slot receives to build the header row. */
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
  /** Marks the shown tab or category read; ignored while one is in flight, nothing is unread, or `canMarkAllRead` is false. */
  markAllRead(): void
  /** Whether a "Mark all as read" is in flight. */
  markAllReadPending: boolean
  /** Whether the built-in header offers "Archive all" (All or a configured tab, archiving allowed). */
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
  /** The paused line's text, `null` when not paused. The built-in line still shows below a custom row. */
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

/** Warned once per page: a custom header row without the title's id. */
let warnedTitleId = false

/**
 * The top of the notification center, which the panel and the list page
 * share: the panel's title, "Mark all as read", the "More actions" menu
 * with "Archive all" and the pause times, the tabs (All, Unread, Snoozed,
 * Archived and the configured ones, with their counts) and, when
 * `categoryFilter` is on, the category chips. Every change loads the view
 * with the new scope. Slots: `tab` (each tab's content) and `header` (the
 * header row; in the panel, give your heading `id={titleId}`).
 */
export const InboxHeader = defineComponent({
  name: 'InboxHeader',
  props: {
    variant: { type: String as PropType<'panel' | 'page'>, required: true },
    titleId: { type: String, default: undefined },
    view: { type: String, required: true },
    listId: { type: String, default: undefined },
    idPrefix: { type: String, default: undefined },
    url: { type: String, default: undefined },
    pageName: { type: String, default: undefined },
    hrefFor: { type: Function as PropType<(scope: InboxScope) => string>, default: undefined },
    open: { type: Boolean, default: true },
    maxCount: { type: Number, default: 99 },
    locale: { type: String, default: undefined },
    labels: { type: Object as PropType<InboxHeaderLabels>, default: undefined },
    classes: { type: Object as PropType<InboxHeaderClasses>, default: undefined },
    icons: { type: Object as PropType<Readonly<Record<string, IconValue>>>, default: undefined },
    iconResolver: { type: Function as PropType<VueIconResolver | null>, default: undefined },
  },
  emits: {
    navigate: (_scope: InboxScope, _href: string) => true,
  },
  slots: Object as SlotsType<{
    tab?: (tab: InboxTabProps) => VNode[]
    header?: (props: InboxHeaderRenderProps) => VNode[]
  }>,
  setup(props, { emit, slots }) {
    const state = useNotifications({ view: () => props.view })
    const client = useClient()
    const snapshot = useInboxSnapshot()
    // `false` on the server and while hydrating, `true` once mounted.
    const hydrated = ref(!startsFromServer())
    // Its own texts, then the provider's, then the global translations.
    const labels = useLabels(() => props.labels, HEADER_LABEL_KEYS)
    const locale = useLocale(() => props.locale)
    const ownTitleId = useId()
    const ownIdPrefix = useId()
    const menuId = useId()
    const pauseLabelId = useId()
    const t = (name: keyof InboxHeaderLabels): string => headerLabel(labels.value, name)
    const title = () => props.titleId ?? ownTitleId
    const scope = computed<InboxScope>(() => ({
      filter: state.filter.value,
      tab: state.tab.value,
      category: state.category.value,
    }))
    const shared = () => ({
      tabs: state.tabs.value,
      allowedActions: state.allowedActions.value,
      counts: state.counts.value,
      categories: state.categories.value,
      pauseOptions: state.pauseOptions.value,
    })
    const readable = computed(() => canMarkAllRead(scope.value))
    const archivable = computed(() => canArchiveAll(scope.value, state.allowedActions.value))
    const unread = computed(() => scopeUnread(shared(), scope.value))
    // "Archive all" and the pause times, their ends from the store's estimate
    // of the server's clock; the menu shows only in the browser, after a click.
    const menuItems = () =>
      headerMenu(
        shared(),
        scope.value,
        client.stores.value.inbox.serverNow(),
        labels.value,
        locale.value
      )
    const hasMenu = computed(() => menuItems() !== null)

    const menuButton = ref<HTMLButtonElement | null>(null)
    const menuElement = ref<HTMLElement | null>(null)
    const headerElement = ref<HTMLElement | null>(null)
    const menuOpen = ref(false)
    // A menu button: the arrow keys move between the items, and choosing one
    // or pressing Escape closes it and focuses the button. Created on first
    // use; it touches no DOM before.
    let controller: PopoverController | null = null
    const menu = (): PopoverController =>
      (controller ??= createPopoverController({
        reference: () => menuButton.value,
        popover: () => menuElement.value,
        position: { placement: 'bottom-end', offset: 4 },
        menu: true,
        // Closing gives the focus back to the button right after this, and
        // that focus shows no tooltip (see `holdQuietFocus`).
        onOpenChange: (next) => {
          if (!next) holdQuietFocus(menuButton.value)
          menuOpen.value = next
        },
        onClosed: () => releaseQuietFocus(menuButton.value),
      }))
    // Mounted once the menu is in the DOM.
    watch(
      menuOpen,
      (isOpen, _previous, onCleanup) => {
        if (!isOpen || !controller) return
        const current = controller
        current.mount()
        onCleanup(() => current.cleanup())
      },
      { flush: 'post' }
    )
    // The menu closes with the panel, and when it no longer offers anything:
    // its button leaves, and the menu must not come back already open.
    watch([() => props.open, hasMenu], ([isOpen, offers]) => {
      if (isOpen && offers) return
      controller?.close(false)
      menuOpen.value = false
    })

    // One "mark all as read" at a time per header; a request that settles
    // after the header left touches nothing of it.
    let marking = false
    let alive = true
    const markPending = ref(false)

    // The paused line's time: the server's (the counts' stamp) on the server
    // and while hydrating, in the provider's `timeZone`; then the store's
    // estimate of the server's clock, in the browser's zone.
    const pausedText = () => {
      const until = state.pausedUntil.value
      if (until === null) return null
      const lineNow = hydrated.value
        ? client.stores.value.inbox.serverNow()
        : (snapshot?.now ?? (state.counts.value.at > 0 ? state.counts.value.at : 0))
      const lineZone = hydrated.value ? undefined : snapshot?.timeZone
      return pausedLine(until, lineNow, labels.value, locale.value, lineZone)
    }
    const pausing = computed(() => state.pauseOptions.value !== null)

    // The pause announcement (see the announcer below).
    const announcement = ref('')

    onMounted(() => {
      hydrated.value = true
      // A view on a scope nobody offers anymore moves to All.
      watch(
        () => {
          const fallback = state.ready.value ? fallbackScope(shared(), scope.value) : null
          return fallback && JSON.stringify(fallback)
        },
        (key) => {
          if (key) void state.load(JSON.parse(key) as InboxScope)
        },
        { immediate: true }
      )
      warnWithoutTitle()
    })
    // The live region tells a pause changed while the header is in the page,
    // never the state it arrived with. A new announcer at each activation, so
    // a return from `<KeepAlive>` says nothing of what changed while away (as
    // a remount): the state it comes back to is remembered at once (the
    // refs read the stores again in their own activation hooks, which run
    // before this one), so a change right after, even in the same tick, is
    // told.
    whileActive(() => {
      const announcer = createChangeAnnouncer()
      const pause = () => [pausing.value, pausedText() ?? t('resumed')] as const
      const stop = watch(pause, ([isPausing, text]) => {
        if (!isPausing) return
        const said = announcer.next(text)
        if (said !== null) announcement.value = said
      })
      const [isPausing, text] = pause()
      if (isPausing) announcer.next(text)
      return stop
    })
    onUpdated(() => warnWithoutTitle())
    // A `<KeepAlive>` deactivation closes the menu, which lets go of the
    // controller's listeners (the watcher above); it comes back closed.
    whileActive(() => () => {
      controller?.close(false)
      menuOpen.value = false
    })
    onBeforeUnmount(() => {
      alive = false
      controller?.cleanup()
    })

    // A custom row that drops the title id leaves the panel and the tab list
    // without a name (their `aria-labelledby` points at nothing).
    const warnWithoutTitle = () => {
      if (props.variant !== 'panel' || !slots.header || warnedTitleId) return
      if (document.getElementById(title())) return
      warnedTitleId = true
      console.warn(
        `[adonis-inertia-notifications] the header slot rendered no element with id={titleId} ("${title()}"): the panel and its tabs have no accessible name`
      )
    }

    const select = (next: InboxScope): Promise<void> => state.load(next)
    const scopeOf = (tab: Pick<InboxTabProps, 'filter' | 'tab'>): InboxScope => ({
      filter: tab.filter,
      tab: tab.tab,
      category: scope.value.category,
    })
    const href = (next: InboxScope): string =>
      props.hrefFor ? props.hrefFor(next) : listHref(next, props.url, props.pageName)

    // A page link: the browser's for a modified click (a new tab), in place otherwise.
    const navigate = (event: MouseEvent, next: InboxScope) => {
      if (event.defaultPrevented || isModifiedClick(event)) return
      event.preventDefault()
      void select(next)
      const target = event.currentTarget as HTMLElement | null
      emit('navigate', next, target?.getAttribute('href') ?? href(next))
    }

    // Guarded here too: a custom header row may call them whatever it shows.
    const markAllRead = () => {
      if (!readable.value || unread.value === 0 || marking) return
      marking = true
      markPending.value = true
      void state.markAllRead().finally(() => {
        marking = false
        if (alive) markPending.value = false
      })
    }
    const archiveAll = () => {
      if (archivable.value && state.items.value.length > 0) void state.archiveAll()
    }
    // A number of minutes counts from the click; "Until tomorrow" sends the
    // end its item showed, unless the menu stayed open past it.
    const pause = (choice: PauseChoice) => {
      if (choice.preset !== 'tomorrow') return void state.pause(choice.preset)
      const now = client.stores.value.inbox.serverNow()
      void state.pause(
        choice.until.getTime() > now ? choice.until : pauseEnd('tomorrow', new Date(now))
      )
    }
    // The line leaves with its Resume button, so focus moves to the menu
    // button, or else to the panel or the page around the header, or else to
    // the header itself, which always exists.
    const resume = (event: MouseEvent) => {
      const around = (event.currentTarget as HTMLElement).closest<HTMLElement>(
        '[data-inbox-panel], [data-inbox-page]'
      )
      void state.resume()
      focusQuietly(menuButton.value ?? around ?? headerElement.value)
    }

    return () => {
      const panel = props.variant === 'panel'
      const classes = props.classes ?? {}
      const icons = props.icons
      const resolver = props.iconResolver
      const icon = (name: string, className: string) =>
        h(Icon, { name, context: 'inbox', icons, resolver, className })
      const current = scope.value
      const tabs = inboxTabs(shared(), current, labels.value)
      const filterCategories = state.filterCategories.value
      const categories: Array<[string | null, string]> =
        filterCategories.length > 0
          ? [
              [null, t('allCategories')],
              ...filterCategories.map((c) => [c.key, c.label] as [string, string]),
            ]
          : []
      const items = menuItems()
      const text = pausedText()
      const tabIdPrefix = props.idPrefix ?? ownIdPrefix
      const tabId = (tab: InboxTabProps) => inboxTabId(tabIdPrefix, tab)
      // The roving tab stop: the selected tab, or the first.
      const stop = tabs.find((tab) => tab.selected) ?? tabs[0]
      const maxCount = props.maxCount

      const rowProps: InboxHeaderRenderProps = {
        titleId: title(),
        title: t('title'),
        filter: current.filter,
        tab: current.tab,
        category: current.category,
        unread: unread.value,
        canMarkAllRead: readable.value,
        markAllRead,
        markAllReadPending: markPending.value,
        canArchiveAll: archivable.value,
        archiveAll,
        allowedActions: state.allowedActions.value,
        load: (next) => void state.load(next),
        pauseMenu: items?.pause
          ? {
              label: items.pause.label,
              choices: items.pause.choices.map((choice) => ({
                ...choice,
                choose: () => pause(choice),
              })),
            }
          : null,
        pausedUntil: state.pausedUntil.value,
        pausedText: text,
        pause,
        resume: () => void state.resume(),
      }

      const tabContent = (tab: InboxTabProps): VNodeChild[] =>
        slots.tab
          ? slots.tab(tab)
          : tab.count !== null && tab.count > 0
            ? [
                tab.label,
                ' ',
                h(
                  'span',
                  { class: styles.tabCountClass },
                  badgeText(tab.count, maxCount, locale.value)
                ),
              ]
            : [tab.label]

      const categoryContent = (key: string | null, name: string): VNodeChild[] => {
        const count = key === null ? 0 : scopeUnread(shared(), { tab: null, category: key })
        return count > 0
          ? [
              name,
              ' ',
              h(
                'span',
                { class: styles.categoryCountClass },
                badgeText(count, maxCount, locale.value)
              ),
            ]
          : [name]
      }

      const menuChildren: VNode[] = []
      if (items?.archiveAll) {
        menuChildren.push(
          h(
            'button',
            {
              'type': 'button',
              'role': 'menuitem',
              'data-inbox-archive-all': '',
              'aria-disabled': state.items.value.length === 0 ? 'true' : undefined,
              'class': styles.menuItemClass,
              'onClick': archiveAll,
            },
            [icon('archive', styles.menuIconClass), t('archiveAll')]
          )
        )
      }
      if (items?.archiveAll && items.pause) {
        menuChildren.push(h('div', { role: 'separator', class: styles.menuSeparatorClass }))
      }
      if (items?.pause) {
        menuChildren.push(
          h('div', { 'role': 'group', 'aria-labelledby': pauseLabelId }, [
            h('div', { id: pauseLabelId, class: styles.menuLabelClass }, [
              icon('paused', styles.menuIconClass),
              items.pause.label,
            ]),
            ...items.pause.choices.map((choice) =>
              h(
                'button',
                {
                  'key': choice.key,
                  'type': 'button',
                  'role': 'menuitem',
                  'data-inbox-pause-option': choice.key,
                  'class': styles.menuPresetClass,
                  'onClick': () => pause(choice),
                },
                [
                  choice.label,
                  ' ',
                  h(
                    'span',
                    { 'data-inbox-pause-time': '', 'class': styles.pauseTimeClass },
                    choice.time
                  ),
                ]
              )
            ),
          ])
        )
      }

      const actions: VNode | null =
        readable.value || items !== null
          ? h('div', { class: panel ? styles.panelActionsClass : styles.listActionsClass }, [
              readable.value
                ? h(
                    'button',
                    {
                      'type': 'button',
                      'data-inbox-read-all': '',
                      'aria-disabled': unread.value === 0 || markPending.value ? 'true' : undefined,
                      'aria-busy': markPending.value ? 'true' : undefined,
                      'class': styles.textButtonClass,
                      'onClick': markAllRead,
                    },
                    t('markAllAsRead')
                  )
                : null,
              ...(items
                ? [
                    h(Tooltip, { text: t('moreActions') }, () =>
                      h(
                        'button',
                        {
                          'ref': menuButton,
                          'type': 'button',
                          'data-inbox-menu-button': '',
                          'aria-haspopup': 'menu',
                          'aria-label': t('moreActions'),
                          'aria-expanded': String(menuOpen.value),
                          'aria-controls': menuOpen.value ? menuId : undefined,
                          'class': cn(styles.controlClass, classes.control),
                          'onClick': (event: MouseEvent) => menu().toggle(event),
                          'onPointerdown': () => menu().onPointerDown(),
                          'onKeydown': (event: KeyboardEvent) => menu().onKeydown(event),
                          'onFocusout': (event: FocusEvent) => menu().onFocusOut(event),
                        },
                        [icon('more', styles.menuButtonIconClass)]
                      )
                    ),
                    // In the header's DOM, so inside the panel: its popover nests
                    // in the panel's, and focus in it stays "in the panel".
                    menuOpen.value
                      ? h(
                          'div',
                          {
                            'id': menuId,
                            'ref': menuElement,
                            'role': 'menu',
                            'aria-label': t('moreActions'),
                            // Left out without the Popover API: Vue would set the
                            // DOM property to the text "undefined".
                            ...(supportsPopover() ? { popover: 'auto' } : {}),
                            'data-inbox-menu': '',
                            'class': cn(styles.menuClass, classes.menu),
                            'onKeydown': (event: KeyboardEvent) => {
                              // Escape closes the menu only: the panel's handler
                              // (and a modal's around it) must not see it.
                              if (event.key !== 'Escape') return
                              event.preventDefault()
                              event.stopPropagation()
                              menu().close(true)
                            },
                          },
                          menuChildren
                        )
                      : null,
                  ]
                : []),
            ])
          : null

      // While the app offers pausing: the live region, then the line.
      const pausedRow: VNode[] = pausing.value
        ? [
            h(
              'div',
              {
                'aria-live': 'polite',
                'data-inbox-pause-announcer': '',
                'class': styles.srOnlyClass,
              },
              announcement.value
            ),
            ...(text !== null
              ? [
                  h('p', { 'data-inbox-paused-until': '', 'class': styles.pausedClass }, [
                    icon('paused', styles.pausedIconClass),
                    // A new node once hydrated; the server's zone and clock may differ.
                    h(
                      'span',
                      {
                        'key': hydrated.value ? 'browser' : 'server',
                        'data-allow-mismatch': 'text',
                        'class': styles.pausedTextClass,
                      },
                      text
                    ),
                    h(
                      'button',
                      {
                        'type': 'button',
                        'data-inbox-resume': '',
                        'class': styles.resumeClass,
                        'onClick': resume,
                      },
                      t('resume')
                    ),
                  ]),
                ]
              : []),
          ]
        : []

      const children: VNodeChild[] = []
      if (!panel) children.push(...pausedRow)
      if (panel) {
        children.push(
          slots.header
            ? slots.header(rowProps)
            : h('div', { class: styles.panelHeaderClass }, [
                h('h2', { id: title(), class: styles.panelTitleClass }, t('title')),
                actions,
              ]),
          ...pausedRow,
          h(
            'div',
            {
              'role': 'tablist',
              'aria-labelledby': title(),
              'class': styles.tabListClass,
              'onKeydown': (event: KeyboardEvent) => {
                const next = tabForKey(
                  event.key,
                  stop,
                  tabs,
                  isRightToLeft(event.currentTarget as HTMLElement)
                )
                if (next === undefined) return
                event.preventDefault()
                // Selection follows focus, as in the reference.
                void select(scopeOf(next))
                document.getElementById(tabId(next))?.focus()
              },
            },
            tabs.map((tab) =>
              h(
                'button',
                {
                  'key': `${tab.filter}:${tab.tab ?? ''}`,
                  'id': tabId(tab),
                  'type': 'button',
                  'role': 'tab',
                  'aria-selected': String(tab.selected),
                  'aria-controls': props.listId,
                  'tabindex': tab === stop ? 0 : -1,
                  'data-inbox-tab': tab.key,
                  'class': cn(styles.tabClass, classes.tab),
                  'onClick': () => void select(scopeOf(tab)),
                },
                tabContent(tab)
              )
            )
          )
        )
      } else {
        children.push(
          h('div', { class: styles.listToolbarClass }, [
            h(
              'div',
              { class: styles.listTabListClass },
              tabs.map((tab) => {
                const next = scopeOf(tab)
                return h(
                  'a',
                  {
                    'key': `${tab.filter}:${tab.tab ?? ''}`,
                    'href': href(next),
                    'aria-current': tab.selected ? 'page' : undefined,
                    'data-inbox-tab': tab.key,
                    'class': cn(styles.tabClass, classes.tab),
                    'onClick': (event: MouseEvent) => navigate(event, next),
                  },
                  tabContent(tab)
                )
              })
            ),
            slots.header ? slots.header(rowProps) : actions,
          ])
        )
      }
      if (categories.length > 1) {
        children.push(
          h(
            'div',
            { 'role': 'group', 'aria-label': t('categories'), 'class': styles.categoryListClass },
            categories.map(([key, name]) => {
              const next: InboxScope = { ...current, category: key }
              const selected = current.category === key
              return panel
                ? h(
                    'button',
                    {
                      'key': key ?? '',
                      'type': 'button',
                      'data-inbox-category': key ?? '',
                      'aria-pressed': String(selected),
                      'class': cn(styles.categoryClass, classes.category),
                      'onClick': () => void select(next),
                    },
                    categoryContent(key, name)
                  )
                : h(
                    'a',
                    {
                      'key': key ?? '',
                      'href': href(next),
                      'data-inbox-category': key ?? '',
                      'aria-current': selected ? 'page' : undefined,
                      'class': cn(styles.categoryClass, classes.category),
                      'onClick': (event: MouseEvent) => navigate(event, next),
                    },
                    categoryContent(key, name)
                  )
            })
          )
        )
      }

      return h(
        'div',
        {
          'ref': headerElement,
          'data-inbox-header': '',
          // Takes focus when Resume leaves with nothing else to go to; only
          // while pausing is offered, so a header without it keeps its markup.
          'tabindex': pausing.value ? -1 : undefined,
          'class': cn(styles.headerClass, classes.header),
        },
        children
      )
    }
  },
})

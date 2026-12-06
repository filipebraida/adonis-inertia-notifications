// Adapted from inertiaui/notifications (js/notificationCenter.ts), MIT, © Protone Media B.V.
import {
  autoUpdateTopLayerPopover,
  positionTopLayerPopover,
  type Placement,
} from '@inertiaui/vanilla'

import type { InboxCounts } from '../../wire.js'
import { badgeText } from './badge_text.js'
import type { InboxFilter } from '../core/inbox_reducers.js'
import { claimActionErrors } from '../core/action_error_toasts.js'
import { openPanel } from '../core/arrival_toasts.js'
import type { InboxActions } from '../core/bound_actions.js'
import type { InboxApi, InboxState, InboxViewState } from '../core/inbox_store.js'
import { matchesSafely } from './dom.js'
import { HEADER_LABEL_KEYS } from './inbox_header.js'
import { ITEM_LABEL_KEYS, itemControls, runItemControl } from './inbox_item.js'
import {
  formatTranslation,
  labelsFrom,
  trans,
  type TranslationKey,
  type TranslationOverrides,
  type TranslationParams,
  type TranslationValue,
} from './translations.js'

export type { Placement }
export { supportsPopover } from './dom.js'

export { badgeText }

export interface BellLabelOptions {
  /** Which count the bell announces: `unseen` (the default, as the badge) or `unread`. */
  count?: 'unseen' | 'unread'
  /** The highest number said; larger counts read as this number with a plus. Defaults to 99. */
  max?: number
  /** The locale of the number; defaults to the browser's. */
  locale?: string
  /** Whether notifications are paused (`pausedUntil` is set); the name is wrapped by `inbox_bell_paused`. */
  paused?: boolean
  /** Text in place of the `inbox_bell`, `inbox_bell_new` and `inbox_bell_paused` translations. */
  labels?: { bell?: TranslationValue; bellNew?: TranslationValue; bellPaused?: TranslationValue }
  /** Translations asked before the global table, such as the provider's; `labels` still wins. */
  translations?: TranslationOverrides
}

/** The translation key of each bell label. */
export const BELL_LABEL_KEYS = {
  bell: 'inbox_bell',
  bellNew: 'inbox_bell_new',
  bellPaused: 'inbox_bell_paused',
} as const

/**
 * The accessible name of the bell, such as "Notifications, 3 new". `{count}`
 * is the count as the badge shows it ("99+"); a function translation also
 * receives `number`, the raw count, for plurals.
 */
export function bellLabel(
  counts: Pick<InboxCounts, 'unread' | 'unseen'>,
  options: BellLabelOptions = {}
): string {
  const { count = 'unseen', max = 99, locale, paused = false } = options
  const labels = labelsFrom(options.labels, options.translations, BELL_LABEL_KEYS) ?? {}
  const text = (name: keyof typeof BELL_LABEL_KEYS, values: TranslationParams = {}) => {
    const given = labels[name]
    return given === undefined
      ? trans(BELL_LABEL_KEYS[name], values)
      : formatTranslation(given, values)
  }
  const value = counts[count]
  const name =
    value <= 0
      ? text('bell')
      : text('bellNew', { count: badgeText(value, max, locale), number: value })
  return paused ? text('bellPaused', { label: name }) : name
}

/** What a list shortcut runs: the id of the focused notification, and its element. */
export type ListKeyHandler = (id: string, item: HTMLElement) => void

/** What the shortcuts of a list run. A key without a handler does nothing. */
export interface ListKeyHandlers {
  /** U: toggle read and unread. */
  read?: ListKeyHandler
  /** E: archive, or unarchive in the archived list. */
  archive?: ListKeyHandler
  /** X: select or unselect. */
  select?: ListKeyHandler
  /** Enter on the notification itself: open it. */
  open?: ListKeyHandler
  /** H: snooze (offer the times), or unsnooze in the Snoozed list or on a snoozed item. */
  snooze?: ListKeyHandler
}

type Shortcut = 'next' | 'previous' | keyof ListKeyHandlers

const SHORTCUTS: Readonly<Record<string, Shortcut>> = {
  j: 'next',
  arrowdown: 'next',
  k: 'previous',
  arrowup: 'previous',
  u: 'read',
  e: 'archive',
  h: 'snooze',
  x: 'select',
  enter: 'open',
}

// Keys typed into these keep their meaning. A checkbox is not a field, so X
// still selects from it.
const FIELDS = [
  'input:not([type="checkbox"])',
  'textarea',
  'select',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="tab"]',
  '[role="menu"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="listbox"]',
  '[role="option"]',
  '[role="combobox"]',
].join(', ')

/**
 * Keyboard triage in a list of notifications (`[data-inbox-item]` with
 * `data-inbox-id`): J, K and the arrow keys move between notifications; U, E,
 * H, X and Enter run `handlers` on the focused one. Fields, tabs, handled
 * events and keys with Ctrl, Alt or Meta are left alone, and Enter and the
 * arrows keep their meaning on buttons and links inside a notification.
 *
 * `root` holds the notifications; without it, the nearest `[data-inbox-panel]`
 * or `[data-inbox-list]` around the target. Pair it with `keepFocus()`.
 */
export function handleListKeydown(
  event: KeyboardEvent,
  handlers: ListKeyHandlers,
  root?: HTMLElement | null
): void {
  const shortcut = SHORTCUTS[event.key.toLowerCase()]
  const target = event.target instanceof HTMLElement ? event.target : null

  if (
    !shortcut ||
    !target ||
    event.defaultPrevented ||
    event.isComposing ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    target.closest(FIELDS)
  ) {
    return
  }

  const scope = root ?? target.closest<HTMLElement>('[data-inbox-panel], [data-inbox-list]')
  if (!scope) return

  const items = Array.from(scope.querySelectorAll<HTMLElement>('[data-inbox-item]'))
  const current = target.closest<HTMLElement>('[data-inbox-item]')
  const index = current ? items.indexOf(current) : -1

  if (
    (shortcut === 'open' || event.key.startsWith('Arrow')) &&
    target !== current &&
    target !== scope
  ) {
    return
  }

  if (shortcut === 'next' || shortcut === 'previous') {
    const next = items[shortcut === 'next' ? index + 1 : index - 1]
    if (next) {
      event.preventDefault()
      next.focus()
    }
    return
  }

  const handler = handlers[shortcut]
  const id = current?.dataset.inboxId
  if (!current || id === undefined || !handler) return

  event.preventDefault()
  handler(id, current)
}

/** What the list shortcuts of a list read at each key press: its state and actions. */
export type KeyListState = Pick<InboxState, 'items' | 'allowedActions' | 'selectable' | 'filter'> &
  Pick<
    InboxActions,
    | 'read'
    | 'unread'
    | 'archive'
    | 'unarchive'
    | 'remove'
    | 'open'
    | 'snooze'
    | 'unsnooze'
    | 'mute'
    | 'unmute'
  >

/**
 * Which list shortcuts have a handler: U, E and H when the server allows the
 * action (or its opposite), X while items are selectable.
 */
export function listKeyCapabilities(
  allowedActions: readonly string[],
  selectable: boolean
): { read: boolean; archive: boolean; snooze: boolean; select: boolean } {
  const allows = (...names: string[]) => names.some((name) => allowedActions.includes(name))
  return {
    read: allows('read', 'unread'),
    archive: allows('archive', 'unarchive'),
    snooze: allows('snooze', 'unsnooze'),
    select: selectable,
  }
}

/**
 * The handlers of `handleListKeydown` for a list. U and E run the control the
 * item shows (`itemControls`), so a key never does what no visible control
 * offers and never deletes. H presses the item's snooze button, X toggles its
 * checkbox, Enter opens it. A key without a capability in `caps` is inert.
 *
 * `read` returns the latest state and selection at each key press.
 */
export function listKeyHandlers(
  read: () => {
    state: KeyListState
    selection: { selectedIds: ReadonlySet<string>; toggle(id: string, checked: boolean): void }
  },
  caps: { read: boolean; archive: boolean; snooze: boolean; select: boolean }
): ListKeyHandlers {
  const find = (id: string) => read().state.items.find((item) => item.id === id)
  const control = (kind: 'read' | 'archive') => (id: string) => {
    const item = find(id)
    if (!item) return
    const { state: current } = read()
    const name = itemControls(item, current.allowedActions, {
      filter: current.filter,
      now: new Date(),
    })[kind]
    if (name) void runItemControl(current, name, id)
  }
  const handlers: ListKeyHandlers = {
    open: (id) => {
      const item = find(id)
      if (item) read().state.open(item)
    },
  }
  if (caps.read) handlers.read = control('read')
  if (caps.archive) handlers.archive = control('archive')
  if (caps.snooze) {
    handlers.snooze = (id, element) => {
      // Not a button of a group's inner rows.
      const button = [...element.querySelectorAll<HTMLElement>('[data-inbox-snooze]')].find(
        (el) => el.closest('[data-inbox-item]') === element
      )
      if (button) return button.click()
      const item = find(id)
      if (!item) return
      const { state: current } = read()
      const name = itemControls(item, current.allowedActions, {
        filter: current.filter,
        now: new Date(),
      }).snooze
      if (name === 'unsnooze') void runItemControl(current, name, id)
    }
  }
  if (caps.select) {
    handlers.select = (id) => {
      const { selection: current } = read()
      current.toggle(id, !current.selectedIds.has(id))
    }
  }
  return handlers
}

/**
 * What the bell is: a button that opens the panel (with the Popover API), a
 * link to the full page (`href`) without it, or a button that does nothing.
 */
export function bellKind(
  popover: boolean,
  href: string | undefined
): 'button' | 'link' | 'disabled' {
  if (popover) return 'button'
  return href !== undefined ? 'link' : 'disabled'
}

/** What the panel session reads when it opens or closes: the latest of the panel's list. */
export interface CenterSessionList {
  loaded: boolean
  loading: boolean
  actionError: unknown
  load(): Promise<void>
  clearActionError(): void
  clearSelection(): void
  onOpenChange?: (open: boolean) => void
}

/**
 * The open panel's hold on its inbox. Opening holds the arrival toasts,
 * claims failed actions and loads the list the first time. Closing releases
 * both and clears the selection and the failed action's message.
 * `onOpenChange` hears both.
 *
 * `dispose` releases without closing (the panel unmounts); the session works
 * again after it. Nothing starts at creation.
 */
export function createCenterSession(opts: { inbox: InboxApi; read: () => CenterSessionList }): {
  change(open: boolean): void
  dispose(): void
} {
  let releasePanel: (() => void) | null = null
  let releaseErrors: (() => void) | null = null
  const release = () => {
    releasePanel?.()
    releasePanel = null
    releaseErrors?.()
    releaseErrors = null
  }
  return {
    change(open) {
      const current = opts.read()
      if (open) {
        releasePanel ??= openPanel(opts.inbox)
        releaseErrors ??= claimActionErrors(opts.inbox)
        if (!current.loaded && !current.loading) void current.load()
      } else {
        release()
        current.clearSelection()
        if (current.actionError !== null) current.clearActionError()
      }
      current.onOpenChange?.(open)
    },
    dispose: release,
  }
}

/**
 * Keeps keyboard focus in a list when the focused notification leaves the
 * page. Focus moves to the same notification if it rendered anew, else to the
 * next one, the previous one, or `fallback` (the root by default). Focus
 * elsewhere stays. Returns a function that stops it.
 */
export function keepFocus(
  root: HTMLElement,
  fallback: () => HTMLElement | null = () => root
): () => void {
  let focused: { id: string; order: string[] } | undefined

  // By id, because a notification may render anew as another element.
  const itemOf = (id: string): HTMLElement | null =>
    Array.from(root.querySelectorAll<HTMLElement>('[data-inbox-item]')).find(
      (item) => item.dataset.inboxId === id
    ) ?? null
  const ids = (): string[] =>
    Array.from(
      root.querySelectorAll<HTMLElement>('[data-inbox-item]'),
      (item) => item.dataset.inboxId ?? ''
    )

  const track = (): void => {
    const active = document.activeElement
    const id =
      active instanceof HTMLElement && root.contains(active)
        ? active.closest<HTMLElement>('[data-inbox-item]')?.dataset.inboxId
        : undefined
    focused = id === undefined ? undefined : { id, order: ids() }
  }

  const onFocusOut = (event: FocusEvent): void => {
    const target = event.target as Node
    // Focus moved out of the list on purpose.
    if (!(event.relatedTarget instanceof Node && root.contains(event.relatedTarget))) {
      queueMicrotask(() => {
        if (target.isConnected && !root.contains(document.activeElement)) focused = undefined
      })
    }
  }

  const observer =
    typeof MutationObserver === 'function'
      ? new MutationObserver(() => {
          const active = document.activeElement
          if (focused && (active === null || active === document.body)) {
            const { id, order } = focused
            const index = order.indexOf(id)
            const next = [id, ...order.slice(index + 1), ...order.slice(0, index).reverse()]
              .map(itemOf)
              .find((item) => item !== null)
            ;(next ?? fallback())?.focus({ preventScroll: next === undefined })
          }
          track()
        })
      : undefined

  root.addEventListener('focusin', track)
  root.addEventListener('focusout', onFocusOut)
  observer?.observe(root, { childList: true, subtree: true })

  return () => {
    root.removeEventListener('focusin', track)
    root.removeEventListener('focusout', onFocusOut)
    observer?.disconnect()
  }
}

export interface NotificationCenterOptions {
  /** The bell button. */
  trigger: () => HTMLElement | null
  /** The panel: an element with `popover="auto"`, `tabindex="-1"` and `data-inbox-panel`. */
  panel: () => HTMLElement | null
  /**
   * A portal target holding the panel. The controller keeps it in the open
   * modal `<dialog>` around the bell, or in the body, so the panel is never
   * inert under a modal, and sets `display: contents` unless it has an inline
   * display. Leave it out when the panel renders next to the bell. The
   * component creates the host and removes it on unmount.
   */
  host?: () => HTMLElement | null
  /** Where the panel opens next to the bell; it flips when there is no room. Defaults to `bottom-end`. */
  placement?: Placement | (() => Placement)
  /** Runs after the panel opened or closed. */
  onOpenChange?: (open: boolean) => void
  /** Runs when the sentinel given to `observe()` comes within 160px of the end of the list. */
  onEnd?: () => void
  /**
   * Runs when the list (`[data-inbox-scroller]`) scrolls away from its top or
   * back, and with `false` when the panel closes. Call the view's
   * `holdArrivals(scrolled)`.
   */
  onScrolledChange?: (scrolled: boolean) => void
  /**
   * Subscribes to page visits, such as `(fn) => router.on('navigate', fn)`.
   * A visit to another URL than the one the panel opened on closes it.
   */
  onNavigate?: (listener: () => void) => () => void
  /** The current URL, compared on each visit. Defaults to `window.location.href`. */
  location?: () => string
  /** For tests; `null` turns infinite scroll off. Defaults to the global. */
  IntersectionObserver?: typeof IntersectionObserver | null
  /** For tests: the positioning of `@inertiaui/vanilla`. */
  positioning?: {
    position: typeof positionTopLayerPopover
    autoUpdate: typeof autoUpdateTopLayerPopover
  }
}

export interface NotificationCenterController {
  /**
   * Wires the elements; returns the disposer. Mounting again disposes the
   * previous mount. Disposing an open panel hides it and reports
   * `onScrolledChange(false)` and `onOpenChange(false)`.
   */
  mount(): () => void
  /**
   * Escape for the panel and the bell. Call it from the framework's keydown
   * handler on both, so handlers inside the panel can claim the key first.
   * Returns `true` when it closed the panel and focused the bell; the
   * component should then stop its own propagation too, so a modal around the
   * bell does not see the Escape.
   */
  handleKeydown(event: KeyboardEvent): boolean
  open(): void
  close(): void
  toggle(): void
  isOpen(): boolean
  /**
   * Watches the element at the end of the list for `onEnd`, while the panel
   * is open. Call again after the list changed, because a sentinel that
   * stays in view does not report again; `null` stops watching.
   */
  observe(sentinel: Element | null): void
  /** Places the open panel again, such as after its placement changed. */
  place(): void
  /** Whether the list is scrolled away from its top. */
  isScrolled(): boolean
  /** Scrolls the list to its top; with `focusFirst`, focuses its first notification on the next frame. */
  scrollToTop(options?: { focusFirst?: boolean }): void
}

/** Distance in pixels from the end of the list at which the next page starts loading. */
const LOAD_MARGIN = 160

/** The inline styles that placing the panel sets, which the sheet layout of theme.css replaces. */
const PLACEMENT_STYLES = [
  'position',
  'box-sizing',
  'inset',
  'top',
  'right',
  'bottom',
  'left',
  'margin',
  'max-width',
  'max-height',
  'height',
  'overflow-x',
  'overflow-y',
  'overscroll-behavior',
]

interface Mounted {
  handleKeydown(event: KeyboardEvent): boolean
  open(): void
  close(): void
  isOpen(): boolean
  observe(sentinel: Element | null): void
  place(): void
  isScrolled(): boolean
  scrollToTop(options?: { focusFirst?: boolean }): void
  dispose(): void
}

/**
 * The DOM behaviour of the notification center, for any framework: a popover
 * placed next to the bell in the top layer, or a sheet on narrow screens
 * (theme.css). Focus moves into it on open. It closes on Escape (focusing the
 * bell), when focus leaves it and the bell, on a visit to another page, and
 * when a modal dialog opens over it. It reports the end of the list and
 * whether the list is scrolled.
 *
 * Nothing touches the DOM before `mount()`.
 */
export function createNotificationCenterController(
  options: NotificationCenterOptions
): NotificationCenterController {
  let mounted: Mounted | null = null

  return {
    mount() {
      const previous = mounted
      mounted = null
      previous?.dispose()
      const trigger = options.trigger()
      const panel = options.panel()
      if (!trigger || !panel) return () => {}
      const instance = mountController(options, trigger, panel)
      mounted = instance
      return () => {
        if (mounted === instance) mounted = null
        instance.dispose()
      }
    },
    handleKeydown: (event) => mounted?.handleKeydown(event) ?? false,
    open: () => mounted?.open(),
    close: () => mounted?.close(),
    toggle() {
      if (mounted?.isOpen()) mounted.close()
      else mounted?.open()
    },
    isOpen: () => mounted?.isOpen() ?? false,
    observe: (sentinel) => mounted?.observe(sentinel),
    place: () => mounted?.place(),
    isScrolled: () => mounted?.isScrolled() ?? false,
    scrollToTop: (opts) => mounted?.scrollToTop(opts),
  }
}

function mountController(
  options: NotificationCenterOptions,
  trigger: HTMLElement,
  panel: HTMLElement
): Mounted {
  const { position, autoUpdate } = options.positioning ?? {
    position: positionTopLayerPopover,
    autoUpdate: autoUpdateTopLayerPopover,
  }
  const Observer =
    options.IntersectionObserver === undefined
      ? typeof IntersectionObserver === 'function'
        ? IntersectionObserver
        : null
      : options.IntersectionObserver
  const location = options.location ?? (() => window.location.href)
  const host = options.host?.() ?? null

  let disposed = false
  let stopFollowing: (() => void) | undefined
  let observer: IntersectionObserver | undefined
  let observedRoot: Element | null = null
  let sentinel: Element | null = null
  let scrolled = false
  let openedAt: string | undefined
  const frames = new Set<number>()

  // Engines without `:popover-open` throw on it; the last beforetoggle state stands in.
  let shown = false
  let knowsPopoverOpen = true
  try {
    panel.matches(':popover-open')
  } catch {
    knowsPopoverOpen = false
  }
  const isOpen = (): boolean => (knowsPopoverOpen ? matchesSafely(panel, ':popover-open') : shown)

  const frame = (callback: () => void): void => {
    if (typeof requestAnimationFrame !== 'function') return
    const id = requestAnimationFrame(() => {
      frames.delete(id)
      if (!disposed) callback()
    })
    frames.add(id)
  }

  const scroller = (): HTMLElement | null =>
    panel.querySelector<HTMLElement>('[data-inbox-scroller]')

  const placement = (): Placement =>
    typeof options.placement === 'function'
      ? options.placement()
      : (options.placement ?? 'bottom-end')

  // theme.css registers these variables as lengths, so they compute to pixels.
  const length = (name: string, fallback: number): number => {
    const value = Number.parseFloat(getComputedStyle(panel).getPropertyValue(name))
    return Number.isFinite(value) ? value : fallback
  }

  const follow = (): void => {
    if (disposed || !isOpen()) return

    // On narrow screens theme.css shows the panel as a sheet instead.
    if (getComputedStyle(panel).getPropertyValue('--inbox-layout').trim() === 'sheet') {
      stopFollowing?.()
      stopFollowing = undefined
      PLACEMENT_STYLES.forEach((property) => panel.style.removeProperty(property))
      panel.removeAttribute('data-inbox-side')
      return
    }

    // Numbers, not CSS anchors, so the panel keeps its place while it fades out.
    const result = position(trigger, panel, {
      placement: placement(),
      offset: length('--inbox-gap', 8),
      viewportMargin: length('--inbox-offset', 8),
      anchorPositioning: false,
    })
    panel.setAttribute('data-inbox-side', result.placement.split('-')[0]!)
    stopFollowing ??= autoUpdate(trigger, panel, follow)
  }

  // A resize may turn a sheet back into a placed panel.
  const onResize = (): void => {
    if (stopFollowing === undefined) follow()
  }

  let listening = false
  const listenWhileOpen = (on: boolean): void => {
    if (on === listening) return
    listening = on
    if (on) {
      window.addEventListener('resize', onResize)
      window.addEventListener('keydown', onWindowKeydown, true)
    } else {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('keydown', onWindowKeydown, true)
    }
  }

  // Above 1px: sub-pixel scroll at some zoom levels counts as the top.
  const isAway = (element: HTMLElement | null): boolean => (element?.scrollTop ?? 0) > 1

  const setScrolled = (next: boolean): void => {
    if (next === scrolled) return
    scrolled = next
    options.onScrolledChange?.(next)
  }

  const watchEnd = (): void => {
    observer?.disconnect()
    if (!Observer || !sentinel || !isOpen()) return
    const root = sentinel.closest('[data-inbox-scroller]')
    if (!observer || root !== observedRoot) {
      observedRoot = root
      observer = new Observer(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) options.onEnd?.()
        },
        { root, rootMargin: `0px 0px ${LOAD_MARGIN}px 0px` }
      )
    }
    observer.observe(sentinel)
  }

  // Tracks the list height, which theme.css gives the spinner while another
  // list loads. A hidden panel has no height, so the last one is kept.
  let sized: HTMLElement | null = null
  const listSize =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          const list = sized
          if (
            list &&
            list.offsetHeight > 0 &&
            list.querySelector(':scope > [role="status"]') === null
          ) {
            panel.style.setProperty('--inbox-list-height', `${list.offsetHeight}px`)
          }
        })
      : undefined
  const sizeScroller = (): void => {
    const list = scroller()
    if (list === sized) return
    if (sized) listSize?.unobserve(sized)
    sized = list
    if (list) listSize?.observe(list)
  }

  // Everything outside an open modal is inert, the top layer included.
  const modalAround = (): HTMLDialogElement | null => {
    let dialog = trigger.parentElement?.closest('dialog') ?? null
    while (dialog && !(dialog.open && matchesSafely(dialog, ':modal'))) {
      dialog = dialog.parentElement?.closest('dialog') ?? null
    }
    return dialog
  }

  const placeHost = (): void => {
    if (!host) return
    if (!host.style.display) host.style.display = 'contents'
    const parent = modalAround() ?? document.body
    if (host.parentElement !== parent) parent.append(host)
  }

  const show = (): void => {
    if (isOpen()) return
    placeHost()
    try {
      // `source` ties the popover to the bell, like `popovertarget`.
      ;(panel.showPopover as (options?: { source?: HTMLElement }) => void)({ source: trigger })
    } catch {
      // Not a connected popover (yet): nothing to show.
    }
  }

  const hide = (): void => {
    if (!isOpen()) return
    try {
      panel.hidePopover()
    } catch {
      // Already hidden.
    }
  }

  // `toggle` may fire after the first frame, so place the panel before it.
  const onBeforeToggle = (event: Event): void => {
    if (event.target !== panel) return
    shown = (event as ToggleEvent).newState === 'open'
    if (shown) frame(() => stopFollowing === undefined && follow())
  }

  let reported = false
  const report = (open: boolean): void => {
    trigger.setAttribute('aria-expanded', String(open))
    if (open === reported) return
    reported = open
    options.onOpenChange?.(open)
  }

  const onToggle = (event: Event): void => {
    if (event.target !== panel) return
    const open = (event as ToggleEvent).newState === 'open'
    if (open) {
      if (stopFollowing === undefined) follow()
      listenWhileOpen(true)
      openedAt = location()
      // Focus the panel, not its first control, so a stray Enter does nothing.
      if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true })
      watchEnd()
      sizeScroller()
      setScrolled(isAway(scroller()))
    } else {
      stopFollowing?.()
      stopFollowing = undefined
      listenWhileOpen(false)
      observer?.disconnect()
      setScrolled(false)
    }
    report(open)
  }

  const onFocusOut = (event: FocusEvent): void => {
    const next = event.relatedTarget
    if (next instanceof Node && !panel.contains(next) && !trigger.contains(next)) hide()
  }

  // Stops propagation: a modal library listening on the document must not
  // close around the bell too.
  const claim = (event: KeyboardEvent): boolean => {
    event.preventDefault()
    event.stopPropagation()
    hide()
    trigger.focus()
    return true
  }

  const isEscape = (event: KeyboardEvent): boolean =>
    event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && isOpen()

  // For keys in the panel and on the bell. An open popover inside the panel,
  // such as a menu, takes its own Escape first.
  const handleKeydown = (event: KeyboardEvent): boolean => {
    if (disposed || !isEscape(event)) return false
    const inner = event.target instanceof Element ? event.target.closest('[popover]') : null
    if (
      inner &&
      inner !== panel &&
      panel.contains(inner) &&
      matchesSafely(inner, ':popover-open')
    ) {
      return false
    }
    return claim(event)
  }

  // Escape with focus elsewhere, such as on the body after a click: close
  // only the panel, not a modal around the bell. Keys in the panel or on the
  // bell go to `handleKeydown`; keys in another open popover or dialog above
  // the panel are left to it.
  const onWindowKeydown = (event: KeyboardEvent): void => {
    if (!isEscape(event)) return
    const target = event.target instanceof Node ? event.target : null
    if (target && (panel.contains(target) || trigger.contains(target))) return
    const element = target instanceof Element ? target : (target?.parentElement ?? null)
    // A focused toast closes on its own Escape.
    if (element?.closest('[data-toaster], [data-toast-id]')) return
    let layer = element?.closest<HTMLElement>('[popover], dialog') ?? null
    while (layer) {
      const open =
        layer instanceof HTMLDialogElement ? layer.open : matchesSafely(layer, ':popover-open')
      if (open && !layer.contains(trigger)) return
      layer = layer.parentElement?.closest<HTMLElement>('[popover], dialog') ?? null
    }
    claim(event)
  }

  const onScroll = (event: Event): void => {
    const target = event.target
    if (target instanceof HTMLElement && target.matches('[data-inbox-scroller]') && isOpen()) {
      setScrolled(isAway(target))
    }
  }

  // A dialog opening over the panel closes it; ones inside the panel or around the bell do not.
  const opensOver = (element: Element): boolean =>
    element !== panel && !panel.contains(element) && !element.contains(trigger)

  const isDialogPopover = (target: EventTarget | null): target is HTMLElement =>
    target instanceof HTMLElement &&
    target.hasAttribute('popover') &&
    /^(alert)?dialog$/.test(target.getAttribute('role') ?? '')

  const onDocumentToggle = (event: Event): void => {
    if ((event as ToggleEvent).newState !== 'open' || !isOpen()) return
    const target = event.target
    if (
      (isDialogPopover(target) ||
        (target instanceof HTMLDialogElement && matchesSafely(target, ':modal'))) &&
      opensOver(target)
    ) {
      hide()
    }
  }

  const dialogObserver =
    typeof MutationObserver === 'function'
      ? new MutationObserver((records) => {
          if (disposed) return
          let changed = false
          for (const record of records) {
            // A removed open dialog may take the host along.
            if (record.type === 'childList') {
              if (host && !host.isConnected) changed = true
              continue
            }
            const dialog = record.target
            if (!(dialog instanceof HTMLDialogElement)) continue
            changed = true
            if (isOpen() && dialog.open && matchesSafely(dialog, ':modal') && opensOver(dialog)) {
              hide()
            }
          }
          if (!changed || !host) return
          // The modal around the bell changed: close, then move the host.
          const parent = modalAround() ?? document.body
          if (host.parentElement !== parent || !host.isConnected) {
            hide()
            placeHost()
          }
        })
      : undefined

  const stopNavigating = options.onNavigate?.(() => {
    if (isOpen() && location() !== openedAt) hide()
  })

  placeHost()
  sizeScroller()
  dialogObserver?.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['open'],
  })
  trigger.setAttribute('aria-expanded', String(isOpen()))
  panel.addEventListener('beforetoggle', onBeforeToggle)
  panel.addEventListener('toggle', onToggle)
  panel.addEventListener('focusout', onFocusOut)
  panel.addEventListener('scroll', onScroll, { capture: true, passive: true })
  trigger.addEventListener('focusout', onFocusOut)
  document.addEventListener('toggle', onDocumentToggle, true)

  return {
    handleKeydown,
    open: show,
    close: hide,
    isOpen,
    observe(next) {
      sentinel = next
      if (next) watchEnd()
      else observer?.disconnect()
    },
    place: follow,
    isScrolled: () => scrolled,
    scrollToTop({ focusFirst = false } = {}) {
      const element = scroller()
      if (element) element.scrollTop = 0
      setScrolled(false)
      if (focusFirst) {
        frame(() =>
          panel.querySelector<HTMLElement>('[data-inbox-item]')?.focus({ preventScroll: true })
        )
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      const wasOpen = isOpen()
      stopNavigating?.()
      observer?.disconnect()
      listSize?.disconnect()
      dialogObserver?.disconnect()
      stopFollowing?.()
      stopFollowing = undefined
      frames.forEach((id) => cancelAnimationFrame(id))
      frames.clear()
      panel.removeEventListener('beforetoggle', onBeforeToggle)
      panel.removeEventListener('toggle', onToggle)
      panel.removeEventListener('focusout', onFocusOut)
      panel.removeEventListener('scroll', onScroll, { capture: true })
      trigger.removeEventListener('focusout', onFocusOut)
      document.removeEventListener('toggle', onDocumentToggle, true)
      listenWhileOpen(false)
      // The toggle event is async and its listeners are gone, so report the
      // close here: a view must not keep holding arrivals.
      if (wasOpen) hide()
      setScrolled(false)
      if (reported) report(false)
    },
  }
}

/** Texts of the list's states, in place of the `inbox_*` translations. */
export interface InboxListLabels {
  /** Read by screen readers while the list loads. */
  loading?: TranslationValue
  /** The empty All list, and a configured tab. */
  empty?: TranslationValue
  emptyUnread?: TranslationValue
  emptySnoozed?: TranslationValue
  emptyArchived?: TranslationValue
  /** Loading the list, or its next page, failed. */
  error?: TranslationValue
  retry?: TranslationValue
  /** The button of the items that arrived while the list was scrolled; `{count}`. */
  showNew?: TranslationValue
  /** An action on an item failed (`actionError`). */
  updateFailed?: TranslationValue
  /** The button that clears the failed action's message. */
  dismissError?: TranslationValue
  /** The panel's link to the full page (`href`). */
  viewAll?: TranslationValue
  /** The list page's button of the next page (`loadMore="button"`). */
  loadMore?: TranslationValue
  /** The day headings of the list page (`groupByDay`); other days show their date. */
  today?: TranslationValue
  yesterday?: TranslationValue
}

/** The translation key of each list label. */
export const LIST_LABEL_KEYS = {
  loading: 'inbox_loading',
  empty: 'inbox_empty',
  emptyUnread: 'inbox_empty_unread',
  emptySnoozed: 'inbox_empty_snoozed',
  emptyArchived: 'inbox_empty_archived',
  error: 'inbox_error',
  retry: 'inbox_retry',
  showNew: 'inbox_show_new',
  updateFailed: 'inbox_update_failed',
  dismissError: 'inbox_dismiss_error',
  viewAll: 'inbox_view_all',
  loadMore: 'inbox_load_more',
  today: 'inbox_today',
  yesterday: 'inbox_yesterday',
} as const satisfies Record<keyof InboxListLabels, TranslationKey>

/** The translation key of every label the notification center and the list page take. */
export const CENTER_LABEL_KEYS = {
  ...BELL_LABEL_KEYS,
  ...HEADER_LABEL_KEYS,
  ...ITEM_LABEL_KEYS,
  ...LIST_LABEL_KEYS,
} as const

/** The text of a list label: the one given, else the translation. */
export function listLabel(
  labels: InboxListLabels | undefined,
  name: keyof InboxListLabels,
  params: TranslationParams = {}
): string {
  const given = labels?.[name]
  return given === undefined
    ? trans(LIST_LABEL_KEYS[name], params)
    : formatTranslation(given, params)
}

/** What the empty list says, by its built-in tab: Unread, Snoozed and Archived have their own text. */
export function emptyText(filter: InboxFilter, labels?: InboxListLabels): string {
  const names = {
    all: 'empty',
    unread: 'emptyUnread',
    snoozed: 'emptySnoozed',
    archived: 'emptyArchived',
  } as const satisfies Record<InboxFilter, keyof InboxListLabels>
  return listLabel(labels, names[filter])
}

/**
 * What a list shows: the spinner until its first page landed, the error when
 * loading failed (also over shown rows), the empty text, or its items. A
 * failed next page keeps the rows (`moreFailed`).
 */
export function listState(
  view: Pick<InboxViewState, 'loaded' | 'loading' | 'error' | 'moreFailed' | 'items'>
): 'loading' | 'error' | 'empty' | 'items' {
  if (view.error !== null && !view.moreFailed && !view.loading) return 'error'
  if (view.items.length > 0) return 'items'
  if (!view.loaded || view.loading) return 'loading'
  return 'empty'
}

// Adapted from inertiaui/notifications (js/toaster.ts), MIT, © Protone Media B.V.
import { createAnnouncer, prefersReducedMotion, type Announcer } from '@inertiaui/vanilla'

import type { ToastPosition } from '../../wire.js'
import type { ToastApi, VisibleToast } from '../core/toast_store.js'
import { matchesSafely } from './dom.js'
import { own } from './icons.js'
import {
  hasTranslation,
  formatTranslation,
  trans,
  type Translate,
  type TranslationKey,
  type TranslationOverrides,
  type TranslationValue,
} from './translations.js'

/** The shortcut that focuses the newest toast, as in the reference. */
export const DEFAULT_HOTKEY = 'F8'

/** Every position, in the order their lists render. */
export const TOAST_POSITIONS: readonly ToastPosition[] = [
  'top-left',
  'top-center',
  'top-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
]

export interface ToasterSettings {
  /** Where toasts without a `position` of their own show. */
  position: ToastPosition
  /** Show every toast at full height instead of stacking them. */
  expand: boolean
  /** Whether a toast can be swiped away toward its edge. */
  swipe: boolean
  /**
   * `KeyboardEvent.code` of the key that focuses the newest toast, such as
   * `'F8'`, or codes and modifier names, such as `['altKey', 'KeyT']`.
   * `false` (or an empty list) turns the shortcut off.
   */
  hotkey: string | readonly string[] | false
  /** Keep the toasts usable above modal dialogs and dialog popovers. */
  aboveModals: boolean
  /** Distance from the edges of the screen, any CSS length (`--toast-offset`). */
  offset?: string
  /** Space between expanded toasts, any CSS length (`--toast-gap`). */
  gap?: string
  /** The Toaster's `name`: it handles the toasts whose `toaster` matches. */
  name?: string | null
  /** How many toasts show in the collapsed stack. Defaults to 3. */
  visibleToasts?: number
  /** The words announced before a toast's title, in place of the `toast_type_` translations. */
  typeLabels?: Readonly<Partial<Record<string, string>>>
}

export interface ToasterController {
  /**
   * Starts the controller: places the host, listens for pointer, focus and
   * keyboard events, follows modal dialogs and pauses while the tab is hidden.
   * Returns a disposer that removes everything it added. The host itself is
   * left where it is, for the component to remove.
   */
  mount(): () => void
  /** Registers (or, with `null`, forgets) the element of a toast. */
  onToastElement(id: string, el: HTMLElement | null): void
  /** Call after every render: lays out, observes and announces what was rendered. */
  update(): void
}

const modifiers = ['altKey', 'ctrlKey', 'metaKey', 'shiftKey'] as const
type Modifier = (typeof modifiers)[number]
const modifierKeys: Record<Modifier, TranslationKey> = {
  altKey: 'toaster_hotkey_alt',
  ctrlKey: 'toaster_hotkey_ctrl',
  metaKey: 'toaster_hotkey_meta',
  shiftKey: 'toaster_hotkey_shift',
}

/** The inline styles of the host while it is a popover in the top layer. */
const LAYER_STYLES: Record<string, string> = {
  'width': '0',
  'height': '0',
  'margin': '0',
  'padding': '0',
  'border': '0',
  'overflow': 'visible',
  'background': 'none',
  'color': 'inherit',
  'pointer-events': 'auto',
}

/** A swipe this far, or this fast in px/ms, dismisses the toast. */
const SWIPE_DISTANCE = 45
const SWIPE_VELOCITY = 0.11

/** The shortcut as a list of keys; empty when it is off. */
function hotkeyKeys(hotkey: ToasterSettings['hotkey']): readonly string[] {
  if (hotkey === false) return []
  return typeof hotkey === 'string' ? [hotkey] : hotkey
}

/** The shortcut as people read it, such as "Alt+T". */
export function hotkeyLabel(hotkey: ToasterSettings['hotkey'], t: Translate = trans): string {
  return hotkeyKeys(hotkey)
    .map((key) =>
      Object.hasOwn(modifierKeys, key)
        ? t(modifierKeys[key as Modifier])
        : key.replace(/^(Key|Digit)/, '')
    )
    .join(t('toaster_hotkey_separator'))
}

/**
 * The accessible name of the toast region: the given label, or the
 * translation, with the shortcut. `t` resolves the translations (`trans`
 * by default; a provider's table first with `translatorFor`).
 */
export function regionLabel(
  label: string | undefined,
  hotkey: ToasterSettings['hotkey'],
  t: Translate = trans
): string {
  const name = label ?? t('toaster_label')
  return hotkeyKeys(hotkey).length > 0
    ? t('toaster_label_with_hotkey', { label: name, hotkey: hotkeyLabel(hotkey, t) })
    : name
}

/**
 * The accessible name of a dismiss button: the given template (such as a
 * Toaster's `dismissLabel` prop, with `{title}`), or the `toast_dismiss`
 * translation, with the toast's title.
 */
export function dismissLabel(
  template: TranslationValue | undefined,
  toast: Pick<VisibleToast, 'title'>
): string {
  return template === undefined
    ? trans('toast_dismiss', { title: toast.title })
    : formatTranslation(template, { title: toast.title })
}

/** The word that screen readers announce before a toast's title, from `labels` or the `toast_type_` translation. */
export function typeLabel(type: string, labels: ToasterSettings['typeLabels'] = {}): string {
  const label = own(labels, type)
  if (label !== undefined) return label
  const key = `toast_type_${type}` as const
  // A custom type is announced without a word, unless the app registered
  // a translation for it with `setTranslations`.
  return hasTranslation(key) ? trans(key) : ''
}

const TYPE_PREFIX = 'toast_type_'

/**
 * The type words of a table of translations (`toast_type_<type>`), by type:
 * what a provider's `labels` add to a Toaster's `typeLabels`. `undefined`
 * without a table or without any type word in it.
 */
export function toastTypeWords(
  table: TranslationOverrides | undefined
): Record<string, string> | undefined {
  if (table === undefined) return undefined
  let types: Record<string, string> | undefined
  for (const key of Object.keys(table)) {
    if (!key.startsWith(TYPE_PREFIX)) continue
    const value = (table as Record<string, TranslationValue | undefined>)[key]
    if (value === undefined) continue
    types ??= {}
    types[key.slice(TYPE_PREFIX.length)] = formatTranslation(value)
  }
  return types
}

/** The text screen readers announce for a toast, such as "Error: Payment failed. Your card was declined." */
export function announcement(
  toast: Pick<VisibleToast, 'type' | 'title' | 'description'> & {
    actions: ReadonlyArray<{ altText?: string | null }>
  },
  labels: ToasterSettings['typeLabels'] = {}
): string {
  const label = typeLabel(toast.type, labels)
  const title = label ? `${label}: ${toast.title}` : toast.title
  const sentences = [/[.!?…]$/.test(title) ? title : `${title}.`]
  if (toast.description) sentences.push(toast.description)
  for (const action of toast.actions) {
    if (action.altText) sentences.push(action.altText)
  }
  return sentences.join(' ')
}

/** Groups toasts by the position they show at, newest first, in a stable order. */
export function toastsByPosition<T extends { position: ToastPosition | null }>(
  toasts: readonly T[],
  fallback: ToastPosition
): Array<[ToastPosition, T[]]> {
  const groups = new Map<ToastPosition, T[]>()
  // Newest first, so keyboard users reach the newest toast first.
  for (const toast of [...toasts].reverse()) {
    const position = toast.position ?? fallback
    groups.set(position, [...(groups.get(position) ?? []), toast])
  }
  return TOAST_POSITIONS.filter((position) => groups.has(position)).map((position) => [
    position,
    groups.get(position)!,
  ])
}

let controllerCounter = 0

/**
 * The DOM behaviour of a Toaster, for any framework: measuring and stacking
 * the toasts, expanding a stack while it is hovered or focused, pausing
 * timers (hover, focus, swipe, hidden tab), swipe to dismiss, progress bars,
 * the keyboard shortcut, Escape, moving focus when a focused toast closes,
 * following open modal dialogs, staying usable above them, and screen reader
 * announcements.
 *
 * The host holds the rendered region (`[data-toaster]`, or the host itself),
 * its lists (`[data-toast-list][data-position]`), the toasts
 * (`[data-toast-id][data-state][data-dismissible]` with a `[data-toast-body]`
 * and optionally a `[data-toast-progress]`), and two live regions
 * (`[data-toaster-live="polite"]`, `[data-toaster-live="assertive"]`). The
 * controller moves the host, so it must be an element the framework does not
 * place itself (a portal target appended to the body).
 *
 * Nothing touches the DOM before `mount()`.
 */
export function createToasterController(
  api: ToastApi,
  host: () => HTMLElement | null,
  settings: () => ToasterSettings
): ToasterController {
  const id = ++controllerCounter
  // Each Toaster pauses for reasons of its own, and each cause has its own
  // reason, so releasing one never resumes while another still holds.
  const reasons = {
    hover: `toaster-${id}-hover`,
    focus: `toaster-${id}-focus`,
    swipe: `toaster-${id}-swipe`,
    hidden: `toaster-${id}-hidden`,
  }
  const elements = new Map<string, HTMLElement>()
  let mounted: Mounted | null = null

  return {
    mount() {
      const previous = mounted
      mounted = null
      previous?.dispose()
      const root = host()
      if (!root) return () => {}
      const instance = mountController(api, root, settings, elements, reasons)
      mounted = instance
      instance.update()
      return () => {
        // Forgotten first: resuming its pause reasons notifies the store's
        // listeners, and a render they trigger must not reach it again.
        if (mounted === instance) mounted = null
        instance.dispose()
      }
    },
    onToastElement(toastId, el) {
      const previous = elements.get(toastId)
      if (el) elements.set(toastId, el)
      else elements.delete(toastId)
      if (previous === el) return
      if (previous) mounted?.unobserve(previous)
      mounted?.observe(el)
    },
    update() {
      mounted?.update()
    },
  }
}

interface Mounted {
  update(): void
  observe(el: HTMLElement | null): void
  unobserve(el: HTMLElement): void
  dispose(): void
}

function mountController(
  api: ToastApi,
  host: HTMLElement,
  settings: () => ToasterSettings,
  elements: Map<string, HTMLElement>,
  reasons: Record<'hover' | 'focus' | 'swipe' | 'hidden', string>
): Mounted {
  const region = (): HTMLElement => host.querySelector<HTMLElement>('[data-toaster]') ?? host
  let announcer: Announcer | null = null
  const announced = new Map<string, number>()
  const counts = new Map<string, number>()
  const progress = new Map<string, { key: string; bar: HTMLElement; animation?: Animation }>()
  let disposed = false
  const timeouts = new Set<ReturnType<typeof setTimeout>>()
  const frames = new Set<number>()

  let hovered: HTMLElement | null = null
  let focusedItem: HTMLElement | null = null
  let focusedIndex = 0
  let returnFocus: HTMLElement | null = null
  let modality: 'keyboard' | 'pointer' | 'touch' = 'pointer'
  let swipe: {
    item: HTMLElement
    pointerId: number
    x: number
    time: number
    dx: number
    active: boolean
  } | null = null

  const name = () => settings().name ?? null
  const ownToasts = (): VisibleToast[] =>
    api.store.getSnapshot().toasts.filter((toast) => toast.toaster === name())
  const lists = (): HTMLElement[] =>
    Array.from(host.querySelectorAll<HTMLElement>('[data-toast-list]'))
  const elementOf = (toastId: string): HTMLElement | null => {
    const known = elements.get(toastId)
    if (known && host.contains(known)) return known
    return host.querySelector<HTMLElement>(`[data-toast-id="${CSS.escape(toastId)}"]`)
  }
  const itemOf = (target: EventTarget | null): HTMLElement | null =>
    target instanceof Element ? (target.closest<HTMLElement>('[data-toast-id]') ?? null) : null
  const isOpen = (item: HTMLElement): boolean => item.dataset.state !== 'closing'

  /** Open toasts, newest first across every position. */
  const items = (): HTMLElement[] =>
    ownToasts()
      .reverse()
      .map((toast) => elementOf(toast.id))
      .filter((item): item is HTMLElement => item !== null && isOpen(item))

  // The body holds the content at its natural height, while a toast behind
  // the front one takes the front one's height.
  const heightOf = (item: HTMLElement): number => {
    const body = item.querySelector<HTMLElement>('[data-toast-body]')
    return (body?.offsetHeight ?? item.offsetHeight) + (item.offsetHeight - item.clientHeight)
  }

  const layout = (): void => {
    const { expand, offset, gap } = settings()
    const visibleToasts = settings().visibleToasts ?? 3

    for (const list of lists()) {
      const open = (Array.from(list.children) as HTMLElement[]).filter(
        (child) => child.hasAttribute('data-toast-id') && isOpen(child)
      )
      let before = 0

      list.dataset.expanded = String(
        expand || list === hovered || list.contains(document.activeElement)
      )

      open.forEach((item, index) => {
        const height = heightOf(item)
        item.style.setProperty('--toast-index', String(index))
        item.style.setProperty('--toast-before', `${before}px`)
        item.style.setProperty('--toast-height', `${height}px`)
        item.style.zIndex = String(open.length - index)
        item.dataset.front = String(index === 0)
        item.dataset.overflow = String(index >= visibleToasts)

        // An element reused for a toast that came back after a swipe starts in place.
        if (item !== swipe?.item) {
          delete item.dataset.swipeOut
          item.style.removeProperty('--toast-swipe')
        }
        before += height
      })

      list.style.setProperty('--toast-count', String(open.length))
      list.style.setProperty(
        '--toast-visible',
        String(Math.max(1, Math.min(open.length, visibleToasts)))
      )
      list.style.setProperty('--toast-front-height', `${open[0] ? heightOf(open[0]) : 0}px`)
      list.style.setProperty('--toast-heights', `${before}px`)
      // Left unset, the theme's defaults apply.
      if (offset === undefined) list.style.removeProperty('--toast-offset')
      else list.style.setProperty('--toast-offset', offset)
      if (gap === undefined) list.style.removeProperty('--toast-gap')
      else list.style.setProperty('--toast-gap', gap)
    }
  }

  const resizeObserver =
    typeof ResizeObserver === 'function' ? new ResizeObserver(() => layout()) : undefined
  const observed = new WeakSet<Element>()
  const observe = (el: HTMLElement | null): void => {
    const body = el?.querySelector('[data-toast-body]')
    if (body && resizeObserver && !observed.has(body)) {
      observed.add(body)
      resizeObserver.observe(body)
    }
  }

  const unobserve = (el: HTMLElement): void => {
    const body = el.querySelector('[data-toast-body]')
    if (body && resizeObserver && observed.has(body)) {
      observed.delete(body)
      resizeObserver.unobserve(body)
    }
  }

  const syncProgress = (): void => {
    const animate = !prefersReducedMotion()
    const seen = new Set<string>()

    for (const toast of ownToasts()) {
      const bar = elementOf(toast.id)?.querySelector<HTMLElement>('[data-toast-progress]')
      const timer = api.timer(toast.id)
      if (!bar || !timer) continue
      seen.add(toast.id)

      const fraction = Math.max(0, timer.remaining / timer.duration)

      // Without motion, the bar shows the time left whenever the toast
      // changes, pauses, or resumes.
      if (!animate || typeof bar.animate !== 'function') {
        progress.get(toast.id)?.animation?.cancel()
        progress.set(toast.id, { key: 'static', bar })
        bar.style.transform = `scaleX(${fraction})`
        continue
      }

      // A running timer keeps the same end time until it is paused or restarted.
      const key = timer.paused
        ? `pause:${Math.round(timer.remaining)}`
        : `run:${Math.round((Date.now() + timer.remaining) / 50)}`
      const current = progress.get(toast.id)
      if (current?.key === key && current.bar === bar) continue

      current?.animation?.cancel()
      bar.style.transform = `scaleX(${fraction})`
      const animation = timer.paused
        ? undefined
        : bar.animate([{ transform: `scaleX(${fraction})` }, { transform: 'scaleX(0)' }], {
            duration: timer.remaining,
            easing: 'linear',
            fill: 'forwards',
          })
      progress.set(toast.id, { key, bar, animation })
    }

    for (const [toastId, entry] of progress) {
      if (!seen.has(toastId)) {
        entry.animation?.cancel()
        progress.delete(toastId)
      }
    }
  }

  const unsubscribe = api.store.subscribe(syncProgress)

  const focusLeft = (): void => {
    focusedItem = null
    api.resume(undefined, reasons.focus)
  }

  // The focused toast closed: focus the toast that took its place, or go back
  // to where the user was. A mouse keeps the stack expanded by hovering it,
  // but a finger only through focus, so after a tap focus stays in the stack.
  const restoreFocus = (): void => {
    const remaining = items()
    const next =
      modality === 'pointer' ? undefined : remaining[Math.min(focusedIndex, remaining.length - 1)]
    const target = returnFocus

    focusLeft()

    if (next) {
      next.focus()
    } else if (target?.isConnected) {
      returnFocus = null
      target.focus({ preventScroll: true })
    }
  }

  const checkFocus = (): void => {
    if (focusedItem && (!focusedItem.isConnected || !isOpen(focusedItem))) {
      restoreFocus()
    } else if (!host.contains(document.activeElement)) {
      // The user moved focus elsewhere, so a toast that closes later does not send it back.
      returnFocus = null
      focusLeft()
    }
  }

  const onFocusIn = (event: FocusEvent): void => {
    if (event.relatedTarget instanceof HTMLElement && !host.contains(event.relatedTarget)) {
      returnFocus = event.relatedTarget
    }
    focusedItem = itemOf(event.target)
    focusedIndex = focusedItem ? items().indexOf(focusedItem) : 0
    api.pause(undefined, reasons.focus)
    layout()
  }

  // Checks focus once the browser has settled it, cancelled on dispose.
  const recheckFocus = (): void => {
    const handle = setTimeout(() => {
      timeouts.delete(handle)
      checkFocus()
      layout()
    })
    timeouts.add(handle)
  }

  // A removed element may or may not fire focusout, and the new focus is only known afterwards.
  const onFocusOut = (): void => recheckFocus()

  const onKeyDown = (event: KeyboardEvent): void => {
    modality = 'keyboard'
    const item = itemOf(event.target)
    if (
      event.key === 'Escape' &&
      item?.dataset.toastId !== undefined &&
      item.dataset.dismissible !== 'false'
    ) {
      event.preventDefault()
      // Handled here: a dialog around the host that closes on any Escape the
      // document hears (without checking defaultPrevented, as
      // adonis-inertia-modal does) must not close as well.
      event.stopPropagation()
      api.dismiss(item.dataset.toastId, 'escape')
    }
  }

  const setHovered = (list: HTMLElement | null): void => {
    if (hovered === list) return
    hovered = list
    if (list) api.pause(undefined, reasons.hover)
    else api.resume(undefined, reasons.hover)
    layout()
  }

  const listOf = (target: EventTarget | null): HTMLElement | null =>
    target instanceof Element ? (target.closest<HTMLElement>('[data-toast-list]') ?? null) : null

  // A finger does not hover. Expanding the stack when it lands shows the
  // toasts behind the front one, and Safari on iOS takes a tap that shows
  // content for a hover and drops its click, so the dismiss button of a
  // stacked toast never fires. A tap expands the stack by focusing the toast.
  const onPointerOver = (event: PointerEvent): void => {
    if (event.pointerType !== 'touch') setHovered(listOf(event.target))
  }

  const onPointerOut = (event: PointerEvent): void => {
    if (event.pointerType !== 'touch' && listOf(event.relatedTarget) === null) setHovered(null)
  }

  const swipeDirection = (item: HTMLElement): 'left' | 'right' | 'both' => {
    const position = item.closest<HTMLElement>('[data-toast-list]')?.dataset.position ?? ''
    return position.endsWith('right') ? 'right' : position.endsWith('left') ? 'left' : 'both'
  }

  const allowed = (item: HTMLElement, dx: number): boolean => {
    const direction = swipeDirection(item)
    return direction === 'both' || (direction === 'right' ? dx > 0 : dx < 0)
  }

  const onPointerDown = (event: PointerEvent): void => {
    modality = event.pointerType === 'touch' ? 'touch' : 'pointer'

    // One pointer drags at a time, so a second finger on another toast does
    // not take over the swipe. A swipe that never started moving has no
    // pointer capture and may have missed its pointerup, so a new press
    // replaces it.
    if (swipe?.active || !settings().swipe) return

    const item = itemOf(event.target)
    const interactive =
      event.target instanceof Element &&
      event.target.closest('a, button, input, select, textarea, [data-toast-no-swipe]')

    if (
      event.button !== 0 ||
      !item ||
      interactive ||
      item.dataset.dismissible === 'false' ||
      !isOpen(item)
    ) {
      return
    }

    swipe = {
      item,
      pointerId: event.pointerId,
      x: event.clientX,
      time: Date.now(),
      dx: 0,
      active: false,
    }
  }

  const onPointerMove = (event: PointerEvent): void => {
    if (!swipe || event.pointerId !== swipe.pointerId) return

    // A press whose button went up where the toasts did not hear it, such as
    // outside them, or whose toast closed, ends before it becomes a drag.
    if (
      !swipe.active &&
      ((event.buttons & 1) === 0 || !swipe.item.isConnected || !isOpen(swipe.item))
    ) {
      swipe = null
      return
    }

    const dx = event.clientX - swipe.x

    if (!swipe.active) {
      if (Math.abs(dx) < 4) return
      swipe.active = true
      swipe.item.dataset.swiping = 'true'
      // Capture fails for pointers that are no longer active; the swipe still works without it.
      try {
        swipe.item.setPointerCapture(event.pointerId)
      } catch {}
      api.pause(undefined, reasons.swipe)
    }

    swipe.dx = dx

    // Dragging the wrong way moves the toast a little, so it does not feel stuck.
    const offset = allowed(swipe.item, dx) ? dx : Math.sign(dx) * Math.min(Math.abs(dx) * 0.15, 8)
    swipe.item.style.setProperty('--toast-swipe', `${offset}px`)
  }

  const endSwipe = (dismiss: boolean): void => {
    if (!swipe) return
    const { item, dx, active } = swipe
    const toastId = item.dataset.toastId
    swipe = null
    if (!active) return

    delete item.dataset.swiping
    api.resume(undefined, reasons.swipe)

    if (dismiss && toastId !== undefined) {
      item.dataset.swipeOut = dx > 0 ? 'right' : 'left'
      api.dismiss(toastId, 'swipe')
    } else {
      item.style.removeProperty('--toast-swipe')
    }
  }

  const onPointerUp = (event: PointerEvent): void => {
    if (!swipe || event.pointerId !== swipe.pointerId) return
    const velocity = Math.abs(swipe.dx) / Math.max(1, Date.now() - swipe.time)
    const selecting = (window.getSelection?.()?.toString() ?? '') !== ''
    endSwipe(
      !selecting &&
        allowed(swipe.item, swipe.dx) &&
        (Math.abs(swipe.dx) >= SWIPE_DISTANCE || velocity > SWIPE_VELOCITY)
    )
  }

  const onPointerCancel = (event: PointerEvent): void => {
    if (event.pointerId === swipe?.pointerId) endSwipe(false)
  }

  // Above modals, the toasts are in the top layer but outside the dialogs of
  // other libraries, such as Radix and Reka. Those dialogs move focus back
  // when a focusout event tells them it left, so the shortcut hides that event.
  const focusItem = (item: HTMLElement): void => {
    const hide = (event: FocusEvent): void => {
      if (event.relatedTarget === item) event.stopImmediatePropagation()
    }
    if (layered) window.addEventListener('focusout', hide, true)
    item.focus()
    window.removeEventListener('focusout', hide, true)
  }

  const onHotkey = (event: KeyboardEvent): void => {
    const hotkey = hotkeyKeys(settings().hotkey)
    const pressed =
      hotkey.length > 0 &&
      hotkey.every((key) =>
        modifiers.includes(key as Modifier) ? event[key as Modifier] : event.code === key
      )
    const newest = items()[0]
    if (!pressed || !newest) return

    event.preventDefault()
    modality = 'keyboard'

    if (
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body &&
      !host.contains(document.activeElement)
    ) {
      returnFocus = document.activeElement
    }
    focusItem(newest)
  }

  // The store's timers always run, so a Toaster that mounts in a hidden tab
  // pauses at once instead of waiting for the next visibilitychange. On
  // return, the store gives each toast at least a second.
  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') api.pause(undefined, reasons.hidden)
    else api.resume(undefined, reasons.hidden)
  }

  // A modal dialog makes everything outside it inert, so the toasts move into
  // the topmost one while it is open. Above modals, they also move into an
  // open dialog popover, which the browser would close when the user presses
  // a toast outside it.
  const surfaces: HTMLElement[] = []
  let layered = false

  const isOpenSurface = (surface: HTMLElement): boolean =>
    surface.isConnected &&
    (surface instanceof HTMLDialogElement
      ? surface.open && matchesSafely(surface, ':modal')
      : layered && matchesSafely(surface, ':popover-open'))

  const isDialogPopover = (target: EventTarget | null): target is HTMLElement =>
    target instanceof HTMLElement &&
    target !== host &&
    target.hasAttribute('popover') &&
    /^(alert)?dialog$/.test(target.getAttribute('role') ?? '')

  const forget = (surface: HTMLElement): void => {
    const index = surfaces.indexOf(surface)
    if (index !== -1) surfaces.splice(index, 1)
  }

  // Toasts that enter the page again, or show again, would replay their entry transition.
  const withoutTransitions = (callback: () => void): void => {
    const all = Array.from(host.querySelectorAll<HTMLElement>('[data-toast-id]'))
    all.forEach((item) => (item.style.transition = 'none'))
    callback()
    void host.offsetWidth
    all.forEach((item) => item.style.removeProperty('transition'))
  }

  /** Whether the toasts should be in the top layer but are not. */
  const hidden = (): boolean => host.isConnected && layered && !matchesSafely(host, ':popover-open')

  // The element that entered the top layer last shows above the others, so the toasts enter it again.
  const raise = (): void => {
    if (!host.isConnected || !layered) return
    if (matchesSafely(host, ':popover-open')) host.hidePopover()
    try {
      host.showPopover()
    } catch {
      // The browser shows no popover while another one closes, such as during
      // a panel's beforetoggle event, so the toasts show again before the
      // next frame.
      if (typeof requestAnimationFrame !== 'function') return
      const frame = requestAnimationFrame(() => {
        frames.delete(frame)
        if (hidden()) withoutTransitions(() => host.showPopover())
      })
      frames.add(frame)
    }
  }

  const placeHost = (): void => {
    const top = [...surfaces].reverse().find(isOpenSurface)
    const parent = top ?? document.body
    if (host.parentElement !== parent) {
      withoutTransitions(() => {
        parent.append(host)
        raise()
      })
      // Moving the host blurs a focused toast, and a dialog removed while
      // open takes the host out without any focusout reaching it: check
      // focus again so a held focus pause is released.
      recheckFocus()
    } else if (hidden()) {
      raise()
    }
  }

  const trackDialog = (dialog: HTMLDialogElement): void => {
    forget(dialog)
    if (dialog.open && matchesSafely(dialog, ':modal')) surfaces.push(dialog)
  }

  // A dialog popover that closes would take the toasts with it, so they leave
  // before the browser hides it.
  const onBeforeToggle = (event: Event): void => {
    if (isDialogPopover(event.target) && (event as ToggleEvent).newState === 'closed') {
      forget(event.target)
      placeHost()
    }
  }

  const onToggle = (event: Event): void => {
    if (isDialogPopover(event.target) && (event as ToggleEvent).newState === 'open') {
      forget(event.target)
      surfaces.push(event.target)
      placeHost()
    }
  }

  // The dialogs of other libraries close when the user presses outside them,
  // and move focus back into them, from listeners on the document. The
  // pointer and focus events of the toasts stop at their host instead.
  const stopPropagation = (event: Event): void => event.stopPropagation()

  const containFocusOut = (event: FocusEvent): void => {
    if (event.relatedTarget instanceof Node && host.contains(event.relatedTarget)) {
      event.stopPropagation()
    }
  }

  // Escape in a toast closes the toast, also when a dialog listens for it
  // before the toast does (a native modal closes on Escape otherwise).
  const claimEscape = (event: KeyboardEvent): void => {
    const item = itemOf(event.target)
    if (
      event.key === 'Escape' &&
      item &&
      host.contains(item) &&
      item.dataset.dismissible !== 'false'
    ) {
      event.preventDefault()
    }
  }

  const listenAboveModals = (): void => {
    host.addEventListener('pointerdown', stopPropagation)
    host.addEventListener('focusin', stopPropagation)
    host.addEventListener('focusout', containFocusOut)
    window.addEventListener('keydown', claimEscape, true)
    document.addEventListener('beforetoggle', onBeforeToggle, true)
    document.addEventListener('toggle', onToggle, true)
  }

  const stopListeningAboveModals = (): void => {
    host.removeEventListener('pointerdown', stopPropagation)
    host.removeEventListener('focusin', stopPropagation)
    host.removeEventListener('focusout', containFocusOut)
    window.removeEventListener('keydown', claimEscape, true)
    document.removeEventListener('beforetoggle', onBeforeToggle, true)
    document.removeEventListener('toggle', onToggle, true)
  }

  const setLayered = (next: boolean): void => {
    // Without the Popover API the toasts still follow modal dialogs.
    const enabled = next && typeof host.showPopover === 'function'
    if (enabled === layered) return
    layered = enabled

    if (enabled) {
      listenAboveModals()
      // Libraries that hide the rest of the page from screen readers with
      // `aria-hidden`, such as Radix and Reka, leave live regions alone. The
      // value `off` makes the element one without announcing anything.
      host.setAttribute('aria-live', 'off')
      host.setAttribute('popover', 'manual')
      // The browser shows a popover as a box in the middle of the page, and a
      // dialog may turn off pointer events on the body, which the host
      // inherits. The host takes no room, and the toasts take pointer events.
      Object.entries(LAYER_STYLES).forEach(([property, value]) =>
        host.style.setProperty(property, value)
      )
      for (const popover of document.querySelectorAll<HTMLElement>('[popover]')) {
        if (isDialogPopover(popover) && isOpenSurface(popover)) surfaces.push(popover)
      }
    } else {
      stopListeningAboveModals()
      if (matchesSafely(host, ':popover-open')) host.hidePopover()
      host.removeAttribute('popover')
      host.removeAttribute('aria-live')
      Object.keys(LAYER_STYLES).forEach((property) => host.style.removeProperty(property))
      surfaces.splice(
        0,
        surfaces.length,
        ...surfaces.filter((surface) => surface instanceof HTMLDialogElement)
      )
    }
    placeHost()
  }

  const dialogObserver =
    typeof MutationObserver === 'function'
      ? new MutationObserver((records) => {
          for (const record of records) {
            if (record.type === 'attributes' && record.target instanceof HTMLDialogElement) {
              trackDialog(record.target)
            }
          }
          // An open dialog that was removed takes the host with it.
          if (records.some((record) => record.type === 'attributes') || !host.isConnected) {
            placeHost()
          }
        })
      : undefined

  document
    .querySelectorAll<HTMLDialogElement>('dialog[open]')
    .forEach((dialog) => trackDialog(dialog))
  dialogObserver?.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['open'],
  })
  placeHost()
  setLayered(settings().aboveModals)

  host.addEventListener('focusin', onFocusIn)
  host.addEventListener('focusout', onFocusOut)
  host.addEventListener('keydown', onKeyDown)
  host.addEventListener('pointerdown', onPointerDown)
  host.addEventListener('pointermove', onPointerMove)
  host.addEventListener('pointerup', onPointerUp)
  host.addEventListener('pointercancel', onPointerCancel)
  host.addEventListener('pointerover', onPointerOver)
  host.addEventListener('pointerout', onPointerOut)
  document.addEventListener('keydown', onHotkey)
  document.addEventListener('visibilitychange', onVisibilityChange)
  onVisibilityChange()

  for (const el of elements.values()) observe(el)

  /** Announces a toast; `false` when the live regions are not rendered yet, so it is tried again. */
  const announce = (toast: VisibleToast): boolean => {
    if (!announcer) {
      const polite = region().querySelector<HTMLElement>('[data-toaster-live="polite"]')
      const assertive = region().querySelector<HTMLElement>('[data-toaster-live="assertive"]')
      if (!polite || !assertive) return false
      announcer = createAnnouncer({ polite, assertive })
    }
    announcer.announce(
      announcement(toast, settings().typeLabels),
      toast.politeness ?? (toast.type === 'error' ? 'assertive' : 'polite')
    )
    return true
  }

  return {
    observe,
    unobserve,
    update() {
      if (disposed) return
      setLayered(settings().aboveModals)

      const toasts = ownToasts()
      const animate = !prefersReducedMotion()

      for (const toast of toasts) {
        if (toast.state === 'closing') continue

        if (announced.get(toast.id) !== toast.revision && announce(toast)) {
          announced.set(toast.id, toast.revision)
        }

        const element = elementOf(toast.id)

        // Showing the same toast again bumps its counter and pulses it.
        if (
          element &&
          animate &&
          toast.count > (counts.get(toast.id) ?? toast.count) &&
          typeof element.animate === 'function'
        ) {
          element.animate([{ scale: '1' }, { scale: '1.03' }, { scale: '1' }], {
            duration: 300,
            easing: 'ease-out',
          })
        }
        counts.set(toast.id, toast.count)
        observe(element)
      }

      for (const map of [announced, counts]) {
        for (const toastId of map.keys()) {
          if (!toasts.some((toast) => toast.id === toastId)) map.delete(toastId)
        }
      }

      checkFocus()
      if (focusedItem) focusedIndex = items().indexOf(focusedItem)

      // The pointer events of a pressed or dragged toast that left the page no longer reach the host.
      if (swipe && !swipe.item.isConnected) endSwipe(false)

      // The toast under the pointer may close without a pointerout event.
      if (hovered && !matchesSafely(hovered, ':hover')) {
        hovered = null
        api.resume(undefined, reasons.hover)
      }

      layout()
      syncProgress()
    },
    dispose() {
      if (disposed) return
      disposed = true
      host.removeEventListener('focusin', onFocusIn)
      host.removeEventListener('focusout', onFocusOut)
      host.removeEventListener('keydown', onKeyDown)
      host.removeEventListener('pointerdown', onPointerDown)
      host.removeEventListener('pointermove', onPointerMove)
      host.removeEventListener('pointerup', onPointerUp)
      host.removeEventListener('pointercancel', onPointerCancel)
      host.removeEventListener('pointerover', onPointerOver)
      host.removeEventListener('pointerout', onPointerOut)
      document.removeEventListener('keydown', onHotkey)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      setLayered(false)
      unsubscribe()
      resizeObserver?.disconnect()
      dialogObserver?.disconnect()
      timeouts.forEach(clearTimeout)
      timeouts.clear()
      frames.forEach((frame) => cancelAnimationFrame(frame))
      frames.clear()
      progress.forEach((entry) => entry.animation?.cancel())
      progress.clear()
      announcer?.destroy()
      announcer = null
      for (const reason of Object.values(reasons)) api.resume(undefined, reason)
    },
  }
}

// Adapted from inertiaui/notifications (js/overlay.ts), MIT, © Protone Media B.V.
import {
  animate,
  cancelAnimations,
  createTooltipController,
  prefersReducedMotion,
  type TooltipController,
} from '@inertiaui/vanilla'

import { matchesSafely, supportsPopover } from './dom.js'

export { supportsPopover }

export interface InboxTooltipOptions {
  reference: () => HTMLElement | null
  tooltip: () => HTMLElement | null
  onOpenChange: (open: boolean) => void
  /** For tests: the tooltip controller of `@inertiaui/vanilla`. */
  createController?: typeof createTooltipController
}

export interface InboxTooltip {
  /** Whether the tooltip is a popover in the top layer, instead of positioned in place. */
  readonly native: boolean
  onPointerEnter: (event: PointerEvent) => void
  onPointerLeave: () => void
  onPointerDown: () => void
  onFocusIn: (event: FocusEvent) => void
  onFocusOut: (event: FocusEvent) => void
  /** Positions the tooltip once rendered (call from a layout effect while open). */
  mount: () => void
  cleanup: () => void
}

// The tooltip showing on the page: one at a time.
let shown: TooltipController | null = null

// Controls the component is about to focus itself: that focus shows no tooltip.
const quiet = new WeakSet<Element>()

/**
 * Marks `element` so the next focus the component gives it shows no
 * tooltip, until {@link releaseQuietFocus}. Focus returned after a menu
 * close is not the user moving there, and the tooltip would make Escape
 * dismiss it instead of closing the panel.
 */
export function holdQuietFocus(element: Element | null | undefined): void {
  if (element) quiet.add(element)
}

/** Ends {@link holdQuietFocus}: the next keyboard focus shows the tooltip again. */
export function releaseQuietFocus(element: Element | null | undefined): void {
  if (element) quiet.delete(element)
}

/** Focuses `element` from the component's code, without showing its tooltip. */
export function focusQuietly(
  element: HTMLElement | null | undefined,
  options?: FocusOptions
): void {
  if (!element) return
  holdQuietFocus(element)
  try {
    element.focus(options)
  } finally {
    releaseQuietFocus(element)
  }
}

/**
 * The tooltips of the notification center's controls: shown after a short
 * delay on hover and keyboard focus, hidden on a press, never on a tap.
 * The controller is created on first use.
 */
export function createInboxTooltip(options: InboxTooltipOptions): InboxTooltip {
  let controller: TooltipController | null = null
  const create = options.createController ?? createTooltipController

  // One at a time: hovering a control hides the focused one's tooltip.
  const onOpenChange = (open: boolean): void => {
    if (open && shown !== controller) {
      void shown?.hide()
      shown = controller
    } else if (!open && shown === controller) {
      shown = null
    }
    options.onOpenChange(open)
  }

  const fade = (visible: boolean): Promise<unknown> | undefined => {
    const tooltip = options.tooltip()
    if (!tooltip) return undefined
    cancelAnimations(tooltip)
    return prefersReducedMotion()
      ? undefined
      : animate(
          tooltip,
          visible ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }],
          { duration: visible ? 150 : 75, easing: visible ? 'out' : 'in' }
        )
  }

  const initialize = (): TooltipController =>
    (controller ??= create({
      reference: options.reference,
      tooltip: options.tooltip,
      onOpenChange,
      onMount:
        ({ popover }) =>
        () =>
          cancelAnimations(popover),
      transition: fade,
    }))

  return {
    native: supportsPopover(),
    onPointerEnter: (event) => {
      if (event.pointerType !== 'touch') initialize().onMouseEnter()
    },
    onPointerLeave: () => controller?.onMouseLeave(),
    onPointerDown: () => void controller?.hide(),
    onFocusIn: (event) => {
      if (event.target instanceof Element && quiet.has(event.target)) return
      if (event.target instanceof Element && matchesSafely(event.target, ':focus-visible')) {
        initialize().onFocusIn()
      }
    },
    onFocusOut: (event) => controller?.onFocusOut(event),
    mount: () => controller?.mount(),
    cleanup: () => {
      controller?.cleanup()
      if (shown === controller) shown = null
    },
  }
}

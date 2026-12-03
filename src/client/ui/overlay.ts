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
  /** Whether the browser shows the tooltip as a popover, in the top layer, instead of positioning it in place. */
  readonly native: boolean
  onPointerEnter: (event: PointerEvent) => void
  onPointerLeave: () => void
  onPointerDown: () => void
  onFocusIn: (event: FocusEvent) => void
  onFocusOut: (event: FocusEvent) => void
  /** Positions the tooltip once its element renders (call from a layout effect while open). */
  mount: () => void
  cleanup: () => void
}

// The tooltip that shows, across the whole page: one at a time.
let shown: TooltipController | null = null

// Controls the component itself is about to focus (a menu closing gives the
// focus back to its button): that focus shows no tooltip.
const quiet = new WeakSet<Element>()

/**
 * Marks `element` so that the focus the component moves to it next shows
 * no tooltip, until {@link releaseQuietFocus}. A focus the component gives
 * back after a menu choice or close is not the user moving to the control:
 * its tooltip would only be noise, and Escape would first dismiss it
 * instead of closing the panel. A user who then moves to the control by
 * keyboard still gets it.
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
 * The behaviour of the tooltips of the notification center's controls: a
 * tooltip shows after a short delay for a pointer that hovers and for
 * keyboard focus, and hides on a press. A tap shows none, as it would show
 * while the control runs. The controller is only created on first use, as
 * most tooltips of a list never show.
 */
export function createInboxTooltip(options: InboxTooltipOptions): InboxTooltip {
  let controller: TooltipController | null = null
  const create = options.createController ?? createTooltipController

  // One tooltip shows at a time, so hovering a control hides the tooltip of the focused one.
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

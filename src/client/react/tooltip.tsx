// Adapted from inertiaui/notifications (react/src/Tooltip.tsx), MIT, © Protone Media B.V.
import {
  cloneElement,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type PointerEvent,
  type ReactElement,
} from 'react'

import { createInboxTooltip, supportsPopover, type InboxTooltip } from '../ui/overlay.js'
import * as styles from '../ui/classes.js'
import { rootProps, useMergedRef, type RootAttributes } from './root_props.js'

export interface TooltipProps extends RootAttributes<HTMLSpanElement> {
  /** The control's name, such as "Archive". */
  text: string
  /** The key that runs the control from the list, shown after the text. */
  shortcut?: string
  /** The control (a button). It gets `aria-describedby` while the tooltip shows, unless its `aria-label` already holds `text`. */
  children: ReactElement<{ 'aria-describedby'?: string; 'aria-label'?: string; 'title'?: string }>
}

const subscribeNothing = () => () => {}

/**
 * Shows the name of an icon-only control, with its keyboard shortcut, on
 * hover and keyboard focus. The tooltip is a `popover="manual"` in the top
 * layer, so the panel's overflow never clips it. Without the Popover API
 * (and on the server), the control gets a `title` instead.
 */
export function Tooltip({ text, shortcut, children, ref, ...attributes }: TooltipProps) {
  // False on the server and during hydration, so both renders agree.
  const native = useSyncExternalStore(subscribeNothing, supportsPopover, () => false)
  const id = useId()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLSpanElement>(null)
  const triggerRef = useMergedRef(ref, trigger)
  const panel = useRef<HTMLSpanElement>(null)
  const controller = useRef<InboxTooltip | null>(null)
  // Created on first use: most tooltips of a list never show.
  const tooltip = (): InboxTooltip =>
    (controller.current ??= createInboxTooltip({
      reference: () => trigger.current,
      tooltip: () => panel.current,
      onOpenChange: setOpen,
    }))

  useLayoutEffect(() => () => controller.current?.cleanup(), [])

  useLayoutEffect(() => {
    if (open) controller.current?.mount()
  }, [open])

  // A control whose accessible name already holds the text is not described
  // by the tooltip, or screen readers would read it twice.
  const name = children.props['aria-label']
  const describes = !(typeof name === 'string' && name.includes(text))
  const own = children.props['aria-describedby']
  const control = native
    ? describes && open
      ? cloneElement(children, { 'aria-describedby': [own, id].filter(Boolean).join(' ') })
      : children
    : cloneElement(children, { title: shortcut ? `${text} (${shortcut})` : text })

  return (
    <span
      {...rootProps(attributes, {
        ref: triggerRef,
        className: styles.tooltipTriggerClass,
        onPointerEnter: (event: PointerEvent) =>
          native && tooltip().onPointerEnter(event.nativeEvent),
        onPointerLeave: () => native && tooltip().onPointerLeave(),
        onPointerDown: () => native && tooltip().onPointerDown(),
        onFocus: (event: FocusEvent) => native && tooltip().onFocusIn(event.nativeEvent),
        onBlur: (event: FocusEvent) => native && tooltip().onFocusOut(event.nativeEvent),
      })}
    >
      {control}
      {native && open && (
        <span
          ref={panel}
          id={id}
          role="tooltip"
          popover="manual"
          data-inbox-tooltip=""
          className={styles.tooltipClass}
        >
          {text}
          {shortcut && <kbd className={styles.tooltipShortcutClass}>{shortcut}</kbd>}
        </span>
      )}
    </span>
  )
}

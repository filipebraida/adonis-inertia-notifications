// Adapted from inertiaui/notifications (react/src/Tooltip.tsx), MIT, © Protone Media B.V.
import {
  cloneElement,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from 'react'

import { createInboxTooltip, supportsPopover, type InboxTooltip } from '../ui/overlay.js'
import * as styles from './classes.js'

export interface TooltipProps {
  /** The control's name, such as "Archive". */
  text: string
  /** The key that runs the control from the list, shown after the text. */
  shortcut?: string
  /** One element, the control (a button). It gets `aria-describedby` while the tooltip shows. */
  children: ReactElement<{ 'aria-describedby'?: string; 'title'?: string }>
}

const subscribeNothing = () => () => {}

/**
 * Shows the name of an icon-only control, with its keyboard shortcut, on
 * hover and keyboard focus. The tooltip is a `popover="manual"` in the top
 * layer, so the panel's overflow never clips it; the control refers to it
 * with `aria-describedby` while it shows. Without the Popover API (and on
 * the server, and until hydration), the control gets a `title` instead.
 */
export function Tooltip({ text, shortcut, children }: TooltipProps) {
  // Read after hydration only, so the server markup and the first client
  // render agree.
  const native = useSyncExternalStore(subscribeNothing, supportsPopover, () => false)
  const id = useId()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLSpanElement>(null)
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

  const own = children.props['aria-describedby']
  const control = native
    ? cloneElement(children, {
        'aria-describedby': [own, open ? id : undefined].filter(Boolean).join(' ') || undefined,
      })
    : cloneElement(children, { title: shortcut ? `${text} (${shortcut})` : text })

  return (
    <span
      ref={trigger}
      className={styles.tooltipTriggerClass}
      onPointerEnter={(event) => native && tooltip().onPointerEnter(event.nativeEvent)}
      onPointerLeave={() => native && tooltip().onPointerLeave()}
      onPointerDown={() => native && tooltip().onPointerDown()}
      onFocus={(event) => native && tooltip().onFocusIn(event.nativeEvent)}
      onBlur={(event) => native && tooltip().onFocusOut(event.nativeEvent)}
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

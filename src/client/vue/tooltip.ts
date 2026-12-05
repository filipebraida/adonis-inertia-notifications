// Adapted from inertiaui/notifications (vue/src/Tooltip.vue), MIT, © Protone Media B.V.
import {
  Comment,
  cloneVNode,
  defineComponent,
  h,
  onMounted,
  ref,
  useId,
  watch,
  type SlotsType,
  type VNode,
} from 'vue'

import * as styles from '../ui/classes.js'
import { createInboxTooltip, supportsPopover, type InboxTooltip } from '../ui/overlay.js'
import { whileActive } from './use_store.js'

export interface TooltipProps {
  /** The control's name, such as "Archive". */
  text: string
  /** The key that runs the control from the list, shown after the text. */
  shortcut?: string
}

/**
 * Shows the name of an icon-only control (the default slot: one element, a
 * button), with its keyboard shortcut, on hover and keyboard focus. The
 * tooltip is a `popover="manual"` in the top layer, so the panel's overflow
 * never clips it. Without the Popover API (and on the server, and until
 * mounted), the control gets a `title` instead. While the tooltip shows,
 * the control gets `aria-describedby` only when its `aria-label` does not
 * already hold `text`.
 */
export const Tooltip = defineComponent({
  name: 'Tooltip',
  props: {
    text: { type: String, required: true },
    shortcut: { type: String, default: undefined },
  },
  slots: Object as SlotsType<{ default: () => VNode[] }>,
  setup(props, { slots }) {
    // Read once mounted only, so the server markup and the hydration agree.
    const native = ref(false)
    const id = useId()
    const open = ref(false)
    const trigger = ref<HTMLElement | null>(null)
    const panel = ref<HTMLElement | null>(null)
    let controller: InboxTooltip | null = null
    // Created on first use: most tooltips of a list never show.
    const tooltip = (): InboxTooltip =>
      (controller ??= createInboxTooltip({
        reference: () => trigger.value,
        tooltip: () => panel.value,
        onOpenChange: (value) => (open.value = value),
      }))

    onMounted(() => (native.value = supportsPopover()))
    watch(
      open,
      (value) => {
        if (value) controller?.mount()
      },
      { flush: 'post' }
    )
    // Unmounted or deactivated (`<KeepAlive>`): closed, so it does not come
    // back open with its popover hidden by the move; a new controller on the
    // next use.
    whileActive(() => () => {
      controller?.cleanup()
      controller = null
      open.value = false
    })

    return () => {
      const children = slots.default?.() ?? []
      const at = children.findIndex((child) => child.type !== Comment)
      const control = children[at] as VNode | undefined
      if (control) {
        const name = control.props?.['aria-label']
        const describes = !(typeof name === 'string' && name.includes(props.text))
        const own = control.props?.['aria-describedby']
        let extra: Record<string, string> | null = null
        if (!native.value) {
          extra = { title: props.shortcut ? `${props.text} (${props.shortcut})` : props.text }
        } else if (describes && open.value) {
          extra = { 'aria-describedby': [own, id].filter(Boolean).join(' ') }
        }
        if (extra) children[at] = cloneVNode(control, extra)
      }
      return h(
        'span',
        {
          ref: trigger,
          class: styles.tooltipTriggerClass,
          onPointerenter: (event: PointerEvent) => native.value && tooltip().onPointerEnter(event),
          onPointerleave: () => native.value && tooltip().onPointerLeave(),
          onPointerdown: () => native.value && tooltip().onPointerDown(),
          onFocusin: (event: FocusEvent) => native.value && tooltip().onFocusIn(event),
          onFocusout: (event: FocusEvent) => native.value && tooltip().onFocusOut(event),
        },
        native.value && open.value
          ? [
              ...children,
              h(
                'span',
                {
                  'ref': panel,
                  id,
                  'role': 'tooltip',
                  'popover': 'manual',
                  'data-inbox-tooltip': '',
                  'class': styles.tooltipClass,
                },
                props.shortcut
                  ? [props.text, h('kbd', { class: styles.tooltipShortcutClass }, props.shortcut)]
                  : [props.text]
              ),
            ]
          : children
      )
    }
  },
})

// Adapted from inertiaui/notifications (vue/src/Icon.vue, vue/src/iconResolver.ts), MIT, © Protone
// Media B.V.
import {
  defineComponent,
  h,
  isVNode,
  type Component,
  type PropType,
  type VNode,
  type VNodeChild,
} from 'vue'

import type { ActionData } from '../../wire.js'
import { actionHref } from '../core/toast_store.js'
import { customIcon, type IconContext } from '../ui/icon_resolver.js'
import { icons as builtInIcons, own } from '../ui/icons.js'

/** A component that renders an icon, such as one of Heroicons or Lucide. It receives the `class` of the built-in icon. */
export type IconComponent = Component

/**
 * Returns the component or VNode for an icon name, or `null`, `undefined` or `false` to keep the
 * built-in icon.
 */
export type VueIconResolver = (
  icon: string,
  context: IconContext
) => Component | VNode | null | undefined | false

/** An icon given through an `icons` prop or a resolver. */
export type IconValue = Component | VNode | string

/**
 * A Vue component: a function or an options object. Not a React element, `forwardRef` or `memo`
 * object, which a resolver set for React may return.
 */
const isComponent = (value: unknown): value is Component =>
  typeof value === 'function' ||
  (typeof value === 'object' &&
    value !== null &&
    !isVNode(value) &&
    !('$$typeof' in value) &&
    ('setup' in value || 'render' in value || 'template' in value || 'functional' in value))

/**
 * Renders an icon from an `icons` prop or resolver: a VNode as is, text as text, a component with
 * the built-in icon's class. Anything else, such as a value meant for another framework, is
 * `undefined`, so the caller keeps the built-in icon.
 */
export function renderIcon(icon: unknown, className: string): VNode | string | undefined {
  if (isVNode(icon)) return icon
  if (isComponent(icon)) return h(icon, { 'class': className, 'aria-hidden': 'true' })
  if (typeof icon === 'string') return icon
  if (typeof icon === 'number') return String(icon)
  return undefined
}

/** The custom icon for a name, rendered, or `undefined` to keep the built-in one. */
export function customIconNode(
  name: string,
  context: IconContext,
  icons: Readonly<Record<string, IconValue>> | undefined,
  resolver: VueIconResolver | null | undefined,
  className: string
): VNode | string | undefined {
  const custom = customIcon<unknown>(name, context, icons, resolver)
  return custom === undefined ? undefined : renderIcon(custom, className)
}

/** The built-in spinner. */
export function spinner(className: string): VNode {
  return h(
    'svg',
    {
      'viewBox': '0 0 20 20',
      'fill': 'none',
      'stroke': 'currentColor',
      'stroke-width': 2,
      'aria-hidden': 'true',
      'class': className,
    },
    [
      h('circle', { cx: '10', cy: '10', r: '7', opacity: '0.25' }),
      h('path', { 'd': builtInIcons.spinner, 'stroke-linecap': 'round' }),
    ]
  )
}

/** A Heroicons 20×20 solid path as an icon. */
export function pathIcon(path: string, className: string): VNode {
  return h(
    'svg',
    { 'viewBox': '0 0 20 20', 'fill': 'currentColor', 'aria-hidden': 'true', 'class': className },
    [h('path', { 'fill-rule': 'evenodd', 'clip-rule': 'evenodd', 'd': path })]
  )
}

/** A built-in icon, which the component's `icons` prop, its `iconResolver` prop, or the global resolver may replace. */
export const Icon = defineComponent({
  name: 'NotificationsIcon',
  props: {
    /** The name of a built-in icon, such as `dismiss` or `spinner`. */
    name: { type: String, required: true },
    context: { type: String as PropType<IconContext>, required: true },
    icons: { type: Object as PropType<Readonly<Record<string, IconValue>>>, default: undefined },
    resolver: { type: Function as PropType<VueIconResolver | null>, default: undefined },
    className: { type: String, required: true },
  },
  setup(props) {
    return (): VNodeChild => {
      const custom = customIconNode(
        props.name,
        props.context,
        props.icons,
        props.resolver,
        props.className
      )
      if (custom !== undefined) return custom
      if (props.name === 'spinner') return spinner(props.className)
      const path = own(builtInIcons, props.name)
      return path === undefined ? null : pathIcon(path, props.className)
    }
  },
})

/**
 * One action of a toast or inbox item: a link for a GET action with a safe url, a button
 * otherwise. While an action of the same toast or item runs (`pending`), every control is aria-
 * disabled and the running one aria-busy with a spinner. A link's middle click (`auxclick`) also
 * reaches the click handler (`claimActionClick`).
 */
export const ActionControl = defineComponent({
  name: 'NotificationsActionControl',
  inheritAttrs: false,
  props: {
    action: {
      type: Object as PropType<Pick<ActionData, 'label' | 'method' | 'url' | 'newTab'>>,
      required: true,
    },
    index: { type: Number, required: true },
    /** The index of the action of this toast or item that is running, or `null`. */
    pending: { type: [Number, null] as PropType<number | null>, required: true },
    className: { type: String, required: true },
    /** The `data-*` attributes that mark the control, such as `data-toast-action`. */
    attributes: {
      type: Object as PropType<Readonly<Record<`data-${string}`, string>>>,
      required: true,
    },
    spinner: { type: Object as PropType<VNode>, required: true },
    onClick: { type: Function as PropType<(event: MouseEvent) => void>, required: true },
  },
  setup(props) {
    return () => {
      const href = actionHref(props.action)
      const attrs = {
        ...props.attributes,
        'aria-disabled': props.pending !== null ? 'true' : undefined,
        'aria-busy': props.pending === props.index ? 'true' : undefined,
        'class': props.className,
        'onClick': (event: MouseEvent) => props.onClick(event),
        // A middle click fires auxclick, which also opens a link: swallowed while an action runs,
        // otherwise passed to `onClick`.
        'onAuxclick': (event: MouseEvent) => {
          if (props.pending !== null) event.preventDefault()
          else if (href !== undefined && event.button === 1) props.onClick(event)
        },
      }
      // No placeholder for the absent spinner: Vue would render a comment.
      const children =
        props.pending === props.index ? [props.spinner, props.action.label] : [props.action.label]
      return href === undefined
        ? h('button', { type: 'button', ...attrs }, children)
        : h(
            'a',
            {
              href,
              target: props.action.newTab ? '_blank' : undefined,
              rel: props.action.newTab ? 'noopener noreferrer' : undefined,
              ...attrs,
            },
            children
          )
    }
  },
})

/** A slot function, as a parent hands it to a child. */
type SlotFunction = (...args: never[]) => unknown

/**
 * Internal: the slots a component hands to a child, as Vue compares them. Vue re-renders a child
 * whenever its slots object is not `$stable`, even an empty one. This returns `undefined` without
 * slots and marks the object `$stable` while its functions are those of the last render. Call the
 * returned function while rendering.
 */
export function forwardedSlots(): (
  slots: Record<string, SlotFunction | undefined>
) => Record<string, unknown> | undefined {
  let previous: Record<string, SlotFunction> = {}
  return (slots) => {
    const given: Record<string, SlotFunction> = {}
    for (const [name, fn] of Object.entries(slots)) if (fn) given[name] = fn
    const names = Object.keys(given)
    const same =
      names.length === Object.keys(previous).length &&
      names.every((name) => previous[name] === given[name])
    previous = given
    if (names.length === 0) return undefined
    // A copy: Vue writes its own keys (`_ctx`) into the object it is handed.
    return same ? { ...given, $stable: true } : { ...given }
  }
}

// Adapted from inertiaui/notifications (react/src/parts.tsx, react/src/iconResolver.ts), MIT, © Protone Media B.V.
import {
  isValidElement,
  type ComponentType,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type SVGProps,
} from 'react'

import type { ActionData } from '../../wire.js'
import { actionHref } from '../core/toast_store.js'
import { customIcon, type IconContext } from '../ui/icon_resolver.js'
import { icons as builtInIcons, own } from '../ui/icons.js'

/** A component that renders an icon, such as one of Heroicons or Lucide. It receives the `className` of the built-in icon. */
export type IconComponent = ComponentType<SVGProps<SVGSVGElement>>

/**
 * Returns the component or element for an icon name, or `null`, `undefined`
 * or `false` to keep the built-in icon. The same shape `setIconResolver()`
 * accepts, narrowed to what React renders.
 */
export type ReactIconResolver = (
  icon: string,
  context: IconContext
) => IconComponent | ReactElement | null | undefined | false

/** An icon given through an `icons` prop or a resolver. */
export type IconValue = ReactNode | IconComponent

const isComponent = (value: unknown): value is IconComponent =>
  typeof value === 'function' ||
  (typeof value === 'object' && value !== null && '$$typeof' in value && !isValidElement(value))

/**
 * Renders an icon from an `icons` prop or a resolver: an element as it is,
 * or a component with the class of the built-in icon. Anything else, such
 * as a value a resolver meant for another framework, is `undefined`, so the
 * caller keeps the built-in icon.
 */
export function renderIcon(icon: unknown, className: string): ReactNode | undefined {
  if (isComponent(icon)) {
    const Component = icon
    return <Component className={className} aria-hidden="true" />
  }
  if (isValidElement(icon) || typeof icon === 'string' || typeof icon === 'number') return icon
  return undefined
}

/** The custom icon for a name, rendered, or `undefined` to keep the built-in one. */
export function customIconNode(
  name: string,
  context: IconContext,
  icons: Readonly<Record<string, IconValue>> | undefined,
  resolver: ReactIconResolver | null | undefined,
  className: string
): ReactNode | undefined {
  const custom = customIcon<unknown>(name, context, icons, resolver)
  return custom === undefined ? undefined : renderIcon(custom, className)
}

function Spinner({ className }: { className: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden="true"
      className={className}
    >
      <circle cx="10" cy="10" r="7" opacity="0.25" />
      <path d={builtInIcons.spinner} strokeLinecap="round" />
    </svg>
  )
}

/** A Heroicons 20×20 solid path as an icon. */
export function PathIcon({ path, className }: { path: string; className: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className={className}>
      <path fillRule="evenodd" clipRule="evenodd" d={path} />
    </svg>
  )
}

/** A built-in icon, which the component's `icons` prop, its `iconResolver` prop, or the global resolver may replace. */
export function Icon({
  name,
  context,
  icons,
  resolver,
  className,
}: {
  /** The name of a built-in icon, such as `dismiss` or `spinner`. */
  name: string
  context: IconContext
  icons?: Readonly<Record<string, IconValue>>
  resolver?: ReactIconResolver | null
  className: string
}) {
  const custom = customIconNode(name, context, icons, resolver, className)
  if (custom !== undefined) return <>{custom}</>
  if (name === 'spinner') return <Spinner className={className} />
  const path = own(builtInIcons, name)
  return path === undefined ? null : <PathIcon path={path} className={className} />
}

/**
 * One action of a toast or an inbox item: a link for a GET action with a
 * safe url (so the browser offers "open in new tab" and the like), a button
 * otherwise. While an action of the same toast or item runs (`pending`),
 * every control is aria-disabled and the running one aria-busy with a
 * spinner. The click handler decides what runs (`claimActionClick`); it
 * also gets a link's middle click (`auxclick`), which the browser opens.
 */
export function ActionControl({
  action,
  index,
  pending,
  className,
  attributes,
  spinner,
  onClick,
}: {
  action: Pick<ActionData, 'label' | 'method' | 'url' | 'newTab'>
  index: number
  /** The index of the action of this toast or item that is running, or `null`. */
  pending: number | null
  className: string
  /** The `data-*` attributes that mark the control, such as `data-toast-action`. */
  attributes: Readonly<Record<`data-${string}`, string>>
  spinner: ReactNode
  onClick: (event: MouseEvent) => void
}) {
  const href = actionHref(action)
  const props = {
    ...attributes,
    'aria-disabled': pending !== null || undefined,
    'aria-busy': pending === index || undefined,
    className,
    onClick,
    // A middle click fires auxclick, which also opens a link: swallowed
    // while an action runs, else handed to `onClick` as a click the browser
    // handles (other buttons, such as the context menu's, are left alone).
    'onAuxClick': (event: MouseEvent) => {
      if (pending !== null) event.preventDefault()
      else if (href !== undefined && event.button === 1) onClick(event)
    },
  }
  const children = (
    <>
      {pending === index && spinner}
      {action.label}
    </>
  )
  return href === undefined ? (
    <button type="button" {...props}>
      {children}
    </button>
  ) : (
    <a
      href={href}
      target={action.newTab ? '_blank' : undefined}
      rel={action.newTab ? 'noopener noreferrer' : undefined}
      {...props}
    >
      {children}
    </a>
  )
}

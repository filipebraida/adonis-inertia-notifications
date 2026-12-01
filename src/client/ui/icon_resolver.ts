// Adapted from inertiaui/notifications (js/iconResolver.ts), MIT, © Protone Media B.V.
import { icons, own } from './icons.js'

/** Where an icon renders. */
export type IconContext = 'toast' | 'inbox'

/** Returns the component for an icon name, or null or undefined for a name it does not support. */
export type IconResolverFn = (icon: string, context: IconContext) => unknown

let globalResolver: IconResolverFn | null = null

/** Registers the resolver every component asks for its icons, or clears it with null. */
export function setIconResolver(resolver: IconResolverFn | null): void {
  globalResolver = resolver
}

/**
 * What the global resolver returns for an icon name, else the built-in icon
 * path, else null.
 */
export function resolveIcon(icon: string, context: IconContext): unknown {
  const custom = globalResolver?.(icon, context)
  // A resolver may answer false for a name it does not support; that keeps the built-in icon too.
  return custom || (own(icons, icon) ?? null)
}

/**
 * The custom icon a component shows for a name: from its `icons` prop, then
 * from its resolver prop (which takes the place of the global one).
 * undefined keeps the built-in icon, so the component renders its own path.
 */
export function customIcon<T>(
  name: string,
  context: IconContext,
  iconsProp: Readonly<Partial<Record<string, T>>> = {},
  resolver?: IconResolverFn | null
): T | undefined {
  const icon =
    own(iconsProp, name) ?? (resolver ? resolver(name, context) : globalResolver?.(name, context))
  return icon === null || icon === undefined || icon === false ? undefined : (icon as T)
}

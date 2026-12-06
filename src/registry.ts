import { defineConfig } from './define_config.js'
import { E_INBOX_NO_ROUTER } from './errors.js'
import type {
  LookupList,
  RouteBuilderArguments,
  RoutesList,
  URLOptions,
} from '@adonisjs/core/types/http'

import type { InboxManager } from './inbox/inbox_manager.js'
import type { ResolvedInboxConfig } from './types.js'

/**
 * The provider hands the booted manager over here for helpers that cannot
 * await the container (`share()`, `flash(ctx)`, the toast middleware).
 *
 * Keep this module light: the toast middleware reaches the config through
 * it on every request, so it must not pull in the routes or controller.
 */
let manager: InboxManager | null = null
let inboxUrlResolver: (() => string) | null = null

const DEFAULTS = defineConfig()

/** The router's url builder, untyped: the names are checked at the call. */
export type RouteUrlBuilder = (
  name: string,
  params?: unknown[] | Record<string, unknown>,
  options?: URLOptions
) => string

/** The app's routes, as AdonisJS's `urlFor` reads them. */
type AppRoutes = RoutesList extends LookupList ? RoutesList : never

/** A name of the app's routes. */
export type RouteName = keyof AppRoutes['ALL'] & string

/** `(name, params, options)` for a route, with the params it needs, as `urlFor` takes them. */
export type RouteArguments<Name extends RouteName> = RouteBuilderArguments<
  Name,
  AppRoutes['ALL'][Name],
  URLOptions
>

let routeUrlBuilder: RouteUrlBuilder | null = null

/**
 * The router's url builder, handed over at boot so message builders need no
 * container service (they also run in unit tests with no app).
 */
export function setRouteUrlBuilder(fn: RouteUrlBuilder | null): void {
  routeUrlBuilder = fn
}

/**
 * The url of a named route: AdonisJS's `urlFor`, also usable in a command
 * or queue worker that never served a request.
 *
 * ```ts
 * ToastAction.make('Send receipt').post(routeUrl('invoices.receipt', { id: invoice.id }))
 * ```
 */
export function routeUrl<Name extends RouteName>(...args: RouteArguments<Name>): string {
  return resolveRouteUrl(args)
}

/** `routeUrl()` without the types, for builders that already checked the name. */
export function resolveRouteUrl(args: readonly unknown[]): string {
  if (!routeUrlBuilder) throw new E_INBOX_NO_ROUTER()
  return routeUrlBuilder(...(args as Parameters<RouteUrlBuilder>))
}

export function setActiveManager(next: InboxManager | null): void {
  manager = next
}

export function activeManager(): InboxManager | null {
  return manager
}

/** The booted manager's config, or the defaults before (or without) a boot. */
export function activeConfig(): ResolvedInboxConfig {
  return manager?.config ?? DEFAULTS
}

/** Set when the routes are registered: only the router knows their real url. */
export function setInboxUrlResolver(fn: (() => string) | null): void {
  inboxUrlResolver = fn
}

/** Where the client fetches the inbox from: the registered routes, else the configured prefix. */
export function resolvedInboxUrl(): string {
  return inboxUrlResolver?.() ?? activeConfig().routePrefix
}

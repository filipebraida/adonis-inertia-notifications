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
 * The manager is an async singleton in the container, but some helpers run
 * synchronously (the shared prop key is spread into `share()`, Inertia's
 * `flash(ctx)` and the toast middleware cannot await the container), so the
 * provider hands the booted manager over here. Same lifetime as
 * `services/main.ts`: one app per process, the last booted one in tests.
 *
 * This module imports nothing heavy on purpose: the toast middleware runs on
 * every request and reaches the config through here, so it must not pull in
 * the routes, the controller or its validators.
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

/**
 * The app's routes, as AdonisJS's `urlFor` reads them: the generated
 * `.adonisjs/server/routes.d.ts` augments `RoutesList`.
 */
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
 * The router's url builder, handed over at boot so the message builders can
 * turn a route name into a url without importing a container service (they
 * are also used in plain unit tests, where no app exists).
 */
export function setRouteUrlBuilder(fn: RouteUrlBuilder | null): void {
  routeUrlBuilder = fn
}

/**
 * The url of a named route: AdonisJS's `urlFor`, with the same arguments and
 * types, that also works in a process that never served a request (a
 * command, a queue worker), where the routes are not committed yet.
 *
 * ```ts
 * ToastAction.make('Send receipt').post(routeUrl('invoices.receipt', { id: invoice.id }))
 * ```
 */
export function routeUrl<Name extends RouteName>(...args: RouteArguments<Name>): string {
  return resolveRouteUrl(args)
}

/**
 * `routeUrl()` without the types, for the builders whose own signature
 * already checked the name (`toRoute()`). Not exported by the package.
 */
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

/**
 * Set when the routes are registered, since only the router knows their
 * real url (a custom prefix, a group the app wrapped them in).
 */
export function setInboxUrlResolver(fn: (() => string) | null): void {
  inboxUrlResolver = fn
}

/**
 * Where the client fetches the inbox from: the registered routes when there
 * are any, the configured prefix otherwise (an app with its own routes).
 */
export function resolvedInboxUrl(): string {
  return inboxUrlResolver?.() ?? activeConfig().routePrefix
}

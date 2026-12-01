import { defineConfig } from './define_config.js'
import { E_INBOX_NO_ROUTER } from './errors.js'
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

export type RouteUrlBuilder = (
  name: string,
  params?: unknown[] | Record<string, unknown>,
  options?: { qs?: Record<string, unknown> }
) => string

let routeUrlBuilder: RouteUrlBuilder | null = null

/**
 * The router's url builder, handed over at boot so the message builders can
 * turn a route name into a url without importing a container service (they
 * are also used in plain unit tests, where no app exists).
 */
export function setRouteUrlBuilder(fn: RouteUrlBuilder | null): void {
  routeUrlBuilder = fn
}

export function routeUrl(...args: Parameters<RouteUrlBuilder>): string {
  if (!routeUrlBuilder) throw new E_INBOX_NO_ROUTER()
  return routeUrlBuilder(...args)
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

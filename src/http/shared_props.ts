import type { HttpContext } from '@adonisjs/core/http'
import { symbols, type Inertia } from '@adonisjs/inertia'
import type { AlwaysProp } from '@adonisjs/inertia/types'

import type { InboxManager } from '../inbox/inbox_manager.js'
import type { NotifiableRef, ResolvedInboxConfig } from '../types.js'
import { inboxUrl } from './routes.js'

/**
 * What every page receives about the inbox: enough for the bell (counts,
 * newest ids) and for the client to know where to fetch the rest. The
 * `revision` lets the client tell whether its cached list is stale.
 *
 * A type alias rather than an interface: Inertia only accepts JSON-shaped
 * props, and only aliases get the implicit index signature that proves it.
 */
export type InboxSharedProp = {
  url: string
  channel: string | null
  allowedActions: string[]
  unread: number
  unseen: number
  latestIds: string[]
  revision: string | null
}

const LATEST = 5

/**
 * The manager is an async singleton in the container, but the prop key has
 * to be known synchronously (it is spread into `share()`), so the provider
 * hands the booted manager over here. Same lifetime as `services/main.ts`:
 * one app per process, the last booted one in tests.
 */
let current: InboxManager | null = null

export function registerSharedManager(manager: InboxManager | null): void {
  current = manager
}

/** The booted manager, for other synchronous helpers (the toast flash). */
export function sharedManager(): InboxManager | null {
  return current
}

/**
 * Read and seen are the inbox itself; the rest follow the config. The order
 * is fixed so clients can rely on it.
 */
export function allowedActions(config: ResolvedInboxConfig): string[] {
  const { actions } = config
  return [
    'read',
    'seen',
    ...(actions.unread ? ['unread'] : []),
    ...(actions.archive ? ['archive', 'unarchive'] : []),
    ...(actions.delete ? ['delete'] : []),
    ...(actions.complete ? ['complete'] : []),
  ]
}

async function build(manager: InboxManager, target: NotifiableRef): Promise<InboxSharedProp> {
  const [counts, latest, newest] = await Promise.all([
    manager.counts(target),
    manager.query(target).whereNull('archived_at').select('id').orderBy('id', 'desc').limit(LATEST),
    // Archived rows count too: archiving changes the list the client holds.
    manager.query(target).select('updated_at').orderBy('updated_at', 'desc').first(),
  ])
  return {
    url: inboxUrl(manager),
    // Filled by the realtime transport (Plano 2).
    channel: null,
    allowedActions: allowedActions(manager.config),
    unread: counts.unread,
    unseen: counts.unseen,
    latestIds: latest.map((row) => row.id),
    revision: newest?.updatedAt ? (newest.updatedAt.toUTC().toISO() as string) : null,
  }
}

/**
 * Shared Inertia prop for the app's InertiaMiddleware:
 *
 *   share(ctx) { return { ...shareInbox(ctx) } }
 *
 * `share()` also runs for pages rendered before auth (a 404, for example),
 * so this never throws and never calls `auth.check()`: it only reads a user
 * that auth already loaded. Without one the prop is `null` and no query
 * runs. The value is lazy, so it is only computed when the page is
 * rendered, and an "always" prop, so partial reloads still refresh the bell.
 */
export function shareInbox(ctx: HttpContext): Record<string, AlwaysProp<InboxSharedProp | null>> {
  const manager = current
  const key = manager?.config.sharedProp ?? 'inbox'

  const compute = async (): Promise<InboxSharedProp | null> => {
    // Read loosely: the package does not depend on @adonisjs/auth.
    const user = (ctx as { auth?: { user?: unknown } }).auth?.user
    if (!manager || !user) return null
    try {
      const target = await manager.targetFor(ctx)
      return target ? await build(manager, target) : null
    } catch (error) {
      // A shared prop is on every page: a failing query must not take the
      // whole app down with it, so it degrades to "no inbox".
      ;(ctx as Partial<HttpContext>).logger?.error(
        { err: error },
        'adonis-inertia-notifications: failed to build the shared inbox prop'
      )
      return null
    }
  }

  // Inertia resolves an always prop whose value is a function lazily, but
  // its types only describe plain values, hence the cast.
  const value = compute as unknown as InboxSharedProp | null

  // On a partial context (an error page rendered before the Inertia
  // middleware ran) there is no `ctx.inertia`. `always()` is not exported
  // standalone, so the prop is built by hand with the same public symbol,
  // which is exactly what `always()` returns.
  const inertia = (ctx as { inertia?: Inertia<any> }).inertia
  const prop: AlwaysProp<InboxSharedProp | null> = inertia
    ? inertia.always(value as any)
    : ({ value, [symbols.ALWAYS_PROP]: true } as AlwaysProp<InboxSharedProp | null>)

  return { [key]: prop }
}

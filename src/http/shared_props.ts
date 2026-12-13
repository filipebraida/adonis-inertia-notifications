import type { HttpContext } from '@adonisjs/core/http'
import { symbols, type Inertia } from '@adonisjs/inertia'
import type { AlwaysProp } from '@adonisjs/inertia/types'

import type { InboxManager } from '../inbox/inbox_manager.js'
import type { InboxSharedProp, NotifiableRef, ResolvedInboxConfig } from '../types.js'
import { TIME_ZONE_COOKIE } from '../wire.js'
import { activeManager, resolvedInboxUrl } from '../registry.js'
import { translate, translatorOf, type Translator } from '../i18n.js'
import { deviceHashOf } from './push_cookie.js'
import { loggableError } from '../error_log.js'

export type { InboxSharedProp }

const LATEST = 5

/**
 * Read and seen are always allowed; the rest follow the config, in a fixed order.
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
    ...(actions.snooze ? ['snooze', 'unsnooze'] : []),
    ...(actions.mute ? ['mute', 'unmute'] : []),
  ]
}

async function build(
  manager: InboxManager,
  target: NotifiableRef,
  translator: Translator,
  ctx: HttpContext
): Promise<InboxSharedProp> {
  // Sequential, never Promise.all: inside a transaction every query shares one
  // client, and pg warns about (and from pg@9 rejects) overlapping queries.
  // `counts()` goes first: it brings ended snoozes back, so the latest ids
  // already have them on top. The announcements' scope is read once.
  const scope = await manager.announcements.scopeFor(target)
  const counts = await manager.counts(target, { scope })
  const latestIds = await manager.latestIds(target, LATEST, scope)
  const revision = await manager.revision(target, scope)
  // Only while push is on, and one statement only with a device cookie.
  const push = manager.config.push ? { push: await pushSettings(manager, target, ctx) } : {}
  return {
    // Set by the routes registration, which knows the real url.
    url: resolvedInboxUrl(),
    // Named by the realtime transport, when one is plugged in.
    channel: manager.channelFor(target),
    identity: manager.identityOf(target),
    allowedActions: allowedActions(manager.config),
    counts,
    latestIds,
    revision,
    // Labels and order come from the config; the numbers are the `counts` above.
    categories: Object.entries(manager.config.categories).map(([key, { label }]) => ({
      key,
      label: translate(label, {}, translator),
      unread: counts.categories?.[key] ?? 0,
    })),
    categoryFilter: manager.config.categoryFilter.length > 0,
    filterCategories: manager.config.categoryFilter.map(({ key, label }) => ({
      key,
      label: translate(label, {}, translator),
      unread: counts.categories?.[key] ?? 0,
    })),
    tabs: manager.config.tabs.map((tab) => ({
      key: tab.key,
      label: translate(tab.label, {}, translator),
      unread: counts.tabs?.[tab.key] ?? 0,
    })),
    selectable: manager.config.selectable,
    // Whether the user is paused travels in `counts.pausedUntil`.
    ...(manager.config.pause ? { pause: { presets: [...manager.config.pause.presets] } } : {}),
    ...timeZoneOf(ctx),
    // Optional keys appear only while their feature is on.
    ...(manager.config.preferences ? { preferences: true } : {}),
    ...push,
    // `channels` is `[]` unless `broadcast` is on and the transport tells
    // announcements.
    ...(manager.config.announcements
      ? {
          announcements: {
            channels: manager.announcementChannelsFor(target),
            spread: manager.config.announcements.spread,
          },
        }
      : {}),
  }
}

/** The `timeZone` key: the zone of the browser's cookie, when the runtime knows it. */
function timeZoneOf(ctx: HttpContext): { timeZone?: string } {
  const zone = (ctx as Partial<HttpContext>).request?.plainCookie(TIME_ZONE_COOKIE, {
    encoded: false,
  })
  if (typeof zone !== 'string' || zone === '' || zone.length > 64) return {}
  try {
    return {
      timeZone: new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone,
    }
  } catch {
    return {}
  }
}

/**
 * The `push` key. A failing device lookup (a table not migrated yet) is
 * logged and reads as "not subscribed", rather than take the inbox prop down.
 * The device cookie is only read here: clearing it would race with a
 * subscribe made meanwhile.
 */
async function pushSettings(manager: InboxManager, target: NotifiableRef, ctx: HttpContext) {
  const hash = deviceHashOf(ctx)
  try {
    return await manager.push.settings(target, hash, translatorOf(ctx))
  } catch (error) {
    ;(ctx as Partial<HttpContext>).logger?.error(
      { err: error },
      'adonis-inertia-notifications: failed to read the push device of this browser'
    )
    return manager.push.settings(target, null, translatorOf(ctx))
  }
}

/**
 * Shared Inertia prop for the app's InertiaMiddleware:
 *
 *   share(ctx) { return { ...shareInbox(ctx) } }
 *
 * `share()` also runs for pages rendered before auth (a 404, for example),
 * so this never throws and never calls `auth.check()`: it only reads a user
 * that auth already loaded. Without one the prop is `null`, unless
 * `resolveNotifiableUsing()` was set: then that resolver decides. The value
 * is lazy and an "always" prop, so partial reloads still refresh the bell.
 *
 * An app that sets `sharedProp` names the key: `shareInbox<'myInbox'>(ctx)`.
 */
export function shareInbox<Key extends string = 'inbox'>(
  ctx: HttpContext
): { [K in Key]: AlwaysProp<InboxSharedProp | null> } {
  // Synchronous: the prop key is spread into `share()`.
  const manager = activeManager()
  const key = manager?.config.sharedProp ?? 'inbox'

  const compute = async (): Promise<InboxSharedProp | null> => {
    // Read loosely: the package does not depend on @adonisjs/auth.
    const user = (ctx as { auth?: { user?: unknown } }).auth?.user
    if (!manager) return null
    // A custom resolver may read another guard: only `auth.user` is checkable
    // here without a query.
    if (!user && !manager.hasNotifiableResolver()) return null
    try {
      const target = await manager.targetFor(ctx)
      return target ? await build(manager, target, translatorOf(ctx), ctx) : null
    } catch (error) {
      // A failing query must not take every page down: degrade to "no inbox".
      // With announcements on, a database error loses its statement and
      // bindings (they hold the stored audiences).
      ;(ctx as Partial<HttpContext>).logger?.error(
        { err: loggableError(error, manager.config.announcements !== null) },
        'adonis-inertia-notifications: failed to build the shared inbox prop'
      )
      return null
    }
  }

  // Inertia resolves a function value lazily; its types only describe plain values.
  const value = compute as unknown as InboxSharedProp | null

  // An error page rendered before the Inertia middleware has no `ctx.inertia`;
  // `always()` is not exported, so the prop is built by hand like it does.
  const inertia = (ctx as { inertia?: Inertia<any> }).inertia
  const prop: AlwaysProp<InboxSharedProp | null> = inertia
    ? inertia.always(value as any)
    : ({ value, [symbols.ALWAYS_PROP]: true } as AlwaysProp<InboxSharedProp | null>)

  return { [key]: prop } as { [K in Key]: AlwaysProp<InboxSharedProp | null> }
}

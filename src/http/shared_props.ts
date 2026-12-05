import type { HttpContext } from '@adonisjs/core/http'
import { symbols, type Inertia } from '@adonisjs/inertia'
import type { AlwaysProp } from '@adonisjs/inertia/types'

import type { InboxManager } from '../inbox/inbox_manager.js'
import type { InboxSharedProp, NotifiableRef, ResolvedInboxConfig } from '../types.js'
import { activeManager, resolvedInboxUrl } from '../registry.js'
import { translate, translatorOf, type Translator } from '../i18n.js'
import { deviceHashOf } from './push_cookie.js'
import { loggableError } from '../error_log.js'

export type { InboxSharedProp }

const LATEST = 5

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
  // One after another, never Promise.all: inside a transaction (an app's
  // test suite, for one) every query shares one client, and pg warns about,
  // and from pg@9 rejects, a query sent while another is still running.
  // `counts()` first: it brings ended snoozes back, so the latest ids
  // below already have them on top.
  // The announcements' scope once, for the three reads (decision 19): no
  // query while announcements are off.
  const scope = await manager.announcements.scopeFor(target)
  const counts = await manager.counts(target, { scope })
  const latestIds = await manager.latestIds(target, LATEST, scope)
  const revision = await manager.revision(target, scope)
  // Only while push is on, so an app without it sees no new key; one
  // statement, and only when this browser has a device cookie.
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
    // Labels and order come from the config; the numbers are the ones of
    // `counts` above (same reading), which is also how they keep arriving
    // afterwards: in the counts of every response and realtime message.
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
    // The menu's presets, only while pausing is on, so an app without it
    // sees no new key. Whether the user is paused travels in
    // `counts.pausedUntil`, read with the counts above (after their stamp),
    // so the newest reading wins on the client.
    ...(manager.config.pause ? { pause: { presets: [...manager.config.pause.presets] } } : {}),
    // Only while on, so an app without preferences sees no new key.
    ...(manager.config.preferences ? { preferences: true } : {}),
    ...push,
    // Only while announcements are on (Stage 7), so an app without them
    // sees no new key. `channels` is `[]` unless `broadcast` is on and the
    // transport tells announcements: the client then subscribes to none.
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

/**
 * The `push` key. Fails open: a device lookup that fails (a table not
 * migrated yet) is logged and reads as "not subscribed", rather than take
 * the whole inbox prop down.
 *
 * The device cookie is only read here, never written: a page clearing it
 * would race with a subscribe made meanwhile. A stale cookie (a device
 * removed when another user signed in, or from another device) reads as
 * "not subscribed" and stays until a route that owns it runs.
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
 * that auth already loaded. Without one the prop is `null` and no query
 * runs, unless `resolveNotifiableUsing()` was set: then that resolver
 * decides, and a `null` from it gives a `null` prop. The value is lazy, so it is only computed when the page is
 * rendered, and an "always" prop, so partial reloads still refresh the bell.
 *
 * The key is typed, so the page props know `inbox`; an app that sets
 * `sharedProp` names it too: `shareInbox<'myInbox'>(ctx)`. A config value
 * is only known at runtime, so the type cannot follow it on its own.
 */
export function shareInbox<Key extends string = 'inbox'>(
  ctx: HttpContext
): { [K in Key]: AlwaysProp<InboxSharedProp | null> } {
  // Looked up synchronously: the prop key is spread into `share()`.
  const manager = activeManager()
  const key = manager?.config.sharedProp ?? 'inbox'

  const compute = async (): Promise<InboxSharedProp | null> => {
    // Read loosely: the package does not depend on @adonisjs/auth.
    const user = (ctx as { auth?: { user?: unknown } }).auth?.user
    if (!manager) return null
    // A custom notifiable resolver may read another guard, so only the
    // default rule (auth.user) can be checked here without a query.
    if (!user && !manager.hasNotifiableResolver()) return null
    try {
      const target = await manager.targetFor(ctx)
      return target ? await build(manager, target, translatorOf(ctx), ctx) : null
    } catch (error) {
      // A shared prop is on every page: a failing query must not take the
      // whole app down with it, so it degrades to "no inbox".
      // With announcements on, a database error loses its statement and
      // bindings, the stored audiences among them (Final review A, m-13);
      // any other error is logged whole (Final re-review I-3).
      ;(ctx as Partial<HttpContext>).logger?.error(
        { err: loggableError(error, manager.config.announcements !== null) },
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

  return { [key]: prop } as { [K in Key]: AlwaysProp<InboxSharedProp | null> }
}

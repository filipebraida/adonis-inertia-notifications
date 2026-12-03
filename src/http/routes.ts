import type { Route, Router } from '@adonisjs/core/http'
import type { MiddlewareFn, ParsedNamedMiddleware } from '@adonisjs/core/types/http'

import type { InboxManager } from '../inbox/inbox_manager.js'
import { setInboxUrlResolver } from '../registry.js'
import { InboxController } from './inbox_controller.js'

export interface InboxRoutesOptions {
  /** Defaults to `routePrefix` from `config/inbox.ts`. */
  prefix?: string
  /** Usually the app's auth middleware, e.g. `[middleware.auth()]`. */
  middleware?: Array<MiddlewareFn | ParsedNamedMiddleware>
  /**
   * Name of the route group: `inbox` by default (`inbox.index`,
   * `inbox.read`, ...). Change it when the app already uses those names,
   * since the router refuses a duplicate when it commits the routes.
   */
  as?: string
}

/**
 * The router each manager's routes were registered on. The shared prop
 * needs the real url of the list route, which depends on the `prefix`
 * option and on any group the app wrapped the routes in, so it asks the
 * router instead of trusting `routePrefix` from the config.
 */
const routers = new WeakMap<InboxManager, { router: Router; index: Route }>()
const urls = new WeakMap<InboxManager, string>()

/**
 * Where the client fetches the inbox from. Falls back to the configured
 * prefix when the routes were not registered (an app with its own routes)
 * or the router is not committed yet.
 */
export function inboxUrl(manager: InboxManager): string {
  const cached = urls.get(manager)
  if (cached !== undefined) return cached

  const registered = routers.get(manager)
  // Routes only change until the router is committed: before that an
  // enclosing group may still add a prefix, so the config is the answer.
  if (!registered || !registered.router.commited) return manager.config.routePrefix
  // Read from the route itself, not looked up by name: names are unique per
  // domain only, so an app route on another domain may share it.
  const url = registered.index.toJSON().pattern
  urls.set(manager, url)
  return url
}

/**
 * Registers the inbox routes as one group named `inbox.*` (or the
 * `as` option), so the app can still wrap it (another prefix, extra
 * middleware, a domain).
 */
export function registerInboxRoutes(
  router: Router,
  manager: InboxManager,
  opts: InboxRoutesOptions = {}
) {
  urls.delete(manager)
  // The shared prop reads the url through the registry, so the code that
  // only needs the config (the toast middleware) never imports this module.
  setInboxUrlResolver(() => inboxUrl(manager))
  const controller = new InboxController(manager)
  // An id that is not a UUID never matches, so it falls through to 404
  // without touching the database.
  const uuid = router.matchers.uuid()

  let index!: Route
  const group = router.group(() => {
    index = router.get('/', controller.index).as('index')
    router.get('/counts', controller.counts).as('counts')

    router.post('/read', controller.markAll('read')).as('read_all')
    router.post('/seen', controller.markAll('seen')).as('seen_all')
    router.post('/seen/items', controller.seenItems).as('seen_items')
    router.post('/archive', controller.markAll('archive')).as('archive_all')
    router.post('/batch', controller.batch).as('batch')
    router.get('/mutes', controller.mutes).as('mutes')
    router.delete('/mutes', controller.unmuteGroup).as('unmute_group')
    router.get('/preferences', controller.preferences).as('preferences')
    router.post('/preferences', controller.updatePreferences).as('update_preferences')
    router.post('/pause', controller.pause).as('pause')
    router.post('/resume', controller.resume).as('resume')

    router.get('/:id', controller.show).where('id', uuid).as('show')
    router.get('/:id/open', controller.open).where('id', uuid).as('open')
    for (const action of ['read', 'unread', 'archive', 'unarchive', 'delete'] as const) {
      router.post(`/:id/${action}`, controller.mark(action)).where('id', uuid).as(action)
    }
    router.post('/:id/complete', controller.complete).where('id', uuid).as('complete')
    router.post('/:id/snooze', controller.snooze).where('id', uuid).as('snooze')
    router.post('/:id/unsnooze', controller.unsnooze).where('id', uuid).as('unsnooze')
    router.post('/:id/mute', controller.mute).where('id', uuid).as('mute')
    router.post('/:id/unmute', controller.unmute).where('id', uuid).as('unmute')
  })

  routers.set(manager, { router, index })
  group.prefix(opts.prefix ?? manager.config.routePrefix).as(opts.as ?? 'inbox')
  if (opts.middleware?.length) group.use(opts.middleware)
  return group
}

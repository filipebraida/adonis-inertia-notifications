import type { Router } from '@adonisjs/core/http'
import type { MiddlewareFn, ParsedNamedMiddleware } from '@adonisjs/core/types/http'

import type { InboxManager } from '../inbox/inbox_manager.js'
import { setInboxUrlResolver } from '../registry.js'
import { InboxController } from './inbox_controller.js'

export interface InboxRoutesOptions {
  /** Defaults to `routePrefix` from `config/inbox.ts`. */
  prefix?: string
  /** Usually the app's auth middleware, e.g. `[middleware.auth()]`. */
  middleware?: Array<MiddlewareFn | ParsedNamedMiddleware>
}

/**
 * The router each manager's routes were registered on. The shared prop
 * needs the real url of the list route, which depends on the `prefix`
 * option and on any group the app wrapped the routes in, so it asks the
 * router instead of trusting `routePrefix` from the config.
 */
const routers = new WeakMap<InboxManager, Router>()
const urls = new WeakMap<InboxManager, string>()

/**
 * Where the client fetches the inbox from. Falls back to the configured
 * prefix when the routes were not registered (an app with its own routes)
 * or the router is not committed yet.
 */
export function inboxUrl(manager: InboxManager): string {
  const cached = urls.get(manager)
  if (cached !== undefined) return cached

  const router = routers.get(manager)
  if (!router) return manager.config.routePrefix
  try {
    // Typed against the app's generated routes list, which a package cannot
    // see, hence the loose signature.
    const urlFor = router.urlBuilder.urlFor as unknown as (name: string) => string
    const url = urlFor('notifications.index')
    // Routes only change until the router is committed, and makeUrl only
    // succeeds after that, so a resolved url is final.
    urls.set(manager, url)
    return url
  } catch {
    return manager.config.routePrefix
  }
}

/**
 * Registers the inbox routes as one group named `notifications.*`, so the
 * app can still wrap it (another prefix, extra middleware, a domain).
 */
export function registerInboxRoutes(
  router: Router,
  manager: InboxManager,
  opts: InboxRoutesOptions = {}
) {
  routers.set(manager, router)
  urls.delete(manager)
  // The shared prop reads the url through the registry, so the code that
  // only needs the config (the toast middleware) never imports this module.
  setInboxUrlResolver(() => inboxUrl(manager))
  const controller = new InboxController(manager)
  // An id that is not a UUID never matches, so it falls through to 404
  // without touching the database.
  const uuid = router.matchers.uuid()

  const group = router.group(() => {
    router.get('/', controller.index).as('index')
    router.get('/counts', controller.counts).as('counts')

    router.post('/read', controller.markAll('read')).as('read_all')
    router.post('/seen', controller.markAll('seen')).as('seen_all')
    router.post('/archive', controller.markAll('archive')).as('archive_all')
    router.post('/batch', controller.batch).as('batch')

    router.get('/:id', controller.show).where('id', uuid).as('show')
    router.get('/:id/open', controller.open).where('id', uuid).as('open')
    for (const action of ['read', 'unread', 'archive', 'unarchive', 'delete'] as const) {
      router.post(`/:id/${action}`, controller.mark(action)).where('id', uuid).as(action)
    }
    router.post('/:id/complete', controller.complete).where('id', uuid).as('complete')
  })

  group.prefix(opts.prefix ?? manager.config.routePrefix).as('notifications')
  if (opts.middleware?.length) group.use(opts.middleware)
  return group
}

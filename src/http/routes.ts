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
   * Name of the route group (`inbox` by default). Change it when the app
   * already uses those names.
   */
  as?: string
}

/**
 * The router each manager's routes were registered on, so the shared prop can
 * ask it for the real url (the `prefix` option and any enclosing group).
 */
const routers = new WeakMap<InboxManager, { router: Router; index: Route; worker: Route }>()
const urls = new WeakMap<InboxManager, string>()

/**
 * Where the client fetches the inbox from; the configured prefix until the
 * routes are registered and the router is committed.
 */
export function inboxUrl(manager: InboxManager): string {
  const cached = urls.get(manager)
  if (cached !== undefined) return cached

  const registered = routers.get(manager)
  // Until the router is committed an enclosing group may still add a prefix.
  if (!registered || !registered.router.commited) return manager.config.routePrefix
  // From the route itself, not by name: names are unique per domain only.
  const url = registered.index.toJSON().pattern
  urls.set(manager, url)
  return url
}

/**
 * Registers the inbox routes as one group named `inbox.*` (or the `as`
 * option), which the app can still wrap.
 */
export function registerInboxRoutes(
  router: Router,
  manager: InboxManager,
  opts: InboxRoutesOptions = {}
) {
  urls.delete(manager)
  // Through the registry, so code that only needs the config never imports this.
  setInboxUrlResolver(() => inboxUrl(manager))
  const controller = new InboxController(manager)
  // A non-UUID id falls through to 404 without touching the database.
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
    router.post('/push/subscribe', controller.pushSubscribe).as('push.subscribe')
    router.post('/push/unsubscribe', controller.pushUnsubscribe).as('push.unsubscribe')
    router.post('/push/release', controller.pushRelease).as('push.release')
    router.get('/push/devices', controller.pushDevices).as('push.devices')
    router
      .delete('/push/devices/:id', controller.pushRemoveDevice)
      .where('id', uuid)
      .as('push.remove_device')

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

  const prefix = opts.prefix ?? manager.config.routePrefix
  const name = opts.as ?? 'inbox'
  // Outside the group so no middleware runs: browsers fetch the worker with
  // nobody signed in.
  const worker = router
    .get(`${prefix.replace(/\/+$/, '')}/push/worker.js`, controller.pushWorker)
    .as(`${name}.push.worker`)

  routers.set(manager, { router, index, worker })
  manager.push.useWorkerUrl(() => pushWorkerUrl(manager))
  group.prefix(prefix).as(name)
  // Built by route name, so any group prefix or domain is followed, in
  // commands and workers too; committed on first use, as Ace does.
  manager.push.useOpenPath((id) => {
    if (!router.commited) router.commit()
    const urlFor = router.urlBuilder.urlFor as unknown as (...args: unknown[]) => string
    return urlFor(`${name}.open`, { id })
  })
  if (opts.middleware?.length) group.use(opts.middleware)
  return group
}

/**
 * The path of the worker route as registered; the configured one until the
 * router is committed.
 */
export function pushWorkerUrl(manager: InboxManager): string {
  const registered = routers.get(manager)
  const fallback = `${manager.config.routePrefix.replace(/\/+$/, '')}/push/worker.js`
  if (!registered || !registered.router.commited) return fallback
  return registered.worker.toJSON().pattern
}

/**
 * The worker route `router.notifications()` registered for this manager,
 * with its router; `null` when the routes were not registered.
 *
 * @internal `node ace inbox:push:check`.
 */
export function registeredWorkerRoute(
  manager: InboxManager
): { router: Router; route: Route } | null {
  const registered = routers.get(manager)
  return registered ? { router: registered.router, route: registered.worker } : null
}

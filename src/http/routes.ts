import type { Router } from '@adonisjs/core/http'
import type { MiddlewareFn, ParsedNamedMiddleware } from '@adonisjs/core/types/http'

import type { InboxManager } from '../inbox/inbox_manager.js'
import { InboxController } from './inbox_controller.js'

export interface InboxRoutesOptions {
  /** Defaults to `routePrefix` from `config/inbox.ts`. */
  prefix?: string
  /** Usually the app's auth middleware, e.g. `[middleware.auth()]`. */
  middleware?: Array<MiddlewareFn | ParsedNamedMiddleware>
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

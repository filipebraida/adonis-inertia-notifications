import { createServer, type Server as HttpServer } from 'node:http'
import { test } from '@japa/runner'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import supertest from 'supertest'

import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { InboxNotification } from '../../src/inbox/models/inbox_notification.js'
import { ToastAction } from '../../src/toast/toast_action.js'
import type { NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * The single-item routes when the row moves to the top under a new id (a
 * wake, a `key()` re-send, a collapse) between the route's lookup and the
 * manager's write. The write hits nothing: the route must answer 404, the
 * status the client reads as "this row was replaced", never a 200 with no
 * ids, which looks like an item already in the requested state and loses
 * the click silently.
 */

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const PREFIX = '/_notifications'

async function fakeAuth(ctx: HttpContext, next: NextFn) {
  ;(ctx as any).auth = { user: { id: Number(ctx.request.header('x-user-id')) } }
  return next()
}

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const servers: HttpServer[] = []

async function setup() {
  const { app, db } = await setupApp()
  apps.push(app)
  const router = await app.container.make('router')
  router.notifications({ middleware: [fakeAuth] })
  const server = await app.container.make('server')
  server.use([() => import('@adonisjs/core/bodyparser_middleware')])
  await server.boot()
  const httpServer = createServer(server.handle.bind(server))
  servers.push(httpServer)

  const manager = await app.container.make('inbox.manager')
  const hooks = manager[INBOX_TEST_HOOKS]()

  const store = async (build?: (m: InboxMessage) => void) => {
    const message = InboxMessage.make('Join the team')
      .type('invite')
      .action(ToastAction.make('Accept').url('/accept').result('Accepted'))
    build?.(message)
    return (await manager.store(me, message))!.id
  }

  /** Moves the row to the top under a new id, as a wake does. */
  const rekey = (id: string) =>
    db.transaction(async (trx) => {
      const row = await InboxNotification.query({ client: trx }).where('id', id).firstOrFail()
      return hooks.bump(trx, row, {})
    })

  /**
   * The route's lookup (`manager.find`) finds the row, which then moves to
   * the top before the route writes it. Only the first lookup does that.
   */
  const moveAfterFirstFind = () => {
    const find = manager.find.bind(manager)
    let moved = false
    manager.find = async (target, id) => {
      const row = await find(target, id)
      if (row && !moved) {
        moved = true
        await rekey(row.id)
      }
      return row
    }
  }

  const request = supertest(httpServer)
  const post = (url: string, body?: object) => {
    const r = request.post(PREFIX + url).set('x-user-id', '1')
    return body ? r.send(body) : r
  }
  return { manager, store, moveAfterFirstFind, post }
}

test.group('HTTP: an item that moved between the lookup and the write', (group) => {
  group.each.teardown(async () => {
    for (const s of servers.splice(0)) s.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if the complete route answers `ids: []` again when
  // `manager.complete` reports it applied nothing.
  test('POST /:id/complete answers 404, and the row keeps no result', async ({ assert }) => {
    const { manager, store, moveAfterFirstFind, post } = await setup()
    const id = await store()
    moveAfterFirstFind()

    const res = await post(`/${id}/complete`, { action: 0 })
    assert.equal(res.status, 404)
    const { rows } = await manager.list(me)
    assert.lengthOf(rows, 1)
    assert.isNull(rows[0].result)
  })

  // Fails if the mark routes answer 200 with no ids when the row they found
  // is no longer under that id.
  for (const action of ['read', 'unread', 'archive', 'unarchive', 'delete'] as const) {
    test(`POST /:id/${action} answers 404`, async ({ assert }) => {
      const { manager, store, moveAfterFirstFind, post } = await setup()
      const id = await store()
      // Put the row in the state the action changes.
      if (action === 'unread') await manager.mark(me, [id], 'read')
      if (action === 'unarchive') await manager.mark(me, [id], 'archive')
      moveAfterFirstFind()
      const res = await post(`/${id}/${action}`)
      assert.equal(res.status, 404)
    })
  }

  // Fails if snooze / unsnooze answer 200 with no ids on a moved row.
  test('POST /:id/snooze and /:id/unsnooze answer 404', async ({ assert }) => {
    const { manager, store, moveAfterFirstFind, post } = await setup()
    const id = await store()
    const until = new Date(Date.now() + 3_600_000).toISOString()
    moveAfterFirstFind()
    const snoozed = await post(`/${id}/snooze`, { until })
    assert.equal(snoozed.status, 404)

    const other = await store((m) => m.key('second'))
    await manager.snooze(me, [other], new Date(Date.now() + 3_600_000))
    moveAfterFirstFind()
    const unsnoozed = await post(`/${other}/unsnooze`)
    assert.equal(unsnoozed.status, 404)
  })

  // Fails if the 404 above were answered for every empty change: an item
  // already in the requested state is a legitimate no-op.
  test('an item already in the requested state still answers 200 with no ids', async ({
    assert,
  }) => {
    const { manager, store, post } = await setup()
    const id = await store()
    await manager.mark(me, [id], 'read')
    const res = await post(`/${id}/read`)
    assert.equal(res.status, 200)
    assert.deepEqual(res.body.change, { action: 'read', ids: [] })
    const snoozeless = await post(`/${id}/unsnooze`)
    assert.equal(snoozeless.status, 200)
    assert.deepEqual(snoozeless.body.change, { action: 'unsnooze', ids: [] })
  })
})

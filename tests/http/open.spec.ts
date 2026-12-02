import { createServer, type Server as HttpServer } from 'node:http'
import { test } from '@japa/runner'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import supertest from 'supertest'
import { v7 } from 'uuid'

import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { InboxNotification } from '../../src/inbox/models/inbox_notification.js'
import type { NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const PREFIX = '/_notifications'

/** Stands in for @adonisjs/auth: the user id comes from a header. */
async function fakeAuth(ctx: HttpContext, next: NextFn) {
  const id = ctx.request.header('x-user-id')
  ;(ctx as any).auth = { user: id ? { id: Number(id) } : null }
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
  await server.boot()
  const httpServer = createServer(server.handle.bind(server))
  servers.push(httpServer)

  const manager = await app.container.make('inbox.manager')
  const hooks = manager[INBOX_TEST_HOOKS]()
  const bump = (id: string) =>
    db.transaction(async (trx) => {
      const row = await InboxNotification.query({ client: trx }).where('id', id).firstOrFail()
      return hooks.bump(trx, row, {})
    })
  const request = supertest(httpServer)
  const get = (user: string, url: string) => request.get(PREFIX + url).set('x-user-id', user)
  return { manager, bump, get }
}

test.group('GET /:id/open with an id the row no longer has', (group) => {
  group.each.teardown(async () => {
    for (const s of servers.splice(0)) s.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if `open` looks the row up by its current id only (it would answer 404).
  test('a previous id redirects to the row it moved to, and marks that row read', async ({
    assert,
  }) => {
    const { manager, bump, get } = await setup()
    const row = await manager.store(me, InboxMessage.make('Invoice').type('test').url('/inv/1'))
    const moved = await bump(row!.id)

    const res = await get('1', `/${row!.id}/open`)

    assert.equal(res.status, 302)
    assert.equal(res.headers.location, '/inv/1')
    assert.isNotNull((await manager.find(me, moved.id))!.readAt)
  })

  // Fails if `open` does not wake ended snoozes first: it would mark the old
  // row read, and the page it redirects to would wake it back as unread.
  test('a link to a row whose snooze ended opens the woken row and marks it read', async ({
    assert,
  }) => {
    const { manager, get } = await setup()
    const row = await manager.store(me, InboxMessage.make('Invoice').type('test').url('/inv/1'))
    await manager.snooze(me, [row!.id], new Date(Date.now() - 60_000))

    const res = await get('1', `/${row!.id}/open`)
    assert.equal(res.status, 302)
    assert.equal(res.headers.location, '/inv/1')

    // A later read finds nothing due, and the one row is read.
    assert.equal(await manager.wake(me), 0)
    const rows = await manager.query(me)
    assert.lengthOf(rows, 1)
    assert.notEqual(rows[0].id, row!.id)
    assert.isNull(rows[0].snoozedUntil)
    assert.isNotNull(rows[0].readAt)
  })

  // Fails if a previous id is resolved across owners.
  test("another user's previous id is still not found", async ({ assert }) => {
    const { manager, bump, get } = await setup()
    const row = await manager.store(me, InboxMessage.make('Invoice').type('test').url('/inv/1'))
    await bump(row!.id)

    const res = await get('2', `/${row!.id}/open`)
    assert.equal(res.status, 404)
  })

  // Fails if an unknown id stops answering as it does today.
  test('an id never seen answers 404, as before', async ({ assert }) => {
    const { get } = await setup()
    const res = await get('1', `/${v7()}/open`)
    assert.equal(res.status, 404)
  })
})

import { createServer, type Server as HttpServer } from 'node:http'
import { test } from '@japa/runner'
import { HttpContextFactory, RequestFactory } from '@adonisjs/core/factories/http'
import type { HttpContext } from '@adonisjs/core/http'
import { InertiaFactory } from '@adonisjs/inertia/factories'
import type { NextFn } from '@adonisjs/core/types/http'
import supertest from 'supertest'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import type { InboxBroadcaster, InboxConfig, NotifiableRef } from '../../src/types.js'
import { TRANSMIT_UID_HEADER } from '../../src/wire.js'
import { DIALECT, setupApp, teardownApp } from '../helpers.js'

/**
 * The mute routes, after the reference's `REF/tests/MuteTest.php`. One
 * difference: an item without a group answers 404 here (the reference
 * answers 422), the same status as a disabled action or a foreign item.
 */

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const sophie: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const PREFIX = '/_notifications'

async function fakeAuth(ctx: HttpContext, next: NextFn) {
  const id = ctx.request.header('x-user-id')
  ;(ctx as any).auth = { user: id ? { id: Number(id) } : null }
  return next()
}

async function status(req: PromiseLike<{ status: number }>) {
  const res = await req
  return res.status
}

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const servers: HttpServer[] = []

const reply = (thread = 7) =>
  InboxMessage.make(`Sophie replied in thread #${thread}`).type('reply').group(`thread:${thread}`)

async function setup(inbox?: InboxConfig) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const router = await app.container.make('router')
  router.notifications({ middleware: [fakeAuth] })
  const server = await app.container.make('server')
  server.use([() => import('@adonisjs/core/bodyparser_middleware')])
  await server.boot()
  const httpServer = createServer(server.handle.bind(server))
  servers.push(httpServer)

  const manager = await app.container.make('inbox.manager')
  const changed: Array<{ change: unknown; exceptUid?: string }> = []
  const broadcaster: InboxBroadcaster = {
    arrived: () => {},
    changed: (_t, payload, exceptUid) => {
      changed.push({ change: payload.change, exceptUid })
    },
  }
  manager.setBroadcaster(broadcaster)

  const store = async (target: NotifiableRef, message: InboxMessage) =>
    (await manager.store(target, message))!.id

  const request = supertest(httpServer)
  const api = {
    get: (url: string) => request.get(PREFIX + url).set('x-user-id', '1'),
    post: (url: string) => request.post(PREFIX + url).set('x-user-id', '1'),
    delete: (url: string, body?: object) => {
      const r = request.delete(PREFIX + url).set('x-user-id', '1')
      return body ? r.send(body) : r
    },
  }
  const mutedByTitle = (items: Array<{ title: string; muted: boolean }>) =>
    Object.fromEntries(items.map((item) => [item.title, item.muted]))
  return { app, db, manager, store, api, changed, mutedByTitle }
}

test.group('HTTP | mute', (group) => {
  group.each.teardown(async () => {
    for (const s of servers.splice(0)) s.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if the route is missing, mutes someone else, or reports anything but the group.
  test('POST /:id/mute mutes the thread of the item for the user', async ({ assert }) => {
    const { api, store, manager, changed } = await setup()
    const id = await store(me, reply())

    const res = await api.post(`/${id}/mute`).set(TRANSMIT_UID_HEADER, 'uid-1')

    assert.equal(res.status, 200)
    assert.deepEqual(res.body.change, { action: 'mute', ids: [], group: 'thread:7' })
    assert.equal(res.body.counts.unread, 1)
    assert.isTrue(await manager.isMuted(me, 'thread:7'))
    assert.isFalse(await manager.isMuted(sophie, 'thread:7'))
    assert.deepEqual(changed, [
      { change: { action: 'mute', ids: [], group: 'thread:7' }, exceptUid: 'uid-1' },
    ])
  })

  // Fails if unmute is missing, or ends someone else's mute of the same thread.
  test('POST /:id/unmute unmutes the thread for the user only', async ({ assert }) => {
    const { api, store, manager } = await setup()
    const id = await store(me, reply())
    await manager.mute(me, 'thread:7')
    await manager.mute(sophie, 'thread:7')

    const res = await api.post(`/${id}/unmute`)

    assert.equal(res.status, 200)
    assert.deepEqual(res.body.change, { action: 'unmute', ids: [], group: 'thread:7' })
    assert.isFalse(await manager.isMuted(me, 'thread:7'))
    assert.isTrue(await manager.isMuted(sophie, 'thread:7'))
  })

  // Fails if an item without a group can be muted (it would mute nothing, or "null").
  test('an item without a group answers 404', async ({ assert }) => {
    const { api, store, db } = await setup()
    const id = await store(me, InboxMessage.make('Password changed').type('pw'))

    assert.equal(await status(api.post(`/${id}/mute`)), 404)
    assert.equal(await status(api.post(`/${id}/unmute`)), 404)
    const rows = await db.from('inbox_mutes').count('* as n').first()
    assert.equal(Number(rows.n), 0)
  })

  // Fails if a group over 255 characters (a row SQLite stored before the
  // length checks) reaches mute(), whose refusal would answer 500.
  test('an item whose group is over 255 characters answers 404', async ({ assert }) => {
    // Only SQLite could have stored such a group: the others refuse it.
    if (DIALECT !== 'sqlite') return
    const { api, store, db } = await setup()
    const id = await store(me, reply())
    await db
      .from('inbox_notifications')
      .where('id', id)
      .update({ group_key: 'g'.repeat(256) })

    assert.equal(await status(api.post(`/${id}/mute`)), 404)
    assert.equal(await status(api.post(`/${id}/unmute`)), 404)
  })

  // Fails if the item is looked up without the owner: someone else's thread would be muted.
  test("another user's item answers 404", async ({ assert }) => {
    const { api, store, manager } = await setup()
    const theirs = await store(sophie, reply())

    assert.equal(await status(api.post(`/${theirs}/mute`)), 404)
    assert.isFalse(await manager.isMuted(sophie, 'thread:7'))
    assert.isFalse(await manager.isMuted(me, 'thread:7'))
  })

  // Fails if the list reads mutes per item, or shows another thread (or no thread) as muted.
  test('the list says which threads are muted with one query', async ({ assert }) => {
    const { api, store, manager, db, mutedByTitle } = await setup()
    await store(me, reply(7))
    await store(me, reply(8))
    await store(me, reply(9))
    await store(me, InboxMessage.make('Password changed').type('pw'))
    await manager.mute(me, 'thread:7')
    await manager.mute(me, 'thread:9')

    const queries: string[] = []
    const listener = (query: { sql: string }) => queries.push(query.sql)
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    let res
    try {
      res = await api.get('/')
    } finally {
      knex.off('query', listener)
    }

    assert.deepEqual(mutedByTitle(res.body.items), {
      'Sophie replied in thread #7': true,
      'Sophie replied in thread #8': false,
      'Sophie replied in thread #9': true,
      'Password changed': false,
    })
    assert.lengthOf(
      queries.filter((sql) => sql.includes('inbox_mutes')),
      1
    )
  })

  // Fails if GET /:id (what the client fetches for an arrival) leaves `muted` out.
  test('GET /:id says whether its thread is muted', async ({ assert }) => {
    const { api, store, manager } = await setup()
    const id = await store(me, reply().mention())
    await manager.mute(me, 'thread:7')

    const res = await api.get(`/${id}`)

    assert.isTrue(res.body.item.muted)
  })

  // Fails if inbox.page() serializes without the mutes.
  test('inbox.page() says which threads are muted', async ({ assert }) => {
    const { store, manager } = await setup()
    await store(me, reply(7))
    await store(me, reply(8))
    await manager.mute(me, 'thread:8')

    const ctx = makeCtx('/')
    const page: any = await (ctx as any).inertia.render('n', await manager.page(ctx))

    assert.deepEqual(
      page.props.notifications.data.map((item: { muted: boolean }) => item.muted),
      [true, false]
    )
  })

  // Fails if the routes stay on with `actions.mute: false`, items still show as
  // muted, sends are still skipped, or the mutes are deleted.
  test('with muting off: 404, nothing muted, sends stored, mutes kept', async ({ assert }) => {
    const { api, store, manager, db } = await setup({ actions: { mute: false } })
    const id = await store(me, reply())
    await manager.mute(me, 'thread:7')

    assert.equal(await status(api.post(`/${id}/mute`)), 404)
    assert.equal(await status(api.post(`/${id}/unmute`)), 404)
    await store(me, reply())

    const list = await api.get('/')
    assert.lengthOf(list.body.items, 2)
    assert.deepEqual(
      list.body.items.map((item: { muted: boolean }) => item.muted),
      [false, false]
    )
    const shown = await api.get(`/${id}`)
    assert.isFalse(shown.body.item.muted)
    const rows = await db.from('inbox_mutes').count('* as n').first()
    assert.equal(Number(rows.n), 1)
  })
})

/** A request of user 1 with Inertia attached, as the middleware does. */
function makeCtx(url: string): HttpContext {
  const request = new RequestFactory().merge({ url }).create()
  const ctx = new HttpContextFactory().merge({ request }).create()
  ;(ctx as any).auth = { user: { id: 1 } }
  ;(ctx as any).inertia = new InertiaFactory().merge({ ctx }).create()
  return ctx
}

test.group('HTTP | mutes by group', (group) => {
  group.each.teardown(async () => {
    for (const s of servers.splice(0)) s.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if GET /mutes is missing, lists someone else's mutes, or not newest first.
  test('GET /mutes lists the user mutes, without needing an item of the group', async ({
    assert,
  }) => {
    const { api, manager } = await setup()
    await manager.mute(me, 'thread:1')
    await manager.mute(me, 'thread:2')
    await manager.mute(sophie, 'thread:3')

    const res = await api.get('/mutes')

    assert.equal(res.status, 200)
    assert.deepEqual(
      res.body.mutes.map((m: { group: string }) => m.group),
      ['thread:2', 'thread:1']
    )
    assert.isString(res.body.mutes[0].mutedAt)
    assert.isNumber(res.body.counts.unread)
  })

  // Fails if DELETE /mutes is missing, ends someone else's mute, is not
  // idempotent, or is not announced like an unmute.
  test('DELETE /mutes ends the mute of a group, once or twice', async ({ assert }) => {
    const { api, manager, changed } = await setup()
    await manager.mute(me, 'thread:7')
    await manager.mute(sophie, 'thread:7')
    changed.length = 0

    const res = await api.delete('/mutes', { group: 'thread:7' }).set(TRANSMIT_UID_HEADER, 'uid-1')

    assert.equal(res.status, 200)
    assert.deepEqual(res.body.change, { action: 'unmute', ids: [], group: 'thread:7' })
    assert.isFalse(await manager.isMuted(me, 'thread:7'))
    assert.isTrue(await manager.isMuted(sophie, 'thread:7'))
    assert.deepEqual(changed, [
      { change: { action: 'unmute', ids: [], group: 'thread:7' }, exceptUid: 'uid-1' },
    ])
    assert.equal(await status(api.delete('/mutes', { group: 'thread:7' })), 200)
  })

  // Fails if the group is not validated: missing, empty or over 255 characters.
  test('DELETE /mutes refuses a missing, empty or too long group', async ({ assert }) => {
    const { api } = await setup()
    for (const body of [{}, { group: '' }, { group: 'g'.repeat(256) }, { group: 7 }]) {
      assert.equal(await status(api.delete('/mutes', body)), 422, JSON.stringify(body))
    }
    // 255 characters counted as the column counts them (code points).
    assert.equal(await status(api.delete('/mutes', { group: '😀'.repeat(255) })), 200)
  })

  // Fails if the routes stay open with muting turned off.
  test('with muting off both answer 404', async ({ assert }) => {
    const { api } = await setup({ actions: { mute: false } })
    assert.equal(await status(api.get('/mutes')), 404)
    assert.equal(await status(api.delete('/mutes', { group: 'thread:7' })), 404)
  })

  // Fails if the routes read the mutes without a user.
  test('a guest gets 401', async ({ assert }) => {
    await setup()
    const server = servers[servers.length - 1]
    assert.equal(await status(supertest(server).get(`${PREFIX}/mutes`)), 401)
  })
})

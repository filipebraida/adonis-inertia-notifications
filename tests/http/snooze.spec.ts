import { createServer, type Server as HttpServer } from 'node:http'
import { test } from '@japa/runner'
import { HttpContextFactory, RequestFactory } from '@adonisjs/core/factories/http'
import type { HttpContext } from '@adonisjs/core/http'
import { InertiaFactory } from '@adonisjs/inertia/factories'
import type { NextFn } from '@adonisjs/core/types/http'
import supertest from 'supertest'

import { shareInbox } from '../../src/http/shared_props.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { InboxNotification } from '../../src/inbox/models/inbox_notification.js'
import type { InboxBroadcaster, InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * The snooze routes, after the reference's (`REF/tests/InboxTest.php`:
 * snooze, unsnooze, the batch, the lists while the action is off).
 */

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const other: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const PREFIX = '/_notifications'
const MINUTE = 60_000
const HOUR = 60 * MINUTE

function from(offset: number) {
  const date = new Date(Date.now() + offset)
  date.setMilliseconds(0)
  return date
}

async function fakeAuth(ctx: HttpContext, next: NextFn) {
  const id = ctx.request.header('x-user-id')
  ;(ctx as any).auth = { user: id ? { id: Number(id) } : null }
  return next()
}

type Res = { status: number; body: any }
async function status(req: PromiseLike<Res>) {
  const res = await req
  return res.status
}
async function bodyOf(req: PromiseLike<Res>) {
  const res = await req
  return res.body
}

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const servers: HttpServer[] = []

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
  const arrived: Array<{ id: string; replaces?: string }> = []
  const broadcaster: InboxBroadcaster = {
    arrived: (_t, payload) => {
      arrived.push(payload)
    },
    changed: () => {},
  }
  manager.setBroadcaster(broadcaster)

  async function seed(target: NotifiableRef, n: number) {
    const ids: string[] = []
    for (let i = 0; i < n; i++) {
      ids.push((await manager.store(target, InboxMessage.make(`Item ${i}`).type('test')))!.id)
    }
    arrived.length = 0
    return ids
  }

  const request = supertest(httpServer)
  const api = {
    get: (url: string) => request.get(PREFIX + url).set('x-user-id', '1'),
    post: (url: string, body?: object) => {
      const r = request.post(PREFIX + url).set('x-user-id', '1')
      return body ? r.send(body) : r
    },
  }
  const titles = async (query = '') => {
    const res = await api.get(`/${query}`)
    return res.body.items.map((item: { title: string }) => item.title)
  }
  return { app, db, manager, seed, api, titles, arrived }
}

test.group('HTTP | snooze', (group) => {
  group.each.teardown(async () => {
    for (const s of servers.splice(0)) s.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if the route is missing, or does not write `until` and report it.
  test('POST /:id/snooze takes the item out of the inbox until the time', async ({ assert }) => {
    const { api, seed, titles } = await setup()
    const [item] = await seed(me, 2)
    const until = from(HOUR)

    const res = await api.post(`/${item}/snooze`, { until: until.toISOString() })

    assert.equal(res.status, 200)
    assert.deepEqual(res.body.change, {
      action: 'snooze',
      ids: [item],
      until: until.toISOString(),
    })
    assert.containsSubset(res.body.counts, { unread: 1, wakeAt: until.toISOString() })
    assert.notProperty(res.body.counts, 'due')
    assert.deepEqual(await titles(), ['Item 1'])
    assert.deepEqual(await titles('?filter=snoozed'), ['Item 0'])
    const item0 = await bodyOf(api.get(`/${item}`))
    assert.equal(item0.item.snoozedUntil, until.toISOString())
  })

  // Fails if a time in another offset is read as the server's local time.
  test('POST /:id/snooze reads an offset as that instant', async ({ assert }) => {
    const { api, seed } = await setup()
    const [item] = await seed(me, 1)
    const until = from(HOUR)
    const shifted = new Date(until.getTime() + 3 * HOUR).toISOString().replace('.000Z', '+03:00')

    const res = await api.post(`/${item}/snooze`, { until: shifted })

    assert.equal(res.body.change.until, until.toISOString())
  })

  // Fails if unsnooze is missing, or reports an item that was not snoozed.
  test('POST /:id/unsnooze puts it back', async ({ assert }) => {
    const { api, seed, titles, manager } = await setup()
    const [item, plain] = await seed(me, 2)
    await manager.snooze(me, [item], from(HOUR))

    const res = await api.post(`/${item}/unsnooze`)

    assert.deepEqual(res.body.change, { action: 'unsnooze', ids: [item] })
    assert.equal(res.body.counts.unread, 2)
    assert.notProperty(res.body.counts, 'wakeAt')
    assert.deepEqual(await titles(), ['Item 1', 'Item 0'])
    const again = await bodyOf(api.post(`/${plain}/unsnooze`))
    assert.deepEqual(again.change.ids, [])
  })

  // Fails if `until` skips the validator (a past time, no zone, missing).
  test('an invalid `until` is a 422', async ({ assert }) => {
    const { api, seed } = await setup()
    const [item] = await seed(me, 1)
    for (const until of [from(-5 * MINUTE).toISOString(), '2026-12-25T09:00:00', undefined]) {
      const res = await api.post(`/${item}/snooze`, until === undefined ? {} : { until })
      assert.equal(res.status, 422, String(until))
    }
    const tooFar = from(400 * 24 * HOUR).toISOString()
    assert.equal(await status(api.post(`/${item}/snooze`, { until: tooFar })), 422)
  })

  // Fails if the validator checks `until` before it is cut to the second:
  // a time just inside the minute of skew whose whole second is outside it
  // passes, and the manager's own check throws (a 500).
  test('an `until` whose whole second is past the minute of skew is a 422, never a 500', async ({
    assert,
  }) => {
    const { api, seed } = await setup()
    const [item] = await seed(me, 2)
    for (const route of ['single', 'batch'] as const) {
      // Wait for a moment where now - 59.7 s falls late in its second
      // (.700 to .900): the time is 300 ms inside the bound, its whole
      // second 400 ms or more outside it.
      while ((Date.now() + 300) % 1000 < 700 || (Date.now() + 300) % 1000 > 900) {
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      const until = new Date(Date.now() - 59_700).toISOString()
      const res =
        route === 'single'
          ? await api.post(`/${item}/snooze`, { until })
          : await api.post('/batch', { action: 'snooze', ids: [item], until })
      assert.equal(res.status, 422, route)
      assert.equal(res.body.errors?.[0]?.field, 'until', route)
    }
  })

  // Fails without the controller's safety net: a RangeError of the manager
  // (its clock read a moment after the validator's) would be a 500.
  test('a RangeError of the manager about `until` is a 422', async ({ assert }) => {
    const { api, seed, manager } = await setup()
    const [item] = await seed(me, 1)
    ;(manager as any).snooze = async () => {
      throw new RangeError('snooze: `until` is in the past')
    }
    const res = await api.post(`/${item}/snooze`, { until: from(HOUR).toISOString() })
    assert.equal(res.status, 422)
    assert.equal(res.body.errors[0].field, 'until')
  })

  // Fails if an id of someone else can be snoozed.
  test('another user item answers 404', async ({ assert }) => {
    const { api, seed } = await setup()
    const [theirs] = await seed(other, 1)
    const until = from(HOUR).toISOString()
    assert.equal(await status(api.post(`/${theirs}/snooze`, { until })), 404)
    assert.equal(await status(api.post(`/${theirs}/unsnooze`)), 404)
  })

  // Fails if the batch keeps its temporary 404, or drops `until`.
  test('the batch snoozes and unsnoozes', async ({ assert }) => {
    const { api, seed, manager } = await setup()
    const [first, second, third] = await seed(me, 3)
    await manager.snooze(me, [second], from(2 * HOUR))
    const until = from(HOUR).toISOString()

    const snoozed = await bodyOf(
      api.post('/batch', { action: 'snooze', ids: [first, second], until })
    )
    assert.deepEqual(snoozed.change, { action: 'snooze', ids: [first, second].sort(), until })
    const row = await InboxNotification.findOrFail(second)
    assert.equal(
      row.snoozedUntil!.toUTC().toISO({ suppressMilliseconds: true }),
      until.replace('.000Z', 'Z')
    )

    const woken = await bodyOf(
      api.post('/batch', { action: 'unsnooze', ids: [first, third], until: 'ignored' })
    )
    assert.deepEqual(woken.change, { action: 'unsnooze', ids: [first] })
    assert.equal(await status(api.post('/batch', { action: 'snooze', ids: [first] })), 422)
  })

  // Fails if the routes stay on with `actions.snooze: false`, or the
  // snoozed list stops falling back to all, or ended snoozes stop ending.
  test('with snoozing off: 404, filter=snoozed lists all, and snoozes still end', async ({
    assert,
  }) => {
    const { api, seed, manager, titles, arrived } = await setup({ actions: { snooze: false } })
    const [due, later] = await seed(me, 3)
    await manager.snooze(me, [due], from(-30_000))
    await manager.snooze(me, [later], from(HOUR))
    const until = from(HOUR).toISOString()

    assert.equal(await status(api.post(`/${later}/snooze`, { until })), 404)
    assert.equal(await status(api.post(`/${later}/unsnooze`)), 404)
    assert.equal(await status(api.post('/batch', { action: 'snooze', ids: [later], until })), 404)
    assert.equal(await status(api.post('/batch', { action: 'unsnooze', ids: [later] })), 404)

    const all = await titles()
    assert.deepEqual(await titles('?filter=snoozed'), all)
    // The due one came back as new, on top.
    assert.equal(all[0], 'Item 0')
    assert.lengthOf(arrived, 1)
    assert.equal(arrived[0].replaces, due)
  })

  // Fails if GET / reads the list before bringing ended snoozes back.
  test('GET / with an ended snooze already lists it back on top, counted', async ({ assert }) => {
    const { api, seed, manager, arrived } = await setup()
    const [item] = await seed(me, 3)
    await manager.mark(me, [item], 'read')
    await manager.snooze(me, [item], from(-30_000))

    const res = await api.get('/')

    assert.deepEqual(
      res.body.items.map((i: { title: string }) => i.title),
      ['Item 0', 'Item 2', 'Item 1']
    )
    assert.equal(res.body.items[0].id, arrived[0].id)
    assert.isNull(res.body.items[0].readAt)
    assert.isNull(res.body.items[0].snoozedUntil)
    assert.equal(res.body.counts.unread, 3)
    assert.notProperty(res.body.counts, 'due')
    assert.lengthOf(arrived, 1)
  })

  // Fails if GET /counts does not wake, or GET /:id returns the stale row.
  test('GET /counts and GET /:id wake first', async ({ assert }) => {
    const { api, seed, manager, arrived } = await setup()
    const [first, second] = await seed(me, 2)
    await manager.mark(me, [first, second], 'read')
    await manager.snooze(me, [first], from(-30_000))

    const counts = await bodyOf(api.get('/counts'))
    assert.equal(counts.counts.unread, 1)
    assert.lengthOf(arrived, 1)

    await manager.snooze(me, [second], from(-30_000))
    const moved = await bodyOf(api.get(`/${second}`))
    assert.lengthOf(arrived, 2)
    assert.equal(moved.item.id, arrived[1].id)
    assert.isNull(moved.item.readAt)
    assert.equal(moved.counts.unread, 2)
  })

  // Fails if `show` looks the id up only as it is now: the request that
  // wakes a row gives it a new id, and the client asked by the old one.
  test('GET /:id by the id a row had before the same request woke it answers the row', async ({
    assert,
  }) => {
    const { api, seed, manager, arrived } = await setup()
    const [item] = await seed(me, 2)
    await manager.mark(me, [item], 'read')
    await manager.snooze(me, [item], from(-30_000))

    const res = await api.get(`/${item}`)

    assert.equal(res.status, 200)
    assert.lengthOf(arrived, 1)
    assert.equal(res.body.item.id, arrived[0].id)
    assert.notEqual(res.body.item.id, item)
    assert.isNull(res.body.item.readAt)
    // An id no row ever had is still a 404.
    assert.equal(await status(api.get(`/${'0'.repeat(8)}-0000-7000-8000-${'0'.repeat(12)}`)), 404)
  })

  // Fails if a mutation's response reads the waking counts: "mark all
  // read" would mark a due row read and its own response bring it back
  // unread (with realtime off, the client would count a row it never got).
  test('a mutation response does not wake an ended snooze; the next GET does', async ({
    assert,
  }) => {
    const { api, seed, manager, arrived } = await setup()
    const [due] = await seed(me, 2)
    await manager.snooze(me, [due], from(-30_000))

    const res = await api.post('/read')

    assert.equal(res.status, 200)
    assert.equal(res.body.counts.unread, 0)
    assert.lengthOf(arrived, 0)
    const row = await InboxNotification.find(due)
    assert.isNotNull(row, 'the due row was moved to a new id')
    assert.isNotNull(row!.snoozedUntil)

    const counts = await bodyOf(api.get('/counts'))
    assert.lengthOf(arrived, 1)
    assert.equal(arrived[0].replaces, due)
    assert.equal(counts.counts.unread, 1)
  })

  // Fails if the shared prop reads its counts and latest ids without
  // waking, or lists snoozed ids among the latest.
  test('the shared prop wakes first and leaves snoozed items out', async ({ assert }) => {
    const { seed, manager, arrived } = await setup()
    const [due, later, plain] = await seed(me, 3)
    await manager.snooze(me, [due], from(-30_000))
    await manager.snooze(me, [later], from(HOUR))

    const prop: any = shareInbox(makeCtx('/')).inbox
    const value = await prop.value()

    assert.lengthOf(arrived, 1)
    assert.deepEqual(value.latestIds, [arrived[0].id, plain])
    assert.equal(value.counts.unread, 2)
    assert.isString(value.counts.wakeAt)
    assert.notProperty(value.counts, 'due')
  })

  // Fails if inbox.page() lists before bringing ended snoozes back.
  test('inbox.page() wakes first, and lists the Snoozed filter', async ({ assert }) => {
    const { seed, manager, arrived } = await setup()
    const [due, later] = await seed(me, 3)
    await manager.snooze(me, [due], from(-30_000))
    await manager.snooze(me, [later], from(HOUR))

    const ctx = makeCtx('/')
    const page: any = await (ctx as any).inertia.render('n', await manager.page(ctx))
    assert.lengthOf(arrived, 1)
    assert.deepEqual(
      page.props.notifications.data.map((item: { title: string }) => item.title),
      ['Item 0', 'Item 2']
    )

    const snoozedCtx = makeCtx('/?filter=snoozed')
    const props = await manager.page(snoozedCtx)
    const snoozed: any = await (snoozedCtx as any).inertia.render('n', props)
    assert.equal(props.filter, 'snoozed')
    assert.deepEqual(
      snoozed.props.notifications.data.map((item: { title: string }) => item.title),
      ['Item 1']
    )
  })

  // Fails if inbox.page() keeps `filter=snoozed` while snoozing is off.
  test('inbox.page() falls back to all with snoozing off', async ({ assert }) => {
    const { seed, manager } = await setup({ actions: { snooze: false } })
    const [later] = await seed(me, 2)
    await manager.snooze(me, [later], from(HOUR))

    const ctx = makeCtx('/?filter=snoozed')
    const props = await manager.page(ctx)
    const page: any = await (ctx as any).inertia.render('n', props)
    assert.equal(props.filter, 'all')
    assert.deepEqual(
      page.props.notifications.data.map((item: { title: string }) => item.title),
      ['Item 1']
    )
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

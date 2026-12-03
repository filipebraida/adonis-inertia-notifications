import { createServer, type Server as HttpServer } from 'node:http'
import { test } from '@japa/runner'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import supertest from 'supertest'
import { v7 } from 'uuid'

import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { InboxNotification } from '../../src/inbox/models/inbox_notification.js'
import type { InboxBroadcaster, InboxCounts, NotifiableRef } from '../../src/types.js'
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

async function setup(opts: { tenants?: boolean; middleware?: unknown[] } = {}) {
  const { app, db } = await setupApp()
  apps.push(app)
  const router = await app.container.make('router')
  router.notifications({ middleware: [fakeAuth, ...((opts.middleware ?? []) as any[])] })
  const server = await app.container.make('server')
  await server.boot()
  const httpServer = createServer(server.handle.bind(server))
  servers.push(httpServer)

  const manager = await app.container.make('inbox.manager')
  // The tenant of a request comes from a header (an app's subdomain, say).
  if (opts.tenants) manager.resolveContextUsing((ctx) => ctx.request.header('x-tenant') ?? null)
  const changed: Array<{ target: NotifiableRef; counts: InboxCounts; change: unknown }> = []
  const broadcaster: InboxBroadcaster = {
    arrived: () => {},
    changed: (target, payload) => {
      changed.push({ target, counts: payload.counts, change: payload.change })
    },
  }
  manager.setBroadcaster(broadcaster)
  const hooks = manager[INBOX_TEST_HOOKS]()
  const bump = (id: string) =>
    db.transaction(async (trx) => {
      const row = await InboxNotification.query({ client: trx }).where('id', id).firstOrFail()
      return hooks.bump(trx, row, {})
    })
  const request = supertest(httpServer)
  const get = (user: string, url: string, tenant?: string) => {
    const req = request.get(PREFIX + url).set('x-user-id', user)
    return tenant ? req.set('x-tenant', tenant) : req
  }
  return { manager, bump, get, changed, request }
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
    await manager.snooze(me, [row!.id], new Date(Date.now() - 30_000))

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

/**
 * Decision 10 of Stage 5: a link (a push, an e-mail) opens the item in
 * whichever tenant of its owner it is, while the request's current tenant
 * is another one. Still only the owner's (type and id).
 */
test.group('GET /:id/open across tenants', (group) => {
  group.each.teardown(async () => {
    for (const s of servers.splice(0)) s.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  const inAcme: NotifiableRef = { type: 'users', id: '1', tenantId: 'acme' }
  const inGlobex: NotifiableRef = { type: 'users', id: '1', tenantId: 'globex' }

  test("opens the owner's item of another tenant and marks it read there", async ({ assert }) => {
    const { manager, get } = await setup({ tenants: true })
    const row = await manager.store(inAcme, InboxMessage.make('Invoice').type('test').url('/inv/1'))

    const res = await get('1', `/${row!.id}/open`, 'globex')

    assert.equal(res.status, 302)
    assert.equal(res.headers.location, '/inv/1')
    assert.isNotNull((await manager.find(inAcme, row!.id))!.readAt)
  })

  test('also with no current tenant, and from a tenant to none', async ({ assert }) => {
    const { manager, get } = await setup({ tenants: true })
    const tenanted = await manager.store(inAcme, InboxMessage.make('A').type('test').url('/a'))
    const plain = await manager.store(me, InboxMessage.make('B').type('test').url('/b'))

    const fromNone = await get('1', `/${tenanted!.id}/open`)
    assert.equal(fromNone.headers.location, '/a')
    const fromAcme = await get('1', `/${plain!.id}/open`, 'acme')
    assert.equal(fromAcme.headers.location, '/b')
    assert.isNotNull((await manager.find(inAcme, tenanted!.id))!.readAt)
    assert.isNotNull((await manager.find(me, plain!.id))!.readAt)
  })

  test('follows an id the row had before it moved, in another tenant', async ({ assert }) => {
    const { manager, bump, get } = await setup({ tenants: true })
    const row = await manager.store(inAcme, InboxMessage.make('Invoice').type('test').url('/inv/1'))
    const moved = await bump(row!.id)

    const res = await get('1', `/${row!.id}/open`, 'globex')

    assert.equal(res.status, 302)
    assert.equal(res.headers.location, '/inv/1')
    assert.isNotNull((await manager.find(inAcme, moved.id))!.readAt)
  })

  test("wakes an ended snooze in the item's own tenant before marking it read", async ({
    assert,
  }) => {
    const { manager, get } = await setup({ tenants: true })
    const row = await manager.store(inAcme, InboxMessage.make('Invoice').type('test').url('/inv/1'))
    await manager.snooze(inAcme, [row!.id], new Date(Date.now() - 30_000))

    const res = await get('1', `/${row!.id}/open`, 'globex')
    assert.equal(res.status, 302)

    assert.equal(await manager.wake(inAcme), 0)
    const rows = await manager.query(inAcme)
    assert.lengthOf(rows, 1)
    assert.notEqual(rows[0].id, row!.id)
    assert.isNull(rows[0].snoozedUntil)
    assert.isNotNull(rows[0].readAt)
  })

  // The risk of decision 10: without the tenant filter, the owner filter
  // is all that keeps this from reading another user's rows.
  test("another owner's item, in any tenant, is not found", async ({ assert }) => {
    const { manager, bump, get } = await setup({ tenants: true })
    const sophie: NotifiableRef = { type: 'users', id: '2', tenantId: 'acme' }
    const hers = await manager.store(sophie, InboxMessage.make('Hers').type('test').url('/h'))
    const moved = await manager.store(sophie, InboxMessage.make('Moved').type('test').url('/m'))
    await bump(moved!.id)
    const admin: NotifiableRef = { type: 'admins', id: '1', tenantId: 'acme' }
    const admins = await manager.store(admin, InboxMessage.make('Admin').type('test').url('/a'))

    for (const tenant of ['acme', 'globex', undefined]) {
      for (const id of [hers!.id, moved!.id, admins!.id]) {
        const res = await get('1', `/${id}/open`, tenant)
        assert.equal(res.status, 404, `${id} ${tenant}`)
      }
    }
    assert.isNull((await manager.find(sophie, hers!.id))!.readAt)
    assert.isNull((await manager.find(admin, admins!.id))!.readAt)
  })

  test('an unknown id answers 404 from any tenant', async ({ assert }) => {
    const { get } = await setup({ tenants: true })
    const res = await get('1', `/${v7()}/open`, 'globex')
    assert.equal(res.status, 404)
  })

  // The read happens in the row's tenant: its tabs hear it with that
  // tenant's counts; nothing reaches the current tenant, and the redirect
  // carries no counts at all.
  test("announces the read to the item's own tenant only", async ({ assert }) => {
    const { manager, get, changed } = await setup({ tenants: true })
    const row = await manager.store(inAcme, InboxMessage.make('Invoice').type('test').url('/inv/1'))
    await manager.store(inAcme, InboxMessage.make('Other').type('test'))
    await manager.store(inGlobex, InboxMessage.make('Here').type('test'))
    await manager.store(inGlobex, InboxMessage.make('Here too').type('test'))
    await manager.store(inGlobex, InboxMessage.make('And here').type('test'))
    changed.length = 0

    const res = await get('1', `/${row!.id}/open`, 'globex')
    assert.equal(res.status, 302)
    assert.notInclude(JSON.stringify(res.body ?? {}), 'unread')

    assert.lengthOf(changed, 1)
    assert.deepEqual(changed[0].target, inAcme)
    assert.equal(changed[0].counts.unread, 1)
    assert.deepEqual(await manager.counts(inGlobex).then((c) => c.unread), 3)
  })

  // Fix round 1, M-1: the previous-id search looks in the current tenant
  // first, with the budget it always had, so an old link to a row of the
  // current tenant still resolves however many newer rows other tenants
  // have; only then in the owner's other tenants.
  test('a previous id of the current tenant resolves behind many newer rows of another', async ({
    assert,
  }) => {
    const { manager, bump, get } = await setup({ tenants: true })
    const row = await manager.store(inAcme, InboxMessage.make('Invoice').type('test').url('/inv/1'))
    const moved = await bump(row!.id)
    for (let i = 0; i < 205; i++) {
      await manager.store(inGlobex, InboxMessage.make(`Newer ${i}`).type('test'))
    }

    const res = await get('1', `/${row!.id}/open`, 'acme')

    assert.equal(res.status, 302)
    assert.equal(res.headers.location, '/inv/1')
    assert.isNotNull((await manager.find(inAcme, moved.id))!.readAt)
  }).timeout(60_000)
})

/**
 * A click on a push for an item the page does not have loaded makes the
 * page visit the `open` route with Inertia (an XHR with `X-Inertia`). An
 * XHR cannot follow a redirect to another origin, so that one answers with
 * Inertia's external location (409 + `X-Inertia-Location`), which makes
 * the client navigate the whole window. Everything else is redirected as
 * before: a same-origin link, and any request that is not Inertia's (a
 * link in an e-mail, the service worker's `openWindow`).
 */
test.group('GET /:id/open from an Inertia visit', (group) => {
  group.each.teardown(async () => {
    for (const s of servers.splice(0)) s.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  async function stored(manager: any, url: string) {
    const row = await manager.store(me, InboxMessage.make('Invoice').type('test').url(url))
    return row!.id as string
  }

  test('a link to another origin answers 409 with X-Inertia-Location', async ({ assert }) => {
    const { manager, get } = await setup()
    const id = await stored(manager, 'https://docs.example.org/invoices/7')
    const res = await get('1', `/${id}/open`).set('x-inertia', 'true')
    assert.equal(res.status, 409)
    assert.equal(res.headers['x-inertia-location'], 'https://docs.example.org/invoices/7')
    assert.isUndefined(res.headers.location)
    // Opened all the same.
    assert.isNotNull((await manager.find(me, id))!.readAt)
  })

  test("uses ctx.inertia.location() when the app's Inertia middleware ran", async ({ assert }) => {
    const calls: string[] = []
    const inertia = async (ctx: HttpContext, next: NextFn) => {
      ;(ctx as any).inertia = {
        location(url: string) {
          calls.push(url)
          ctx.response.header('X-Inertia-Location', url)
          ctx.response.status(409)
        },
      }
      return next()
    }
    const { manager, get } = await setup({ middleware: [inertia] })
    const id = await stored(manager, 'https://docs.example.org/invoices/7')
    const res = await get('1', `/${id}/open`).set('x-inertia', 'true')
    assert.equal(res.status, 409)
    assert.deepEqual(calls, ['https://docs.example.org/invoices/7'])
  })

  test('a same-origin link and a plain request are redirected as before', async ({ assert }) => {
    const { manager, get } = await setup()
    const path = await stored(manager, '/inv/1')
    const inertia = await get('1', `/${path}/open`).set('x-inertia', 'true')
    assert.equal(inertia.status, 302)
    assert.equal(inertia.headers.location, '/inv/1')

    // An absolute url on the request's own origin is the same origin.
    const own = await stored(manager, 'http://app.acme.test/inv/2')
    const same = await get('1', `/${own}/open`)
      .set('host', 'app.acme.test')
      .set('x-inertia', 'true')
    assert.equal(same.status, 302)
    assert.equal(same.headers.location, 'http://app.acme.test/inv/2')

    const external = await stored(manager, 'https://docs.example.org/invoices/7')
    const plain = await get('1', `/${external}/open`)
    assert.equal(plain.status, 302)
    assert.equal(plain.headers.location, 'https://docs.example.org/invoices/7')
    assert.isUndefined(plain.headers['x-inertia-location'])
  })

  test('an unsafe url goes to the safe fallback, Inertia or not', async ({ assert }) => {
    const { manager, get } = await setup()
    const id = await stored(manager, 'javascript:alert(1)')
    for (const res of [
      await get('1', `/${id}/open`).set('x-inertia', 'true'),
      await get('1', `/${id}/open`),
    ]) {
      assert.equal(res.status, 302)
      assert.equal(res.headers.location, '/')
      assert.isUndefined(res.headers['x-inertia-location'])
    }
  })
})

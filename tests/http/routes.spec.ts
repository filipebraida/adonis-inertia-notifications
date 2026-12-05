import { readFileSync } from 'node:fs'
import { createServer, type Server as HttpServer } from 'node:http'
import { test } from '@japa/runner'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import supertest from 'supertest'
import { v7 } from 'uuid'

import { TRANSMIT_UID_HEADER, routeUrl } from '../../index.js'
import { isSafeUrl, safeUrl, sanitizeUrl } from '../../src/http/safe_url.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { ToastAction } from '../../src/toast/toast_action.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'))

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const other: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const PREFIX = '/_notifications'

const CENTER: InboxConfig = {
  categories: { billing: { label: 'Billing' }, deploys: { label: 'Deploys' } },
  tabs: [{ key: 'production', label: 'Production', category: 'deploys', meta: { env: 'prod' } }],
}

/**
 * Stands in for @adonisjs/auth: the user id comes from a header, and no
 * header means a guest.
 */
async function fakeAuth(ctx: HttpContext, next: NextFn) {
  const id = ctx.request.header('x-user-id')
  ;(ctx as any).auth = { user: id ? { id: Number(id) } : null }
  if (ctx.request.header('x-auth-throws')) {
    // Not loaded yet, and the silent check blows up (an expired token whose
    // guard throws, a session store that is down).
    ;(ctx as any).auth = {
      user: undefined,
      check: async () => {
        throw new Error('guard failed')
      },
    }
  }
  return next()
}

type Res = { status: number; body: any; headers: Record<string, string> }

// Small readers, so assertions stay on one line without reaching into an
// awaited expression.
async function status(req: PromiseLike<Res>) {
  const res = await req
  return res.status
}
async function changeOf(req: PromiseLike<Res>) {
  const res = await req
  return res.body.change
}
async function locationOf(req: PromiseLike<Res>) {
  const res = await req
  return res.headers.location
}
async function readAtOf(row: PromiseLike<{ readAt: unknown } | null>) {
  const found = await row
  return found!.readAt
}

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const servers: HttpServer[] = []

/**
 * Boots an app, registers the routes through the macro (before the router
 * is committed) and serves it over a real HTTP server.
 */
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
  async function seed(target: NotifiableRef, n: number, build?: (m: InboxMessage) => void) {
    const ids: string[] = []
    for (let i = 0; i < n; i++) {
      const message = InboxMessage.make(`Item ${i}`).type('test')
      build?.(message)
      ids.push((await manager.store(target, message))!.id)
    }
    return ids
  }

  const request = supertest(httpServer)
  const as = (user: string | null) => ({
    get: (url: string) => {
      const r = request.get(PREFIX + url)
      return user ? r.set('x-user-id', user) : r
    },
    post: (url: string, body?: object) => {
      const r = request.post(PREFIX + url)
      if (user) r.set('x-user-id', user)
      return body ? r.send(body) : r
    },
  })

  return { app, db, manager, seed, router, api: as('1'), guest: as(null) }
}

test.group('HTTP routes', (group) => {
  group.each.teardown(async () => {
    for (const s of servers.splice(0)) s.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('GET / matches the list response shape', async ({ assert }) => {
    const { api, seed } = await setup(CENTER)
    await seed(me, 2, (m) => m.body('Body').url('/x').category('billing'))
    await seed(other, 1)

    const res = await api.get('/?per_page=1')
    assert.equal(res.status, 200)

    const expected = fixture('list_response.json')
    assert.sameMembers(Object.keys(res.body), Object.keys(expected))
    assert.lengthOf(res.body.items, 1)
    assert.sameMembers(Object.keys(res.body.items[0]), Object.keys(expected.items[0]))
    assert.sameMembers(Object.keys(res.body.counts), Object.keys(expected.counts))
    assert.isString(res.body.nextCursor)
    assert.containsSubset(res.body.counts, { unread: 2, unseen: 2 })
    assert.deepEqual(res.body.counts.categories, { billing: 2, deploys: 0 })
    assert.deepEqual(res.body.counts.tabs, { production: 0 })

    assert.deepEqual(res.body.items[0].tabs, [])
    const next = await api.get(`/?per_page=1&cursor=${res.body.nextCursor}`)
    assert.lengthOf(next.body.items, 1)
    assert.isNull(next.body.nextCursor)
  })

  test('GET / validates the query string', async ({ assert }) => {
    const { api } = await setup()
    assert.equal(await status(api.get('/?per_page=101')), 422)
    assert.equal(await status(api.get('/?per_page=0')), 422)
    assert.equal(await status(api.get('/?per_page=1.5')), 422)
    assert.equal(await status(api.get('/?cursor=nope')), 422)
    assert.equal(await status(api.get('/?filter=weird')), 422)
    const res = await api.get('/?per_page=101')
    assert.isArray(res.body.errors)
    assert.equal(res.body.errors[0].field, 'per_page')
  })

  test('GET / filters by tab and category, composed with filter', async ({ assert }) => {
    const { api, seed, manager } = await setup(CENTER)
    const [prodRead, prod] = await seed(me, 2, (m) => m.category('deploys').with({ env: 'prod' }))
    await seed(me, 1, (m) => m.category('deploys').with({ env: 'staging' }))
    const [bill] = await seed(me, 1, (m) => m.category('billing'))
    await seed(other, 1, (m) => m.category('deploys').with({ env: 'prod' }))
    await manager.mark(me, [prodRead], 'read')

    const ids = async (query: string) => {
      const res = await api.get(query)
      assert.equal(res.status, 200, query)
      return res.body.items.map((item: { id: string }) => item.id).sort()
    }
    assert.deepEqual(await ids('/?tab=production'), [prodRead, prod].sort())
    assert.deepEqual(await ids('/?tab=production&filter=unread'), [prod])
    assert.deepEqual(await ids('/?category=billing'), [bill])
    // Padded: trimmed, as the page (`askedScope`) reads a url's category.
    assert.deepEqual(await ids('/?category=%20billing%20'), [bill])
    assert.deepEqual(await ids('/?tab=production&category=billing'), [])

    const res = await api.get('/?tab=production')
    assert.deepEqual(res.body.counts.tabs, { production: 1 })
    // Every item names the tabs it matches, on the list and on show.
    const all = await api.get('/')
    const tabsById = Object.fromEntries(
      all.body.items.map((item: { id: string; tabs: string[] }) => [item.id, item.tabs])
    )
    assert.deepEqual(tabsById[prod], ['production'])
    assert.deepEqual(tabsById[bill], [])
    const shown = await api.get(`/${prod}`)
    assert.deepEqual(shown.body.item.tabs, ['production'])
    assert.deepEqual(res.body.counts.categories, { billing: 1, deploys: 2 })
  })

  test('GET / answers 422 for an unknown tab or category', async ({ assert }) => {
    const { api } = await setup(CENTER)
    assert.equal(await status(api.get('/?tab=nope')), 422)
    assert.equal(await status(api.get('/?category=nope')), 422)
    const res = await api.get('/?tab=nope')
    assert.equal(res.body.errors[0].field, 'tab')
  })

  test('without categories, category filters by what was stored and every tab is unknown', async ({
    assert,
  }) => {
    const { api, seed } = await setup()
    const [mine] = await seed(me, 1, (m) => m.category('anything'))
    await seed(me, 1)
    const res = await api.get('/?category=anything')
    assert.equal(res.status, 200)
    assert.deepEqual(
      res.body.items.map((item: { id: string }) => item.id),
      [mine]
    )
    assert.notProperty(res.body.counts, 'categories')
    assert.notProperty(res.body.counts, 'tabs')
    assert.equal(await status(api.get('/?tab=production')), 422)
  })

  test('batch answers 404 when selection is turned off', async ({ assert }) => {
    const { api, seed } = await setup({ selectable: false })
    const [id] = await seed(me, 1)
    assert.equal(await status(api.post('/batch', { action: 'read', ids: [id] })), 404)
    // Single item actions stay available.
    assert.equal(await status(api.post(`/${id}/read`)), 200)
  })

  test('GET /counts and GET /:id', async ({ assert }) => {
    const { api, seed } = await setup()
    const [id] = await seed(me, 1)

    const counts = await api.get('/counts')
    assert.containsSubset(counts.body, { counts: { unread: 1, unseen: 1 } })

    const show = await api.get(`/${id}`)
    assert.equal(show.status, 200)
    assert.equal(show.body.item.id, id)
    assert.containsSubset(show.body.counts, { unread: 1, unseen: 1 })
  })

  test('a guest gets 401', async ({ assert }) => {
    const { guest, seed } = await setup()
    const [id] = await seed(me, 1)
    assert.equal(await status(guest.get('/')), 401)
    assert.equal(await status(guest.get('/counts')), 401)
    assert.equal(await status(guest.post(`/${id}/read`)), 401)
    assert.equal(await status(guest.get(`/${id}/open`)), 401)
  })

  test('a failing silent auth check answers 401, not 500', async ({ assert }) => {
    const { guest } = await setup()
    assert.equal(await status(guest.get('/').set('x-auth-throws', '1')), 401)
    assert.equal(await status(guest.get('/counts').set('x-auth-throws', '1')), 401)
  })

  test('items of another user answer 404', async ({ assert }) => {
    const { api, seed, manager } = await setup()
    const [foreign] = await seed(other, 1)

    assert.equal(await status(api.get(`/${foreign}`)), 404)
    assert.equal(await status(api.post(`/${foreign}/read`)), 404)
    assert.equal(await status(api.post(`/${foreign}/delete`)), 404)
    assert.equal(await status(api.post(`/${foreign}/complete`, { action: 0 })), 404)
    assert.equal(await status(api.get(`/${foreign}/open`)), 404)

    const row = await manager.find(other, foreign)
    assert.isNull(row!.readAt)
    assert.isNull(row!.result)
  })

  test('items of another tenant answer 404', async ({ assert }) => {
    const { api, seed } = await setup()
    const [inOrg] = await seed({ ...me, tenantId: 'org-9' }, 1)
    assert.equal(await status(api.get(`/${inOrg}`)), 404)
    assert.equal(await status(api.post(`/${inOrg}/read`)), 404)
  })

  test('an id that is not a UUID answers 404', async ({ assert }) => {
    const { api } = await setup()
    assert.equal(await status(api.get('/not-a-uuid')), 404)
    assert.equal(await status(api.post('/not-a-uuid/read')), 404)
  })

  test('POST /:id/<action> changes the item and reports the change', async ({ assert }) => {
    const { api, seed, manager } = await setup()
    const [id] = await seed(me, 1)

    const read = await api.post(`/${id}/read`)
    assert.equal(read.status, 200)
    assert.containsSubset(read.body, {
      change: { action: 'read', ids: [id] },
      counts: { unread: 0, unseen: 0 },
    })

    // Already read: still the user's item, so 200 with nothing changed.
    const again = await api.post(`/${id}/read`)
    assert.equal(again.status, 200)
    assert.deepEqual(again.body.change, { action: 'read', ids: [] })

    assert.deepEqual(await changeOf(api.post(`/${id}/unread`)), { action: 'unread', ids: [id] })
    assert.deepEqual(await changeOf(api.post(`/${id}/archive`)), {
      action: 'archive',
      ids: [id],
    })
    assert.deepEqual(await changeOf(api.post(`/${id}/unarchive`)), {
      action: 'unarchive',
      ids: [id],
    })
    assert.deepEqual(await changeOf(api.post(`/${id}/delete`)), { action: 'delete', ids: [id] })
    assert.isNull(await manager.find(me, id))
  })

  test('POST /:id/complete stores the result of an action that declares one', async ({
    assert,
  }) => {
    const { api, seed, manager } = await setup()
    const [id] = await seed(me, 1, (m) =>
      m
        .action(ToastAction.make('Open').url('/x'))
        .action(ToastAction.make('Accept').post('/accept').result('Accepted'))
    )

    // A client message is not taken: the text is the action's.
    const res = await api.post(`/${id}/complete`, { action: 1, message: 'Hacked' })
    assert.equal(res.status, 200)
    assert.containsSubset(res.body, {
      change: { action: 'complete', ids: [id] },
      counts: { unread: 0, unseen: 0 },
    })
    const row = await manager.find(me, id)
    assert.deepInclude(row!.result!, { action: 1, message: null })
    const shown = await api.get(`/${id}`)
    assert.equal(shown.body.item.result.message, 'Accepted')
  })

  test('POST /:id/complete answers 422 without an action that declares a result', async ({
    assert,
  }) => {
    const { api, seed, manager } = await setup()
    const [id] = await seed(me, 1, (m) =>
      m
        .action(ToastAction.make('Open').url('/x'))
        .action(ToastAction.make('Accept').post('/accept').result('Accepted'))
    )
    const [bare] = await seed(me, 1)
    // Out of range, an action without a result, no action at all, a bad index.
    for (const body of [{ action: 2 }, { action: 0 }, {}, { action: null }, { action: 'x' }]) {
      assert.equal(await status(api.post(`/${id}/complete`, body)), 422, JSON.stringify(body))
    }
    assert.equal(await status(api.post(`/${bare}/complete`, { action: 0 })), 422)
    assert.isNull((await manager.find(me, id))!.result)
    assert.isNull((await manager.find(me, id))!.readAt)
  })

  test("POST /:id/complete with an action index reads back that action's result", async ({
    assert,
  }) => {
    const { api, seed, manager } = await setup()
    const [id] = await seed(me, 1, (m) =>
      m.action(
        ToastAction.make('Approve')
          .post('/expenses/9/approve')
          .result('Approved by {by}', { by: 'Ana' })
      )
    )
    const res = await api.post(`/${id}/complete`, { action: 0 })
    assert.equal(res.status, 200)
    // Stored by index: the text is the action's, resolved when read.
    const row = await manager.find(me, id)
    assert.deepInclude(row!.result!, { action: 0, message: null })
    const shown = await api.get(`/${id}`)
    assert.deepInclude(shown.body.item.result, { action: 0, message: 'Approved by Ana' })
    const listed = await api.get('/')
    assert.equal(listed.body.items[0].result.message, 'Approved by Ana')
  })

  test('the X-Transmit-Uid header is passed on as exceptUid', async ({ assert }) => {
    const { api, seed, manager } = await setup()
    const excepts: Array<string | undefined> = []
    manager.setBroadcaster({
      arrived: () => {},
      changed: (_t, _p, except) => {
        excepts.push(except)
      },
    })
    const [id] = await seed(me, 1)

    assert.equal(TRANSMIT_UID_HEADER, 'x-transmit-uid')
    await api.post(`/${id}/read`).set(TRANSMIT_UID_HEADER, 'tab-1')
    assert.deepEqual(excepts, ['tab-1'])
  })

  test('bulk routes report the affected ids', async ({ assert }) => {
    const { api, seed } = await setup()
    const ids = await seed(me, 3, (m) => m.category('billing'))
    const [plain] = await seed(me, 1)
    const [foreign] = await seed(other, 1)

    const seen = await api.post('/seen', { category: 'billing' })
    assert.equal(seen.status, 200)
    assert.deepEqual(seen.body.change, { action: 'seen', ids })

    const read = await api.post('/read', { before: ids[1] })
    assert.containsSubset(read.body, {
      change: { action: 'read', ids: ids.slice(0, 2) },
      counts: { unread: 2, unseen: 1 },
    })

    const archive = await api.post('/archive')
    assert.deepEqual(archive.body.change, {
      action: 'archive',
      ids: [ids[0], ids[1], ids[2], plain],
    })
    assert.notInclude(archive.body.change.ids, foreign)

    assert.equal(await status(api.post('/read', { before: 'nope' })), 422)
  })

  test('bulk routes validate category like the list route', async ({ assert }) => {
    const { api, seed } = await setup(CENTER)
    const ids = await seed(me, 2, (m) => m.category('billing'))
    for (const path of ['/read', '/seen', '/archive']) {
      assert.equal(await status(api.post(path, { category: 'nope' })), 422, path)
    }
    const read = await api.post('/read', { category: 'billing' })
    assert.equal(read.status, 200)
    assert.deepEqual(read.body.change, { action: 'read', ids })
  })

  test('bulk routes take a tab, validated like the list route', async ({ assert }) => {
    const { api, seed } = await setup(CENTER)
    const [prod] = await seed(me, 1, (m) => m.category('deploys').with({ env: 'prod' }))
    const [bill] = await seed(me, 1, (m) => m.category('billing'))
    const [foreign] = await seed(other, 1, (m) => m.category('deploys').with({ env: 'prod' }))
    for (const path of ['/read', '/seen', '/archive']) {
      assert.equal(await status(api.post(path, { tab: 'nope' })), 422, path)
    }
    const read = await api.post('/read', { tab: 'production' })
    assert.deepEqual(read.body.change, { action: 'read', ids: [prod] })
    assert.notInclude(read.body.change.ids, bill)
    assert.notInclude(read.body.change.ids, foreign)
    const none = await api.post('/archive', { tab: 'production', category: 'billing' })
    assert.deepEqual(none.body.change, { action: 'archive', ids: [] })
  })

  test('without categories, bulk routes take any category', async ({ assert }) => {
    const { api, seed } = await setup()
    const ids = await seed(me, 1, (m) => m.category('anything'))
    const read = await api.post('/read', { category: 'anything' })
    assert.deepEqual(read.body.change, { action: 'read', ids })
  })

  test('POST /seen/items marks the given ids seen, even without selection', async ({ assert }) => {
    const { api, seed, manager } = await setup({ selectable: false })
    const changed: Array<{ ids: string[]; except?: string }> = []
    manager.setBroadcaster({
      arrived: () => {},
      changed: (_t, { change }, except) => {
        changed.push({ ids: change.ids, except })
      },
    })
    const mine = await seed(me, 3)
    const [foreign] = await seed(other, 1)
    const [inOrg] = await seed({ type: 'users', id: '1', tenantId: 'org-9' }, 1)

    const res = await api
      .post('/seen/items', { ids: [mine[0], mine[2], foreign, inOrg] })
      .set(TRANSMIT_UID_HEADER, 'tab-1')
    assert.equal(res.status, 200)
    assert.deepEqual(res.body.change, { action: 'seen', ids: [mine[0], mine[2]] })
    assert.containsSubset(res.body.counts, { unread: 3, unseen: 1 })
    assert.deepEqual(changed, [{ ids: [mine[0], mine[2]], except: 'tab-1' }])
    assert.isNull((await manager.find(other, foreign))!.seenAt)
    assert.isNull(
      (await manager.find({ type: 'users', id: '1', tenantId: 'org-9' }, inOrg))!.seenAt
    )

    const tooMany = Array.from({ length: 101 }, () => v7())
    assert.equal(await status(api.post('/seen/items', { ids: tooMany })), 422)
    assert.equal(await status(api.post('/seen/items', { ids: [] })), 422)
    assert.equal(await status(api.post('/seen/items', { ids: ['nope'] })), 422)
  })

  test('POST /seen/items sets seen_at only where it was null and leaves read_at alone', async ({
    assert,
  }) => {
    const { api, seed, manager } = await setup()
    const [fresh, alreadySeen, read] = await seed(me, 3)
    await manager.mark(me, [alreadySeen], 'seen')
    await manager.mark(me, [read], 'read')
    const before = await manager.find(me, alreadySeen)
    const readBefore = await manager.find(me, read)

    const res = await api.post('/seen/items', { ids: [fresh, alreadySeen, read] })
    assert.deepEqual(res.body.change, { action: 'seen', ids: [fresh] })

    const freshRow = await manager.find(me, fresh)
    assert.isNotNull(freshRow!.seenAt)
    assert.isNull(freshRow!.readAt)
    const seenRow = await manager.find(me, alreadySeen)
    assert.equal(seenRow!.seenAt!.toMillis(), before!.seenAt!.toMillis())
    assert.isNull(seenRow!.readAt)
    const readRow = await manager.find(me, read)
    assert.equal(readRow!.readAt!.toMillis(), readBefore!.readAt!.toMillis())
  })

  test('batch ignores ids of other users', async ({ assert }) => {
    const { api, seed, manager } = await setup()
    const mine = await seed(me, 2)
    const [foreign] = await seed(other, 1)

    const res = await api.post('/batch', { action: 'read', ids: [...mine, foreign] })
    assert.equal(res.status, 200)
    assert.deepEqual(res.body.change, { action: 'read', ids: mine })
    assert.isNull(await readAtOf(manager.find(other, foreign)))
  })

  test('batch validates action and ids', async ({ assert }) => {
    const { api } = await setup()
    const tooMany = Array.from({ length: 101 }, () => v7())
    assert.equal(await status(api.post('/batch', { action: 'read', ids: tooMany })), 422)
    assert.equal(await status(api.post('/batch', { action: 'read', ids: [] })), 422)
    assert.equal(await status(api.post('/batch', { action: 'read', ids: ['nope'] })), 422)
    assert.equal(await status(api.post('/batch', { action: 'seen', ids: [v7()] })), 422)
    assert.equal(await status(api.post('/batch', { action: 'read', ids: [v7()] })), 200)
  })

  test('disabled actions answer 404', async ({ assert }) => {
    const { api, seed, manager } = await setup({
      actions: { delete: false, unread: false, archive: false, complete: false },
    })
    const [id] = await seed(me, 1)

    assert.equal(await status(api.post(`/${id}/delete`)), 404)
    assert.equal(await status(api.post(`/${id}/unread`)), 404)
    assert.equal(await status(api.post(`/${id}/archive`)), 404)
    assert.equal(await status(api.post(`/${id}/unarchive`)), 404)
    assert.equal(await status(api.post(`/${id}/complete`)), 404)
    assert.equal(await status(api.post('/archive')), 404)
    assert.equal(await status(api.post('/batch', { action: 'delete', ids: [id] })), 404)
    assert.equal(await status(api.post('/batch', { action: 'archive', ids: [id] })), 404)
    assert.isNotNull(await manager.find(me, id))

    // Read is always available.
    assert.equal(await status(api.post(`/${id}/read`)), 200)
    assert.equal(await status(api.post('/batch', { action: 'read', ids: [id] })), 200)
  })

  test('GET /:id/open marks read and redirects to a safe url', async ({ assert }) => {
    const { api, seed, manager } = await setup()
    const [safe] = await seed(me, 1, (m) => m.url('/invoices/1'))
    const [script] = await seed(me, 1, (m) => m.url('javascript:alert(1)'))
    const [evil] = await seed(me, 1, (m) => m.url('//evil.com'))
    const [none] = await seed(me, 1)

    const res = await api.get(`/${safe}/open`)
    assert.equal(res.status, 302)
    assert.equal(res.headers.location, '/invoices/1')
    assert.isNotNull(await readAtOf(manager.find(me, safe)))

    assert.equal(await locationOf(api.get(`/${script}/open`)), '/')
    assert.equal(await locationOf(api.get(`/${evil}/open`)), '/')
    assert.equal(await locationOf(api.get(`/${none}/open`)), '/')

    // Already read: still redirects.
    assert.equal(await locationOf(api.get(`/${safe}/open`)), '/invoices/1')
  })

  test('a custom notifiable resolver decides whose inbox is served', async ({ assert }) => {
    const { api, seed, manager } = await setup()
    const admin: NotifiableRef = { type: 'admins', id: '5', tenantId: null }
    await seed(me, 2)
    const [adminItem] = await seed(admin, 1)

    manager.resolveNotifiableUsing(() => ({ type: 'admins', id: 5 }))
    const res = await api.get('/')
    assert.equal(res.status, 200)
    assert.deepEqual(
      res.body.items.map((item: { id: string }) => item.id),
      [adminItem]
    )

    manager.resolveNotifiableUsing(() => null)
    assert.equal(await status(api.get('/')), 401)
  })

  test('routes are named and the prefix can be changed', async ({ assert }) => {
    const { app } = await setupApp()
    apps.push(app)
    const router = await app.container.make('router')
    router.notifications({ prefix: '/inbox' })
    router.commit()
    assert.equal(router.makeUrl('inbox.index'), '/inbox')
    assert.equal(router.makeUrl('inbox.read', { id: 'abc' }), '/inbox/abc/read')
    assert.equal(router.makeUrl('inbox.read_all'), '/inbox/read')
    assert.equal(router.makeUrl('inbox.seen_items'), '/inbox/seen/items')
  })

  test('the default names leave notifications.* to the app', async ({ assert }) => {
    const { app } = await setupApp()
    apps.push(app)
    const router = await app.container.make('router')
    router.get('/notifications', () => 'page').as('notifications.index')
    router.notifications()
    router.commit()
    assert.equal(router.makeUrl('notifications.index'), '/notifications')
    assert.equal(router.makeUrl('inbox.index'), '/_notifications')
  })

  test('a name clash with an app route fails at commit', async ({ assert }) => {
    const { app } = await setupApp()
    apps.push(app)
    const router = await app.container.make('router')
    router.get('/inbox', () => 'page').as('inbox.index')
    router.notifications()
    assert.throws(() => router.commit(), /already exists/)
  })

  test('toRoute works in a process that never served a request', async ({ assert }) => {
    // Only the HTTP server commits the routes. A command or a worker boots
    // the app and sends without it, and the url builder knows no route yet.
    const { app } = await setupApp()
    apps.push(app)
    const router = await app.container.make('router')
    router.get('/invoices/:id', () => 'page').as('invoices.show')
    const data = InboxMessage.make('Paid').toRoute('invoices.show', { id: 7 }).toData()
    assert.equal(data.url, '/invoices/7')
    // The server committing afterwards (a send during boot) must not fail.
    assert.doesNotThrow(() => router.commit())
  })

  test('toRoute resolves a route name into the stored url', async ({ assert }) => {
    const { app } = await setupApp()
    apps.push(app)
    const router = await app.container.make('router')
    router.get('/invoices/:id', () => 'page').as('invoices.show')
    router.commit()
    const data = InboxMessage.make('Paid')
      .toRoute('invoices.show', { id: 7 })
      .action(ToastAction.make('Open').toRoute('invoices.show', [7], { qs: { tab: 'pdf' } }))
      .toData()
    assert.equal(data.url, '/invoices/7')
    assert.equal(data.actions[0].url, '/invoices/7?tab=pdf')
    assert.equal(data.actions[0].method, 'get')
  })

  test('routeUrl gives the url of a named route, for any action method', async ({ assert }) => {
    // Fails if the package does not export the helper, or if it only works
    // once the HTTP server committed the routes (a command or a worker).
    const { app } = await setupApp()
    apps.push(app)
    const router = await app.container.make('router')
    router.post('/invoices/:id/receipt', () => 'sent').as('invoices.receipt')
    assert.equal(routeUrl('invoices.receipt', { id: 7 }), '/invoices/7/receipt')
    assert.equal(
      routeUrl('invoices.receipt', [7], { qs: { copy: 1 } }),
      '/invoices/7/receipt?copy=1'
    )
    const data = InboxMessage.make('Paid')
      .action(ToastAction.make('Send receipt').post(routeUrl('invoices.receipt', { id: 7 })))
      .toData()
    assert.equal(data.actions[0].url, '/invoices/7/receipt')
    assert.equal(data.actions[0].method, 'post')
  })

  test('the route names can be changed so they do not clash with the app', async ({ assert }) => {
    const { app } = await setupApp()
    apps.push(app)
    const router = await app.container.make('router')
    router.get('/inbox', () => 'page').as('inbox.index')
    router.notifications({ as: 'notifications' })
    router.commit()
    assert.equal(router.makeUrl('inbox.index'), '/inbox')
    assert.equal(router.makeUrl('notifications.index'), '/_notifications')
    assert.equal(router.makeUrl('notifications.read', { id: 'abc' }), '/_notifications/abc/read')
  })
})

test.group('safeUrl', () => {
  test('keeps relative paths and http(s) urls', ({ assert }) => {
    assert.equal(safeUrl('/invoices/1'), '/invoices/1')
    assert.equal(safeUrl('/'), '/')
    assert.equal(safeUrl('https://example.com/a'), 'https://example.com/a')
    assert.equal(safeUrl('HTTP://example.com'), 'HTTP://example.com')
  })

  test('anything else becomes /', ({ assert }) => {
    assert.equal(safeUrl(null), '/')
    assert.equal(safeUrl(''), '/')
    assert.equal(safeUrl('//evil.com'), '/')
    assert.equal(safeUrl('/\\evil.com'), '/')
    assert.equal(safeUrl('/\t/evil.com'), '/')
    assert.equal(safeUrl('javascript:alert(1)'), '/')
    assert.equal(safeUrl(' javascript:alert(1)'), '/')
    assert.equal(safeUrl('data:text/html,x'), '/')
    assert.equal(safeUrl('invoices/1'), '/')
    assert.equal(safeUrl('JaVaScRiPt:alert(1)'), '/')
    assert.equal(safeUrl('\\\\evil.com'), '/')
    assert.equal(safeUrl('/a\nb'), '/')
  })

  test('mailto and tel are fine links but not redirect targets', ({ assert }) => {
    assert.equal(sanitizeUrl('mailto:a@b.c'), 'mailto:a@b.c')
    assert.equal(sanitizeUrl('tel:+1'), 'tel:+1')
    assert.isNull(sanitizeUrl('javascript:x'))
    // A redirect to mailto: would leave the browser on a blank response.
    assert.equal(safeUrl('mailto:a@b.c'), '/')
    assert.equal(safeUrl('tel:+1'), '/')
  })

  test('isSafeUrl follows the same rule', ({ assert }) => {
    for (const url of ['/x', '/', 'https://x.y', 'http://x.y/a?b=1']) {
      assert.isTrue(isSafeUrl(url), url)
    }
    for (const url of [
      null,
      '',
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      'data:text/html,x',
      '//evil.com',
      '\\\\evil.com',
      '/\\evil.com',
      '/a\nb',
      'invoices/1',
    ]) {
      assert.isFalse(isSafeUrl(url), String(url))
    }
  })
})

test.group('HTTP routes | bulk changes stay in their scope and their inbox', (group) => {
  group.each.teardown(async () => {
    for (const s of servers.splice(0)) s.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  const inOrg: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-9' }
  const prod = (m: InboxMessage) => m.category('deploys').with({ env: 'prod' })

  for (const [path, action, column] of [
    ['/read', 'read', 'readAt'],
    ['/seen', 'seen', 'seenAt'],
    ['/archive', 'archive', 'archivedAt'],
  ] as const) {
    test(`POST ${path} with a tab or a category never reaches another user or tenant`, async ({
      assert,
    }) => {
      const { api, seed, manager } = await setup(CENTER)
      const [mineProd] = await seed(me, 1, prod)
      const [mineBill] = await seed(me, 1, (m) => m.category('billing'))
      const [theirProd] = await seed(other, 1, prod)
      const [theirBill] = await seed(other, 1, (m) => m.category('billing'))
      const [orgProd] = await seed(inOrg, 1, prod)
      const [orgBill] = await seed(inOrg, 1, (m) => m.category('billing'))

      const byTab = await api.post(path, { tab: 'production' })
      assert.deepEqual(byTab.body.change, { action, ids: [mineProd] })
      const byCategory = await api.post(path, { category: 'billing' })
      assert.deepEqual(byCategory.body.change, { action, ids: [mineBill] })

      for (const [owner, id] of [
        [other, theirProd],
        [other, theirBill],
        [inOrg, orgProd],
        [inOrg, orgBill],
      ] as const) {
        assert.isNull((await manager.find(owner, id))![column], `${owner.id}/${owner.tenantId}`)
      }
      for (const id of [mineProd, mineBill]) {
        assert.isNotNull((await manager.find(me, id))![column])
      }
    })
  }

  test('POST /archive with onlyRead archives the read items alone', async ({ assert }) => {
    const { api, seed, manager } = await setup()
    const [read, unread, alsoRead] = await seed(me, 3)
    const [theirRead] = await seed(other, 1)
    const [orgRead] = await seed(inOrg, 1)
    await manager.mark(me, [read, alsoRead], 'read')
    await manager.mark(other, [theirRead], 'read')
    await manager.mark(inOrg, [orgRead], 'read')

    const res = await api.post('/archive', { onlyRead: true })
    assert.equal(res.status, 200)
    assert.deepEqual(res.body.change, { action: 'archive', ids: [read, alsoRead] })
    assert.containsSubset(res.body.counts, { unread: 1 })
    assert.isNull((await manager.find(me, unread))!.archivedAt)
    assert.isNull((await manager.find(other, theirRead))!.archivedAt)
    assert.isNull((await manager.find(inOrg, orgRead))!.archivedAt)

    // Off (or left out), every item goes, as before.
    const all = await api.post('/archive', { onlyRead: false })
    assert.deepEqual(all.body.change, { action: 'archive', ids: [unread] })
    assert.equal(await status(api.post('/archive', { onlyRead: 'yes' })), 422)
  })

  test('POST /archive with onlyRead composes with before, tab and category', async ({ assert }) => {
    const { api, seed, manager } = await setup(CENTER)
    const [oldProd, newProd] = await seed(me, 2, prod)
    const [bill] = await seed(me, 1, (m) => m.category('billing'))
    const [staging] = await seed(me, 1, (m) => m.category('deploys').with({ env: 'staging' }))
    await manager.mark(me, [oldProd, newProd, bill, staging], 'read')
    const [unreadProd] = await seed(me, 1, prod)

    const bounded = await api.post('/archive', {
      onlyRead: true,
      tab: 'production',
      before: oldProd,
    })
    assert.deepEqual(bounded.body.change, { action: 'archive', ids: [oldProd] })
    const tab = await api.post('/archive', { onlyRead: true, tab: 'production' })
    assert.deepEqual(tab.body.change, { action: 'archive', ids: [newProd] })
    const category = await api.post('/archive', { onlyRead: true, category: 'billing' })
    assert.deepEqual(category.body.change, { action: 'archive', ids: [bill] })
    for (const id of [staging, unreadProd]) {
      assert.isNull((await manager.find(me, id))!.archivedAt)
    }
  })

  test('onlyRead means nothing to /read and /seen', async ({ assert }) => {
    const { api, seed } = await setup()
    const ids = await seed(me, 2)
    const read = await api.post('/read', { onlyRead: true })
    assert.deepEqual(read.body.change, { action: 'read', ids })
  })

  test('POST /seen/items with only ids of other users and tenants changes nothing', async ({
    assert,
  }) => {
    const { api, seed, manager } = await setup()
    const broadcasts: string[][] = []
    manager.setBroadcaster({
      arrived: () => {},
      changed: (_t, { change }) => {
        broadcasts.push(change.ids)
      },
    })
    const [theirs] = await seed(other, 1)
    const [orgs] = await seed(inOrg, 1)

    const res = await api.post('/seen/items', { ids: [theirs, orgs] })
    assert.equal(res.status, 200)
    assert.deepEqual(res.body.change, { action: 'seen', ids: [] })
    assert.containsSubset(res.body.counts, { unread: 0, unseen: 0 })
    assert.deepEqual(broadcasts, [])
    assert.isNull((await manager.find(other, theirs))!.seenAt)
    assert.isNull((await manager.find(inOrg, orgs))!.seenAt)
  })
})

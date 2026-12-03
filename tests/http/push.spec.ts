import { readFile } from 'node:fs/promises'
import { createServer, type Server as HttpServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { test } from '@japa/runner'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import supertest from 'supertest'

import { generateVapidKeys } from '../../src/push/keys.js'
import { PUSH_DEVICE_COOKIE, endpointHash } from '../../src/push/push_manager.js'
import type { InboxConfig, NotifiableRef, PushSubscribeRequest } from '../../src/types.js'
import { BASE_URL, setupApp, teardownApp } from '../helpers.js'
import { fakePush } from '../../src/testing/main.js'

/**
 * The push routes, after the reference's `REF/tests/PushSubscriptionTest.php:64-561`
 * and `PushWorkerRouteTest.php:28-84`. Unlike the reference, `POST
 * /push/release` (decision 13 of Stage 5) removes an endpoint whoever owns
 * it, `DELETE /push/devices/:id` answers the list as it now is, and the
 * worker is served at `{prefix}/push/worker.js`, outside the routes'
 * middleware (decision 11).
 */

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const sophie: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const PREFIX = '/_notifications'
const ORIGIN = 'https://app.acme.test'
const CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const WORKER_FILE = new URL('src/push/worker.js', BASE_URL)

async function fakeAuth(ctx: HttpContext, next: NextFn) {
  const id = ctx.request.header('x-user-id')
  ;(ctx as any).auth = { user: id ? { id: Number(id) } : null }
  return next()
}

/** A middleware no browser passes, like the reference's `signed`. */
async function refuseAll(ctx: HttpContext) {
  return ctx.response.status(403).send({ message: 'Refused' })
}

function browser(overrides: Partial<PushSubscribeRequest> = {}): PushSubscribeRequest {
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${randomBytes(8).toString('hex')}`,
    expirationTime: null,
    keys: {
      p256dh: generateVapidKeys().publicKey,
      auth: randomBytes(16).toString('base64url'),
    },
    ...overrides,
  }
}

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const servers: HttpServer[] = []

const PUSH = () => ({ push: { ...generateVapidKeys(), subject: 'mailto:ops@acme.test' } })

async function setup(inbox: InboxConfig = PUSH(), opts: { middleware?: unknown[] } = {}) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const router = await app.container.make('router')
  router.notifications({ middleware: (opts.middleware ?? [fakeAuth]) as any })
  const server = await app.container.make('server')
  server.use([() => import('@adonisjs/core/bodyparser_middleware')])
  await server.boot()
  const httpServer = createServer(server.handle.bind(server))
  servers.push(httpServer)
  const manager = await app.container.make('inbox.manager')
  const request = supertest(httpServer)
  const as = (user: string | null, cookie?: string) => {
    const withHeaders = (req: supertest.Test) => {
      if (user) req.set('x-user-id', user)
      if (cookie) req.set('cookie', cookie)
      return req
    }
    return {
      post: (url: string, body: object = {}) =>
        withHeaders(request.post(PREFIX + url))
          .set('origin', ORIGIN)
          .set('user-agent', CHROME)
          .send(body),
      get: (url: string) => withHeaders(request.get(PREFIX + url)),
      delete: (url: string) => withHeaders(request.delete(PREFIX + url)),
    }
  }
  const rows = () => db.from('inbox_push_subscriptions').select('*')
  return { app, db, manager, push: manager.push, request, as, rows, router }
}

/** The device cookie a response set, as a `Cookie` header value, and its attributes. */
function deviceCookie(res: { headers: Record<string, unknown> }) {
  const raw = ([] as string[]).concat((res.headers['set-cookie'] as string[]) ?? [])
  const line = raw.find((entry) => entry.startsWith(`${PUSH_DEVICE_COOKIE}=`))
  if (!line) return null
  const [pair, ...attributes] = line.split(';').map((part) => part.trim())
  return { header: pair, value: pair.slice(PUSH_DEVICE_COOKIE.length + 1), attributes }
}

/** The status a request answers. */
async function statusOf(request: PromiseLike<{ status: number }>) {
  const res = await request
  return res.status
}

/** The ids of a person's devices, the most recently active first. */
async function idsOf(
  push: { devices(target: NotifiableRef): Promise<Array<{ id: string }>> },
  target: NotifiableRef
) {
  const devices = await push.devices(target)
  return devices.map((device) => device.id)
}

/** Whether a response expired the device cookie. */
function forgot(res: { headers: Record<string, unknown> }) {
  const cookie = deviceCookie(res)
  return (
    cookie !== null &&
    cookie.attributes.some((a) => /^Max-Age=0$/i.test(a) || /^Expires=Thu, 01 Jan 1970/i.test(a))
  )
}

test.group('HTTP | push', (group) => {
  group.each.teardown(async () => {
    for (const s of servers.splice(0)) s.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('POST /push/subscribe stores the browser and remembers it in a signed cookie', async ({
    assert,
  }) => {
    const { as, rows } = await setup()
    const body = browser()
    const res = await as('1').post('/push/subscribe', body)
    assert.equal(res.status, 200)
    assert.deepEqual(res.body, { subscribed: true })

    const [row] = await rows()
    assert.equal(row.endpoint, body.endpoint)
    assert.equal(row.notifiable_id, '1')
    assert.equal(row.origin, ORIGIN)
    assert.equal(row.user_agent, CHROME)

    const cookie = deviceCookie(res)!
    assert.isNotNull(cookie)
    // Signed: the bare hash is not what the browser holds.
    assert.notEqual(cookie.value, endpointHash(body.endpoint))
    const attributes = cookie.attributes.map((a) => a.toLowerCase())
    assert.include(attributes, 'httponly')
    assert.include(attributes, 'samesite=lax')
    assert.include(attributes, `max-age=${365 * 24 * 60 * 60}`)

    // It marks this browser in the device list.
    const devices = await as('1', cookie.header).get('/push/devices')
    assert.deepEqual(
      devices.body.devices.map((d: any) => [d.id, d.current]),
      [[row.id, true]]
    )
  })

  // Fails if a cookie the server did not sign could pick "this browser".
  test('a device cookie that is not signed marks nothing', async ({ assert }) => {
    const { as, push } = await setup()
    const body = browser()
    await push.subscribe(me, body, { origin: ORIGIN, userAgent: null })
    const res = await as('1', `${PUSH_DEVICE_COOKIE}=${endpointHash(body.endpoint)}`).get(
      '/push/devices'
    )
    assert.isFalse(res.body.devices[0].current)
  })

  test('takes the origin from the request when the browser sends none', async ({ assert }) => {
    const { request, rows } = await setup()
    const res = await request.post(`${PREFIX}/push/subscribe`).set('x-user-id', '1').send(browser())
    assert.equal(res.status, 200)
    const [row] = await rows()
    assert.match(row.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
    assert.isNull(row.user_agent)
  })

  test('POST /push/subscribe answers 422 for an endpoint or keys it refuses', async ({
    assert,
  }) => {
    const { as, rows } = await setup()
    const cases: Array<[Partial<PushSubscribeRequest> | Record<string, unknown>, string]> = [
      [{ endpoint: 'https://attacker.test/collect' }, 'endpoint'],
      [{ endpoint: 'http://fcm.googleapis.com/fcm/send/x' }, 'endpoint'],
      [{ endpoint: 'https://user:secret@fcm.googleapis.com/fcm/send/x' }, 'endpoint'],
      [{ endpoint: `https://fcm.googleapis.com/${'x'.repeat(2048)}` }, 'endpoint'],
      [{ endpoint: 42 }, 'endpoint'],
      [
        {
          keys: {
            p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url'),
            auth: randomBytes(16).toString('base64url'),
          },
        },
        'keys.p256dh',
      ],
      [
        {
          keys: {
            p256dh: generateVapidKeys().publicKey,
            auth: randomBytes(32).toString('base64url'),
          },
        },
        'keys.auth',
      ],
      [{ keys: { p256dh: [generateVapidKeys().publicKey], auth: 'x' } }, 'keys.p256dh'],
      [{ expirationTime: 253402214400000 }, 'expirationTime'],
      [{ expirationTime: '1794996000000' }, 'expirationTime'],
      [{ refresh: 'yes' }, 'refresh'],
    ]
    for (const [override, field] of cases) {
      const res = await as('1').post('/push/subscribe', { ...browser(), ...override })
      assert.equal(res.status, 422, JSON.stringify(override))
      assert.include(
        res.body.errors.map((error: { field: string }) => error.field),
        field,
        JSON.stringify(override)
      )
    }
    const outside = await as('1').post(
      '/push/subscribe',
      browser({ endpoint: 'https://attacker.test/x' })
    )
    assert.include(outside.body.errors[0].message, '"attacker.test" is not in "push.hosts"')
    assert.lengthOf(await rows(), 0)
  })

  test('the push routes need a user', async ({ assert }) => {
    const { as, push } = await setup()
    const stored = (await push.subscribe(me, browser(), { origin: ORIGIN, userAgent: null }))!
    assert.equal(await statusOf(as(null).post('/push/subscribe', browser())), 401)
    assert.equal(
      await statusOf(as(null).post('/push/unsubscribe', { endpoint: stored.endpoint })),
      401
    )
    assert.equal(await statusOf(as(null).post('/push/release', { endpoint: stored.endpoint })), 401)
    assert.equal(await statusOf(as(null).get('/push/devices')), 401)
    assert.equal(await statusOf(as(null).delete(`/push/devices/${stored.id}`)), 401)
    assert.isTrue(await push.hasDevices(me))
  })

  test('an endpoint another user had moves to the one who subscribes', async ({ assert }) => {
    const { as, push } = await setup()
    const hers = (await push.subscribe(sophie, browser(), { origin: ORIGIN, userAgent: null }))!
    const res = await as('1').post('/push/subscribe', browser({ endpoint: hers.endpoint }))
    assert.equal(res.status, 200)
    assert.isFalse(await push.hasDevices(sophie))
    assert.lengthOf(await push.devices(me), 1)
  })

  test('a browser that subscribes with a new endpoint drops its previous one', async ({
    assert,
  }) => {
    const { as, push } = await setup()
    const first = await as('1').post('/push/subscribe', browser())
    const other = (await push.subscribe(me, browser(), { origin: ORIGIN, userAgent: null }))!
    const renewed = browser()
    await as('1', deviceCookie(first)!.header).post('/push/subscribe', renewed)
    assert.sameMembers(await idsOf(push, me), [
      other.id,
      (await push.device(me, endpointHash(renewed.endpoint)))!.id,
    ])
  })

  // Fails if a page loaded before its device was removed elsewhere brings it back.
  test('refresh only saves a device the user still has', async ({ assert }) => {
    const { as, push, rows } = await setup()
    const body = browser()
    const first = await as('1').post('/push/subscribe', body)
    const cookie = deviceCookie(first)!.header

    const kept = await as('1', cookie).post('/push/subscribe', { ...body, refresh: true })
    assert.deepEqual(kept.body, { subscribed: true })

    const [device] = await push.devices(me)
    await as('1').delete(`/push/devices/${device.id}`)

    const refused = await as('1', cookie).post('/push/subscribe', { ...body, refresh: true })
    assert.equal(refused.status, 200)
    assert.deepEqual(refused.body, { subscribed: false })
    assert.isTrue(forgot(refused))
    assert.lengthOf(await rows(), 0)

    // Without a cookie, a refresh saves nothing either.
    const bare = await as('1').post('/push/subscribe', { ...body, refresh: true })
    assert.deepEqual(bare.body, { subscribed: false })
    assert.lengthOf(await rows(), 0)

    // Turning push on again is the user's own choice: it stores the device again.
    const again = await as('1', cookie).post('/push/subscribe', body)
    assert.deepEqual(again.body, { subscribed: true })
    assert.lengthOf(await rows(), 1)
  })

  // Task 7 fix round 2, m-6 ruling: a refresh recognises the device by
  // (owner, endpoint hash), whatever the cookie: a changed APP_KEY (the
  // cookie no longer verifies) or cleared cookies keep the SAME user's push.
  test("refresh recognises the owner's device by its endpoint, without a readable cookie, and writes the cookie again", async ({
    assert,
  }) => {
    const { as, rows } = await setup()
    const body = browser()
    const first = await as('1').post('/push/subscribe', body)
    const signed = deviceCookie(first)!
    const [before] = await rows()
    // Signed with another key: it no longer verifies.
    const unreadable = `${PUSH_DEVICE_COOKIE}=${signed.value.slice(0, -4)}AAAA`
    for (const cookie of [unreadable, undefined]) {
      const keys = browser().keys
      const res = await as('1', cookie).post('/push/subscribe', { ...body, keys, refresh: true })
      assert.equal(res.status, 200)
      assert.deepEqual(res.body, { subscribed: true })
      const written = deviceCookie(res)
      assert.isNotNull(written)
      assert.isFalse(forgot(res))
      // The cookie names the device again.
      const devices = await as('1', written!.header).get('/push/devices')
      assert.deepEqual(
        devices.body.devices.map((d: any) => [d.id, d.current]),
        [[before.id, true]]
      )
      const after = await rows()
      assert.lengthOf(after, 1)
      assert.equal(after[0].id, before.id)
      // Re-saved as a refresh re-saves: the keys the browser sent.
      assert.equal(after[0].p256dh, keys.p256dh)
    }
  })

  test("a refresh of another owner's endpoint is released: no row moved, none created", async ({
    assert,
  }) => {
    const { as, rows } = await setup()
    const hers = browser()
    await as('2').post('/push/subscribe', hers)
    // Without a cookie, and with the cookie of one of my own devices.
    const mine = await as('1').post('/push/subscribe', browser())
    for (const cookie of [undefined, deviceCookie(mine)!.header]) {
      const res = await as('1', cookie).post('/push/subscribe', { ...hers, refresh: true })
      assert.deepEqual(res.body, { subscribed: false })
      assert.isTrue(forgot(res))
      const all = await rows()
      assert.lengthOf(all, 2)
      assert.equal(all.find((row: any) => row.endpoint === hers.endpoint)!.notifiable_id, '2')
    }
  })

  test('a refresh of a device removed elsewhere is released, with or without a cookie', async ({
    assert,
  }) => {
    const { as, push, rows } = await setup()
    const body = browser()
    const first = await as('1').post('/push/subscribe', body)
    const [device] = await push.devices(me)
    await push.removeDevice(me, device.id)
    for (const cookie of [deviceCookie(first)!.header, undefined]) {
      const res = await as('1', cookie).post('/push/subscribe', { ...body, refresh: true })
      assert.deepEqual(res.body, { subscribed: false })
      assert.isTrue(forgot(res))
      assert.lengthOf(await rows(), 0)
    }
  })

  // A browser whose push service renewed its endpoint: the cookie names
  // the user's device, the new endpoint has no row yet; kept as before.
  test("a refresh with a renewed endpoint replaces the cookie's device", async ({ assert }) => {
    const { as, push } = await setup()
    const first = await as('1').post('/push/subscribe', browser())
    const renewed = browser()
    const res = await as('1', deviceCookie(first)!.header).post('/push/subscribe', {
      ...renewed,
      refresh: true,
    })
    assert.deepEqual(res.body, { subscribed: true })
    assert.deepEqual(await idsOf(push, me), [
      (await push.device(me, endpointHash(renewed.endpoint)))!.id,
    ])
  })

  // Task 7 fix round 2, m-2: a push block without keys is off at boot; a
  // keyless fakePush() turns it on later, and the subscribe route works
  // then (its validator is built once push is on, not at boot).
  test('without keys: 404 while off, and the subscribe route works under a keyless fakePush()', async ({
    assert,
  }) => {
    const { as, manager, rows } = await setup({
      push: { publicKey: undefined, privateKey: undefined, subject: undefined },
    })
    const body = browser()
    assert.equal(await statusOf(as('1').post('/push/subscribe', body)), 404)

    const fake = fakePush(manager)
    try {
      const res = await as('1').post('/push/subscribe', body)
      assert.equal(res.status, 200)
      assert.deepEqual(res.body, { subscribed: true })
      assert.lengthOf(await rows(), 1)
    } finally {
      await fake.restore()
    }
    assert.equal(await statusOf(as('1').post('/push/subscribe', browser())), 404)
  })

  // Fails if refresh trusts a cookie that points at another user's device.
  test('refresh does not save over a cookie of another user', async ({ assert }) => {
    const { as, rows } = await setup()
    const body = browser()
    const hers = await as('2').post('/push/subscribe', body)
    const res = await as('1', deviceCookie(hers)!.header).post('/push/subscribe', {
      ...body,
      refresh: true,
    })
    assert.deepEqual(res.body, { subscribed: false })
    const [row] = await rows()
    assert.equal(row.notifiable_id, '2')
  })

  test("POST /push/unsubscribe removes the user's endpoint and forgets the cookie", async ({
    assert,
  }) => {
    const { as, push } = await setup()
    const body = browser()
    const first = await as('1').post('/push/subscribe', body)
    const other = (await push.subscribe(me, browser(), { origin: ORIGIN, userAgent: null }))!
    const hers = (await push.subscribe(sophie, browser(), { origin: ORIGIN, userAgent: null }))!

    const res = await as('1', deviceCookie(first)!.header).post('/push/unsubscribe', {
      endpoint: body.endpoint,
    })
    assert.equal(res.status, 200)
    assert.deepEqual(res.body, { subscribed: false })
    assert.isTrue(forgot(res))
    assert.deepEqual(await idsOf(push, me), [other.id])

    // Someone else's endpoint stays.
    await as('1').post('/push/unsubscribe', { endpoint: hers.endpoint })
    assert.isTrue(await push.hasDevices(sophie))
  })

  // Task 7 fix round 2: the page removes the old endpoint of a key
  // replacement once the new one is saved: the cookie, which names the new
  // one, stays.
  test('POST /push/unsubscribe of another endpoint than the cookie names keeps the cookie', async ({
    assert,
  }) => {
    const { as, push } = await setup()
    const old = (await push.subscribe(me, browser(), { origin: ORIGIN, userAgent: null }))!
    const body = browser()
    const saved = await as('1').post('/push/subscribe', body)
    const res = await as('1', deviceCookie(saved)!.header).post('/push/unsubscribe', {
      endpoint: old.endpoint,
    })
    assert.deepEqual(res.body, { subscribed: false })
    assert.isNull(deviceCookie(res))
    assert.deepEqual(await idsOf(push, me), [
      (await push.device(me, endpointHash(body.endpoint)))!.id,
    ])
  })

  // Final review M-2: the user turns push off on a browser whose push
  // service renewed its endpoint since the cookie was written.
  test("POST /push/unsubscribe of the browser's current endpoint also removes the user's device the cookie names", async ({
    assert,
  }) => {
    const { as, push } = await setup()
    const before = browser()
    const saved = await as('1').post('/push/subscribe', before)
    const cookie = deviceCookie(saved)!.header
    const other = (await push.subscribe(me, browser(), { origin: ORIGIN, userAgent: null }))!
    const renewed = browser()
    const res = await as('1', cookie).post('/push/unsubscribe', {
      endpoint: renewed.endpoint,
      current: true,
    })
    assert.deepEqual(res.body, { subscribed: false })
    assert.isTrue(forgot(res))
    assert.deepEqual(await idsOf(push, me), [other.id])
  })

  test("POST /push/unsubscribe never removes another user's device the cookie names", async ({
    assert,
  }) => {
    const { as, push } = await setup()
    const saved = await as('2').post('/push/subscribe', browser())
    const res = await as('1', deviceCookie(saved)!.header).post('/push/unsubscribe', {
      endpoint: browser().endpoint,
      current: true,
    })
    assert.deepEqual(res.body, { subscribed: false })
    assert.isTrue(forgot(res))
    assert.isTrue(await push.hasDevices(sophie))
  })

  // Decision 13: the browser holding the endpoint proves it is its own.
  test('POST /push/release removes an endpoint whoever owns it', async ({ assert }) => {
    const { as, push } = await setup()
    const body = browser()
    const hers = await as('2').post('/push/subscribe', body)
    const mine = (await push.subscribe(me, browser(), { origin: ORIGIN, userAgent: null }))!

    const res = await as('1', deviceCookie(hers)!.header).post('/push/release', {
      endpoint: body.endpoint,
    })
    assert.equal(res.status, 200)
    assert.deepEqual(res.body, { subscribed: false })
    assert.isTrue(forgot(res))
    assert.isFalse(await push.hasDevices(sophie))
    assert.deepEqual(await idsOf(push, me), [mine.id])

    // Nothing but the exact endpoint: no list, no pattern, no id.
    for (const payload of [
      { endpoint: mine.endpoint.slice(0, -1) },
      { endpoint: [mine.endpoint] },
      { endpoint: '' },
      { id: mine.id },
    ]) {
      await as('2').post('/push/release', payload)
    }
    assert.isTrue(await push.hasDevices(me))
  })

  test("GET /push/devices lists the user's devices only", async ({ assert }) => {
    const { as, push } = await setup()
    const mine = (await push.subscribe(me, browser(), { origin: ORIGIN, userAgent: CHROME }))!
    await push.subscribe(sophie, browser(), { origin: ORIGIN, userAgent: null })
    const res = await as('1').get('/push/devices')
    assert.equal(res.status, 200)
    assert.deepEqual(res.body, {
      devices: [
        {
          id: mine.id,
          browser: 'Chrome',
          platform: 'macOS',
          activeAt: mine.updatedAt.toJSDate().toISOString(),
          current: false,
        },
      ],
    })
  })

  // Fails if one user could remove another's device by its id.
  test("DELETE /push/devices/:id removes the user's device only", async ({ assert }) => {
    const { as, push } = await setup()
    const body = browser()
    const first = await as('1').post('/push/subscribe', body)
    const phone = (await push.subscribe(me, browser(), { origin: ORIGIN, userAgent: null }))!
    const hers = (await push.subscribe(sophie, browser(), { origin: ORIGIN, userAgent: null }))!

    const removed = await as('1').delete(`/push/devices/${phone.id}`)
    assert.equal(removed.status, 200)
    assert.lengthOf(removed.body.devices, 1)

    const foreign = await as('1').delete(`/push/devices/${hers.id}`)
    assert.equal(foreign.status, 200)
    assert.isTrue(await push.hasDevices(sophie))
    assert.equal(await statusOf(as('1').delete('/push/devices/not-a-uuid')), 404)

    // Removing this browser's own device forgets its cookie.
    const [current] = await push.devices(me)
    const own = await as('1', deviceCookie(first)!.header).delete(`/push/devices/${current.id}`)
    assert.deepEqual(own.body, { devices: [] })
    assert.isTrue(forgot(own))
  })

  // Task 4 re-review: removing a device decides whether this browser's
  // cookie goes from the list it reads back, so that read must see the
  // primary: a replica that has not seen a subscribe yet would forget the
  // cookie of a device that exists.
  test('DELETE /push/devices/:id reads the list on the write connection', async ({ assert }) => {
    const { as, push, db } = await setup()
    const first = await as('1').post('/push/subscribe', browser())
    const phone = (await push.subscribe(me, browser(), { origin: ORIGIN, userAgent: null }))!

    // A read replica that has not caught up: a query on it fails. Lucid's
    // SQLite dialect reads the read client's `context` (the driver's
    // version) whenever a connection is asked for, which runs no query.
    // SQLite runs every query on its one connection, so only Postgres and
    // MySQL can fail this test.
    const connection = (db as any).manager.get(db.primaryConnectionName).connection
    const readClient = connection.readClient
    const used: string[] = []
    connection.readClient = new Proxy(
      {},
      {
        get(_target, property) {
          if (property === 'context') return readClient.context
          used.push(String(property))
          throw new Error('the read replica was used')
        },
      }
    )
    try {
      const res = await as('1', deviceCookie(first)!.header).delete(`/push/devices/${phone.id}`)
      assert.equal(res.status, 200)
      assert.lengthOf(res.body.devices, 1)
      assert.isTrue(res.body.devices[0].current)
      assert.isFalse(forgot(res))
    } finally {
      connection.readClient = readClient
    }
    assert.deepEqual(used, [])
  })

  test('every push route answers 404 while push is off', async ({ assert }) => {
    const { as, request } = await setup({})
    const body = browser()
    assert.equal(await statusOf(as('1').post('/push/subscribe', body)), 404)
    assert.equal(await statusOf(as('1').post('/push/subscribe', { bad: true })), 404)
    assert.equal(await statusOf(as('1').post('/push/unsubscribe', body)), 404)
    assert.equal(await statusOf(as('1').post('/push/release', body)), 404)
    assert.equal(await statusOf(as('1').get('/push/devices')), 404)
    assert.equal(
      await statusOf(as('1').delete('/push/devices/0190a000-0000-7000-8000-000000000001')),
      404
    )
    assert.equal(await statusOf(request.get(`${PREFIX}/push/worker.js`)), 404)
  })

  // Decision 11: browsers fetch the worker for updates with nobody signed in.
  test("serves the worker file outside the routes' middleware, uncached", async ({ assert }) => {
    const { request } = await setup(PUSH(), { middleware: [refuseAll] })
    assert.equal(await statusOf(request.get(`${PREFIX}/push/devices`)), 403)

    const res = await request.get(`${PREFIX}/push/worker.js?v=whatever`)
    assert.equal(res.status, 200)
    assert.match(res.headers['content-type'], /^text\/javascript\b/)
    assert.equal(res.headers['cache-control'], 'no-cache')
    assert.equal(res.text, await readFile(WORKER_FILE, 'utf8'))
    // One fixed file: no route serves anything next to it.
    for (const path of ['/push/other.js', '/push/worker.js/..%2F..%2Fpackage.json', '/push/']) {
      assert.equal(await statusOf(request.get(`${PREFIX}${path}`)), 404, path)
    }
  })

  test('names the routes under the group', async ({ assert }) => {
    const { router } = await setup()
    router.commit()
    const names = router
      .toJSON()
      .root.map((route: any) => route.name)
      .filter((name: string | undefined) => name?.startsWith('inbox.push.'))
    assert.sameMembers(names, [
      'inbox.push.subscribe',
      'inbox.push.unsubscribe',
      'inbox.push.release',
      'inbox.push.devices',
      'inbox.push.remove_device',
      'inbox.push.worker',
    ])
  })

  // Fix wave A, B3: a device is stored with the key the browser subscribed
  // with, and a subscription of another key is refused with a 409 the page
  // reads as "replace this subscription" (never `{ subscribed: false }`,
  // which would release the device).
  test('POST /push/subscribe stores the key the browser subscribed with, or the current one', async ({
    assert,
  }) => {
    const { as, rows, manager } = await setup()
    const current = manager.config.push!.publicKey
    const sent = browser({ applicationServerKey: current })
    const res = await as('1').post('/push/subscribe', sent)
    assert.deepEqual(res.body, { subscribed: true })
    // An older client sends none: the current key, as before.
    await as('1').post('/push/subscribe', browser())
    const stored = await rows()
    assert.lengthOf(stored, 2)
    assert.deepEqual(
      stored.map((row: { vapid_public_key: string }) => row.vapid_public_key),
      [current, current]
    )
  })

  test('a subscription of another VAPID key: 409 with the current key, nothing written, the cookie kept', async ({
    assert,
  }) => {
    const { as, rows, manager } = await setup()
    const current = manager.config.push!.publicKey
    const old = generateVapidKeys().publicKey
    const body = browser()
    const first = await as('1').post('/push/subscribe', body)
    const cookie = deviceCookie(first)!.header
    const [before] = await rows()

    for (const refresh of [true, false]) {
      const res = await as('1', cookie).post('/push/subscribe', {
        ...browser({ applicationServerKey: old }),
        ...(refresh ? { refresh } : {}),
      })
      assert.equal(res.status, 409, `refresh: ${refresh}`)
      assert.deepEqual(res.body, {
        message:
          'This push subscription was made with another VAPID public key: subscribe again with the current one',
        reason: 'vapid-key-changed',
        publicKey: current,
      })
      assert.notProperty(res.body, 'subscribed')
      assert.isNull(deviceCookie(res), `refresh: ${refresh}`)
      const after = await rows()
      assert.lengthOf(after, 1)
      assert.equal(after[0].id, before.id)
      assert.equal(after[0].updated_at?.toString(), before.updated_at?.toString())
    }

    // A refresh of a browser the server does not know: released first, as before.
    const stranger = await as('1').post('/push/subscribe', {
      ...browser({ applicationServerKey: old }),
      refresh: true,
    })
    assert.deepEqual(stranger.body, { subscribed: false })
  })

  test('POST /push/subscribe answers 422 for an applicationServerKey that is no P-256 point', async ({
    assert,
  }) => {
    const { as, rows } = await setup()
    for (const key of [
      Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url'),
      'not a key',
      42,
    ]) {
      const res = await as('1').post('/push/subscribe', {
        ...browser(),
        applicationServerKey: key,
      })
      assert.equal(res.status, 422, String(key))
      assert.include(
        res.body.errors.map((error: { field: string }) => error.field),
        'applicationServerKey'
      )
    }
    assert.lengthOf(await rows(), 0)
  })
})

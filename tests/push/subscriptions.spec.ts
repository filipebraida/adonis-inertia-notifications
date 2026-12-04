import { createHash, randomBytes } from 'node:crypto'
import { test } from '@japa/runner'
import { v7 } from 'uuid'

import { generateVapidKeys } from '../../src/push/keys.js'
import { MAX_PUSH_DEVICES, endpointHash } from '../../src/push/push_manager.js'
import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import type { InboxConfig, NotifiableRef, PushSubscribeRequest } from '../../src/types.js'
import { replicaBehind, setupApp, teardownApp } from '../helpers.js'

/**
 * The subscriptions of `inbox.push`, after the reference's
 * `REF/tests/PushSubscriptionTest.php:64-561` (subscribe, validation, an
 * endpoint moving between users, 20 at most, the device list), plus
 * `release` (decision 13 of Stage 5) and the person-wide scope (decision 10).
 */

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const sophie: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const CHROME_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const SAFARI_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1'
const ORIGIN = 'https://app.acme.test'

/** What a browser posts: `PushSubscription.toJSON()`, with fresh keys. */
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

async function setup(inbox: InboxConfig = {}) {
  const keys = generateVapidKeys()
  const { app, db } = await setupApp({
    inbox: { push: { ...keys, subject: 'mailto:ops@acme.test' }, ...inbox },
  })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  const push = manager.push
  const meta = { origin: ORIGIN, userAgent: CHROME_MAC }
  const rows = () => db.from('inbox_push_subscriptions').select('*').orderBy('id')

  /** A device stored directly, last active at `updatedAt`. */
  async function store(
    owner: NotifiableRef,
    opts: { updatedAt?: Date; userAgent?: string | null; endpoint?: string } = {}
  ) {
    const endpoint = opts.endpoint ?? browser().endpoint
    const client = db.connection()
    const at = sqlDateTime(client, opts.updatedAt ?? new Date())
    const id = v7()
    await db.table('inbox_push_subscriptions').insert({
      id,
      notifiable_type: owner.type,
      notifiable_id: owner.id,
      endpoint,
      endpoint_hash: endpointHash(endpoint),
      p256dh: generateVapidKeys().publicKey,
      auth: randomBytes(16).toString('base64url'),
      origin: ORIGIN,
      user_agent: opts.userAgent === undefined ? CHROME_MAC : opts.userAgent,
      expires_at: null,
      vapid_public_key: keys.publicKey,
      created_at: at,
      updated_at: at,
    })
    return { id, endpoint, hash: endpointHash(endpoint) }
  }
  return { app, db, manager, push, keys, meta, rows, store }
}

/** Fails unless `run` rejects with a message matching `expected`; `label` names the case. */
async function refuses(assert: any, run: () => Promise<unknown>, expected: RegExp, label: string) {
  try {
    await run()
  } catch (error: any) {
    assert.match(error.message, expected, label)
    return
  }
  assert.fail(`accepted ${label}`)
}

/** The ids of a person's devices, the most recently active first. */
async function idsOf(
  push: { devices(target: NotifiableRef): Promise<Array<{ id: string }>> },
  target: NotifiableRef
) {
  const devices = await push.devices(target)
  return devices.map((device) => device.id)
}

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000)

test.group('inbox.push | subscriptions', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('stores the browser of the owner, by the SHA-256 of its endpoint', async ({ assert }) => {
    const { push, keys, meta, rows } = await setup()
    const body = browser()
    const subscription = (await push.subscribe(me, body, meta))!

    const [row] = await rows()
    assert.lengthOf(await rows(), 1)
    assert.equal(row.notifiable_type, 'users')
    assert.equal(row.notifiable_id, '1')
    assert.equal(row.endpoint, body.endpoint)
    assert.equal(row.endpoint_hash, createHash('sha256').update(body.endpoint).digest('hex'))
    assert.equal(row.p256dh, body.keys.p256dh)
    assert.equal(row.auth, body.keys.auth)
    assert.equal(row.origin, ORIGIN)
    assert.equal(row.user_agent, CHROME_MAC)
    assert.equal(row.vapid_public_key, keys.publicKey)
    assert.isNull(row.expires_at)
    assert.match(row.id, /^[0-9a-f]{8}-[0-9a-f]{4}-7/)
    assert.equal(subscription.id, row.id)
    assert.equal(subscription.endpointHash, row.endpoint_hash)
  })

  // Fails if a time past 2038 (MySQL's TIMESTAMP) cannot be stored, or moves.
  test('stores when the browser says the subscription expires', async ({ assert }) => {
    const { push, meta } = await setup()
    for (const ms of [1794996000000, 4070937600000, 253402214399000]) {
      const subscription = (await push.subscribe(me, browser({ expirationTime: ms }), meta))!
      assert.equal(subscription.expiresAt?.toMillis(), ms, String(ms))
    }
  })

  test('stores the keys as URL-safe base64 without whitespace or padding', async ({ assert }) => {
    const { push, meta, rows } = await setup()
    const body = browser()
    const spaced = body.keys.p256dh.match(/.{1,8}/g)!.join(' ')
    const padded = `${Buffer.from(body.keys.auth, 'base64url').toString('base64')}`
    assert.match(padded, /==$/)
    await push.subscribe(me, { ...body, keys: { p256dh: spaced, auth: padded } }, meta)
    const [row] = await rows()
    assert.equal(row.p256dh, body.keys.p256dh)
    assert.lengthOf(row.p256dh, 87)
    assert.equal(row.auth, body.keys.auth)
    assert.lengthOf(row.auth, 22)
  })

  // Fails if the server could be made to store (and later call) a URL that
  // is not an https URL of a push service in `push.hosts`.
  test('refuses an endpoint outside the push services of the config', async ({ assert }) => {
    const { push, meta, rows } = await setup()
    for (const endpoint of [
      'https://attacker.test/collect',
      'https://evil-fcm.googleapis.com.attacker.test/x',
      'https://fcm.googleapis.com.attacker.test/x',
      'https://fcm.googleapis.com./fcm/send/x',
      'https://push.apple.com/3/device/abc',
      'https://web.push.apple.com.attacker.test/x',
      'https://fcm.googleapis.com@attacker.test/x',
      'https://user:secret@fcm.googleapis.com/fcm/send/x',
      'http://fcm.googleapis.com/fcm/send/x',
      'https://127.0.0.1/fcm/send/x',
      'https://FCM.googleapis.com/fcm/send/x',
      ' https://fcm.googleapis.com/fcm/send/x',
      `https://fcm.googleapis.com/fcm/send/${'x'.repeat(2048)}`,
      'fcm.googleapis.com/fcm/send/x',
      '',
      // Task 2 review M1: a fragment would give a second row for one push
      // resource (which `release` misses), and a port would let the server
      // call an allowed host on any port. Browsers hand neither.
      'https://fcm.googleapis.com/fcm/send/x#a',
      'https://fcm.googleapis.com/fcm/send/x#',
      'https://web.push.apple.com:8080/x',
      'https://fcm.googleapis.com:8443/fcm/send/x',
    ]) {
      await refuses(
        assert,
        () => push.subscribe(me, browser({ endpoint }), meta),
        /^Invalid push subscription: the (endpoint|push service)/,
        endpoint
      )
    }
    assert.lengthOf(await rows(), 0)
  })

  test('accepts the push services of every browser by their hosts', async ({ assert }) => {
    const { push, meta, rows } = await setup()
    for (const endpoint of [
      'https://fcm.googleapis.com/fcm/send/dXJ1:APA91bH',
      'https://updates.push.services.mozilla.com/wpush/v2/gAAAAABn',
      'https://web.push.apple.com/QGcd1sn8',
      'https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB',
    ]) {
      await push.subscribe(me, browser({ endpoint }), meta)
    }
    assert.lengthOf(await rows(), 4)
  })

  test('follows the hosts of the config', async ({ assert }) => {
    const { push, meta, rows } = await setup({
      push: {
        ...generateVapidKeys(),
        subject: 'mailto:ops@acme.test',
        hosts: ['push.acme.test'],
      },
    })
    await push.subscribe(me, browser({ endpoint: 'https://push.acme.test/s/1' }), meta)
    await assert.rejects(() =>
      push.subscribe(me, browser({ endpoint: 'https://fcm.googleapis.com/fcm/send/x' }), meta)
    )
    assert.lengthOf(await rows(), 1)
  })

  test('refuses keys that are not a P-256 point and a 16-byte secret', async ({ assert }) => {
    const { push, meta, rows } = await setup()
    const point = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url')
    for (const keys of [
      { p256dh: randomBytes(33).toString('base64url') },
      { p256dh: point },
      { auth: randomBytes(32).toString('base64url') },
      { auth: 'not base64!' },
      { p256dh: [generateVapidKeys().publicKey] as any },
    ]) {
      const body = browser()
      await refuses(
        assert,
        () => push.subscribe(me, { ...body, keys: { ...body.keys, ...keys } }, meta),
        /^Invalid push subscription: keys\./,
        JSON.stringify(keys)
      )
    }
    for (const expirationTime of [-1, 1.5, 253402214400000]) {
      await refuses(
        assert,
        () => push.subscribe(me, browser({ expirationTime }), meta),
        /expirationTime/,
        String(expirationTime)
      )
    }
    assert.lengthOf(await rows(), 0)
  })

  test('updates the subscription of an endpoint that subscribes again', async ({ assert }) => {
    const { push, meta, rows } = await setup()
    const first = browser()
    const again = browser({ endpoint: first.endpoint })
    const stored = (await push.subscribe(me, first, meta))!
    const renewed = (await push.subscribe(me, again, { origin: ORIGIN, userAgent: SAFARI_IPHONE }))!
    const all = await rows()
    assert.lengthOf(all, 1)
    assert.equal(renewed.id, stored.id)
    assert.equal(all[0].p256dh, again.keys.p256dh)
    assert.equal(all[0].user_agent, SAFARI_IPHONE)
  })

  // Fails if one browser could deliver one person's pushes to another.
  test('moves the endpoint of another person to the one who subscribes with it', async ({
    assert,
  }) => {
    const { push, meta, store } = await setup()
    const hers = await store(sophie)
    await push.subscribe(me, browser({ endpoint: hers.endpoint }), meta)
    assert.isFalse(await push.hasDevices(sophie))
    assert.lengthOf(await push.devices(me), 1)
  })

  // Final review M-1: the refresh's own write is conditional on the owner,
  // so another session taking the endpoint after `refreshes()` keeps it.
  test("a refresh's save never moves a row another owner holds, nor touches the previous one", async ({
    assert,
  }) => {
    const { push, meta, store, rows } = await setup()
    const hers = await store(sophie)
    const previous = await store(me)
    const body = browser({ endpoint: hers.endpoint })
    const saved = await push.subscribe(me, body, {
      ...meta,
      previous: previous.hash,
      refresh: true,
    })
    assert.isNull(saved)
    const all = await rows()
    const row = all.find((one: { id: string }) => one.id === hers.id)
    assert.equal(row.notifiable_id, '2')
    assert.notEqual(row.p256dh, body.keys.p256dh)
    assert.deepEqual(await idsOf(push, me), [previous.id])

    // Its own device is still re-saved, and a new endpoint is still stored.
    const mine = await store(me)
    const again = browser({ endpoint: mine.endpoint })
    const resaved = await push.subscribe(me, again, { ...meta, refresh: true })
    assert.equal(resaved?.id, mine.id)
    assert.equal(resaved?.p256dh, again.keys.p256dh)
    const renewed = await push.subscribe(me, browser(), {
      ...meta,
      previous: mine.hash,
      refresh: true,
    })
    assert.isNotNull(renewed)
    assert.sameMembers(await idsOf(push, me), [previous.id, renewed!.id])
  })

  // Final re-review N-2: what a subscribe answers is read back right after
  // its write, and the page acts on a `null` (`subscribed: false` releases
  // the device), so the read-back runs on the write connection: a read
  // replica that has not applied the write would answer "not yours".
  test('a subscribe reads its own write back on the write connection, never a lagging replica', async ({
    assert,
  }) => {
    const { db, push, meta, store } = await setup()
    const mine = await store(me)
    const replica = replicaBehind(db, ['inbox_push_subscriptions'])
    try {
      // A refresh of a renewed endpoint (the insert path) and of the same one.
      const renewed = await push.subscribe(me, browser(), {
        ...meta,
        previous: mine.hash,
        refresh: true,
      })
      assert.isNotNull(renewed)
      const resaved = await push.subscribe(me, browser({ endpoint: renewed!.endpoint }), {
        ...meta,
        refresh: true,
      })
      assert.equal(resaved?.id, renewed!.id)
      // A first subscribe.
      assert.isNotNull(await push.subscribe(me, browser(), meta))
    } finally {
      replica.restore()
    }
    assert.deepEqual(replica.hidden, [])
  })

  // Stage 6 final review Minor 4. Fails if `hasDevices` reads a replica: a
  // device subscribed within the replica's lag would get no held push.
  test('hasDevices reads the write connection, never a lagging replica', async ({ assert }) => {
    const { db, push, store } = await setup()
    await store(me)
    const replica = replicaBehind(db, ['inbox_push_subscriptions'])
    try {
      assert.isTrue(await push.hasDevices(me))
    } finally {
      replica.restore()
    }
    assert.deepEqual(replica.hidden, [])
  })

  test("removes the previous subscription of this browser, only when it is the owner's", async ({
    assert,
  }) => {
    const { push, meta, store } = await setup()
    const previous = await store(me)
    const other = await store(me)
    const hers = await store(sophie)
    const body = browser()
    await push.subscribe(me, body, { ...meta, previous: previous.hash })
    await push.subscribe(me, browser({ endpoint: body.endpoint }), { ...meta, previous: hers.hash })
    const mine = await idsOf(push, me)
    assert.notInclude(mine, previous.id)
    assert.include(mine, other.id)
    assert.lengthOf(mine, 2)
    assert.isTrue(await push.hasDevices(sophie))
  })

  test(`keeps the newest ${MAX_PUSH_DEVICES} devices of a person and removes the oldest`, async ({
    assert,
  }) => {
    const { push, meta, store } = await setup()
    assert.equal(MAX_PUSH_DEVICES, 20)
    const hers = await store(sophie, { updatedAt: minutesAgo(500) })
    const stored = []
    for (let i = 0; i < 21; i++) stored.push(await store(me, { updatedAt: minutesAgo(100 - i) }))
    const body = browser()
    await push.subscribe(me, body, meta)

    const ids = await idsOf(push, me)
    assert.lengthOf(ids, 20)
    // The two oldest went, the new one stayed.
    assert.notInclude(ids, stored[0].id)
    assert.notInclude(ids, stored[1].id)
    assert.include(ids, stored[2].id)
    const added = await push.device(me, endpointHash(body.endpoint))
    assert.equal(ids[0], added!.id)
    assert.deepEqual(await idsOf(push, sophie), [hers.id])
  })

  test('unsubscribes an endpoint of the owner only', async ({ assert }) => {
    const { push, store } = await setup()
    const mine = await store(me)
    const other = await store(me)
    const hers = await store(sophie)
    assert.isTrue(await push.unsubscribe(me, mine.endpoint))
    assert.isFalse(await push.unsubscribe(me, mine.endpoint))
    assert.isFalse(await push.unsubscribe(me, hers.endpoint))
    assert.deepEqual(await idsOf(push, me), [other.id])
    assert.isTrue(await push.hasDevices(sophie))
  })

  // Holding the endpoint is the proof (decision 13): whoever owns it.
  test('releases an endpoint whoever owns it, by its exact hash', async ({ assert }) => {
    const { push, store } = await setup()
    const hers = await store(sophie)
    const mine = await store(me)
    assert.isFalse(await push.release(`${hers.endpoint}x`))
    assert.isFalse(await push.release(hers.endpoint.slice(0, -1)))
    assert.isTrue(await push.release(hers.endpoint))
    assert.isFalse(await push.release(hers.endpoint))
    assert.isFalse(await push.hasDevices(sophie))
    assert.deepEqual(await idsOf(push, me), [mine.id])
  })

  // Each time is computed once: computing it again for the expectation read
  // the clock again, and a second that ticked in between moved it (a flaky
  // run on Postgres had every activeAt one second early).
  test('lists the devices of the owner, the most recently active first', async ({ assert }) => {
    const { push, store } = await setup()
    const now = Date.now()
    const times = new Map<number, Date>()
    const at = (n: number) => {
      if (!times.has(n)) times.set(n, new Date(Math.floor((now - n * 60_000) / 1000) * 1000))
      return times.get(n)!
    }
    const phone = await store(me, { userAgent: SAFARI_IPHONE, updatedAt: at(10) })
    const laptop = await store(me, { updatedAt: at(5) })
    const unknown = await store(me, { userAgent: null, updatedAt: at(1) })
    await store(sophie)

    assert.deepEqual(await push.devices(me, laptop.hash), [
      {
        id: unknown.id,
        browser: null,
        platform: null,
        activeAt: at(1).toISOString(),
        current: false,
      },
      {
        id: laptop.id,
        browser: 'Chrome',
        platform: 'macOS',
        activeAt: at(5).toISOString(),
        current: true,
      },
      {
        id: phone.id,
        browser: 'Safari',
        platform: 'iOS',
        activeAt: at(10).toISOString(),
        current: false,
      },
    ])
    // Another person's hash marks nothing.
    const hers = await store(sophie)
    const marked = await push.devices(me, hers.hash)
    assert.isFalse(marked.some((device) => device.current))
  })

  test('names the browser and the platform from the user agent', async ({ assert }) => {
    const { push, store } = await setup()
    const agents: Array<[string, string | null, string | null]> = [
      [
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
        'Edge',
        'Windows',
      ],
      [
        'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
        'Firefox',
        'Linux',
      ],
      [
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
        'Chrome',
        'Android',
      ],
      ['curl/8.0', null, null],
    ]
    for (const [agent] of agents) await store(me, { userAgent: agent })
    const devices = await push.devices(me)
    assert.sameDeepMembers(
      devices.map((device) => [device.browser, device.platform]),
      agents.map(([, name, platform]) => [name, platform])
    )
  })

  // Fails if a person could remove someone else's device by its id.
  test('removes a device of the owner only', async ({ assert }) => {
    const { push, store } = await setup()
    const phone = await store(me)
    const laptop = await store(me)
    const hers = await store(sophie)
    assert.isTrue(await push.removeDevice(me, phone.id))
    assert.isFalse(await push.removeDevice(me, phone.id))
    assert.isFalse(await push.removeDevice(me, hers.id))
    assert.deepEqual(await idsOf(push, me), [laptop.id])
    assert.isTrue(await push.hasDevices(sophie))
  })

  // Task 8 review, Minor 9: an account deleted takes its devices with it.
  test('forgetOwner removes every device of the person, in every tenant, and says how many', async ({
    assert,
  }) => {
    const { push, store } = await setup()
    await store(me)
    await store(me)
    await store(sophie)
    assert.equal(await push.forgetOwner({ ...me, tenantId: 'acme' }), 2)
    assert.isFalse(await push.hasDevices(me))
    assert.isTrue(await push.hasDevices(sophie))
    assert.equal(await push.forgetOwner(me), 0)
    // Another type with the same id is another person.
    assert.equal(await push.forgetOwner({ ...sophie, type: 'admins' }), 0)
    assert.isTrue(await push.hasDevices(sophie))
  })

  test('forgetOwner: with push off it still removes; without a push block it reads nothing', async ({
    assert,
  }) => {
    const keyless = await setupApp({
      inbox: { push: { publicKey: undefined, privateKey: undefined, subject: undefined } as any },
    })
    apps.push(keyless.app)
    const at = sqlDateTime(keyless.db.connection(), new Date())
    await keyless.db.table('inbox_push_subscriptions').insert({
      id: 'device-from-before',
      notifiable_type: 'users',
      notifiable_id: '1',
      endpoint: 'https://fcm.googleapis.com/fcm/send/old',
      endpoint_hash: 'a'.repeat(64),
      p256dh: 'p',
      auth: 'a',
      vapid_public_key: 'k',
      created_at: at,
      updated_at: at,
    })
    const off = await keyless.app.container.make('inbox.manager')
    assert.equal(await off.push.forgetOwner(me), 1)

    const { app, db } = await setupApp({ inbox: {} })
    apps.push(app)
    const manager = await app.container.make('inbox.manager')
    const queries: string[] = []
    const knex = db.connection().getWriteClient()
    const listener = (query: { sql: string }) => queries.push(query.sql)
    knex.on('query', listener)
    try {
      assert.equal(await manager.push.forgetOwner(me), 0)
    } finally {
      knex.off('query', listener)
    }
    assert.deepEqual(queries, [])
  })

  // Decision 10: a device is the person's, in every tenant.
  test('a device belongs to the person in every tenant', async ({ assert }) => {
    const { push, meta } = await setup()
    await push.subscribe({ ...me, tenantId: 'acme' }, browser(), meta)
    assert.lengthOf(await push.devices({ ...me, tenantId: 'globex' }), 1)
    assert.lengthOf(await push.devices(me), 1)
    assert.isTrue(await push.hasDevices({ ...me, tenantId: 'other' }))
    assert.isFalse(await push.hasDevices({ ...me, type: 'admins' }))
  })

  test("finds the device of a hash only among the owner's", async ({ assert }) => {
    const { push, store } = await setup()
    const mine = await store(me)
    const hers = await store(sophie)
    const found = await push.device(me, mine.hash)
    assert.equal(found?.id, mine.id)
    assert.isNull(await push.device(me, hers.hash))
    assert.isNull(await push.device(me, 'not a hash'))
  })

  // Task 2 review M5: the origin comes from request headers. Only an http(s)
  // origin is kept, as the base of the links of the device's pushes; anything
  // else is stored as null (the sender then needs "push.url").
  test('keeps the origin only when it is an http(s) origin', async ({ assert }) => {
    const { push, rows } = await setup()
    const cases: Array<[string, string | null]> = [
      ['https://app.acme.test', 'https://app.acme.test'],
      ['http://localhost:3333', 'http://localhost:3333'],
      ['https://app.acme.test/path', null],
      ['https://app.acme.test/', null],
      ['javascript:alert(1)', null],
      ['null', null],
      ['', null],
      ['https://user@app.acme.test', null],
      ['HTTPS://APP.ACME.TEST', null],
      [`https://${'a'.repeat(250)}.test`, null],
    ]
    for (const [origin, stored] of cases) {
      const body = browser()
      const subscription = (await push.subscribe(me, body, { origin, userAgent: null }))!
      assert.strictEqual(subscription.origin, stored, origin)
      const all = await rows()
      const row = all.find((one: any) => one.endpoint === body.endpoint)
      assert.strictEqual(row.origin, stored, origin)
    }
  })

  // Task 2 review M6: the row read back after the upsert is the owner's; an
  // endpoint another request moved or removed in between answers null.
  test("answers null when the row is no longer the owner's after the upsert", async ({
    assert,
  }) => {
    const { push, db, meta } = await setup()
    const body = browser()
    const hooks = (push as any)[INBOX_TEST_HOOKS]()
    hooks.afterUpsert(async () => {
      await db
        .from('inbox_push_subscriptions')
        .where('endpoint_hash', endpointHash(body.endpoint))
        .update({ notifiable_id: sophie.id })
    })
    assert.isNull(await push.subscribe(me, body, meta))
    hooks.afterUpsert(null)
    assert.isNotNull(await push.subscribe(me, browser(), meta))
  })

  test('refuses to subscribe while push is off', async ({ assert }) => {
    const { app } = await setupApp()
    apps.push(app)
    const manager = await app.container.make('inbox.manager')
    await assert.rejects(
      () => manager.push.subscribe(me, browser(), { origin: ORIGIN, userAgent: null }),
      /"push" is not configured/
    )
  })
})

test.group('inbox.push | the key a device subscribed with (fix wave A, B3)', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('stores the key given, which must be the current one; none stores the current key', async ({
    assert,
  }) => {
    const { push, keys, meta, rows } = await setup()
    await push.subscribe(me, browser({ applicationServerKey: keys.publicKey }), meta)
    await push.subscribe(me, browser(), meta)
    const stored = await rows()
    assert.deepEqual(
      stored.map((row: { vapid_public_key: string }) => row.vapid_public_key),
      [keys.publicKey, keys.publicKey]
    )
    await refuses(
      assert,
      () =>
        push.subscribe(me, browser({ applicationServerKey: generateVapidKeys().publicKey }), meta),
      /applicationServerKey is not the current VAPID public key/,
      'another key'
    )
    await refuses(
      assert,
      () => push.subscribe(me, browser({ applicationServerKey: 'nope' }), meta),
      /applicationServerKey must be a P-256 public key/,
      'not a key'
    )
    assert.lengthOf(await rows(), 2)
  })
})

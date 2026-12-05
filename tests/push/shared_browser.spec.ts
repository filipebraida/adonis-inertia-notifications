import { createServer, type Server as HttpServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { test } from '@japa/runner'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import type { ProviderNode } from '@adonisjs/core/types/app'
import supertest from 'supertest'

import { shareInbox } from '../../src/http/shared_props.js'
import { generateVapidKeys } from '../../src/push/keys.js'
import { PUSH_DEVICE_COOKIE } from '../../src/push/push_manager.js'
import { LOGGED_OUT_EVENT, LOGIN_SUCCEEDED_EVENT } from '../../src/push/session_listeners.js'
import type { InboxConfig, PushSubscribeRequest } from '../../src/types.js'
import { fakePush } from '../../src/testing/push.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * A browser shared by several people (survey §7, decision 13 of Stage 5),
 * after the reference's `REF/src/Listeners/ForgetPushDevice.php` and its
 * tests (`REF/tests/PushSubscriptionTest.php:527-561`).
 *
 * The routes below sign in and out as `@adonisjs/auth`'s session guard
 * does (10.1.1, `build/modules/session_guard/main.js:185-194,332-365`): it
 * emits `session_auth:login_succeeded` and `session_auth:logged_out` on the
 * app's emitter WITHOUT awaiting the listeners, and the response is written
 * right after. So the logout's cookie is forgotten in the listener's
 * synchronous part; the device rows are deleted afterwards (`settled()`
 * waits for them); and on another user's sign-in the cookie is forgotten by
 * the next page's shared prop.
 */

const PREFIX = '/_notifications'
const ORIGIN = 'https://app.acme.test'

async function fakeAuth(ctx: HttpContext, next: NextFn) {
  const id = ctx.request.header('x-user-id')
  ;(ctx as any).auth = { user: id ? { id: Number(id) } : null }
  return next()
}

function browser(): PushSubscribeRequest {
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${randomBytes(8).toString('hex')}`,
    expirationTime: null,
    keys: {
      p256dh: generateVapidKeys().publicKey,
      auth: randomBytes(16).toString('base64url'),
    },
  }
}

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const servers: HttpServer[] = []

const PUSH = (): InboxConfig => ({
  push: { ...generateVapidKeys(), subject: 'mailto:ops@acme.test' },
})

async function setup(
  inbox: InboxConfig = PUSH(),
  opts: { providers?: ProviderNode['file'][]; environment?: 'web' | 'console' | 'test' } = {}
) {
  const { app, db } = await setupApp({
    inbox,
    providers: opts.providers,
    environment: opts.environment,
  })
  apps.push(app)
  const router = await app.container.make('router')
  const emitter = await app.container.make('emitter')
  const manager = await app.container.make('inbox.manager')

  const logged: Array<{ level: string; args: unknown[] }> = []
  const logger = await app.container.make('logger')
  for (const level of ['warn', 'error', 'info'] as const) {
    logger[level] = ((...args: unknown[]) => {
      logged.push({ level, args })
    }) as any
  }

  router.notifications({ middleware: [fakeAuth] })
  // As the session guard does: the user is set, the event is emitted and
  // not awaited, and the response goes out.
  router.post('/login/:id', (ctx) => {
    const user = { id: Number(ctx.params.id) }
    ;(ctx as any).auth = { user }
    void emitter.emit(LOGIN_SUCCEEDED_EVENT as any, {
      ctx,
      guardName: 'web',
      sessionId: 'session',
      user,
      rememberMeToken: undefined,
    })
    return { ok: true }
  })
  router.post('/logout', (ctx) => {
    const id = ctx.request.header('x-user-id')
    void emitter.emit(LOGGED_OUT_EVENT as any, {
      ctx,
      guardName: 'web',
      user: id ? { id: Number(id) } : null,
      sessionId: 'session',
    })
    return { ok: true }
  })
  // A remember-me cookie signing the user back in on a later request: the
  // guard emits `authentication_succeeded`, never `login_succeeded`.
  router.post('/remembered/:id', (ctx) => {
    const user = { id: Number(ctx.params.id) }
    ;(ctx as any).auth = { user }
    void emitter.emit('session_auth:authentication_succeeded' as any, {
      ctx,
      guardName: 'web',
      sessionId: 'session',
      user,
      rememberMeToken: {},
    })
    return { ok: true }
  })
  // A user model with `withInbox()`, whose inbox target it names itself.
  // Signs in whatever user object the test set (one the JSON body cannot carry).
  const next: { user: unknown; guardName: string } = { user: null, guardName: 'web' }
  router.post('/login-next', (ctx) => {
    void emitter.emit(LOGIN_SUCCEEDED_EVENT as any, {
      ctx,
      guardName: next.guardName,
      sessionId: 'session',
      user: next.user,
      rememberMeToken: undefined,
    })
    return { ok: true }
  })
  router.post('/login-as/:id/:target', (ctx) => {
    const user = {
      id: Number(ctx.params.id),
      inboxTarget: () => ({ type: 'users', id: String(ctx.params.target), tenantId: null }),
    }
    void emitter.emit(LOGIN_SUCCEEDED_EVENT as any, {
      ctx,
      guardName: 'web',
      sessionId: 'session',
      user,
      rememberMeToken: undefined,
    })
    return { ok: true }
  })
  // An app's own sign-out flow (a token guard, say).
  router.post('/custom-logout', async (ctx) => {
    await manager.push.forgetDevice(ctx)
    return { ok: true }
  })
  // A page: what the shared prop says for this request.
  router
    .get('/page', async (ctx) => {
      const prop = shareInbox(ctx).inbox as any
      return { inbox: typeof prop.value === 'function' ? await prop.value() : prop.value }
    })
    .middleware(fakeAuth as any)

  const server = await app.container.make('server')
  server.use([() => import('@adonisjs/core/bodyparser_middleware')])
  await server.boot()
  const httpServer = createServer(server.handle.bind(server))
  servers.push(httpServer)
  const request = supertest(httpServer)

  const send = (req: supertest.Test, user: string | null, cookie?: string | null) => {
    if (user) req.set('x-user-id', user)
    if (cookie) req.set('cookie', cookie)
    return req
  }
  const as = (user: string | null, cookie?: string | null) => ({
    post: (url: string, body: object = {}) =>
      send(request.post(url), user, cookie).set('origin', ORIGIN).send(body),
    get: (url: string) => send(request.get(url), user, cookie),
  })

  /** Turns push on for `user` in a new browser, through the route: its signed cookie. */
  async function subscribe(user: string) {
    const subscription = browser()
    const res = await as(user).post(`${PREFIX}/push/subscribe`, subscription)
    if (res.status !== 200) throw new Error(`subscribe answered ${res.status}`)
    return { endpoint: subscription.endpoint, cookie: deviceCookie(res)!.header }
  }

  const rows = () => db.from('inbox_push_subscriptions').select('*')
  const owners = async () => {
    const all = await rows()
    return all.map((row: any) => `${row.notifiable_type}:${row.notifiable_id}`).sort()
  }
  const logText = () => logged.map((entry) => JSON.stringify(entry.args)).join('\n')

  /** Signs `user` in on the browser of `cookie`, as the guard does, and waits for the listener. */
  async function signIn(user: unknown, cookie: string, guardName = 'web') {
    next.user = user
    next.guardName = guardName
    const res = await as(null, cookie).post('/login-next')
    if (res.status !== 200) throw new Error(`sign-in answered ${res.status}`)
    await manager.push.settled()
  }

  return { app, db, emitter, manager, as, subscribe, signIn, rows, owners, logged, logText }
}

function deviceCookie(res: { headers: Record<string, unknown> }) {
  const raw = ([] as string[]).concat((res.headers['set-cookie'] as string[]) ?? [])
  const line = raw.find((entry) => entry.startsWith(`${PUSH_DEVICE_COOKIE}=`))
  if (!line) return null
  const [pair, ...attributes] = line.split(';').map((part) => part.trim())
  return { header: pair, attributes }
}

function forgot(res: { headers: Record<string, unknown> }) {
  const cookie = deviceCookie(res)
  return (
    cookie !== null &&
    cookie.attributes.some(
      (a) => /^Max-Age=(0|-1)$/i.test(a) || /^Expires=Thu, 01 Jan 1970/i.test(a)
    )
  )
}

test.group('Push | shared browser', (group) => {
  group.each.teardown(async () => {
    for (const s of servers.splice(0)) s.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('a sign-out forgets the cookie on its own response and removes that device only', async ({
    assert,
  }) => {
    const { as, subscribe, manager, owners, rows } = await setup()
    const here = await subscribe('1')
    const elsewhere = await subscribe('1')

    const res = await as('1', here.cookie).post('/logout')
    assert.equal(res.status, 200)
    // Deterministic: forgotten before the response was written.
    assert.isTrue(forgot(res))

    await manager.push.settled()
    assert.deepEqual(await owners(), ['users:1'])
    const [kept] = await rows()
    assert.equal(kept.endpoint, elsewhere.endpoint)
  })

  // A logout on this browser means it stops receiving, whoever the event
  // names: the guard says `user: null` when the request never authenticated.
  test('a sign-out with no user still removes the device of the cookie', async ({ assert }) => {
    const { as, subscribe, manager, owners } = await setup()
    const here = await subscribe('1')

    const res = await as(null, here.cookie).post('/logout')
    assert.equal(res.status, 200)
    assert.isTrue(forgot(res))
    await manager.push.settled()
    assert.deepEqual(await owners(), [])
  })

  test('a sign-out without a device cookie touches nothing', async ({ assert }) => {
    const { as, subscribe, manager, owners } = await setup()
    await subscribe('1')

    const res = await as('1').post('/logout')
    assert.equal(res.status, 200)
    assert.isNull(deviceCookie(res))
    await manager.push.settled()
    assert.deepEqual(await owners(), ['users:1'])
  })

  test("another user's sign-in removes the device at once; the stale cookie is only read", async ({
    assert,
  }) => {
    const { as, subscribe, manager, owners } = await setup()
    const sophies = await subscribe('2')
    await subscribe('1')

    const res = await as(null, sophies.cookie).post('/login/1')
    assert.equal(res.status, 200)
    await manager.push.settled()
    assert.deepEqual(await owners(), ['users:1'])

    // The cookie still names Sophie's (now removed) device: the next page
    // of the user signed in says "not subscribed" and leaves the cookie to
    // the routes that own it (fix round 1).
    const page = await as('1', sophies.cookie).get('/page')
    assert.equal(page.status, 200)
    assert.isFalse(page.body.inbox.push.subscribed)
    assert.isNull(deviceCookie(page))

    // Turning push on again here moves the cookie to the new device.
    const again = await as('1', sophies.cookie).post(`${PREFIX}/push/subscribe`, browser())
    assert.equal(again.status, 200)
    assert.isFalse(forgot(again))
    assert.isNotNull(deviceCookie(again))
  })

  test('the same user signing in again keeps the device and its cookie', async ({ assert }) => {
    const { as, subscribe, manager, owners } = await setup()
    const here = await subscribe('1')

    const res = await as(null, here.cookie).post('/login/1')
    assert.equal(res.status, 200)
    assert.isNull(deviceCookie(res))
    await manager.push.settled()
    assert.deepEqual(await owners(), ['users:1'])

    const page = await as('1', here.cookie).get('/page')
    assert.isTrue(page.body.inbox.push.subscribed)
    assert.isNull(deviceCookie(page))
  })

  // The owner is compared as the package names a notifiable: a model with
  // `withInbox()` gives its own `inboxTarget()`.
  test('the signing-in user is matched by its inbox target when it has one', async ({ assert }) => {
    const { as, subscribe, manager, owners } = await setup()
    const here = await subscribe('1')

    // User 99 whose inbox target is user 1: the same person, kept.
    await as(null, here.cookie).post('/login-as/99/1')
    await manager.push.settled()
    assert.deepEqual(await owners(), ['users:1'])

    // User 1 whose inbox target is user 2: another person, removed.
    await as(null, here.cookie).post('/login-as/1/2')
    await manager.push.settled()
    assert.deepEqual(await owners(), [])
  })

  test('a remember-me re-authentication touches nothing', async ({ assert }) => {
    const { as, subscribe, manager, owners } = await setup()
    const here = await subscribe('1')

    const res = await as(null, here.cookie).post('/remembered/1')
    assert.equal(res.status, 200)
    assert.isNull(deviceCookie(res))
    await manager.push.settled()
    assert.deepEqual(await owners(), ['users:1'])
  })

  test('a signed-out page leaves the device cookie alone', async ({ assert }) => {
    const { as, subscribe, manager, owners } = await setup()
    const here = await subscribe('1')
    const res = await as('1', here.cookie).post('/logout')
    assert.isTrue(forgot(res))
    await manager.push.settled()
    // A browser that still sends a cookie (one of a device of user 1 that
    // was never removed, here re-created) on a signed-out page: untouched.
    const other = await subscribe('1')
    const page = await as(null, other.cookie).get('/page')
    assert.equal(page.status, 200)
    assert.isNull(page.body.inbox)
    assert.isNull(deviceCookie(page))
    assert.deepEqual(await owners(), ['users:1'])
  })

  test('inbox.push.forgetDevice(ctx) removes the device before it resolves', async ({ assert }) => {
    const { as, subscribe, owners } = await setup()
    const here = await subscribe('1')
    await subscribe('2')

    const res = await as('1', here.cookie).post('/custom-logout')
    assert.equal(res.status, 200)
    assert.isTrue(forgot(res))
    // No settled(): the route awaited it.
    assert.deepEqual(await owners(), ['users:2'])
  })

  // Fail open: the guard neither awaits nor catches the emit, so anything
  // thrown would be an unhandled rejection; the sign-in and out go on.
  test('a failing delete never breaks a sign-in or out, and is logged without the endpoint', async ({
    assert,
  }) => {
    const { as, subscribe, manager, logged, logText } = await setup()
    const here = await subscribe('1')
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    try {
      ;(manager.push as any).db = {
        connection: () => {
          throw new Error(`database down at ${here.endpoint}`)
        },
      }
      const out = await as('1', here.cookie).post('/logout')
      assert.equal(out.status, 200)
      const login = await as(null, here.cookie).post('/login/2')
      assert.equal(login.status, 200)
      await manager.push.settled()
      await new Promise((resolve) => setTimeout(resolve, 20))
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
    assert.deepEqual(unhandled, [])
    assert.isAtLeast(logged.filter((entry) => entry.level === 'error').length, 2)
    assert.notInclude(logText(), here.endpoint)
    assert.notInclude(logText(), 'fcm.googleapis.com')
  })

  // Final review M-8: the cookie is gone at once, so the delete is the only
  // link left between the browser and its row: it is tried again.
  test('a sign-out retries a failing delete, three attempts at most, then logs it once', async ({
    assert,
  }) => {
    const { as, subscribe, manager, owners, logged } = await setup()
    const real = (manager.push as any).db
    let calls = 0
    let failures = 0
    ;(manager.push as any).db = {
      connection: (...args: unknown[]) => {
        calls++
        if (failures-- > 0) throw new Error('database blip')
        return real.connection(...args)
      },
    }
    const here = await subscribe('1')
    await subscribe('2')
    calls = 0
    failures = 2
    const res = await as('1', here.cookie).post('/custom-logout')
    assert.isTrue(forgot(res))
    assert.equal(calls, 3)
    assert.deepEqual(await owners(), ['users:2'])
    assert.lengthOf(
      logged.filter((entry) => entry.level === 'error'),
      0
    )

    const there = await subscribe('1')
    calls = 0
    failures = 10
    await as('1', there.cookie).post('/custom-logout')
    assert.equal(calls, 3)
    assert.lengthOf(
      logged.filter((entry) => entry.level === 'error'),
      1
    )
    ;(manager.push as any).db = real
  })

  test('a listener whose synchronous part throws is caught too', async ({ assert }) => {
    const { as, subscribe, manager, logged } = await setup()
    const here = await subscribe('1')
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    try {
      manager.push.forgetDevice = (() => {
        throw new Error('boom')
      }) as any
      ;(manager.push as any).forgetForeignDevice = (() => {
        throw new Error('boom')
      }) as any
      const out = await as('1', here.cookie).post('/logout')
      assert.equal(out.status, 200)
      const login = await as(null, here.cookie).post('/login/2')
      assert.equal(login.status, 200)
      await new Promise((resolve) => setTimeout(resolve, 20))
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
    assert.deepEqual(unhandled, [])
    assert.isAtLeast(logged.filter((entry) => entry.level === 'error').length, 2)
  })

  // Off = zero cost.
  test('no listener is registered while push is off', async ({ assert }) => {
    const off = await setup({})
    assert.equal(off.emitter.listenerCount(LOGIN_SUCCEEDED_EVENT as any), 0)
    assert.equal(off.emitter.listenerCount(LOGGED_OUT_EVENT as any), 0)

    const on = await setup()
    assert.equal(on.emitter.listenerCount(LOGIN_SUCCEEDED_EVENT as any), 1)
    assert.equal(on.emitter.listenerCount(LOGGED_OUT_EVENT as any), 1)
  })

  // Task 8 (kit): a test suite whose environment has no keys (CI, a
  // developer's machine) turns push on with a keyless fakePush(); the
  // sign-in and sign-out listeners and the worker route then work as with
  // keys, and do nothing again once the fake is restored.
  test('a push block without keys: the listeners and the worker follow a keyless fakePush()', async ({
    assert,
  }) => {
    const { as, subscribe, manager, owners } = await setup({
      push: { publicKey: undefined, privateKey: undefined, subject: undefined },
    })
    const worker = async () => {
      const res = await as(null).get(`${PREFIX}/push/worker.js`)
      return res.status
    }
    assert.equal(await worker(), 404)

    const fake = fakePush(manager)
    try {
      assert.equal(await worker(), 200)
      const served = await as(null).get(`${PREFIX}/push/worker.js`)
      assert.include(served.text, "addEventListener('push'")

      const sophies = await subscribe('2')
      await as(null, sophies.cookie).post('/login/1')
      await manager.push.settled()
      assert.deepEqual(await owners(), [])

      const mine = await subscribe('1')
      await as(null, mine.cookie).post('/login/1')
      await manager.push.settled()
      assert.deepEqual(await owners(), ['users:1'])

      const out = await as('1', mine.cookie).post('/logout')
      assert.isTrue(forgot(out))
      await manager.push.settled()
      assert.deepEqual(await owners(), [])

      const kept = await subscribe('1')
      await fake.restore()
      assert.equal(await worker(), 404)
      const after = await as('1', kept.cookie).post('/logout')
      assert.isNull(deviceCookie(after))
      await manager.push.settled()
      assert.deepEqual(await owners(), ['users:1'])
    } finally {
      await fake.restore()
    }
  })

  test('the event names are the session guard’s', ({ assert }) => {
    assert.equal(LOGIN_SUCCEEDED_EVENT, 'session_auth:login_succeeded')
    assert.equal(LOGGED_OUT_EVENT, 'session_auth:logged_out')
  })

  // Fix round 1, I-2: an app that names its owners another way
  // (`resolveNotifiableUsing`) tells the sign-in who the user is.
  test('push.ownerOf decides who signs in, for an app with its own notifiable rule', async ({
    assert,
  }) => {
    const { manager, subscribe, signIn, owners, logged } = await setup({
      push: {
        ...generateVapidKeys(),
        subject: 'mailto:ops@acme.test',
        ownerOf: (user) => ({ type: 'members', id: `m${(user as { id: number }).id}` }),
      },
    })
    manager.resolveNotifiableUsing((ctx) => {
      const id = ctx.request.header('x-user-id')
      return id ? { type: 'members', id: `m${id}` } : null
    })
    const here = await subscribe('1')
    assert.deepEqual(await owners(), ['members:m1'])

    await signIn({ id: 1 }, here.cookie)
    assert.deepEqual(await owners(), ['members:m1'])

    await signIn({ id: 2 }, here.cookie)
    assert.deepEqual(await owners(), [])
    assert.lengthOf(
      logged.filter((entry) => entry.level === 'warn'),
      0,
      'no warning with the hook'
    )
  })

  test('without push.ownerOf, a custom notifiable resolver is warned about once', async ({
    assert,
  }) => {
    const { manager, subscribe, signIn, logged } = await setup()
    const here = await subscribe('1')
    // No resolver: the default rule is the app's rule, nothing to say.
    await signIn({ id: 1 }, here.cookie)
    const warnings = () =>
      logged.filter(
        (entry) => entry.level === 'warn' && JSON.stringify(entry.args).includes('push.ownerOf')
      )
    assert.lengthOf(warnings(), 0)

    manager.resolveNotifiableUsing((ctx) => {
      const id = ctx.request.header('x-user-id')
      return id ? { type: 'users', id } : null
    })
    await signIn({ id: 1 }, here.cookie)
    await signIn({ id: 1 }, here.cookie)
    assert.lengthOf(warnings(), 1)
  })

  // Fix round 1, M-2: a user the sign-in cannot name is someone else: the
  // device of the cookie goes (fail towards privacy).
  test('a signing-in user that cannot be named removes the device', async ({ assert }) => {
    const long = 'x'.repeat(101)
    const cases: Array<
      [string, InboxConfig['push'] extends infer P ? Partial<P> : never, unknown]
    > = [
      [
        'ownerOf throws',
        {
          ownerOf: () => {
            throw new Error('no')
          },
        },
        { id: 1 },
      ],
      [
        'ownerOf rejects',
        {
          ownerOf: async () => {
            throw new Error('no')
          },
        },
        { id: 1 },
      ],
      ['ownerOf answers null', { ownerOf: () => null }, { id: 1 }],
      ['ownerOf answers no id', { ownerOf: () => ({ type: 'users' }) as any }, { id: 1 }],
      ['ownerOf answers a long id', { ownerOf: () => ({ type: 'users', id: long }) }, { id: 1 }],
      [
        'inboxTarget throws',
        {},
        {
          id: 1,
          inboxTarget: () => {
            throw new Error('no')
          },
        },
      ],
      ['inboxTarget answers nothing', {}, { id: 1, inboxTarget: () => null }],
      ['an id too long', {}, { id: long }],
      ['a type too long', {}, { id: 1, inboxTarget: () => ({ type: long, id: '1' }) }],
      ['no id', {}, { name: 'someone' }],
    ]
    for (const [label, push, user] of cases) {
      const { subscribe, signIn, owners } = await setup({
        push: { ...generateVapidKeys(), subject: 'mailto:ops@acme.test', ...(push as object) },
      })
      const here = await subscribe('1')
      await signIn(user, here.cookie)
      assert.deepEqual(await owners(), [], label)
    }
    // Ten apps, each migrated: about 200 ms apiece on MySQL, past the default
    // 2 s. A timeout there left a migration half run and its lock held, and
    // the next test's setup failed on that lock.
  }).timeout(30_000)

  // Fix round 1, M-4: not even a logger that throws gets out.
  test('a logger that throws makes neither forgetDevice reject nor a listener escape', async ({
    assert,
  }) => {
    const { app, as, subscribe, manager } = await setup()
    const here = await subscribe('1')
    const logger = await app.container.make('logger')
    logger.error = (() => {
      throw new Error('the log transport is down')
    }) as any
    ;(manager.push as any).db = {
      connection: () => {
        throw new Error('database down')
      },
    }
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    try {
      const custom = await as('1', here.cookie).post('/custom-logout')
      assert.equal(custom.status, 200)
      const out = await as('1', here.cookie).post('/logout')
      assert.equal(out.status, 200)
      const login = await as(null, here.cookie).post('/login/2')
      assert.equal(login.status, 200)
      await manager.push.settled()
      await new Promise((resolve) => setTimeout(resolve, 20))
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
    assert.deepEqual(unhandled, [])
  })
  // Re-review N-1: a resolver set in a preload (or a provider) is known
  // once the app is ready, so the warning does not wait for a sign-in
  // with a device cookie, which development may never see.
  test('a custom notifiable resolver set before the app is ready is warned about at boot, once', async ({
    assert,
  }) => {
    const early: string[] = []
    /** What a preload does: names the owners another way, before the app is ready. */
    const preload = (named: boolean) =>
      class {
        constructor(protected app: any) {}
        async start() {
          const logger = await this.app.container.make('logger')
          logger.warn = ((...args: unknown[]) => {
            early.push(JSON.stringify(args))
          }) as any
          if (!named) return
          const manager = await this.app.container.make('inbox.manager')
          manager.resolveNotifiableUsing((ctx: HttpContext) => {
            const id = ctx.request.header('x-user-id')
            return id ? { type: 'users', id } : null
          })
        }
      }
    const about = (lines: string[]) => lines.filter((line) => line.includes('push.ownerOf'))
    const named = { providers: [() => Promise.resolve({ default: preload(true) as any })] }

    const { subscribe, signIn, logged } = await setup(PUSH(), { ...named, environment: 'web' })
    assert.lengthOf(about(early), 1, 'warned at boot, before any sign-in')
    const here = await subscribe('1')
    await signIn({ id: 1 }, here.cookie)
    await signIn({ id: 1 }, here.cookie)
    assert.lengthOf(about(logged.map((entry) => JSON.stringify(entry.args))), 0, 'and not again')

    // With the hook, or with no resolver, nothing to say.
    early.length = 0
    await setup(
      { push: { ...generateVapidKeys(), subject: 'mailto:ops@acme.test', ownerOf: () => null } },
      { ...named, environment: 'web' }
    )
    await setup(PUSH(), {
      providers: [() => Promise.resolve({ default: preload(false) as any })],
      environment: 'web',
    })
    assert.lengthOf(about(early), 0)
  })

  // Fix round 1 of Task 5, M-1: sign-ins happen in the web process only;
  // a command or a test suite booting the app is not told at boot (the
  // check command says it in its own output).
  test('the boot warning is for the web process only', async ({ assert }) => {
    const early: string[] = []
    const preload = class {
      constructor(protected app: any) {}
      async start() {
        const logger = await this.app.container.make('logger')
        logger.warn = ((...args: unknown[]) => {
          early.push(JSON.stringify(args))
        }) as any
        const manager = await this.app.container.make('inbox.manager')
        manager.resolveNotifiableUsing(() => null)
      }
    }
    for (const environment of ['console', 'test'] as const) {
      await setup(PUSH(), {
        providers: [() => Promise.resolve({ default: preload as any })],
        environment,
      })
    }
    assert.deepEqual(
      early.filter((line) => line.includes('push.ownerOf')),
      []
    )
  })

  // Re-review N-2: every session guard emits the sign-in; the hook is told
  // which, so an app with an admin guard and a user guard tells them apart.
  test('push.ownerOf is given the guard of the sign-in', async ({ assert }) => {
    const calls: unknown[] = []
    const { subscribe, signIn, owners } = await setup({
      push: {
        ...generateVapidKeys(),
        subject: 'mailto:ops@acme.test',
        ownerOf: (user, { guardName }) => {
          calls.push(guardName)
          const id = (user as { id: number }).id
          return guardName === 'admin' ? { type: 'admins', id } : { type: 'users', id }
        },
      },
    })
    const here = await subscribe('1')
    await signIn({ id: 1 }, here.cookie, 'web')
    assert.deepEqual(await owners(), ['users:1'])
    // Admin 1 is not user 1: the user's device leaves the admin's browser.
    await signIn({ id: 1 }, here.cookie, 'admin')
    assert.deepEqual(await owners(), [])
    assert.deepEqual(calls, ['web', 'admin'])
  })

  // Re-review N-4: the stored owner id is a string; an id the hook or the
  // user gives as a number or a bigint is the same owner.
  test('an owner id given as a number or a bigint is compared as a string', async ({ assert }) => {
    const cases: Array<[string, Partial<NonNullable<InboxConfig['push']>>, unknown]> = [
      ['ownerOf answers a number', { ownerOf: () => ({ type: 'users', id: 1 }) }, { id: 1 }],
      ['ownerOf answers a bigint', { ownerOf: () => ({ type: 'users', id: 1n }) }, { id: 1 }],
      ['a user whose id is a bigint', {}, { id: 1n }],
    ]
    for (const [label, push, user] of cases) {
      const { subscribe, signIn, owners } = await setup({
        push: { ...generateVapidKeys(), subject: 'mailto:ops@acme.test', ...push },
      })
      const here = await subscribe('1')
      await signIn(user, here.cookie)
      assert.deepEqual(await owners(), ['users:1'], label)
    }
  })

  // Re-review N-5: a hook that throws removes the device (the user cannot
  // be named), and the log says so rather than "failed to forget".
  test('a hook that throws is logged as removing the device', async ({ assert }) => {
    const { subscribe, signIn, owners, logText } = await setup({
      push: {
        ...generateVapidKeys(),
        subject: 'mailto:ops@acme.test',
        ownerOf: () => {
          throw new Error('no such member')
        },
      },
    })
    const here = await subscribe('1')
    await signIn({ id: 1 }, here.cookie)
    assert.deepEqual(await owners(), [])
    const text = logText()
    assert.notInclude(text, 'failed to forget')
    assert.include(text, 'no such member')
    assert.include(text, 'removed the push device of this browser')
  })
})

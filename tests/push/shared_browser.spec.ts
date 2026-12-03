import { createServer, type Server as HttpServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { test } from '@japa/runner'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import supertest from 'supertest'

import { shareInbox } from '../../src/http/shared_props.js'
import { generateVapidKeys } from '../../src/push/keys.js'
import { PUSH_DEVICE_COOKIE } from '../../src/push/push_manager.js'
import { LOGGED_OUT_EVENT, LOGIN_SUCCEEDED_EVENT } from '../../src/push/session_listeners.js'
import type { InboxConfig, PushSubscribeRequest } from '../../src/types.js'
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

async function setup(inbox: InboxConfig = PUSH()) {
  const { app, db } = await setupApp({ inbox })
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

  return { app, db, emitter, manager, as, subscribe, rows, owners, logged, logText }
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

  test("another user's sign-in removes the device at once; the next page forgets the cookie", async ({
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
    // of the user signed in says "not subscribed" and forgets it.
    const page = await as('1', sophies.cookie).get('/page')
    assert.equal(page.status, 200)
    assert.isFalse(page.body.inbox.push.subscribed)
    assert.isTrue(forgot(page))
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

  test('the event names are the session guard’s', ({ assert }) => {
    assert.equal(LOGIN_SUCCEEDED_EVENT, 'session_auth:login_succeeded')
    assert.equal(LOGGED_OUT_EVENT, 'session_auth:logged_out')
  })
})

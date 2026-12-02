import { createServer, type Server as HttpServer } from 'node:http'
import { test } from '@japa/runner'
import { ExceptionHandler, type HttpContext } from '@adonisjs/core/http'
import supertest from 'supertest'
import { configProvider } from '@adonisjs/core'
import { CookieClient } from '@adonisjs/core/http'
import { SessionClient } from '@adonisjs/session/client'

import { ToastAction } from '../../src/toast/toast_action.js'
import { flashToasts } from '../../src/toast/flash.js'
import { assertNoToasts, assertToast, readToasts } from '../../src/testing/main.js'
import { setupApp, teardownApp } from '../helpers.js'

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const servers: HttpServer[] = []

async function setup(opts: { sessionStore?: 'cookie' | 'memory' } = {}) {
  const { app } = await setupApp(opts)
  apps.push(app)
  const router = await app.container.make('router')
  router.get('/json', (ctx: HttpContext) => {
    ctx.toast
      .success('Ação concluída')
      .description('Salvo')
      .action(ToastAction.make('Undo').event('undo'))
    return { ok: true }
  })
  router.get('/quiet', () => ({ ok: true }))
  // What an Inertia visit answers: the page object, with the flash.
  router.get('/page', (ctx: HttpContext) => {
    ctx.toast.info('Rendered')
    return { component: 'Home', props: {}, flash: flashToasts(ctx) }
  })
  router.get('/redirect', (ctx: HttpContext) => {
    ctx.toast.warning('After redirect')
    return ctx.response.redirect().toPath('/page')
  })
  const server = await app.container.make('server')
  server.use([
    () => import('@adonisjs/session/session_middleware'),
    () => import('../../src/toast/toast_middleware.js'),
  ])
  server.errorHandler(async () => ({ default: ExceptionHandler }))
  await server.boot()
  const http = createServer(server.handle.bind(server))
  servers.push(http)
  const request = supertest(http)
  const jar = new Map<string, string>()
  const get = async (url: string) => {
    const req = request.get(url)
    // A fetch-like call for the JSON route (header delivery), an Inertia visit otherwise.
    if (url === '/json') req.set('Accept', 'application/json')
    else req.set('X-Inertia', 'true')
    if (jar.size > 0) req.set('Cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '))
    const res = await req
    for (const cookie of (res.headers['set-cookie'] as unknown as string[] | undefined) ?? []) {
      const [pair] = cookie.split(';')
      const index = pair.indexOf('=')
      jar.set(pair.slice(0, index), pair.slice(index + 1))
    }
    return res
  }
  /**
   * What the Japa session plugin attaches to an api-client response: the
   * session the response wrote, read back from the store, so
   * `response.flashMessages()` returns what the request flashed.
   */
  const withSessionBag = async (res: Awaited<ReturnType<typeof get>>) => {
    const config = await configProvider.resolve<any>(app, app.config.get('session'))
    const cookie = ((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []).find(
      (c) => c.startsWith(`${config.cookieName}=`)
    )
    const raw = decodeURIComponent(cookie!.split(';')[0].split('=').slice(1).join('='))
    const encryption = await app.container.make('encryption')
    const sessionId = new CookieClient(encryption as any).parse(config.cookieName, raw)
    const bag = await new SessionClient(config.stores.memory()).load(sessionId)
    return {
      headers: () => res.headers as Record<string, unknown>,
      body: () => res.body,
      flashMessages: () => bag.flashMessages,
      flashMessage: (key: string) => bag.flashMessages[key],
    }
  }
  return { get, withSessionBag }
}

/** Fails like @japa/assert does, so a failing helper can be observed. */
const failing = () => {
  const messages: string[] = []
  return {
    messages,
    assert: {
      fail(message: string) {
        messages.push(message)
        throw new Error(message)
      },
    },
  }
}

test.group('testing helpers', (group) => {
  group.each.teardown(async () => {
    for (const s of servers.splice(0)) s.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('read and assert toasts of a JSON response (header)', async ({ assert }) => {
    const { get } = await setup()
    const res = await get('/json')
    const toasts = readToasts(res)
    assert.lengthOf(toasts, 1)
    assert.equal(toasts[0].title, 'Ação concluída')
    assertToast(assert, res, { type: 'success', title: 'Ação concluída' })
    assertToast(assert, res, { actions: [{ label: 'Undo', event: 'undo' }] })
    assertToast(assert, res, (toast) => toast.description === 'Salvo')
    assert.throws(() => assertNoToasts(failing().assert, res), /Expected no toasts/)
  })

  test('read and assert toasts of an Inertia page (flash)', async ({ assert }) => {
    const { get } = await setup()
    const res = await get('/page')
    assert.deepEqual(
      readToasts(res).map((t) => t.title),
      ['Rendered']
    )
    assertToast(assert, res, { type: 'info', title: 'Rendered' })
  })

  test('a toast flashed by a redirect shows on the next rendered page', async ({ assert }) => {
    const { get } = await setup()
    const redirect = await get('/redirect')
    assert.equal(redirect.status, 302)
    assertNoToasts(assert, redirect)
    assertToast(assert, await get('/page'), { title: 'After redirect', type: 'warning' })
  })

  test('reads the toasts a redirect flashed, from the Japa session plugin', async ({ assert }) => {
    const { get, withSessionBag } = await setup({ sessionStore: 'memory' })
    const redirect = await withSessionBag(await get('/redirect'))
    assert.equal(redirect.headers().location, '/page')
    assertToast(assert, redirect, { title: 'After redirect', type: 'warning' })
    assert.lengthOf(readToasts(redirect), 1)
    // A custom flash key is honoured, and other keys are not toasts.
    assert.deepEqual(readToasts(redirect, { flashKey: 'other' }), [])
    // Read once by id, also when the flash shape is `{ toasts }`.
    const [toast] = readToasts(redirect)
    const doubled = {
      headers: {},
      body: { flash: { notifications: { toasts: [toast] } } },
      flashMessages: () => ({ notifications: { toasts: [toast] } }),
    }
    assert.lengthOf(readToasts(doubled), 1)
    // A response without the plugin's session bag is read as before.
    const broken = {
      headers: {},
      flashMessages: () => {
        throw new TypeError('no sessionBag')
      },
    }
    assert.deepEqual(readToasts(broken), [])
  })

  test('assertNoToasts passes without toasts', async ({ assert }) => {
    const { get } = await setup()
    assertNoToasts(assert, await get('/quiet'))
    assert.deepEqual(readToasts({ headers: {} }), [])
  })

  test('a mismatch fails with the toasts that were delivered', async ({ assert }) => {
    const { get } = await setup()
    const res = await get('/json')
    const { assert: fake, messages } = failing()
    assert.throws(() => assertToast(fake, res, { type: 'error' }), /Expected a toast matching/)
    assert.include(messages[0], 'Ação concluída')
    assert.throws(
      () => assertToast(fake, res, { actions: [{ label: 'Redo' }] }),
      /Expected a toast matching/
    )
    assert.throws(() => assertToast(fake, res, () => false), /accepted by the predicate/)
  })

  test('works with method-style responses and plain objects', async ({ assert }) => {
    const { get } = await setup()
    const res = await get('/json')
    const apiResponse = { headers: () => res.headers, body: () => res.body }
    assertToast(assert, apiResponse, { title: 'Ação concluída' })
    // Header names are matched case-insensitively and may be arrays.
    const header = res.headers['x-notifications-toasts']
    assertToast(assert, { headers: { 'X-NOTIFICATIONS-TOASTS': [header] } }, { type: 'success' })
    // A page serialized as a string, with the app's own flashKey.
    const page = JSON.stringify({ props: { flash: { alerts: { toasts: [{ title: 'Z' }] } } } })
    assertToast(assert, { headers: {}, body: page }, { title: 'Z' }, { flashKey: 'alerts' })
    assertNoToasts(assert, { headers: {}, body: page })
  })

  test('a malformed header or body fails with a clear message', async ({ assert }) => {
    const bad = (headers: Record<string, unknown>, body?: unknown) => () =>
      readToasts({ headers, body })
    assert.throws(
      bad({ 'x-notifications-toasts': '%%% not base64' }),
      /X-Notifications-Toasts header is not valid base64 JSON: %%% not base64/
    )
    const notJson = Buffer.from('nope').toString('base64')
    assert.throws(bad({ 'x-notifications-toasts': notJson }), /not valid base64 JSON/)
    const notArray = Buffer.from('{"a":1}').toString('base64')
    assert.throws(bad({ 'x-notifications-toasts': notArray }), /not valid base64 JSON/)
    assert.throws(
      bad({ 'x-notifications-toasts': 42 }),
      /X-Notifications-Toasts header is not a string/
    )
    assert.throws(bad({}, '{"props": '), /body is not valid JSON: \{"props": /)
    // Plain text (an HTML page) is simply not an Inertia page.
    assert.deepEqual(readToasts({ headers: {}, body: '<p>hi</p>' }), [])
    const long = 'x'.repeat(200)
    const message = (() => {
      try {
        readToasts({ headers: { 'x-notifications-toasts': long } })
      } catch (error) {
        return (error as Error).message
      }
      return ''
    })()
    assert.isTrue(message.endsWith('x'.repeat(80)) && !message.includes('x'.repeat(81)))
  })

  test('a toast found in the header and the flash is read once, by id', async ({ assert }) => {
    const toast = { id: 'a', title: 'Same' }
    const header = Buffer.from(JSON.stringify([toast, { id: 'b', title: 'Other' }])).toString(
      'base64'
    )
    const body = {
      flash: { notifications: { toasts: [toast, { title: 'No id' }, { title: 'No id' }] } },
    }
    const toasts = readToasts({ headers: { 'X-Notifications-Toasts': header }, body })
    assert.deepEqual(
      toasts.map((t) => t.title),
      ['Same', 'Other', 'No id', 'No id']
    )
  })

  test('matchers: exact array length and order, undefined means absent', async ({ assert }) => {
    const response = {
      headers: {},
      body: {
        flash: {
          notifications: {
            toasts: [{ id: 'a', title: 'T', actions: [{ label: 'A' }, { label: 'B' }] }],
          },
        },
      },
    }
    assertToast(assert, response, { actions: [{ label: 'A' }, { label: 'B' }] })
    assert.throws(() => assertToast(failing().assert, response, { actions: [{ label: 'A' }] }))
    assert.throws(() =>
      assertToast(failing().assert, response, { actions: [{ label: 'B' }, { label: 'A' }] })
    )
    assertToast(assert, response, { description: undefined })
    assert.throws(() => assertToast(failing().assert, response, { title: undefined }))
  })

  test('a toast sent without data reads as data {}, as the client sees it', async ({ assert }) => {
    const response = {
      headers: {},
      body: { flash: { notifications: { toasts: [{ id: 'a', title: 'T' }] } } },
    }
    const [toast] = readToasts(response)
    assert.deepEqual(toast.data, {})
    assertToast(assert, response, { title: 'T', data: {} })
    assert.throws(() => assertToast(failing().assert, response, { data: { a: 1 } }))
  })
})

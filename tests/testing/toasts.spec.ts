import { createServer, type Server as HttpServer } from 'node:http'
import { test } from '@japa/runner'
import { ExceptionHandler, type HttpContext } from '@adonisjs/core/http'
import supertest from 'supertest'

import { ToastAction } from '../../src/toast/toast_action.js'
import { flashToasts } from '../../src/toast/flash.js'
import { assertNoToasts, assertToast, readToasts } from '../../src/testing/main.js'
import { setupApp, teardownApp } from '../helpers.js'

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const servers: HttpServer[] = []

async function setup() {
  const { app } = await setupApp({})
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
    if (url !== '/json') req.set('X-Inertia', 'true')
    if (jar.size > 0) req.set('Cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '))
    const res = await req
    for (const cookie of (res.headers['set-cookie'] as unknown as string[] | undefined) ?? []) {
      const [pair] = cookie.split(';')
      const index = pair.indexOf('=')
      jar.set(pair.slice(0, index), pair.slice(index + 1))
    }
    return res
  }
  return { get }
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
})

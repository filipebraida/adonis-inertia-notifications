import { createServer, type Server as HttpServer } from 'node:http'
import { test } from '@japa/runner'
import type { HttpContext } from '@adonisjs/core/http'
import supertest from 'supertest'

import { flashToasts } from '../../src/toast/flash.js'
import type { InboxConfig } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const servers: HttpServer[] = []

const decode = (header: string) => JSON.parse(Buffer.from(header, 'base64').toString('utf8'))

/**
 * Real app over real HTTP, with the session and toast middleware in the
 * server stack. `/render` stands in for an Inertia render: it returns what
 * the app's InertiaMiddleware would spread into the page's `flash`.
 */
async function setup(inbox?: InboxConfig) {
  const { app } = await setupApp({ inbox })
  apps.push(app)

  const router = await app.container.make('router')
  router.get('/redirect', (ctx: HttpContext) => {
    ctx.toast.success('A')
    return ctx.response.redirect().toPath('/render')
  })
  router.get('/conflict', (ctx: HttpContext) => {
    ctx.toast.success('C')
    ctx.response.header('X-Inertia-Location', '/elsewhere')
    ctx.response.status(409)
    return ''
  })
  router.get('/render', (ctx: HttpContext) => flashToasts(ctx))
  router.get('/render-with-toast', (ctx: HttpContext) => {
    ctx.toast.success('B')
    return flashToasts(ctx)
  })
  router.get('/json', (ctx: HttpContext) => {
    ctx.toast.success('Ação concluída').description('Configuração salva')
    return { ok: true }
  })
  router.get('/html', (ctx: HttpContext) => {
    ctx.toast.success('lost')
    return '<p>hi</p>'
  })
  router.get('/plain', () => ({ ok: true }))

  const server = await app.container.make('server')
  server.use([
    () => import('@adonisjs/session/session_middleware'),
    () => import('../../src/toast/toast_middleware.js'),
  ])
  await server.boot()
  const httpServer = createServer(server.handle.bind(server))
  servers.push(httpServer)

  return { agent: browser(httpServer) }
}

/**
 * Keeps the cookies between requests like a browser would. supertest's own
 * agent drops them here because the session cookie is `Secure` and the test
 * server speaks plain HTTP.
 */
function browser(httpServer: HttpServer) {
  const request = supertest(httpServer)
  const jar = new Map<string, string>()
  return {
    get(url: string) {
      const req = request.get(url)
      if (jar.size > 0) {
        req.set('Cookie', [...jar].map(([name, value]) => `${name}=${value}`).join('; '))
      }
      return {
        set(name: string, value: string) {
          req.set(name, value)
          return this
        },
        then<T>(resolve: (res: supertest.Response) => T, reject?: (error: unknown) => unknown) {
          return req
            .then((res) => {
              const cookies = res.headers['set-cookie'] as unknown as string[] | undefined
              for (const cookie of cookies ?? []) {
                const [pair] = cookie.split(';')
                const index = pair.indexOf('=')
                jar.set(pair.slice(0, index), pair.slice(index + 1))
              }
              return res
            })
            .then(resolve, reject)
        },
      }
    },
  }
}

/** The body of the next page render. */
async function rendered(agent: ReturnType<typeof browser>) {
  const res = await agent.get('/render')
  return res.body
}

const titles = (body: any, key = 'notifications') =>
  (body[key]?.toasts ?? []).map((t: { title: string }) => t.title)

test.group('Toast flow', (group) => {
  group.each.teardown(async () => {
    for (const s of servers.splice(0)) s.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('a toast before a redirect is flashed to the next request only', async ({ assert }) => {
    const { agent } = await setup()
    const res = await agent.get('/redirect')
    assert.equal(res.status, 302)
    assert.isUndefined(res.headers['x-notifications-toasts'])

    const next = await agent.get('/render')
    assert.deepEqual(titles(next.body), ['A'])
    assert.lengthOf(next.body.notifications.toasts[0].id, 36)

    const after = await agent.get('/render')
    assert.deepEqual(after.body, {})
  })

  test('a 409 with X-Inertia-Location also flashes', async ({ assert }) => {
    const { agent } = await setup()
    const res = await agent.get('/conflict').set('X-Inertia', 'true')
    assert.equal(res.status, 409)
    assert.deepEqual(titles(await rendered(agent)), ['C'])
  })

  test('a toast rendered in the same request shows once (Review Focus 5)', async ({ assert }) => {
    const { agent } = await setup()
    const res = await agent.get('/render-with-toast')
    assert.deepEqual(titles(res.body), ['B'])
    assert.isUndefined(res.headers['x-notifications-toasts'])

    const next = await agent.get('/render')
    assert.deepEqual(next.body, {})
  })

  test('JSON responses carry the toasts in a base64 header (UTF-8 safe)', async ({ assert }) => {
    const { agent } = await setup()
    const res = await agent.get('/json')
    assert.deepEqual(res.body, { ok: true })
    const toasts = decode(res.headers['x-notifications-toasts'])
    assert.lengthOf(toasts, 1)
    assert.containsSubset(toasts[0], {
      type: 'success',
      title: 'Ação concluída',
      description: 'Configuração salva',
      duration: 5000,
      actions: [],
    })

    // Delivered in the header, so nothing is left for the next page.
    assert.deepEqual(await rendered(agent), {})
  })

  test('Inertia visits returning JSON do not get the header', async ({ assert }) => {
    const { agent } = await setup()
    const res = await agent.get('/json').set('X-Inertia', 'true')
    assert.isUndefined(res.headers['x-notifications-toasts'])
    assert.deepEqual(await rendered(agent), {})
  })

  test('other responses discard the queue', async ({ assert }) => {
    const { agent } = await setup()
    const res = await agent.get('/html')
    assert.isUndefined(res.headers['x-notifications-toasts'])
    assert.deepEqual(await rendered(agent), {})
  })

  test('without toasts there is no header and no flash', async ({ assert }) => {
    const { agent } = await setup()
    const res = await agent.get('/plain')
    assert.isUndefined(res.headers['x-notifications-toasts'])
    assert.deepEqual(await rendered(agent), {})
  })

  test('flashKey comes from the config', async ({ assert }) => {
    const { agent } = await setup({ flashKey: 'alerts' })
    await agent.get('/redirect')
    const next = await agent.get('/render')
    assert.deepEqual(Object.keys(next.body), ['alerts'])
    assert.deepEqual(titles(next.body, 'alerts'), ['A'])
  })
})

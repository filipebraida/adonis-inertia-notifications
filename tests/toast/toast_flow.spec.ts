import { createServer, type Server as HttpServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { test } from '@japa/runner'
import { ExceptionHandler, type HttpContext } from '@adonisjs/core/http'
import supertest from 'supertest'
import vine from '@vinejs/vine'
import { HttpContextFactory } from '@adonisjs/core/factories/http'

import { flashToasts } from '../../src/toast/flash.js'
import ToastMiddleware from '../../src/toast/toast_middleware.js'
import { ToastAction } from '../../src/toast/toast_action.js'
import { ToastQueue } from '../../src/toast/toast_queue.js'
import type { InboxConfig } from '../../src/types.js'
import type { ToastData } from '../../src/wire.js'
import { setupApp, teardownApp } from '../helpers.js'

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const servers: HttpServer[] = []

/**
 * Stands in for `ctx.i18n` of an app with @adonisjs/i18n and its locale
 * middleware: only the keys below exist.
 */
const MESSAGES: Record<string, string> = {
  'toasts.saved': 'Salvo: {name}',
  'toasts.saved_body': '{count} linhas gravadas',
  'toasts.open': 'Abrir {name}',
}
const fill = (text: string, values?: object) =>
  text.replace(/\{(\w+)\}/g, (_, name: string) => String((values as any)?.[name]))
function withI18n(ctx: HttpContext) {
  Object.defineProperty(ctx, 'i18n', {
    configurable: true,
    value: {
      hasMessage: (key: string) => Object.hasOwn(MESSAGES, key),
      formatMessage: (key: string, values?: object) => fill(MESSAGES[key], values),
      formatRawMessage: (text: string, values?: object) => fill(text, values),
    },
  })
}
function translatedToast(ctx: HttpContext) {
  withI18n(ctx)
  ctx.toast
    .success('toasts.saved')
    .values({ name: 'Fatura' })
    .description('toasts.saved_body', { count: 2 })
    .action(ToastAction.make('toasts.open', { name: 'Fatura' }).url('/invoices/1'))
}

const decode = (header: string) => JSON.parse(Buffer.from(header, 'base64').toString('utf8'))

/**
 * Real app over real HTTP, with the session and toast middleware in the
 * server stack. `/render` stands in for an Inertia render: it returns what
 * the app's InertiaMiddleware would spread into the page's `flash`.
 */
async function setup(
  inbox?: InboxConfig,
  opts: { session?: boolean; sessionStore?: 'cookie' | 'memory' } = {}
) {
  const { app } = await setupApp({ inbox, sessionStore: opts.sessionStore })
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
  router.get('/i18n/redirect', (ctx: HttpContext) => {
    translatedToast(ctx)
    return ctx.response.redirect().toPath('/render')
  })
  router.get('/i18n/render', (ctx: HttpContext) => {
    translatedToast(ctx)
    return flashToasts(ctx)
  })
  router.get('/i18n/json', (ctx: HttpContext) => {
    translatedToast(ctx)
    return { ok: true }
  })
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
  router.get('/no-content', (ctx: HttpContext) => {
    ctx.toast.success('Deleted')
    return ctx.response.noContent()
  })
  router.get('/empty', (ctx: HttpContext) => {
    ctx.toast.success('Empty')
  })
  router.get('/text', (ctx: HttpContext) => {
    ctx.toast.info('Text')
    ctx.response.header('Content-Type', 'text/plain')
    return 'done'
  })
  router.get('/error-text', (ctx: HttpContext) => {
    ctx.toast.error('Nope')
    return ctx.response.status(422).send('nope')
  })
  router.get('/download', (ctx: HttpContext) => {
    ctx.toast.success('Exported')
    return ctx.response.attachment(fileURLToPath(new URL('../../package.json', import.meta.url)))
  })
  router.get('/poll', () => ({ counts: 1 }))
  // A stream: the handler writes the head itself, as an SSE endpoint does.
  router.get('/stream', (ctx: HttpContext) => {
    ctx.toast.info('Streamed')
    ctx.response.response.writeHead(200, { 'Content-Type': 'text/plain' })
    ctx.response.response.end('data')
  })
  router.get('/many', (ctx: HttpContext) => {
    // Each toast is about 1.5 KB once encoded: together far over the limit.
    for (let i = 0; i < 12; i++) ctx.toast.info(`Toast ${i} ${'x'.repeat(900)}`)
    return ctx.response.noContent()
  })
  router.get('/dto', (ctx: HttpContext) => {
    ctx.toast.success('X')
    return new (class Dto {
      a = 1
    })()
  })
  router.get('/a', (ctx: HttpContext) => {
    ctx.toast.success('A')
    return ctx.response.redirect().toPath('/b')
  })
  router.get('/b', (ctx: HttpContext) => ctx.response.redirect().toPath('/c'))
  router.get('/render-then-redirect', (ctx: HttpContext) => {
    // Rendered toasts must not ride the redirect too.
    flashToasts(ctx)
    return ctx.response.redirect().toPath('/render')
  })

  router.get('/invalid', async (ctx: HttpContext) => {
    ctx.toast.error('Fix the form')
    // The same error a failed `request.validateUsing()` throws.
    await vine.create({ name: vine.string() }).validate({})
  })

  const server = await app.container.make('server')
  server.use([
    ...(opts.session === false ? [] : [() => import('@adonisjs/session/session_middleware')]),
    () => import('../../src/toast/toast_middleware.js'),
  ])
  // The stock handler, so a validation error becomes a redirect back with
  // the session macro, as in an app.
  server.errorHandler(async () => ({ default: ExceptionHandler }))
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
        then<T1 = supertest.Response, T2 = never>(
          resolve?: ((res: supertest.Response) => T1 | PromiseLike<T1>) | null,
          reject?: ((error: unknown) => T2 | PromiseLike<T2>) | null
        ): Promise<T1 | T2> {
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

async function status(req: PromiseLike<{ status: number }>) {
  const res = await req
  return res.status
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
    const res = await agent.get('/json').set('Sec-Fetch-Mode', 'cors')
    assert.deepEqual(res.body, { ok: true })
    const toasts = decode(res.headers['x-notifications-toasts'])
    assert.lengthOf(toasts, 1)
    assert.containsSubset(toasts[0], {
      type: 'success',
      title: 'Ação concluída',
      description: 'Configuração salva',
      actions: [],
    })
    // No duration set, so the client picks its own default.
    assert.notProperty(toasts[0], 'duration')

    // Delivered in the header, so nothing is left for the next page.
    assert.deepEqual(await rendered(agent), {})
  })

  test('Inertia visits returning JSON do not get the header', async ({ assert }) => {
    const { agent } = await setup()
    const res = await agent.get('/json').set('X-Inertia', 'true')
    assert.isUndefined(res.headers['x-notifications-toasts'])
    assert.deepEqual(await rendered(agent), {})
  })

  test('any programmatic answer carries the toasts in the header, never also flashed', async ({
    assert,
  }) => {
    const { agent } = await setup()
    for (const [url, title, code] of [
      ['/no-content', 'Deleted', 204],
      ['/empty', 'Empty', 200],
      ['/text', 'Text', 200],
      ['/html', 'lost', 200],
      ['/error-text', 'Nope', 422],
    ] as const) {
      const res = await agent.get(url).set('Sec-Fetch-Mode', 'cors').set('Sec-Fetch-Dest', 'empty')
      assert.equal(res.status, code, url)
      const header = res.headers['x-notifications-toasts']
      assert.isString(header, url)
      assert.deepEqual(
        decode(header).map((t: ToastData) => t.title),
        [title],
        url
      )
      assert.deepEqual(await rendered(agent), {}, url)
    }
  })

  test('an Inertia request answered without a page discards the queue', async ({ assert }) => {
    const { agent } = await setup()
    const res = await agent.get('/no-content').set('X-Inertia', 'true')
    assert.isUndefined(res.headers['x-notifications-toasts'])
    assert.deepEqual(await rendered(agent), {})
  })

  test('programmatic without Sec-Fetch headers: X-Requested-With, or an Accept preferring JSON', async ({
    assert,
  }) => {
    const { agent } = await setup()
    const xhr = await agent.get('/no-content').set('X-Requested-With', 'XMLHttpRequest')
    assert.isString(xhr.headers['x-notifications-toasts'])
    const json = await agent.get('/no-content').set('Accept', 'application/json, text/plain, */*')
    assert.isString(json.headers['x-notifications-toasts'])
    assert.deepEqual(await rendered(agent), {})
  })

  test('a navigation (Sec-Fetch-Mode navigate, an HTML Accept, or no hint) flashes instead', async ({
    assert,
  }) => {
    const { agent } = await setup()
    const navigate = await agent
      .get('/text')
      .set('Sec-Fetch-Mode', 'navigate')
      .set('Sec-Fetch-Dest', 'document')
      // A browser navigation also accepts anything; Sec-Fetch-Mode decides.
      .set('Accept', 'application/json, */*')
    assert.isUndefined(navigate.headers['x-notifications-toasts'])
    assert.deepEqual(titles(await rendered(agent)), ['Text'])

    const html = await agent.get('/html').set('Accept', 'text/html,application/xhtml+xml,*/*;q=0.8')
    assert.isUndefined(html.headers['x-notifications-toasts'])
    assert.deepEqual(titles(await rendered(agent)), ['lost'])

    const bare = await agent.get('/no-content')
    assert.isUndefined(bare.headers['x-notifications-toasts'])
    assert.deepEqual(titles(await rendered(agent)), ['Deleted'])
    // Shown once.
    assert.deepEqual(await rendered(agent), {})
  })

  test('a file download by navigation keeps its toast for the next page', async ({ assert }) => {
    const { agent } = await setup()
    const res = await agent.get('/download').set('Sec-Fetch-Mode', 'navigate')
    assert.equal(res.status, 200)
    assert.include(String(res.headers['content-disposition']), 'attachment')
    assert.isUndefined(res.headers['x-notifications-toasts'])
    assert.deepEqual(titles(await rendered(agent)), ['Exported'])
  })

  test('redirect, then a polled JSON request, then a page: the toast shows exactly once', async ({
    assert,
  }) => {
    const { agent } = await setup()
    await agent.get('/redirect')
    // The poll lands first: it carries the redirect's toast in its header.
    const poll = await agent.get('/poll').set('Sec-Fetch-Mode', 'cors')
    assert.deepEqual(
      decode(poll.headers['x-notifications-toasts']).map((t: ToastData) => t.title),
      ['A']
    )
    assert.deepEqual(await rendered(agent), {})
  })

  test('redirect, then an EventSource lands first: the toast waits for the page', async ({
    assert,
  }) => {
    const { agent } = await setup()
    await agent.get('/redirect')
    // What an EventSource (the Transmit stream) sends: nothing reads its headers.
    const stream = await agent
      .get('/poll')
      .set('Accept', 'text/event-stream')
      .set('Sec-Fetch-Mode', 'cors')
      .set('Sec-Fetch-Dest', 'empty')
    assert.isUndefined(stream.headers['x-notifications-toasts'])
    assert.deepEqual(titles(await rendered(agent)), ['A'])
    assert.deepEqual(await rendered(agent), {})
  })

  test('redirect, then a subresource (an image) lands first: the toast waits for the page', async ({
    assert,
  }) => {
    const { agent } = await setup()
    await agent.get('/redirect')
    const image = await agent
      .get('/poll')
      .set('Accept', 'image/avif,image/webp,*/*')
      .set('Sec-Fetch-Mode', 'no-cors')
      .set('Sec-Fetch-Dest', 'image')
    assert.isUndefined(image.headers['x-notifications-toasts'])
    assert.deepEqual(titles(await rendered(agent)), ['A'])
    assert.deepEqual(await rendered(agent), {})
  })

  test('a response whose headers were already sent is left alone; its toast waits', async ({
    assert,
  }) => {
    const { agent } = await setup()
    const res = await agent
      .get('/stream')
      .set('Accept', 'application/json')
      .set('Sec-Fetch-Dest', 'empty')
    assert.equal(res.text, 'data')
    assert.isUndefined(res.headers['x-notifications-toasts'])
  })

  test('a fetch (destination empty, Accept JSON) still gets the header', async ({ assert }) => {
    const { agent } = await setup()
    const res = await agent
      .get('/no-content')
      .set('Accept', 'application/json')
      .set('Sec-Fetch-Mode', 'cors')
      .set('Sec-Fetch-Dest', 'empty')
    assert.deepEqual(
      decode(res.headers['x-notifications-toasts']).map((t: ToastData) => t.title),
      ['Deleted']
    )
    assert.deepEqual(await rendered(agent), {})
  })

  test('redirect, then a navigation download, then a page: the toasts are carried on', async ({
    assert,
  }) => {
    const { agent } = await setup()
    await agent.get('/redirect')
    const download = await agent.get('/download').set('Sec-Fetch-Mode', 'navigate')
    assert.isUndefined(download.headers['x-notifications-toasts'])
    assert.deepEqual(titles(await rendered(agent)), ['A', 'Exported'])
    assert.deepEqual(await rendered(agent), {})
  })

  test('the header stays under 8 KB: the newest that fit go in it, the rest are flashed', async ({
    assert,
  }) => {
    // The memory store: 12 KB of flashed toasts would not fit in a session cookie.
    const { agent } = await setup(undefined, { sessionStore: 'memory' })
    const res = await agent.get('/many').set('Sec-Fetch-Mode', 'cors')
    const header: string = res.headers['x-notifications-toasts']
    assert.isAtMost(header.length, 8192)
    const kept = decode(header).map((t: ToastData) => t.title.split(' ').slice(0, 2).join(' '))
    assert.isAbove(kept.length, 0)
    assert.isBelow(kept.length, 12)
    // The newest, in the order they were queued.
    assert.deepEqual(
      kept,
      Array.from({ length: kept.length }, (_, i) => `Toast ${12 - kept.length + i}`)
    )
    // The older ones are carried to the next page instead of being lost.
    const rest = titles(await rendered(agent)).map((t: string) =>
      t.split(' ').slice(0, 2).join(' ')
    )
    assert.deepEqual(
      rest,
      Array.from({ length: 12 - kept.length }, (_, i) => `Toast ${i}`)
    )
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

  test('is typed under the default key, or under the key the app names', async ({ assert }) => {
    await setup({ flashKey: 'alerts' })
    const ctx = new HttpContextFactory().create()
    Object.defineProperty(ctx, 'toast', { value: new ToastQueue() })
    ctx.toast.success('Saved')

    const flash: { alerts?: { toasts: ToastData[] } } = flashToasts<'alerts'>(ctx)
    assert.deepEqual(
      flash.alerts?.toasts.map(({ title }) => title),
      ['Saved']
    )

    const byDefault = flashToasts(ctx)
    // @ts-expect-error the default key is `notifications`, so another key is a type error
    assert.isUndefined(byDefault.alerts)
  })

  test('class instances are JSON bodies too', async ({ assert }) => {
    const { agent } = await setup()
    const res = await agent.get('/dto').set('Sec-Fetch-Mode', 'cors')
    assert.deepEqual(res.body, { a: 1 })
    const toasts = decode(res.headers['x-notifications-toasts'])
    assert.deepEqual(
      toasts.map((t: { title: string }) => t.title),
      ['X']
    )
  })

  test('toasts survive a redirect chain', async ({ assert }) => {
    const { agent } = await setup()
    assert.equal(await status(agent.get('/a')), 302)
    assert.equal(await status(agent.get('/b')), 302)
    assert.deepEqual(titles(await rendered(agent)), ['A'])
    assert.deepEqual(await rendered(agent), {})
  })

  test('flashed toasts already rendered are not flashed again', async ({ assert }) => {
    const { agent } = await setup()
    await agent.get('/redirect')
    assert.equal(await status(agent.get('/render-then-redirect')), 302)
    assert.deepEqual(await rendered(agent), {})
  })

  test('without a session a redirect neither throws nor sets the header', async ({ assert }) => {
    const { agent } = await setup(undefined, { session: false })
    const res = await agent.get('/redirect')
    assert.equal(res.status, 302)
    assert.isUndefined(res.headers['x-notifications-toasts'])
  })

  test('i18n keys are translated when flashed for the next request', async ({ assert }) => {
    const { agent } = await setup()
    assert.equal(await status(agent.get('/i18n/redirect')), 302)
    const body = await rendered(agent)
    const [toast] = body.notifications.toasts
    assert.equal(toast.title, 'Salvo: Fatura')
    assert.equal(toast.description, '2 linhas gravadas')
    assert.equal(toast.actions[0].label, 'Abrir Fatura')
  })

  test('i18n keys are translated on a page rendered in the same request', async ({ assert }) => {
    const { agent } = await setup()
    const res = await agent.get('/i18n/render')
    assert.equal(res.body.notifications.toasts[0].title, 'Salvo: Fatura')
  })

  test('translate: false sends texts as written, placeholders still filled', async ({ assert }) => {
    const { agent } = await setup({ translate: false })
    const res = await agent.get('/i18n/json').set('Sec-Fetch-Mode', 'cors')
    const [toast] = decode(res.headers['x-notifications-toasts'])
    assert.equal(toast.title, 'toasts.saved')
    assert.equal(toast.description, 'toasts.saved_body')
    assert.equal(toast.actions[0].label, 'toasts.open')
  })

  test('i18n keys are translated in the JSON header', async ({ assert }) => {
    const { agent } = await setup()
    const res = await agent.get('/i18n/json').set('Sec-Fetch-Mode', 'cors')
    const [toast] = decode(res.headers['x-notifications-toasts'])
    assert.equal(toast.title, 'Salvo: Fatura')
    assert.equal(toast.description, '2 linhas gravadas')
    assert.equal(toast.actions[0].label, 'Abrir Fatura')
  })

  test('a toast queued before a validation error rides its redirect', async ({ assert }) => {
    const { agent } = await setup()
    const res = await agent.get('/invalid').set('Accept', 'text/html').set('Referer', '/form')
    assert.equal(res.status, 302)
    assert.deepEqual(titles(await rendered(agent)), ['Fix the form'])
  })
})

test.group('ToastMiddleware | throwing handler', () => {
  test('keeps previous and queued toasts in the flash and rethrows', async ({ assert }) => {
    const ctx = new HttpContextFactory().create()
    const queue = new ToastQueue()
    Object.defineProperty(ctx, 'toast', { value: queue })
    const flashed: Array<[string, unknown]> = []
    ;(ctx as any).session = {
      flashMessages: { get: () => [{ id: 'p', title: 'Previous' }] },
      flash: (key: string, value: unknown) => flashed.push([key, value]),
    }

    const boom = new Error('handler failed')
    const next = async () => {
      queue.success('Queued')
      throw boom
    }
    await assert.rejects(() => new ToastMiddleware().handle(ctx, next), 'handler failed')

    assert.lengthOf(flashed, 1)
    assert.equal(flashed[0][0], 'notifications')
    assert.deepEqual(
      (flashed[0][1] as Array<{ title: string }>).map((t) => t.title),
      ['Previous', 'Queued']
    )
  })

  test('without a session the original error still propagates', async ({ assert }) => {
    const ctx = new HttpContextFactory().create()
    Object.defineProperty(ctx, 'toast', { value: new ToastQueue() })
    await assert.rejects(
      () =>
        new ToastMiddleware().handle(ctx, async () => {
          throw new Error('original')
        }),
      'original'
    )
  })
})

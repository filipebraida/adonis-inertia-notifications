import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { promisify } from 'node:util'
import { test } from '@japa/runner'
import type { http as InertiaHttp, router as InertiaRouter } from '@inertiajs/core'

import { initAll } from './helpers.ts'
import { getNotificationsClient } from '../../src/client/core/init.ts'
import {
  claimRequestFailure,
  createInertiaBindings,
  type HttpResponseLike,
  type RequestFailure,
} from '../../src/client/core/inertia.ts'

const run = promisify(execFile)
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

/** Mirrors the shared prop the server renders; only `url` matters here. */
const inboxProp = JSON.parse(readFileSync('tests/fixtures/shared_prop.json', 'utf8'))

type Listener = (event: { detail: any }) => unknown

/**
 * A router shaped like Inertia 3's: `on(name, cb)` hands the callback a
 * CustomEvent-like object whose `detail` carries the payload, and returns
 * an unsubscribe function.
 */
function fakeRouter() {
  const listeners = new Map<string, Set<Listener>>()
  const visits: Array<[string, unknown]> = []
  const clientVisits: Array<['push' | 'replace', unknown]> = []
  return {
    visits,
    clientVisits,
    push(params: unknown) {
      clientVisits.push(['push', params])
    },
    replace(params: unknown) {
      clientVisits.push(['replace', params])
    },
    on(name: string, cb: Listener) {
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name)!.add(cb)
      return () => listeners.get(name)!.delete(cb)
    },
    visit(url: string, opts: unknown) {
      visits.push([url, opts])
    },
    fire(name: string, detail: unknown) {
      listeners.get(name)?.forEach((cb) => cb({ detail }))
    },
    /**
     * A cancelable event the way Inertia 3.11 dispatches it: its
     * `onGlobalEvent` wrapper calls `preventDefault()` when a callback
     * returns `false`, and the dispatch returns `false` once the default
     * was prevented (no error dialog). `prevented` starts it cancelled, as
     * if an earlier listener of the app had handled it.
     */
    dispatch(name: string, detail: unknown, prevented = false) {
      const event = {
        detail,
        cancelable: true,
        defaultPrevented: prevented,
        preventDefault() {
          event.defaultPrevented = true
        },
      }
      listeners.get(name)?.forEach((cb) => {
        const result = cb(event)
        if (event.cancelable && !event.defaultPrevented && result === false) {
          event.preventDefault()
        }
      })
      return !event.defaultPrevented
    },
    count(name: string) {
      return listeners.get(name)?.size ?? 0
    },
  }
}

type Reply = { status: number; data: string; headers: Record<string, string> }

/** Shaped like Inertia 3.11's `HttpResponseError`: `code`, `url` and `response`. */
class FakeResponseError extends Error {
  readonly code = 'ERR_HTTP_RESPONSE'
  constructor(
    readonly response: Reply,
    readonly url?: string
  ) {
    super(`Request failed with status ${response.status}`)
  }
}

/** Shaped like Inertia 3.11's `HttpNetworkError`. */
class FakeNetworkError extends Error {
  readonly code = 'ERR_NETWORK'
  constructor(readonly url?: string) {
    super('Network error')
  }
}

/**
 * Mirrors Inertia 3's `http`: a client whose `request` runs the response
 * handlers on success and the error handlers (then rethrows the same error
 * object) on >= 400 or a network failure. `reply` may answer later (a
 * promise) or with `'network'` for no answer at all.
 */
function fakeHttp(reply: (config: any) => Reply | 'network' | Promise<Reply | 'network'>) {
  const onResponse = new Set<(res: any) => any>()
  const onError = new Set<(err: any) => any>()
  const configs: any[] = []
  return {
    configs,
    onResponse(handler: (res: any) => any) {
      onResponse.add(handler)
      return () => onResponse.delete(handler)
    },
    onError(handler: (err: any) => any) {
      onError.add(handler)
      return () => onError.delete(handler)
    },
    /** What Inertia's `processError` does for any error a client hands it. */
    async processError(error: unknown) {
      for (const handler of onError) await handler(error)
    },
    getClient() {
      const http = this
      return {
        async request(config: any) {
          configs.push(config)
          let response = await reply(config)
          if (response === 'network') {
            const error = new FakeNetworkError(config.url)
            await http.processError(error)
            throw error
          }
          if (response.status >= 400) {
            const error = new FakeResponseError(response, config.url)
            await http.processError(error)
            throw error
          }
          for (const handler of onResponse) response = await handler(response)
          return response
        },
      }
    },
  }
}

function setup(
  reply: Parameters<typeof fakeHttp>[0] = () => ({
    status: 200,
    data: '{"ok":true}',
    headers: {},
  })
) {
  const router = fakeRouter()
  const http = fakeHttp(reply)
  const bindings = createInertiaBindings(
    router as unknown as typeof InertiaRouter,
    http as unknown as typeof InertiaHttp
  )
  return { router, http, bindings }
}

test.group('createInertiaBindings', () => {
  test('onPage fires on navigate and on success', ({ assert }) => {
    const { router, bindings } = setup()
    const seen: unknown[] = []
    bindings.onPage((props) => seen.push(props))

    router.fire('navigate', { page: { props: { a: 1 } }, type: 'initial' })
    router.fire('success', { page: { props: { a: 2 } } })
    assert.deepEqual(seen, [{ a: 1 }, { a: 2 }])
  })

  test('onPage fires once when navigate and success carry the same page', ({ assert }) => {
    const { router, bindings } = setup()
    const seen: unknown[] = []
    bindings.onPage((props) => seen.push(props))

    const page = { props: { a: 1 } }
    router.fire('navigate', { page, type: 'visit' })
    router.fire('success', { page })
    assert.lengthOf(seen, 1)
  })

  test('onPage fires on a client-side visit, which fires no navigate when it replaces', ({
    assert,
  }) => {
    const { router, bindings } = setup()
    const seen: unknown[] = []
    bindings.onPage((props) => seen.push(props))

    // router.replace({ props }) / replaceProp(): only `clientVisit` fires.
    router.fire('clientVisit', { page: { props: { a: 1 } }, replace: true })
    assert.deepEqual(seen, [{ a: 1 }])

    // router.push({ props }) fires navigate and clientVisit with the same page.
    const page = { props: { a: 2 } }
    router.fire('navigate', { page, type: 'visit' })
    router.fire('clientVisit', { page, replace: false })
    assert.deepEqual(seen, [{ a: 1 }, { a: 2 }])
  })

  test('setUrl is a client-side visit: push by default, replace on request, scroll and state kept', ({
    assert,
  }) => {
    const { router, bindings } = setup()
    bindings.setUrl!('/notifications?filter=unread')
    bindings.setUrl!('/notifications', { replace: true })
    // Each with its `onFinish` (the next test), left out here.
    const visits = router.clientVisits.map(([kind, params]) => {
      const { onFinish, ...rest } = params as { onFinish: unknown }
      assert.isFunction(onFinish)
      return [kind, rest]
    })
    assert.deepEqual(visits, [
      ['push', { url: '/notifications?filter=unread', preserveScroll: true, preserveState: true }],
      ['replace', { url: '/notifications', preserveScroll: true, preserveState: true }],
    ])
    assert.lengthOf(router.visits, 0)
  })

  // Inertia drops a client-side visit that a
  // newer visit superseded (`Page.set` checks its component id), and calls
  // its `onFinish` either way. The list learns from this promise that the
  // write is over, written or dropped.
  test('setUrl settles once Inertia finished the client-side visit, applied or dropped', async ({
    assert,
  }) => {
    const { router, bindings } = setup()
    let settled = false
    const done = bindings.setUrl!('/notifications?filter=unread')
    assert.instanceOf(done, Promise)
    void done!.then(() => (settled = true))
    await Promise.resolve()
    assert.isFalse(settled)
    const params = router.clientVisits[0][1] as { onFinish?: () => void }
    params.onFinish!()
    await Promise.resolve()
    assert.isTrue(settled)
  })

  // What the fix rests on, pinned with the installed
  // `@inertiajs/core` router itself (in a child process, see the script):
  // `onFinish` runs after the address is written, with and without history
  // encryption, and also when a newer visit (`router.reload()`) made Inertia
  // drop the list's visit, which leaves the address where it was.
  for (const mode of ['plain', 'encrypt']) {
    test(`with the real Inertia router (${mode} history), setUrl settles after the write, and on a drop`, async ({
      assert,
    }) => {
      const { stdout } = await run(
        process.execPath,
        ['--import=@poppinss/ts-exec', 'tests/client/inertia_real_router.ts', mode],
        { timeout: 30_000 }
      )
      assert.deepEqual(JSON.parse(stdout), {
        // Inertia writes the address later than the call...
        writtenSync: '/notifications',
        // ...and before the promise settles.
        writtenSettled: '/notifications?filter=unread',
        // The reload's page, then the list's visit dropped: it settles,
        // and its address is never written.
        droppedBeforeRelease: '/notifications?filter=unread',
        droppedSettled: '/notifications?filter=unread',
        droppedFinal: '/notifications?filter=unread',
      })
    }).timeout(40_000)
  }

  test('onPage reports a visit answered from the prefetch cache with replace (no start, no navigate) as cached', ({
    assert,
  }) => {
    const { router, bindings } = setup()
    const seen: string[] = []
    bindings.onPage((_props, source) => seen.push(source))
    // A cached visit with replace: before, then success only.
    router.fire('before', { visit: { id: 1, prefetch: false } })
    router.fire('success', { page: { props: { a: 1 } }, visitId: 1 })
    // A normal visit with replace: before, start, success, finish.
    router.fire('before', { visit: { id: 2, prefetch: false } })
    router.fire('start', { visit: { id: 2 } })
    router.fire('success', { page: { props: { a: 2 } }, visitId: 2 })
    router.fire('finish', { visit: { id: 2 } })
    // A prefetch is its own visit; the visit that uses it has no start.
    router.fire('before', { visit: { id: 3, prefetch: true } })
    router.fire('start', { visit: { id: 3 } })
    router.fire('finish', { visit: { id: 3 } })
    router.fire('before', { visit: { id: 4, prefetch: false } })
    router.fire('success', { page: { props: { a: 4 } }, visitId: 4 })
    // A success nothing announced (an older Inertia, a partial reload): the server's.
    router.fire('success', { page: { props: { a: 5 } } })
    assert.deepEqual(seen, ['cached', 'server', 'cached', 'server'])
  })

  test('onPage tells where each page came from', ({ assert }) => {
    const { router, bindings } = setup()
    const seen: string[] = []
    bindings.onPage((_props, source) => seen.push(source))

    router.fire('navigate', { page: { props: {} }, type: 'initial' })
    router.fire('navigate', { page: { props: {} }, type: 'visit', cached: false })
    router.fire('success', { page: { props: {} } })
    router.fire('navigate', { page: { props: {} }, type: 'history' })
    // A prefetched page served from the cache: its props may be old.
    router.fire('navigate', { page: { props: {} }, type: 'visit', cached: true })
    router.fire('clientVisit', { page: { props: {} }, replace: true })

    assert.deepEqual(seen, ['server', 'server', 'server', 'history', 'cached', 'client'])
  })

  test('onPage and onFlash unsubscribe from the router', ({ assert }) => {
    const { router, bindings } = setup()
    const offPage = bindings.onPage(() => {})
    const offFlash = bindings.onFlash(() => {})
    const total = () =>
      router.count('navigate') +
      router.count('success') +
      router.count('clientVisit') +
      router.count('flash')
    assert.equal(total(), 4)
    offPage()
    offFlash()
    assert.equal(total(), 0)
  })

  test('onFlash passes the flash object', ({ assert }) => {
    const { router, bindings } = setup()
    const seen: unknown[] = []
    bindings.onFlash((flash) => seen.push(flash))
    router.fire('flash', { flash: { toasts: [1] } })
    assert.deepEqual(seen, [{ toasts: [1] }])
  })

  test('visit delegates to router.visit', ({ assert }) => {
    const { router, bindings } = setup()
    bindings.visit('/x', { method: 'POST', data: { a: 1 } })
    bindings.visit('/y', {})
    assert.deepEqual(router.visits, [
      ['/x', { method: 'post', data: { a: 1 } }],
      ['/y', { method: 'get', data: undefined }],
    ])
  })

  test('request goes through the http client with Accept json and parses the body', async ({
    assert,
  }) => {
    const { http, bindings } = setup(() => ({
      status: 200,
      data: '{"ok":true}',
      headers: { 'X-Notifications-Toasts': 'abc' },
    }))
    const res = await bindings.request('post', '/n/1/read', { a: 1 }, { 'x-transmit-uid': 'u' })
    assert.deepEqual(res, {
      status: 200,
      headers: { 'x-notifications-toasts': 'abc' },
      data: { ok: true },
    })
    assert.deepEqual(http.configs[0], {
      method: 'post',
      url: '/n/1/read',
      data: { a: 1 },
      headers: { 'Accept': 'application/json', 'x-transmit-uid': 'u' },
    })
  })

  test('request sends get data as params', async ({ assert }) => {
    const { http, bindings } = setup()
    await bindings.request('get', '/n', { filter: 'unread' })
    assert.deepEqual(http.configs[0].params, { filter: 'unread' })
    assert.isUndefined(http.configs[0].data)
  })

  test('request resolves error responses instead of throwing', async ({ assert }) => {
    const { bindings } = setup(() => ({ status: 404, data: '{"message":"nope"}', headers: {} }))
    const res = await bindings.request('get', '/n/1')
    assert.deepEqual(res, { status: 404, headers: {}, data: { message: 'nope' } })
  })

  test('request parses an empty body as null', async ({ assert }) => {
    const { bindings } = setup(() => ({ status: 204, data: '', headers: {} }))
    const res = await bindings.request('post', '/n/read')
    assert.isNull(res.data)
  })

  test('request rethrows network errors', async ({ assert }) => {
    const router = fakeRouter()
    const http = {
      onResponse: () => () => {},
      onError: () => () => {},
      getClient: () => ({
        request: async () => {
          throw new Error('Network error')
        },
      }),
    }
    const bindings = createInertiaBindings(
      router as unknown as typeof InertiaRouter,
      http as unknown as typeof InertiaHttp
    )
    await assert.rejects(() => bindings.request('get', '/n'), 'Network error')
  })

  test('onHttpResponse sees successful and error responses, normalized', async ({ assert }) => {
    let status = 200
    const { bindings } = setup(() => ({ status, data: '{"x":1}', headers: { 'X-A': 'b' } }))
    const seen: unknown[] = []
    const off = bindings.onHttpResponse((res) => seen.push(res))

    const res = await bindings.request('get', '/n')
    status = 500
    await bindings.request('get', '/n')
    off()
    status = 200
    await bindings.request('get', '/n')

    assert.deepEqual(res.data, { x: 1 })
    assert.deepEqual(seen, [
      { status: 200, headers: { 'x-a': 'b' }, data: { x: 1 } },
      { status: 500, headers: { 'x-a': 'b' }, data: { x: 1 } },
    ])
  })

  test('onHttpResponse parses the body only when a listener reads it', async ({
    assert,
    cleanup,
  }) => {
    // Every Inertia response goes through here; the toast listener only
    // reads headers, so a large page body must not be parsed for it.
    const { bindings } = setup(() => ({ status: 200, data: '{"big":1}', headers: {} }))
    const parse = JSON.parse
    let parses = 0
    JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
      parses++
      return parse(...args)
    }) as typeof JSON.parse
    cleanup(() => {
      JSON.parse = parse
    })

    let lazy: { data: unknown } | null = null
    bindings.onHttpResponse((res) => {
      lazy = res
      void res.headers
    })
    await bindings.request('get', '/n')
    assert.equal(parses, 0)
    // Parsed on first read, then cached.
    assert.deepEqual(lazy!.data, { big: 1 })
    assert.deepEqual(lazy!.data, { big: 1 })
    assert.equal(parses, 1)
  })

  test('a throwing onHttpResponse listener is reported without breaking the response', async ({
    assert,
    cleanup,
  }) => {
    const { bindings } = setup()
    const reported: unknown[] = []
    const original = globalThis.reportError
    globalThis.reportError = (error) => reported.push(error)
    cleanup(() => {
      globalThis.reportError = original
    })

    bindings.onHttpResponse(() => {
      throw new Error('boom')
    })
    const res = await bindings.request('get', '/n')
    assert.equal(res.status, 200)
    assert.lengthOf(reported, 1)
  })

  test('onHttpException hears the router, normalized, and returning false cancels the dialog', ({
    assert,
  }) => {
    const { router, bindings } = setup()
    const seen: unknown[] = []
    let answer: boolean | void
    const off = bindings.onHttpException((res) => {
      seen.push({ status: res.status, headers: res.headers, data: res.data })
      return answer
    })

    const response = { status: 500, data: '<h1>Server Error</h1>', headers: { 'X-A': 'b' } }
    assert.isTrue(router.dispatch('httpException', { response }))
    answer = false
    assert.isFalse(router.dispatch('httpException', { response }))
    assert.deepEqual(seen[0], {
      status: 500,
      headers: { 'x-a': 'b' },
      data: '<h1>Server Error</h1>',
    })

    off()
    assert.equal(router.count('httpException'), 0)
  })

  test('onHttpException leaves an event an earlier listener already cancelled', ({ assert }) => {
    const { router, bindings } = setup()
    let calls = 0
    bindings.onHttpException(() => {
      calls++
      return false
    })
    router.dispatch('httpException', { response: { status: 500, data: '', headers: {} } }, true)
    assert.equal(calls, 0)
  })

  test('onRequestFailure reports failed http client requests in the next task when no request() is in flight', async ({
    assert,
  }) => {
    let reply: Reply | 'network' = { status: 503, data: 'down', headers: { 'X-A': 'b' } }
    const { http, bindings } = setup(() => reply)
    const seen: RequestFailure[] = []
    const off = bindings.onRequestFailure((failure) => seen.push(failure))

    // As `useHttp` or the `http` helpers would call it.
    await assert.rejects(() => http.getClient().request({ method: 'get', url: '/api/a' }))
    // Not yet: the request's own callbacks may still claim it.
    assert.lengthOf(seen, 0)
    await tick()
    assert.lengthOf(seen, 1)
    reply = 'network'
    await assert.rejects(() => http.getClient().request({ method: 'post', url: '/api/b' }))
    await tick()
    assert.deepEqual(
      seen.map((f) =>
        f.type === 'response' ? [f.type, f.url, f.response.status] : [f.type, f.url]
      ),
      [
        ['response', '/api/a', 503],
        ['network', '/api/b'],
      ]
    )
    assert.deepEqual((seen[0] as { response: HttpResponseLike }).response.headers, { 'x-a': 'b' })

    off()
    await assert.rejects(() => http.getClient().request({ method: 'get', url: '/api/c' }))
    await tick()
    assert.lengthOf(seen, 2)
  })

  test('onRequestFailure ignores cancellations and errors that are not http failures', async ({
    assert,
  }) => {
    const { http, bindings } = setup()
    const seen: RequestFailure[] = []
    bindings.onRequestFailure((failure) => seen.push(failure))
    // Inertia 3.11's `networkError` router event fires for any error thrown
    // while a visit is handled (a stale chunk, a throwing onSuccess); only a
    // real network failure carries `code: 'ERR_NETWORK'`.
    await http.processError(new Error('boom'))
    await http.processError(Object.assign(new Error('cancelled'), { code: 'ERR_CANCELLED' }))
    await http.processError(Object.assign(new Error('offline'), { code: 'ERR_NETWORK' }))
    await tick()
    assert.deepEqual(
      seen.map((f) => f.type),
      ['network']
    )
  })

  test('onRequestFailure leaves out the requests made with request(), told apart by identity', async ({
    assert,
  }) => {
    // The inbox and an app request to the same url run at the same time;
    // only the app's failure is reported.
    const gates: Array<() => void> = []
    const { http, bindings } = setup(
      (config) =>
        new Promise((resolve) =>
          gates.push(() =>
            resolve(config.url === '/down' ? 'network' : { status: 500, data: '', headers: {} })
          )
        )
    )
    const seen: RequestFailure[] = []
    bindings.onRequestFailure((failure) => seen.push(failure))

    const inbox = bindings.request('get', '/n')
    const app = http.getClient().request({ method: 'get', url: '/n' })
    const inboxDown = bindings.request('get', '/down')
    await tick()
    gates.forEach((open) => open())
    const answered = await inbox
    assert.equal(answered.status, 500)
    await assert.rejects(() => app)
    await assert.rejects(() => inboxDown)
    await tick()
    assert.deepEqual(
      seen.map((f) => [f.type, f.url]),
      [['response', '/n']]
    )
  })

  test('an app error handler that waits on a macrotask does not let inbox failures through', async ({
    assert,
  }) => {
    // Apps register their own handlers after ours (initNotifications runs
    // before createInertiaApp). One that awaits a macrotask (reporting to
    // Sentry, refreshing a token) delays Inertia's rethrow, so the inbox's
    // catch runs well after our handler did.
    let reply: Reply | 'network' = { status: 500, data: '', headers: {} }
    const { http, bindings } = setup(() => reply)
    const seen: RequestFailure[] = []
    bindings.onRequestFailure((failure) => seen.push(failure))
    let reported = 0
    http.onError(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      reported++
    })

    const answered = await bindings.request('get', '/n/counts')
    assert.equal(answered.status, 500)
    reply = 'network'
    await assert.rejects(() => bindings.request('get', '/n/counts'))
    await new Promise((resolve) => setTimeout(resolve, 40))
    assert.deepEqual(seen, [])

    reply = { status: 500, data: '', headers: {} }
    await assert.rejects(() => http.getClient().request({ method: 'get', url: '/api/x' }))
    await new Promise((resolve) => setTimeout(resolve, 40))
    assert.deepEqual(
      seen.map((f) => [f.type, f.url]),
      [['response', '/api/x']]
    )
    assert.equal(reported, 3)
  })

  test('an app failure while an inbox request hangs is reported once the wait runs out', async ({
    assert,
  }) => {
    const gates: Array<() => void> = []
    const http = fakeHttp((config) =>
      config.url === '/n/hung'
        ? new Promise((resolve) =>
            gates.push(() => resolve({ status: 200, data: '', headers: {} }))
          )
        : { status: 503, data: '', headers: {} }
    )
    const bindings = createInertiaBindings(
      fakeRouter() as unknown as typeof InertiaRouter,
      http as unknown as typeof InertiaHttp,
      { claimTimeout: 30 }
    )
    const seen: RequestFailure[] = []
    const off = bindings.onRequestFailure((failure) => seen.push(failure))

    const hung = bindings.request('get', '/n/hung')
    await assert.rejects(() => http.getClient().request({ method: 'get', url: '/api/x' }))
    await tick()
    // Waiting for the inbox request to settle, which may claim the error.
    assert.deepEqual(seen, [])
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.deepEqual(
      seen.map((f) => f.url),
      ['/api/x']
    )

    // Unsubscribing drops a decision still waiting.
    await assert.rejects(() => http.getClient().request({ method: 'get', url: '/api/y' }))
    off()
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.lengthOf(seen, 1)
    gates.forEach((open) => open())
    await hung
  })

  test('unsubscribing drops a failure not reported yet', async ({ assert }) => {
    const { http, bindings } = setup(() => 'network')
    const seen: RequestFailure[] = []
    const off = bindings.onRequestFailure((failure) => seen.push(failure))
    await assert.rejects(() => http.getClient().request({ method: 'get', url: '/api/a' }))
    off()
    await tick()
    assert.deepEqual(seen, [])
  })

  test('a claim holds when an inbox request hangs past the wait', async ({ assert }) => {
    const http = fakeHttp((config) =>
      config.url === '/n/hung' ? new Promise(() => {}) : 'network'
    )
    const bindings = createInertiaBindings(
      fakeRouter() as unknown as typeof InertiaRouter,
      http as unknown as typeof InertiaHttp,
      { claimTimeout: 20 }
    )
    const seen: RequestFailure[] = []
    const off = bindings.onRequestFailure((failure) => seen.push(failure))
    void bindings.request('get', '/n/hung')
    const send = () => http.getClient().request({ method: 'get', url: '/api/x' })
    await send().catch(claimRequestFailure)
    await assert.rejects(send)
    await new Promise((resolve) => setTimeout(resolve, 50))
    // Only the one nobody claimed.
    assert.lengthOf(seen, 1)
    off()
  })

  test('claimRequestFailure ignores what is not an error object', ({ assert }) => {
    for (const value of [undefined, null, 'offline', 0]) {
      assert.doesNotThrow(() => claimRequestFailure(value))
    }
  })

  test('requests of the inbox never reach the visit error listeners', async ({ assert }) => {
    // Near-tautological on purpose: the guarantee comes from Inertia's code
    // path, not from ours. `request` calls the http client directly, whose
    // failures run the http error handlers only; `httpException` is a router
    // event fired for visits alone. This pins down that the adapter does
    // not forward http failures to the router listeners.
    let status = 500
    const { router, bindings } = setup(() => ({ status, data: '', headers: {} }))
    const failures: unknown[] = []
    bindings.onHttpException((res) => void failures.push(res))
    router.on('httpException', () => failures.push('router'))

    await bindings.request('get', '/n')
    status = 419
    await bindings.request('post', '/n/read')
    assert.deepEqual(failures, [])
  })

  test('end to end: a failed visit toasts once, a useHttp request too, the inbox never', async ({
    assert,
    cleanup,
  }) => {
    const { router, http, bindings } = setup(() => ({ status: 500, data: '', headers: {} }))
    const client = initAll(bindings, { crossTab: false, errorToasts: true })
    cleanup(() => getNotificationsClient()?.destroy())
    const titles = () => client.toast.store.getSnapshot().toasts.map((t) => t.title)

    // The inbox's own requests fail: the store has the error, no toast.
    router.fire('navigate', { page: { props: { inbox: { ...inboxProp, url: '/n' } } } })
    await client.inbox.view().load()
    await tick()
    assert.deepEqual(titles(), [])
    assert.isNotNull(client.inbox.view().store.getSnapshot().error)

    // A visit: the http client fails, then the router decides on the dialog.
    await assert.rejects(() => http.getClient().request({ method: 'get', url: '/reports' }))
    const response = { status: 500, data: '', headers: {} }
    assert.isFalse(router.dispatch('httpException', { response }))
    await tick()
    assert.deepEqual(titles(), ['Something went wrong.'])
    assert.equal(client.toast.store.getSnapshot().toasts[0].count, 1)

    client.toast.dismiss()
    // A `useHttp` request.
    await assert.rejects(() => http.getClient().request({ method: 'post', url: '/api/x' }))
    await tick()
    assert.deepEqual(
      client.toast.store
        .getSnapshot()
        .toasts.filter((t) => t.state !== 'closing')
        .map((t) => t.title),
      ['Something went wrong.']
    )
  })
})

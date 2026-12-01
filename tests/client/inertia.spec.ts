import { test } from '@japa/runner'
import type { http as InertiaHttp, router as InertiaRouter } from '@inertiajs/core'

import { createInertiaBindings } from '../../src/client/core/inertia.ts'

type Listener = (event: { detail: any }) => unknown

/**
 * A router shaped like Inertia 3's: `on(name, cb)` hands the callback a
 * CustomEvent-like object whose `detail` carries the payload, and returns
 * an unsubscribe function.
 */
function fakeRouter() {
  const listeners = new Map<string, Set<Listener>>()
  const visits: Array<[string, unknown]> = []
  return {
    visits,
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

class FakeResponseError extends Error {
  constructor(
    readonly response: { status: number; data: string; headers: Record<string, string> }
  ) {
    super(`Request failed with status ${response.status}`)
  }
}

/**
 * Mirrors Inertia 3's `http`: a client whose `request` runs the response
 * handlers on success and the error handlers (then rethrows) on >= 400.
 */
function fakeHttp(
  reply: (config: any) => { status: number; data: string; headers: Record<string, string> }
) {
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
    getClient() {
      return {
        async request(config: any) {
          configs.push(config)
          let response = reply(config)
          if (response.status >= 400) {
            const error = new FakeResponseError(response)
            for (const handler of onError) await handler(error)
            throw error
          }
          for (const handler of onResponse) response = await handler(response)
          return response
        },
      }
    },
  }
}

function setup(reply = (_config: any) => ({ status: 200, data: '{"ok":true}', headers: {} })) {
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

  test('onNetworkError hears the router and returning false cancels the default', ({ assert }) => {
    const { router, bindings } = setup()
    const seen: unknown[] = []
    const off = bindings.onNetworkError((error) => {
      seen.push(error)
      return false
    })
    const error = new Error('Network error')
    assert.isFalse(router.dispatch('networkError', { error }))
    assert.deepEqual(seen, [error])
    off()
    assert.equal(router.count('networkError'), 0)
  })

  test('requests of the inbox never reach the visit error listeners', async ({ assert }) => {
    // `request` uses Inertia's http client directly. Its failures run the
    // http error handlers only; `httpException` and `networkError` are
    // router events, fired for visits alone.
    let status = 500
    const { router, bindings } = setup(() => ({ status, data: '', headers: {} }))
    const failures: unknown[] = []
    bindings.onHttpException((res) => void failures.push(res))
    bindings.onNetworkError((error) => void failures.push(error))
    // A listener on the router would see anything the adapter forwarded.
    router.on('httpException', () => failures.push('router'))

    await bindings.request('get', '/n')
    status = 419
    await bindings.request('post', '/n/read')
    assert.deepEqual(failures, [])
  })
})

import { test } from '@japa/runner'

import { clientUid, transmitRealtime } from '../../src/client/core/transmit_realtime.ts'
import type { RealtimeAdapter } from '../../src/client/core/realtime.ts'
import * as client from '../../src/client/core/index.ts'
import * as react from '../../src/client/react/index.ts'
import * as vue from '../../src/client/vue/index.ts'

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

class FakeSource extends EventTarget {
  static opened: FakeSource[] = []
  readyState = 0
  constructor(
    readonly url: string | URL,
    readonly init: { withCredentials: boolean }
  ) {
    super()
    FakeSource.opened.push(this)
  }
  close() {
    this.readyState = 2
  }
}

/** A stand-in for Transmit's HTTP client: every subscription is accepted. */
const httpClientFactory = () =>
  ({
    send: async () => new Response(null, { status: 204 }),
    createRequest: () => new Request('http://app.test/'),
  }) as never

const open = (source: FakeSource) => {
  source.readyState = 1
  source.dispatchEvent(new Event('open'))
}

/** Subscribes once the stream is open: Transmit waits for it before subscribing. */
async function subscribed(adapter: RealtimeAdapter) {
  const stop = adapter.subscribe('inbox/1', () => {})
  await new Promise((resolve) => setImmediate(resolve))
  open(FakeSource.opened[0])
  await new Promise((resolve) => setImmediate(resolve))
  return stop
}

test.group('transmitRealtime', (group) => {
  group.each.setup(() => {
    FakeSource.opened = []
    const saved = { window: globalThis.window, EventSource: globalThis.EventSource }
    ;(globalThis as { window?: unknown }).window = { location: { origin: 'http://app.test' } }
    ;(globalThis as { EventSource?: unknown }).EventSource = FakeSource
    return () => {
      ;(globalThis as { window?: unknown }).window = saved.window
      ;(globalThis as { EventSource?: unknown }).EventSource = saved.EventSource
    }
  })

  test('creates the client in the browser on first use, at the page origin', async ({ assert }) => {
    const adapter = transmitRealtime({ httpClientFactory })
    assert.lengthOf(FakeSource.opened, 0)
    const stop = await subscribed(adapter)
    assert.lengthOf(FakeSource.opened, 1)
    assert.match(String(FakeSource.opened[0].url), /^http:\/\/app\.test\/__transmit\/events\?uid=/)
    assert.isString(adapter.uid())
    stop()
  })

  test('opens the stream again after an HTTP error, past the 5 attempts', async ({ assert }) => {
    const adapter = transmitRealtime({ httpClientFactory })
    const stop = await subscribed(adapter)
    const waits: (() => void)[] = []
    const saved = globalThis.setTimeout
    globalThis.setTimeout = ((fn: () => void) => {
      waits.push(fn)
      return 0
    }) as never
    try {
      // Fails without the defaults: Transmit stops at 5, and a closed stream is never reopened.
      for (let attempt = 0; attempt < 8; attempt++) {
        const source = FakeSource.opened.at(-1)!
        source.readyState = 2
        source.dispatchEvent(new Event('error'))
        waits.shift()!()
      }
    } finally {
      globalThis.setTimeout = saved
    }
    assert.lengthOf(FakeSource.opened, 9)
    open(FakeSource.opened.at(-1)!)
    stop()
  })

  test('takes options over its defaults', async ({ assert }) => {
    const adapter = transmitRealtime({ baseUrl: 'http://other.test', httpClientFactory })
    const stop = await subscribed(adapter)
    assert.match(String(FakeSource.opened[0].url), /^http:\/\/other\.test\//)
    stop()
  })

  test('works outside a secure context, where crypto.randomUUID is missing', async ({ assert }) => {
    Object.defineProperty(globalThis.crypto, 'randomUUID', { value: undefined, configurable: true })
    try {
      // Fails with Transmit's own uid: it calls crypto.randomUUID and throws.
      const adapter = transmitRealtime({ httpClientFactory })
      const stop = await subscribed(adapter)
      assert.match(adapter.uid()!, V4)
      assert.notEqual(clientUid(), clientUid())
      stop()
    } finally {
      Reflect.deleteProperty(globalThis.crypto, 'randomUUID')
    }
    assert.isFunction(globalThis.crypto.randomUUID)
  })

  test('is not in the barrels, which stay usable without the Transmit client', ({ assert }) => {
    for (const barrel of [client, react, vue]) assert.notProperty(barrel, 'transmitRealtime')
  })
})

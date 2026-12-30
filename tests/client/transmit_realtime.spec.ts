import { test } from '@japa/runner'
import { Transmit } from '@adonisjs/transmit-client'

import { clientUid, transmitRealtime } from '../../src/client/core/transmit_realtime.ts'
import { transmitAdapter, type RealtimeAdapter } from '../../src/client/core/realtime.ts'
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

const macrotask = () => new Promise((resolve) => setImmediate(resolve))

const send = (source: FakeSource, channel: string, payload: unknown) =>
  source.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ channel, payload }) }))

/** Opens the stream and waits for the subscription: Transmit looks again 100 ms later. */
async function subscribed(adapter: RealtimeAdapter, onMessage: (msg: unknown) => void = () => {}) {
  const ready = Promise.withResolvers<void>()
  const stop = adapter.subscribe('inbox/1', onMessage, ready.resolve)
  await macrotask()
  open(FakeSource.opened.at(-1)!)
  await ready.promise
  return stop
}

/** `httpClientFactory` whose answers wait while `hold` is on. */
function heldHttp() {
  const http = {
    hold: false,
    held: [] as (() => void)[],
    factory: () =>
      ({
        ...(httpClientFactory() as object),
        send: async () => {
          if (http.hold) await new Promise<void>((resolve) => http.held.push(resolve))
          return new Response(null, { status: 204 })
        },
      }) as never,
  }
  return http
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

  test('closes the stream with the last channel, and the next one opens another', async ({
    assert,
  }) => {
    const adapter = transmitRealtime({ httpClientFactory })
    const stop = await subscribed(adapter)
    stop()
    await macrotask()
    assert.equal(FakeSource.opened[0].readyState, 2)
    assert.isNull(adapter.uid())

    const messages: unknown[] = []
    const stopNext = await subscribed(adapter, (msg) => messages.push(msg))
    assert.lengthOf(FakeSource.opened, 2)
    send(FakeSource.opened[1], 'inbox/1', 'hello')
    assert.deepEqual(messages, ['hello'])
    stopNext()
  })

  test('keeps the stream while another channel is left, or when the channel changes', async ({
    assert,
  }) => {
    const adapter = transmitRealtime({ httpClientFactory })
    const stop = await subscribed(adapter)
    const stopOther = adapter.subscribe('announcements', () => {})
    await macrotask()
    stopOther()
    await macrotask()
    assert.equal(FakeSource.opened[0].readyState, 1)

    const messages: unknown[] = []
    stop()
    const stopNext = adapter.subscribe('inbox/2', (msg) => messages.push(msg))
    await macrotask()
    assert.lengthOf(FakeSource.opened, 1)
    assert.equal(FakeSource.opened[0].readyState, 1)
    send(FakeSource.opened[0], 'inbox/2', 'hello')
    assert.deepEqual(messages, ['hello'])
    stopNext()
  })

  test('closes a stream that never opened, and the same channel works on the next one', async ({
    assert,
  }) => {
    const adapter = transmitRealtime({ httpClientFactory })
    const stop = adapter.subscribe('inbox/1', () => {})
    await macrotask()
    stop()
    await macrotask()
    assert.equal(FakeSource.opened[0].readyState, 2)

    const messages: unknown[] = []
    const stopNext = await subscribed(adapter, (msg) => messages.push(msg))
    assert.lengthOf(FakeSource.opened, 2)
    send(FakeSource.opened[1], 'inbox/1', 'hello')
    assert.deepEqual(messages, ['hello'])
    stopNext()
    // Transmit polls until its stream opens: let the first one end, or the process stays alive.
    open(FakeSource.opened[0])
  })

  test('closes a client that finished loading after its channel was dropped', async ({
    assert,
  }) => {
    const adapter = transmitRealtime({ httpClientFactory })
    const stop = adapter.subscribe('inbox/1', () => {})
    // The queue asked for the client, whose `import()` is still pending.
    await Promise.resolve()
    assert.lengthOf(FakeSource.opened, 0)
    stop()
    await macrotask()
    assert.isTrue(FakeSource.opened.every((source) => source.readyState === 2))
    assert.isNull(adapter.uid())
  })

  test('a slow unsubscribe from the closed stream leaves the next subscription alone', async ({
    assert,
  }) => {
    const http = heldHttp()
    const adapter = transmitRealtime({ httpClientFactory: http.factory })
    const stop = await subscribed(adapter)
    http.hold = true
    stop()
    await macrotask()
    http.hold = false
    const stopNext = await subscribed(adapter)
    assert.lengthOf(http.held, 1)
    http.held[0]()
    await macrotask()

    // The adapter still knows the channel is wanted: another one leaving keeps the stream.
    const stopOther = adapter.subscribe('announcements', () => {})
    await macrotask()
    stopOther()
    await macrotask()
    assert.equal(FakeSource.opened[1].readyState, 1)
    stopNext()
  })

  test('is up on the next stream when the last one closed in the middle of a recovery', async ({
    assert,
  }) => {
    const http = heldHttp()
    const adapter = transmitRealtime({ httpClientFactory: http.factory })
    const status: boolean[] = []
    adapter.onStatus!((up) => status.push(up))
    const stop = await subscribed(adapter)
    const [first] = FakeSource.opened
    // Back, then gone again before the channel was subscribed anew.
    first.dispatchEvent(new Event('error'))
    http.hold = true
    open(first)
    await macrotask()
    first.dispatchEvent(new Event('error'))
    http.hold = false
    http.held.forEach((resolve) => resolve())
    await macrotask()
    stop()
    await macrotask()
    assert.deepEqual(status, [false])

    const stopNext = await subscribed(adapter)
    assert.deepEqual(status, [false, true])
    open(first)
    await new Promise((resolve) => setTimeout(resolve, 150))
    // The end of the old recovery does not count against the new stream.
    FakeSource.opened[1].dispatchEvent(new Event('error'))
    open(FakeSource.opened[1])
    await macrotask()
    assert.deepEqual(status, [false, true, false, true])
    stopNext()
  })

  test('leaves open a client the app made, given as it is or by a factory', async ({ assert }) => {
    const create = () => new Transmit({ baseUrl: 'http://app.test', httpClientFactory })
    for (const source of [create(), async () => create()]) {
      const adapter = transmitAdapter(source)
      const stop = await subscribed(adapter)
      const uid = adapter.uid()
      assert.match(uid!, V4)
      stop()
      await macrotask()
      assert.equal(FakeSource.opened.at(-1)!.readyState, 1)
      assert.equal(adapter.uid(), uid)
    }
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

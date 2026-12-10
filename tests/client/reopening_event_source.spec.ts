import { test } from '@japa/runner'

import { reopening } from '../../src/client/core/reopening_event_source.ts'

class FakeSource extends EventTarget {
  readyState = 0
  closed = false
  close() {
    this.closed = true
    this.readyState = 2
  }
  opened() {
    this.readyState = 1
    this.dispatchEvent(new Event('open'))
  }
  /** A network error: the browser retries this stream itself. */
  dropped() {
    this.readyState = 0
    this.dispatchEvent(new Event('error'))
  }
  /** An HTTP error, such as a 502: the browser closes this stream for good. */
  refused() {
    this.readyState = 2
    this.dispatchEvent(new Event('error'))
  }
}

function setup(delays?: number[]) {
  const sources: FakeSource[] = []
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = []
  const factory = reopening(delays ? { delays } : {}, {
    open: () => {
      const source = new FakeSource()
      sources.push(source)
      return source as unknown as EventSource
    },
    setTimer: (fn, ms) => {
      const timer = { fn, ms, cleared: false }
      timers.push(timer)
      return timer
    },
    clearTimer: (timer) => {
      ;(timer as { cleared: boolean }).cleared = true
    },
    random: () => 1,
  })
  const stream = factory('http://app.test/__transmit/events', { withCredentials: true })
  const fire = () => {
    const timer = timers.at(-1)!
    if (!timer.cleared) timer.fn()
  }
  return { stream, sources, timers, fire }
}

test.group('reconnectingEventSource', () => {
  test('opens a new stream after an HTTP error, with the same listeners', ({ assert }) => {
    const { stream, sources, timers, fire } = setup()
    const seen: string[] = []
    stream.addEventListener('open', () => seen.push('open'))
    stream.addEventListener('message', (e) => seen.push((e as MessageEvent).data))
    stream.addEventListener('error', () => seen.push(`error ${stream.readyState}`))

    sources[0].opened()
    sources[0].refused()
    // Fails if the app's listener sees the stream closed: Transmit would read it as the end.
    assert.deepEqual(seen, ['open', 'error 0'])
    assert.equal(timers[0].ms, 1000)

    fire()
    assert.lengthOf(sources, 2)
    sources[1].opened()
    sources[1].dispatchEvent(new MessageEvent('message', { data: 'hi' }))
    assert.deepEqual(seen, ['open', 'error 0', 'open', 'hi'])
  })

  test('leaves a network error to the browser', ({ assert }) => {
    const { sources, timers } = setup()
    sources[0].dropped()
    assert.lengthOf(timers, 0)
    assert.lengthOf(sources, 1)
  })

  test('waits longer after each failed attempt, and starts over once open', ({ assert }) => {
    const { sources, timers, fire } = setup([100, 200])
    sources[0].refused()
    fire()
    sources[1].refused()
    fire()
    sources[2].refused()
    assert.deepEqual(
      timers.map((t) => t.ms),
      [100, 200, 200]
    )
    fire()
    sources[3].opened()
    sources[3].refused()
    assert.equal(timers.at(-1)!.ms, 100)
  })

  test('close stops it for good, a planned attempt included', ({ assert }) => {
    const { stream, sources, timers } = setup()
    sources[0].refused()
    stream.close()
    assert.isTrue(timers[0].cleared)
    assert.equal(stream.readyState, 2)
    assert.lengthOf(sources, 1)
  })

  test('closing from the error listener (Transmit giving up) plans nothing', ({ assert }) => {
    const { stream, sources, timers } = setup()
    stream.addEventListener('error', () => stream.close())
    sources[0].refused()
    assert.isTrue(timers.every((t) => t.cleared))
    assert.equal(stream.readyState, 2)
  })

  test('a removed listener is not added to the next stream', ({ assert }) => {
    const { stream, sources, fire } = setup()
    let calls = 0
    const listener = () => calls++
    stream.addEventListener('open', listener)
    stream.removeEventListener('open', listener)
    sources[0].refused()
    fire()
    sources[1].opened()
    assert.equal(calls, 0)
  })

  test('works with the Transmit client through a 502', async ({ assert }) => {
    const { Transmit } = await import('@adonisjs/transmit-client')
    const sources: FakeSource[] = []
    const later: (() => void)[] = []
    const factory = reopening(
      {},
      {
        open: () => {
          const source = new FakeSource()
          sources.push(source)
          return source as unknown as EventSource
        },
        setTimer: (fn) => later.push(fn),
        clearTimer: () => {},
        random: () => 1,
      }
    )
    const statuses: string[] = []
    const transmit = new Transmit({
      baseUrl: 'http://app.test',
      maxReconnectAttempts: Number.POSITIVE_INFINITY,
      eventSourceFactory: factory,
      httpClientFactory: () => ({}) as never,
    } as never)
    transmit.on('connected', () => statuses.push('connected'))
    transmit.on('reconnecting', () => statuses.push('reconnecting'))
    const first = sources.at(-1)!
    first.opened()
    first.refused()
    later.shift()!()
    sources.at(-1)!.opened()
    assert.notStrictEqual(sources.at(-1), first)
    assert.deepEqual(statuses, ['connected', 'reconnecting', 'connected'])
    transmit.close()
  })
})

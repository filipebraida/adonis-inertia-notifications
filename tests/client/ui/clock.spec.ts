import { test } from '@japa/runner'

import { createMinuteClock, minuteClock, pageVisibility } from '../../../src/client/ui/clock.ts'

/** Fake interval timers, so a test counts and fires them by hand. */
function fakeIntervals() {
  const realSet = globalThis.setInterval
  const realClear = globalThis.clearInterval
  const live = new Map<number, () => void>()
  let next = 1
  globalThis.setInterval = ((fn: () => void) => {
    const id = next++
    live.set(id, fn)
    return id
  }) as unknown as typeof setInterval
  globalThis.clearInterval = ((id: number) => void live.delete(id)) as typeof clearInterval
  return {
    live,
    fire: () => [...live.values()].forEach((fn) => fn()),
    restore() {
      globalThis.setInterval = realSet
      globalThis.clearInterval = realClear
    },
  }
}

test.group('createMinuteClock', (group) => {
  let timers: ReturnType<typeof fakeIntervals>
  group.each.setup(() => {
    timers = fakeIntervals()
    return () => timers.restore()
  })

  test('one interval for every subscriber, stopped with the last one', ({ assert }) => {
    // A clock in the past, never ahead of the real one.
    let time = 1_000_000
    const clock = createMinuteClock(60_000, () => time)
    const ticks: string[] = []
    const offA = clock.subscribe(() => ticks.push('a'))
    const offB = clock.subscribe(() => ticks.push('b'))
    assert.equal(timers.live.size, 1)
    time += 60_000
    timers.fire()
    assert.deepEqual(ticks, ['a', 'b'])
    assert.equal(clock.getSnapshot(), 1_060_000)
    offA()
    assert.equal(timers.live.size, 1)
    offB()
    assert.equal(timers.live.size, 0)
  })

  test('reads the time again when a subscriber comes back', ({ assert }) => {
    let time = 1_000_000
    const clock = createMinuteClock(60_000, () => time)
    assert.equal(clock.getSnapshot(), 1_000_000)
    time = 1_500_000
    // Nothing subscribes: no timer, the time is not read.
    assert.equal(clock.getSnapshot(), 1_000_000)
    assert.equal(timers.live.size, 0)
    const off = clock.subscribe(() => {})
    assert.equal(clock.getSnapshot(), 1_500_000)
    off()
    // Subscribe, unsubscribe, subscribe again: nothing left behind.
    clock.subscribe(() => {})()
    assert.equal(timers.live.size, 0)
  })

  test('subscribe re-reads the time without calling the listener at once: read the snapshot after it', ({
    assert,
  }) => {
    let time = 1_000_000
    const clock = createMinuteClock(60_000, () => time)
    time = 1_200_000
    let calls = 0
    const off = clock.subscribe(() => calls++)
    assert.equal(calls, 0)
    assert.equal(clock.getSnapshot(), 1_200_000)
    off()
  })

  // Fails if a consumer that does not read again after subscribing keeps
  // showing the time from before a hidden tab came back.
  test('a subscribe that read a new time calls its listener after, once', async ({ assert }) => {
    let time = 1_000_000
    const clock = createMinuteClock(60_000, () => time)
    time = 1_200_000
    let calls = 0
    const off = clock.subscribe(() => calls++)
    await Promise.resolve()
    assert.equal(calls, 1)
    off()
    // The same time: nothing changed, nobody is called.
    const offSame = clock.subscribe(() => calls++)
    await Promise.resolve()
    assert.equal(calls, 1)
    offSame()
    // Unsubscribed before the call: not called.
    time = 1_300_000
    clock.subscribe(() => calls++)()
    await Promise.resolve()
    assert.equal(calls, 1)
  })

  test('the server snapshot is the time the clock read last', ({ assert }) => {
    let time = 1_000_000
    const clock = createMinuteClock(60_000, () => time)
    time = 1_300_000
    assert.equal(clock.getServerSnapshot(), 1_000_000)
  })

  test('the shared clock starts one interval with its first subscriber and stops with its last', ({
    assert,
  }) => {
    const offA = minuteClock.subscribe(() => {})
    const offB = minuteClock.subscribe(() => {})
    assert.equal(timers.live.size, 1)
    offA()
    assert.equal(timers.live.size, 1)
    offB()
    assert.equal(timers.live.size, 0)
  })
})

test.group('pageVisibility', () => {
  test('the server snapshot is visible, whatever the document says', ({ assert }) => {
    const descriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState')
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    try {
      assert.isTrue(pageVisibility.getServerSnapshot())
    } finally {
      if (descriptor) Object.defineProperty(document, 'visibilityState', descriptor)
      else Reflect.deleteProperty(document, 'visibilityState')
    }
  })

  // Fails if a server render that reads the browser snapshot by mistake
  // throws instead of drawing the page as visible.
  test('the browser snapshot, read where there is no document, is visible', ({ assert }) => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')!
    Reflect.deleteProperty(globalThis, 'document')
    try {
      assert.isTrue(pageVisibility.getSnapshot())
    } finally {
      Object.defineProperty(globalThis, 'document', descriptor)
    }
  })

  test('follows document.visibilityState and its event', ({ assert }) => {
    const descriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState')
    let state = 'visible'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
    let calls = 0
    const off = pageVisibility.subscribe(() => calls++)
    try {
      assert.isTrue(pageVisibility.getSnapshot())
      state = 'hidden'
      document.dispatchEvent(new Event('visibilitychange'))
      assert.isFalse(pageVisibility.getSnapshot())
      assert.equal(calls, 1)
      off()
      document.dispatchEvent(new Event('visibilitychange'))
      assert.equal(calls, 1)
    } finally {
      if (descriptor) Object.defineProperty(document, 'visibilityState', descriptor)
      else Reflect.deleteProperty(document, 'visibilityState')
    }
  })
})

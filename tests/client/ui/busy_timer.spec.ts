import { test } from '@japa/runner'

import { BUSY_DELAY_MS, createBusyTimer } from '../../../src/client/ui/busy_timer.ts'

/** Timers run by hand: `run()` fires the armed one. */
function fakeTimers() {
  const armed = new Map<number, { fn: () => void; ms: number }>()
  let next = 1
  return {
    armed,
    timers: {
      setTimeout: (fn: () => void, ms: number) => {
        const handle = next++
        armed.set(handle, { fn, ms })
        return handle
      },
      clearTimeout: (handle: unknown) => void armed.delete(handle as number),
    },
    run() {
      for (const [handle, { fn }] of [...armed]) {
        armed.delete(handle)
        fn()
      }
    },
  }
}

test.group('createBusyTimer', () => {
  test('the delay is 300 ms', ({ assert }) => {
    assert.equal(BUSY_DELAY_MS, 300)
  })

  // Fails if a change is marked busy at once, or never once it waited.
  test('a change is busy only once it waited the delay; settling ends it', ({ assert }) => {
    const fake = fakeTimers()
    let changes = 0
    const timer = createBusyTimer(() => changes++, fake.timers)
    assert.isFalse(timer.busy(undefined))
    timer.track('archive')
    assert.isFalse(timer.busy('archive'))
    assert.deepEqual(
      [...fake.armed.values()].map((t) => t.ms),
      [BUSY_DELAY_MS]
    )
    fake.run()
    assert.equal(changes, 1)
    assert.isTrue(timer.busy('archive'))
    // Settled: not busy, and nothing armed.
    timer.track(undefined)
    assert.isFalse(timer.busy(undefined))
    assert.equal(fake.armed.size, 0)
  })

  // Fails if a change answered before the delay still fires its timer.
  test('a change that settles before the delay never marks anything', ({ assert }) => {
    const fake = fakeTimers()
    let changes = 0
    const timer = createBusyTimer(() => changes++, fake.timers)
    timer.track('read')
    timer.track(undefined)
    assert.equal(fake.armed.size, 0)
    assert.equal(changes, 0)
  })

  // Fails if `late` outlives its change: a second one right after a slow one is busy at once.
  test('a new change after a slow one waits the delay again', ({ assert }) => {
    const fake = fakeTimers()
    const timer = createBusyTimer(() => {}, fake.timers)
    timer.track('archive')
    fake.run()
    assert.isTrue(timer.busy('archive'))
    timer.track('read')
    assert.isFalse(timer.busy('read'))
    assert.equal(fake.armed.size, 1)
    fake.run()
    assert.isTrue(timer.busy('read'))
    // The same change again is no new change.
    timer.track('read')
    assert.equal(fake.armed.size, 0)
    assert.isTrue(timer.busy('read'))
  })

  // Fails if the timer of a change in flight outlives the row (unmount), or the
  // timer does not work again after (a remount, StrictMode's second effect).
  test('dispose clears the armed timer; tracking again starts over', ({ assert }) => {
    const fake = fakeTimers()
    let changes = 0
    const timer = createBusyTimer(() => changes++, fake.timers)
    timer.track('read')
    timer.dispose()
    assert.equal(fake.armed.size, 0)
    timer.track('read')
    assert.equal(fake.armed.size, 1)
    fake.run()
    assert.equal(changes, 1)
    assert.isTrue(timer.busy('read'))
  })

  test('the global timers by default', async ({ assert }) => {
    let changes = 0
    const timer = createBusyTimer(() => changes++)
    timer.track('read')
    await new Promise((resolve) => setTimeout(resolve, BUSY_DELAY_MS + 20))
    assert.equal(changes, 1)
    assert.isTrue(timer.busy('read'))
    timer.dispose()
  })
})

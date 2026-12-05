import { test } from '@japa/runner'

import type { InboxView } from '../../../src/client/core/inbox_store.ts'
import { createTailVerifier, firstToVerify } from '../../../src/client/ui/tail_verifier.ts'
import { item } from '../inbox_setup.ts'
import { fakeFrames, fakeIntersection, listenerCount } from './dom_fakes.ts'

// Ids in list order (newest first): rows below `verifyFrom` have smaller ids.
const A = '0192f1c0-7a3b-7c1e-9d4f-00000000000a'
const B = '0192f1c0-7a3b-7c1e-9d4f-000000000009'
const C = '0192f1c0-7a3b-7c1e-9d4f-000000000008'
const D = '0192f1c0-7a3b-7c1e-9d4f-000000000007'

test.group('firstToVerify', () => {
  test('nothing to verify without verifyFrom', ({ assert }) => {
    assert.isUndefined(firstToVerify([item(A), item(B)], true, null))
  })

  test('the first row below verifyFrom', ({ assert }) => {
    assert.equal(firstToVerify([item(A), item(B), item(C)], false, B), C)
    assert.isUndefined(firstToVerify([item(A), item(B)], false, D))
  })

  test('the head of a collapsed group that gathered it', ({ assert }) => {
    const items = [item(A), item(B, { group: 'g' }), item(C), item(D, { group: 'g' })]
    // D is below C, inside the group headed by B.
    assert.equal(firstToVerify(items, true, C), B)
    assert.equal(firstToVerify(items, false, C), D)
  })
})

/** A list with rows A..D, and a view whose `verify` the test settles by hand. */
function setup() {
  const container = document.createElement('div')
  for (const id of [A, B, C, D]) {
    const row = document.createElement('li')
    row.dataset.inboxItem = ''
    row.dataset.inboxId = id
    container.append(row)
  }
  document.body.append(container)
  let verifyFrom: string | null = B
  const runs: Array<(left: string | null) => void> = []
  const view = {
    verify: () =>
      new Promise<void>((resolve) => {
        runs.push((left) => {
          verifyFrom = left
          resolve()
        })
      }),
    store: { getSnapshot: () => ({ verifyFrom }) },
  } as unknown as Pick<InboxView, 'verify' | 'store'>
  const row = (id: string) => container.querySelector<HTMLElement>(`[data-inbox-id="${id}"]`)!
  return { container, view, runs, row, remove: () => container.remove() }
}

test.group('createTailVerifier', (group) => {
  let io: ReturnType<typeof fakeIntersection>
  let frames: ReturnType<typeof fakeFrames>
  let listeners: ReturnType<typeof listenerCount>
  group.each.setup(() => {
    io = fakeIntersection()
    frames = fakeFrames()
    listeners = listenerCount(window)
    return () => {
      listeners.restore()
      frames.restore()
      io.restore()
    }
  })

  const start = (s: ReturnType<typeof setup>, first = C) =>
    createTailVerifier({
      view: s.view,
      first,
      verifyFrom: B,
      container: () => s.container,
      root: () => null,
    })

  test('verifies once the first row to verify comes into view', async ({ assert }) => {
    const s = setup()
    const stop = start(s)
    assert.lengthOf(io.instances, 1)
    assert.isTrue(io.instances[0].observed.has(s.row(C)))
    io.instances[0].report(s.row(C), { isIntersecting: false })
    assert.lengthOf(s.runs, 0)
    io.instances[0].report(s.row(C), { isIntersecting: true })
    io.instances[0].report(s.row(C), { isIntersecting: true })
    // One check at a time.
    assert.lengthOf(s.runs, 1)
    stop()
    s.remove()
  })

  test('a row above the root counts as reached', ({ assert }) => {
    const s = setup()
    const stop = start(s)
    io.instances[0].report(s.row(C), {
      isIntersecting: false,
      rootBounds: { top: 100 } as DOMRectReadOnly,
      boundingClientRect: { bottom: 50 } as DOMRectReadOnly,
    })
    assert.lengthOf(s.runs, 1)
    stop()
    s.remove()
  })

  test('a failed check is retried on the next scroll, in one frame', async ({ assert }) => {
    const s = setup()
    const stop = start(s)
    io.instances[0].report(s.row(C), { isIntersecting: true })
    s.runs[0](B)
    await Promise.resolve()
    await Promise.resolve()
    window.dispatchEvent(new Event('scroll'))
    window.dispatchEvent(new Event('scroll'))
    assert.equal(frames.pending(), 1)
    frames.run()
    assert.lengthOf(s.runs, 2)
    // Verified: scrolls do nothing more.
    s.runs[1](null)
    await Promise.resolve()
    await Promise.resolve()
    window.dispatchEvent(new Event('scroll'))
    assert.equal(frames.pending(), 0)
    stop()
    s.remove()
  })

  test('a jump past the row (never intersecting) is seen by the scroll frame', ({ assert }) => {
    const s = setup()
    const stop = start(s)
    s.row(C).getBoundingClientRect = () => ({ bottom: -10 }) as DOMRect
    window.dispatchEvent(new Event('scroll'))
    frames.run()
    assert.lengthOf(s.runs, 1)
    stop()
    s.remove()
  })

  test('a row still below the view after a scroll does not verify', ({ assert }) => {
    const s = setup()
    const stop = start(s)
    s.row(C).getBoundingClientRect = () => ({ bottom: 500 }) as DOMRect
    window.dispatchEvent(new Event('scroll'))
    frames.run()
    assert.lengthOf(s.runs, 0)
    stop()
    s.remove()
  })

  test('a custom list: the first rendered row below verifyFrom', ({ assert }) => {
    const s = setup()
    s.row(C).remove()
    const stop = start(s)
    assert.isTrue(io.instances[0].observed.has(s.row(D)))
    stop()
    s.remove()
  })

  test('does nothing without IntersectionObserver or without the row', ({ assert }) => {
    const s = setup()
    io.restore()
    const real = globalThis.IntersectionObserver
    Reflect.deleteProperty(globalThis, 'IntersectionObserver')
    try {
      start(s)()
      assert.equal(listeners.count(), 0)
    } finally {
      if (real) globalThis.IntersectionObserver = real
    }
    io = fakeIntersection()
    const empty = document.createElement('div')
    createTailVerifier({
      view: s.view,
      first: C,
      verifyFrom: B,
      container: () => empty,
      root: () => null,
    })()
    assert.lengthOf(io.instances, 0)
    assert.equal(listeners.count(), 0)
    s.remove()
  })

  test('mount, dispose, mount again leaves no listener, frame or observer behind', async ({
    assert,
  }) => {
    const s = setup()
    const first = start(s)
    window.dispatchEvent(new Event('scroll'))
    assert.equal(frames.pending(), 1)
    first()
    assert.equal(frames.pending(), 0)
    assert.equal(listeners.count(), 0)
    assert.lengthOf(io.live(), 0)

    const second = start(s)
    assert.equal(listeners.count('scroll'), 1)
    assert.lengthOf(io.live(), 1)
    io.instances[1].report(s.row(C), { isIntersecting: true })
    second()
    // A check that settles after the dispose arms nothing.
    s.runs[0](B)
    await Promise.resolve()
    await Promise.resolve()
    window.dispatchEvent(new Event('scroll'))
    assert.equal(frames.pending(), 0)
    assert.equal(listeners.count(), 0)
    assert.lengthOf(io.live(), 0)
    s.remove()
  })
})

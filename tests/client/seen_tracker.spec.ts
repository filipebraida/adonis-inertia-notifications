// Adapted from inertiaui/notifications (js/notificationCenter.ts, trackSeen), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import { createSeenTracker } from '../../src/client/ui/seen_tracker.ts'
import type { InboxItem } from '../../src/wire.ts'
import { fakeClock } from './helpers.ts'
import { BASE, counts, inboxWith, item, ok, prop, tick } from './inbox_setup.ts'

const id = (n: number) => `0192f1c0-7a3b-7c1e-9d4f-${String(n).padStart(12, '0')}`
const A = id(3)
const B = id(2)
const C = id(1)

type Entry = Pick<
  IntersectionObserverEntry,
  'target' | 'isIntersecting' | 'intersectionRatio' | 'rootBounds' | 'intersectionRect'
>

/** An IntersectionObserver whose entries the test sends by hand (happy-dom has none). */
class FakeObserver {
  static instances: FakeObserver[] = []
  observed = new Set<Element>()
  constructor(
    public callback: (entries: Entry[]) => void,
    public options: IntersectionObserverInit = {}
  ) {
    FakeObserver.instances.push(this)
  }
  observe(el: Element) {
    this.observed.add(el)
  }
  unobserve(el: Element) {
    this.observed.delete(el)
  }
  disconnect() {
    this.observed.clear()
  }
  takeRecords() {
    return []
  }
  /** `ratio` of the element in view; `fill` the height it covers of a root `root` tall. */
  show(el: Element, ratio: number, fill?: { height: number; root: number }) {
    this.callback([
      {
        target: el,
        isIntersecting: ratio > 0,
        intersectionRatio: ratio,
        rootBounds: fill ? ({ height: fill.root } as DOMRectReadOnly) : null,
        intersectionRect: { height: fill?.height ?? 0 } as DOMRectReadOnly,
      },
    ])
  }
}

/** A document whose visibility the test switches. */
function fakeDocument() {
  const listeners = new Set<() => void>()
  const doc = {
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: (_type: string, fn: () => void) => void listeners.add(fn),
    removeEventListener: (_type: string, fn: () => void) => void listeners.delete(fn),
    set(state: DocumentVisibilityState) {
      doc.visibilityState = state
      for (const fn of [...listeners]) fn()
    },
    listeners,
  }
  return doc
}

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

async function setup(
  items: InboxItem[] = [item(A), item(B), item(C, { seenAt: 'x', readAt: 'x' })]
) {
  const answer = deferred<HttpResponseLike>()
  const ctx = inboxWith({
    [`get ${BASE}`]: ok({ items, nextCursor: null, counts: counts(2, 2) }),
    [`post ${BASE}/seen/items`]: () => answer.promise,
  })
  ctx.api.hydrate(prop({ counts: counts(2, 2) }))
  await ctx.api.view().load()
  ctx.bindings.requests.length = 0
  FakeObserver.instances = []
  const clock = fakeClock()
  const doc = fakeDocument()
  const tracker = createSeenTracker(ctx.api, {
    IntersectionObserver: FakeObserver as unknown as typeof IntersectionObserver,
    document: doc,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  })
  const observer = () => FakeObserver.instances[0]
  const sent = () =>
    ctx.bindings.requests
      .filter((r) => r.url === `${BASE}/seen/items`)
      .map((r) => r.data!.ids as string[])
  // Rows are in the document: a detached element never counts.
  const el = () => document.body.appendChild(document.createElement('li'))
  const shownCounts = () => ctx.api.store.getSnapshot().counts
  const done = () =>
    answer.resolve(ok({ change: { action: 'seen', ids: [A, B] }, counts: counts(2, 0, 6) }))
  return { ...ctx, clock, doc, tracker, observer, sent, el, shownCounts, done }
}

test.group('createSeenTracker', (group) => {
  group.each.teardown(() => {
    document.body.innerHTML = ''
  })

  test('an item half visible for a second is marked seen, in one request', async ({ assert }) => {
    const { tracker, observer, clock, sent, el } = await setup()
    const a = el()
    const b = el()
    tracker.observe(a, A)
    tracker.observe(b, B)
    observer().show(a, 0.5)
    clock.advance(100)
    observer().show(b, 1)
    clock.advance(899)
    await tick()
    assert.deepEqual(sent(), [])
    // A is seen at 1000 ms, B at 1100 ms: the short delay gathers both.
    clock.advance(101)
    await tick()
    assert.deepEqual(sent(), [])
    clock.advance(150)
    await tick()
    assert.deepEqual(sent(), [[A, B]])
    // Seen ones are watched no more.
    assert.equal(observer().observed.size, 0)
  })

  test('the unseen count moves at once', async ({ assert }) => {
    const { tracker, observer, clock, el, shownCounts, done } = await setup()
    const a = el()
    tracker.observe(a, A)
    observer().show(a, 1)
    clock.advance(1250)
    await tick()
    assert.equal(shownCounts().unseen, 1)
    done()
    await tick()
    assert.equal(shownCounts().unseen, 0)
  })

  test('less than half visible never counts; leaving before the second cancels', async ({
    assert,
  }) => {
    const { tracker, observer, clock, sent, el } = await setup()
    const a = el()
    tracker.observe(a, A)
    observer().show(a, 0.4)
    clock.advance(5000)
    observer().show(a, 0.8)
    clock.advance(600)
    observer().show(a, 0)
    clock.advance(5000)
    await tick()
    assert.deepEqual(sent(), [])
    // Back in view: a whole second again.
    observer().show(a, 0.8)
    clock.advance(999)
    observer().show(a, 0.9)
    clock.advance(1 + 250)
    await tick()
    assert.deepEqual(sent(), [[A]])
  })

  test('an item taller than the viewport counts once it fills half of it', async ({ assert }) => {
    const { tracker, observer, clock, sent, el } = await setup()
    const a = el()
    tracker.observe(a, A)
    observer().show(a, 0.3, { height: 400, root: 800 })
    clock.advance(1250)
    await tick()
    assert.deepEqual(sent(), [[A]])
  })

  test('an item already seen is never watched nor sent', async ({ assert }) => {
    const { tracker, observer, el } = await setup()
    tracker.observe(el(), C)
    tracker.observe(el(), item(A, { seenAt: 'x' }))
    assert.equal(observer().observed.size, 0)
  })

  test('an item seen elsewhere while in view is not sent', async ({ assert }) => {
    const { api, tracker, observer, clock, sent, el } = await setup()
    const a = el()
    tracker.observe(a, A)
    observer().show(a, 1)
    clock.advance(500)
    await api.receive({
      event: 'changed',
      change: { action: 'seen', ids: [A] },
      counts: counts(2, 1, 5),
    })
    clock.advance(1000)
    await tick()
    assert.deepEqual(sent(), [])
  })

  test('an id is sent once per tracker', async ({ assert }) => {
    const { tracker, observer, clock, sent, el } = await setup()
    const a = el()
    tracker.observe(a, A)
    observer().show(a, 1)
    clock.advance(1250)
    // Rendered again (a new element) before the answer marked it seen.
    const again = el()
    tracker.observe(again, A)
    observer().show(again, 1)
    clock.advance(1250)
    await tick()
    assert.deepEqual(sent(), [[A]])
  })

  // Fails if an id whose report the server did not take stays in `done` (never reported
  // again), or if it is watched again at once (a tight loop of failing requests).
  test('a report the server did not take is made again later, with a growing wait', async ({
    assert,
  }) => {
    const { tracker, observer, clock, sent, el, table } = await setup()
    table[`post ${BASE}/seen/items`] = { status: 500, headers: {}, data: {} }
    const a = el()
    tracker.observe(a, A)
    observer().show(a, 1)
    clock.advance(1250)
    await tick()
    assert.deepEqual(sent(), [[A]])
    // Not watched again at once...
    assert.isFalse(observer().observed.has(a))
    clock.advance(4999)
    assert.isFalse(observer().observed.has(a))
    // ...but a few seconds later, for a full dwell.
    clock.advance(1)
    assert.isTrue(observer().observed.has(a))
    observer().show(a, 1)
    clock.advance(1250)
    await tick()
    assert.deepEqual(sent(), [[A], [A]])
    // Failing again: the wait doubles.
    clock.advance(5000)
    assert.isFalse(observer().observed.has(a))
    clock.advance(5000)
    assert.isTrue(observer().observed.has(a))
    // Taken this time: done for good.
    table[`post ${BASE}/seen/items`] = ok({
      change: { action: 'seen', ids: [A] },
      counts: counts(2, 1, 9),
    })
    observer().show(a, 1)
    clock.advance(1250)
    await tick()
    assert.deepEqual(sent(), [[A], [A], [A]])
    clock.advance(60_000)
    assert.isFalse(observer().observed.has(a))
    tracker.dispose()
  })

  // Fails if a row watched again after a failed report escapes the stop its first watch
  // returned (React calls it on unmount), or dispose leaves it watched.
  test('a row watched again after a failed report is stopped by its first stop, and by dispose', async ({
    assert,
  }) => {
    const { tracker, observer, clock, el, table } = await setup()
    table[`post ${BASE}/seen/items`] = { status: 500, headers: {}, data: {} }
    const a = el()
    const b = el()
    const stopA = tracker.observe(a, A)
    tracker.observe(b, B)
    observer().show(a, 1)
    observer().show(b, 1)
    clock.advance(1250)
    await tick()
    clock.advance(5000)
    assert.isTrue(observer().observed.has(a))
    assert.isTrue(observer().observed.has(b))
    stopA()
    assert.isFalse(observer().observed.has(a))
    tracker.dispose()
    assert.equal(observer().observed.size, 0)
    assert.equal(clock.pending(), 0)
  })

  // Fails if a row that left (or a disposed tracker) is watched again after a failed report.
  test('a failed report does not bring back a row that left, nor a disposed tracker', async ({
    assert,
  }) => {
    const { tracker, observer, clock, el, table } = await setup()
    table[`post ${BASE}/seen/items`] = { status: 500, headers: {}, data: {} }
    const a = el()
    tracker.observe(a, A)
    observer().show(a, 1)
    clock.advance(1250)
    a.remove()
    await tick()
    clock.advance(5000)
    assert.isFalse(observer().observed.has(a))
    tracker.dispose()
    assert.equal(clock.pending(), 0)
  })

  test('the function observe returns stops watching that element', async ({ assert }) => {
    const { tracker, observer, clock, sent, el } = await setup()
    const a = el()
    const stop = tracker.observe(a, A)
    observer().show(a, 1)
    clock.advance(500)
    stop()
    assert.isFalse(observer().observed.has(a))
    clock.advance(5000)
    await tick()
    assert.deepEqual(sent(), [])
    assert.equal(clock.pending(), 0)
  })

  test('a hidden tab pauses the second', async ({ assert }) => {
    const { tracker, observer, clock, sent, el, doc } = await setup()
    const a = el()
    tracker.observe(a, A)
    observer().show(a, 1)
    clock.advance(600)
    doc.set('hidden')
    clock.advance(10_000)
    await tick()
    assert.deepEqual(sent(), [])
    doc.set('visible')
    clock.advance(399)
    await tick()
    assert.deepEqual(sent(), [])
    clock.advance(1 + 250)
    await tick()
    assert.deepEqual(sent(), [[A]])
  })

  test('an item that comes into view while the tab is hidden waits for it', async ({ assert }) => {
    const { tracker, observer, clock, sent, el, doc } = await setup()
    doc.set('hidden')
    const a = el()
    tracker.observe(a, A)
    observer().show(a, 1)
    clock.advance(10_000)
    doc.set('visible')
    clock.advance(1250)
    await tick()
    assert.deepEqual(sent(), [[A]])
  })

  test('dispose sends what was already seen, drops what was still timing', async ({ assert }) => {
    const { tracker, observer, clock, sent, el, doc } = await setup()
    const a = el()
    const b = el()
    tracker.observe(a, A)
    tracker.observe(b, B)
    observer().show(a, 1)
    clock.advance(1000)
    // A is seen (waiting for the short delay), B still timing.
    observer().show(b, 1)
    tracker.dispose()
    await tick()
    assert.deepEqual(sent(), [[A]])
    assert.equal(observer().observed.size, 0)
    assert.equal(clock.pending(), 0)
    assert.equal(doc.listeners.size, 0)
    clock.advance(5000)
    await tick()
    assert.deepEqual(sent(), [[A]])
    // Later calls do nothing.
    tracker.observe(el(), B)
    assert.equal(observer().observed.size, 0)
    tracker.dispose()
    await tick()
    assert.deepEqual(sent(), [[A]])
  })

  test('an element removed from the document is never counted and is let go', async ({
    assert,
  }) => {
    const { tracker, observer, clock, sent, el } = await setup()
    const a = el()
    const b = el()
    tracker.observe(a, A)
    tracker.observe(b, B)
    observer().show(a, 1)
    clock.advance(500)
    // Removed while timing: the dwell ends on a detached element.
    a.remove()
    clock.advance(1000)
    // Removed, then reported by the observer (as browsers do).
    b.remove()
    observer().show(b, 0)
    clock.advance(1000)
    await tick()
    assert.deepEqual(sent(), [])
    assert.equal(observer().observed.size, 0)
    assert.equal(clock.pending(), 0)
  })

  test('threshold, dwell and root are options', async ({ assert }) => {
    const { api, clock, sent, el, doc } = await setup()
    const root = el()
    const tracker = createSeenTracker(api, {
      threshold: 0.8,
      dwell: 300,
      root,
      IntersectionObserver: FakeObserver as unknown as typeof IntersectionObserver,
      document: doc,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    })
    const observer = FakeObserver.instances[FakeObserver.instances.length - 1]
    assert.strictEqual(observer.options.root, root)
    assert.include(observer.options.threshold as number[], 0.8)
    const a = el()
    tracker.observe(a, A)
    observer.show(a, 0.7)
    clock.advance(1000)
    observer.show(a, 0.8)
    clock.advance(300 + 250)
    await tick()
    assert.deepEqual(sent(), [[A]])
  })

  test('without IntersectionObserver it does nothing', async ({ assert }) => {
    const { api, el } = await setup()
    const tracker = createSeenTracker(api, { IntersectionObserver: null })
    const stop = tracker.observe(el(), A)
    stop()
    tracker.dispose()
    assert.isFunction(stop)
  })
})

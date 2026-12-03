// Adapted from inertiaui/notifications (js/inbox.test.ts, "pause" and "pause presets"), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import { connectActionErrorToasts } from '../../src/client/core/action_error_toasts.ts'
import { connectCrossTab } from '../../src/client/core/cross_tab.ts'
import { InboxHttp, InboxTimeoutError } from '../../src/client/core/http.ts'
import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import { pauseEnd } from '../../src/client/core/inbox_reducers.ts'
import { createInboxApi, serverSharedState } from '../../src/client/core/inbox_store.ts'
import type { ToastApi } from '../../src/client/core/toast_store.ts'
import type { InboxCounts, InboxItem, InboxSharedProp } from '../../src/wire.ts'
import { FakeBroadcastChannel } from './fake_broadcast_channel.ts'
import { fakeBindings, fakeClock, type RecordedRequest } from './helpers.ts'
import { BASE, ID1, ID2, item, ok, prop, tick } from './inbox_setup.ts'

/**
 * Pausing notifications in the client store, after the reference's pause
 * tests: the store reads the end of the pause from the counts (the newest
 * `at` wins) and the presets from the shared prop; `pause()` and `resume()`
 * show at once and settle with the server's answer; a failure goes back and
 * sets `actionError`, a timeout reads the counts again; a timer clears the
 * pause at its end, without a request.
 */

type Route =
  HttpResponseLike | ((req: RecordedRequest) => HttpResponseLike | Promise<HttpResponseLike>)

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
/** The store's longest single timer (24 days): a later end is armed in steps. */
const MAX_TIMER = 24 * DAY
const PRESETS: Array<number | 'tomorrow'> = [30, 60, 120, 'tomorrow']
const missing: HttpResponseLike = { status: 404, headers: {}, data: {} }
const hang = () => new Promise<HttpResponseLike>(() => {})

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

/**
 * Counts as a server with pausing on sends them: `pausedUntil` always
 * there, `latest` and `visible` fixed so an answer reloads no list.
 */
const c = (at: number, pausedUntil: string | null = null, unread = 2): InboxCounts => ({
  unread,
  unseen: unread,
  at,
  latest: ID1,
  visible: 2,
  pausedUntil,
})
const list = (items: InboxItem[], counts: InboxCounts) => ok({ items, nextCursor: null, counts })
const answer = (action: 'pause' | 'resume', counts: InboxCounts) =>
  ok({ change: { action, ids: [] }, counts })
const pauseProp = (counts: InboxCounts, over: Partial<InboxSharedProp> = {}) =>
  prop({ counts, pause: { presets: PRESETS }, ...over })

/**
 * An inbox with pausing on (unless the prop says otherwise), its default
 * list loaded, over a manual clock that also runs the requests' 1 s timeout.
 */
async function setup(routes: Record<string, Route> = {}, first: InboxSharedProp = pauseProp(c(1))) {
  const clock = fakeClock()
  const bindings = fakeBindings()
  const table: Record<string, Route> = {
    [`get ${BASE}`]: list([item(ID1), item(ID2)], first.counts),
    ...routes,
  }
  bindings.respond((req) => {
    const route = table[`${req.method} ${req.url}`]
    if (!route) return missing
    return typeof route === 'function' ? route(req) : route
  })
  const http = new InboxHttp(bindings, {
    baseUrl: () => BASE,
    uid: () => null,
    timeout: 1000,
    timers: clock,
  })
  const api = createInboxApi(http, { bindings, clock })
  api.hydrate(first)
  await api.view().load()
  bindings.requests.length = 0
  const state = () => api.store.getSnapshot()
  const urls = () => bindings.requests.map((r) => `${r.method} ${r.url}`)
  /** An ISO time `minutes` from the clock's now. */
  const later = (minutes: number) => new Date(clock.now() + minutes * MINUTE).toISOString()
  return { api, bindings, clock, state, table, urls, later }
}

const at = (minutes: number) => new Date(minutes * MINUTE).toISOString()

test.group('Inbox store | pause, from the shared prop and the counts', () => {
  // Fails if the presets or the pause are not read from the prop, or a pause that ended shows.
  test('reads the presets from the prop and the pause from its counts', async ({ assert }) => {
    const { api, state } = await setup({}, prop({ counts: c(1) }))
    assert.isNull(state().pause)
    assert.isNull(state().pausedUntil)

    api.hydrate(pauseProp(c(2, at(30))))
    assert.deepEqual(state().pause, { presets: PRESETS })
    assert.equal(state().pausedUntil, at(30))

    api.hydrate(pauseProp(c(3, null)))
    assert.deepEqual(state().pause, { presets: PRESETS })
    assert.isNull(state().pausedUntil)

    // A pause that has passed shows as none.
    api.hydrate(pauseProp(c(4, at(-5))))
    assert.isNull(state().pausedUntil)

    // Pausing turned off: no key in the prop, none in the counts.
    api.hydrate(prop({ counts: { ...c(5), pausedUntil: undefined } }))
    assert.isNull(state().pause)
    assert.isNull(state().pausedUntil)
  })

  // Fails if `pause: null` (or a pause in the counts of a prop without the
  // presets) reads as pausing on.
  test('a prop with pause null, or without it, is pausing off', async ({ assert }) => {
    const { api, state } = await setup()
    api.hydrate(prop({ counts: c(2, at(30)), pause: null }))
    assert.isNull(state().pause)
    assert.isNull(state().pausedUntil)

    api.hydrate(prop({ counts: c(3, at(30)) }))
    assert.isNull(state().pause)
    assert.isNull(state().pausedUntil)
  })

  // Fails if counts without `pausedUntil` (an older server, or pausing off on
  // the server) leave the previous pause on screen.
  test('counts without pausedUntil read as not paused', async ({ assert }) => {
    const { api, state, table } = await setup({}, pauseProp(c(1, at(30))))
    assert.equal(state().pausedUntil, at(30))
    table[`get ${BASE}/counts`] = ok({ counts: { ...c(2), pausedUntil: undefined } })

    await api.refresh({ list: false })

    assert.isNull(state().pausedUntil)
  })

  // Fails if a page read before a saved pause undoes it (older `at`).
  test('keeps a saved pause when a page the server read before it arrives', async ({ assert }) => {
    const { api, state, later } = await setup({
      [`post ${BASE}/pause`]: () => answer('pause', c(5, at(30))),
    })
    await api.pause(later(30))

    api.hydrate(pauseProp(c(3, null)))

    assert.equal(state().pausedUntil, at(30))
  })

  // Fails if the server snapshot leaves out the pause, its presets or the preferences flag.
  test('serverSharedState carries the pause, its presets and the preferences flag', ({
    assert,
  }) => {
    const p = pauseProp(c(1, at(30)), { preferences: true })
    const snapshot = serverSharedState(p)
    assert.equal(snapshot.pausedUntil, at(30))
    assert.deepEqual(snapshot.pause, { presets: PRESETS })
    assert.isTrue(snapshot.preferences)

    const off = serverSharedState(prop({ counts: c(1) }))
    assert.isNull(off.pausedUntil)
    assert.isNull(off.pause)
    assert.isFalse(off.preferences)
    assert.isNull(serverSharedState(null).pause)
    assert.isFalse(serverSharedState(null).preferences)
  })
})

test.group('Inbox store | pause and resume', (group) => {
  group.each.setup(() => FakeBroadcastChannel.reset())

  // Fails if the pause waits for the server, sends the wrong body, or the answer's
  // counts are not taken.
  test('shows a pause at once, then the server end from the answer', async ({ assert }) => {
    const gate = deferred<HttpResponseLike>()
    const { api, bindings, state, urls, later } = await setup({
      [`post ${BASE}/pause`]: () => gate.promise,
    })

    const pausing = api.pause(new Date(later(60)))

    assert.deepEqual(urls(), [`post ${BASE}/pause`])
    assert.deepEqual(bindings.requests[0].data, { until: later(60) })
    assert.equal(state().pausedUntil, later(60))
    // The server keeps its own reading of the time.
    gate.resolve(answer('pause', c(5, at(61))))
    await pausing
    assert.equal(state().pausedUntil, at(61))
    assert.equal(state().counts.at, 5)
    assert.isNull(state().actionError)
    // Neither `latest` nor `visible` moved: no list reloads.
    assert.deepEqual(urls(), [`post ${BASE}/pause`])
  })

  // Fails if an ISO string is not taken, or an invalid time is sent.
  test('takes an ISO string; refuses what is not a date, without a request', async ({ assert }) => {
    const { api, state, urls, later } = await setup({
      [`post ${BASE}/pause`]: () => answer('pause', c(5, at(30))),
    })
    await assert.rejects(() => api.pause('not a date'), TypeError)
    await assert.rejects(() => api.pause(new Date(Number.NaN)), TypeError)
    assert.deepEqual(urls(), [])

    await api.pause(later(30))
    assert.deepEqual(urls(), [`post ${BASE}/pause`])
    assert.equal(state().pausedUntil, at(30))
  })

  // Fails if a rejected pause stays on screen, or says nothing.
  test('undoes a pause the server rejects, and raises the error toast', async ({ assert }) => {
    const { api, state, later } = await setup({
      [`post ${BASE}/pause`]: { status: 422, headers: {}, data: {} },
    })
    const errors: string[] = []
    const toast = {
      error: (text: string) => errors.push(text),
      dismiss() {},
    } as unknown as ToastApi
    const off = connectActionErrorToasts(api, toast)

    await api.pause(later(30))

    assert.isNull(state().pausedUntil)
    assert.isNotNull(state().actionError)
    assert.lengthOf(errors, 1)
    off()
  })

  // Fails if resuming waits for the server, or a failed resume leaves the pause off.
  test('resumes at once, and goes back to the pause when resuming fails', async ({ assert }) => {
    const gate = deferred<HttpResponseLike>()
    const { api, state, urls } = await setup(
      { [`post ${BASE}/resume`]: () => gate.promise },
      pauseProp(c(1, at(60)))
    )

    const resuming = api.resume()

    assert.deepEqual(urls(), [`post ${BASE}/resume`])
    assert.isNull(state().pausedUntil)
    gate.resolve({ status: 500, headers: {}, data: {} })
    await resuming
    assert.equal(state().pausedUntil, at(60))
    assert.isNotNull(state().actionError)
  })

  // Fails if a resume the server saved does not stick.
  test('keeps a resume once the server saved it', async ({ assert }) => {
    const { api, state } = await setup(
      { [`post ${BASE}/resume`]: () => answer('resume', c(5, null)) },
      pauseProp(c(1, at(60)))
    )
    await api.resume()
    assert.isNull(state().pausedUntil)
    assert.isNull(state().actionError)
  })

  // Fails if a request goes out while pausing is off, or to resume what is not paused.
  test('sends nothing while pausing is off, or to resume when not paused', async ({ assert }) => {
    const { api, urls, later } = await setup({}, prop({ counts: c(1) }))
    await api.pause(later(30))
    assert.isNull(api.store.getSnapshot().pausedUntil)

    api.hydrate(pauseProp(c(2, null)))
    await api.resume()

    assert.deepEqual(urls(), [])
  })

  // Fails if the server's value undoes a pause still being saved.
  test('a pending pause wins over the server value until its answer', async ({ assert }) => {
    const gate = deferred<HttpResponseLike>()
    const { api, state, later } = await setup({
      [`post ${BASE}/pause`]: () => gate.promise,
    })
    const pausing = api.pause(later(30))

    // A reading taken while the request is on its way (another tab's resume).
    await api.receive({ event: 'changed', change: { action: 'resume', ids: [] }, counts: c(4) })
    assert.equal(state().pausedUntil, later(30))

    gate.resolve(answer('pause', c(5, at(30))))
    await pausing
    assert.equal(state().pausedUntil, at(30))
  })

  // Fails if the answers of two quick changes leave the first one on screen.
  test('two quick changes end on the last one', async ({ assert }) => {
    const first = deferred<HttpResponseLike>()
    const second = deferred<HttpResponseLike>()
    const { api, state, later } = await setup({
      [`post ${BASE}/pause`]: () => first.promise,
      [`post ${BASE}/resume`]: () => second.promise,
    })
    const pausing = api.pause(later(30))
    const resuming = api.resume()
    assert.isNull(state().pausedUntil)

    // The resume answers first, the pause's answer (read before it) after.
    second.resolve(answer('resume', c(6, null)))
    await resuming
    assert.isNull(state().pausedUntil)
    first.resolve(answer('pause', c(5, at(30))))
    await pausing
    assert.isNull(state().pausedUntil)
  })

  // Fails if a pause or resume answer bypasses the counts path that tells an arrival
  // without realtime (`takeAnswerCounts`).
  test('an answer whose counts show an arrival reloads the list, without realtime', async ({
    assert,
  }) => {
    const { api, urls, later, table } = await setup({
      [`post ${BASE}/pause`]: () =>
        answer('pause', { ...c(5, at(30), 3), latest: '0192f1c0-7a3b-7c1e-9d4f-000000000009' }),
    })
    table[`get ${BASE}`] = list([item(ID1), item(ID2)], c(6, at(30), 3))

    await api.pause(later(30))
    await tick()

    assert.deepEqual(urls(), [`post ${BASE}/pause`, `get ${BASE}`])
  })

  // Fails if the other tabs do not hear of the pause, or of the resume.
  test('another tab shows the pause and the resume through the relay', async ({ assert }) => {
    const left = await setup({
      [`post ${BASE}/pause`]: () => answer('pause', c(5, at(30))),
      [`post ${BASE}/resume`]: () => answer('resume', c(6, null)),
    })
    const right = await setup()
    const off = [
      connectCrossTab(left.api, { BroadcastChannel: FakeBroadcastChannel as any }),
      connectCrossTab(right.api, { BroadcastChannel: FakeBroadcastChannel as any }),
    ]

    await left.api.pause(left.later(30))
    await tick()
    assert.equal(right.state().pausedUntil, at(30))
    assert.deepEqual(right.urls(), [])

    await left.api.resume()
    await tick()
    assert.isNull(right.state().pausedUntil)
    off.forEach((dispose) => dispose())
  })

  // Fails if a change from elsewhere is not applied, or an older one undoes a newer one.
  test('applies a pause from elsewhere, and ignores an older change that comes late', async ({
    assert,
  }) => {
    const { api, state, urls } = await setup()

    await api.receive({
      event: 'changed',
      change: { action: 'pause', ids: [] },
      counts: c(5, at(120)),
    })
    assert.equal(state().pausedUntil, at(120))

    // A resume the server saved before the pause does not undo it.
    await api.receive(
      { event: 'changed', change: { action: 'resume', ids: [] }, counts: c(4) },
      'tab'
    )
    assert.equal(state().pausedUntil, at(120))

    await api.receive({ event: 'changed', change: { action: 'resume', ids: [] }, counts: c(6) })
    assert.isNull(state().pausedUntil)
    assert.deepEqual(urls(), [])
  })

  // Fails if counts of the same instant that differ only by the pause count as the same.
  test('a reading of the same instant that differs only by the pause is taken', async ({
    assert,
  }) => {
    const { api, state } = await setup()
    await api.receive({
      event: 'changed',
      change: { action: 'pause', ids: [] },
      counts: c(1, at(30)),
    })
    assert.equal(state().pausedUntil, at(30))
  })

  // Fails if an answer for the previous user lands on the next one's inbox.
  test('a pause answered after the user switched changes nothing', async ({ assert }) => {
    const gate = deferred<HttpResponseLike>()
    const { api, state, later } = await setup({
      [`post ${BASE}/pause`]: () => gate.promise,
    })
    const pausing = api.pause(later(30))
    api.hydrate(pauseProp(c(1), { identity: 'someone-else' }))
    assert.isNull(state().pausedUntil)

    gate.resolve(answer('pause', c(5, at(30))))
    await pausing
    assert.isNull(state().pausedUntil)
    assert.isNull(state().actionError)
  })
})

test.group('Inbox store | a pause or resume that timed out', () => {
  /** Runs `fn`, lets its request time out, and waits for the re-reads. */
  async function timeOut(ctx: Awaited<ReturnType<typeof setup>>, fn: () => Promise<unknown>) {
    const running = fn()
    await tick()
    ctx.clock.advance(1000)
    await tick()
    await tick()
    // The second read, when the first one said "not applied".
    ctx.clock.advance(10_000)
    await tick()
    await tick()
    await running
  }

  // Fails if a timed-out pause the server saved is undone, or reports an error.
  test('saved on the server: the pause stays, no error', async ({ assert }) => {
    const ctx = await setup({
      [`post ${BASE}/pause`]: hang,
      [`get ${BASE}/counts`]: ok({ counts: c(50, at(30)) }),
    })
    await timeOut(ctx, () => ctx.api.pause(ctx.later(30)))

    assert.equal(ctx.state().pausedUntil, at(30))
    assert.isNull(ctx.state().actionError)
    assert.equal(ctx.state().counts.at, 50)
    assert.include(ctx.urls(), `get ${BASE}/counts`)
  })

  // Fails if a timed-out pause the server did not save stays on screen, or says nothing.
  test('not saved: read again a little later, then undone with the error', async ({ assert }) => {
    const ctx = await setup({
      [`post ${BASE}/pause`]: hang,
      [`get ${BASE}/counts`]: ok({ counts: c(50, null) }),
    })
    await timeOut(ctx, () => ctx.api.pause(ctx.later(30)))

    assert.isNull(ctx.state().pausedUntil)
    assert.instanceOf(ctx.state().actionError, InboxTimeoutError)
    assert.deepEqual(
      ctx.urls().filter((u) => u === `get ${BASE}/counts`),
      [`get ${BASE}/counts`, `get ${BASE}/counts`]
    )
  })

  // Fails if the optimistic pause flickers off while the outcome is being read.
  test('the pause stays on screen while the counts are read again', async ({ assert }) => {
    const reread = deferred<HttpResponseLike>()
    const ctx = await setup({
      [`post ${BASE}/pause`]: hang,
      [`get ${BASE}/counts`]: () => reread.promise,
    })
    const pausing = ctx.api.pause(at(30))
    await tick()
    ctx.clock.advance(1000)
    await tick()
    assert.include(ctx.urls(), `get ${BASE}/counts`)
    assert.equal(ctx.state().pausedUntil, at(30))
    reread.resolve(ok({ counts: c(50, at(30)) }))
    await pausing
    assert.equal(ctx.state().pausedUntil, at(30))
  })

  // Fails if a timed-out resume the server saved puts the pause back.
  test('a resume saved on the server stays resumed', async ({ assert }) => {
    const ctx = await setup(
      {
        [`post ${BASE}/resume`]: hang,
        [`get ${BASE}/counts`]: ok({ counts: c(50, null) }),
      },
      pauseProp(c(1, at(60)))
    )
    await timeOut(ctx, () => ctx.api.resume())

    assert.isNull(ctx.state().pausedUntil)
    assert.isNull(ctx.state().actionError)
  })
})

test.group('Inbox store | the end of a pause', () => {
  // Fails if the pause stays after its time, ends early, or needs a request to end.
  test('clears the pause by itself once its time passes', async ({ assert }) => {
    const { api, clock, state, urls } = await setup({}, pauseProp(c(1, at(30))))
    let calls = 0
    const off = api.store.subscribe(() => calls++)

    clock.advance(30 * MINUTE - 1)
    assert.equal(state().pausedUntil, at(30))
    assert.equal(calls, 0)

    clock.advance(1)
    assert.isNull(state().pausedUntil)
    assert.equal(calls, 1)
    assert.deepEqual(urls(), [])
    off()
  })

  // Fails if a pause longer than the longest timer ends at once (overflow) or early.
  test('waits for a pause longer than the longest timer, in steps', async ({ assert }) => {
    const { api, clock, state } = await setup({}, pauseProp(c(1, at(30 * 24 * 60))))
    let calls = 0
    const off = api.store.subscribe(() => calls++)

    clock.advance(MAX_TIMER)
    assert.equal(state().pausedUntil, at(30 * 24 * 60))
    assert.equal(calls, 0)
    assert.equal(clock.pending(), 1)

    clock.advance(30 * DAY - MAX_TIMER)
    assert.isNull(state().pausedUntil)
    assert.equal(calls, 1)
    assert.equal(clock.pending(), 0)
    off()
  })

  // Fails if a timer outlives the pause, or the inbox of the user who paused.
  test('stops waiting for a pause that ended early, and forgets it at logout', async ({
    assert,
  }) => {
    const { api, clock, state } = await setup({}, pauseProp(c(1, at(30))))
    assert.equal(clock.pending(), 1)

    await api.receive({ event: 'changed', change: { action: 'resume', ids: [] }, counts: c(5) })
    assert.equal(clock.pending(), 0)

    await api.receive({
      event: 'changed',
      change: { action: 'pause', ids: [] },
      counts: c(6, at(60)),
    })
    assert.equal(clock.pending(), 1)

    api.hydrate(null)
    assert.isNull(state().pause)
    assert.isNull(state().pausedUntil)
    assert.equal(clock.pending(), 0)
  })

  // Fails if destroying the store leaves the pause timer armed.
  test('destroy disarms the timer', async ({ assert }) => {
    const { api, clock } = await setup({}, pauseProp(c(1, at(30))))
    api.destroy()
    assert.equal(clock.pending(), 0)
  })
})

test.group('Inbox store | preferences flag', () => {
  // Fails if the store does not say whether preferences are on, or keeps an old answer.
  test('reads preferences from the prop: on, off, absent, and turned off by a visit', async ({
    assert,
  }) => {
    const { api, state } = await setup({}, prop({ counts: c(1), preferences: true }))
    assert.isTrue(state().preferences)

    // A server older than the flag says nothing: off.
    api.hydrate(prop({ counts: c(2) }))
    assert.isFalse(state().preferences)

    api.hydrate(prop({ counts: c(3), preferences: true }))
    assert.isTrue(state().preferences)
    api.hydrate(prop({ counts: c(4), preferences: false }))
    assert.isFalse(state().preferences)

    // Another user's inbox starts from its own prop; logout forgets it.
    api.hydrate(prop({ counts: c(5), preferences: true, identity: 'someone-else' }))
    assert.isTrue(state().preferences)
    api.hydrate(null)
    assert.isFalse(state().preferences)
  })
})

test.group('pauseEnd', (group) => {
  const zone = process.env.TZ
  group.each.teardown(() => {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })

  // Fails if a preset of minutes is not counted from `now`.
  test('ends a pause of minutes that many minutes from now', ({ assert }) => {
    const now = new Date('2026-11-18T10:00:00Z')
    assert.equal(pauseEnd(30, now).toISOString(), '2026-11-18T10:30:00.000Z')
    assert.equal(pauseEnd(120, now).toISOString(), '2026-11-18T12:00:00.000Z')
  })

  // Fails if "tomorrow" is not 08:00 the next local day, across midnight, a year end
  // or a change of the clocks.
  test('tomorrow is 08:00 the next day in local time, across a year end and DST', ({ assert }) => {
    // Five hours behind UTC in November, so local days end at 05:00 UTC.
    process.env.TZ = 'America/New_York'

    assert.equal(
      pauseEnd('tomorrow', new Date(2026, 10, 18, 10, 0)).getTime(),
      new Date(2026, 10, 19, 8, 0).getTime()
    )
    assert.equal(
      pauseEnd('tomorrow', new Date(2026, 10, 18, 23, 59, 59)).toISOString(),
      '2026-11-19T13:00:00.000Z'
    )
    assert.equal(
      pauseEnd('tomorrow', new Date(2026, 10, 19, 0, 1)).toISOString(),
      '2026-11-20T13:00:00.000Z'
    )
    assert.equal(
      pauseEnd('tomorrow', new Date(2026, 11, 31, 23, 30)).toISOString(),
      '2027-01-01T13:00:00.000Z'
    )
    // Clocks move forward on the night of 8 March 2026, so 08:00 is four hours behind UTC.
    assert.equal(
      pauseEnd('tomorrow', new Date(2026, 2, 7, 23, 30)).toISOString(),
      '2026-03-08T12:00:00.000Z'
    )
    // And back on 1 November 2026: 08:00 is five hours behind again.
    assert.equal(
      pauseEnd('tomorrow', new Date(2026, 9, 31, 23, 30)).toISOString(),
      '2026-11-01T13:00:00.000Z'
    )
  })

  // Fails if the end is counted from another moment than the call's, without `now`.
  test('counts from the moment of the call when no now is given', ({ assert }) => {
    const before = Date.now()
    const end = pauseEnd(30).getTime()
    assert.isAtLeast(end, before + 30 * MINUTE)
    assert.isAtMost(end, Date.now() + 30 * MINUTE)
  })
})

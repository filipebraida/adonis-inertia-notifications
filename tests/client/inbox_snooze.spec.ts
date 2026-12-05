import { test } from '@japa/runner'

import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import { isSnoozed } from '../../src/client/core/inbox_reducers.ts'
import {
  refreshAfterLoss,
  setInboxRealtime,
  type InboxClock,
} from '../../src/client/core/inbox_store.ts'
import type { InboxCounts, InboxItem, RealtimeMessage } from '../../src/wire.ts'
import { BASE, ID1, ID2, counts, inboxWith, item, ok, prop, tick } from './inbox_setup.ts'

/**
 * Snoozing in the client store, after the snooze tests of the reference's
 * `js/inbox.test.ts` (out of the inbox and its counts, into the Snoozed
 * list, rolled back on failure; bulk reads leave snoozed items alone; a
 * snooze of another session), plus the wake timer, which the reference
 * leaves to a scheduled command.
 */

// UUID v7-like ids that sort as strings: C < B (ID2) < A (ID1) < NEW.
const A = ID1
const B = ID2
const C = '0192f1c0-7a3b-7c1e-9d4f-000000000001'
const NEW = '0192f1c0-7a3b-7c1e-9d4f-000000000009'

const HOUR = 3_600_000
const DAY = 24 * HOUR

const list = (items: InboxItem[], c: InboxCounts, nextCursor: string | null = null) =>
  ok({ items, nextCursor, counts: c })
const answer = (action: string, ids: string[], c: InboxCounts, extra: object = {}) =>
  ok({ change: { action, ids, ...extra }, counts: c })
const failed: HttpResponseLike = { status: 500, headers: {}, data: {} }
const idsOf = (items: InboxItem[]) => items.map((i) => i.id)

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

/** A clock whose timers fire only when the test moves it. */
function manualClock(start = Date.now()) {
  let time = start
  let next = 1
  const timers = new Map<number, { at: number; fn: () => void }>()
  const clock: InboxClock & {
    advance(ms: number): void
    /** Moves the time without firing anything: a laptop asleep, a background tab. */
    skip(ms: number): void
    pending(): number
    /** The delay of every timer armed, in order. */
    delays: number[]
  } = {
    now: () => time,
    delays: [],
    skip(ms) {
      time += ms
    },
    setTimer(fn, ms) {
      clock.delays.push(ms)
      const id = next++
      timers.set(id, { at: time + ms, fn })
      return id
    },
    clearTimer: (h) => void timers.delete(h as number),
    advance(ms) {
      const target = time + ms
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, t]) => t.at <= target)
          .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0]
        if (!due) break
        timers.delete(due[0])
        time = due[1].at
        due[1].fn()
      }
      time = target
    },
    pending: () => timers.size,
  }
  return clock
}

const later = (ms = HOUR) => new Date(Date.now() + ms)

/**
 * `A` and `B` (unread, unseen, billing) in the default view; `C` snoozed
 * for an hour in the `snoozed` view. The clock is manual, so no wake timer
 * fires behind the test's back.
 */
async function loaded(routes: Parameters<typeof inboxWith>[0] = {}, c = counts(2, 2)) {
  const clock = manualClock()
  const snoozedC = item(C, { snoozedUntil: later().toISOString() })
  const ctx = inboxWith(
    {
      [`get ${BASE}`]: list([item(A), item(B)], c),
      [`get ${BASE}?filter=snoozed`]: list([snoozedC], c),
      ...routes,
    },
    { clock }
  )
  ctx.api.hydrate(prop({ counts: c }))
  await ctx.api.view().load()
  const snoozed = ctx.api.view('snoozed')
  await snoozed.load({ filter: 'snoozed' })
  ctx.bindings.requests.length = 0
  return { ...ctx, clock, snoozed, snoozedIds: () => idsOf(snoozed.store.getSnapshot().items) }
}

test.group('Inbox store | snooze', () => {
  // Fails if snoozing moves no count, keeps the item in the inbox list or
  // leaves the snoozed list without it, or sends no time.
  test('out of the inbox and its counts at once, into the Snoozed list', async ({ assert }) => {
    const gate = deferred<HttpResponseLike>()
    const c: InboxCounts = { ...counts(2, 2), categories: { billing: 2 } }
    const { api, state, snoozedIds, bindings } = await loaded(
      { [`post ${BASE}/${A}/snooze`]: () => gate.promise },
      c
    )
    const until = later()

    const snoozing = api.snooze(A, until)

    assert.deepEqual(bindings.requests[0].data, { until: until.toISOString() })
    assert.deepEqual(state().counts, { ...counts(1, 1), categories: { billing: 1 } })
    assert.deepEqual(idsOf(state().items), [B])
    assert.deepEqual(snoozedIds(), [A, C])
    gate.resolve(
      answer('snooze', [A], counts(1, 1, 10), { until: until.toISOString() }) as HttpResponseLike
    )
    await snoozing
    assert.deepEqual(idsOf(state().items), [B])
    assert.deepEqual(snoozedIds(), [A, C])
    assert.deepEqual(state().counts, counts(1, 1, 10))
    assert.isNull(state().actionError)
  })

  // Fails if a failed snooze leaves the item out of the inbox or its count down.
  test('a failure puts it back and sets actionError', async ({ assert }) => {
    const c: InboxCounts = { ...counts(2, 2), categories: { billing: 2 } }
    const { api, state, snoozedIds } = await loaded({ [`post ${BASE}/${A}/snooze`]: failed }, c)

    await api.snooze(A, later())

    assert.deepEqual(idsOf(state().items), [A, B])
    assert.deepEqual(snoozedIds(), [C])
    assert.deepEqual(state().counts, c)
    assert.isNotNull(state().actionError)
  })

  // Fails if a read item's snooze moves the unread count.
  test('snoozing a read item moves no count', async ({ assert }) => {
    const read = { readAt: '2026-12-01T10:00:00.000Z', seenAt: '2026-12-01T10:00:00.000Z' }
    const { api, state } = await loaded({
      [`get ${BASE}`]: list([item(A, read), item(B)], counts(1, 1)),
      [`post ${BASE}/${A}/snooze`]: answer('snooze', [A], counts(1, 1, 10)),
    })
    await api.view().load()

    const snoozing = api.snooze(A, later())
    assert.deepEqual(state().counts, counts(1, 1))
    await snoozing
  })

  // Fails if `snooze` sends a request (or applies anything) without a valid time.
  test('a snooze without a valid time rejects with a TypeError and sends nothing', async ({
    assert,
  }) => {
    const { api, state, urls } = await loaded()
    const refusal = async (fn: () => Promise<unknown>) => {
      try {
        await fn()
      } catch (error) {
        return error
      }
    }
    for (const error of [
      await refusal(() => api.snooze(A, new Date('nope'))),
      await refusal(() => api.batch('snooze', [A, B])),
    ]) {
      assert.instanceOf(error, TypeError)
      assert.match((error as Error).message, /until/)
    }
    assert.deepEqual(urls(), [])
    assert.deepEqual(idsOf(state().items), [A, B])
  })

  // Fails if a batch snooze sends no time, or an unsnooze sends one.
  test('a batch snooze sends its time; a batch unsnooze none', async ({ assert }) => {
    const { api, state, snoozedIds, bindings } = await loaded({
      [`post ${BASE}/batch`]: (req) =>
        answer(String(req.data!.action), req.data!.ids as string[], counts(0, 0, 10)),
    })
    const until = later()

    await api.batch('snooze', [A, B], { until })
    assert.deepEqual(bindings.requests[0].data, {
      action: 'snooze',
      ids: [A, B],
      until: until.toISOString(),
    })
    assert.deepEqual(idsOf(state().items), [])
    assert.deepEqual(snoozedIds(), [A, B, C])

    await api.batch('unsnooze', [C])
    assert.deepEqual(bindings.requests[1].data, { action: 'unsnooze', ids: [C] })
    assert.deepEqual(snoozedIds(), [A, B])
  })

  // Fails if unsnoozing leaves the item in the Snoozed list or out of the inbox and its counts.
  test('unsnoozing brings it back into the inbox list and the counts', async ({ assert }) => {
    const { api, state, snoozedIds, urls } = await loaded({
      [`post ${BASE}/${C}/unsnooze`]: answer('unsnooze', [C], counts(3, 3, 10)),
    })

    const unsnoozing = api.unsnooze(C)
    assert.deepEqual(state().counts, counts(3, 3))
    assert.deepEqual(snoozedIds(), [])
    assert.deepEqual(idsOf(state().items), [A, B, C])
    await unsnoozing
    assert.deepEqual(urls(), [`post ${BASE}/${C}/unsnooze`])
    assert.isNull(state().items[2].snoozedUntil)
  })

  // Fails if unsnoozing an item the lists show in the inbox sends a request.
  test('unsnoozing an item already in the inbox sends nothing', async ({ assert }) => {
    const { api, urls } = await loaded()
    await api.unsnooze(A)
    assert.deepEqual(urls(), [])
  })

  // Fails if an unsnooze change for an archived item makes it enter the inbox list.
  test('an unsnooze of an archived item keeps it in the archive only', async ({ assert }) => {
    const archived = item(NEW, {
      archivedAt: '2026-12-01T10:00:00.000Z',
      snoozedUntil: later().toISOString(),
    })
    const { api, state } = await loaded({
      [`get ${BASE}?filter=archived`]: list([archived], counts(2, 2)),
    })
    const archive = api.view('archive')
    await archive.load({ filter: 'archived' })

    await api.receive({
      event: 'changed',
      change: { action: 'unsnooze', ids: [NEW] },
      counts: counts(2, 2, 10),
    })

    assert.deepEqual(idsOf(state().items), [A, B])
    assert.deepEqual(idsOf(archive.store.getSnapshot().items), [NEW])
    assert.isNull(archive.store.getSnapshot().items[0].snoozedUntil)
    assert.deepEqual(state().counts, counts(2, 2, 10))
  })

  // Fails if "mark all read" reaches a snoozed item (the server leaves it unread), or a
  // snoozed row sets its bound.
  test('mark all read leaves snoozed items alone', async ({ assert }) => {
    const { api, snoozed, bindings } = await loaded({
      [`post ${BASE}/read`]: answer('read', [A, B], counts(0, 0, 10)),
    })
    await api.markAllRead()

    assert.isNull(snoozed.store.getSnapshot().items[0].readAt)
    assert.deepEqual(bindings.requests[0].data, { before: A })
  })

  // Fails if the snoozed list takes an arrival, or a snoozed item from another session
  // stays in the inbox list.
  test('the snoozed list holds only snoozed items; a snooze from elsewhere applies', async ({
    assert,
  }) => {
    const { api, state, snoozedIds } = await loaded({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(3, 3) }),
    })
    await api.receive({ event: 'arrived', id: NEW, counts: counts(3, 3, 10) })
    assert.deepEqual(idsOf(state().items), [NEW, A, B])
    assert.deepEqual(snoozedIds(), [C])

    const until = later().toISOString()
    const msg: RealtimeMessage = {
      event: 'changed',
      change: { action: 'snooze', ids: [A], until },
      counts: counts(2, 2, 11),
    }
    await api.receive(msg, 'realtime')
    assert.deepEqual(idsOf(state().items), [NEW, B])
    assert.deepEqual(snoozedIds(), [A, C])
    assert.equal(api.view('snoozed').store.getSnapshot().items[0].snoozedUntil, until)
    assert.deepEqual(state().counts, counts(2, 2, 11))
  })

  // Fails if the client clock decides list membership: an item the server lists as
  // snoozed must stay there, and out of the inbox, until a refresh says otherwise.
  test('a client clock ahead of the server does not show a snoozed item as active', async ({
    assert,
  }) => {
    const ended = item(C, { snoozedUntil: new Date(Date.now() - HOUR).toISOString() })
    const { api, state, snoozedIds } = await loaded({
      [`get ${BASE}?filter=snoozed`]: list([ended], counts(2, 2)),
      [`post ${BASE}/${C}/read`]: answer('read', [C], counts(2, 2, 10)),
    })
    await api.view('snoozed').load()
    assert.isFalse(isSnoozed(ended, new Date()))

    await api.read(C)

    assert.deepEqual(snoozedIds(), [C])
    assert.deepEqual(idsOf(state().items), [A, B])
  })

  // Fails if a row the server lists in the inbox with a snooze that ended (due, not woken
  // yet: the server wakes a few per read) drops out of the list when it changes.
  test('a due row the server listed in the inbox stays there when read', async ({ assert }) => {
    const due = item(A, { snoozedUntil: new Date(Date.now() - HOUR).toISOString() })
    const { api, state } = await loaded({
      [`get ${BASE}`]: list([due, item(B)], counts(2, 2)),
      [`post ${BASE}/${A}/read`]: answer('read', [A], counts(1, 1, 10)),
    })
    await api.view().load()

    await api.read(A)
    assert.deepEqual(idsOf(state().items), [A, B])
    assert.isNotNull(state().items[0].readAt)
  })

  // Fails if a snoozed item held behind the "N new" pill stays there.
  test('snoozing an item held behind the pill takes it out of the pill', async ({ assert }) => {
    const { api, state } = await loaded({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(3, 3) }),
      [`post ${BASE}/${NEW}/snooze`]: answer('snooze', [NEW], counts(2, 2, 20)),
    })
    api.view().holdArrivals(true)
    await api.receive({ event: 'arrived', id: NEW, counts: counts(3, 3, 10) })
    assert.deepEqual(idsOf(state().pending), [NEW])

    await api.snooze(NEW, later())
    assert.deepEqual(idsOf(state().pending), [])
  })
})

test.group('Inbox store | changes that arrive out of order', () => {
  // Fails if a change older (by its counts stamp) than the last one applied to the same id
  // is applied after it: a quick snooze then unsnooze in another tab, whose realtime and
  // cross-tab copies cross, would leave the row hidden in the Snoozed list until a reload.
  test('a stale snooze after a newer unsnooze leaves the row in the inbox', async ({ assert }) => {
    const { api, state, snoozedIds } = await loaded()
    const until = later().toISOString()
    await api.receive(
      { event: 'changed', change: { action: 'unsnooze', ids: [C] }, counts: counts(3, 3, 11) },
      'realtime'
    )
    assert.deepEqual(idsOf(state().items), [A, B, C])

    await api.receive(
      { event: 'changed', change: { action: 'snooze', ids: [C], until }, counts: counts(2, 2, 10) },
      'tab'
    )
    assert.deepEqual(idsOf(state().items), [A, B, C])
    assert.deepEqual(snoozedIds(), [])
    // The counts keep the newer reading as they always did.
    assert.deepEqual(state().counts, counts(3, 3, 11))

    // A later change of the same id is applied as usual.
    await api.receive(
      { event: 'changed', change: { action: 'snooze', ids: [C], until }, counts: counts(2, 2, 12) },
      'realtime'
    )
    assert.deepEqual(snoozedIds(), [C])
  })

  // Fails if this tab's own answered change does not count as the last one applied: a
  // message from elsewhere older than its answer would undo it on screen.
  test("a message older than this tab's own answer is not applied over it", async ({ assert }) => {
    const { api, state } = await loaded({
      [`post ${BASE}/${A}/read`]: answer('read', [A], counts(1, 2, 12)),
    })
    await api.read(A)
    await api.receive(
      { event: 'changed', change: { action: 'unread', ids: [A] }, counts: counts(2, 2, 11) },
      'realtime'
    )
    assert.isNotNull(state().items.find((i) => i.id === A)!.readAt)
  })

  // Fails if the stale message's other ids are skipped too: only the ids that saw a newer
  // change are left alone.
  test('only the ids with a newer change are skipped', async ({ assert }) => {
    const { api, state } = await loaded()
    await api.receive(
      { event: 'changed', change: { action: 'read', ids: [A] }, counts: counts(1, 2, 11) },
      'realtime'
    )
    await api.receive(
      { event: 'changed', change: { action: 'unread', ids: [A, B] }, counts: counts(2, 2, 10) },
      'tab'
    )
    // A keeps the newer read; B took the unread (it was unread already).
    assert.isNotNull(state().items.find((i) => i.id === A)!.readAt)
    await api.receive(
      { event: 'changed', change: { action: 'read', ids: [B] }, counts: counts(1, 1, 9) },
      'tab'
    )
    assert.isNull(state().items.find((i) => i.id === B)!.readAt)
  })
})

test.group('Inbox store | snooze wake timer', () => {
  function withClock(routes: Parameters<typeof inboxWith>[0] = {}) {
    const clock = manualClock()
    const ctx = inboxWith(routes, { clock })
    const countsAsked = () => ctx.urls().filter((u) => u === `get ${BASE}/counts`).length
    return { ...ctx, clock, countsAsked }
  }
  const wakeIn = (clock: { now(): number }, ms: number) => new Date(clock.now() + ms).toISOString()

  // Fails if the timer does not refresh at `wakeAt`, or refreshes before it.
  test('refreshes when the next snooze ends, and arms again for newer counts', async ({
    assert,
  }) => {
    let at = 100
    const { api, clock, countsAsked } = withClock({
      [`get ${BASE}/counts`]: () => ok({ counts: counts(1, 1, at++) }),
    })
    api.hydrate(prop({ counts: { ...counts(1, 1), wakeAt: wakeIn(clock, HOUR) } }))

    clock.advance(HOUR - 1)
    assert.equal(countsAsked(), 0)
    clock.advance(1)
    await tick()
    assert.equal(countsAsked(), 1)

    // A newer reading with another snooze arms it for that one.
    await api.receive({
      event: 'changed',
      change: { action: 'read', ids: [ID1] },
      counts: { ...counts(1, 1, at++), wakeAt: wakeIn(clock, 2 * HOUR) },
    })
    clock.advance(2 * HOUR)
    await tick()
    assert.equal(countsAsked(), 2)
    // The last counts carry no snooze: nothing is armed.
    assert.equal(clock.pending(), 0)
  })

  // Fails if a `wakeAt` already gone by waits instead of refreshing on the next tick.
  test('a snooze that already ended refreshes at once', async ({ assert }) => {
    const { api, clock, countsAsked } = withClock({
      [`get ${BASE}/counts`]: ok({ counts: counts(1, 1, 50) }),
    })
    api.hydrate(prop({ counts: { ...counts(1, 1), wakeAt: wakeIn(clock, -HOUR) } }))

    clock.advance(0)
    await tick()
    assert.equal(countsAsked(), 1)
  })

  // Fails if a far `wakeAt` is handed to setTimeout as is (it would fire at once past 24.8 days).
  test('a snooze weeks away is armed in steps of at most 24 days', async ({ assert }) => {
    const { api, clock, countsAsked } = withClock({
      [`get ${BASE}/counts`]: ok({ counts: counts(1, 1, 50) }),
    })
    api.hydrate(prop({ counts: { ...counts(1, 1), wakeAt: wakeIn(clock, 40 * DAY) } }))

    clock.advance(24 * DAY)
    await tick()
    assert.equal(countsAsked(), 0)
    assert.equal(clock.pending(), 1)
    clock.advance(16 * DAY)
    await tick()
    assert.equal(countsAsked(), 1)
  })

  // Fails if a snooze still due after the wake refresh is refreshed again in a tight loop.
  test('a snooze still due after the wake waits longer each time', async ({ assert }) => {
    const { api, clock, countsAsked, table } = withClock()
    const c = { ...counts(1, 1), wakeAt: wakeIn(clock, -1000) }
    let at = 10
    // The server keeps answering with the same snooze due (it wakes a few
    // rows per read, or its clock is behind).
    table[`get ${BASE}/counts`] = () => ok({ counts: { ...c, at: at++ } })
    api.hydrate(prop({ counts: c }))

    clock.advance(0)
    await tick()
    assert.equal(countsAsked(), 1)
    clock.advance(4_999)
    await tick()
    assert.equal(countsAsked(), 1)
    clock.advance(1)
    await tick()
    assert.equal(countsAsked(), 2)
    clock.advance(9_999)
    await tick()
    assert.equal(countsAsked(), 2)
    clock.advance(1)
    await tick()
    assert.equal(countsAsked(), 3)
  })

  // Fails if the wake's refresh shows a failure: it is no action anybody asked for.
  test('a failed wake refresh shows no error and no actionError', async ({ assert }) => {
    const clock = manualClock()
    const c = { ...counts(1, 1), wakeAt: wakeIn(clock, HOUR) }
    const { api, state, table, urls, bindings } = inboxWith(
      { [`get ${BASE}`]: list([item(ID1)], c) },
      { clock }
    )
    api.hydrate(prop({ counts: c }))
    await api.view().load()
    bindings.requests.length = 0
    table[`get ${BASE}`] = failed
    table[`get ${BASE}/counts`] = failed

    clock.advance(HOUR)
    await tick()
    await tick()
    // It did run, and failed: the list and the counts were asked for.
    assert.sameMembers(urls(), [`get ${BASE}`, `get ${BASE}/counts`])
    assert.isNull(state().error)
    assert.isNull(state().actionError)
  })

  // Fails if destroying the store leaves the timer armed.
  test('destroy() cancels the timer', async ({ assert }) => {
    const { api, clock } = withClock()
    api.hydrate(prop({ counts: { ...counts(1, 1), wakeAt: wakeIn(clock, HOUR) } }))
    assert.equal(clock.pending(), 1)
    api.destroy()
    assert.equal(clock.pending(), 0)
  })

  // Fails if an own snooze the server has not counted yet arms nothing.
  test('an item loaded with an earlier snooze than wakeAt arms the timer for it', async ({
    assert,
  }) => {
    const clock = manualClock()
    const soon = new Date(clock.now() + 60_000).toISOString()
    const { api, urls } = inboxWith(
      {
        [`get ${BASE}?filter=snoozed`]: list([item(C, { snoozedUntil: soon })], counts(1, 1)),
        [`get ${BASE}/counts`]: ok({ counts: counts(1, 1, 50) }),
      },
      { clock }
    )
    api.hydrate(prop({ counts: { ...counts(1, 1), wakeAt: wakeIn(clock, HOUR) } }))
    await api.view('snoozed').load({ filter: 'snoozed' })

    clock.advance(60_000)
    await tick()
    assert.include(urls(), `get ${BASE}/counts`)
  })

  // Fails if an archived item's snooze arms the timer: the server never brings it back,
  // so a time gone by would refresh forever.
  test('an archived item with a snooze arms nothing', async ({ assert }) => {
    const clock = manualClock()
    const { api } = inboxWith(
      {
        [`get ${BASE}?filter=archived`]: list(
          [
            item(C, {
              archivedAt: '2026-12-01T10:00:00.000Z',
              snoozedUntil: new Date(clock.now() - HOUR).toISOString(),
            }),
          ],
          counts(1, 1)
        ),
      },
      { clock }
    )
    api.hydrate(prop({ counts: counts(1, 1) }))
    await api.view('archive').load({ filter: 'archived' })
    assert.equal(clock.pending(), 0)
  })
})

test.group('Inbox store | snooze wake timer, backoff and recovery', () => {
  const wakeIn = (clock: { now(): number }, ms: number) => new Date(clock.now() + ms).toISOString()

  /** A store whose counts route answers `countsAt()` each time, and counts the asks. */
  function served(countsAt: (clock: ReturnType<typeof manualClock>) => InboxCounts) {
    const clock = manualClock()
    const ctx = inboxWith(
      { [`get ${BASE}/counts`]: () => ok({ counts: countsAt(clock) }) },
      { clock }
    )
    const asked = () => ctx.urls().filter((u) => u === `get ${BASE}/counts`).length
    /** Moves the clock by `ms` and lets the refresh it fired settle. */
    const step = async (ms: number) => {
      clock.advance(ms)
      await tick()
    }
    return { ...ctx, clock, asked, step }
  }

  /** The ms between the wakes the timer ran, over `span` ms of the clock. */
  async function gaps(ctx: ReturnType<typeof served>, span: number, every = 1000) {
    // From the wake that just ran.
    const at: number[] = [ctx.clock.now()]
    let seen = ctx.asked()
    for (let t = 0; t < span; t += every) {
      await ctx.step(every)
      if (ctx.asked() > seen) {
        seen = ctx.asked()
        at.push(ctx.clock.now())
      }
    }
    return at.slice(1).map((t, i) => t - at[i])
  }

  // Fails if the backoff only holds while the past `wakeAt` keeps one value: a server
  // answering "now" each time would be refreshed back to back.
  test('a wakeAt that is "now" at every read still backs off', async ({ assert }) => {
    let at = 10
    const ctx = served((clock) => ({ ...counts(1, 1, at++), wakeAt: wakeIn(clock, 0) }))
    ctx.api.hydrate(prop({ counts: { ...counts(1, 1), wakeAt: wakeIn(ctx.clock, -1000) } }))
    await ctx.step(0)
    assert.deepEqual(await gaps(ctx, 40_000), [5_000, 10_000, 20_000])
  })

  // Fails if a row that can never be woken (a stable past wakeAt) is refreshed back to
  // back, or past the 5 minute ceiling.
  test('a stable past wakeAt settles at one wake every 5 minutes', async ({ assert }) => {
    let at = 10
    const ctx = served((clock) => ({ ...counts(1, 1, at++), wakeAt: wakeIn(clock, -60_000) }))
    const due = wakeIn(ctx.clock, -60_000)
    ctx.api.hydrate(prop({ counts: { ...counts(1, 1), wakeAt: due } }))
    await ctx.step(0)
    const waits = await gaps(ctx, 20 * 60_000, 5_000)
    assert.deepEqual(waits.slice(0, 6), [5_000, 10_000, 20_000, 40_000, 80_000, 160_000])
    assert.isTrue(waits.slice(6).every((w) => w === 300_000))
    // 240 steps of a fake clock: a quarter of a second here, past the default
    // 2 s on a Windows runner under coverage.
  }).timeout(10_000)

  // Fails if the backoff outlives what it was for: a wakeAt back in the future, or a
  // wake that brought a row back, must not wait.
  test('the backoff ends once nothing is due, or a row comes back', async ({ assert }) => {
    let at = 10
    let due = true
    const ctx = served((clock) => ({
      ...counts(1, 1, at++),
      wakeAt: wakeIn(clock, due ? -1000 : 60_000),
    }))
    ctx.api.hydrate(prop({ counts: { ...counts(1, 1), wakeAt: wakeIn(ctx.clock, -1000) } }))
    await ctx.step(0)
    await ctx.step(5_000)
    assert.equal(ctx.asked(), 2)
    // Due no more: the next snooze is a minute away, and is woken right on time.
    due = false
    await ctx.step(10_000)
    assert.equal(ctx.asked(), 3)
    due = true
    await ctx.step(60_000)
    assert.equal(ctx.asked(), 4)
    // Due again: a fresh start, 5 s.
    await ctx.step(5_000)
    assert.equal(ctx.asked(), 5)

    // A row brought back (an arrival replacing it) ends the wait at once.
    await ctx.api.receive({
      event: 'arrived',
      id: '0192f1c0-7a3b-7c1e-9d4f-000000000009',
      replaces: ID2,
      counts: { ...counts(2, 2, at++), wakeAt: wakeIn(ctx.clock, -1000) },
    })
    await ctx.step(0)
    assert.equal(ctx.asked(), 6)
  })

  // Fails if a loaded row the server cannot wake keeps the timer going for the session.
  test('a loaded row still due after three wakes stops counting, until it changes', async ({
    assert,
  }) => {
    const clock = manualClock()
    const stale = item(C, { snoozedUntil: new Date(clock.now() - HOUR).toISOString() })
    let at = 10
    const ctx = inboxWith(
      {
        [`get ${BASE}?filter=snoozed`]: list([stale], counts(1, 1)),
        [`get ${BASE}/counts`]: () => ok({ counts: counts(1, 1, at++) }),
      },
      { clock }
    )
    ctx.api.hydrate(prop({ counts: counts(1, 1) }))
    setInboxRealtime(ctx.api, true)
    await ctx.api.view('snoozed').load({ filter: 'snoozed' })
    for (const ms of [0, 5_000, 10_000]) {
      clock.advance(ms)
      await tick()
    }
    const asked = () => ctx.urls().filter((u) => u === `get ${BASE}/counts`).length
    assert.equal(asked(), 3)
    assert.equal(clock.pending(), 0)
    clock.advance(HOUR)
    await tick()
    assert.equal(asked(), 3)

    // Its data changes (snoozed again, to a time gone by again): it counts again.
    await ctx.api.receive({
      event: 'changed',
      change: { action: 'snooze', ids: [C], until: new Date(clock.now() - 1000).toISOString() },
      counts: counts(1, 1, at++),
    })
    clock.advance(0)
    await tick()
    assert.equal(asked(), 4)
  })

  // Fails if a timer that slept through its time (a laptop asleep) is kept as it is when
  // the page comes back to the front.
  test('the page coming back to the front arms a timer that slept through its time', async ({
    assert,
  }) => {
    const clock = manualClock()
    const { api } = inboxWith({}, { clock })
    api.hydrate(prop({ counts: { ...counts(1, 1), wakeAt: wakeIn(clock, HOUR) } }))
    const armed = clock.delays.length
    clock.skip(2 * HOUR)
    document.dispatchEvent(new Event('visibilitychange'))
    assert.equal(clock.delays.length, armed + 1)
    assert.equal(clock.delays.at(-1), 0)
    api.destroy()

    // A timer still ahead of its time is kept as it is.
    const other = manualClock()
    const onTime = inboxWith({}, { clock: other }).api
    onTime.hydrate(prop({ counts: { ...counts(1, 1), wakeAt: wakeIn(other, HOUR) } }))
    const before = other.delays.length
    window.dispatchEvent(new Event('focus'))
    assert.equal(other.delays.length, before)
    onTime.destroy()
  })

  // Fails if another user's timer or backoff survives an identity switch (even with
  // counts equal to the previous user's), or the new user's due snooze waits.
  test('an identity switch drops the timer and its backoff; the new inbox arms its own', async ({
    assert,
  }) => {
    const ctx = served(() => ({ ...counts(1, 1, 5), wakeAt: due }))
    const due = wakeIn(ctx.clock, -1000)
    ctx.api.hydrate(prop({ counts: { ...counts(1, 1, 5), wakeAt: due } }))
    await ctx.step(0)
    await ctx.step(5_000)
    assert.equal(ctx.asked(), 2)
    // The previous user owes a 10 s wait now; the next user, with the same
    // counts, starts afresh: at once.
    ctx.api.hydrate(prop({ identity: 'someone-else', counts: { ...counts(1, 1, 5), wakeAt: due } }))
    await ctx.step(0)
    assert.equal(ctx.asked(), 3)

    ctx.api.hydrate(prop({ identity: 'a-third', counts: counts(0, 0, 6) }))
    assert.equal(ctx.clock.pending(), 0)
  })

  // Fails if the wake reloads the lists while realtime is connected (the counts read wakes
  // the rows, whose arrivals come as messages), or skips them without realtime.
  test('with realtime connected the wake reads the counts only', async ({ assert }) => {
    for (const live of [true, false]) {
      const clock = manualClock()
      const ctx = inboxWith(
        {
          [`get ${BASE}`]: list([item(A)], counts(1, 1)),
          [`get ${BASE}/counts`]: ok({ counts: counts(1, 1, 50) }),
        },
        { clock }
      )
      const c = { ...counts(1, 1), wakeAt: wakeIn(clock, HOUR) }
      ctx.api.hydrate(prop({ counts: c }))
      ctx.table[`get ${BASE}`] = list([item(A)], c)
      await ctx.api.view().load()
      setInboxRealtime(ctx.api, live)
      ctx.bindings.requests.length = 0
      clock.advance(HOUR)
      await tick()
      assert.deepEqual(
        ctx.urls(),
        live ? [`get ${BASE}/counts`] : [`get ${BASE}`, `get ${BASE}/counts`],
        `realtime ${live}`
      )
    }
  })

  // Fails if each loaded view's change arms its own wake: one refresh for them all.
  test('several views share one wake refresh', async ({ assert }) => {
    const clock = manualClock()
    const soon = new Date(clock.now() + 60_000).toISOString()
    const ctx = inboxWith(
      {
        [`get ${BASE}`]: list([item(A)], counts(1, 1)),
        [`get ${BASE}?filter=unread`]: list([item(A)], counts(1, 1)),
        [`get ${BASE}?filter=snoozed`]: list([item(C, { snoozedUntil: soon })], counts(1, 1)),
        [`get ${BASE}/counts`]: ok({ counts: counts(1, 1, 50) }),
      },
      { clock }
    )
    ctx.api.hydrate(prop({ counts: { ...counts(1, 1), wakeAt: soon } }))
    await ctx.api.view().load()
    await ctx.api.view('unread').load({ filter: 'unread' })
    await ctx.api.view('snoozed').load({ filter: 'snoozed' })
    ctx.bindings.requests.length = 0
    clock.advance(60_000)
    await tick()
    assert.lengthOf(
      ctx.urls().filter((u) => u === `get ${BASE}/counts`),
      1
    )
  })
})

test.group('Inbox store | snooze and the latest mark, without realtime', () => {
  // The counts with their `latest` mark: the newest id on top of the inbox,
  // which leaves running snoozes out (as the lists do).
  const mark = (unread: number, at: number, latest: string): InboxCounts => ({
    ...counts(unread, unread, at),
    latest,
  })
  const firstPageReads = (urls: string[]) => urls.filter((u) => u === `get ${BASE}`).length

  // Fails if an own snooze of the top row (the mark goes down) reloads, or if the wake,
  // whose counts are read beside its page reads, reloads the lists a second time.
  test('an own snooze of the top reloads nothing; its wake reloads once', async ({ assert }) => {
    const d = await loaded(
      {
        [`post ${BASE}/${A}/snooze`]: answer('snooze', [A], {
          ...mark(1, 1, B),
          wakeAt: later().toISOString(),
        }),
        [`get ${BASE}/counts`]: ok({ counts: mark(1, 2, B) }),
      },
      mark(2, 0, A)
    )
    await d.api.snooze(A, later())
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(firstPageReads(d.urls()), 0)
    // The snooze ends: the read brings A back on top under a new id.
    d.table[`get ${BASE}`] = list([item(NEW), item(B)], mark(2, 5, NEW))
    d.table[`get ${BASE}/counts`] = ok({ counts: mark(2, 6, NEW) })
    d.clock.advance(2 * HOUR)
    await tick()
    await tick()
    await tick()
    assert.deepEqual(idsOf(d.state().items), [NEW, B])
    assert.equal(firstPageReads(d.urls()), 1)
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(firstPageReads(d.urls()), 1)
  })

  // Fails if a snooze that ended elsewhere (back on top under a new id) is told by
  // unread rising: here another item was read meanwhile, so unread stays level.
  test('a snooze that ended elsewhere: the poll reloads, unread level or not', async ({
    assert,
  }) => {
    const d = await loaded(
      { [`get ${BASE}/counts`]: ok({ counts: mark(2, 5, NEW) }) },
      mark(2, 0, A)
    )
    d.table[`get ${BASE}`] = list([item(NEW), item(A), item(B, { readAt: 'r' })], mark(2, 6, NEW))
    await d.api.refresh({ list: false })
    await tick()
    assert.deepEqual(idsOf(d.state().items), [NEW, A, B])
    assert.equal(firstPageReads(d.urls()), 1)
  })

  // A snooze ended by hand on another device keeps the item's id: the mark does not
  // move, `visible` does. Fails if the poll that counts it again does not reload the
  // inbox list.
  test('a snooze ended by hand elsewhere: the poll reloads, by the visible count', async ({
    assert,
  }) => {
    // `visible` is what moves: the row comes back under its old id, below the mark.
    const counted = (unread: number, at: number, visible: number): InboxCounts => ({
      ...mark(unread, at, A),
      visible,
    })
    const d = await loaded(
      { [`get ${BASE}/counts`]: ok({ counts: counted(3, 5, 3) }) },
      counted(2, 0, 2)
    )
    d.table[`get ${BASE}`] = list([item(A), item(B), item(C)], counted(3, 6, 3))
    d.table[`get ${BASE}?filter=snoozed`] = list([], counted(3, 6, 3))
    await d.api.refresh({ list: false })
    await tick()
    await tick()
    assert.deepEqual(idsOf(d.state().items), [A, B, C])
    assert.equal(firstPageReads(d.urls()), 1)
  })

  // Fails if a mark that went down (the top snoozed elsewhere, out of the list) reloads,
  // or if it hides what arrives after it: a new id is newer than any id the lists had.
  test('a snooze of the top elsewhere reloads nothing; an arrival after it does', async ({
    assert,
  }) => {
    const d = await loaded({ [`get ${BASE}/counts`]: ok({ counts: mark(1, 5, B) }) }, mark(2, 0, A))
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(firstPageReads(d.urls()), 0)
    d.table[`get ${BASE}/counts`] = ok({ counts: mark(2, 6, NEW) })
    d.table[`get ${BASE}`] = list([item(NEW), item(B)], mark(2, 7, NEW))
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(firstPageReads(d.urls()), 1)
    assert.deepEqual(idsOf(d.state().items), [NEW, B])
  })
})

test.group('Inbox store | snooze, more cases', () => {
  // Fails if a snooze until a time gone by is applied (or sent): the server refuses it.
  test('a snooze until a time gone by is refused before any change', async ({ assert }) => {
    const { api, state, urls } = await loaded()
    for (const run of [
      () => api.snooze(A, new Date(Date.now() - 1000)),
      () => api.batch('snooze', [A], { until: new Date(Date.now() - 1000) }),
    ]) {
      let error: unknown
      try {
        await run()
      } catch (e) {
        error = e
      }
      assert.instanceOf(error, RangeError)
    }
    assert.deepEqual(urls(), [])
    assert.deepEqual(idsOf(state().items), [A, B])
  })

  // Fails if one failed request of a batch rolls back the items of the ones that went through.
  test('a batch snooze whose second request fails keeps the first one', async ({ assert }) => {
    const many = Array.from(
      { length: 101 },
      (_, n) => `0192f1c0-7a3b-7c1e-9d4f-2${String(n).padStart(11, '0')}`
    )
    const { api, state, snoozedIds, table } = await loaded()
    table[`get ${BASE}`] = list(
      many.map((id) => item(id)),
      counts(101, 101)
    )
    await api.view().load()
    // Live realtime: the first answer's unread (above the optimistic 0) is not an
    // unannounced arrival to catch up on here.
    setInboxRealtime(api, true)
    table[`post ${BASE}/batch`] = (req) =>
      (req.data!.ids as string[]).length === 100
        ? answer('snooze', req.data!.ids as string[], counts(1, 1, 10))
        : failed

    const applied = await api.batch('snooze', many, { until: later() })
    assert.lengthOf(applied, 100)
    // The 101st (the second request) is back in the inbox; the first 100 are snoozed.
    assert.deepEqual(
      idsOf(state().items),
      [many[100]].filter((id) => !applied.includes(id))
    )
    // The 100 of the first request joined `C` in the snoozed list.
    assert.lengthOf(snoozedIds(), 101)
    assert.isNotNull(state().actionError)
  })

  // Fails if snoozing an item already snoozed moves the counts again.
  test('snoozing again an item already snoozed moves no count', async ({ assert }) => {
    const { api, state } = await loaded({
      [`post ${BASE}/${C}/snooze`]: answer('snooze', [C], counts(2, 2, 10)),
    })
    const snoozing = api.snooze(C, later(2 * HOUR))
    assert.deepEqual(state().counts, counts(2, 2))
    await snoozing
  })

  // Fails if snoozing an unread item that was seen moves the unseen count.
  test('snoozing an unread item already seen moves unread only', async ({ assert }) => {
    const seen = { seenAt: '2026-12-01T10:00:00.000Z' }
    const { api, state } = await loaded({
      [`get ${BASE}`]: list([item(A, seen), item(B)], counts(2, 1)),
      [`post ${BASE}/${A}/snooze`]: answer('snooze', [A], counts(1, 1, 10)),
    })
    await api.view().load()
    const snoozing = api.snooze(A, later())
    assert.deepEqual(state().counts, counts(1, 1))
    await snoozing
  })

  // Fails if a snoozed view is kept when the server turned snoozing off (it lists `all`
  // for it, and the view's rows would leave it at any change).
  test('with snoozing off, a snoozed view loads the inbox', async ({ assert }) => {
    const { api, urls } = inboxWith(
      { [`get ${BASE}`]: list([item(A)], counts(1, 1)) },
      { clock: manualClock() }
    )
    api.hydrate(prop({ allowedActions: ['read', 'seen', 'archive', 'unarchive'] }))
    const view = api.view('snoozed')
    await view.load({ filter: 'snoozed' })
    assert.deepEqual(urls(), [`get ${BASE}`])
    assert.equal(view.store.getSnapshot().filter, 'all')
    assert.deepEqual(idsOf(view.store.getSnapshot().items), [A])
  })

  // Fails if a snoozed view forgets it was asked for `snoozed` once it fell back to the
  // inbox: snoozing turned on again (a later page) would leave it on `all` until the app
  // asks again; a load naming only a category would drop the request too.
  test('a snoozed view that fell back goes back to snoozed when snoozing turns on', async ({
    assert,
  }) => {
    const { api, urls } = inboxWith(
      {
        [`get ${BASE}`]: list([item(A)], counts(1, 1)),
        [`get ${BASE}?filter=snoozed`]: list(
          [item(B, { snoozedUntil: later().toISOString() })],
          counts(1, 1)
        ),
      },
      { clock: manualClock() }
    )
    const off = ['read', 'seen', 'archive', 'unarchive']
    api.hydrate(prop({ allowedActions: off }))
    const view = api.view('snoozed')
    const stop = view.store.subscribe(() => {})
    await view.load({ filter: 'snoozed' })
    await view.load({ category: null })
    assert.equal(view.store.getSnapshot().filter, 'all')

    api.hydrate(prop({ allowedActions: [...off, 'snooze', 'unsnooze'] }))
    await tick()
    await tick()
    assert.include(urls(), `get ${BASE}?filter=snoozed`)
    assert.equal(view.store.getSnapshot().filter, 'snoozed')
    assert.deepEqual(idsOf(view.store.getSnapshot().items), [B])
    stop()
  })

  // Fails if `batch('seen')` gives the tracker no way to tell which ids failed.
  test("batch('seen') resolves with the ids the server took", async ({ assert }) => {
    const { api, table } = await loaded({
      [`post ${BASE}/seen/items`]: answer('seen', [A, B], counts(2, 0, 10)),
    })
    assert.deepEqual(await api.batch('seen', [A, B]), [A, B])
    table[`post ${BASE}/seen/items`] = failed
    assert.deepEqual(await api.batch('seen', [A]), [])
  })
})

test.group('Inbox store | a row re-keyed deep in a list, without realtime', () => {
  const id = (n: number) => `0192f1c0-7a3b-7c1e-9d4f-${String(n).padStart(12, '0')}`
  const P1 = [id(9), id(8), id(7)]
  const P2 = [id(6), id(5), id(4)]
  const TOP = id(12)
  const rows = (ids: string[]) => ids.map((i) => item(i, { readAt: 'r', seenAt: 'r' }))
  // The counts with their `latest` mark, which tells the move: `id(9)` on top
  // before, `TOP` after.
  const before = (c: InboxCounts): InboxCounts => ({ ...c, latest: id(9) })
  const after = (at: number): InboxCounts => ({ ...counts(1, 1, at), latest: TOP })

  /**
   * Two pages loaded, no realtime: `id(5)` (page 2) moves to the top as `TOP`
   * on the server, and the next first page says so (`TOP` on top, a cursor).
   */
  async function deep(c: InboxCounts = before(counts(0, 0))) {
    const clock = manualClock()
    const ctx = inboxWith(
      {
        [`get ${BASE}`]: list(rows(P1), c, id(7)),
        [`get ${BASE}?cursor=${id(7)}`]: list(rows(P2), c, id(4)),
      },
      { clock }
    )
    ctx.api.hydrate(prop({ counts: c }))
    const view = ctx.api.view()
    const off = view.store.subscribe(() => {})
    await view.load()
    await view.loadMore()
    ctx.table[`get ${BASE}`] = list([item(TOP), ...rows([id(9), id(8)])], after(5), id(8))
    ctx.table[`get ${BASE}/counts`] = ok({ counts: after(5) })
    // The rows below the fresh first page, read again: 5 is gone (it is `TOP` now).
    ctx.table[`get ${BASE}?cursor=${id(8)}&per_page=4`] = list(
      rows([id(7), id(6), id(4)]),
      after(6),
      id(4)
    )
    ctx.bindings.requests.length = 0
    const snap = () => view.store.getSnapshot()
    return { ...ctx, clock, view, off, snap, shown: () => idsOf(snap().items) }
  }

  // Fails if the poll's reload (counts that show more unread, no realtime) leaves the
  // rows below its fresh first page unmarked: the old id stays listed as a dead second row.
  test('a poll: the tail is to verify, and the check drops the old id', async ({ assert }) => {
    const d = await deep()
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(d.snap().verifyFrom, id(8))

    await d.view.verify()
    assert.deepEqual(d.shown(), [TOP, id(9), id(8), id(7), id(6), id(4)])
    assert.isNull(d.snap().verifyFrom)
    d.off()
  })

  // Fails if the wake's reload without realtime leaves the rows below its first page
  // unmarked (`refresh()` instead of a reload that marks the tail).
  test('a wake: the tail is to verify, and the check drops the old id', async ({ assert }) => {
    const d = await deep({
      ...before(counts(0, 0)),
      wakeAt: new Date(Date.now() + HOUR).toISOString(),
    })
    d.clock.advance(2 * HOUR)
    await tick()
    await tick()
    assert.equal(d.snap().verifyFrom, id(8))

    await d.view.verify()
    assert.deepEqual(d.shown(), [TOP, id(9), id(8), id(7), id(6), id(4)])
    d.off()
  })

  // Fails if the answer of a write (here the seen report the lists send all the time)
  // that brings the newer mark first is taken in silence: the moved row would stay
  // listed under its old id (seen in a browser).
  test('a write answer that brings the newer mark first reloads and marks the tail too', async ({
    assert,
  }) => {
    const d = await deep()
    d.table[`post ${BASE}/seen/items`] = ok({
      change: { action: 'seen', ids: [] },
      counts: after(5),
    })
    await d.api.batch('seen', [id(9)])
    await tick()
    await tick()
    assert.equal(d.snap().verifyFrom, id(8))
    // The poll after it has nothing more to catch up.
    await d.api.refresh({ list: false })
    await tick()

    await d.view.verify()
    assert.deepEqual(d.shown(), [TOP, id(9), id(8), id(7), id(6), id(4)])
    d.off()
  })

  /** Seen reports whose answers the test releases one by one, in order. */
  function heldSeen(d: Awaited<ReturnType<typeof deep>>) {
    const answers: Array<ReturnType<typeof deferred<HttpResponseLike>>> = []
    d.table[`post ${BASE}/seen/items`] = () => {
      const next = deferred<HttpResponseLike>()
      answers.push(next)
      return next.promise
    }
    return answers
  }
  const seenAnswer = (c: InboxCounts) => ok({ change: { action: 'seen', ids: [] }, counts: c })
  const firstPageReads = (d: Awaited<ReturnType<typeof deep>>) =>
    d.bindings.requests.filter((r) => r.method === 'get' && r.url === BASE).length

  // Fails if the newer mark an answer brings while another own write is in flight (put
  // aside until it lands) is then forgotten, or reloads before that write's answer.
  test('two writes in flight, the first answer brings the newer mark: the lists reload once after the second', async ({
    assert,
  }) => {
    const d = await deep()
    const answers = heldSeen(d)
    const a = d.api.batch('seen', [id(9)])
    const b = d.api.batch('seen', [id(8)])
    await tick()
    answers[0].resolve(seenAnswer(after(5)))
    await a
    await tick()
    assert.equal(firstPageReads(d), 0, 'the other write is still in flight')
    answers[1].resolve(seenAnswer(after(5)))
    await b
    await tick()
    await tick()
    assert.equal(firstPageReads(d), 1)
    assert.equal(d.snap().verifyFrom, id(8))
    assert.equal(d.shown()[0], TOP)
    d.off()
  })

  // Fails if a mark put aside is not consumed once the lists reloaded for it: a later
  // answer or poll with the same mark would reload them again.
  test('a mark put aside reloads once: a later answer or poll does not reload again', async ({
    assert,
  }) => {
    const d = await deep()
    const answers = heldSeen(d)
    const a = d.api.batch('seen', [id(9)])
    const b = d.api.batch('seen', [id(8)])
    await tick()
    answers[0].resolve(seenAnswer(after(5)))
    await a
    answers[1].resolve(seenAnswer(after(5)))
    await b
    await tick()
    await tick()
    assert.equal(firstPageReads(d), 1)
    const c = d.api.batch('seen', [id(7)])
    await tick()
    answers[2].resolve(seenAnswer(after(6)))
    await c
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(firstPageReads(d), 1)
    d.off()
  })

  // Fails if the poll does not settle a mark put aside: with one own write left in
  // flight forever, nothing else would.
  test('a mark put aside: the next poll reloads, once', async ({ assert }) => {
    const d = await deep()
    const answers = heldSeen(d)
    const a = d.api.batch('seen', [id(9)])
    void d.api.batch('seen', [id(8)])
    await tick()
    answers[0].resolve(seenAnswer(after(5)))
    await a
    await tick()
    assert.equal(firstPageReads(d), 0)
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(firstPageReads(d), 1)
    assert.equal(d.snap().verifyFrom, id(8))
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(firstPageReads(d), 1)
    d.off()
  })

  // Fails if a mark put aside outlives a reload of every list for another reason (here
  // `refresh()`) whose pages carry it: the second answer would reload them all again.
  test('a mark put aside is settled by a reload of the lists for another reason', async ({
    assert,
  }) => {
    const d = await deep()
    const answers = heldSeen(d)
    const a = d.api.batch('seen', [id(9)])
    const b = d.api.batch('seen', [id(8)])
    await tick()
    answers[0].resolve(seenAnswer(after(5)))
    await a
    await d.api.refresh()
    await tick()
    assert.equal(firstPageReads(d), 1)
    answers[1].resolve(seenAnswer(after(5)))
    await b
    await tick()
    await tick()
    assert.equal(firstPageReads(d), 1)
    d.off()
  })

  // Fails if a mark put aside outlives an identity switch: the new inbox's first answer
  // would reload its lists for the previous inbox's arrival.
  test('a mark put aside is forgotten on a reset', async ({ assert }) => {
    const d = await deep()
    const answers = heldSeen(d)
    const a = d.api.batch('seen', [id(9)])
    void d.api.batch('seen', [id(8)])
    await tick()
    answers[0].resolve(seenAnswer(after(5)))
    await a
    await tick()
    // Another user: the store starts over (the pending write is aborted).
    d.api.hydrate(prop({ identity: 'someone-else', counts: counts(0, 0, 10) }))
    await tick()
    await d.view.load()
    const reads = firstPageReads(d)
    d.table[`post ${BASE}/seen/items`] = seenAnswer(counts(0, 0, 11))
    await d.api.batch('seen', [id(9)])
    await tick()
    await tick()
    assert.equal(firstPageReads(d), reads)
    d.off()
  })

  // Fails if a mark put aside outlives a page event whose moved revision reloads every
  // loaded list: the second answer would reload them all again.
  test('a mark put aside is settled by a page that moved the revision', async ({ assert }) => {
    const d = await deep()
    const answers = heldSeen(d)
    const a = d.api.batch('seen', [id(9)])
    const b = d.api.batch('seen', [id(8)])
    await tick()
    answers[0].resolve(seenAnswer(after(5)))
    await a
    d.api.hydrate(prop({ counts: after(5), revision: 'moved' }))
    await tick()
    await tick()
    assert.equal(firstPageReads(d), 1)
    answers[1].resolve(seenAnswer(after(5)))
    await b
    await tick()
    await tick()
    assert.equal(firstPageReads(d), 1)
    d.off()
  })

  // Fails if a mark put aside outlives realtime going live (through the store alone;
  // `connectRealtime` catches it up first): the messages say what arrives from then on,
  // yet the next poll would reload for it.
  test('a mark put aside is forgotten when realtime goes live', async ({ assert }) => {
    const d = await deep()
    const answers = heldSeen(d)
    const a = d.api.batch('seen', [id(9)])
    const b = d.api.batch('seen', [id(8)])
    await tick()
    answers[0].resolve(seenAnswer(after(5)))
    await a
    setInboxRealtime(d.api, true)
    answers[1].resolve(seenAnswer(after(5)))
    await b
    await d.api.refresh({ list: false })
    await tick()
    await tick()
    assert.equal(firstPageReads(d), 0)
    d.off()
  })

  // Fails if an own write that fails and rolls back (an unread, which raises the counts)
  // makes a mark put aside meanwhile be lost: the lists must still reload once.
  test('a mark put aside: an own write that fails and rolls back does not lose it', async ({
    assert,
  }) => {
    const d = await deep()
    const answers = heldSeen(d)
    const a = d.api.batch('seen', [id(9)])
    const b = d.api.batch('seen', [id(8)])
    await tick()
    answers[0].resolve(seenAnswer(after(5)))
    await a
    d.table[`post ${BASE}/${id(7)}/unread`] = failed
    await d.api.unread(id(7))
    assert.isNotNull(d.snap().items.find((i) => i.id === id(7))!.readAt, 'rolled back')
    assert.equal(firstPageReads(d), 0)
    answers[1].resolve(seenAnswer(after(5)))
    await b
    await tick()
    await tick()
    assert.equal(firstPageReads(d), 1)
    d.off()
  })

  // Fails if the next page's answer (no realtime) takes a newer mark first seen there in
  // silence: the first page is never read again, and the moved row never shows on top.
  test('a next page that first shows a newer mark reloads the first page, keeping the page loaded', async ({
    assert,
  }) => {
    const clock = manualClock()
    const ctx = inboxWith(
      {
        [`get ${BASE}`]: list(rows(P1), before(counts(0, 0)), id(7)),
        // `id(5)` moved to the top meanwhile: page 2 lacks it, its counts carry `TOP`.
        [`get ${BASE}?cursor=${id(7)}`]: list(rows([id(6), id(4)]), after(5), id(4)),
      },
      { clock }
    )
    ctx.api.hydrate(prop({ counts: before(counts(0, 0)) }))
    const view = ctx.api.view()
    const off = view.store.subscribe(() => {})
    await view.load()
    ctx.table[`get ${BASE}`] = list([item(TOP), ...rows([id(9), id(8)])], after(5), id(8))
    ctx.bindings.requests.length = 0
    await view.loadMore()
    await tick()
    await tick()
    const snap = view.store.getSnapshot()
    assert.deepEqual(idsOf(snap.items), [TOP, id(9), id(8), id(7), id(6), id(4)])
    assert.equal(snap.verifyFrom, id(8))
    assert.equal(snap.nextCursor, id(4))
    assert.deepEqual(
      ctx.bindings.requests.map((r) => r.url),
      [`${BASE}?cursor=${id(7)}`, BASE]
    )
    off()
  })

  // Fails if a tail check's answer (no realtime) takes a newer mark first seen there in
  // silence; and if the reload it starts, whose own tail check has the same mark, reloads
  // again.
  test('a tail check that first shows a newer mark reloads the first page, once', async ({
    assert,
  }) => {
    const d = await deep()
    // A reconnect with nothing new: the first page again, the tail to verify.
    d.table[`get ${BASE}`] = list(rows(P1), before(counts(0, 0, 1)), id(7))
    d.table[`get ${BASE}/counts`] = ok({ counts: before(counts(0, 0, 1)) })
    await refreshAfterLoss(d.api)
    await tick()
    assert.equal(d.snap().verifyFrom, id(7))
    // Then `id(5)` moves to the top: the check is first to see it.
    d.table[`get ${BASE}?cursor=${id(7)}&per_page=3`] = list(rows([id(6), id(4)]), after(5), id(4))
    d.table[`get ${BASE}`] = list([item(TOP), ...rows([id(9), id(8)])], after(5), id(8))
    d.bindings.requests.length = 0
    await d.view.verify()
    await tick()
    await tick()
    assert.equal(firstPageReads(d), 1)
    assert.equal(d.shown()[0], TOP)
    assert.equal(d.snap().verifyFrom, id(8))
    await d.view.verify()
    await tick()
    await tick()
    assert.equal(firstPageReads(d), 1)
    assert.deepEqual(d.shown(), [TOP, id(9), id(8), id(7), id(6), id(4)])
    d.off()
  })

  // Fails if a poll or a wake marks the tail while realtime is live (the messages keep
  // the rows below right; marking would cost a request for nothing).
  test('with realtime live, neither marks the tail', async ({ assert }) => {
    const d = await deep({
      ...before(counts(0, 0)),
      wakeAt: new Date(Date.now() + HOUR).toISOString(),
    })
    setInboxRealtime(d.api, true)
    await d.api.refresh({ list: false })
    d.clock.advance(2 * HOUR)
    await tick()
    assert.isNull(d.snap().verifyFrom)
    d.off()
  })
})

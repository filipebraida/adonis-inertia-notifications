import { test } from '@japa/runner'

import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import { isSnoozed } from '../../src/client/core/inbox_reducers.ts'
import type { InboxClock } from '../../src/client/core/inbox_store.ts'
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
  const clock: InboxClock & { advance(ms: number): void; pending(): number } = {
    now: () => time,
    setTimer(fn, ms) {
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
    const refusal = async (fn: () => Promise<void>) => {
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

import { test } from '@japa/runner'

import { connectCrossTab } from '../../src/client/core/cross_tab.ts'
import { InboxHttp, InboxTimeoutError } from '../../src/client/core/http.ts'
import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import { createInboxApi, inboxStats } from '../../src/client/core/inbox_store.ts'
import type { InboxCounts, InboxItem } from '../../src/wire.ts'
import { FakeBroadcastChannel } from './fake_broadcast_channel.ts'
import { fakeBindings, fakeClock, type RecordedRequest } from './helpers.ts'
import { BASE, ID1, ID2, counts, item, ok, prop, tick } from './inbox_setup.ts'

/**
 * An action whose request timed out: the server may have applied it, and
 * nothing else would tell this tab (the late answer is dropped, its own
 * realtime echo is left out). After the rollback the store reads the items
 * and the counts again.
 */

type Route =
  HttpResponseLike | ((req: RecordedRequest) => HttpResponseLike | Promise<HttpResponseLike>)

const hang = () => new Promise<HttpResponseLike>(() => {})
const missing: HttpResponseLike = { status: 404, headers: {}, data: {} }
const list = (items: InboxItem[], c: InboxCounts) => ok({ items, nextCursor: null, counts: c })
const one = (it: InboxItem, c = counts(1, 1)) => ok({ item: it, counts: c })
const ARCHIVED = '2026-12-01T10:00:00.000Z'
/** More than the store waits before reading a "not applied" item a second time. */
const SECOND_READ = 10_000
const many = Array.from(
  { length: 30 },
  (_, n) => `0192f1c0-7a3b-7c1e-9d4f-1${String(n).padStart(11, '0')}`
)

/** `ID1` and `ID2` listed (unread); requests time out after 1 s of the fake clock. */
async function setup(routes: Record<string, Route>) {
  const clock = fakeClock()
  const bindings = fakeBindings()
  const table: Record<string, Route> = {
    [`get ${BASE}`]: list([item(ID1), item(ID2)], counts(2, 2)),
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
  api.hydrate(prop({ counts: counts(2, 2) }))
  await api.view().load()
  bindings.requests.length = 0
  const state = () => ({ ...api.store.getSnapshot(), ...api.view().store.getSnapshot() })
  const ids = () => state().items.map((i) => i.id)
  /** Runs `fn`, lets its request time out, and waits for the re-read. */
  const timeOut = async (fn: () => Promise<unknown>) => {
    const running = fn()
    await tick()
    clock.advance(1000)
    await tick()
    await tick()
    // The second re-read, when the first one said "not applied".
    clock.advance(SECOND_READ)
    await running
    await tick()
  }
  const urls = () => bindings.requests.map((r) => `${r.method} ${r.url}`)
  return { api, state, ids, timeOut, urls, table, clock }
}

test.group('Inbox store | an action that timed out', () => {
  // Fails if a timed-out archive the server applied comes back in the list (the late
  // answer is dropped), or its error stays.
  test('applied on the server: the item ends archived, no error, fresh counts', async ({
    assert,
  }) => {
    const { api, state, ids, timeOut, urls } = await setup({
      [`post ${BASE}/${ID1}/archive`]: hang,
      [`get ${BASE}/${ID1}`]: one(item(ID1, { archivedAt: ARCHIVED })),
      [`get ${BASE}/counts`]: ok({ counts: counts(1, 1, 50) }),
    })
    await timeOut(() => api.archive(ID1))

    assert.deepEqual(ids(), [ID2])
    assert.isNull(state().actionError)
    assert.deepEqual(state().counts, counts(1, 1, 50))
    assert.includeMembers(urls(), [`get ${BASE}/${ID1}`, `get ${BASE}/counts`])
  })

  // Fails if a timed-out action the server did not apply is not rolled back, or says nothing.
  test('not applied: rolled back, and the error stays', async ({ assert }) => {
    const { api, state, ids, timeOut } = await setup({
      [`post ${BASE}/${ID1}/archive`]: hang,
      [`get ${BASE}/${ID1}`]: one(item(ID1)),
      [`get ${BASE}/counts`]: ok({ counts: counts(2, 2, 50) }),
    })
    await timeOut(() => api.archive(ID1))

    assert.deepEqual(ids(), [ID1, ID2])
    assert.instanceOf(state().actionError, InboxTimeoutError)
  })

  // Fails if a timed-out delete the server applied leaves the row on screen.
  test('a delete the server applied: the row is gone', async ({ assert }) => {
    const { api, state, ids, timeOut } = await setup({
      [`post ${BASE}/${ID1}/delete`]: hang,
      [`get ${BASE}/counts`]: ok({ counts: counts(1, 1, 50) }),
    })
    await timeOut(() => api.remove(ID1))

    assert.deepEqual(ids(), [ID2])
    assert.isNull(state().actionError)
  })

  // Fails if a timed-out snooze is not rolled back when the server did not take it.
  test('a snooze the server did not take: rolled back, the error stays', async ({ assert }) => {
    const { api, state, ids, timeOut } = await setup({
      [`post ${BASE}/${ID1}/snooze`]: hang,
      [`get ${BASE}/${ID1}`]: one(item(ID1)),
      [`get ${BASE}/counts`]: ok({ counts: counts(2, 2, 50) }),
    })
    await timeOut(() => api.snooze(ID1, new Date(Date.now() + 3_600_000)))

    assert.deepEqual(ids(), [ID1, ID2])
    assert.deepEqual(state().counts, counts(2, 2, 50))
    assert.instanceOf(state().actionError, InboxTimeoutError)
  })

  // Fails if a large timed-out batch fetches every item one by one instead of the page.
  test('a batch of more items than a page reloads the lists instead', async ({ assert }) => {
    const { api, timeOut, urls } = await setup({
      [`post ${BASE}/batch`]: hang,
      [`get ${BASE}/counts`]: ok({ counts: counts(2, 2, 50) }),
    })
    await timeOut(() => api.batch('read', many))

    assert.include(urls(), `get ${BASE}`)
    assert.include(urls(), `get ${BASE}/counts`)
    assert.isFalse(urls().some((u) => many.some((id) => u === `get ${BASE}/${id}`)))
  })

  // Fails if an unknown outcome is rolled back on screen before the re-read lands
  // (the row flickers back, then leaves again).
  test('applied: the row never comes back on screen while the truth is read', async ({
    assert,
  }) => {
    const { api, state, ids, timeOut } = await setup({
      [`post ${BASE}/${ID1}/archive`]: hang,
      [`get ${BASE}/${ID1}`]: one(item(ID1, { archivedAt: ARCHIVED })),
      [`get ${BASE}/counts`]: ok({ counts: counts(1, 1, 50) }),
    })
    const shown: string[][] = []
    const off = api.view().store.subscribe(() => shown.push(ids()))
    await timeOut(() => api.archive(ID1))
    off()
    assert.isAbove(shown.length, 0)
    assert.isFalse(
      shown.some((row) => row.includes(ID1)),
      'the archived row came back on screen'
    )
    assert.isNull(state().actionError)
  })

  // Fails if a "not applied" re-read settles at once: a slow request the server commits
  // after that first read would leave the error and the old state for good.
  test('applied late: the second re-read sees it, ends applied with no error', async ({
    assert,
  }) => {
    let reads = 0
    const { api, state, ids, clock, urls } = await setup({
      [`post ${BASE}/${ID1}/archive`]: hang,
      [`get ${BASE}/${ID1}`]: () =>
        ++reads === 1 ? one(item(ID1)) : one(item(ID1, { archivedAt: ARCHIVED })),
      [`get ${BASE}/counts`]: ok({ counts: counts(1, 1, 50) }),
    })
    const running = api.archive(ID1)
    await tick()
    clock.advance(1000)
    await tick()
    await tick()
    // Between the two reads: still the optimistic state, no error yet.
    assert.equal(reads, 1)
    assert.deepEqual(ids(), [ID2])
    assert.isNull(state().actionError)

    clock.advance(SECOND_READ)
    await running
    await tick()
    assert.equal(reads, 2)
    assert.deepEqual(ids(), [ID2])
    assert.isNull(state().actionError)
    assert.deepEqual(state().counts, counts(1, 1, 50))
    assert.lengthOf(
      urls().filter((u) => u === `get ${BASE}/${ID1}`),
      2
    )
  })

  // Fails if "not applied" settles without the second read, or the second read never
  // rolls back (the row would stay archived on screen, untrue).
  test('never applied: two reads, then rolled back with the error', async ({ assert }) => {
    let reads = 0
    const { api, state, ids, timeOut } = await setup({
      [`post ${BASE}/${ID1}/archive`]: hang,
      [`get ${BASE}/${ID1}`]: () => (reads++, one(item(ID1))),
      [`get ${BASE}/counts`]: ok({ counts: counts(2, 2, 50) }),
    })
    await timeOut(() => api.archive(ID1))
    assert.equal(reads, 2)
    assert.deepEqual(ids(), [ID1, ID2])
    assert.instanceOf(state().actionError, InboxTimeoutError)
  })

  // Fails if the large-batch branch skips refetching the crossed ids: a copy a fetch placed
  // with the failed step on top, below page one, keeps the old row (here, without the
  // title edited elsewhere) since the background reload reads page one only.
  test('a large timed-out batch fetches again a crossed row below page one', async ({ assert }) => {
    let reads = 0
    const { api, state, clock, table } = await setup({
      [`post ${BASE}/batch`]: hang,
      [`get ${BASE}/${ID2}`]: () => (reads++, one(item(ID2, { title: 'Edited' }), counts(2, 2))),
      [`get ${BASE}/counts`]: ok({ counts: counts(2, 2, 50) }),
    })
    // Two pages: ID2 sits on the second.
    table[`get ${BASE}`] = ok({ items: [item(ID1)], nextCursor: ID1, counts: counts(2, 2) })
    table[`get ${BASE}?cursor=${ID1}`] = list([item(ID2)], counts(2, 2))
    await api.view().load()
    await api.view().loadMore()
    assert.deepEqual(
      state().items.map((i) => i.id),
      [ID1, ID2]
    )

    const running = api.batch('read', [ID2, ...many])
    await tick()
    // Edited elsewhere while the batch is out: fetched and placed with the read on top.
    await api.receive({
      event: 'changed',
      change: { action: 'update', ids: [ID2] },
      counts: counts(2, 2),
    })
    await tick()
    const placed = state().items.find((i) => i.id === ID2)!
    assert.equal(placed.title, 'Edited')
    assert.isNotNull(placed.readAt)
    clock.advance(1000)
    await running
    await tick()
    const row = state().items.find((i) => i.id === ID2)!
    assert.isAtLeast(reads, 2)
    assert.equal(row.title, 'Edited')
    assert.isNull(row.readAt)
  })

  // Fails if the ids known as gone outlive the inbox they belonged to (another user's
  // 404s would make a later failed re-read look like a delete), or grow without bound.
  test('the ids known as gone are bounded and cleared with the inbox', async ({ assert }) => {
    const { api } = await setup({})
    for (const id of many) {
      await api.receive({ event: 'arrived', id, counts: counts(2, 2) })
    }
    await tick()
    assert.equal(inboxStats(api).notFound, many.length)
    const more = Array.from(
      { length: 90 },
      (_, n) => `0192f1c0-7a3b-7c1e-9d4f-2${String(n).padStart(11, '0')}`
    )
    for (const id of more) await api.receive({ event: 'arrived', id, counts: counts(2, 2) })
    await tick()
    assert.equal(inboxStats(api).notFound, 100)

    api.hydrate(prop({ identity: 'someone-else', counts: counts(0, 0) }))
    assert.equal(inboxStats(api).notFound, 0)
  })

  // Fails if a timed-out seen report (automatic, nobody asked) reads its items again from
  // an already slow server; the seen tracker reports again what was not taken.
  test('a timed-out seen report is not read again: its ids are left for the tracker', async ({
    assert,
  }) => {
    const { api, state, timeOut, urls } = await setup({
      [`post ${BASE}/seen/items`]: hang,
    })
    let taken: string[] | undefined
    await timeOut(async () => (taken = await api.batch('seen', [ID1, ID2])))
    assert.deepEqual(taken, [])
    assert.isFalse(urls().some((u) => u === `get ${BASE}/${ID1}` || u === `get ${BASE}/${ID2}`))
    assert.notInclude(urls(), `get ${BASE}`)
    assert.isNull(state().actionError)
  })

  // Fails if a change in flight is not visible by item (a slow server shows nothing until
  // the timeout and the re-read end), or stays marked after it settled.
  test('pendingChanges names the items in flight, through the timeout and the re-read', async ({
    assert,
  }) => {
    const { api, state, clock } = await setup({
      [`post ${BASE}/${ID1}/archive`]: hang,
      [`get ${BASE}/${ID1}`]: one(item(ID1)),
      [`get ${BASE}/counts`]: ok({ counts: counts(2, 2, 50) }),
    })
    const running = api.archive(ID1)
    await tick()
    assert.deepEqual(state().pendingChanges, { [ID1]: 'archive' })
    clock.advance(1000)
    await tick()
    await tick()
    // Re-reading: still in flight.
    assert.deepEqual(state().pendingChanges, { [ID1]: 'archive' })
    clock.advance(SECOND_READ)
    await running
    assert.deepEqual(state().pendingChanges, {})
    // Not for a seen report.
    void api.batch('seen', [ID2])
    await tick()
    assert.deepEqual(state().pendingChanges, {})
  })

  // Fails if a change the server refused stays marked in flight (the row would stay busy).
  test('pendingChanges drops the items of a change that failed', async ({ assert }) => {
    let answer!: (res: HttpResponseLike) => void
    const { api, state } = await setup({
      [`post ${BASE}/${ID1}/archive`]: () => new Promise((resolve) => (answer = resolve)),
    })
    const running = api.archive(ID1)
    await tick()
    assert.deepEqual(state().pendingChanges, { [ID1]: 'archive' })
    answer({ status: 500, headers: {}, data: {} })
    await running
    assert.isNotNull(state().actionError)
    assert.deepEqual(state().pendingChanges, {})
  })

  // Fails if a logout (hydrate(null)) drops the mark of a change still in flight, or the
  // change that settles after it leaves its mark behind.
  test('pendingChanges survives hydrate(null) and clears once the change settles', async ({
    assert,
  }) => {
    let answer!: (res: HttpResponseLike) => void
    const { api } = await setup({
      [`post ${BASE}/${ID1}/archive`]: () => new Promise((resolve) => (answer = resolve)),
    })
    const running = api.archive(ID1)
    await tick()
    api.hydrate(null)
    assert.deepEqual(api.store.getSnapshot().pendingChanges, { [ID1]: 'archive' })
    answer(ok({ change: { action: 'archive', ids: [ID1] }, counts: counts(1, 1, 9) }))
    await running
    assert.deepEqual(api.store.getSnapshot().pendingChanges, {})
  })
})

test.group('Inbox store | a mute that timed out', () => {
  // Fails if a timed-out mute the server applied rolls back and shows the error (this tab
  // gets no echo of its own mute, so nothing else would set it right).
  test('applied on the server: the thread stays muted, no error', async ({ assert }) => {
    const { api, state, timeOut, urls } = await setup({
      [`post ${BASE}/${ID1}/mute`]: hang,
      [`get ${BASE}/${ID1}`]: one(item(ID1, { muted: true })),
    })
    await timeOut(() => api.mute(state().items[0]))
    assert.deepEqual(
      state().items.map((i) => i.muted),
      [true, true]
    )
    assert.isNull(state().actionError)
    assert.include(urls(), `get ${BASE}/${ID1}`)
    assert.deepEqual(state().pendingChanges, {})
  })

  // Fails if a timed-out mute the server applied is not relayed to the other tabs as its
  // answer would have been (`changed { mute, group }` with the counts), or one it did not
  // apply is relayed at all.
  test('applied on the server: relayed to the other tabs; not applied: not relayed', async ({
    assert,
  }) => {
    const group = item(ID1).group!
    for (const applied of [true, false]) {
      const { api, state, timeOut } = await setup({
        [`post ${BASE}/${ID1}/mute`]: hang,
        [`get ${BASE}/${ID1}`]: one(item(ID1, { muted: applied })),
      })
      const relayed: unknown[] = []
      api.onChange((msg) => relayed.push(msg))
      await timeOut(() => api.mute(state().items[0]))
      assert.deepEqual(
        relayed,
        applied
          ? [
              {
                event: 'changed',
                change: { action: 'mute', ids: [], group },
                counts: state().counts,
              },
            ]
          : [],
        `applied ${applied}`
      )
    }
  })

  // Fails if the other tab still shows the thread unmuted after a timed-out mute that
  // the server applied (no answer, and this tab gets no echo of its own change).
  test('applied on the server: the other tab shows the thread muted', async ({ assert }) => {
    FakeBroadcastChannel.reset()
    const left = await setup({
      [`post ${BASE}/${ID1}/mute`]: hang,
      [`get ${BASE}/${ID1}`]: one(item(ID1, { muted: true })),
    })
    const right = await setup({})
    const off = [
      connectCrossTab(left.api, { BroadcastChannel: FakeBroadcastChannel as any }),
      connectCrossTab(right.api, { BroadcastChannel: FakeBroadcastChannel as any }),
    ]
    await left.timeOut(() => left.api.mute(left.state().items[0]))
    await tick()
    assert.deepEqual(
      right.state().items.map((i) => i.muted),
      [true, true]
    )
    off.forEach((dispose) => dispose())
  })

  // Fails if a timed-out mute the server did not apply stays on screen, or says nothing.
  test('not applied: the thread goes back, with the error', async ({ assert }) => {
    const { api, state, timeOut } = await setup({
      [`post ${BASE}/${ID1}/unmute`]: hang,
      [`get ${BASE}`]: list([item(ID1, { muted: true }), item(ID2, { muted: true })], counts(2, 2)),
      [`get ${BASE}/${ID1}`]: one(item(ID1, { muted: true })),
    })
    await api.view().load()
    await timeOut(() => api.unmute(state().items[0]))
    assert.deepEqual(
      state().items.map((i) => i.muted),
      [true, true]
    )
    assert.instanceOf(state().actionError, InboxTimeoutError)
  })
})

test.group('Inbox store | an unmuteGroup that timed out', () => {
  // Fails if a timed-out unmuteGroup() the server applied (the group is off GET /mutes)
  // rolls back and shows the error, or one it did not apply stays on screen.
  test('the muted threads say whether it was applied', async ({ assert }) => {
    for (const applied of [true, false]) {
      const group = item(ID1).group!
      const { api, state, timeOut } = await setup({
        [`get ${BASE}`]: list(
          [item(ID1, { muted: true }), item(ID2, { muted: true })],
          counts(2, 2)
        ),
        [`delete ${BASE}/mutes`]: hang,
        [`get ${BASE}/mutes`]: ok({
          mutes: applied ? [] : [{ group, mutedAt: ARCHIVED }],
          counts: counts(2, 2),
        }),
      })
      await api.view().load()
      await timeOut(() => api.unmuteGroup(group))
      assert.deepEqual(
        state().items.map((i) => i.muted),
        applied ? [false, false] : [true, true],
        `applied ${applied}`
      )
      if (applied) assert.isNull(state().actionError)
      else assert.instanceOf(state().actionError, InboxTimeoutError)
    }
  })

  // Fails if a timed-out unmuteGroup() the server applied is not relayed to the other
  // tabs (`changed { unmute, group }`, with the counts GET /mutes read), or one it did not
  // apply is.
  test('applied on the server: relayed to the other tabs; not applied: not relayed', async ({
    assert,
  }) => {
    const group = item(ID1).group!
    for (const applied of [true, false]) {
      const { api, timeOut } = await setup({
        [`get ${BASE}`]: list(
          [item(ID1, { muted: true }), item(ID2, { muted: true })],
          counts(2, 2)
        ),
        [`delete ${BASE}/mutes`]: hang,
        [`get ${BASE}/mutes`]: ok({
          mutes: applied ? [] : [{ group, mutedAt: ARCHIVED }],
          counts: counts(2, 2, 60),
        }),
      })
      await api.view().load()
      const relayed: unknown[] = []
      api.onChange((msg) => relayed.push(msg))
      await timeOut(() => api.unmuteGroup(group))
      assert.deepEqual(
        relayed,
        applied
          ? [
              {
                event: 'changed',
                change: { action: 'unmute', ids: [], group },
                counts: counts(2, 2, 60),
              },
            ]
          : [],
        `applied ${applied}`
      )
    }
  })
})

test.group('Inbox store | an arrival around an own write that failed, without realtime', () => {
  // Sorts above ID1 and ID2.
  const NEW = '0192f1c0-7a3b-7c1e-9d4f-000000000009'
  const failed: HttpResponseLike = { status: 500, headers: {}, data: {} }
  const read = (id: string) => item(id, { readAt: 'r', seenAt: 'r' })
  const firstPageReads = (urls: string[]) => urls.filter((u) => u === `get ${BASE}`).length
  // The counts with their `latest` mark: what tells an arrival (NEW on top).
  const mark = (c: InboxCounts, latest: string): InboxCounts => ({ ...c, latest })
  // ID1 and ID2 listed (unread), read with ID1 as the mark.
  const listed = { [`get ${BASE}`]: list([item(ID1), item(ID2)], mark(counts(2, 2), ID1)) }
  function deferred<T>() {
    let resolve!: (v: T) => void
    const promise = new Promise<T>((r) => (resolve = r))
    return { promise, resolve }
  }

  // Fails if the counts a re-read brings are taken in silence: the read (5 → 4 in the
  // optimistic counts) was applied and something arrived meanwhile, so the server says
  // what the counts said before the read; the next poll then compares equal counts and
  // the arrived item never shows.
  test('a timed-out read the server applied: an arrival the re-read counts reloads the lists once', async ({
    assert,
  }) => {
    const { api, ids, timeOut, urls, table } = await setup({
      ...listed,
      [`post ${BASE}/${ID1}/read`]: hang,
      [`get ${BASE}/${ID1}`]: one(read(ID1)),
      [`get ${BASE}/counts`]: ok({ counts: mark(counts(2, 2, 50), NEW) }),
    })
    table[`get ${BASE}`] = list([item(NEW), read(ID1), item(ID2)], mark(counts(2, 2, 60), NEW))
    await timeOut(() => api.read(ID1))
    await tick()
    await tick()
    assert.deepEqual(ids(), [NEW, ID1, ID2])
    assert.equal(firstPageReads(urls()), 1)
    await api.refresh({ list: false })
    await tick()
    assert.equal(firstPageReads(urls()), 1)
  })

  // Fails if the newer mark another answer brought while a raising write was in flight
  // (put aside, unread level with the optimistic counts) is lost when that write fails:
  // the lists must reload once.
  test('a failed unread, an arrival level with its +1 meanwhile: the lists reload once', async ({
    assert,
  }) => {
    const unread = deferred<HttpResponseLike>()
    const { api, ids, urls, table, state } = await setup({
      [`get ${BASE}`]: list([read(ID1), read(ID2)], mark(counts(0, 0, 1), ID1)),
      [`post ${BASE}/${ID1}/unread`]: () => unread.promise,
      // NEW arrived; the unread was not applied: 1, level with the optimistic counts.
      [`post ${BASE}/${ID2}/archive`]: ok({
        change: { action: 'archive', ids: [ID2] },
        counts: mark(counts(1, 1, 10), NEW),
      }),
      [`get ${BASE}/counts`]: ok({ counts: mark(counts(1, 1, 20), NEW) }),
    })
    await api.view().load()
    const writing = api.unread(ID1)
    assert.equal(state().counts.unread, 1)
    await api.archive(ID2)
    await tick()
    const before = firstPageReads(urls())
    table[`get ${BASE}`] = list([item(NEW), read(ID1)], mark(counts(1, 1, 30), NEW))
    unread.resolve(failed)
    await writing
    await tick()
    await tick()
    assert.deepEqual(ids(), [NEW, ID1])
    assert.equal(firstPageReads(urls()) - before, 1)
  })

  // Fails if the reload a large timed-out batch starts leaves the rows below a merged
  // first page unmarked without realtime (they may have missed the arrival too).
  test('a large timed-out batch: the reload marks the tail to verify', async ({ assert }) => {
    const { api, state, timeOut, table } = await setup({
      [`post ${BASE}/batch`]: hang,
      [`get ${BASE}/counts`]: ok({ counts: counts(2, 2, 50) }),
    })
    table[`get ${BASE}`] = ok({ items: [item(ID1)], nextCursor: ID1, counts: counts(2, 2) })
    table[`get ${BASE}?cursor=${ID1}`] = list([item(ID2)], counts(2, 2))
    await api.view().load()
    await api.view().loadMore()
    await timeOut(() => api.batch('read', many))
    await tick()
    assert.equal(state().verifyFrom, ID1)
  })

  // Window (a) after a large timed-out batch: fails if the counts read beside its reload
  // are taken in silence; an arrival between the page read and the counts read would be
  // counted and never listed.
  test('a large timed-out batch: an arrival between its page read and its counts read reloads once more', async ({
    assert,
  }) => {
    let reads = 0
    const { api, ids, timeOut, urls, table } = await setup({
      ...listed,
      [`post ${BASE}/batch`]: hang,
      [`get ${BASE}/counts`]: ok({ counts: mark(counts(3, 3, 50), NEW) }),
    })
    // The reload's page was read before NEW arrived; the counts, after.
    table[`get ${BASE}`] = () =>
      reads++ === 0
        ? list([item(ID1), item(ID2)], mark(counts(2, 2, 40), ID1))
        : list([item(NEW), item(ID1), item(ID2)], mark(counts(3, 3, 60), NEW))
    await timeOut(() => api.batch('read', many))
    await tick()
    await tick()
    assert.deepEqual(ids(), [NEW, ID1, ID2])
    assert.equal(firstPageReads(urls()), 2)
  })

  // Fails if the reload a large timed-out batch starts does not settle a mark put aside:
  // the next answer would reload every list again for an arrival they already show.
  test('a large timed-out batch: its reload settles a mark put aside', async ({ assert }) => {
    const first = deferred<HttpResponseLike>()
    const { api, urls, clock, table } = await setup({
      ...listed,
      [`post ${BASE}/${ID1}/read`]: () => first.promise,
      [`post ${BASE}/batch`]: hang,
      [`get ${BASE}/counts`]: ok({ counts: mark(counts(2, 2, 50), NEW) }),
      [`post ${BASE}/${ID2}/read`]: ok({
        change: { action: 'read', ids: [ID2] },
        counts: mark(counts(1, 1, 70), NEW),
      }),
    })
    const a = api.read(ID1)
    const big = api.batch('read', many)
    await tick()
    // The read applied, and NEW arrived: a newer mark, put aside while the batch is out.
    first.resolve(
      ok({ change: { action: 'read', ids: [ID1] }, counts: mark(counts(2, 2, 10), NEW) })
    )
    await a
    await tick()
    assert.equal(firstPageReads(urls()), 0)
    table[`get ${BASE}`] = list([item(NEW), read(ID1), item(ID2)], mark(counts(2, 2, 60), NEW))
    clock.advance(1000)
    await big
    await tick()
    assert.equal(firstPageReads(urls()), 1)
    await api.read(ID2)
    await tick()
    await tick()
    assert.equal(firstPageReads(urls()), 1)
  })
})

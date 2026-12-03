import { test } from '@japa/runner'

import { connectCrossTab } from '../../src/client/core/cross_tab.ts'
import { InboxHttpError } from '../../src/client/core/http.ts'
import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import { getNotificationsClient, initNotifications } from '../../src/client/core/init.ts'
import { fetchInboxItem, inboxStats, setPendingAction } from '../../src/client/core/inbox_store.ts'
import type { InboxCounts, InboxItem, RealtimeMessage } from '../../src/wire.ts'
import { fakeAdapter } from './fake_adapter.ts'
import { FakeBroadcastChannel } from './fake_broadcast_channel.ts'
import { fakeBindings } from './helpers.ts'
import { BASE, ID1, ID2, counts, inboxWith, item, ok, prop, tick } from './inbox_setup.ts'

// UUID v7-like ids that sort as strings: OLDEST < ID2 < ID1 < NEW < NEWER.
const OLDEST = '0192f1c0-7a3b-7c1e-9d4f-000000000001'
const NEW = '0192f1c0-7a3b-7c1e-9d4f-000000000009'
const NEWER = '0192f1c0-7a3b-7c1e-9d4f-00000000000a'
const GONE = '0192f1c0-7a3b-7c1e-9d4f-000000000000'

const list = (items: InboxItem[], c: InboxCounts, nextCursor: string | null = null) =>
  ok({ items, nextCursor, counts: c })
const one = (id: string, over: Partial<InboxItem> = {}) =>
  ok({ item: item(id, over), counts: counts(2, 2) })

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

const moved = (id: string, replaces: string, c: InboxCounts): RealtimeMessage => ({
  event: 'arrived',
  id,
  replaces,
  counts: c,
})

/** A hydrated inbox with `ID1` and `ID2` (unread, unseen) loaded in the default view. */
async function loaded(routes: Parameters<typeof inboxWith>[0] = {}) {
  const ctx = inboxWith({
    [`get ${BASE}`]: list([item(ID1), item(ID2)], counts(2, 2)),
    [`get ${BASE}/${NEW}`]: one(NEW),
    [`get ${BASE}/${NEWER}`]: one(NEWER),
    ...routes,
  })
  ctx.api.hydrate(prop({ counts: counts(2, 2) }))
  await ctx.api.view().load()
  ctx.bindings.requests.length = 0
  return ctx
}

const idsOf = (items: InboxItem[]) => items.map((i) => i.id)
// The counts with their `latest` mark: what tells an arrival (the newest id on top).
const mark = (c: InboxCounts, latest: string): InboxCounts => ({ ...c, latest })

test.group('Inbox store | an arrival that replaces an id', () => {
  // Fails if the old id is not dropped (two rows for one notification) or the counts are adjusted on top of the message's.
  test('a listed item becomes one row, on top, in every view; counts are the message', async ({
    assert,
  }) => {
    const { api, state } = await loaded({
      [`get ${BASE}?filter=unread`]: list([item(ID1), item(ID2)], counts(2, 2)),
    })
    const unread = api.view('unread')
    await unread.load({ filter: 'unread' })

    await api.receive(moved(NEW, ID2, counts(2, 2, 10)), 'realtime')

    assert.deepEqual(idsOf(state().items), [NEW, ID1])
    assert.deepEqual(idsOf(unread.store.getSnapshot().items), [NEW, ID1])
    assert.deepEqual(state().counts, counts(2, 2, 10))
  })

  // Fails if the old row leaves before the new one is fetched: an open list shows neither
  // for the length of that request (a row that vanishes and comes back, seen in a browser).
  test('the old row stays until the new one is placed: no state shows neither', async ({
    assert,
  }) => {
    const fetched = deferred<HttpResponseLike>()
    const { api, state } = await loaded({ [`get ${BASE}/${NEW}`]: () => fetched.promise })
    const seen: string[][] = []
    const stop = api.view().store.subscribe(() => seen.push(idsOf(state().items)))

    const arrival = api.receive(moved(NEW, ID2, counts(2, 2, 10)), 'realtime')
    await tick()
    assert.deepEqual(idsOf(state().items), [ID1, ID2])
    fetched.resolve(one(NEW))
    await arrival
    stop()

    assert.deepEqual(idsOf(state().items), [NEW, ID1])
    assert.isTrue(seen.every((ids) => ids.includes(ID2) || ids.includes(NEW)))
  })

  // Fails if the old row outlives a fetch of the new one that fails, or if nothing brings
  // the new one afterwards (the notification would be missing until the next reload).
  test('the new one cannot be fetched: the old row leaves and the view reloads once', async ({
    assert,
  }) => {
    const { api, state, urls, table } = await loaded({
      [`get ${BASE}/${NEW}`]: { status: 500, headers: {}, data: {} },
    })
    table[`get ${BASE}`] = list([item(NEW), item(ID1)], counts(2, 2, 11))

    await api.receive(moved(NEW, ID2, counts(2, 2, 10)), 'realtime')
    await tick()

    assert.deepEqual(idsOf(state().items), [NEW, ID1])
    assert.lengthOf(
      urls().filter((u) => u === `get ${BASE}`),
      1
    )
  })

  // Fails if a 404 for the new one reloads the view: it is gone already (moved again, or
  // deleted), and its own message says so.
  test('the new one is gone (404): no reload', async ({ assert }) => {
    const { api, state, urls } = await loaded({
      [`get ${BASE}/${NEW}`]: { status: 404, headers: {}, data: {} },
    })
    await api.receive(moved(NEW, ID2, counts(1, 1, 10)), 'realtime')
    await tick()
    assert.deepEqual(idsOf(state().items), [ID1])
    assert.notInclude(urls(), `get ${BASE}`)
  })

  // Fails if `replaces` of an id no list holds stops the new one from arriving.
  test('an item no list holds arrives on top as any arrival does', async ({ assert }) => {
    const { api, state } = await loaded()

    await api.receive(moved(NEW, GONE, counts(3, 3, 10)), 'realtime')

    assert.deepEqual(idsOf(state().items), [NEW, ID1, ID2])
    assert.deepEqual(state().counts, counts(3, 3, 10))
  })

  // Fails if a held list loses the old row under the reader before the pill is used (it
  // must stay, dead, until showPending swaps it), or the new one skips the pill, or the
  // swap leaves two rows for one notification.
  test('with holdArrivals the old row stays until showPending swaps it for the new one', async ({
    assert,
  }) => {
    const { api, state, urls } = await loaded()
    api.view().holdArrivals(true)

    await api.receive(moved(NEW, ID2, counts(2, 2, 10)), 'realtime')
    // Kept, though gone on the server: the reader's rows do not move.
    assert.deepEqual(idsOf(state().items), [ID1, ID2])
    assert.deepEqual(idsOf(state().pending), [NEW])
    // The old row is superseded: an action on it sends nothing and fails in silence.
    await api.read(ID2)
    assert.isFalse(urls().some((u) => u.startsWith('post')))
    assert.isNull(state().actionError)

    // A held arrival that moves again is replaced behind the pill too.
    await api.receive(moved(NEWER, NEW, counts(2, 2, 11)), 'realtime')
    assert.deepEqual(idsOf(state().items), [ID1, ID2])
    assert.deepEqual(idsOf(state().pending), [NEWER])

    api.view().showPending()
    assert.deepEqual(idsOf(state().items), [NEWER, ID1])
    assert.deepEqual(idsOf(state().pending), [])
  })

  // Fails if letting go of the hold (holdArrivals(false)) keeps the superseded row.
  test('turning the hold off swaps the superseded row too', async ({ assert }) => {
    const { api, state } = await loaded()
    api.view().holdArrivals(true)
    await api.receive(moved(NEW, ID2, counts(2, 2, 10)), 'realtime')
    api.view().holdArrivals(false)
    assert.deepEqual(idsOf(state().items), [NEW, ID1])
  })

  // Fails if a held list drops the old row from under the reader when the new one cannot be
  // fetched (it must stay, superseded, as when the fetch succeeds), or the background reload
  // that follows drops it or shows the new one before the pill is used.
  test('held, and the new one cannot be fetched: the old row stays until the pill', async ({
    assert,
  }) => {
    const { api, state, urls, table } = await loaded({
      [`get ${BASE}/${NEW}`]: { status: 500, headers: {}, data: {} },
    })
    table[`get ${BASE}`] = list([item(NEW), item(ID1)], counts(2, 2, 11))
    api.view().holdArrivals(true)

    await api.receive(moved(NEW, ID2, counts(2, 2, 10)), 'realtime')
    await tick()

    assert.lengthOf(
      urls().filter((u) => u === `get ${BASE}`),
      1
    )
    assert.deepEqual(idsOf(state().items), [ID1, ID2])
    assert.deepEqual(idsOf(state().pending), [NEW])
    api.view().showPending()
    assert.deepEqual(idsOf(state().items), [NEW, ID1])
  })

  // Fails if the old id's open step makes its failed action roll back, or raise actionError.
  test('an action in flight on the old id ends as gone: no actionError, nothing restored', async ({
    assert,
  }) => {
    const answer = deferred<HttpResponseLike>()
    const { api, state } = await loaded({ [`post ${BASE}/${ID2}/read`]: () => answer.promise })

    const reading = api.read(ID2)
    await api.receive(moved(NEW, ID2, counts(2, 2, 10)), 'realtime')
    answer.resolve({ status: 404, headers: {}, data: {} })
    await reading

    assert.isNull(state().actionError)
    assert.deepEqual(idsOf(state().items), [NEW, ID1])
    assert.deepEqual(state().counts, counts(2, 2, 10))
    // The record of steps for the old id was let go.
    assert.equal(inboxStats(api).tracked, 0)
  })

  // Fails if a lock held on the old id outlives it, or a later action on it reaches the server.
  test('the lock on the old id ends, and a later action on it sends nothing', async ({
    assert,
  }) => {
    const { api, state, urls } = await loaded()
    setPendingAction(api, ID2, 0)

    await api.receive(moved(NEW, ID2, counts(2, 2, 10)), 'realtime')
    assert.deepEqual(state().pendingActions, {})

    await api.complete(ID2, 0)
    await api.archive(ID2)
    assert.deepEqual(
      urls().filter((u) => u.startsWith('post')),
      []
    )
    assert.isNull(state().actionError)
  })

  // Fails if `retire()` stops clearing an actionError whose 404 named only the id it replaces.
  test('a 404 that comes before the replacing arrival leaves no actionError', async ({
    assert,
  }) => {
    const { api, state } = await loaded({
      [`post ${BASE}/${ID2}/read`]: { status: 404, headers: {}, data: {} },
    })
    await api.read(ID2)
    assert.instanceOf(state().actionError, InboxHttpError)

    await api.receive(moved(NEW, ID2, counts(2, 2, 10)), 'realtime')

    assert.isNull(state().actionError)
    assert.deepEqual(idsOf(state().items), [NEW, ID1])
  })

  // Fails if every 404 is cleared as "replaced": a disabled action also answers 404.
  test('a 404 with no replacing arrival keeps its actionError', async ({ assert }) => {
    const { api, state } = await loaded({
      [`post ${BASE}/${ID2}/archive`]: { status: 404, headers: {}, data: {} },
    })
    await api.archive(ID2)
    assert.instanceOf(state().actionError, InboxHttpError)
    await tick()
    assert.instanceOf(state().actionError, InboxHttpError)
  })

  // Fails if the counts read after a failed action on an id that moved are taken in
  // silence (no realtime): the move came by an item fetch, which carries no counts, so the
  // fresh counts are the first to show what arrived meanwhile, and the next poll would find
  // nothing rising. Judged against the counts without the failed read: the move alone
  // (unread level with them) reloads nothing.
  test('a failed action on a moved id, without realtime: an arrival the fresh counts show reloads the list once', async ({
    assert,
  }) => {
    const answer = deferred<HttpResponseLike>()
    const { api, state, table, urls } = await loaded({
      [`get ${BASE}`]: list([item(ID1), item(ID2)], mark(counts(2, 2), ID1)),
      [`post ${BASE}/${ID2}/read`]: () => answer.promise,
      // The server follows the old id to the row's new one.
      [`get ${BASE}/${ID2}`]: one(NEW),
      // ID1 and NEW unread, plus NEWER, which arrived meanwhile.
      [`get ${BASE}/counts`]: ok({ counts: mark(counts(3, 3, 20), NEWER) }),
    })
    const reading = api.read(ID2)
    await fetchInboxItem(api, ID2)
    table[`get ${BASE}`] = list([item(NEWER), item(NEW), item(ID1)], mark(counts(3, 3, 30), NEWER))
    answer.resolve({ status: 404, headers: {}, data: {} })
    await reading
    await tick()
    await tick()
    assert.deepEqual(idsOf(state().items), [NEWER, NEW, ID1])
    assert.lengthOf(
      urls().filter((u) => u === `get ${BASE}`),
      1
    )
  })

  // Fails if a row that moved to the top, learned through an item fetch, raises the list's
  // mark: an arrival older than its new id (W, which came before the re-key) would then
  // never reload the list, while the bell counts it.
  test('a moved row learned by an item fetch does not hide an arrival older than its new id', async ({
    assert,
  }) => {
    const W = '0192f1c0-7a3b-7c1e-9d4f-000000000008'
    const { api, state, table } = await loaded({
      [`get ${BASE}`]: list([item(ID1), item(ID2)], mark(counts(2, 2), ID1)),
      // W arrived, then ID2 was re-keyed to the top as NEW: the user opens ID2.
      [`get ${BASE}/${ID2}`]: one(NEW),
      [`get ${BASE}/counts`]: ok({ counts: mark(counts(3, 3, 20), NEW) }),
    })
    await fetchInboxItem(api, ID2)
    assert.deepEqual(idsOf(state().items), [NEW, ID1])
    table[`get ${BASE}`] = list([item(NEW), item(W), item(ID1)], mark(counts(3, 3, 30), NEW))
    await api.refresh({ list: false })
    await tick()
    await tick()
    assert.deepEqual(idsOf(state().items), [NEW, W, ID1])
  })

  // Nothing arrived, but ID2 moved to the top as NEW, learned by an item fetch: a list's
  // mark rises only from its own page reads (a fetched row says nothing of what arrived
  // below its id), so the fresh counts' mark NEW costs exactly one reload, which is the
  // accepted price. Fails if it costs none (the mark path skipped) or a second one at the
  // next poll (no loop: the reload's page carries the same mark and count).
  test('a failed action on a moved id, nothing arrived: one reload, none after', async ({
    assert,
  }) => {
    const answer = deferred<HttpResponseLike>()
    const now = (at: number) => ({ ...mark(counts(2, 2, at), NEW), visible: 2 })
    const { api, urls, table, state } = await loaded({
      [`get ${BASE}`]: list([item(ID1), item(ID2)], { ...mark(counts(2, 2), ID1), visible: 2 }),
      [`post ${BASE}/${ID2}/read`]: () => answer.promise,
      [`get ${BASE}/${ID2}`]: one(NEW),
      [`get ${BASE}/counts`]: ok({ counts: now(20) }),
    })
    const reading = api.read(ID2)
    await fetchInboxItem(api, ID2)
    table[`get ${BASE}`] = list([item(NEW), item(ID1)], now(30))
    answer.resolve({ status: 404, headers: {}, data: {} })
    await reading
    await tick()
    await tick()
    assert.include(urls(), `get ${BASE}/counts`)
    assert.lengthOf(
      urls().filter((u) => u === `get ${BASE}`),
      1
    )
    assert.deepEqual(idsOf(state().items), [NEW, ID1])
    await api.refresh({ list: false })
    await tick()
    assert.lengthOf(
      urls().filter((u) => u === `get ${BASE}`),
      1
    )
  })

  // A failed `unread` (a raising write) with no realtime. ID1 and ID2 read; ID2 moves to
  // NEW by an item fetch, which brings no counts: the counts stay the optimistic object.
  const readOne = (over: Partial<InboxItem> = {}) => ({ readAt: 'r', seenAt: 'r', ...over })
  async function failedUnread(answers: InboxCounts[]) {
    const answer = deferred<HttpResponseLike>()
    const fresh = deferred<HttpResponseLike>()
    let reads = 0
    const ctx = await loaded({
      [`get ${BASE}`]: list([item(ID1, readOne()), item(ID2, readOne())], {
        ...mark(counts(0, 0), ID1),
        visible: 2,
      }),
      [`post ${BASE}/${ID1}/unread`]: () => answer.promise,
      [`get ${BASE}/${ID2}`]: one(NEW, readOne()),
      // The first counts read is the fresh one after the failure (held); a poll's comes next.
      [`get ${BASE}/counts`]: () =>
        reads++ === 0 ? fresh.promise : ok({ counts: answers[reads - 2] }),
    })
    ctx.bindings.requests.length = 0
    return { ...ctx, answer, fresh }
  }

  // Fails if an arrival is lost around a raising write that fails: a poll lands before the
  // fresh counts, level in unread with the +1 (an arrival, the unread not applied), and
  // only its newer mark tells the arrival; the fresh counts carry the same mark.
  test('a failed unread, an answer level with its +1 before the fresh counts: the lists reload once', async ({
    assert,
  }) => {
    const { api, state, table, urls, answer, fresh } = await failedUnread([
      mark(counts(1, 1, 20), NEWER),
    ])
    const writing = api.unread(ID1)
    assert.equal(state().counts.unread, 1)
    await fetchInboxItem(api, ID2)
    assert.deepEqual(idsOf(state().items), [NEW, ID1])
    table[`get ${BASE}`] = list(
      [item(NEWER), item(NEW, readOne()), item(ID1, readOne())],
      mark(counts(1, 1, 30), NEWER)
    )
    answer.resolve({ status: 500, headers: {}, data: {} })
    await tick()
    await tick()
    assert.include(urls(), `get ${BASE}/counts`)
    // A poll lands while the fresh counts are out.
    await api.refresh({ list: false })
    await tick()
    fresh.resolve(ok({ counts: mark(counts(1, 1, 40), NEWER) }))
    await writing
    await tick()
    await tick()
    assert.deepEqual(idsOf(state().items), [NEWER, NEW, ID1])
    assert.lengthOf(
      urls().filter((u) => u === `get ${BASE}`),
      1
    )
  })

  // Nothing arrived, but ID2 moved to the top as NEW, learned by an item fetch: as above,
  // the fresh counts' mark NEW costs exactly one reload (the accepted price of a row the
  // list did not read itself), and the later poll, same mark and count, none.
  test('a failed unread, nothing arrived: one reload for the moved row, none after', async ({
    assert,
  }) => {
    const now = (at: number) => ({ ...mark(counts(0, 0, at), NEW), visible: 2 })
    const { api, urls, table, answer, fresh } = await failedUnread([now(30)])
    const writing = api.unread(ID1)
    await fetchInboxItem(api, ID2)
    table[`get ${BASE}`] = list([item(NEW, readOne()), item(ID1, readOne())], now(25))
    answer.resolve({ status: 500, headers: {}, data: {} })
    await tick()
    fresh.resolve(ok({ counts: now(20) }))
    await writing
    await tick()
    await tick()
    await api.refresh({ list: false })
    await tick()
    await tick()
    assert.lengthOf(
      urls().filter((u) => u === `get ${BASE}/counts`),
      2
    )
    assert.lengthOf(
      urls().filter((u) => u === `get ${BASE}`),
      1
    )
  })

  // Fails if a failed raising action on a moved id leaves its +1 in what is expected once
  // other counts came meanwhile: a poll level with the +1 brought an arrival, the failure
  // reads no fresh counts, and the next poll (level again) finds nothing rising.
  test('a failed unread on a moved id, counts moved meanwhile: the next poll reloads once', async ({
    assert,
  }) => {
    const answer = deferred<HttpResponseLike>()
    const { api, state, table, urls } = await loaded({
      [`get ${BASE}`]: list([item(ID1, readOne()), item(ID2, readOne())], mark(counts(0, 0), ID1)),
      [`post ${BASE}/${ID2}/unread`]: () => answer.promise,
      [`get ${BASE}/${ID2}`]: one(NEW, readOne()),
      // NEWER arrived; the unread was not applied: 1, level with the optimistic counts.
      [`get ${BASE}/counts`]: ok({ counts: mark(counts(1, 1, 20), NEWER) }),
    })
    const writing = api.unread(ID2)
    assert.equal(state().counts.unread, 1)
    await fetchInboxItem(api, ID2)
    await api.refresh({ list: false })
    await tick()
    assert.notInclude(urls(), `get ${BASE}`)
    answer.resolve({ status: 404, headers: {}, data: {} })
    await writing
    await tick()
    table[`get ${BASE}`] = list(
      [item(NEWER), item(NEW, readOne()), item(ID1, readOne())],
      mark(counts(1, 1, 30), NEWER)
    )
    await api.refresh({ list: false })
    await tick()
    await tick()
    assert.deepEqual(idsOf(state().items), [NEWER, NEW, ID1])
    assert.lengthOf(
      urls().filter((u) => u === `get ${BASE}`),
      1
    )
  })

  // Fails if the clear looks at any replaced id instead of the failed action's own ids.
  test('a 404 stays when another id is replaced', async ({ assert }) => {
    const { api, state } = await loaded({
      [`post ${BASE}/${ID2}/read`]: { status: 404, headers: {}, data: {} },
    })
    await api.read(ID2)
    await api.receive(moved(NEW, ID1, counts(2, 2, 10)), 'realtime')
    assert.instanceOf(state().actionError, InboxHttpError)
  })

  // Fails if a failure of an item that was not replaced stops raising actionError.
  test('an action on another item still fails as before', async ({ assert }) => {
    const { api, state } = await loaded({
      [`post ${BASE}/${ID1}/read`]: { status: 500, headers: {}, data: {} },
    })
    await api.receive(moved(NEW, ID2, counts(2, 2, 10)), 'realtime')
    await api.read(ID1)
    assert.instanceOf(state().actionError, InboxHttpError)
  })

  // Fails if the old id is still announced, or the new one is announced twice.
  test('the arrival listeners hear of the new item only', async ({ assert }) => {
    const first = deferred<HttpResponseLike>()
    const { api } = await loaded({ [`get ${BASE}/${ID2}`]: () => first.promise })
    const heard: string[] = []
    api.onArrival((i) => heard.push(i.id))

    // The old id's own arrival is still being fetched when it moves.
    const arriving = api.receive({ event: 'arrived', id: ID2, counts: counts(2, 2, 5) }, 'realtime')
    await api.receive(moved(NEW, ID2, counts(2, 2, 10)), 'realtime')
    first.resolve(one(ID2))
    await arriving

    assert.deepEqual(heard, [NEW])
  })

  // Fails if a quiet arrival is announced (toast, onArrival) or left out of the list and counts.
  test('a quiet arrival is counted and listed, and announced to nobody', async ({ assert }) => {
    const { api, state } = await loaded()
    const heard: string[] = []
    api.onArrival((i) => heard.push(i.id))

    await api.receive(
      { event: 'arrived', id: NEW, quiet: true, counts: counts(3, 3, 10) },
      'realtime'
    )

    assert.deepEqual(idsOf(state().items), [NEW, ID1, ID2])
    assert.deepEqual(state().counts, counts(3, 3, 10))
    assert.deepEqual(heard, [])
  })

  // Stage 2 leftover: fails if an arrival older than the loaded pages jumps to the top (or never shows).
  test('an arrival older than the last loaded row stays out until loadMore brings it', async ({
    assert,
  }) => {
    const { api, state } = await loaded({
      [`get ${BASE}`]: list([item(ID1)], counts(2, 2), ID1),
      [`get ${BASE}?cursor=${ID1}`]: list([item(ID2), item(OLDEST)], counts(3, 3)),
      [`get ${BASE}/${OLDEST}`]: one(OLDEST),
    })
    assert.deepEqual(idsOf(state().items), [ID1])

    // An imported notification: new to the user, with an id from its original date.
    await api.receive({ event: 'arrived', id: OLDEST, counts: counts(3, 3, 10) }, 'realtime')
    assert.deepEqual(idsOf(state().items), [ID1])
    assert.equal(state().counts.unread, 3)

    await api.view().loadMore()
    assert.deepEqual(idsOf(state().items), [ID1, ID2, OLDEST])
  })

  // Fails if a fetch by an old id that the server answers under the new one (GET /:id
  // follows previous ids) places the new row while the old one stays: two rows.
  test('a fetch by an old id answered under the new one retires the old id', async ({ assert }) => {
    const { api, state } = await loaded({ [`get ${BASE}/${ID2}`]: one(NEW) })
    const closed: string[] = []
    api.onArrival(() => closed.push('announced'))

    // An edit of the old id, whose message came before the move was known.
    await api.receive(
      { event: 'changed', change: { action: 'update', ids: [ID2] }, counts: counts(2, 2, 5) },
      'realtime'
    )
    await tick()

    assert.deepEqual(idsOf(state().items), [NEW, ID1])
    // The old id is gone: an action on it sends nothing.
    await api.read(ID2)
    assert.isNull(state().actionError)
    assert.deepEqual(closed, [])
  })

  // Fails if a plain item GET that answers 404 leaves the row listed: the item is gone on
  // the server, and every action on that row would answer 404 with the error banner.
  test('a 404 on a plain item fetch drops the row it was for', async ({ assert }) => {
    const { api, state } = await loaded({
      [`get ${BASE}/${ID2}`]: { status: 404, headers: {}, data: {} },
    })
    await api.receive(
      { event: 'changed', change: { action: 'update', ids: [ID2] }, counts: counts(2, 2, 5) },
      'realtime'
    )
    await tick()
    assert.deepEqual(idsOf(state().items), [ID1])
  })

  // Fails if an action's 404 drops the row: a disabled action answers 404 too, and the row
  // is still there on the server.
  test("an action's 404 keeps the row", async ({ assert }) => {
    const { api, state } = await loaded({
      [`post ${BASE}/${ID2}/archive`]: { status: 404, headers: {}, data: {} },
    })
    await api.archive(ID2)
    await tick()
    assert.deepEqual(idsOf(state().items), [ID1, ID2])
  })
})

test.group('Inbox store | replaces from another tab', (group) => {
  group.each.setup(() => FakeBroadcastChannel.reset())
  const BC = FakeBroadcastChannel as unknown as typeof BroadcastChannel

  // Guards the reader path only: tabs do not relay their arrivals to each other (each one hears
  // the realtime channel itself), so this message is posted raw, as a relay would post it.
  // Fails if the cross-tab reader drops `replaces` (or the whole message) on the way to the store.
  test('a relayed arrival with replaces moves the row in the other tab', async ({ assert }) => {
    const a = await loaded({
      [`post ${BASE}/${ID1}/read`]: ok({
        change: { action: 'read', ids: [ID1] },
        counts: counts(1, 2),
      }),
    })
    const b = await loaded()
    const disposeA = connectCrossTab(a.api, { BroadcastChannel: BC })
    const disposeB = connectCrossTab(b.api, { BroadcastChannel: BC })
    // A's own envelope names the inbox both tabs show.
    await a.api.read(ID1)
    await tick()
    const { scope } = FakeBroadcastChannel.posted[0].data as { scope: string }

    const raw = new FakeBroadcastChannel('adonis-inertia-notifications')
    raw.postMessage({ tab: 'elsewhere', scope, msg: moved(NEW, ID2, counts(2, 2, 10)) })
    await tick()
    await tick()

    assert.deepEqual(idsOf(b.state().items), [NEW, ID1])
    assert.deepEqual(b.state().counts, counts(2, 2, 10))
    raw.close()
    disposeA()
    disposeB()
  })
})

test.group('Action error toasts | a 404 on an id that was replaced', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())
  const CHANNEL = 'notifications/users/1'

  function setup(status: number) {
    const bindings = fakeBindings()
    bindings.respond((req) => {
      if (req.method === 'post') return { status, headers: {}, data: {} }
      if (req.url === `${BASE}/${NEW}`) return one(NEW)
      return ok({ counts: counts(1, 1) })
    })
    const adapter = fakeAdapter()
    const client = initNotifications(bindings, { crossTab: false, realtime: adapter })
    bindings.emitPage({ inbox: prop({ channel: CHANNEL, counts: counts(1, 1) }) })
    const errors = () =>
      client.toast.store
        .getSnapshot()
        .toasts.filter((t) => t.state !== 'closing' && t.type === 'error')
        .map((t) => t.title)
    return { client, adapter, errors }
  }

  // Fails if the failed-action toast (raised synchronously with actionError) outlives the error that the replace cleared.
  test('the failed-action toast closes when the arrival replaces the id', async ({ assert }) => {
    const { client, adapter, errors } = setup(404)
    await client.inbox.read(ID1)
    assert.deepEqual(errors(), ['The notification could not be updated.'])

    adapter.emit(CHANNEL, moved(NEW, ID1, counts(1, 1, 2)))
    await tick()
    await tick()

    assert.isNull(client.inbox.store.getSnapshot().actionError)
    assert.deepEqual(errors(), [])
  })

  // Fails if a 500 (the server failed, the row still exists) is cleared by the replace.
  test('a non-404 failure keeps its toast through the replace', async ({ assert }) => {
    const { client, adapter, errors } = setup(500)
    await client.inbox.read(ID1)
    adapter.emit(CHANNEL, moved(NEW, ID1, counts(1, 1, 2)))
    await tick()
    await tick()
    assert.isNotNull(client.inbox.store.getSnapshot().actionError)
    assert.deepEqual(errors(), ['The notification could not be updated.'])
  })
})

test.group('Arrival toasts | an arrival that replaces an id', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())
  const CHANNEL = 'notifications/users/1'

  // Fails if the old id's toast stays open beside the new one.
  test("the old id's toast is replaced by the new one's, never shown twice", async ({ assert }) => {
    const bindings = fakeBindings()
    bindings.respond((req) => {
      if (req.url === `${BASE}/${ID1}`) return one(ID1, { toast: 'info', title: 'Build 1' })
      if (req.url === `${BASE}/${NEW}`) return one(NEW, { toast: 'info', title: 'Build 2' })
      return { status: 404, headers: {}, data: {} }
    })
    const adapter = fakeAdapter()
    const client = initNotifications(bindings, { crossTab: false, realtime: adapter })
    bindings.emitPage({ inbox: prop({ channel: CHANNEL }) })
    await tick()
    const open = () =>
      client.toast.store
        .getSnapshot()
        .toasts.filter((t) => t.state !== 'closing')
        .map((t) => `${t.id} ${t.title}`)

    adapter.emit(CHANNEL, { event: 'arrived', id: ID1, counts: counts(1, 1, 1) })
    await tick()
    await tick()
    assert.deepEqual(open(), [`${ID1} Build 1`])

    // Closed as soon as the message comes, before the new item is fetched.
    adapter.emit(CHANNEL, moved(NEW, ID1, counts(1, 1, 2)))
    assert.deepEqual(open(), [])
    await tick()
    await tick()
    assert.deepEqual(open(), [`${NEW} Build 2`])
  })
})

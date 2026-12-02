import { test } from '@japa/runner'

import { connectCrossTab } from '../../src/client/core/cross_tab.ts'
import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import type { InboxCounts, InboxItem } from '../../src/wire.ts'
import { FakeBroadcastChannel } from './fake_broadcast_channel.ts'
import { BASE, ID1, ID2, counts, inboxWith, item, ok, prop, tick } from './inbox_setup.ts'

/**
 * Muting a thread in the client store, after the reference's
 * `js/mute.test.ts`: by group, in every list at once, with no count
 * moving; rolled back on failure; a copy read before the mute does not
 * undo it; the change of another tab or session applies.
 */

// UUID v7-like ids that sort as strings: P < R2 (ID2) < R1 (ID1).
const R1 = ID1
const R2 = ID2
const P = '0192f1c0-7a3b-7c1e-9d4f-000000000001'
const THREAD = 'thread:7'

const reply = (id: string, over: Partial<InboxItem> = {}) => item(id, { group: THREAD, ...over })
const list = (items: InboxItem[], c: InboxCounts) => ok({ items, nextCursor: null, counts: c })
const muteAnswer = (action: 'mute' | 'unmute', c: InboxCounts) =>
  ok({ change: { action, ids: [], group: THREAD }, counts: c })
const failed: HttpResponseLike = { status: 500, headers: {}, data: {} }

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

/** Two replies in thread 7 and one item without a thread, in the default and the unread view. */
async function loaded(routes: Parameters<typeof inboxWith>[0] = {}) {
  const page = [reply(R1), reply(R2), item(P, { group: null })]
  const ctx = inboxWith({
    [`get ${BASE}`]: list(page, counts(3, 3)),
    [`get ${BASE}?filter=unread`]: list(page, counts(3, 3)),
    ...routes,
  })
  ctx.api.hydrate(prop({ counts: counts(3, 3) }))
  await ctx.api.view().load()
  const unread = ctx.api.view('unread')
  await unread.load({ filter: 'unread' })
  ctx.bindings.requests.length = 0
  const mutedIn = (items: InboxItem[]) => Object.fromEntries(items.map((i) => [i.id, i.muted]))
  const muted = () => mutedIn(ctx.state().items)
  const mutedUnread = () => mutedIn(unread.store.getSnapshot().items)
  return { ...ctx, unread, muted, mutedUnread }
}

test.group('Inbox store | mute', (group) => {
  group.each.setup(() => FakeBroadcastChannel.reset())

  // Fails if muting changes only the item clicked, one list, or a count.
  test('mutes every item of the thread in every list at once, with no count moving', async ({
    assert,
  }) => {
    const gate = deferred<HttpResponseLike>()
    const { api, state, urls, muted, mutedUnread } = await loaded({
      [`post ${BASE}/${R1}/mute`]: () => gate.promise,
    })

    const muting = api.mute(state().items[0])

    assert.deepEqual(urls(), [`post ${BASE}/${R1}/mute`])
    assert.deepEqual(muted(), { [R1]: true, [R2]: true, [P]: false })
    assert.deepEqual(mutedUnread(), { [R1]: true, [R2]: true, [P]: false })
    assert.deepEqual(state().counts, counts(3, 3))
    gate.resolve(muteAnswer('mute', counts(3, 3, 10)) as HttpResponseLike)
    await muting
    assert.deepEqual(muted(), { [R1]: true, [R2]: true, [P]: false })
    assert.isNull(state().actionError)
  })

  // Fails if a failed mute leaves the thread muted, or says nothing.
  test('a failure unmutes the thread again and sets actionError', async ({ assert }) => {
    const { api, state, muted, mutedUnread } = await loaded({
      [`post ${BASE}/${R2}/mute`]: failed,
    })

    await api.mute(state().items[1])

    assert.deepEqual(muted(), { [R1]: false, [R2]: false, [P]: false })
    assert.deepEqual(mutedUnread(), { [R1]: false, [R2]: false, [P]: false })
    assert.isNotNull(state().actionError)
  })

  // Fails if unmuting sends the wrong route or leaves an item of the thread muted.
  test('unmutes a muted thread', async ({ assert }) => {
    const { api, state, urls, muted } = await loaded({
      [`post ${BASE}/${R1}/mute`]: muteAnswer('mute', counts(3, 3, 10)),
      [`post ${BASE}/${R2}/unmute`]: muteAnswer('unmute', counts(3, 3, 11)),
    })
    await api.mute(state().items[0])
    await api.unmute(state().items[1])

    assert.deepEqual(urls(), [`post ${BASE}/${R1}/mute`, `post ${BASE}/${R2}/unmute`])
    assert.deepEqual(muted(), { [R1]: false, [R2]: false, [P]: false })
  })

  // Fails if a mute is sent for an item without a thread, or for a thread already in that state.
  test('sends nothing without a thread, or for a thread in the same state', async ({ assert }) => {
    const { api, state, urls } = await loaded()
    await api.mute(state().items[2])
    await api.unmute(state().items[0])
    assert.deepEqual(urls(), [])
  })

  // Fails if a page read before the mute reached the server undoes it when it lands.
  test('a page read before the mute does not undo it; one read after it is the server', async ({
    assert,
  }) => {
    const page = deferred<HttpResponseLike>()
    const { api, state, table, muted } = await loaded({
      [`post ${BASE}/${R1}/mute`]: muteAnswer('mute', counts(3, 3, 10)),
    })
    table[`get ${BASE}`] = () => page.promise

    // A background reload starts, the mute is made and answered, then the
    // page (read before it, `muted: false`) lands.
    const reloading = api.view().reload()
    await api.mute(state().items[0])
    page.resolve(list([reply(R1), reply(R2), item(P, { group: null })], counts(3, 3, 5)))
    await reloading
    assert.deepEqual(muted(), { [R1]: true, [R2]: true, [P]: false })

    // A page read after the mute is the server's word (unmuted elsewhere since).
    table[`get ${BASE}`] = list([reply(R1), reply(R2), item(P, { group: null })], counts(3, 3, 20))
    await api.view().reload()
    assert.deepEqual(muted(), { [R1]: false, [R2]: false, [P]: false })
  })

  // Fails if an item fetched before the mute (an arrival of the thread) comes in unmuted.
  test('an arrival of the thread fetched around the mute takes it', async ({ assert }) => {
    const NEW = '0192f1c0-7a3b-7c1e-9d4f-000000000009'
    const fetched = deferred<HttpResponseLike>()
    const { api, state } = await loaded({
      [`get ${BASE}/${NEW}`]: () => fetched.promise,
      [`post ${BASE}/${R1}/mute`]: muteAnswer('mute', counts(3, 3, 10)),
    })

    const arriving = api.receive({ event: 'arrived', id: NEW, counts: counts(4, 4, 5) })
    await api.mute(state().items[0])
    fetched.resolve(ok({ item: reply(NEW), counts: counts(4, 4) }))
    await arriving

    assert.equal(state().items[0].id, NEW)
    assert.isTrue(state().items[0].muted)
  })

  // Fails if a mute from another tab is dropped (by the relay or the store), or moves a count.
  test('a mute in another tab applies here', async ({ assert }) => {
    const left = await loaded({ [`post ${BASE}/${R1}/mute`]: muteAnswer('mute', counts(3, 3, 10)) })
    const right = await loaded()
    const off = [
      connectCrossTab(left.api, { BroadcastChannel: FakeBroadcastChannel as any }),
      connectCrossTab(right.api, { BroadcastChannel: FakeBroadcastChannel as any }),
    ]

    await left.api.mute(left.state().items[0])
    await tick()

    assert.deepEqual(right.muted(), { [R1]: true, [R2]: true, [P]: false })
    assert.deepEqual(right.mutedUnread(), { [R1]: true, [R2]: true, [P]: false })
    assert.equal(right.state().counts.unread, 3)
    off.forEach((dispose) => dispose())
  })

  // Fails if a failed mute rolls back over a newer mute of the thread (here, one from
  // another tab that the server confirmed).
  test('a failed mute does not undo a newer mute of the thread', async ({ assert }) => {
    const gate = deferred<HttpResponseLike>()
    const { api, state, muted } = await loaded({
      [`post ${BASE}/${R1}/mute`]: () => gate.promise,
    })
    const muting = api.mute(state().items[0])
    await api.receive({
      event: 'changed',
      change: { action: 'mute', ids: [], group: THREAD },
      counts: counts(3, 3, 10),
    })
    gate.resolve(failed)
    await muting

    assert.deepEqual(muted(), { [R1]: true, [R2]: true, [P]: false })
    assert.isNotNull(state().actionError)
  })

  // Fails if a mute or an unmute in flight does not mark the item clicked in
  // pendingChanges, or the mark outlives the answer (success or failure).
  test('pendingChanges names the item of a mute or unmute in flight, until it settles', async ({
    assert,
  }) => {
    const muting = deferred<HttpResponseLike>()
    const unmuting = deferred<HttpResponseLike>()
    const { api, state } = await loaded({
      [`post ${BASE}/${R1}/mute`]: () => muting.promise,
      [`post ${BASE}/${R2}/unmute`]: () => unmuting.promise,
    })
    const mute = api.mute(state().items[0])
    assert.deepEqual(state().pendingChanges, { [R1]: 'mute' })
    muting.resolve(muteAnswer('mute', counts(3, 3, 10)))
    await mute
    assert.deepEqual(state().pendingChanges, {})

    const unmute = api.unmute(state().items[1])
    assert.deepEqual(state().pendingChanges, { [R2]: 'unmute' })
    unmuting.resolve(failed)
    await unmute
    assert.isNotNull(state().actionError)
    assert.deepEqual(state().pendingChanges, {})
  })
})

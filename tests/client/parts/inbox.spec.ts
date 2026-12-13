import { test } from '@japa/runner'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import { counts } from '../../../src/client/parts/counts.ts'
import { InboxHttp } from '../../../src/client/core/http.ts'
import { createInboxCounts } from '../../../src/client/core/inbox_counts.ts'
import { createInboxItems } from '../../../src/client/core/inbox_items.ts'
import { createInboxList } from '../../../src/client/core/inbox_list.ts'
import type { HttpResponseLike } from '../../../src/client/core/inertia.ts'
import { allParts } from '../../../src/client/parts/all.ts'
import { inbox } from '../../../src/client/parts/inbox.ts'
import { item } from '../../../src/client/parts/item.ts'
import { realtime } from '../../../src/client/parts/realtime.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings } from '../helpers.ts'
import {
  BASE,
  ID1,
  ID2,
  counts as countsOf,
  item as itemOf,
  ok,
  prop,
  tick,
} from '../inbox_setup.ts'
import { CHANNEL, boot } from './boot.ts'

function listBindings() {
  const bindings = fakeBindings()
  bindings.respond((req) => {
    if (req.method === 'get' && req.url === BASE) {
      return ok({ items: [itemOf(ID2)], nextCursor: null, counts: countsOf(1, 1) })
    }
    if (req.method === 'get' && req.url === `${BASE}/${ID1}`) return ok({ item: itemOf(ID1) })
    if (req.url === `${BASE}/counts`) return ok({ counts: countsOf(1, 1) })
    return { status: 404, headers: {}, data: {} }
  })
  return bindings
}

const ids = (client: {
  inbox?: { view(): { store: { getSnapshot(): { items: Array<{ id: string }> } } } }
}) =>
  client
    .inbox!.view()
    .store.getSnapshot()
    .items.map((i) => i.id)

test.group('inbox part', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('needs counts and item', ({ assert }) => {
    assert.throws(
      () => initNotifications(fakeBindings(), { parts: [counts(), inbox()] }),
      `[adonis-inertia-notifications] the "inbox" part needs "item": add item() from 'adonis-inertia-notifications/client/item'`
    )
  })

  test('the lists, over the same counts and item', async ({ assert }) => {
    const bindings = listBindings()
    const { client } = boot([counts(), item(), inbox()], bindings)
    bindings.emitPage({ inbox: prop({ counts: countsOf(1, 1) }) })
    await client.inbox!.view().load()
    assert.deepEqual(ids(client), [ID2])
    assert.strictEqual(client.inbox!.store, client.counts!.store)
  })

  // A page loaded later registers the inbox while realtime is already live.
  test('added with use() while realtime is live: it loads, takes the next message, and the channel is subscribed once', async ({
    assert,
  }) => {
    const bindings = listBindings()
    const adapter = fakeAdapter()
    const { client } = boot([counts(), item(), realtime(adapter)], bindings)
    bindings.emitPage({ inbox: prop({ channel: CHANNEL, counts: countsOf(1, 1) }) })
    await tick()
    assert.isTrue(client.counts!.store.getSnapshot().ready)
    assert.isUndefined(client.inbox)

    client.use(inbox())
    assert.isDefined(client.inbox)
    await client.inbox!.view().load()
    assert.deepEqual(ids(client), [ID2])

    adapter.emit(CHANNEL, { event: 'arrived', id: ID1, counts: countsOf(2, 2, 5) })
    await tick()
    await tick()
    assert.deepEqual(ids(client), [ID1, ID2])
    assert.deepEqual(adapter.log, [`+${CHANNEL}`])

    // Registered once: a second use() is ignored.
    client.use(inbox())
    assert.deepEqual(adapter.log, [`+${CHANNEL}`])
  })

  test('a late inbox knows the page was seen: a hydrating prime does not wait for another page', async ({
    assert,
  }) => {
    const bindings = listBindings()
    const { client } = boot([counts(), item()], bindings)
    bindings.emitPage({ inbox: prop({ counts: countsOf(1, 1), revision: 'r1' }) })
    client.use(inbox())
    client
      .inbox!.view()
      .prime({ items: [itemOf(ID2)], nextCursor: null, revision: 'r0' }, { hydrating: true })
    await tick(5)
    // A list mounted after the first page event reads its primed rows again.
    assert.include(
      bindings.requests.map((r) => `${r.method} ${r.url}`),
      `get ${BASE}`
    )
  })
})

test.group('inbox part | destroy', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  /** Whether the promise settled within a few macrotasks. */
  async function settles(promise: Promise<unknown>) {
    let done = false
    void promise.then(
      () => (done = true),
      () => (done = true)
    )
    await tick(5)
    return done
  }

  test('a load waiting for the first page settles on client.destroy()', async ({ assert }) => {
    const { client } = boot([counts(), item(), inbox()], listBindings())
    const loading = client.inbox!.view().load()
    client.destroy()
    assert.isTrue(await settles(loading))
  })

  test('a client of every part destroyed mid-load leaves no load pending', async ({ assert }) => {
    const { client } = boot([...allParts({ crossTab: false }), inbox()], listBindings())
    const loads = [client.inbox!.view().load(), client.inbox!.view('other').load()]
    client.destroy()
    assert.isTrue(await settles(Promise.all(loads)))
  })

  // The inbox part stopped on its own (a rollback), the counts still running.
  test('a list stopped alone ignores the answer it was waiting for, and loads no more', async ({
    assert,
  }) => {
    const bindings = fakeBindings()
    let answer: (res: HttpResponseLike) => void = () => {}
    bindings.respond(() => new Promise((resolve) => (answer = resolve)))
    const http = new InboxHttp(bindings, { baseUrl: () => BASE, uid: () => null })
    const c = createInboxCounts(http)
    const i = createInboxItems(c, http)
    const list = createInboxList(c, i, http)
    c.api.hydrate(prop({ counts: countsOf(1, 1) }))
    const loading = list.api.view().load()
    assert.lengthOf(bindings.requests, 1)

    list.destroy()
    answer(ok({ items: [itemOf(ID2)], nextCursor: null, counts: countsOf(1, 1) }))
    await loading
    assert.deepEqual(list.api.view().store.getSnapshot().items, [])

    await list.api.view().load()
    assert.lengthOf(bindings.requests, 1)
    // Let go of the item: another list may take it.
    assert.doesNotThrow(() => createInboxList(c, i, http))
    c.api.destroy()
  })
})

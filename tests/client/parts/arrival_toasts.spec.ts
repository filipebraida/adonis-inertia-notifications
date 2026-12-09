import { test } from '@japa/runner'

import { openPanel } from '../../../src/client/core/arrival_toasts.ts'
import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import type { NotificationsPart } from '../../../src/client/core/parts.ts'
import { arrivalToasts } from '../../../src/client/parts/arrival_toasts.ts'
import { counts } from '../../../src/client/parts/counts.ts'
import { inbox } from '../../../src/client/parts/inbox.ts'
import { item } from '../../../src/client/parts/item.ts'
import { realtime } from '../../../src/client/parts/realtime.ts'
import { toasts } from '../../../src/client/parts/toasts.ts'
import type { HttpResponseLike } from '../../../src/client/core/inertia.ts'
import type { InboxItem } from '../../../src/wire.ts'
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
import { CHANNEL, boot, shownToasts } from './boot.ts'

/** A client of `parts` plus realtime, whose arriving item is `over` applied to the fixture. */
async function arrive(parts: NotificationsPart[], over: Partial<InboxItem> = {}) {
  const bindings = fakeBindings()
  let current = itemOf(ID1, over)
  bindings.respond((req) => {
    if (req.method === 'get' && req.url === `${BASE}/${ID1}`) return ok({ item: current })
    if (req.method === 'get' && req.url === BASE) {
      return ok({ items: [current], nextCursor: null, counts: countsOf(1, 1) })
    }
    return { status: 404, headers: {}, data: {} }
  })
  const adapter = fakeAdapter()
  const { client } = boot([...parts, realtime(adapter)], bindings)
  bindings.emitPage({ inbox: prop({ channel: CHANNEL }) })
  await tick()
  let at = 1
  const send = async (next: Partial<InboxItem> = {}) => {
    current = itemOf(ID1, { ...over, ...next })
    adapter.emit(CHANNEL, { event: 'arrived', id: ID1, counts: countsOf(1, 1, at++) })
    await tick()
    await tick()
  }
  return { client, send, shown: () => shownToasts(client) }
}

/**
 * Every part, a loaded list, and an arrival whose toast shows. `read` is the
 * server's answer to marking it read, held until the test releases it.
 */
async function arrivalOverList() {
  const bindings = fakeBindings()
  let answer: (response: HttpResponseLike) => void = () => {}
  bindings.respond((req) => {
    if (req.method === 'get' && req.url === BASE) {
      return ok({ items: [itemOf(ID2)], nextCursor: null, counts: countsOf(1, 1) })
    }
    if (req.method === 'get' && req.url === `${BASE}/${ID1}`) {
      return ok({ item: itemOf(ID1, { toast: 'info', actions: [] }) })
    }
    if (req.method === 'post' && req.url === `${BASE}/${ID1}/read`) {
      return new Promise<HttpResponseLike>((resolve) => (answer = resolve))
    }
    return { status: 404, headers: {}, data: {} }
  })
  const adapter = fakeAdapter()
  const { client } = boot(
    [toasts(), counts(), item(), inbox(), realtime(adapter), arrivalToasts()],
    bindings
  )
  bindings.emitPage({ inbox: prop({ channel: CHANNEL, counts: countsOf(1, 1) }) })
  await client.inbox!.view().load()
  adapter.emit(CHANNEL, { event: 'arrived', id: ID1, counts: countsOf(2, 2, 1) })
  await tick()
  await tick()
  const unread = () => client.counts!.store.getSnapshot().counts.unread
  const readAt = () =>
    client
      .inbox!.view()
      .store.getSnapshot()
      .items.find((i) => i.id === ID1)?.readAt
  return { client, unread, readAt, answer: (response: HttpResponseLike) => answer(response) }
}

test.group('arrivalToasts part', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('needs toasts, counts and item', ({ assert }) => {
    assert.throws(
      () => initNotifications(fakeBindings(), { parts: [counts(), item(), arrivalToasts()] }),
      `[adonis-inertia-notifications] the "arrivalToasts" part needs "toasts": add toasts() from 'adonis-inertia-notifications/client/toasts'`
    )
  })

  test("'requested' by default: an item that asked for a toast shows one, without the inbox part", async ({
    assert,
  }) => {
    const { client, send, shown } = await arrive([toasts(), counts(), item(), arrivalToasts()], {
      toast: 'success',
    })
    assert.isUndefined(client.inbox)
    await send()
    assert.deepEqual(shown(), ['Invoice 42 paid'])
    await send({ toast: null })
    client.toast!.dismiss()
    await send({ toast: null })
    assert.deepEqual(shown(), [])
  })

  test("mode 'all' and 'none', and configure() changes it", async ({ assert }) => {
    const { client, send, shown } = await arrive(
      [toasts(), counts(), item(), arrivalToasts({ mode: 'all' })],
      { toast: null }
    )
    await send()
    assert.lengthOf(shown(), 1)
    client.configure({ arrivalToasts: 'none' })
    client.toast!.dismiss()
    await send({ toast: 'error' })
    assert.lengthOf(shown(), 0)
  })

  test('an open panel holds them back, whichever api it was opened with', async ({ assert }) => {
    const { client, send, shown } = await arrive(
      [toasts(), counts(), item(), inbox(), arrivalToasts()],
      { toast: 'success' }
    )
    await send()
    assert.lengthOf(shown(), 1)
    // The center opens its panel with the composed inbox.
    const release = openPanel(client.inbox!)
    assert.lengthOf(shown(), 0)
    await send({ title: 'While open' })
    assert.lengthOf(shown(), 0)
    release()
    await send({ title: 'Closed' })
    assert.deepEqual(shown(), ['Closed'])
  })

  test('destroy stops them', async ({ assert }) => {
    const { client, send, shown } = await arrive([toasts(), counts(), item(), arrivalToasts()], {
      toast: 'success',
    })
    client.destroy()
    await send()
    assert.deepEqual(shown(), [])
  })

  // Fails if the toast's read reaches the badge and the list row at different times.
  test("the toast's action marks the item read on the badge and in the list at once", async ({
    assert,
  }) => {
    const { client, unread, readAt, answer } = await arrivalOverList()
    assert.deepEqual(shownToasts(client), ['Invoice 42 paid'])
    assert.equal(unread(), 2)
    assert.isNull(readAt())

    client.toast!.runAction(ID1, 0)
    assert.equal(unread(), 1)
    assert.isString(readAt())

    answer(ok({ change: { action: 'read', ids: [ID1] }, counts: countsOf(1, 1, 2) }))
    await tick()
    assert.equal(unread(), 1)
    assert.isString(readAt())
  })

  // Fails if a refused read leaves the badge or the row marked read.
  test('a read the server refuses puts the badge and the row back', async ({ assert }) => {
    const { client, unread, readAt, answer } = await arrivalOverList()
    client.toast!.runAction(ID1, 0)
    assert.equal(unread(), 1)
    assert.isString(readAt())

    answer({ status: 500, headers: {}, data: {} })
    await tick()
    await tick()
    assert.equal(unread(), 2)
    assert.isNull(readAt())
  })
})

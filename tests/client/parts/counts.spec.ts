import { test } from '@japa/runner'

import { getNotificationsClient } from '../../../src/client/core/init.ts'
import { arrivalToasts } from '../../../src/client/parts/arrival_toasts.ts'
import { counts } from '../../../src/client/parts/counts.ts'
import { item } from '../../../src/client/parts/item.ts'
import { toasts } from '../../../src/client/parts/toasts.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ID1, counts as countsOf, item as itemOf, ok, prop, tick } from '../inbox_setup.ts'
import { boot, routedBindings, shownToasts } from './boot.ts'

test.group('counts part', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('alone, the shared prop of each page feeds the counts', ({ assert }) => {
    const { client, bindings } = boot([counts()])
    assert.isUndefined(client.item)
    assert.isUndefined(client.inbox)
    assert.isUndefined(client.toast)
    const state = () => client.counts!.store.getSnapshot()
    assert.isFalse(state().ready)

    bindings.emitPage({ inbox: prop({ counts: countsOf(3, 2), revision: 'r1' }) })
    assert.isTrue(state().ready)
    assert.deepEqual(state().counts, countsOf(3, 2))
    assert.equal(state().url, BASE)

    bindings.emitPage({ other: 1 })
    assert.isTrue(state().ready)

    bindings.emitPage({ inbox: null })
    assert.isFalse(state().ready)
    assert.isTrue(state().signedOut)
  })

  test('sharedProp renames the prop', ({ assert }) => {
    const { client, bindings } = boot([counts({ sharedProp: 'bell' })])
    bindings.emitPage({ inbox: prop({ counts: countsOf(9, 9) }) })
    assert.isFalse(client.counts!.store.getSnapshot().ready)
    bindings.emitPage({ bell: prop({ counts: countsOf(1, 1) }) })
    assert.deepEqual(client.counts!.store.getSnapshot().counts, countsOf(1, 1))
  })

  test('the source of a page reaches the store; the same prop object seen again changes nothing', async ({
    assert,
  }) => {
    const { client, bindings } = boot([counts()])
    const state = () => client.counts!.store.getSnapshot()
    bindings.emitPage({ inbox: prop({ counts: countsOf(3, 3) }) })
    bindings.emitPage({ inbox: prop({ counts: countsOf(9, 9) }) }, 'client')
    assert.deepEqual(state().counts, countsOf(3, 3))
    bindings.emitPage({ inbox: prop({ counts: countsOf(9, 9) }) }, 'history')
    await tick()
    assert.deepEqual(state().counts, countsOf(7, 7))

    // `router.push()` hands the same object again: the counts confirmed since stay.
    const shared = prop({ counts: countsOf(2, 2) })
    bindings.emitPage({ inbox: shared })
    await client.counts!.refresh({ list: false })
    assert.deepEqual(state().counts, countsOf(7, 7))
    bindings.emitPage({ inbox: shared })
    assert.deepEqual(state().counts, countsOf(7, 7))
  })

  test('a request timeout that cannot work throws at init', ({ assert }) => {
    for (const requestTimeout of [0, -1, Number.NaN, 2 ** 31]) {
      assert.throws(() => boot([counts({ requestTimeout })]), RangeError)
    }
    assert.isNull(getNotificationsClient())
  })

  test('requestTimeout bounds the requests', async ({ assert }) => {
    const bindings = fakeBindings()
    bindings.respond(() => new Promise(() => {}))
    const { client } = boot([counts({ requestTimeout: 20 })], bindings)
    bindings.emitPage({ inbox: prop() })
    await client.counts!.refresh({ list: false })
    // A refresh that timed out is silent.
    assert.equal(bindings.requests.length, 1)
  })

  test('a refresh answered 401 signs the counts out', async ({ assert }) => {
    const bindings = fakeBindings()
    bindings.respond(() => ({ status: 401, headers: {}, data: {} }))
    const { client } = boot([counts()], bindings)
    bindings.emitPage({ inbox: prop({ counts: countsOf(1, 1) }) })
    await client.counts!.refresh({ list: false })
    assert.isTrue(client.counts!.store.getSnapshot().signedOut)
  })

  test('destroy releases the page listener', ({ assert }) => {
    const bindings = routedBindings()
    const { client } = boot([counts()], bindings)
    assert.isAbove(bindings.listenerCount(), 0)
    client.destroy()
    assert.equal(bindings.listenerCount(), 0)
  })

  // Signing out with only the bell and its toasts: no part that is absent is reached.
  test('logout with toasts, counts, item and arrival toasts: the badge goes to zero and arrivals stop toasting', async ({
    assert,
  }) => {
    const bindings = fakeBindings()
    bindings.respond((req) => {
      if (req.url === `${BASE}/${ID1}`) return ok({ item: itemOf(ID1, { toast: 'success' }) })
      return { status: 404, headers: {}, data: {} }
    })
    const { client } = boot([toasts(), counts(), item(), arrivalToasts()], bindings)
    bindings.emitPage({ inbox: prop({ counts: countsOf(4, 4) }) })
    assert.equal(client.counts!.store.getSnapshot().counts.unread, 4)

    // Signed in, an arrival toasts.
    await client.counts!.receive({ event: 'arrived', id: ID1, counts: countsOf(5, 5) })
    await tick()
    assert.lengthOf(shownToasts(client), 1)
    client.toast!.dismiss()
    await tick(250)

    bindings.emitPage({ inbox: null })
    assert.equal(client.counts!.store.getSnapshot().counts.unread, 0)
    assert.isTrue(client.counts!.store.getSnapshot().signedOut)

    await client.counts!.receive({ event: 'arrived', id: ID1, counts: countsOf(1, 1) })
    await tick()
    assert.deepEqual(shownToasts(client), [])
  })
})

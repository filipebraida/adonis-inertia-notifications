import { test } from '@japa/runner'

import { openPanel } from '../../../src/client/core/arrival_toasts.ts'
import { claimActionErrors } from '../../../src/client/core/action_error_toasts.ts'
import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import { InboxHttp } from '../../../src/client/core/http.ts'
import { createInboxCounts } from '../../../src/client/core/inbox_counts.ts'
import { createInboxItems } from '../../../src/client/core/inbox_items.ts'
import { createInboxList } from '../../../src/client/core/inbox_list.ts'
import { counts } from '../../../src/client/parts/counts.ts'
import { item } from '../../../src/client/parts/item.ts'
import { toasts } from '../../../src/client/parts/toasts.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ID1, counts as countsOf, ok, prop } from '../inbox_setup.ts'
import { boot, routedBindings, shownToasts } from './boot.ts'

/** A client whose every action fails with a 500. */
function failing(withToasts: boolean) {
  const bindings = fakeBindings()
  bindings.respond((req) => {
    if (req.method === 'get') return ok({ counts: countsOf(1, 1) })
    return { status: 500, headers: {}, data: {} }
  })
  const parts = withToasts ? [toasts(), counts(), item()] : [counts(), item()]
  const { client } = boot(parts, bindings)
  bindings.emitPage({ inbox: prop({ counts: countsOf(1, 1) }) })
  return client
}

test.group('item part', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('needs counts', ({ assert }) => {
    assert.throws(
      () => initNotifications(fakeBindings(), { parts: [item()] }),
      `[adonis-inertia-notifications] the "item" part needs "counts": add counts() from 'adonis-inertia-notifications/client/counts'`
    )
  })

  test('without a list, an action reaches the server and its answer moves the counts', async ({
    assert,
  }) => {
    const bindings = routedBindings()
    const { client } = boot([counts(), item()], bindings)
    assert.isUndefined(client.inbox)
    bindings.emitPage({ inbox: prop({ counts: countsOf(3, 3) }) })
    await client.item!.read(ID1)
    assert.include(
      bindings.requests.map((r) => `${r.method} ${r.url}`),
      `post ${BASE}/${ID1}/read`
    )
    assert.deepEqual(client.counts!.store.getSnapshot().counts, countsOf(0, 0))
  })

  test('a failed action toasts when the toasts part is there', async ({ assert }) => {
    const client = failing(true)
    await client.item!.read(ID1)
    assert.isNotNull(client.counts!.store.getSnapshot().actionError)
    assert.deepEqual(shownToasts(client), ['The notification could not be updated.'])
  })

  test('without the toasts part a failed action only sets actionError', async ({ assert }) => {
    const client = failing(false)
    await client.item!.read(ID1)
    assert.isNotNull(client.counts!.store.getSnapshot().actionError)
  })

  test('a claim through the counts or the panel through any api holds for the item part', async ({
    assert,
  }) => {
    const client = failing(true)
    const release = claimActionErrors(client.counts!)
    await client.item!.read(ID1)
    assert.deepEqual(shownToasts(client), [])
    release()
    const closePanel = openPanel(client.counts!)
    assert.isTrue(client.counts!.store.getSnapshot().panelOpen)
    closePanel()
    assert.isFalse(client.counts!.store.getSnapshot().panelOpen)
  })
})

test.group('item part | one list', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('a second list attached to the same item throws', ({ assert }) => {
    const http = new InboxHttp(fakeBindings(), { baseUrl: () => BASE, uid: () => null })
    const c = createInboxCounts(http)
    const i = createInboxItems(c, http)
    createInboxList(c, i, http)
    assert.throws(
      () => createInboxList(c, i, http),
      '[adonis-inertia-notifications] this item store already has a list: one inbox part per client'
    )
    c.api.destroy()
  })
})

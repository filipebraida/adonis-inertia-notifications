import { test } from '@japa/runner'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import { counts } from '../../../src/client/parts/counts.ts'
import { item } from '../../../src/client/parts/item.ts'
import { push } from '../../../src/client/parts/push.ts'
import { fakeBindings } from '../helpers.ts'
import { prop } from '../inbox_setup.ts'
import { boot } from './boot.ts'

const settings = {
  publicKey: 'key',
  worker: '/_notifications/push/sw.js?v=1',
  subscribed: false,
  owner: 'owner-1',
}

test.group('push part', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('needs counts and item', ({ assert }) => {
    assert.throws(
      () => initNotifications(fakeBindings(), { parts: [counts(), push()] }),
      /the "push" part needs "item"/
    )
  })

  test('the push settings of each page reach the store, after the counts', ({ assert }) => {
    const bindings = fakeBindings()
    const { client } = boot([counts(), item(), push()], bindings)
    assert.isFalse(client.push!.getSnapshot().available)
    bindings.emitPage({ inbox: prop({ push: settings as never }) })
    assert.isTrue(client.counts!.store.getSnapshot().ready)
    assert.isTrue(client.push!.getSnapshot().available)
  })

  test('a push part added later takes the current page', ({ assert }) => {
    const bindings = fakeBindings()
    const { client } = boot([counts(), item()], bindings)
    bindings.emitPage({ inbox: prop({ push: settings as never }) })
    client.use(push())
    assert.isTrue(client.push!.getSnapshot().available)
  })
})

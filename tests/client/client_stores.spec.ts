import { test } from '@japa/runner'

import {
  MISSING_INIT,
  resolveClientStores,
  type ClientStores,
} from '../../src/client/core/client_stores.ts'
import { getNotificationsClient, initNotifications } from '../../src/client/core/init.ts'
import { fakeBindings } from './helpers.ts'

function withoutWindow<T>(fn: () => T): T {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')!
  Reflect.deleteProperty(globalThis, 'window')
  try {
    return fn()
  } finally {
    Object.defineProperty(globalThis, 'window', descriptor)
  }
}

test.group('resolveClientStores', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('the message is the one apps see today', ({ assert }) => {
    assert.equal(
      MISSING_INIT,
      '[adonis-inertia-notifications] call initNotifications() before createInertiaApp'
    )
  })

  test('the active client wins over a held one', ({ assert }) => {
    const first = initNotifications(fakeBindings(), { crossTab: false })
    first.destroy()
    const second = initNotifications(fakeBindings(), { crossTab: false })
    assert.strictEqual(resolveClientStores(first), second)
    assert.strictEqual(resolveClientStores(null), second)
  })

  test('a held client is kept after destroy()', ({ assert }) => {
    const client = initNotifications(fakeBindings(), { crossTab: false })
    const held = resolveClientStores(null)
    client.destroy()
    assert.strictEqual(resolveClientStores(held), client)
  })

  test('throws in a browser without a client', ({ assert }) => {
    assert.throws(() => resolveClientStores(null), MISSING_INIT)
  })

  test('inert stores on a server without a client, the same ones each time', ({ assert }) => {
    const [a, b] = withoutWindow(() => [resolveClientStores(null), resolveClientStores(null)])
    assert.strictEqual(a, b)
    const stores: ClientStores = a
    assert.isFalse(stores.inbox.store.getServerSnapshot().ready)
    assert.deepEqual(stores.toast.store.getServerSnapshot().toasts, [])
    // Nothing is ever sent through them.
    stores.bindings.visit('/x', {})
    assert.isNull(getNotificationsClient())
  })
})

import { test } from '@japa/runner'

import {
  MISSING_INIT,
  resolveClientStores,
  type ClientStores,
} from '../../src/client/core/client_stores.ts'
import {
  activeClient,
  getNotificationsClient,
  initNotifications,
} from '../../src/client/core/init.ts'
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

  // Fails if a component layer cannot tell that destroy() and a new
  // initNotifications() (hot reload) replaced the client it reads.
  test('activeClient: the active client, and a signal when it changes', ({ assert }) => {
    assert.isNull(activeClient.getSnapshot())
    let calls = 0
    const stop = activeClient.subscribe(() => calls++)
    const first = initNotifications(fakeBindings(), { crossTab: false })
    assert.strictEqual(activeClient.getSnapshot(), first)
    assert.equal(calls, 1)
    // A repeated call returns the same client: no change.
    initNotifications(fakeBindings(), { crossTab: false })
    assert.equal(calls, 1)
    first.destroy()
    assert.isNull(activeClient.getSnapshot())
    assert.equal(calls, 2)
    first.destroy()
    assert.equal(calls, 2)
    const second = initNotifications(fakeBindings(), { crossTab: false })
    assert.strictEqual(activeClient.getSnapshot(), second)
    assert.equal(calls, 3)
    stop()
    second.destroy()
    assert.equal(calls, 3)
  })

  // Fails if a server render could see a browser's client through the signal.
  test('activeClient on the server: always null', ({ assert }) => {
    initNotifications(fakeBindings(), { crossTab: false })
    assert.isNull(activeClient.getServerSnapshot())
  })
})

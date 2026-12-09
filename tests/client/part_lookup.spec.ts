import { test } from '@japa/runner'

import { activeClient, getNotificationsClient } from '../../src/client/core/active_client.ts'
import { initNotifications } from '../../src/client/core/init.ts'
import { inertInbox } from '../../src/client/core/inert/inbox.ts'
import { inertToasts } from '../../src/client/core/inert/toasts.ts'
import {
  MISSING_INIT,
  missingPart,
  useBindings,
  usePart,
} from '../../src/client/core/part_lookup.ts'
import { toasts } from '../../src/client/parts/toasts.ts'
import { fakeBindings, initAll } from './helpers.ts'

function withoutWindow<T>(fn: () => T): T {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')!
  Reflect.deleteProperty(globalThis, 'window')
  try {
    return fn()
  } finally {
    Object.defineProperty(globalThis, 'window', descriptor)
  }
}

test.group('usePart', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('the message is the one apps see today', ({ assert }) => {
    assert.equal(
      MISSING_INIT,
      '[adonis-inertia-notifications] call initNotifications() before createInertiaApp'
    )
  })

  test('throws MISSING_INIT in a browser without a client', ({ assert }) => {
    assert.throws(() => usePart('toasts', null, 'Toaster', inertToasts), MISSING_INIT)
    assert.throws(() => useBindings(null), MISSING_INIT)
  })

  test('a client without the part: the message names the part and its entry', ({ assert }) => {
    initNotifications(fakeBindings(), { parts: [toasts()] })
    assert.throws(
      () => usePart('inbox', null, 'NotificationCenter', inertInbox),
      `[adonis-inertia-notifications] NotificationCenter needs the "inbox" part: add inbox() from 'adonis-inertia-notifications/client/inbox'`
    )
    // The part it has is there.
    assert.strictEqual(
      usePart('toasts', null, 'Toaster', inertToasts),
      getNotificationsClient()!.toast
    )
  })

  test('a hyphenated entry in the message', ({ assert }) => {
    assert.equal(
      missingPart('NotificationCenter', 'arrivalToasts'),
      `[adonis-inertia-notifications] NotificationCenter needs the "arrivalToasts" part: add arrivalToasts() from 'adonis-inertia-notifications/client/arrival-toasts'`
    )
    assert.equal(
      missingPart('useNotifications()', 'crossTab'),
      `[adonis-inertia-notifications] useNotifications() needs the "crossTab" part: add crossTab() from 'adonis-inertia-notifications/client/cross-tab'`
    )
  })

  test('without a component name, the message still reads', ({ assert }) => {
    initNotifications(fakeBindings(), { parts: [toasts()] })
    assert.throws(
      () => usePart('push', null, undefined, () => assert.fail('no inert in a browser')),
      `[adonis-inertia-notifications] A component needs the "push" part: add push() from 'adonis-inertia-notifications/client/push'`
    )
  })

  test('the active client wins over a held part', ({ assert }) => {
    const first = initAll(fakeBindings(), { crossTab: false })
    const held = first.inbox
    first.destroy()
    const second = initAll(fakeBindings(), { crossTab: false })
    assert.strictEqual(usePart('inbox', held, 'NotificationCenter', inertInbox), second.inbox)
    assert.strictEqual(useBindings(first.bindings), second.bindings)
  })

  test('a held part is kept after destroy()', ({ assert }) => {
    const client = initAll(fakeBindings(), { crossTab: false })
    const held = usePart('toasts', null, 'Toaster', inertToasts)
    const bindings = useBindings(null)
    client.destroy()
    assert.strictEqual(usePart('toasts', held, 'Toaster', inertToasts), client.toast)
    assert.strictEqual(useBindings(bindings), client.bindings)
  })

  test('on a server without a client: an inert part, the same one each time', ({ assert }) => {
    const [a, b] = withoutWindow(() => [
      usePart('toasts', null, 'Toaster', inertToasts),
      usePart('toasts', null, 'Toaster', inertToasts),
    ])
    assert.strictEqual(a, b)
    assert.deepEqual(a.store.getServerSnapshot().toasts, [])
    const inbox = withoutWindow(() => usePart('inbox', null, 'NotificationCenter', inertInbox))
    assert.isFalse(inbox.store.getServerSnapshot().ready)
    // Nothing is ever sent through the detached bindings.
    const bindings = withoutWindow(() => useBindings(null))
    bindings.visit('/x', {})
    assert.isNull(getNotificationsClient())
  })

  test('on a server, a client without the part also falls back to the inert one', ({ assert }) => {
    initNotifications(fakeBindings(), { parts: [toasts()] })
    const inbox = withoutWindow(() => usePart('inbox', null, 'NotificationCenter', inertInbox))
    assert.strictEqual(inbox, inertInbox())
  })

  // Fails if a component layer cannot tell that destroy() and a new
  // initNotifications() (hot reload) replaced the client it reads.
  test('activeClient: the active client, and a signal when it changes', ({ assert }) => {
    assert.isNull(activeClient.getSnapshot())
    let calls = 0
    const stop = activeClient.subscribe(() => calls++)
    const first = initAll(fakeBindings(), { crossTab: false })
    assert.strictEqual(activeClient.getSnapshot(), first)
    assert.equal(calls, 1)
    // A repeated call returns the same client: no change.
    initAll(fakeBindings(), { crossTab: false })
    assert.equal(calls, 1)
    first.destroy()
    assert.isNull(activeClient.getSnapshot())
    assert.equal(calls, 2)
    first.destroy()
    assert.equal(calls, 2)
    const second = initAll(fakeBindings(), { crossTab: false })
    assert.strictEqual(activeClient.getSnapshot(), second)
    assert.equal(calls, 3)
    stop()
    second.destroy()
    assert.equal(calls, 3)
  })

  // Fails if a server render could see a browser's client through the signal.
  test('activeClient on the server: always null', ({ assert }) => {
    initAll(fakeBindings(), { crossTab: false })
    assert.isNull(activeClient.getServerSnapshot())
  })
})

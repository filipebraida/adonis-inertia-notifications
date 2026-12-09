import { test } from '@japa/runner'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import { alerts } from '../../../src/client/parts/alerts.ts'
import { counts } from '../../../src/client/parts/counts.ts'
import type { NotificationsPart } from '../../../src/client/core/parts.ts'
import { item } from '../../../src/client/parts/item.ts'
import { push } from '../../../src/client/parts/push.ts'
import { realtime } from '../../../src/client/parts/realtime.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { FakeLockManager } from '../fake_locks.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ID1, counts as countsOf, item as itemOf, ok, prop, tick } from '../inbox_setup.ts'
import { CHANNEL, boot, captureWarnings, routedBindings } from './boot.ts'

test.group('alerts part', (group) => {
  group.each.teardown(() => {
    getNotificationsClient()?.destroy()
    for (const old of document.head.querySelectorAll('title')) old.remove()
  })

  test('needs counts and item', ({ assert }) => {
    assert.throws(
      () => initNotifications(fakeBindings(), { parts: [counts(), alerts()] }),
      /the "alerts" part needs "item"/
    )
  })

  test('turn on at init, change through configure(), and leave with destroy()', ({ assert }) => {
    document.title = 'Dashboard'
    const bindings = routedBindings()
    const { client } = boot([counts(), item(), alerts({ titleCount: true })], bindings)
    bindings.emitPage({ inbox: prop({ counts: countsOf(3, 3) }) })
    assert.equal(document.title, '(3) Dashboard')
    client.configure({ alerts: { titleCount: false } })
    assert.equal(document.title, 'Dashboard')
    client.configure({ alerts: { titleCount: true } })
    assert.equal(document.title, '(3) Dashboard')
    client.destroy()
    assert.equal(document.title, 'Dashboard')
  })

  test('configure() turns them on in a part made without options', ({ assert }) => {
    document.title = 'Dashboard'
    const bindings = routedBindings()
    const { client } = boot([counts(), item(), alerts()], bindings)
    bindings.emitPage({ inbox: prop({ counts: countsOf(2, 2) }) })
    client.configure({ alerts: { titleCount: true } })
    assert.equal(document.title, '(2) Dashboard')
  })

  test('without the part, configure({ alerts }) warns once and changes nothing', ({ assert }) => {
    document.title = 'Dashboard'
    const bindings = routedBindings()
    const { client } = boot([counts(), item()], bindings)
    bindings.emitPage({ inbox: prop({ counts: countsOf(2, 2) }) })
    const { warnings, restore } = captureWarnings()
    try {
      client.configure({ alerts: { titleCount: true } })
      client.configure({ alerts: { titleCount: true } })
    } finally {
      restore()
    }
    assert.deepEqual(warnings, [
      ['[adonis-inertia-notifications] configure(): "alerts" needs the "alerts" part'],
    ])
    assert.equal(document.title, 'Dashboard')
  })

  test('an invalid soundInterval throws at init and leaves nothing attached', ({ assert }) => {
    const bindings = routedBindings()
    assert.throws(
      () => boot([counts(), item(), alerts({ soundInterval: -5 })], bindings),
      RangeError
    )
    assert.equal(bindings.listenerCount(), 0)
    assert.isNull(getNotificationsClient())
  })
})

test.group('alerts part | the push worker', (group) => {
  const originalNotification = globalThis.Notification
  group.each.setup(() => {
    // A hidden tab holding the alerts lock, with notifications allowed.
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    Object.defineProperty(navigator, 'locks', { value: new FakeLockManager(), configurable: true })
    globalThis.Notification = class {
      static permission = 'granted'
      close() {}
    } as unknown as typeof Notification
  })
  group.each.teardown(() => {
    getNotificationsClient()?.destroy()
    delete (document as unknown as Record<string, unknown>).visibilityState
    delete (navigator as unknown as Record<string, unknown>).locks
    globalThis.Notification = originalNotification
  })

  /** Boots `parts` (realtime added), and counts the lookups of push's registration. */
  async function arrival(parts: NotificationsPart[], late: NotificationsPart[] = []) {
    const bindings = fakeBindings()
    bindings.respond((req) => {
      if (req.url === `${BASE}/${ID1}`) return ok({ item: itemOf(ID1) })
      return { status: 404, headers: {}, data: {} }
    })
    const adapter = fakeAdapter()
    const { client } = boot([...parts, realtime(adapter)], bindings)
    for (const part of late) client.use(part)
    const shown: string[] = []
    let lookups = 0
    client.push!.registration = async () => {
      lookups++
      return {
        showNotification: async (title: string) => void shown.push(title),
        getNotifications: async () => [],
      } as never
    }
    bindings.emitPage({ inbox: prop({ channel: CHANNEL }) })
    await tick()
    adapter.emit(CHANNEL, { event: 'arrived', id: ID1, counts: countsOf(1, 1, 1) })
    await tick(5)
    await tick(5)
    return { lookups: () => lookups, shown }
  }

  test('listed before push, alerts still show through its registration', async ({ assert }) => {
    const { lookups, shown } = await arrival([
      counts(),
      item(),
      alerts({ desktopNotifications: true }),
      push(),
    ])
    assert.equal(lookups(), 1)
    assert.deepEqual(shown, ['Invoice 42 paid'])
  })

  test('a push part added later counts too', async ({ assert }) => {
    const { lookups, shown } = await arrival(
      [counts(), item(), alerts({ desktopNotifications: true })],
      [push()]
    )
    assert.equal(lookups(), 1)
    assert.deepEqual(shown, ['Invoice 42 paid'])
  })
})

test.group('alerts part | without push', (group) => {
  const originalNotification = globalThis.Notification
  /** The system notifications shown, and whether each was closed. */
  const notifications: Array<{ title: string; closed: boolean }> = []
  group.each.setup(() => {
    notifications.length = 0
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    Object.defineProperty(navigator, 'locks', { value: new FakeLockManager(), configurable: true })
    globalThis.Notification = class extends EventTarget {
      static permission = 'granted'
      entry: { title: string; closed: boolean }
      constructor(title: string) {
        super()
        this.entry = { title, closed: false }
        notifications.push(this.entry)
      }
      close() {
        this.entry.closed = true
      }
    } as unknown as typeof Notification
  })
  group.each.teardown(() => {
    getNotificationsClient()?.destroy()
    delete (document as unknown as Record<string, unknown>).visibilityState
    delete (navigator as unknown as Record<string, unknown>).locks
    globalThis.Notification = originalNotification
  })

  // A read heard in the very run that told the arrival: the notification
  // must already be tracked, or nothing closes it.
  test('an arrival read in the same run closes its system notification', async ({ assert }) => {
    const bindings = fakeBindings()
    bindings.respond((req) => {
      if (req.url === `${BASE}/${ID1}`) return ok({ item: itemOf(ID1) })
      return { status: 404, headers: {}, data: {} }
    })
    const adapter = fakeAdapter()
    const { client } = boot([counts(), item(), alerts(), realtime(adapter)], bindings)
    bindings.emitPage({ inbox: prop({ channel: CHANNEL }) })
    await tick()
    // Ahead of the alerts' own listener: read elsewhere at once, its message
    // landing in the run that told the arrival.
    client.item!.onArrival((arrived) => {
      adapter.emit(CHANNEL, {
        event: 'changed',
        change: { action: 'read', ids: [arrived.id] },
        counts: countsOf(1, 1, 2),
      })
    })
    client.configure({ alerts: { desktopNotifications: true } })
    await tick()
    adapter.emit(CHANNEL, { event: 'arrived', id: ID1, counts: countsOf(2, 2, 1) })
    await tick(5)
    await tick(5)
    assert.deepEqual(notifications, [{ title: 'Invoice 42 paid', closed: true }])
  })
})

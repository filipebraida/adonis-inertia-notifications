import { test } from '@japa/runner'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import { counts } from '../../../src/client/parts/counts.ts'
import { item } from '../../../src/client/parts/item.ts'
import { realtime } from '../../../src/client/parts/realtime.ts'
import { TRANSMIT_UID_HEADER } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ID1, counts as countsOf, prop, tick } from '../inbox_setup.ts'
import { CHANNEL, boot, routedBindings } from './boot.ts'

const ANNOUNCEMENTS = 'notifications/announcements'
const countsRequests = (bindings: ReturnType<typeof routedBindings>) =>
  bindings.requests.filter((r) => r.url === `${BASE}/counts`).length

test.group('realtime part', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('needs counts', ({ assert }) => {
    assert.throws(
      () => initNotifications(fakeBindings(), { parts: [realtime(fakeAdapter())] }),
      /the "realtime" part needs "counts"/
    )
  })

  test('follows the user channel and refreshes the counts once it is live', async ({ assert }) => {
    const bindings = routedBindings()
    const adapter = fakeAdapter({ manualReady: true })
    const { client } = boot([counts(), realtime(adapter)], bindings)
    bindings.emitPage({ inbox: prop({ channel: CHANNEL, revision: 'r1' }) })
    assert.deepEqual(adapter.log, [`+${CHANNEL}`])
    await tick()
    assert.lengthOf(bindings.requests, 0)
    adapter.ready(CHANNEL)
    await tick()
    assert.deepEqual(client.counts!.store.getSnapshot().counts, countsOf(7, 7))

    adapter.emit(CHANNEL, {
      event: 'changed',
      change: { action: 'read', ids: [ID1] },
      counts: countsOf(42, 42),
    })
    await tick()
    assert.deepEqual(client.counts!.store.getSnapshot().counts, countsOf(42, 42))
  })

  test('announcement channels are left to the announcements part', async ({ assert }) => {
    const bindings = routedBindings()
    const adapter = fakeAdapter()
    boot([counts(), item(), realtime(adapter)], bindings)
    bindings.emitPage({
      inbox: prop({ channel: CHANNEL, announcements: { channels: [ANNOUNCEMENTS], spread: 0 } }),
    })
    await tick()
    assert.deepEqual(adapter.log, [`+${CHANNEL}`])
  })

  test('requests carry the realtime uid', async ({ assert }) => {
    const bindings = routedBindings()
    const { client } = boot([counts(), item(), realtime(fakeAdapter())], bindings)
    bindings.emitPage({ inbox: prop() })
    await client.item!.read(ID1)
    const req = bindings.requests.find((r) => r.url === `${BASE}/${ID1}/read`)!
    assert.equal(req.headers[TRANSMIT_UID_HEADER], 'uid-1')
  })

  test('without an adapter it only polls, and requests carry no uid', async ({ assert }) => {
    const bindings = routedBindings()
    const { client } = boot([counts(), item(), realtime(false, { poll: 10 })], bindings)
    bindings.emitPage({ inbox: prop({ channel: CHANNEL }) })
    await tick(35)
    assert.isAtLeast(countsRequests(bindings), 2)
    await client.item!.read(ID1)
    const req = bindings.requests.find((r) => r.url === `${BASE}/${ID1}/read`)!
    assert.notProperty(req.headers, TRANSMIT_UID_HEADER)
  })

  test('the counts are polled while realtime is down (fallbackPoll)', async ({ assert }) => {
    const bindings = routedBindings()
    const adapter = fakeAdapter()
    boot([counts(), realtime(adapter, { fallbackPoll: 20 })], bindings)
    bindings.emitPage({ inbox: prop({ channel: CHANNEL }) })
    await tick(5)
    const base = countsRequests(bindings)
    adapter.status(false)
    await tick(70)
    assert.isAtLeast(countsRequests(bindings) - base, 2)
    adapter.status(true)
    await tick(5)
    const up = countsRequests(bindings)
    await tick(60)
    assert.equal(countsRequests(bindings), up)
  })

  test('a broken poll or fallbackPoll throws at init and leaves nothing attached', ({ assert }) => {
    const bindings = routedBindings()
    assert.throws(() => boot([counts(), realtime(null, { poll: -1 })], bindings), RangeError)
    assert.throws(
      () => boot([counts(), realtime(fakeAdapter(), { fallbackPoll: Number.NaN })], bindings),
      RangeError
    )
    assert.equal(bindings.listenerCount(), 0)
    assert.isNull(getNotificationsClient())
  })

  test('destroy unsubscribes and stops polling', async ({ assert }) => {
    const bindings = routedBindings()
    const adapter = fakeAdapter()
    const { client } = boot([counts(), realtime(adapter, { poll: 10 })], bindings)
    bindings.emitPage({ inbox: prop({ channel: CHANNEL }) })
    assert.equal(adapter.live.size, 1)
    client.destroy()
    assert.equal(adapter.live.size, 0)
    const before = bindings.requests.length
    await tick(30)
    assert.equal(bindings.requests.length, before)
  })
})

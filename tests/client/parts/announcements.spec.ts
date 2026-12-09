import { test } from '@japa/runner'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import { announcements } from '../../../src/client/parts/announcements.ts'
import { counts } from '../../../src/client/parts/counts.ts'
import { item } from '../../../src/client/parts/item.ts'
import { realtime } from '../../../src/client/parts/realtime.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ID1, item as itemOf, ok, prop, tick } from '../inbox_setup.ts'
import { CHANNEL, boot } from './boot.ts'

const GENERAL = 'notifications/announcements'
const TENANT = 'notifications/tenants/org-1/announcements'
const announcing = (channels: string[], over: object = {}) =>
  prop({ channel: CHANNEL, announcements: { channels, spread: 0 }, ...over })

test.group('announcements part', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('needs realtime, counts and item', ({ assert }) => {
    assert.throws(
      () => initNotifications(fakeBindings(), { parts: [counts(), item(), announcements()] }),
      `[adonis-inertia-notifications] the "announcements" part needs "realtime": add realtime() from 'adonis-inertia-notifications/client/realtime'`
    )
  })

  test('subscribes the channels the prop names, after the user channel, and their messages reach the item', async ({
    assert,
  }) => {
    const bindings = fakeBindings()
    bindings.respond((req) => {
      if (req.url === `${BASE}/${ID1}`) {
        return ok({ item: itemOf(ID1, { announcement: true, expiresAt: null }) })
      }
      return { status: 404, headers: {}, data: {} }
    })
    const adapter = fakeAdapter()
    const { client } = boot([counts(), item(), realtime(adapter), announcements()], bindings)
    const arrived: string[] = []
    client.item!.onArrival((i) => arrived.push(i.id))
    bindings.emitPage({ inbox: announcing([GENERAL, TENANT]) })
    assert.deepEqual(adapter.log, [`+${CHANNEL}`, `+${GENERAL}`, `+${TENANT}`])

    adapter.emit(GENERAL, { event: 'announcement', id: ID1, action: 'published' })
    // Not an announcement: dropped.
    adapter.emit(GENERAL, { event: 'announcement', id: ID1, action: 'pinned' })
    await tick(5)
    await tick(5)
    assert.deepEqual(arrived, [ID1])
  })

  test('a logout drops them, and destroy too', async ({ assert }) => {
    const adapter = fakeAdapter()
    const bindings = fakeBindings()
    const { client } = boot([counts(), item(), realtime(adapter), announcements()], bindings)
    bindings.emitPage({ inbox: announcing([GENERAL]) })
    assert.equal(adapter.live.size, 2)
    bindings.emitPage({ inbox: null })
    assert.equal(adapter.live.size, 0)
    bindings.emitPage({ inbox: announcing([GENERAL], { revision: 'r2' }) })
    assert.equal(adapter.live.size, 2)
    client.destroy()
    assert.equal(adapter.live.size, 0)
  })
})

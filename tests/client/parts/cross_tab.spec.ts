import { test } from '@japa/runner'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import { counts } from '../../../src/client/parts/counts.ts'
import { crossTab } from '../../../src/client/parts/cross_tab.ts'
import { item } from '../../../src/client/parts/item.ts'
import { FakeBroadcastChannel } from '../fake_broadcast_channel.ts'
import { fakeBindings } from '../helpers.ts'
import { boot } from './boot.ts'

test.group('crossTab part', (group) => {
  const original = globalThis.BroadcastChannel
  group.each.setup(() => {
    globalThis.BroadcastChannel = FakeBroadcastChannel as unknown as typeof BroadcastChannel
    FakeBroadcastChannel.reset()
  })
  group.each.teardown(() => {
    getNotificationsClient()?.destroy()
    globalThis.BroadcastChannel = original
    FakeBroadcastChannel.reset()
  })

  test('needs counts and item', ({ assert }) => {
    assert.throws(
      () => initNotifications(fakeBindings(), { parts: [counts(), crossTab()] }),
      `[adonis-inertia-notifications] the "crossTab" part needs "item": add item() from 'adonis-inertia-notifications/client/item'`
    )
  })

  test('opens the channel, and destroy closes it', ({ assert }) => {
    const { client } = boot([counts(), item(), crossTab()])
    const [channel] = [...FakeBroadcastChannel.instances]
    assert.equal(channel.name, 'adonis-inertia-notifications')
    client.destroy()
    assert.isTrue(channel.closed)
  })

  test('without it, no channel opens', ({ assert }) => {
    boot([counts(), item()])
    assert.equal(FakeBroadcastChannel.instances.size, 0)
  })
})

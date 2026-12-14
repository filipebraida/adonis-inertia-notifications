import { test } from '@japa/runner'

import { getNotificationsClient } from '../../../src/client/core/init.ts'
import { allParts } from '../../../src/client/parts/all.ts'
import { FakeBroadcastChannel } from '../fake_broadcast_channel.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { boot } from './boot.ts'

test.group('allParts', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test("allParts({}): every part but the lists and the preferences, cross-tab on, 'requested' arrival toasts, a 30 s fallback poll", ({
    assert,
  }) => {
    const parts = allParts({})
    assert.deepEqual(
      parts.map((p) => p.name),
      [
        'toasts',
        'counts',
        'item',
        'arrivalToasts',
        'push',
        'realtime',
        'crossTab',
        'announcements',
        'alerts',
      ]
    )
    const options = (name: string) =>
      parts.find((p) => p.name === name)!.options as Record<string, unknown>
    assert.equal(options('arrivalToasts').arrivalToasts, 'requested')
    assert.equal(options('realtime').fallbackPoll, 30000)
    assert.isUndefined(options('realtime').poll)
  })

  test('crossTab: false leaves the part out; the options reach their parts', ({ assert }) => {
    const adapter = fakeAdapter()
    const parts = allParts({
      crossTab: false,
      realtime: adapter,
      poll: 5000,
      fallbackPoll: false,
      arrivalToasts: 'all',
      sharedProp: 'bell',
      requestTimeout: 1000,
      toasts: { limit: 2 },
      errorToasts: true,
      alerts: { titleCount: true },
    })
    const options = (name: string) =>
      parts.find((p) => p.name === name)!.options as Record<string, unknown>
    assert.notInclude(
      parts.map((p) => p.name),
      'crossTab'
    )
    assert.deepInclude(options('realtime'), { realtime: adapter, poll: 5000, fallbackPoll: false })
    assert.deepInclude(options('counts'), { sharedProp: 'bell', requestTimeout: 1000 })
    assert.deepInclude(options('toasts'), { limit: 2, errorToasts: true })
    assert.equal(options('arrivalToasts').arrivalToasts, 'all')
    assert.deepEqual(options('alerts').alerts, { titleCount: true })
  })

  test('a client of every part exposes its stores, leaves the lists to the components, and opens the cross-tab channel', ({
    assert,
  }) => {
    const original = globalThis.BroadcastChannel
    globalThis.BroadcastChannel = FakeBroadcastChannel as unknown as typeof BroadcastChannel
    FakeBroadcastChannel.reset()
    try {
      const { client } = boot(allParts({}))
      for (const key of ['toast', 'counts', 'item', 'push'] as const) {
        assert.isDefined(client[key], key)
      }
      assert.isUndefined(client.inbox)
      assert.isUndefined(client.preferences)
      assert.equal(FakeBroadcastChannel.instances.size, 1)
    } finally {
      client_destroy()
      globalThis.BroadcastChannel = original
      FakeBroadcastChannel.reset()
    }
  })
})

function client_destroy() {
  getNotificationsClient()?.destroy()
}

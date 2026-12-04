import { test } from '@japa/runner'

import {
  ANNOUNCEMENT_CHANNEL_PATTERNS,
  CHANNEL_PATTERNS,
  announcementChannel,
  announcementChannelsFor,
  channelName,
} from '../../src/realtime/channels.js'

test.group('channelName', () => {
  test('names the channel of a notifiable without tenant', ({ assert }) => {
    assert.equal(channelName({ type: 'users', id: '7', tenantId: null }), 'notifications/users/7')
  })

  test('puts the tenant in its own segment', ({ assert }) => {
    assert.equal(
      channelName({ type: 'users', id: '7', tenantId: 'acme' }),
      'notifications/tenants/acme/users/7'
    )
  })

  test('encodes every segment, so a slash cannot add a segment', ({ assert }) => {
    assert.equal(
      channelName({ type: 'users', id: '7', tenantId: 'org/1' }),
      'notifications/tenants/org%2F1/users/7'
    )
    assert.equal(
      channelName({ type: 'team members', id: 'a/b', tenantId: 'org 1' }),
      'notifications/tenants/org%201/team%20members/a%2Fb'
    )
  })

  test('has no channel when a segment is empty', ({ assert }) => {
    // "notifications//7" matches neither pattern, so Transmit would treat
    // it as an unsecured channel anyone may join.
    assert.isNull(channelName({ type: '', id: '7', tenantId: null }))
    assert.isNull(channelName({ type: 'users', id: '', tenantId: null }))
    assert.isNull(channelName({ type: 'users', id: '7', tenantId: '' }))
  })

  test('exposes the two patterns Transmit authorizes', ({ assert }) => {
    assert.deepEqual(CHANNEL_PATTERNS, [
      'notifications/:type/:id',
      'notifications/tenants/:tenant/:type/:id',
    ])
  })
})

/** The segments of a channel or pattern, as Transmit splits them. */
const segments = (channel: string) => channel.split('/')

/** Whether `channel` fits `pattern`: same segment count, literal segments equal. */
function fits(pattern: string, channel: string): boolean {
  const want = segments(pattern)
  const got = segments(channel)
  return (
    want.length === got.length &&
    want.every((part, index) => (part.startsWith(':') ? got[index] !== '' : part === got[index]))
  )
}

test.group('announcement channels (Stage 7)', () => {
  test('exposes the two announcement patterns', ({ assert }) => {
    assert.deepEqual(ANNOUNCEMENT_CHANNEL_PATTERNS, [
      'notifications/announcements',
      'notifications/tenants/:tenant/announcements',
    ])
  })

  test("names everyone's channel and a tenant's, encoding the tenant", ({ assert }) => {
    assert.equal(announcementChannel(null), 'notifications/announcements')
    assert.equal(announcementChannel('acme'), 'notifications/tenants/acme/announcements')
    assert.equal(announcementChannel('org/1'), 'notifications/tenants/org%2F1/announcements')
    assert.equal(announcementChannel('org 1'), 'notifications/tenants/org%201/announcements')
  })

  test('an empty tenant has no channel', ({ assert }) => {
    assert.isNull(announcementChannel(''))
  })

  test("a person hears everyone's channel, and their tenant's when they have one", ({ assert }) => {
    assert.deepEqual(announcementChannelsFor({ type: 'users', id: '7', tenantId: null }), [
      'notifications/announcements',
    ])
    assert.deepEqual(announcementChannelsFor({ type: 'users', id: '7' }), [
      'notifications/announcements',
    ])
    assert.deepEqual(announcementChannelsFor({ type: 'users', id: '7', tenantId: '' }), [
      'notifications/announcements',
    ])
    assert.deepEqual(announcementChannelsFor({ type: 'users', id: '7', tenantId: 'org/1' }), [
      'notifications/announcements',
      'notifications/tenants/org%2F1/announcements',
    ])
  })

  // Fails if an announcement channel could be taken for an owner's channel
  // (it would then be authorized as that owner's) or the other way round.
  test("an announcement channel never fits an owner's pattern, nor an owner's channel an announcement's", ({
    assert,
  }) => {
    const announcementChannels = [
      announcementChannel(null)!,
      announcementChannel('acme')!,
      announcementChannel('org/1')!,
    ]
    const ownerChannels = [
      channelName({ type: 'users', id: '7', tenantId: null })!,
      channelName({ type: 'announcements', id: '7', tenantId: null })!,
      channelName({ type: 'users', id: 'announcements', tenantId: 'acme' })!,
      channelName({ type: 'announcements', id: 'x', tenantId: 'acme' })!,
    ]
    for (const channel of announcementChannels) {
      assert.isTrue(ANNOUNCEMENT_CHANNEL_PATTERNS.some((pattern) => fits(pattern, channel)))
      assert.isFalse(
        CHANNEL_PATTERNS.some((pattern) => fits(pattern, channel)),
        channel
      )
    }
    for (const channel of ownerChannels) {
      assert.isTrue(CHANNEL_PATTERNS.some((pattern) => fits(pattern, channel)))
      assert.isFalse(
        ANNOUNCEMENT_CHANNEL_PATTERNS.some((pattern) => fits(pattern, channel)),
        channel
      )
    }
  })
})

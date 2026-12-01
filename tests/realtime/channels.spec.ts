import { test } from '@japa/runner'

import { CHANNEL_PATTERNS, channelName } from '../../src/realtime/channels.js'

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

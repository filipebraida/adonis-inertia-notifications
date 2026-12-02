import { test } from '@japa/runner'
import { v7 } from 'uuid'

import { InboxMute } from '../../src/inbox/models/inbox_mute.js'
import { InboxNotification } from '../../src/inbox/models/inbox_notification.js'
import type { InboxData } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

const data: InboxData = {
  title: 'Hello',
  titleValues: { name: 'Ana' },
  body: null,
  bodyValues: {},
  icon: null,
  image: null,
  url: '/x',
  actions: [],
  actor: null,
  toast: null,
  meta: {},
}

function row(extra: Record<string, unknown> = {}) {
  return {
    id: v7(),
    notifiableType: 'users',
    notifiableId: '1',
    tenantId: '',
    type: 'test',
    data,
    ...extra,
  }
}

test.group('InboxNotification', () => {
  test('keeps data and result as objects after a round trip', async ({ assert }) => {
    const { app } = await setupApp()
    const result = { action: 1, message: 'ok', completedAt: '2026-12-01T00:00:00.000Z' }
    const created = await InboxNotification.create(row({ result }))
    const found = await InboxNotification.findOrFail(created.id)
    assert.deepEqual(found.data, data)
    assert.deepEqual(found.result, result)
    assert.isFalse(found.quiet)
    await teardownApp(app)
  })

  test('consume accepts data stored as a JSON string', async ({ assert }) => {
    const { app, db } = await setupApp()
    const id = v7()
    await db.table('inbox_notifications').insert({
      id,
      notifiable_type: 'users',
      notifiable_id: '1',
      type: 'test',
      data: JSON.stringify(data),
      result: JSON.stringify({ action: null, message: null, completedAt: 'x' }),
      created_at: '2026-12-01 00:00:00',
      updated_at: '2026-12-01 00:00:00',
    })
    const found = await InboxNotification.findOrFail(id)
    assert.deepEqual(found.data, data)
    assert.equal(found.result?.completedAt, 'x')
    assert.equal(found.tenantId, '')
    await teardownApp(app)
  })

  test('the table has the reserved columns', async ({ assert }) => {
    const { app, db } = await setupApp()
    const schema = db.connection().schema
    for (const column of ['snoozed_until', 'collapses_until', 'collapsed', 'group_key']) {
      assert.isTrue(
        [await schema.hasColumn('inbox_notifications', column)].flat().every(Boolean),
        column
      )
    }
    await teardownApp(app)
  })

  test('rejects a duplicate unique_key for the same notifiable and tenant', async ({ assert }) => {
    const { app } = await setupApp()
    await InboxNotification.create(row({ uniqueKey: 'k' }))
    await assert.rejects(() => InboxNotification.create(row({ uniqueKey: 'k' })))
    // NULL keys never collide.
    await InboxNotification.create(row())
    await InboxNotification.create(row())
    await teardownApp(app)
  })

  // Fails if `collapsed` stops round-tripping as an object, or `throttled`
  // as a boolean (MySQL hands back 0/1).
  test('keeps collapsed as an object and throttled as a boolean', async ({ assert }) => {
    const { app } = await setupApp()
    const collapsed = {
      v: 1 as const,
      actors: [{ key: 'name:Ana', name: 'Ana', avatar: null }],
      actorKeys: ['0123456789abcdef'],
      total: 2,
    }
    const created = await InboxNotification.create(row({ collapsed, throttled: true }))
    const found = await InboxNotification.findOrFail(created.id)
    assert.deepEqual(found.collapsed, collapsed)
    assert.isTrue(found.throttled)
    const stored = await InboxNotification.create(row())
    const plain = await InboxNotification.findOrFail(stored.id)
    assert.isNull(plain.collapsed)
    assert.isFalse(plain.throttled)
    await teardownApp(app)
  })

  // Fails if the mutes table loses its unique key: muting twice must collide.
  test('a group is muted once per notifiable and tenant', async ({ assert }) => {
    const { app } = await setupApp()
    const mute = { notifiableType: 'users', notifiableId: '1', tenantId: '', groupKey: 'g' }
    const created = await InboxMute.create(mute)
    assert.isNumber(created.id)
    await assert.rejects(() => InboxMute.create(mute))
    // Another tenant keeps its own mutes.
    await InboxMute.create({ ...mute, tenantId: 'acme' })
    await teardownApp(app)
  })

  // Fails if the provider stops pointing the mute model at `mutesTable`.
  test('the provider applies the configured mutes table', async ({ assert }) => {
    const { app } = await setupApp({ inbox: { mutesTable: 'other_mutes' } })
    assert.equal(InboxMute.table, 'other_mutes')
    await teardownApp(app)
    const { app: again } = await setupApp()
    assert.equal(InboxMute.table, 'inbox_mutes')
    await teardownApp(again)
  })

  test('the provider applies the configured table name', async ({ assert }) => {
    const { app } = await setupApp({ inbox: { table: 'inbox_notifications' } })
    assert.equal(InboxNotification.table, 'inbox_notifications')
    await teardownApp(app)
  })
})

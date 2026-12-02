import { test } from '@japa/runner'

import { E_INBOX_FIELD_TOO_LONG } from '../../src/errors.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import type { InboxNotification } from '../../src/inbox/models/inbox_notification.js'
import type { InboxBroadcaster, InboxChange, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * The by-key actions for every recipient, after the reference's
 * `REF/tests/UpdateAndRetractTest.php` ("replaces the message of the
 * notifications with a key for every user who received them", "builds the
 * new message for each user", "retracts the notifications with a key for
 * every user") and `Inbox::update/retract/complete/revertResult` without a
 * notifiable (`REF/src/Concerns/ChangesNotifications.php`). These four are
 * the only cross-owner writes of the manager.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const pascal: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const sophie: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const pascalInOrg: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-9' }
const owners = [pascal, sophie, pascalInOrg]

type Changed = { target: NotifiableRef; change: InboxChange; unread: number }

async function setup() {
  const { app, db } = await setupApp()
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  const changed: Changed[] = []
  const arrived: string[] = []
  const broadcaster: InboxBroadcaster = {
    arrived: (_target, payload) => {
      arrived.push(payload.id)
    },
    changed: (target, payload) => {
      changed.push({ target, change: payload.change, unread: payload.counts.unread })
    },
  }
  manager.setBroadcaster(broadcaster)
  /** One running build per owner under `key`, plus one under another key for Pascal. */
  const seed = async (key = 'build-42', mode: 'key' | 'once' = 'key') => {
    const rows: InboxNotification[] = []
    for (const owner of owners) {
      const message = InboxMessage.make('Build #42 is running')
        .type('build')
        .category('deployments')
        .group('build:42')
      rows.push(
        (await manager.store(owner, mode === 'key' ? message.key(key) : message.once(key)))!
      )
    }
    const other = await manager.store(
      pascal,
      InboxMessage.make('Build #43 is running').type('build').key('build-43')
    )
    arrived.length = 0
    return { rows, other: other! }
  }
  const byKey = (key: string) =>
    db.from('inbox_notifications').where('unique_key', key).orderBy('id', 'asc')
  return { app, db, manager, changed, arrived, seed, byKey }
}

const ownerKey = (t: NotifiableRef) => `${t.type}/${t.id}/${t.tenantId ?? ''}`

test.group('InboxManager | by key, for every recipient', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if retractAll stays in one owner, or announces once for all (or with someone else's counts).
  test('retractAll removes the key for every owner and announces once per owner', async ({
    assert,
  }) => {
    const { manager, changed, seed, byKey } = await setup()
    const { rows, other } = await seed()

    assert.equal(await manager.retractAll('build-42'), 3)

    assert.lengthOf(await byKey('build-42'), 0)
    assert.lengthOf(await byKey('build-43'), 1)
    assert.isNotNull(await manager.find(pascal, other.id))
    assert.lengthOf(changed, 3)
    assert.sameMembers(
      changed.map((c) => ownerKey(c.target)),
      owners.map(ownerKey)
    )
    for (const c of changed) {
      const row = rows[owners.findIndex((o) => ownerKey(o) === ownerKey(c.target))]
      assert.deepEqual(c.change, { action: 'retract', ids: [row.id] })
      // Each owner's own counts: Pascal still has build-43 unread.
      assert.equal(c.unread, ownerKey(c.target) === ownerKey(pascal) ? 1 : 0)
    }
    assert.equal(await manager.retractAll('build-42'), 0)
    assert.lengthOf(changed, 3)
  })

  // Fails if updateAll re-keys, moves, or resets read/seen of the rows it edits.
  test('updateAll edits every owner in place, keeping read, seen and position', async ({
    assert,
  }) => {
    const { manager, changed, arrived, seed } = await setup()
    const { rows, other } = await seed()
    await manager.mark(pascal, [rows[0].id], 'read')
    changed.length = 0

    const edit = InboxMessage.make('Build #42 passed').type('build').with({ duration: 93 })
    assert.equal(await manager.updateAll('build-42', edit), 3)

    for (const [i, owner] of owners.entries()) {
      const row = (await manager.find(owner, rows[i].id))!
      assert.equal(row.data.title, 'Build #42 passed')
      assert.deepEqual(row.data.meta, { duration: 93 })
      assert.equal(row.uniqueKey, 'build-42')
      assert.equal(row.category, 'deployments')
      assert.equal(row.groupKey, 'build:42')
      assert.equal(row.createdAt.toMillis(), rows[i].createdAt.toMillis())
      assert.equal(row.readAt === null, i !== 0)
      assert.equal(row.seenAt === null, i !== 0)
    }
    assert.equal((await manager.find(pascal, other.id))!.data.title, 'Build #43 is running')
    // Still below build-43 in Pascal's list.
    const { rows: listed } = await manager.list(pascal)
    assert.deepEqual(
      listed.map((r) => r.id),
      [other.id, rows[0].id]
    )
    assert.deepEqual(arrived, [])
    assert.lengthOf(changed, 3)
    assert.isTrue(changed.every((c) => c.change.action === 'update' && c.change.ids.length === 1))
  })

  // Fails if the function form is called once for all rows instead of once per row.
  test('updateAll builds a message for each row', async ({ assert }) => {
    const { manager, seed } = await setup()
    const { rows } = await seed()
    const seen: string[] = []

    await manager.updateAll('build-42', (row) => {
      seen.push(row.id)
      return InboxMessage.make(`Build #42 passed, ${row.notifiableId}@${row.tenantId}`).type(
        'build'
      )
    })

    assert.sameMembers(
      seen,
      rows.map((r) => r.id)
    )
    assert.equal((await manager.find(sophie, rows[1].id))!.data.title, 'Build #42 passed, 2@')
    assert.equal(
      (await manager.find(pascalInOrg, rows[2].id))!.data.title,
      'Build #42 passed, 1@org-9'
    )
  })

  // Fails if updateAll writes a field longer than its column.
  test('updateAll refuses a field over its column width, writing nothing', async ({ assert }) => {
    const { manager, seed, byKey } = await setup()
    await seed()
    await assert.rejects(
      () =>
        manager.updateAll(
          'build-42',
          InboxMessage.make('x').type('build').category('c'.repeat(256))
        ),
      E_INBOX_FIELD_TOO_LONG
    )
    await assert.rejects(
      () => manager.updateAll('build-42', () => InboxMessage.make('x').type('t'.repeat(256))),
      E_INBOX_FIELD_TOO_LONG
    )
    const rows = await byKey('build-42')
    const titles = rows.map(
      (row) => (typeof row.data === 'string' ? JSON.parse(row.data) : row.data).title
    )
    assert.deepEqual(titles, Array(3).fill('Build #42 is running'))
    assert.isTrue(rows.every((row) => row.type === 'build' && row.category === 'deployments'))
  })

  // Fails if completeAll or revertResultAll miss an owner, or revert touches read.
  test('completeAll and revertResultAll act for every owner', async ({ assert }) => {
    const { manager, changed, seed } = await setup()
    const { rows } = await seed()

    assert.equal(await manager.completeAll('build-42', { message: 'Approved by Sophie' }), 3)
    for (const [i, owner] of owners.entries()) {
      const row = (await manager.find(owner, rows[i].id))!
      assert.equal(row.result!.message, 'Approved by Sophie')
      assert.isNotNull(row.readAt)
    }
    assert.lengthOf(changed, 3)
    assert.isTrue(changed.every((c) => c.change.action === 'complete'))
    assert.equal(changed.find((c) => ownerKey(c.target) === ownerKey(sophie))!.unread, 0)

    changed.length = 0
    assert.equal(await manager.revertResultAll('build-42'), 3)
    for (const [i, owner] of owners.entries()) {
      const row = (await manager.find(owner, rows[i].id))!
      assert.isNull(row.result)
      assert.isNotNull(row.readAt)
    }
    assert.lengthOf(changed, 3)
    assert.isTrue(changed.every((c) => c.change.action === 'update'))
    // Nothing left to revert.
    assert.equal(await manager.revertResultAll('build-42'), 0)
  })

  // Fails if the by-key actions skip rows stored with once() alone (the single-owner ones match them).
  test('rows stored with once() under the key are matched too', async ({ assert }) => {
    const { manager, seed } = await setup()
    await seed('invoice-7-overdue', 'once')
    assert.equal(
      await manager.updateAll('invoice-7-overdue', InboxMessage.make('Paid').type('invoice')),
      3
    )
    assert.equal(await manager.completeAll('invoice-7-overdue', {}), 3)
    assert.equal(await manager.retractAll('invoice-7-overdue'), 3)
  })

  // Fails without the (unique_key, id) index, or if the batch read stops using it (a whole-table scan).
  test('the batch read walks the key index', async ({ assert }) => {
    const { db } = await setup()
    const { DIALECT } = await import('../helpers.js')
    const sql =
      'SELECT * FROM inbox_notifications WHERE unique_key = ? AND id > ? ORDER BY id ASC LIMIT 200'
    if (DIALECT === 'sqlite') {
      const plan = await db.rawQuery(`EXPLAIN QUERY PLAN ${sql}`, ['k', ''])
      assert.match(JSON.stringify(plan), /inbox_notifications_key/)
    } else if (DIALECT === 'mysql') {
      const [rows] = await db.rawQuery(`EXPLAIN ${sql}`, ['k', ''])
      assert.include(String(rows[0].possible_keys), 'inbox_notifications_key')
    } else {
      const indexes = await db.rawQuery(
        "SELECT indexdef FROM pg_indexes WHERE indexname = 'inbox_notifications_key'"
      )
      assert.match(indexes.rows[0].indexdef, /\(unique_key, id\)/)
    }
  })

  // Fails if a large fan-out is read in one go, or stops after the first batch.
  test('goes through more owners than one batch holds', async ({ assert }) => {
    const { manager, db, changed } = await setup()
    const now = sqlDateTime(db.connection(), new Date())
    const rows = Array.from({ length: 450 }, (_, i) => ({
      id: `0190a000-0000-7000-8000-${String(i).padStart(12, '0')}`,
      notifiable_type: 'users',
      notifiable_id: String(100 + i),
      tenant_id: '',
      unique_key: 'deploy-1',
      type: 'deploy',
      data: JSON.stringify({ title: 'Deploying', body: null, actions: [], icon: null }),
      collapsed: JSON.stringify({ v: 1, keyed: true, once: [] }),
      created_at: now,
      updated_at: now,
    }))
    for (let i = 0; i < rows.length; i += 100) {
      await db.table('inbox_notifications').multiInsert(rows.slice(i, i + 100))
    }
    const selects: string[] = []
    const listener = (query: { sql: string }) => {
      if (/^select/i.test(query.sql) && query.sql.includes('unique_key')) selects.push(query.sql)
    }
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    try {
      assert.equal(await manager.completeAll('deploy-1', { message: 'Done' }), 450)
    } finally {
      knex.off('query', listener)
    }
    assert.isAtLeast(selects.length, 3)
    assert.lengthOf(changed, 450)
    assert.equal(await manager.retractAll('deploy-1'), 450)
    assert.lengthOf(await db.from('inbox_notifications'), 0)
  })
})

test.group('InboxManager | revertResult', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if revertResult reaches another owner, or leaves the result.
  test("removes the result of the owner's item, by id or by key", async ({ assert }) => {
    const { manager, changed, seed } = await setup()
    const { rows } = await seed()
    await manager.completeAll('build-42', { action: 0 })
    changed.length = 0

    assert.isTrue(await manager.revertResult(pascal, { key: 'build-42' }))
    assert.isNull((await manager.find(pascal, rows[0].id))!.result)
    assert.isNotNull((await manager.find(sophie, rows[1].id))!.result)
    assert.deepEqual(
      changed.map((c) => c.change),
      [{ action: 'update', ids: [rows[0].id] }]
    )

    assert.isTrue(await manager.revertResult(sophie, { id: rows[1].id }))
    assert.isNull((await manager.find(sophie, rows[1].id))!.result)
    // Nothing to revert: false, and nothing announced.
    assert.isFalse(await manager.revertResult(sophie, { id: rows[1].id }))
    assert.isFalse(await manager.revertResult(pascal, { id: rows[1].id }))
    assert.lengthOf(changed, 2)
  })
})

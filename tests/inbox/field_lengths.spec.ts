import { test } from '@japa/runner'

import { E_INBOX_FIELD_TOO_LONG } from '../../src/errors.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { checkFieldLengths, MAX_FIELD_LENGTH } from '../../src/inbox/inbox_query.js'
import type { NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * `store()` refuses a key, once key, type, category or group longer than
 * its column up front. MySQL's `INSERT IGNORE` (the key and once paths)
 * would store it cut short: a row no later send with that key ever matches,
 * so every one of them would throw.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const long = 'x'.repeat(MAX_FIELD_LENGTH + 1)
const fits = 'x'.repeat(MAX_FIELD_LENGTH)

const cases: Array<[string, (message: InboxMessage) => InboxMessage]> = [
  ['key', (m) => m.key(long)],
  ['once', (m) => m.once(long)],
  ['type', (m) => m.type(long)],
  ['category', (m) => m.category(long)],
  ['group', (m) => m.group(long)],
]

test.group('InboxManager | field lengths', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if `store()` lets an over-long field reach the database.
  for (const [field, build] of cases) {
    test(`store() refuses a ${field} over the column width, writing nothing`, async ({
      assert,
    }) => {
      const { app, db } = await setupApp()
      apps.push(app)
      const manager = await app.container.make('inbox.manager')

      // The group is refused already by `group()`, with the same error.
      if (field === 'group') {
        assert.throws(() => build(InboxMessage.make('Hello').type('test')), E_INBOX_FIELD_TOO_LONG)
      } else {
        const message = build(InboxMessage.make('Hello').type('test'))
        await assert.rejects(() => manager.store(me, message), E_INBOX_FIELD_TOO_LONG)
      }
      const rows = await db.from('inbox_notifications').count('* as total')
      assert.equal(Number(rows[0].total), 0)
    })
  }

  // Fails if `update(key, message)` writes a type or category longer than its column.
  for (const field of ['type', 'category'] as const) {
    test(`update() refuses a ${field} over the column width, changing nothing`, async ({
      assert,
    }) => {
      const { app } = await setupApp()
      apps.push(app)
      const manager = await app.container.make('inbox.manager')
      await manager.store(me, InboxMessage.make('Hello').type('test').category('c').key('k'))

      const edit = InboxMessage.make('Edited').type('test').category('c')
      edit[field](long)
      await assert.rejects(() => manager.update(me, 'k', edit), E_INBOX_FIELD_TOO_LONG)
      const row = await manager.query(me).where('unique_key', 'k').firstOrFail()
      assert.equal(row.data.title, 'Hello')
      assert.equal(row.type, 'test')
      assert.equal(row.category, 'c')
    })
  }

  // Fails if the check counts UTF-16 units instead of characters, or is off by one.
  test('a field exactly as wide as its column is stored, and characters count, not bytes', async ({
    assert,
  }) => {
    const { app } = await setupApp()
    apps.push(app)
    const manager = await app.container.make('inbox.manager')

    const emoji = '😀'.repeat(MAX_FIELD_LENGTH)
    const row = await manager.store(
      me,
      InboxMessage.make('Hello').type(fits).key(emoji).category(fits).group(fits)
    )
    assert.equal(row!.uniqueKey, emoji)
  })

  // Fails if the reusable check ignores a field or names the wrong one.
  test('checkFieldLengths names the first field that is too long', ({ assert }) => {
    assert.doesNotThrow(() => checkFieldLengths({ type: fits, key: null, once: undefined }))
    assert.throws(
      () => checkFieldLengths({ type: 'ok', group: long }),
      /Inbox field "group" is 256 characters long; the inbox table stores at most 255/
    )
  })
})

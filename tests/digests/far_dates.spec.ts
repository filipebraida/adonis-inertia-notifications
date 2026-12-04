import { test } from '@japa/runner'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { parseSqlDateTime } from '../../src/inbox/inbox_query.js'
import { closeHoldApps, holdApp, InvoicePaid, me, member } from './hold_app.js'

/**
 * Final review, ruling M-9: MySQL's `TIMESTAMP` ends on 2038-01-19. A
 * clock past it must not make the package's writes fail: on the hold,
 * the insert would fail and every mail would go at once (fail-open). The
 * migration stubs use `dateTime` (DATETIME on MySQL; the same types as
 * before on Postgres and SQLite). Red only on MySQL before the change.
 */
test.group('dates past 2038 (final review, ruling M-9)', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if a write stamped past 2038 fails on MySQL: the preferences
  // row, the inbox row and the held item.
  test('a clock in 2039: preferences saved, the row stored, the mail held', async ({ assert }) => {
    const { facteur, manager, items, rows, mail, setNow } = await holdApp()
    setNow('2039-03-02T10:00:00Z')
    await manager.savePreferences(me, { frequencies: { billing: 'daily' } })

    await facteur.notification(InvoicePaid).params({}).to(member).send()

    assert.lengthOf(mail.sent, 0)
    const [held] = await items()
    assert.equal(held?.sendAt, '2039-03-03T08:00:00.000Z')
    const [row] = await rows()
    assert.isDefined(row)
    const stored = await manager.find(me, row.id)
    assert.equal(stored?.createdAt.toMillis(), Date.parse('2039-03-02T10:00:00Z'))
  })
})

/**
 * Final review Minor 7: every stamp the manager writes comes from its own
 * clock (`setClock`), never the process's, so a rule that compares them
 * (prune by the manager's clock against a `read_at`) reads one time.
 */
test.group("stamps from the manager's clock (final review Minor 7)", (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if a frequency save, a settings rewrite, a mute, a read or a
  // collapse window is stamped with the process's clock.
  test('saves, mutes, reads and collapse windows take the manager clock', async ({ assert }) => {
    const { db, manager } = await holdApp()
    const at = Date.parse('2027-01-13T10:00:00Z')
    const client = db.connection()
    const time = (value: unknown) => parseSqlDateTime(client, value)?.getTime()

    await manager.savePreferences(me, {
      frequencies: { billing: 'daily' },
      notificationHours: { enabled: true },
      timezone: 'Europe/Paris',
    })
    await manager.pause(me, new Date('2027-01-13T12:00:00Z'))
    await manager.mute(me, 'thread-1')
    const row = await manager.store(
      me,
      InboxMessage.make('Joined').type('joined').group('team').collapse(30)
    )
    await manager.mark(me, [row!.id], 'read')

    const preferences = await client.from('inbox_preferences').select('created_at', 'updated_at')
    assert.isAbove(preferences.length, 0)
    for (const stored of preferences) {
      assert.equal(time(stored.created_at), at)
      assert.equal(time(stored.updated_at), at)
    }
    const [mute] = await client.from('inbox_mutes').select('created_at')
    assert.equal(time(mute.created_at), at)
    const [stored] = await client.from('inbox_notifications').select('read_at', 'collapses_until')
    assert.equal(time(stored.read_at), at)
    assert.equal(time(stored.collapses_until), at + 30 * 60 * 1000)
  })
})

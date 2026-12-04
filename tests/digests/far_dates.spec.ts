import { test } from '@japa/runner'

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

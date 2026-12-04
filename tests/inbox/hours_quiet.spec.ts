import { test } from '@japa/runner'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import { INBOX_TEST_HOOKS, MARK_CRITICAL } from '../../src/inbox/internal.js'
import type { InboxConfig } from '../../src/types.js'
import { closeHoldApps, holdApp, me, WEDNESDAY_10 } from '../digests/hold_app.js'
import { pushApp, type PushApp } from '../push/push_app.js'

/**
 * Arrivals outside the person's notification hours (decision 11 of Stage
 * 6), after the reference's `REF/tests/NotificationHoursTest.php:279-337`:
 * stored, counted and announced quietly, like a paused arrival, with the
 * same exemptions (locked categories and `critical`), never pushed. Hours
 * apply only once the person turned them on; the clock is the manager's.
 */

const HOURS: InboxConfig = {
  categories: {
    comments: { label: 'Comments' },
    security: { label: 'Security', locked: true },
  },
  // Hours need preferences: nobody could turn them on otherwise (final review B, I-2).
  preferences: { channels: { mail: { label: 'Email' } } },
  notificationHours: {},
}

const comment = (title = 'Sophie commented') =>
  InboxMessage.make(title).type('comment').category('comments')

/** The default hours (07:00-22:00 every day), turned on for the person. */
const ON = { notification_hours: { enabled: true } }

async function setup(inbox: InboxConfig = HOURS) {
  const made = await holdApp(inbox)
  const arrived: Array<{ id: string; quiet?: true }> = []
  made.manager.setBroadcaster({
    arrived: (_target, payload) => {
      arrived.push({ id: payload.id, ...(payload.quiet ? { quiet: payload.quiet } : {}) })
    },
    changed: () => {},
  })
  return { ...made, arrived }
}

test.group('Notification hours | arrivals', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if an arrival outside the hours is dropped, not counted, or announced with sound.
  test('outside the hours an arrival is stored, counted and announced quietly', async ({
    assert,
  }) => {
    const { manager, arrived, rows, writeSettings, setNow } = await setup()
    await writeSettings(ON)
    setNow('2027-01-13T23:30:00Z')

    const row = await manager.store(me, comment())

    assert.isTrue(row!.quiet)
    const [stored] = await rows()
    assert.isTrue(stored.quiet)
    const counts = await manager.counts(me)
    assert.equal(counts.unread, 1)
    assert.deepEqual(arrived, [{ id: row!.id, quiet: true }])
  })

  // Fails if an arrival within the hours is quiet (the manager's clock, not Date.now()).
  test('within the hours an arrival has sound', async ({ assert }) => {
    const { manager, arrived, writeSettings, setNow } = await setup()
    await writeSettings(ON)
    setNow('2027-01-13T07:00:00Z')

    const row = await manager.store(me, comment())

    assert.isFalse(row!.quiet)
    assert.notProperty(arrived[0], 'quiet')
    setNow('2027-01-13T06:59:59Z')
    assert.isTrue((await manager.store(me, comment()))!.quiet)
  })

  // Fails if the hours quiet a locked category or a critical message.
  test('a locked category and a critical message arrive with sound', async ({ assert }) => {
    const { manager, writeSettings, setNow } = await setup()
    await writeSettings(ON)
    setNow('2027-01-13T23:30:00Z')

    const locked = await manager.store(
      me,
      InboxMessage.make('New sign-in').type('signin').category('security')
    )
    const critical = await manager.store(
      me,
      InboxMessage.make('Password reset').type('reset')[MARK_CRITICAL]()
    )
    assert.isFalse(locked!.quiet)
    assert.isFalse(critical!.quiet)
  })

  // Fails if the hours ignore the person's zone.
  test("the hours are the person's, in their zone", async ({ assert }) => {
    const { manager, writeSettings, setNow } = await setup({
      ...HOURS,
      timezoneOf: () => 'America/Sao_Paulo',
    })
    await writeSettings(ON)
    // 06:30 in São Paulo, 09:30 UTC.
    setNow('2027-01-13T09:30:00Z')
    assert.isTrue((await manager.store(me, comment()))!.quiet)
    // 07:00 there.
    setNow('2027-01-13T10:00:00Z')
    assert.isFalse((await manager.store(me, comment()))!.quiet)
  })

  // Fails if hours the person never turned on quiet anything, or cost more than the settings row.
  test('hours the person did not turn on: no quiet, one read, the zone never asked', async ({
    assert,
  }) => {
    let asked = 0
    const { manager, statements, setNow } = await setup({
      ...HOURS,
      timezoneOf: () => {
        asked++
        return 'UTC'
      },
    })
    setNow('2027-01-13T23:30:00Z')

    let row: Awaited<ReturnType<typeof manager.store>> = null
    const sql = await statements(async () => {
      row = await manager.store(me, comment())
    })

    assert.isFalse(row!.quiet)
    assert.equal(asked, 0)
    assert.lengthOf(
      sql.filter((statement) => statement.includes('inbox_preferences')),
      1
    )
  })

  // Off = zero cost: neither hours nor pause configured, nothing is read.
  test('with hours and pause off a send reads no settings', async ({ assert }) => {
    const { manager, statements, writeSettings, setNow } = await setup({
      categories: HOURS.categories,
    })
    await writeSettings(ON)
    setNow('2027-01-13T23:30:00Z')

    const sql = await statements(() => manager.store(me, comment()))

    assert.isFalse(sql.some((statement) => statement.includes('inbox_preferences')))
  })

  // Fails if a read that fails costs the arrival, or logs more than identifiers.
  test('a read that fails stores with sound and logs identifiers only', async ({ assert }) => {
    const { db, manager, logged, writeSettings, setNow } = await setup()
    await writeSettings(ON)
    setNow('2027-01-13T23:30:00Z')
    const table = manager.config.preferencesTable
    manager.config.preferencesTable = 'inbox_preferences_missing'
    try {
      assert.isFalse((await manager.store(me, comment()))!.quiet)
      await db.transaction(async (trx) => {
        assert.isFalse((await manager.store(me, comment().useTransaction(trx)))!.quiet)
      })
    } finally {
      manager.config.preferencesTable = table
    }
    const reads = logged.filter((entry) => /notification hours failed/.test(String(entry.args[1])))
    assert.lengthOf(reads, 2)
    const [fields] = reads[0].args as [Record<string, any>]
    assert.deepEqual(Object.keys(fields).sort(), ['err', 'owner'])
    assert.deepEqual(fields.owner, { type: 'users', id: '1', tenantId: null })
    assert.includeMembers(['code', 'name'], Object.keys(fields.err))
  })
})

test.group('Notification hours | push', (group) => {
  const opened: PushApp[] = []
  group.each.teardown(async () => {
    for (const made of opened.splice(0)) await made.close()
  })

  // Fails if an arrival outside the hours is pushed, or kept to push later (decision 25).
  test('an arrival outside the hours pushes nothing; within, or locked, it pushes', async ({
    assert,
  }) => {
    const made = await pushApp({ inbox: HOURS })
    opened.push(made)
    const { manager, device, service, db } = made
    let now = Date.parse('2027-01-13T23:30:00Z')
    manager[INBOX_TEST_HOOKS]().setClock(() => now)
    await device(me)
    const stamp = sqlDateTime(db.connection(), new Date())
    await db.table('inbox_preferences').insert({
      notifiable_type: 'users',
      notifiable_id: '1',
      tenant_id: '',
      category: '*',
      channel: '*',
      enabled: null,
      settings: JSON.stringify(ON),
      created_at: stamp,
      updated_at: stamp,
    })

    await manager.store(me, comment().push())
    await manager.push.settled()
    assert.lengthOf(service.received, 0)

    await manager.store(me, InboxMessage.make('Sign-in').type('signin').category('security').push())
    await manager.push.settled()
    assert.lengthOf(service.received, 1)

    now = WEDNESDAY_10
    await manager.store(me, comment().push())
    await manager.push.settled()
    assert.lengthOf(service.received, 2)
  })
})

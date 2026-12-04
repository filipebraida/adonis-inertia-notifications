import { test } from '@japa/runner'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { v7 } from 'uuid'

import { DIGEST_TEST_HOOKS } from '../../src/digests/digest_manager.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import { DIALECT } from '../helpers.js'
import { closeHoldApps } from './hold_app.js'
import { Note, owner, person, SEND, sendApp } from './send_app.js'

/**
 * Rescheduling (Task 7 of Stage 6), after the reference's
 * `REF/src/Digest.php:186-256` and its tests (`DigestTest.php:481,497,
 * 515,536`, `PauseTest.php:219-368`, `NotificationHoursTest.php:326,337`):
 * a change of a frequency, of the zone, a pause, a resume or a change of
 * the hours moves the `send_at` of the held items, and never a row a
 * sender claimed. On a fake clock (the hold app's: Wednesday 2027-01-13
 * 10:00 UTC), on SQLite, Postgres and MySQL 8.
 */

const me = owner('1')
const THURSDAY_8 = '2027-01-14T08:00:00.000Z'
const MONDAY_8 = '2027-01-18T08:00:00.000Z'

/** The held items' times, oldest first, with their tenant and category. */
async function times(app: Awaited<ReturnType<typeof sendApp>>) {
  const items = await app.items()
  return items.map((item) => ({
    tenant: item.tenantId,
    category: item.category,
    digestAt: item.digestAt,
    sendAt: item.sendAt,
  }))
}

/** The first held item's `send_at`. */
async function firstSendAt(app: Awaited<ReturnType<typeof sendApp>>) {
  const [first] = await times(app)
  return first.sendAt
}

/** The first held item's `send_at`, read with its claim. */
async function firstClaimSendAt(app: Awaited<ReturnType<typeof sendApp>>) {
  const [first] = await app.claims()
  return first.sendAt
}

test.group('reschedule | frequency', (group) => {
  group.each.teardown(closeHoldApps)

  // REF DigestTest.php:481. Fails if a new frequency leaves the items at the
  // old digest, or `instant` leaves them waiting instead of the next run.
  test('daily to weekly moves the items; back to instant they go with the next sendDue', async ({
    assert,
  }) => {
    const app = await sendApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    assert.deepEqual(await times(app), [
      { tenant: '', category: 'billing', digestAt: THURSDAY_8, sendAt: THURSDAY_8 },
    ])

    await app.manager.setPreferences(me, { frequencies: { billing: 'weekly' } })
    assert.deepEqual(await times(app), [
      { tenant: '', category: 'billing', digestAt: MONDAY_8, sendAt: MONDAY_8 },
    ])

    await app.manager.setPreferences(me, { frequencies: { billing: 'instant' } })
    assert.deepEqual(await times(app), [
      { tenant: '', category: 'billing', digestAt: null, sendAt: '2027-01-13T10:00:00.000Z' },
    ])
    assert.include(await app.sendDue('2027-01-13T10:01:00Z'), { owners: 1, sent: 1 })
    assert.lengthOf(app.digests(), 1)
    assert.lengthOf(await app.items(), 0)
  })

  // REF DigestTest.php:515. Fails if a frequency change moves another
  // category, or the same category of another tenant (decision 1).
  test('only the category whose frequency changed, in its tenant, moves', async ({ assert }) => {
    const app = await sendApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily', team: 'daily' } })
    await app.manager.savePreferences(owner('1', 'acme'), { frequencies: { billing: 'daily' } })
    for (const category of ['billing', 'team']) {
      await app.facteur.notification(Note).params({ category }).to(person('1')).send()
    }
    await app.facteur.notification(Note).params({}).to(person('1')).tenant('acme').send()

    await app.manager.setPreferences(me, { frequencies: { team: 'weekly' } })
    assert.deepEqual(await times(app), [
      { tenant: '', category: 'billing', digestAt: THURSDAY_8, sendAt: THURSDAY_8 },
      { tenant: '', category: 'team', digestAt: MONDAY_8, sendAt: MONDAY_8 },
      { tenant: 'acme', category: 'billing', digestAt: THURSDAY_8, sendAt: THURSDAY_8 },
    ])

    await app.manager.setPreferences(owner('1', 'acme'), { frequencies: { billing: 'hourly' } })
    assert.deepEqual(await times(app), [
      { tenant: '', category: 'billing', digestAt: THURSDAY_8, sendAt: THURSDAY_8 },
      { tenant: '', category: 'team', digestAt: MONDAY_8, sendAt: MONDAY_8 },
      {
        tenant: 'acme',
        category: 'billing',
        digestAt: '2027-01-13T11:00:00.000Z',
        sendAt: '2027-01-13T11:00:00.000Z',
      },
    ])
  })

  // Fails if the public method moves what it should not, or answers a wrong count.
  test('reschedule(target, { category }) answers how many items it moved', async ({ assert }) => {
    const app = await sendApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    // The frequency written under the manager's feet: nothing moved yet.
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    assert.equal(await app.manager.digests.reschedule(me, { category: 'billing' }), 0)
    assert.equal(await app.manager.digests.reschedule(me, { category: 'team' }), 0)
    await app.db
      .from('inbox_preferences')
      .where({ notifiable_id: '1', category: 'billing', channel: '*' })
      .update({ settings: JSON.stringify({ frequency: 'weekly' }) })
    assert.equal(await app.manager.digests.reschedule(me, { category: 'billing' }), 2)
    for (const item of await times(app)) assert.equal(item.sendAt, MONDAY_8)
  })
})

test.group('reschedule | zone', (group) => {
  group.each.teardown(closeHoldApps)

  // REF DigestTest.php:497. Fails if a saved zone leaves an item at the
  // digest time of the old zone, in any tenant of the person.
  test('a new saved zone moves every item of the person, in every tenant', async ({ assert }) => {
    const app = await sendApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.manager.savePreferences(owner('1', 'acme'), { frequencies: { team: 'weekly' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    await app.facteur
      .notification(Note)
      .params({ category: 'team' })
      .to(person('1'))
      .tenant('acme')
      .send()

    // 10:00 UTC is 19:00 in Tokyo: the next 08:00 there is Thursday's.
    await app.manager.setPreferences(me, { timezone: 'Asia/Tokyo' })
    assert.deepEqual(await times(app), [
      {
        tenant: '',
        category: 'billing',
        digestAt: '2027-01-13T23:00:00.000Z',
        sendAt: '2027-01-13T23:00:00.000Z',
      },
      {
        tenant: 'acme',
        category: 'team',
        digestAt: '2027-01-17T23:00:00.000Z',
        sendAt: '2027-01-17T23:00:00.000Z',
      },
    ])
  })

  // REF DigestTest.php:497,536 and decision 5. Fails if a saved zone moves
  // items while the app's hook decides the zone, or if the app cannot move
  // them once its hook answers another zone.
  test('under the timezoneOf hook a saved zone moves nothing; timezoneChanged moves', async ({
    assert,
  }) => {
    let zone = 'UTC'
    const app = await sendApp({ ...SEND, timezoneOf: () => zone })
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()

    await app.manager.setPreferences(me, { timezone: 'Asia/Tokyo' })
    assert.equal(await firstSendAt(app), THURSDAY_8)

    zone = 'Asia/Kolkata'
    // 08:00 in Kolkata is 02:30 UTC (+05:30).
    assert.equal(await app.manager.digests.reschedule(me, { timezoneChanged: true }), 1)
    assert.equal(await firstSendAt(app), '2027-01-14T02:30:00.000Z')
  })
})

test.group('reschedule | pause and hours', (group) => {
  group.each.teardown(closeHoldApps)

  // Review Focus 5, REF PauseTest.php:233,282. Fails if a pause that moves
  // leaves the mail at its old end, or lands it outside the hours.
  test('a pause pushes the instant mail to its end, then to the next opening of the hours', async ({
    assert,
  }) => {
    const app = await sendApp()
    await app.hoursOn()
    await app.manager.pause(me, new Date('2027-01-13T12:00:00Z'))
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    assert.lengthOf(app.mail.sent, 0)
    assert.deepEqual(await times(app), [
      { tenant: '', category: 'billing', digestAt: null, sendAt: '2027-01-13T12:00:00.000Z' },
    ])

    // Paused again, until after the hours close (22:00): the next opening.
    await app.manager.pause(me, new Date('2027-01-13T23:30:00Z'))
    assert.equal(await firstSendAt(app), '2027-01-14T07:00:00.000Z')

    app.setNow('2027-01-14T06:59:00Z')
    assert.include(await app.sendDue('2027-01-14T06:59:00Z'), { owners: 0 })
    app.setNow('2027-01-14T07:00:00Z')
    assert.include(await app.sendDue('2027-01-14T07:00:00Z'), { sent: 1 })
  })

  // Review Focus 5, REF PauseTest.php:308. Fails if a digest that comes due
  // during a pause goes out before it ends.
  test('a digest due during a pause waits for its end', async ({ assert }) => {
    const app = await sendApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()

    await app.manager.pause(me, new Date('2027-01-14T09:30:00Z'))
    assert.deepEqual(await times(app), [
      { tenant: '', category: 'billing', digestAt: THURSDAY_8, sendAt: '2027-01-14T09:30:00.000Z' },
    ])

    app.setNow(THURSDAY_8)
    assert.include(await app.sendDue(THURSDAY_8), { owners: 0 })
    app.setNow('2027-01-14T09:30:00Z')
    assert.include(await app.sendDue('2027-01-14T09:30:00Z'), { sent: 1 })
  })

  // Review Focus 5, REF PauseTest.php:219,337. Fails if a resume leaves the
  // mail waiting for the old end, sends a digest not due yet, or keeps a
  // digest that came due during the pause.
  test('resuming releases what is due and puts the rest back at its digest', async ({ assert }) => {
    const app = await sendApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily', team: 'weekly' } })
    await app.manager.pause(me, new Date('2027-01-14T20:00:00Z'))
    for (const category of ['billing', 'product', 'team']) {
      await app.facteur.notification(Note).params({ category }).to(person('1')).send()
    }
    assert.deepEqual(await times(app), [
      {
        tenant: '',
        category: 'billing',
        digestAt: THURSDAY_8,
        sendAt: '2027-01-14T20:00:00.000Z',
      },
      { tenant: '', category: 'product', digestAt: null, sendAt: '2027-01-14T20:00:00.000Z' },
      { tenant: '', category: 'team', digestAt: MONDAY_8, sendAt: MONDAY_8 },
    ])

    // Thursday 09:00: the daily digest came due during the pause.
    app.setNow('2027-01-14T09:00:00Z')
    assert.isTrue(await app.manager.resume(me))
    assert.deepEqual(await times(app), [
      {
        tenant: '',
        category: 'billing',
        digestAt: THURSDAY_8,
        sendAt: '2027-01-14T09:00:00.000Z',
      },
      { tenant: '', category: 'product', digestAt: null, sendAt: '2027-01-14T09:00:00.000Z' },
      { tenant: '', category: 'team', digestAt: MONDAY_8, sendAt: MONDAY_8 },
    ])
    assert.include(await app.sendDue('2027-01-14T09:00:00Z'), { sent: 1 })
    assert.equal(app.digests()[0].digest.count, 2)
    assert.lengthOf(await app.items(), 1)
  })

  // Review Focus 5, REF NotificationHoursTest.php:326. Fails if the mail
  // waits for the hours after they were turned off.
  test('turning the hours off releases the mail with the next minute', async ({ assert }) => {
    const app = await sendApp()
    await app.hoursOn()
    app.setNow('2027-01-13T23:00:00Z')
    await app.facteur.notification(Note).params({ category: 'product' }).to(person('1')).send()
    assert.equal(await firstSendAt(app), '2027-01-14T07:00:00.000Z')

    await app.manager.setPreferences(me, { notificationHours: { enabled: false } })
    assert.equal(await firstSendAt(app), '2027-01-13T23:00:00.000Z')
    assert.include(await app.sendDue('2027-01-13T23:01:00Z'), { sent: 1 })
  })

  // REF NotificationHoursTest.php:337. Fails if a digest that came due
  // outside the hours keeps waiting for them once they are off.
  test('a digest that came due outside the hours goes with the next run once they are off', async ({
    assert,
  }) => {
    const app = await sendApp()
    await app.hoursOn({ thursday: ['12:00-20:00'] })
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    assert.deepEqual(await times(app), [
      { tenant: '', category: 'billing', digestAt: THURSDAY_8, sendAt: '2027-01-14T12:00:00.000Z' },
    ])

    app.setNow('2027-01-14T09:00:00Z')
    await app.manager.setPreferences(me, { notificationHours: { enabled: false } })
    assert.equal(await firstSendAt(app), '2027-01-14T09:00:00.000Z')
    assert.include(await app.sendDue('2027-01-14T09:00:00Z'), { sent: 1 })
  })

  // Fails if a change of the hours leaves the items at the old opening.
  test('changing the hours moves the items, both ways', async ({ assert }) => {
    const app = await sendApp()
    await app.hoursOn()
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    assert.equal(await firstSendAt(app), THURSDAY_8)

    await app.manager.setPreferences(me, {
      notificationHours: { days: { thursday: ['09:00-17:00'] } },
    })
    assert.deepEqual(await times(app), [
      { tenant: '', category: 'billing', digestAt: THURSDAY_8, sendAt: '2027-01-14T09:00:00.000Z' },
    ])
    await app.manager.setPreferences(me, {
      notificationHours: { days: { thursday: ['07:00-22:00'] } },
    })
    assert.equal(await firstSendAt(app), THURSDAY_8)
  })

  // REF PauseTest.php:352. Fails if a pause after a frequency change puts the
  // item back at the old frequency's digest.
  test('a pause keeps the digest of the new frequency', async ({ assert }) => {
    const app = await sendApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'weekly' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    await app.manager.setPreferences(me, { frequencies: { billing: 'daily' } })
    await app.manager.pause(me, new Date('2027-01-13T10:30:00Z'))
    assert.deepEqual(await times(app), [
      { tenant: '', category: 'billing', digestAt: THURSDAY_8, sendAt: THURSDAY_8 },
    ])
  })

  // Decision 25: fails if a pause moves a held push (it is dropped when
  // due during a pause, never kept for its end). A `redeliver` item moves:
  // tests/digests/unless_read.spec.ts.
  test('a held push does not move', async ({ assert }) => {
    const app = await sendApp()
    await app.manager.hold(me, {
      sendId: v7(),
      kind: 'push',
      channel: 'push',
      category: 'billing',
      data: {},
      key: null,
      group: null,
      unlessRead: false,
      inInbox: false,
      digestAt: null,
      sendAt: new Date('2027-01-13T10:05:00Z'),
    })
    await app.manager.pause(me, new Date('2027-01-13T12:00:00Z'))
    assert.equal(await firstSendAt(app), '2027-01-13T10:05:00.000Z')
  })
})

test.group('reschedule | daylight saving', (group) => {
  group.each.teardown(closeHoldApps)

  // Review Focus 3. New York springs forward on Sunday 2027-03-14. Fails if
  // a digest moved before the change lands an hour off after it.
  test('a daily digest set before the change lands at 08:00 local after it', async ({ assert }) => {
    const app = await sendApp(
      { ...SEND, timezoneOf: () => 'America/New_York' },
      { now: Date.parse('2027-03-12T15:00:00Z') }
    )
    await app.manager.savePreferences(me, { frequencies: { billing: 'weekly' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    // Monday 08:00 EDT.
    assert.equal(await firstSendAt(app), '2027-03-15T12:00:00.000Z')

    // Saturday 18:00 EST: the next 08:00 is Sunday's, in EDT.
    app.setNow('2027-03-13T23:00:00Z')
    await app.manager.setPreferences(me, { frequencies: { billing: 'daily' } })
    assert.equal(await firstSendAt(app), '2027-03-14T12:00:00.000Z')

    assert.include(await app.sendDue('2027-03-14T11:59:00Z'), { owners: 0 })
    assert.include(await app.sendDue('2027-03-14T12:00:00Z'), { sent: 1 })
  })
})

// Task 7 review m-7: the fall-back, the retry and the backoff.
test.group('reschedule | review m-7', (group) => {
  group.each.teardown(closeHoldApps)

  // Review Focus 3. New York falls back on Sunday 2027-11-07 (02:00 EDT →
  // 01:00 EST). Fails if a digest moved on the Saturday lands an hour off.
  test('daylight saving fall-back: a daily digest set the day before lands at 08:00 EST', async ({
    assert,
  }) => {
    const app = await sendApp(
      { ...SEND, timezoneOf: () => 'America/New_York' },
      { now: Date.parse('2027-11-05T15:00:00Z') }
    )
    await app.manager.savePreferences(me, { frequencies: { billing: 'weekly' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    // Monday 08:00 EST.
    assert.equal(await firstSendAt(app), '2027-11-08T13:00:00.000Z')

    // Saturday 18:00 EDT: the next 08:00 is Sunday's, in EST.
    app.setNow('2027-11-06T22:00:00Z')
    await app.manager.setPreferences(me, { frequencies: { billing: 'daily' } })
    assert.equal(await firstSendAt(app), '2027-11-07T13:00:00.000Z')

    assert.include(await app.sendDue('2027-11-07T12:59:00Z'), { owners: 0 })
    assert.include(await app.sendDue('2027-11-07T13:00:00Z'), { sent: 1 })
  })

  // Fails if a reschedule that a deadlock rolled back is not run again.
  test('a deadlock runs the reschedule again', async ({ assert }) => {
    const app = await sendApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'weekly' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    let calls = 0
    hooks.beforeMove(async () => {
      if (++calls === 1) {
        throw Object.assign(new Error('Deadlock found'), { code: 'ER_LOCK_DEADLOCK', errno: 1213 })
      }
    })
    try {
      await app.manager.setPreferences(me, { frequencies: { billing: 'daily' } })
    } finally {
      hooks.beforeMove(null)
    }
    assert.equal(calls, 2)
    assert.equal(await firstSendAt(app), THURSDAY_8)
  })

  // The rule: a reschedule does not keep a backoff. On a pause, a resume or
  // an hours change, a failing item goes at its digest or now (past the
  // quiet), its tries kept so prune still bounds it; on a frequency or zone
  // change, at the next digest. Fails if the backoff survives the change.
  test('an item in backoff goes at its new time, its tries kept', async ({ assert }) => {
    const app = await sendApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    await app.db.from(app.manager.config.digestTable).update({
      attempts: 4,
      send_at: sqlDateTime(app.db.connection(), new Date('2027-01-14T08:08:00Z')),
    })
    app.setNow('2027-01-14T08:01:00Z')
    await app.manager.pause(me, new Date('2027-01-14T08:30:00Z'))
    assert.equal(await firstSendAt(app), '2027-01-14T08:30:00.000Z')
    await app.manager.resume(me)
    assert.equal(await firstSendAt(app), '2027-01-14T08:01:00.000Z')
    const [row] = await app.db.from(app.manager.config.digestTable).select('attempts')
    assert.equal(Number(row.attempts), 4)
  })
})

test.group('reschedule | claimed rows', (group) => {
  group.each.teardown(closeHoldApps)

  async function dailyDue() {
    const app = await sendApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    return app
  }

  // Review Focus 2. Fails if a reschedule writes a row another sender holds
  // under a live claim, or never moves it once the lease ended.
  test('a live claim of another sender is left alone; once it ends the row moves', async ({
    assert,
  }) => {
    const app = await dailyDue()
    await app.claimAll(v7(), '2027-01-13T10:10:00Z')

    await app.manager.setPreferences(me, { frequencies: { billing: 'weekly' } })
    assert.equal(await firstClaimSendAt(app), THURSDAY_8)

    app.setNow('2027-01-13T10:10:01Z')
    assert.equal(await app.manager.digests.reschedule(me, { category: 'billing' }), 1)
    assert.equal(await firstClaimSendAt(app), MONDAY_8)
  })

  // Review Focus 2. Fails if the reschedule's write ignores a claim made
  // after it read the items (its UPDATE must check the claim again).
  test('a claim between the read and the write of a reschedule is left alone', async ({
    assert,
  }) => {
    const app = await dailyDue()
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    const token = v7()
    hooks.beforeMove(async (trx: QueryClientContract) => {
      // SQLite has one connection, which the reschedule holds: the claim
      // goes through it, as a sender's would once the reschedule committed.
      const client = DIALECT === 'sqlite' ? trx : app.db.connection()
      await client
        .from(app.manager.config.digestTable)
        .update({ claimed_by: token, claimed_until: sqlDateTime(client, new Date(THURSDAY_8)) })
    })
    try {
      assert.equal(await app.manager.digests.reschedule(me, { timezoneChanged: true }), 0)
      await app.manager.setPreferences(me, { frequencies: { billing: 'weekly' } })
    } finally {
      hooks.beforeMove(null)
    }
    const [claim] = await app.claims()
    assert.equal(claim.claimedBy, token)
    assert.equal(claim.sendAt, THURSDAY_8)
  })

  // Review Focus 2. Fails if a change made while a digest is being sent
  // moves the claimed row, or the item goes out a second time later.
  test('a change during a send leaves the claimed rows; the digest goes once', async ({
    assert,
  }) => {
    const app = await dailyDue()
    app.setNow(THURSDAY_8)
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    let during: Awaited<ReturnType<typeof app.claims>> = []
    hooks.beforeForget(async () => {
      await app.manager.setPreferences(me, { frequencies: { billing: 'weekly' } })
      await app.manager.pause(me, new Date('2027-01-14T12:00:00Z'))
      during = await app.claims()
    })
    try {
      assert.include(await app.sendDue(THURSDAY_8), { sent: 1 })
    } finally {
      hooks.beforeForget(null)
    }
    assert.lengthOf(during, 1)
    assert.isString(during[0].claimedBy)
    assert.equal(during[0].sendAt, THURSDAY_8)
    assert.lengthOf(await app.items(), 0)

    for (const at of ['2027-01-14T12:00:00Z', MONDAY_8, '2027-01-18T08:20:00Z']) {
      app.setNow(at)
      assert.include(await app.sendDue(at), { owners: 0 })
    }
    assert.lengthOf(app.digests(), 1)
  })

  // Review Focus 2, on the databases with more than one connection: a whole
  // sendDue() runs inside a reschedule, between its read and its write.
  // SQLite's one connection is the reschedule's until it commits.
  test('a sendDue() run between the read and the write of a reschedule sends once', async ({
    assert,
  }) => {
    if (DIALECT === 'sqlite') return
    const app = await dailyDue()
    app.setNow(THURSDAY_8)
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    hooks.beforeMove(async () => {
      assert.include(await app.sendDue(THURSDAY_8), { sent: 1 })
    })
    try {
      await app.manager.setPreferences(me, { frequencies: { billing: 'weekly' } })
    } finally {
      hooks.beforeMove(null)
    }
    assert.lengthOf(await app.items(), 0)
    app.setNow(MONDAY_8)
    assert.include(await app.sendDue(MONDAY_8), { owners: 0 })
    assert.lengthOf(app.digests(), 1)
  })

  // The same race without a seam, a few times: whatever wins, one digest.
  test('a reschedule and a sendDue() at once: one digest in the end', async ({ assert }) => {
    for (let round = 0; round < 3; round++) {
      const app = await dailyDue()
      app.setNow(THURSDAY_8)
      await Promise.all([
        app.sendDue(THURSDAY_8),
        app.manager.setPreferences(me, { frequencies: { billing: 'weekly' } }),
      ])
      app.setNow(MONDAY_8)
      await app.sendDue(MONDAY_8)
      assert.lengthOf(app.digests(), 1)
      assert.lengthOf(await app.items(), 0)
      await closeHoldApps()
    }
  })
})

test.group('reschedule | failing and off', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if a failing reschedule fails the save, the pause or the resume,
  // loses an item, or logs more than identifiers.
  test('a reschedule that fails keeps the save and the items, logged with identifiers only', async ({
    assert,
  }) => {
    const app = await sendApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    const digests = app.manager.digests as unknown as Record<string, unknown>
    digests.rescheduleChanges = async () => {
      throw Object.assign(new Error('select secret from x.test'), { code: 'ECONNRESET' })
    }

    const answer = await app.manager.setPreferences(me, { frequencies: { billing: 'weekly' } })
    assert.equal(answer.categories.find((c) => c.key === 'billing')?.frequency, 'weekly')
    await app.manager.pause(me, new Date('2027-01-14T12:00:00Z'))
    assert.isTrue(await app.manager.resume(me))
    assert.deepEqual(await times(app), [
      { tenant: '', category: 'billing', digestAt: THURSDAY_8, sendAt: THURSDAY_8 },
    ])

    const errors = app.logged.filter((entry) => entry.level === 'error')
    assert.lengthOf(errors, 3)
    for (const entry of errors) {
      assert.deepEqual(entry.args[0], {
        owner: { type: 'users', id: '1', tenantId: null },
        err: { name: 'Error', code: 'ECONNRESET' },
      })
      assert.notInclude(JSON.stringify(entry.args), 'secret')
    }
    // The item still goes, at its old time.
    app.setNow(THURSDAY_8)
    assert.include(await app.sendDue(THURSDAY_8), { sent: 1 })
  })

  // "Off = zero cost": fails if a save, a pause or a resume of an app
  // without digests runs a query more than before Task 7.
  test('without digests a save, a pause and a resume run the queries they ran before', async ({
    assert,
  }) => {
    const app = await sendApp({ ...SEND, digests: false })
    const save = await app.statements(() =>
      app.manager.setPreferences(me, {
        channels: { mail: false },
        notificationHours: { enabled: true },
      })
    )
    const pause = await app.statements(() =>
      app.manager.pause(me, new Date('2027-01-14T12:00:00Z'))
    )
    const resume = await app.statements(() => app.manager.resume(me))
    for (const sql of [...save, ...pause, ...resume]) {
      assert.notInclude(sql, 'inbox_digest_items')
    }
    assert.deepEqual(
      [save.length, pause.length, resume.length],
      BEFORE_TASK_7[DIALECT],
      JSON.stringify({ save, pause, resume })
    )
    assert.equal(await app.manager.digests.reschedule(me, { timezoneChanged: true }), 0)
    assert.lengthOf(await app.statements(() => app.manager.digests.reschedule(me)), 0)
  })
})

/**
 * The statements of those three calls at `814a980`, before Task 7, the same
 * on the three databases (`BEGIN` and `COMMIT` included).
 */
const BEFORE_TASK_7: Record<typeof DIALECT, [number, number, number]> = {
  sqlite: [9, 5, 5],
  pg: [9, 5, 5],
  mysql: [9, 5, 5],
}

/**
 * Resolves once another session of the test database waits on a row lock
 * (Postgres `pg_stat_activity`, MySQL `information_schema.innodb_trx`);
 * rejects after 1.5 s (below the test's timeout, so the reason shows).
 */
async function lockWaiter(db: Awaited<ReturnType<typeof sendApp>>['db']) {
  const sql =
    DIALECT === 'pg'
      ? "select count(*) as waiting from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()"
      : "select count(*) as waiting from information_schema.innodb_trx where trx_state = 'LOCK WAIT'"
  for (let tries = 0; tries < 150; tries++) {
    const result = await db.rawQuery(sql)
    const rows = DIALECT === 'pg' ? result.rows : result[0]
    if (Number(rows[0].waiting) > 0) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('no session waited on a lock within 1.5 s')
}

// Task 7 review m-4 and m-7: the reschedule's own serialisation and retry.
test.group('reschedule | serialised', (group) => {
  group.each.teardown(closeHoldApps)

  // Task 8 review m-3. Fails if a reschedule inserts (INSERT IGNORE on
  // MySQL takes a shared lock, and the FOR UPDATE after it deadlocks) when
  // the person's row is already there; it still makes a missing one.
  test("the person's row is read first and inserted only when missing", async ({ assert }) => {
    const app = await sendApp()
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    await app.pauseUntil('2027-01-13T12:00:00Z')
    const inserts = (sql: string[]) => sql.filter((one) => /^\s*insert/i.test(one))
    assert.deepEqual(inserts(await app.statements(() => app.manager.digests.reschedule(me))), [])

    await app.db
      .from('inbox_preferences')
      .where({ notifiable_id: '1', tenant_id: '', category: '*', channel: '*' })
      .delete()
    assert.lengthOf(inserts(await app.statements(() => app.manager.digests.reschedule(me))), 1)
  })

  // m-4. Fails on Postgres and MySQL if two quick frequency saves of a
  // person who has no settings row leave the items at the first save's
  // time: its reschedule, slower, wrote last. SQLite has one writer.
  test('two quick frequency saves without a person row end at the last one', async ({ assert }) => {
    if (DIALECT === 'sqlite') return
    const app = await sendApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'weekly' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    const personRow = () =>
      app.db
        .from('inbox_preferences')
        .where({ notifiable_id: '1', tenant_id: '', category: '*', channel: '*' })
        .first()
    // As before this fix: a person who never paused nor saved a zone or hours.
    await app.db
      .from('inbox_preferences')
      .where({ notifiable_id: '1', tenant_id: '', category: '*', channel: '*' })
      .delete()
    assert.notExists(await personRow())

    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    let second: Promise<unknown> | null = null
    hooks.beforeMove(async () => {
      if (second !== null) return
      // The second save commits, and reschedules, while the first one's
      // reschedule has read the items and not written them yet.
      second = app.manager.setPreferences(me, { frequencies: { billing: 'hourly' } })
      // A barrier, not a sleep (Task 8 review m-10): go on once the second
      // reschedule waits on this one's lock. Without the serialisation it
      // never waits, and the barrier fails the test.
      await lockWaiter(app.db)
    })
    try {
      await app.manager.setPreferences(me, { frequencies: { billing: 'daily' } })
      await second
    } finally {
      hooks.beforeMove(null)
    }
    assert.deepEqual(await times(app), [
      {
        tenant: '',
        category: 'billing',
        digestAt: '2027-01-13T11:00:00.000Z',
        sendAt: '2027-01-13T11:00:00.000Z',
      },
    ])
  })
})

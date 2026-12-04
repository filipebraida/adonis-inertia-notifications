import { test } from '@japa/runner'
import { Notification } from '@facteurjs/core/types'
import { v7 } from 'uuid'

import { holdDecision, type HeldItemInput } from '../../src/digests/hold.js'
import { DEFAULT_HOURS } from '../../src/digests/hours.js'
import { loadLuxon } from '../../src/digests/luxon.js'
import { createZoneMath } from '../../src/digests/zone_math.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { parseSqlDateTime } from '../../src/inbox/inbox_query.js'
import { INBOX_TEST_HOOKS, MARK_INBOX_VERDICT, MARK_SEND_ID } from '../../src/inbox/internal.js'
import { replicaBehind } from '../helpers.js'
import { withInboxRules } from '../../src/inbox/with_inbox_rules.js'
import {
  CardDeclined,
  closeHoldApps,
  HOLD,
  holdApp,
  InvoicePaid,
  InvoicePaidMailFirst,
  InvoicePaidWithoutRules,
  type HoldParams,
  MailOnly,
  me,
  member,
  Notice,
} from './hold_app.js'

/**
 * Holding a mail on send (Task 5 of Stage 6), after the reference's
 * `REF/src/Listeners/HoldForDigest.php`, `REF/src/Digest.php:78-104` and
 * `REF/tests/DigestTest.php:1-140,260,638`: `withInboxRules()` keeps the
 * mail of a category received in a digest, or of a person paused or
 * outside their notification hours, in `inbox_digest_items`, while the
 * inbox stores the notification at once under the send's id.
 */

const UTC_SCHEDULE = { time: '08:00', weekday: 'monday' as const }
const at = (iso: string) => new Date(iso)
const NINE_TO_FIVE = {
  monday: ['09:00-17:00'],
  tuesday: ['09:00-17:00'],
  wednesday: ['09:00-17:00'],
  thursday: ['09:00-17:00'],
  friday: ['09:00-17:00'],
  saturday: ['09:00-17:00'],
  sunday: ['09:00-17:00'],
}

test.group('hold | the decision', () => {
  async function decide(input: {
    frequency: 'instant' | 'hourly' | 'daily' | 'weekly' | null
    pausedUntil?: string
    hours?: Record<string, string[]>
    zone?: string
    now: string
  }) {
    const math = createZoneMath(await loadLuxon())
    const decision = holdDecision({
      frequency: input.frequency,
      quiet: {
        pausedUntil: input.pausedUntil ? at(input.pausedUntil) : null,
        hours: (input.hours as typeof DEFAULT_HOURS | undefined) ?? null,
      },
      zone: input.zone ?? 'UTC',
      schedule: UTC_SCHEDULE,
      math,
      now: at(input.now),
    })
    return decision
      ? {
          kind: decision.kind,
          digestAt: decision.digestAt?.toISOString() ?? null,
          sendAt: decision.sendAt.toISOString(),
        }
      : null
  }

  // Fails if an instant category within the hours and not paused is held.
  test('instant, not paused, within the hours: sent at once', async ({ assert }) => {
    assert.isNull(await decide({ frequency: 'instant', now: '2027-01-13T10:00:00Z' }))
    assert.isNull(await decide({ frequency: null, now: '2027-01-13T10:00:00Z' }))
    assert.isNull(
      await decide({ frequency: 'instant', hours: DEFAULT_HOURS, now: '2027-01-13T10:00:00Z' })
    )
  })

  // Fails if a digest frequency is not held until its next digest.
  test('a digest frequency waits for its next digest', async ({ assert }) => {
    assert.deepEqual(await decide({ frequency: 'daily', now: '2027-01-13T10:00:00Z' }), {
      kind: 'digest',
      digestAt: '2027-01-14T08:00:00.000Z',
      sendAt: '2027-01-14T08:00:00.000Z',
    })
    assert.deepEqual(await decide({ frequency: 'hourly', now: '2027-01-13T10:10:00Z' }), {
      kind: 'digest',
      digestAt: '2027-01-13T11:00:00.000Z',
      sendAt: '2027-01-13T11:00:00.000Z',
    })
    assert.deepEqual(await decide({ frequency: 'weekly', now: '2027-01-13T10:00:00Z' }), {
      kind: 'digest',
      digestAt: '2027-01-18T08:00:00.000Z',
      sendAt: '2027-01-18T08:00:00.000Z',
    })
  })

  // Fails if a paused instant category is sent, or waits past the pause.
  test('instant while paused waits for the end of the pause', async ({ assert }) => {
    assert.deepEqual(
      await decide({
        frequency: 'instant',
        pausedUntil: '2027-01-13T12:00:00Z',
        now: '2027-01-13T10:00:00Z',
      }),
      { kind: 'digest', digestAt: null, sendAt: '2027-01-13T12:00:00.000Z' }
    )
  })

  // Fails if an instant category outside the hours is sent, or waits past their start.
  test('instant outside the hours waits for the next start', async ({ assert }) => {
    assert.deepEqual(
      await decide({ frequency: 'instant', hours: DEFAULT_HOURS, now: '2027-01-13T23:00:00Z' }),
      { kind: 'digest', digestAt: null, sendAt: '2027-01-14T07:00:00.000Z' }
    )
    // The person's zone: 07:00 in São Paulo is 10:00 UTC.
    assert.deepEqual(
      await decide({
        frequency: 'instant',
        hours: DEFAULT_HOURS,
        zone: 'America/Sao_Paulo',
        now: '2027-01-13T09:00:00Z',
      }),
      { kind: 'digest', digestAt: null, sendAt: '2027-01-13T10:00:00.000Z' }
    )
  })

  // Fails if a digest whose time falls outside the hours is not pushed to their start.
  test('a digest whose time is outside the hours is pushed to their start', async ({ assert }) => {
    assert.deepEqual(
      await decide({ frequency: 'daily', hours: NINE_TO_FIVE, now: '2027-01-13T10:00:00Z' }),
      {
        kind: 'digest',
        digestAt: '2027-01-14T08:00:00.000Z',
        sendAt: '2027-01-14T09:00:00.000Z',
      }
    )
  })

  // Review Focus 5: pause, hours and digest together.
  test('a pause that ends outside the hours, with and without a digest', async ({ assert }) => {
    const base = {
      pausedUntil: '2027-01-13T23:30:00Z',
      hours: DEFAULT_HOURS,
      now: '2027-01-13T10:00:00Z',
    }
    // Instant: the end of the pause, moved to the next hours.
    assert.deepEqual(await decide({ ...base, frequency: 'instant' }), {
      kind: 'digest',
      digestAt: null,
      sendAt: '2027-01-14T07:00:00.000Z',
    })
    // Daily: its digest comes after the pause, within the hours.
    assert.deepEqual(await decide({ ...base, frequency: 'daily' }), {
      kind: 'digest',
      digestAt: '2027-01-14T08:00:00.000Z',
      sendAt: '2027-01-14T08:00:00.000Z',
    })
    // Hourly: the digest due during the pause waits for it, then for the hours.
    assert.deepEqual(await decide({ ...base, frequency: 'hourly' }), {
      kind: 'digest',
      digestAt: '2027-01-13T11:00:00.000Z',
      sendAt: '2027-01-14T07:00:00.000Z',
    })
    // A pause that ended is no pause.
    assert.isNull(
      await decide({ frequency: 'instant', pausedUntil: '2027-01-13T10:00:00Z', now: base.now })
    )
  })
})

test.group('hold | manager.hold()', (group) => {
  group.each.teardown(closeHoldApps)

  function item(overrides: Partial<HeldItemInput> = {}): HeldItemInput {
    return {
      sendId: v7(),
      kind: 'digest',
      channel: 'mail',
      category: 'billing',
      data: InboxMessage.make('Invoice paid').toData(),
      key: null,
      group: null,
      unlessRead: false,
      inInbox: true,
      digestAt: at('2027-01-14T08:00:00Z'),
      sendAt: at('2027-01-14T09:00:00Z'),
      ...overrides,
    }
  }

  // Fails if the item is not written with its owner, tenant and times as instants.
  test('writes the item for its owner and tenant', async ({ assert }) => {
    const { manager, items } = await holdApp()
    const held = item({ key: 'invoice-7', group: 'invoices' })
    await manager.hold({ type: 'users', id: '1', tenantId: 'org-9' }, held, null)
    await manager.hold(me, item({ digestAt: null, inInbox: false, unlessRead: true }), null)

    const [first, second] = await items()
    assert.deepEqual(first, {
      sendId: held.sendId,
      kind: 'digest',
      channel: 'mail',
      category: 'billing',
      itemKey: 'invoice-7',
      itemGroup: 'invoices',
      data: held.data as Record<string, unknown>,
      unlessRead: false,
      rowStored: false,
      inInbox: true,
      digestAt: '2027-01-14T08:00:00.000Z',
      sendAt: '2027-01-14T09:00:00.000Z',
      tenantId: 'org-9',
      owner: 'users:1',
    })
    assert.include(second, { tenantId: '', digestAt: null, inInbox: false, unlessRead: true })
  })

  // Fails if a send held twice (a builder run again with the same send id) keeps two items.
  test('the same send and channel held twice keeps one item', async ({ assert }) => {
    const { db, manager, items } = await holdApp()
    const held = item()
    await manager.hold(me, held, null)
    await manager.hold(me, { ...held, sendAt: at('2027-01-20T09:00:00Z') }, null)
    await db.transaction(async (trx) => {
      await manager.hold(me, held, trx)
    })
    const found = await items()
    assert.lengthOf(found, 1)
    // The first hold keeps its place.
    assert.equal(found[0].sendAt, '2027-01-14T09:00:00.000Z')
    // Another channel of the same send is its own item.
    await manager.hold(me, { ...held, channel: 'sms' }, null)
    assert.lengthOf(await items(), 2)
  })

  // Fails if a hold is not part of the send's transaction (three databases,
  // SQLite's one connection included: a write outside it would wait forever).
  test("is written in the caller's transaction, and goes with its rollback", async ({ assert }) => {
    const { db, manager, items } = await holdApp()
    await db
      .transaction(async (trx) => {
        await manager.hold(me, item(), trx)
        const seen = await trx.from(manager.config.digestTable).count('* as n').first()
        assert.equal(Number(seen.n), 1)
        throw new Error('rolled back')
      })
      .catch(() => {})
    assert.lengthOf(await items(), 0)

    await db.transaction(async (trx) => {
      await manager.hold(me, item(), trx)
    })
    assert.lengthOf(await items(), 1)
  })

  // Fails if a failing write aborts the caller's transaction (Postgres) instead of failing alone.
  test("a write that fails throws and keeps the caller's transaction", async ({ assert }) => {
    const { db, manager, rows } = await holdApp()
    manager.config.digestTable = 'inbox_digest_items_missing'
    await db.transaction(async (trx) => {
      await assert.rejects(() => manager.hold(me, item(), trx))
      await manager.store(me, InboxMessage.make('After').type('after').useTransaction(trx))
    })
    assert.lengthOf(await rows(), 1)
  })
})

test.group('hold | on send', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if a daily category is not held: the inbox row under the send id, the mail kept.
  test('a daily category stores the inbox row and holds the mail', async ({ assert }) => {
    const { facteur, manager, mail, items, rows } = await holdApp()
    await manager.savePreferences(me, { frequencies: { billing: 'daily' } })

    await facteur.notification(InvoicePaid).params({}).to(member).send()

    assert.lengthOf(mail.sent, 0)
    const [row] = await rows()
    assert.isFalse(row.quiet)
    const held = await items()
    assert.lengthOf(held, 1)
    assert.deepEqual(held[0], {
      sendId: row.id,
      kind: 'digest',
      channel: 'mail',
      category: 'billing',
      itemKey: null,
      itemGroup: null,
      data: InboxMessage.make('Invoice {number} paid', { number: 'INV-7' })
        .type('invoice.paid')
        .toData() as unknown as Record<string, unknown>,
      unlessRead: false,
      rowStored: true,
      inInbox: true,
      digestAt: '2027-01-14T08:00:00.000Z',
      sendAt: '2027-01-14T08:00:00.000Z',
      tenantId: '',
      owner: 'users:1',
    })
  })

  // Fails if an instant category within the hours is held, or mints a send id.
  test('instant within the hours sends the mail at once', async ({ assert }) => {
    const { facteur, mail, items, hoursOn } = await holdApp()
    await hoursOn()

    await facteur.notification(InvoicePaid).params({}).to(member).send()

    assert.lengthOf(mail.sent, 1)
    assert.lengthOf(await items(), 0)
  })

  // Fails if instant mail during a pause goes out, or waits past the pause.
  test('instant while paused is held until the pause ends', async ({ assert }) => {
    const { facteur, mail, items, rows, pauseUntil } = await holdApp()
    await pauseUntil('2027-01-13T12:00:00Z')

    await facteur.notification(InvoicePaid).params({}).to(member).send()

    assert.lengthOf(mail.sent, 0)
    const [row] = await rows()
    assert.isTrue(row.quiet)
    const [held] = await items()
    assert.include(held, { sendId: row.id, digestAt: null, sendAt: '2027-01-13T12:00:00.000Z' })
  })

  // Fails if instant mail outside the hours goes out, or waits past their start.
  test('instant outside the hours is held until they start', async ({ assert }) => {
    const { facteur, mail, items, rows, hoursOn, setNow } = await holdApp()
    await hoursOn()
    setNow('2027-01-13T23:00:00Z')

    await facteur.notification(InvoicePaid).params({}).to(member).send()

    assert.lengthOf(mail.sent, 0)
    const [row] = await rows()
    assert.isTrue(row.quiet)
    const [held] = await items()
    assert.include(held, { digestAt: null, sendAt: '2027-01-14T07:00:00.000Z' })
  })

  // Fails if a digest due outside the hours is not pushed to their start.
  test('a digest whose time is outside the hours is pushed', async ({ assert }) => {
    const { facteur, manager, items, hoursOn } = await holdApp()
    await manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await hoursOn(NINE_TO_FIVE)

    await facteur.notification(InvoicePaid).params({}).to(member).send()

    const [held] = await items()
    assert.include(held, {
      digestAt: '2027-01-14T08:00:00.000Z',
      sendAt: '2027-01-14T09:00:00.000Z',
    })
  })

  // Review Focus 5: pause, hours and a digest on one send.
  test('pause, hours and digest together', async ({ assert }) => {
    const { facteur, manager, items, mail, hoursOn, pauseUntil } = await holdApp()
    await hoursOn()
    await pauseUntil('2027-01-13T23:30:00Z')

    await facteur.notification(InvoicePaid).params({ category: 'product' }).to(member).send()
    await manager.savePreferences(me, { frequencies: { billing: 'hourly' } })
    await facteur.notification(InvoicePaid).params({}).to(member).send()

    assert.lengthOf(mail.sent, 0)
    const [product, billing] = await items()
    // A category without a digest still waits for the pause, then the hours.
    assert.include(product, {
      category: 'product',
      digestAt: null,
      sendAt: '2027-01-14T07:00:00.000Z',
    })
    // The hourly digest due during the pause waits for it, then for the hours.
    assert.include(billing, {
      category: 'billing',
      digestAt: '2027-01-13T11:00:00.000Z',
      sendAt: '2027-01-14T07:00:00.000Z',
    })
  })

  // Fails if the person's zone (the app's hook) is not used, or is asked more than once a send.
  test("the person's zone decides, asked once per send", async ({ assert }) => {
    let asked = 0
    const { facteur, items, hoursOn, setNow } = await holdApp({
      ...HOLD,
      timezoneOf: () => {
        asked++
        return 'America/Sao_Paulo'
      },
    })
    await hoursOn()
    asked = 0
    // 06:00 in São Paulo.
    setNow('2027-01-13T09:00:00Z')

    await facteur.notification(InvoicePaid).params({}).to(member).send()

    const [held] = await items()
    assert.include(held, { sendAt: '2027-01-13T10:00:00.000Z' })
    assert.equal(asked, 1)
  })

  // Fails if `key()` or a collapse window is not kept on the item, or a plain group is.
  test('keeps the key, and the group of a collapse only', async ({ assert }) => {
    const { facteur, manager, items } = await holdApp()
    await manager.savePreferences(me, { frequencies: { billing: 'daily' } })

    await facteur.notification(InvoicePaid).params({ key: 'invoice-7' }).to(member).send()
    await facteur.notification(InvoicePaid).params({ group: 'invoices' }).to(member).send()
    await facteur
      .notification(InvoicePaid)
      .params({ group: 'invoices', collapse: 10 })
      .to(member)
      .send()

    const [keyed, grouped, collapsed] = await items()
    assert.include(keyed, { itemKey: 'invoice-7', itemGroup: null })
    assert.include(grouped, { itemKey: null, itemGroup: null })
    assert.include(collapsed, { itemKey: null, itemGroup: 'invoices' })
  })

  // Fails if `in_inbox` does not follow the inbox: off for the category, or
  // the inbox built after the mail (Facteur builds the channels in order).
  test('in_inbox follows the inbox, whatever the order of the channels', async ({ assert }) => {
    const { facteur, manager, items, rows } = await holdApp()
    await manager.savePreferences(me, { frequencies: { billing: 'daily' } })

    await facteur.notification(InvoicePaidMailFirst).params({}).to(member).send()
    await manager.setPreferences(me, { preferences: { billing: { inbox: false } } })
    await facteur.notification(InvoicePaid).params({}).to(member).send()

    const [mailFirst, inboxOff] = await items()
    assert.isTrue(mailFirst.inInbox)
    const [stored] = await rows()
    assert.equal(mailFirst.sendId, stored.id)
    assert.isFalse(inboxOff.inInbox)
    assert.lengthOf(await rows(), 1)
  })

  // Fails if a send in a transaction that rolls back leaves a held item (three databases).
  test('a send in a transaction that rolls back holds nothing', async ({ assert }) => {
    const { db, facteur, manager, items, rows, mail } = await holdApp()
    await manager.savePreferences(me, { frequencies: { billing: 'daily' } })

    await db
      .transaction(async (trx) => {
        await facteur.notification(InvoicePaid).params({ trx }).to(member).send()
        const held = await trx.from(manager.config.digestTable).count('* as n').first()
        assert.equal(Number(held.n), 1)
        throw new Error('rolled back')
      })
      .catch(() => {})

    assert.lengthOf(await items(), 0)
    assert.lengthOf(await rows(), 0)
    assert.lengthOf(mail.sent, 0)

    await db.transaction(async (trx) => {
      await facteur.notification(InvoicePaid).params({ trx }).to(member).send()
    })
    const [held] = await items()
    const [stored] = await rows()
    assert.equal(held.sendId, stored.id)
  })

  // Fails if a write that fails loses the mail, or logs more than identifiers.
  test('a hold that fails sends the mail at once and logs identifiers only', async ({ assert }) => {
    const { db, facteur, manager, items, rows, mail, logged } = await holdApp()
    await manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await manager.savePreferences(
      { ...me, tenantId: 'org-9' },
      { frequencies: { billing: 'daily' } }
    )
    manager.config.digestTable = 'inbox_digest_items_missing'

    await facteur.notification(InvoicePaid).params({}).to(member).tenant('org-9').send()
    // In the caller's transaction, which goes on (Postgres).
    await db.transaction(async (trx) => {
      await facteur.notification(InvoicePaid).params({ trx }).to(member).send()
    })
    manager.config.digestTable = 'inbox_digest_items'

    assert.lengthOf(mail.sent, 2)
    assert.lengthOf(await rows(), 2)
    assert.lengthOf(await items(), 0)
    const failures = logged.filter((entry) => /holding/.test(String(entry.args[1])))
    assert.lengthOf(failures, 2)
    const [fields, text] = failures[0].args as [Record<string, any>, string]
    assert.deepEqual(Object.keys(fields).sort(), ['channel', 'err', 'item', 'owner'])
    assert.deepEqual(fields.owner, { type: 'users', id: '1', tenantId: 'org-9' })
    assert.equal(fields.channel, 'mail')
    const [first] = await rows()
    assert.equal(fields.item, first.id)
    assert.includeMembers(['code', 'name'], Object.keys(fields.err))
    assert.isString(fields.err.name)
    assert.notInclude(JSON.stringify(failures), 'INV-7')
    assert.notInclude(JSON.stringify(failures), 'me@x.test')
    assert.notInclude(text, 'INV-7')
  })
})

// Final review I-3. On MySQL a deadlock rolls back the victim's whole
// transaction, savepoints included: a hold or a mark that meets one in the
// app's transaction must not fail open (the mail sent at once while the
// app's transaction is gone), it must reach the app. Simulated with the
// driver's error: the lock order itself is MySQL's (verified by reading).
test.group('hold | a deadlock in the app transaction (final review I-3)', (group) => {
  group.each.teardown(closeHoldApps)

  const mysqlDeadlock = () =>
    Object.assign(new Error('Deadlock found when trying to get lock'), {
      code: 'ER_LOCK_DEADLOCK',
      errno: 1213,
    })

  // Fails if the hold's deadlock is swallowed and the mail goes at once.
  test("a MySQL deadlock on the hold in the app's transaction reaches the app; no mail", async ({
    assert,
  }) => {
    const { db, facteur, manager, mail } = await holdApp()
    await manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    manager.hold = async () => {
      throw mysqlDeadlock()
    }

    const outcome = await db
      .transaction(async (trx) => {
        await facteur.notification(InvoicePaid).params({ trx }).to(member).send()
      })
      .then(
        () => null,
        (error: any) => error
      )

    assert.lengthOf(mail.sent, 0)
    assert.isNotNull(outcome)
    assert.include(JSON.stringify(outcome?.cause ?? outcome?.errors ?? outcome), '1213')
  })

  // Fails if the fail-open is lost where it is safe: without a transaction,
  // or a deadlock the database recovered from in a savepoint (Postgres).
  test('outside a transaction, or a Postgres deadlock: the mail goes at once', async ({
    assert,
  }) => {
    const { db, facteur, manager, mail } = await holdApp()
    await manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    manager.hold = async () => {
      throw mysqlDeadlock()
    }
    await facteur.notification(InvoicePaid).params({}).to(member).send()
    manager.hold = async () => {
      throw Object.assign(new Error('deadlock detected'), { code: '40P01' })
    }
    await db.transaction(async (trx) => {
      await facteur.notification(InvoicePaid).params({ trx }).to(member).send()
    })

    assert.lengthOf(mail.sent, 2)
  })

  // Fails if the mark after store() swallows a MySQL deadlock in the app's
  // transaction (the inbox row then reads as stored though it is gone).
  test("a MySQL deadlock on the mark in the app's transaction makes store() throw", async ({
    assert,
  }) => {
    const { db, manager } = await holdApp()
    const hooks = manager[INBOX_TEST_HOOKS]()
    const message = () =>
      InboxMessage.make('Paid').type('paid')[MARK_INBOX_VERDICT](me, true)[MARK_SEND_ID](v7())
    hooks.beforeMark(async () => {
      throw mysqlDeadlock()
    })
    try {
      await assert.rejects(
        () => db.transaction((trx) => manager.store(me, message().useTransaction(trx))),
        /Deadlock/
      )
      // Without a transaction the mark still fails open.
      assert.isNotNull(await manager.store(me, message()))
    } finally {
      hooks.beforeMark(null)
    }
  })
})

// Final review Minor 4. Fails if the hold decision, or the quiet arrival,
// is read from a replica that has not seen the save: a send right after a
// frequency save or a pause would mail at once, or arrive with sound.
test.group('hold | read on the primary (final review Minor 4)', (group) => {
  group.each.teardown(closeHoldApps)

  test('a frequency saved or a pause just begun hold the mail, whatever the replica says', async ({
    assert,
  }) => {
    const { db, facteur, manager, items, mail, rows, pauseUntil } = await holdApp()
    await manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    const behind = async (fn: () => Promise<unknown>) => {
      const replica = replicaBehind(db, ['inbox_preferences'])
      try {
        await fn()
      } finally {
        replica.restore()
      }
    }
    await behind(() => facteur.notification(InvoicePaid).params({}).to(member).send())
    await manager.savePreferences(me, { frequencies: { billing: 'instant' } })
    await pauseUntil('2027-01-13T12:00:00Z')
    await behind(() => facteur.notification(InvoicePaid).params({}).to(member).send())
    assert.lengthOf(mail.sent, 0)
    const held = await items()
    assert.lengthOf(held, 2)
    assert.equal(held[1].sendAt, '2027-01-13T12:00:00.000Z')
    // The paused arrival is quiet.
    const stored = await rows()
    assert.deepEqual(
      stored.map((row: { quiet: boolean }) => row.quiet),
      [false, true]
    )
  })
})

test.group('hold | whether the inbox row was stored (Task 4 review I-1)', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if an item whose row was stored is not marked, whichever channel
  // Facteur runs first (the hold or the inbox may see the other).
  test('an item is marked once its row is stored, in either order', async ({ assert }) => {
    const { facteur, manager, items } = await holdApp()
    await manager.savePreferences(me, { frequencies: { billing: 'daily' } })

    await facteur.notification(InvoicePaid).params({}).to(member).send()
    await facteur.notification(InvoicePaidMailFirst).params({}).to(member).send()

    const held = await items()
    assert.deepEqual(
      held.map((item) => item.rowStored),
      [true, true]
    )
  })

  // Each side on its own: the hold sees a row stored first; store() marks an item held first.
  test('the hold marks an item whose row is there; store() marks one held before', async ({
    assert,
  }) => {
    const { manager, items } = await holdApp()
    const marked = (id: string) =>
      InboxMessage.make('Paid').type('paid')[MARK_INBOX_VERDICT](me, true)[MARK_SEND_ID](id)
    const item = (sendId: string) => ({
      sendId,
      kind: 'digest' as const,
      channel: 'mail',
      category: 'billing',
      data: {},
      key: null,
      group: null,
      unlessRead: false,
      inInbox: true,
      digestAt: null,
      sendAt: at('2027-01-14T09:00:00Z'),
    })

    const first = v7()
    await manager.store(me, marked(first))
    await manager.hold(me, item(first), null)
    const second = v7()
    await manager.hold(me, item(second), null)
    await manager.store(me, marked(second))
    // An item of another send of the same owner stays as it was.
    await manager.hold(me, item(v7()), null)

    const found = await items()
    assert.deepEqual(
      found.map((held) => held.rowStored),
      [true, true, false]
    )
  })

  // Stage 7 Task 4, carried item (a): the race behind the Postgres flake of
  // unless_read.spec.ts. The hold reads "no row yet", then store() writes
  // the row and marks (no item yet: zero rows), then the hold inserts.
  // Fails if the item is then born unmarked: its row, removed afterwards,
  // would be mailed as if never stored.
  test('store() between the hold check and its insert: the item is still marked', async ({
    assert,
  }) => {
    const { manager, items, rows } = await holdApp()
    const hooks = manager[INBOX_TEST_HOOKS]()
    const sendId = v7()
    const message = InboxMessage.make('Paid')
      .type('paid')
      [MARK_INBOX_VERDICT](me, true)
      [MARK_SEND_ID](sendId)
    hooks.setAfterHoldCheck(async () => {
      hooks.setAfterHoldCheck(null)
      assert.isNotNull(await manager.store(me, message))
    })
    try {
      await manager.hold(
        me,
        {
          sendId,
          kind: 'digest',
          channel: 'mail',
          category: 'billing',
          data: {},
          key: null,
          group: null,
          unlessRead: true,
          inInbox: true,
          digestAt: null,
          sendAt: at('2027-01-14T09:00:00Z'),
        },
        null
      )
    } finally {
      hooks.setAfterHoldCheck(null)
    }

    assert.lengthOf(await rows(), 1)
    const held = await items()
    assert.deepEqual(
      held.map((item) => item.rowStored),
      [true]
    )
  })

  // Fails if a failed second read makes hold() throw once the item is held
  // (withInboxRules() would then send the channel at once as well).
  test('the read again after the insert fails: logged, the item held unmarked', async ({
    assert,
  }) => {
    const { db, manager, items, logged } = await holdApp()
    const hooks = manager[INBOX_TEST_HOOKS]()
    const sendId = v7()
    const message = InboxMessage.make('Paid')
      .type('paid')
      [MARK_INBOX_VERDICT](me, true)
      [MARK_SEND_ID](sendId)
    const connection = db.connection.bind(db)
    hooks.setAfterHoldCheck(async () => {
      hooks.setAfterHoldCheck(null)
      await manager.store(me, message)
      // From here every new client of the manager fails; the insert's own
      // client was taken already.
      db.connection = (() => {
        throw new Error('database down')
      }) as any
    })
    try {
      await manager.hold(
        me,
        {
          sendId,
          kind: 'digest',
          channel: 'mail',
          category: 'billing',
          data: {},
          key: null,
          group: null,
          unlessRead: true,
          inInbox: true,
          digestAt: null,
          sendAt: at('2027-01-14T09:00:00Z'),
        },
        null
      )
    } finally {
      db.connection = connection
      hooks.setAfterHoldCheck(null)
    }

    const held = await items()
    assert.deepEqual(
      held.map((item) => item.rowStored),
      [false]
    )
    assert.isTrue(logged.some((entry) => entry.level === 'error'))
  })

  // Fails if an item whose row was never written (the inbox channel failed,
  // the send went to another inbox through .via()) reads as stored: the
  // sender would take it for a removed row and drop the mail.
  test('an item whose row was never stored stays unmarked', async ({ assert }) => {
    const { facteur, manager, items, rows } = await holdApp()
    await manager.savePreferences(me, { frequencies: { billing: 'daily' } })

    // Another owner's inbox, named by .via(): stored without the send id.
    // The mail keeps the notifiable's own target (`true`): a mail target
    // given through .via() is not seen by the hold, and such a class opts
    // out of holding (`{ hold: false }`, see below).
    await facteur
      .notification(InvoicePaid)
      .params({})
      .to(member)
      .via({ inbox: { notifiableId: '2' }, mail: true } as any)
      .send()
    // The inbox channel fails after the mail was held.
    const store = manager.store
    manager.store = async () => {
      throw new Error('inbox down')
    }
    await facteur
      .notification(InvoicePaid)
      .params({})
      .to(member)
      .send()
      .catch(() => {})
    manager.store = store

    const held = await items()
    assert.lengthOf(held, 2)
    assert.deepEqual(
      held.map((item) => item.rowStored),
      [false, false]
    )
    assert.lengthOf(await rows(), 1)
  })

  // Fails if marking costs a query to a send that holds nothing (no send id).
  test('a send that holds nothing touches no held item', async ({ assert }) => {
    const { facteur, statements } = await holdApp()
    const sql = await statements(() =>
      facteur.notification(InvoicePaid).params({}).to(member).send()
    )
    assert.isFalse(sql.some((statement) => statement.includes('inbox_digest_items')))
  })
})

test.group('hold | what is never held', (group) => {
  group.each.teardown(closeHoldApps)

  async function daily() {
    const made = await holdApp()
    await made.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await made.pauseUntil('2027-01-13T12:00:00Z')
    return made
  }

  // Review Focus 4: a locked category.
  test('a locked category', async ({ assert }) => {
    const { facteur, mail, items } = await daily()
    await facteur.notification(InvoicePaid).params({ category: 'account' }).to(member).send()
    assert.lengthOf(mail.sent, 1)
    assert.lengthOf(await items(), 0)
  })

  // Review Focus 4: Facteur's critical.
  test('a critical class', async ({ assert }) => {
    const { facteur, mail, items } = await daily()
    await facteur.notification(CardDeclined).params({}).to(member).send()
    assert.lengthOf(mail.sent, 1)
    assert.lengthOf(await items(), 0)
  })

  // Review Focus 4: a class without the mixin (decision 2).
  test('a class without withInboxRules()', async ({ assert }) => {
    const { facteur, mail, items, rows } = await daily()
    await facteur.notification(InvoicePaidWithoutRules).params({}).to(member).send()
    assert.lengthOf(mail.sent, 1)
    assert.lengthOf(await items(), 0)
    assert.lengthOf(await rows(), 1)
  })

  // Review Focus 4: a class without an inbox message (decision 9).
  test('a class without an inbox message, or whose builder answers null', async ({ assert }) => {
    const { facteur, mail, items } = await daily()
    await facteur.notification(MailOnly).params({}).to(member).send()
    await facteur.notification(InvoicePaid).params({ noInbox: true }).to(member).send()
    assert.lengthOf(mail.sent, 2)
    assert.lengthOf(await items(), 0)
  })

  // Review Focus 4: a repeated once() is skipped whole, not held.
  test('a repeated once()', async ({ assert }) => {
    const { facteur, mail, items } = await daily()
    await facteur.notification(InvoicePaid).params({ once: 'trial-7' }).to(member).send()
    await facteur.notification(InvoicePaid).params({ once: 'trial-7' }).to(member).send()
    assert.lengthOf(mail.sent, 0)
    assert.lengthOf(await items(), 1)
  })

  // Review Focus 4: a muted thread is skipped whole, not held.
  test('a muted thread', async ({ assert }) => {
    const { facteur, manager, mail, items } = await daily()
    await manager.mute(me, 'invoices')
    await facteur.notification(InvoicePaid).params({ group: 'invoices' }).to(member).send()
    assert.lengthOf(mail.sent, 0)
    assert.lengthOf(await items(), 0)
  })

  // The mixin cannot see `.via()`: a send whose inbox comes only from it has
  // no row the item could link to, so it is not held.
  test('a send whose inbox target comes only from .via()', async ({ assert }) => {
    const { facteur, mail, items, rows } = await daily()
    const withoutInbox = { id: 1, notificationTargets: () => ({ mail: { to: 'me@x.test' } }) }
    await facteur
      .notification(InvoicePaid)
      .params({})
      .to(withoutInbox)
      .via({ inbox: { notifiableId: '1' }, mail: { to: 'me@x.test' } } as any)
      .send()
    assert.lengthOf(mail.sent, 1)
    assert.lengthOf(await items(), 0)
    assert.lengthOf(await rows(), 1)
  })

  // A category switched off on the mail is skipped, not held.
  test('a category switched off on the mail', async ({ assert }) => {
    const { facteur, manager, mail, items, rows } = await daily()
    await manager.setPreferences(me, { preferences: { billing: { mail: false } } })
    await facteur.notification(InvoicePaid).params({}).to(member).send()
    assert.lengthOf(mail.sent, 0)
    assert.lengthOf(await items(), 0)
    assert.lengthOf(await rows(), 1)
  })

  // Off = zero cost (decision 3): without digests, nothing is read or written for holding.
  test('without digests the mail goes out during a pause, and nothing new is read', async ({
    assert,
  }) => {
    const config = { ...HOLD, digests: false as const }
    const { facteur, mail, items, rows, pauseUntil, statements } = await holdApp(config)
    await pauseUntil('2027-01-13T12:00:00Z')

    const sql = await statements(() =>
      facteur.notification(InvoicePaid).params({}).to(member).send()
    )

    assert.lengthOf(mail.sent, 1)
    assert.lengthOf(await items(), 0)
    const [row] = await rows()
    assert.isTrue(row.quiet)
    assert.isFalse(sql.some((statement) => statement.includes('inbox_digest_items')))
    // The Stage 5 reads: the choices (no settings), then the pause.
    const reads = sql.filter((statement) => statement.includes('inbox_preferences'))
    assert.lengthOf(reads, 2)
    assert.notInclude(reads[0], 'settings')
  })
})

test.group('hold | a pause and the hours hold every category (Task 5 review I-1)', (group) => {
  group.each.teardown(closeHoldApps)

  /** `chat` is in the table but offers only the inbox column. */
  const WITH_CHAT = {
    ...HOLD,
    categories: { ...HOLD.categories, chat: { label: 'Chat', channels: ['inbox'] } },
  }

  // Fails if a send without a category mails during a pause (decision 11).
  test('no category: the mail waits for the end of the pause', async ({ assert }) => {
    const { facteur, items, mail, pauseUntil } = await holdApp(WITH_CHAT)
    await pauseUntil('2027-01-13T12:00:00Z')

    await facteur.notification(Notice).params({}).to(member).send()

    assert.lengthOf(mail.sent, 0)
    const [held] = await items()
    assert.include(held, {
      category: null,
      channel: 'mail',
      digestAt: null,
      sendAt: '2027-01-13T12:00:00.000Z',
      inInbox: true,
    })
  })

  // Fails if a category outside the config mails outside the hours.
  test('a category outside the config: the mail waits for the hours', async ({ assert }) => {
    const { facteur, items, mail, hoursOn, setNow } = await holdApp(WITH_CHAT)
    await hoursOn()
    setNow('2027-01-13T23:00:00Z')

    await facteur.notification(Notice).params({ category: 'unknown' }).to(member).send()

    assert.lengthOf(mail.sent, 0)
    const [held] = await items()
    assert.include(held, {
      category: 'unknown',
      digestAt: null,
      sendAt: '2027-01-14T07:00:00.000Z',
    })
  })

  // Fails if a category of the table without the mail column mails during a pause.
  test('a category without the digest column: the mail waits too', async ({ assert }) => {
    const { facteur, items, mail, pauseUntil } = await holdApp(WITH_CHAT)
    await pauseUntil('2027-01-13T12:00:00Z')

    await facteur.notification(Notice).params({ category: 'chat' }).to(member).send()

    assert.lengthOf(mail.sent, 0)
    const [held] = await items()
    assert.include(held, { category: 'chat', digestAt: null, sendAt: '2027-01-13T12:00:00.000Z' })
  })

  // Fails if such a send is held while nothing silences the person: it has no frequency.
  test('not paused and within the hours, the three go out at once', async ({ assert }) => {
    const { facteur, items, mail, hoursOn } = await holdApp(WITH_CHAT)
    await hoursOn()

    for (const category of [undefined, 'unknown', 'chat']) {
      await facteur.notification(Notice).params({ category }).to(member).send()
    }

    assert.lengthOf(mail.sent, 3)
    assert.lengthOf(await items(), 0)
  })

  // Fails if a locked category or critical starts waiting along with the rest.
  test('locked and critical still go out during a pause', async ({ assert }) => {
    const { facteur, items, mail, pauseUntil } = await holdApp(WITH_CHAT)
    await pauseUntil('2027-01-13T12:00:00Z')

    await facteur.notification(Notice).params({ category: 'account' }).to(member).send()
    await facteur.notification(CardDeclined).params({}).to(member).send()

    assert.lengthOf(mail.sent, 2)
    assert.lengthOf(await items(), 0)
  })
})

test.group('hold | the zone is asked only for a held channel (Task 5 review m-8)', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if the app's zone hook runs for a daily category whose mail is off.
  test('a daily category with its mail switched off never asks the zone', async ({ assert }) => {
    let asked = 0
    const { facteur, manager, items } = await holdApp({
      ...HOLD,
      timezoneOf: () => {
        asked++
        return 'America/Sao_Paulo'
      },
    })
    await manager.savePreferences(me, {
      frequencies: { billing: 'daily' },
      preferences: { billing: { mail: false } },
    })
    asked = 0

    await facteur.notification(InvoicePaid).params({}).to(member).send()

    assert.lengthOf(await items(), 0)
    assert.equal(asked, 0)
  })
})

test.group('hold | a class that opts out (Task 5 review I-2)', (group) => {
  group.each.teardown(closeHoldApps)

  /** Sent with its own mail target through `.via()`: its mail must never wait. */
  class BillingCopy extends withInboxRules(Notification<any, HoldParams>, { hold: false }) {
    static options = {
      name: 'BillingCopy',
      category: 'billing',
      deliverBy: { inbox: true, mail: true } as Record<string, boolean>,
    }

    asInboxMessage() {
      return InboxMessage.make('Invoice {number} paid', { number: 'INV-7' })
        .type('invoice.paid')
        .category('billing')
    }

    asMailMessage() {
      return { subject: 'Invoice INV-7 paid' }
    }
  }

  // Fails if `{ hold: false }` still holds a daily category's mail, which would
  // then go to the owner's own address instead of the `.via()` one.
  test('{ hold: false }: a daily category mails at once, to the .via() target', async ({
    assert,
  }) => {
    const { facteur, manager, items, mail, rows } = await holdApp()
    await manager.savePreferences(me, { frequencies: { billing: 'daily' } })

    await facteur
      .notification(BillingCopy)
      .params({})
      .to(member)
      .via({ inbox: true, mail: { to: 'billing@acme.test' } } as any)
      .send()

    assert.deepEqual(
      mail.sent.map((sent) => sent.targets),
      [{ to: 'billing@acme.test' }]
    )
    assert.lengthOf(await items(), 0)
    assert.lengthOf(await rows(), 1)
  })

  // Final review, ruling on Task 5 I-2. Fails if a holding class sent with
  // its own mail target through `.via()` holds that mail: it would go, in
  // the owner's digest, to the owner's own address, and the address named
  // would get nothing. Facteur's "sending" event names the target.
  test('a holding class sent with its own .via() mail target mails it at once', async ({
    assert,
  }) => {
    const { facteur, manager, items, mail, rows } = await holdApp()
    await manager.savePreferences(me, { frequencies: { billing: 'daily' } })

    await facteur
      .notification(InvoicePaid)
      .params({})
      .to(member)
      .via({ inbox: true, mail: { to: 'billing@acme.test' } } as any)
      .send()
    assert.deepEqual(
      mail.sent.map((sent) => sent.targets),
      [{ to: 'billing@acme.test' }]
    )
    assert.lengthOf(await items(), 0)
    assert.lengthOf(await rows(), 1)

    // The notifiable's own target, named or through `true`: held as usual.
    await facteur
      .notification(InvoicePaid)
      .params({})
      .to(member)
      .via({ inbox: true, mail: true } as any)
      .send()
    await facteur
      .notification(InvoicePaid)
      .params({})
      .to(member)
      .via({ inbox: true, mail: member.notificationTargets().mail } as any)
      .send()
    await facteur.notification(InvoicePaid).params({}).to(member).send()
    assert.lengthOf(mail.sent, 1)
    assert.lengthOf(await items(), 3)
  })

  // Re-review Minor 2. Fails if clearing the emitter's listeners (a test
  // teardown, say) turns the `.via()` detection off for good: the next
  // send with its own mail target would be held for the owner's address.
  test('the .via() mail target is still seen after the emitter is cleared', async ({ assert }) => {
    const { app, facteur, manager, items, mail } = await holdApp()
    await manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    const emitter = await app.container.make('emitter')
    const send = () =>
      facteur
        .notification(InvoicePaid)
        .params({})
        .to(member)
        .via({ inbox: true, mail: { to: 'billing@acme.test' } } as any)
        .send()

    // Only this event's listeners: `clearAllListeners()` drops them the
    // same way, but would also drop listeners later tests of the run rely on.
    await send()
    emitter.clearListeners('facteur:notification:sending' as any)
    await send()
    emitter.clearListeners('facteur:notification:sending' as any)
    await send()
    assert.lengthOf(mail.sent, 3)
    assert.lengthOf(await items(), 0)
  })

  // The same through Facteur's driver batching, which resolves the
  // channels on another path.
  test('the .via() mail target is seen with useDriverBatching() too', async ({ assert }) => {
    const { facteur, manager, items, mail } = await holdApp()
    await manager.savePreferences(me, { frequencies: { billing: 'daily' } })

    await facteur
      .notification(InvoicePaid)
      .params({})
      .to(member)
      .via({ inbox: true, mail: { to: 'billing@acme.test' } } as any)
      .useDriverBatching()
      .send()
    assert.deepEqual(
      mail.sent.map((sent) => sent.targets),
      [{ to: 'billing@acme.test' }]
    )
    assert.lengthOf(await items(), 0)
  })

  // Fails if opting out of holding also drops the other rules: a paused
  // person still gets the arrival quietly, a switched-off mail is still skipped.
  test('{ hold: false } keeps the quiet arrival and the preferences', async ({ assert }) => {
    const { facteur, manager, items, mail, rows, pauseUntil } = await holdApp()
    await pauseUntil('2027-01-13T12:00:00Z')

    await facteur.notification(BillingCopy).params({}).to(member).send()
    assert.lengthOf(mail.sent, 1)
    assert.lengthOf(await items(), 0)
    const [row] = await rows()
    assert.isTrue(row.quiet)

    await manager.savePreferences(me, { preferences: { billing: { mail: false } } })
    await facteur.notification(BillingCopy).params({}).to(member).send()
    assert.lengthOf(mail.sent, 1)
  })
})

test.group('hold | the row of a send that got a fresh id (Task 5 review m-2)', (group) => {
  group.each.teardown(closeHoldApps)

  const marked = (id: string, build: (m: InboxMessage) => InboxMessage) =>
    build(InboxMessage.make('Paid').type('paid'))[MARK_INBOX_VERDICT](me, true)[MARK_SEND_ID](id)
  const item = (sendId: string, key: string | null, groupKey: string | null) => ({
    sendId,
    kind: 'digest' as const,
    channel: 'mail',
    category: 'billing',
    data: {},
    key,
    group: groupKey,
    unlessRead: false,
    inInbox: true,
    digestAt: null,
    sendAt: at('2027-01-14T09:00:00Z'),
  })

  // Fails if the hold looks for the send id as a row id only: a send whose
  // id was older than the row it moved left the row under a fresh id, its
  // own among the previous ids, and the item would read as never stored.
  test('the hold finds the send among the previous ids of a keyed or collapsed row', async ({
    assert,
  }) => {
    const { manager, items, db } = await holdApp()
    const shapes: Array<[(m: InboxMessage) => InboxMessage, string | null, string | null]> = [
      [(m) => m.key('invoice-7'), 'invoice-7', null],
      [(m) => m.group('invoices').collapse(10), null, 'invoices'],
    ]
    for (const [build, key, groupKey] of shapes) {
      const older = v7()
      const newer = v7()
      await manager.store(me, marked(newer, build))
      // Inside a caller's transaction, as a send in one: store() first.
      await db.transaction(async (trx) => {
        await manager.store(me, marked(older, build).useTransaction(trx))
        await manager.hold(me, item(older, key, groupKey), trx)
      })
    }
    const held = await items()
    assert.deepEqual(
      held.map((one) => one.rowStored),
      [true, true]
    )
  })
})

test.group('hold | the stamps follow the manager clock (Task 5 review m-10)', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if a row stored under a send id is stamped with the real clock
  // while its held item has the manager's: the digest would show another time.
  test('a held send: its row and its item are stamped at the same instant', async ({ assert }) => {
    const { facteur, manager, db } = await holdApp()
    await manager.savePreferences(me, { frequencies: { billing: 'daily' } })

    await facteur.notification(InvoicePaid).params({}).to(member).send()
    await facteur.notification(InvoicePaid).params({ key: 'invoice-7' }).to(member).send()

    const client = db.connection()
    const stamps = await client.from('inbox_notifications').orderBy('id').select('created_at')
    const held = await client.from('inbox_digest_items').orderBy('id').select('created_at')
    const iso = (value: unknown) => parseSqlDateTime(client, value)!.toISOString()
    assert.deepEqual(
      [...stamps, ...held].map((row) => iso(row.created_at)),
      Array(4).fill('2027-01-13T10:00:00.000Z')
    )
  })
})

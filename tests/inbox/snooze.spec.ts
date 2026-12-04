import { test } from '@japa/runner'
import { v7 } from 'uuid'

import { INBOX_TEST_HOOKS, MARK_INBOX_VERDICT, MARK_SEND_ID } from '../../src/inbox/internal.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import { InboxNotification } from '../../src/inbox/models/inbox_notification.js'
import type { InboxBroadcaster, InboxConfig, InboxCounts, NotifiableRef } from '../../src/types.js'
import { DIALECT, setupApp, teardownApp, waitUntilBlocked } from '../helpers.js'

/**
 * Snooze on the server, after the reference's snooze tests
 * (`REF/tests/InboxTest.php` and `REF/tests/InboxContextTest.php`). Where the
 * reference brings an item back in its old place, here it comes back on top
 * under a new id (`replaces` names the old one), unread and unseen.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const other: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const meInOrg: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-9' }

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/** A time `offset` ms from now, on a whole second (what every database keeps). */
function from(offset: number) {
  const date = new Date(Date.now() + offset)
  date.setMilliseconds(0)
  return date
}

type Arrived = { target: NotifiableRef; id: string; counts: InboxCounts; replaces?: string }

async function setup(inbox?: InboxConfig) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  const hooks = manager[INBOX_TEST_HOOKS]()
  const arrived: Arrived[] = []
  const changed: unknown[] = []
  const broadcaster: InboxBroadcaster = {
    arrived: (target, payload) => {
      arrived.push({ target, ...payload })
    },
    changed: (_target, payload) => {
      changed.push(payload.change)
    },
  }
  manager.setBroadcaster(broadcaster)

  async function seed(target: NotifiableRef, n: number, build?: (m: InboxMessage) => void) {
    const ids: string[] = []
    for (let i = 0; i < n; i++) {
      const message = InboxMessage.make(`Item ${i}`).type('test')
      build?.(message)
      ids.push((await manager.store(target, message))!.id)
    }
    // Seeding is not what the tests look at.
    arrived.length = 0
    return ids
  }

  const titles = async (
    target: NotifiableRef,
    filter?: 'all' | 'unread' | 'snoozed' | 'archived'
  ) => {
    const { rows } = await manager.list(target, { filter })
    return rows.map((row) => row.data.title)
  }
  const row = (id: string) => InboxNotification.find(id)
  return { app, db, manager, hooks, arrived, changed, seed, titles, row }
}

test.group('InboxManager | snooze', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if the lists or the counts read snoozed rows as active.
  test('a snoozed item leaves the list and the counts until its time', async ({ assert }) => {
    const { manager, seed, titles, changed } = await setup({
      categories: { billing: { label: 'Billing' } },
      tabs: [{ key: 'money', label: 'Money', category: 'billing' }],
    })
    const [first] = await seed(me, 2, (m) => m.category('billing'))
    const until = from(HOUR)

    assert.deepEqual(await manager.snooze(me, [first], until), [first])

    assert.deepEqual(await titles(me), ['Item 1'])
    assert.deepEqual(await titles(me, 'unread'), ['Item 1'])
    assert.deepEqual(await titles(me, 'snoozed'), ['Item 0'])
    const tab = await manager.list(me, { tab: 'money' })
    assert.deepEqual(
      tab.rows.map((r) => r.data.title),
      ['Item 1']
    )
    const counts = await manager.counts(me)
    assert.containsSubset(counts, {
      unread: 1,
      unseen: 1,
      categories: { billing: 1 },
      tabs: { money: 1 },
      wakeAt: until.toISOString(),
    })
    assert.notProperty(counts, 'due')
    assert.deepEqual(changed, [{ action: 'snooze', ids: [first], until: until.toISOString() }])
  })

  // Fails if unsnooze is not written, or reports rows that were not snoozed.
  test('unsnooze puts it back in its place, as it was', async ({ assert }) => {
    const { manager, seed, titles, row, changed } = await setup()
    const [first, second] = await seed(me, 2)
    await manager.mark(me, [first], 'read')
    await manager.snooze(me, [first], from(HOUR))

    assert.deepEqual(await manager.unsnooze(me, [first, second]), [first])

    assert.deepEqual(await titles(me), ['Item 1', 'Item 0'])
    const back = await row(first)
    assert.isNull(back!.snoozedUntil)
    assert.isNotNull(back!.readAt)
    assert.deepEqual(changed.at(-1), { action: 'unsnooze', ids: [first] })
    assert.notProperty(await manager.counts(me), 'wakeAt')
  })

  // Fails if "mark all" (read, seen, archive) reaches snoozed rows.
  test('markAll leaves snoozed items alone', async ({ assert }) => {
    const { manager, seed, row } = await setup()
    const [snoozed, plain] = await seed(me, 2)
    await manager.snooze(me, [snoozed], from(HOUR))

    assert.deepEqual(await manager.markAll(me, 'read'), [plain])
    assert.deepEqual(await manager.markAll(me, 'seen'), [])
    assert.deepEqual(await manager.markAll(me, 'archive'), [plain])
    const kept = await row(snoozed)
    assert.isNull(kept!.readAt)
    assert.isNull(kept!.archivedAt)
  })

  // Fails if snooze reaches archived rows, or the wake brings them back.
  test('an archived item snoozed shows only in Archived and is never woken', async ({ assert }) => {
    const { manager, seed, titles, row, db } = await setup()
    const [archived, plain] = await seed(me, 2)
    // Snoozed first, then archived; a due time, so only the archive keeps it.
    await manager.snooze(me, [archived], from(-30_000))
    await manager.mark(me, [archived], 'archive')
    // Snoozing an archived item changes nothing.
    assert.deepEqual(await manager.snooze(me, [archived], from(HOUR)), [])

    assert.deepEqual(await titles(me), ['Item 1'])
    assert.deepEqual(await titles(me, 'snoozed'), [])
    assert.deepEqual(await titles(me, 'archived'), ['Item 0'])
    assert.equal(await manager.wake(me), 0)
    assert.notProperty(await manager.counts(me), 'wakeAt')
    const kept = await row(archived)
    assert.isNotNull(kept!.snoozedUntil)
    assert.isNotNull(kept!.archivedAt)
    assert.isNotNull(await db.from('inbox_notifications').where('id', plain).first())
  })

  // As the reference: unarchiving keeps the snooze, so a due one comes back as new.
  test('an unarchived item whose snooze ended comes back as new on the next read', async ({
    assert,
  }) => {
    const { manager, seed, arrived } = await setup()
    const [item] = await seed(me, 2)
    await manager.mark(me, [item], 'read')
    await manager.snooze(me, [item], from(-30_000))
    await manager.mark(me, [item], 'archive')
    await manager.mark(me, [item], 'unarchive')

    const counts = await manager.counts(me)

    assert.equal(counts.unread, 2)
    assert.lengthOf(arrived, 1)
    assert.equal(arrived[0].replaces, item)
  })

  // Fails if the wake keeps the old id, the read state, or the place.
  test('a due snooze comes back on top, unread and unseen, under a new id', async ({ assert }) => {
    const { manager, seed, row, arrived } = await setup()
    const [item, middle, newest] = await seed(me, 3)
    await manager.mark(me, [item], 'read')
    await manager.snooze(me, [item], from(-30_000))
    // A later snooze, still running, is left alone.
    await manager.snooze(me, [newest], from(HOUR))

    assert.equal(await manager.wake(me), 1)

    assert.isNull(await row(item))
    assert.lengthOf(arrived, 1)
    const { id, replaces, counts } = arrived[0]
    assert.equal(replaces, item)
    assert.isTrue(id > newest)
    const back = await row(id)
    assert.isNull(back!.readAt)
    assert.isNull(back!.seenAt)
    assert.isNull(back!.snoozedUntil)
    assert.deepEqual(back!.collapsed?.ids, [item])
    const { rows } = await manager.list(me)
    assert.deepEqual(
      rows.map((r) => r.id),
      [id, middle]
    )
    // Announced as an ordinary arrival, with counts that include it.
    assert.containsSubset(counts, { unread: 2, unseen: 2 })
    assert.notProperty(arrived[0], 'quiet')
    // Nothing left to wake: a second call is a no-op.
    assert.equal(await manager.wake(me), 0)
    assert.lengthOf(arrived, 1)
  })

  // Fails if counts() does not wake due snoozes before it reads (the read
  // entry points rely on it), or wakes them inside its own reading.
  test('counts() brings due snoozes back first and reports the inbox after', async ({ assert }) => {
    const { manager, seed, arrived } = await setup()
    const [item] = await seed(me, 2)
    await manager.mark(me, [item], 'read')
    await manager.snooze(me, [item], from(-30_000))

    const counts = await manager.counts(me)

    assert.containsSubset(counts, { unread: 2, unseen: 2 })
    assert.lengthOf(arrived, 1)
  })

  // Fails if the wake runs a query of its own when nothing is due: it must
  // ride on the counts statement that already runs.
  test('counts() costs one statement when nothing is due', async ({ assert }) => {
    const { manager, seed, db } = await setup()
    const [item] = await seed(me, 2)
    await manager.snooze(me, [item], from(HOUR))

    const queries: string[] = []
    const listener = (query: { sql: string }) => queries.push(query.sql)
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    try {
      await manager.counts(me)
    } finally {
      knex.off('query', listener)
    }
    assert.lengthOf(queries, 1)
  })

  // Fails without the row lock and the recheck: the second wake would bring
  // the row back again (or finish while the first still holds the row).
  test('two concurrent wakes bring the row back once and announce once', async ({ assert }) => {
    const { manager, hooks, seed, arrived, db } = await setup()
    const [item] = await seed(me, 2)
    await manager.snooze(me, [item], from(-30_000))
    // Both wakes start from the same reading of the due rows.
    const seen = await InboxNotification.findOrFail(item)

    let locked!: () => void
    const holding = new Promise<void>((resolve) => (locked = resolve))
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const first = hooks.wakeRow(me, seen, async () => {
      locked()
      await gate
    })
    await holding
    let secondDone = false
    const second = hooks.wakeRow(me, seen).then((result) => {
      secondDone = true
      return result
    })
    // The second wake is seen waiting on the row (on SQLite, on the one
    // connection); a timeout fails the test.
    let waited = false
    try {
      await waitUntilBlocked(db)
      waited = !secondDone
    } finally {
      // Released before any assertion, so a failure never leaves a
      // transaction open (the app's teardown would wait on it forever).
      release()
    }
    const results = await Promise.all([first, second])
    assert.isTrue(waited, 'the second wake did not wait for the first')

    assert.equal(results.filter(Boolean).length, 1)
    assert.lengthOf(arrived, 1)
    const rows = await db.from('inbox_notifications').count('* as total').first()
    assert.equal(Number(rows.total), 2)
    if (DIALECT !== 'sqlite') assert.isNotNull(results[0])
  })

  // Fails if two wake() calls racing for real both bring the row back.
  test('two wake() calls racing still bring it back once', async ({ assert }) => {
    const { manager, seed, arrived } = await setup()
    const [item] = await seed(me, 2)
    await manager.snooze(me, [item], from(-30_000))

    const woken = await Promise.all([manager.wake(me), manager.wake(me), manager.wake(me)])

    assert.equal(
      woken.reduce((a, b) => a + b, 0),
      1
    )
    assert.lengthOf(arrived, 1)
  })

  // Fails without the recheck of the same `snoozed_until`: a row snoozed
  // again after the due rows were read would be brought back anyway.
  for (const [name, change] of [
    ['snoozed again', (m: any, id: string) => m.snooze(me, [id], from(HOUR))],
    ['snoozed again until a past time', (m: any, id: string) => m.snooze(me, [id], from(-30_000))],
    ['archived', (m: any, id: string) => m.mark(me, [id], 'archive')],
  ] as const) {
    test(`a row ${name} after the due rows were read is left alone`, async ({ assert }) => {
      const { manager, hooks, seed, row, arrived } = await setup()
      const [item] = await seed(me, 1)
      await manager.snooze(me, [item], from(-50_000))
      const seen = await InboxNotification.findOrFail(item)

      await change(manager, item)
      const before = (await row(item))!.serialize()

      assert.isNull(await hooks.wakeRow(me, seen))
      assert.deepEqual((await row(item))!.serialize(), before)
      assert.lengthOf(arrived, 0)
    })
  }

  // Fails if a row gone between the wake's reading and its move is logged as
  // a failure (or announced) instead of skipped as gone.
  test('a row deleted before the move is skipped quietly', async ({ assert }) => {
    const { manager, hooks, seed, arrived, db } = await setup()
    const [item] = await seed(me, 1)
    await manager.snooze(me, [item], from(-30_000))
    const seen = await InboxNotification.findOrFail(item)
    const errors: unknown[] = []
    const logger = (manager as any).logger
    ;(manager as any).logger = { ...logger, error: (...args: unknown[]) => errors.push(args) }

    const result = await hooks.wakeRow(me, seen, async (trx) => {
      await trx.from('inbox_notifications').where('id', item).delete()
    })

    assert.isNull(result)
    assert.lengthOf(arrived, 0)
    assert.lengthOf(errors, 0)
    // The transaction rolled back: the row is still there, still snoozed.
    const rows = await db.from('inbox_notifications').count('* as total').first()
    assert.equal(Number(rows.total), 1)
  })

  // Fails if wakeAt is not the earliest future snooze, or stays without one.
  test('wakeAt is the earliest future snooze, and goes when there is none', async ({ assert }) => {
    const { manager, seed } = await setup()
    const [a, b, c] = await seed(me, 3)
    const soon = from(HOUR)
    await manager.snooze(me, [a], from(3 * HOUR))
    await manager.snooze(me, [b], soon)
    // Archived snoozes never wake, so they never set the time.
    await manager.snooze(me, [c], from(30 * MINUTE))
    await manager.mark(me, [c], 'archive')

    const counts = await manager.counts(me)
    assert.equal(counts.wakeAt, soon.toISOString())
    await manager.unsnooze(me, [a, b])
    assert.notProperty(await manager.counts(me), 'wakeAt')
  })

  // Fails if MIN(snoozed_until) is parsed as UTC (or the write and the
  // comparison disagree) where the database keeps local time (SQLite,
  // MySQL): the process runs at UTC+9 for this test.
  test('wakeAt and the due check are right with the process outside UTC', async ({ assert }) => {
    const zone = process.env.TZ
    process.env.TZ = 'Asia/Tokyo'
    try {
      assert.equal(new Date(2026, 0, 1).getTimezoneOffset(), -540)
      const { manager, seed, titles } = await setup()
      const [later, due, plain] = await seed(me, 3)
      const until = from(2 * HOUR)
      await manager.snooze(me, [later], until)
      await manager.snooze(me, [due], from(-30_000))

      const counts = await manager.counts(me)

      assert.equal(counts.wakeAt, until.toISOString())
      assert.deepEqual(await titles(me, 'snoozed'), ['Item 0'])
      const listed = await titles(me)
      assert.deepEqual(listed, ['Item 1', 'Item 2'])
      const { rows } = await manager.list(me)
      assert.equal(rows[1].id, plain)
      const stored = await InboxNotification.findOrFail(later)
      assert.equal(stored.snoozedUntil!.toMillis(), +until)
    } finally {
      process.env.TZ = zone
      if (zone === undefined) delete process.env.TZ
    }
  })

  // Fails if snooze, the counts or the wake cross owners or tenants.
  test('snooze and wake stay within their owner and tenant', async ({ assert }) => {
    const { manager, seed, titles, arrived, row } = await setup()
    const [mine] = await seed(me, 1)
    const [theirs] = await seed(other, 1)
    const [inOrg] = await seed(meInOrg, 1)

    assert.deepEqual(await manager.snooze(me, [mine, theirs, inOrg], from(-30_000)), [mine])
    await manager.snooze(meInOrg, [inOrg], from(-30_000))
    await manager.snooze(other, [theirs], from(HOUR))
    assert.deepEqual(await titles(other), [])

    assert.equal(await manager.wake(me), 1)
    assert.lengthOf(arrived, 1)
    assert.deepEqual(arrived[0].target, me)
    assert.notProperty(await manager.counts(me), 'wakeAt')
    // The same user in another tenant keeps its row (and its id) until it reads.
    assert.isNotNull(await row(inOrg))
    assert.isNotNull(await row(theirs))
    const theirCounts = await manager.counts(other)
    assert.isString(theirCounts.wakeAt)
    assert.equal(await manager.wake(meInOrg), 1)
    assert.deepEqual(arrived[1].target, meInOrg)
    assert.isNull(await row(inOrg))
    assert.deepEqual(await titles(meInOrg), ['Item 0'])
  })

  // Fails if wakeAll misses an owner or a tenant, or wakes a running snooze.
  test('wakeAll brings back the due snoozes of every owner', async ({ assert }) => {
    const { manager, seed, arrived } = await setup()
    const [mine, mineLater] = await seed(me, 2)
    const [theirs] = await seed(other, 1)
    const [inOrg] = await seed(meInOrg, 1)
    await manager.snooze(me, [mine], from(-30_000))
    await manager.snooze(me, [mineLater], from(HOUR))
    await manager.snooze(other, [theirs], from(-30_000))
    await manager.snooze(meInOrg, [inOrg], from(-30_000))

    assert.equal(await manager.wakeAll(), 3)

    assert.sameDeepMembers(
      arrived.map((a) => a.target),
      [me, other, meInOrg]
    )
    assert.equal(await manager.wakeAll(), 0)
  })

  // Fails if the sweep stops after one batch of 200.
  test('wakeAll goes past one batch', async ({ assert }) => {
    const { manager, db } = await setup()
    for (let i = 0; i < 205; i++) {
      const target = { type: 'users', id: String(100 + i), tenantId: null }
      await manager.store(target, InboxMessage.make('x').type('test'))
    }
    const due = sqlDateTime(db.connection(), from(-MINUTE))
    await db.from('inbox_notifications').update({ snoozed_until: due })

    assert.equal(await manager.wakeAll(), 205)
    const left = await db.from('inbox_notifications').whereNotNull('snoozed_until').count('* as n')
    assert.equal(Number(left[0].n), 0)
  })

  // Fails if a read wakes every due row at once (or wakeAll inherits the
  // read's cap): a read pays for at most a few transactions.
  test('a read wakes at most 20 rows, the next read the rest', async ({ assert }) => {
    const { manager, db, seed, arrived } = await setup()
    await seed(me, 25)
    const due = sqlDateTime(db.connection(), from(-MINUTE))
    await db.from('inbox_notifications').update({ snoozed_until: due })

    assert.equal(await manager.wake(me), 20)
    assert.lengthOf(arrived, 20)
    await manager.counts(me)
    assert.lengthOf(arrived, 25)
    assert.equal(await manager.wake(me), 0)
  })

  // Fails if wakeAt only covers future snoozes: with rows still due after a capped wake, the
  // counts must carry the earliest due snooze (a stable past instant) so an open tab reads again.
  test('while rows are still due after a read, wakeAt is the earliest due snooze', async ({
    assert,
  }) => {
    const { manager, db, seed, arrived } = await setup()
    await seed(me, 25)
    const past = from(-MINUTE)
    await db
      .from('inbox_notifications')
      .update({ snoozed_until: sqlDateTime(db.connection(), past) })

    const first = await manager.counts(me)
    assert.lengthOf(arrived, 20)
    assert.equal(first.wakeAt, past.toISOString())
    // The realtime payloads carry it too: the last arrival still had 5 due.
    assert.equal(arrived[19].counts.wakeAt, past.toISOString())

    const second = await manager.counts(me)
    assert.lengthOf(arrived, 25)
    assert.notProperty(second, 'wakeAt')
    assert.notProperty(arrived[24].counts, 'wakeAt')
  })

  // Fails if a due snooze is left out of wakeAt (only future ones), or a later one wins.
  test('without a wake, a due snooze is wakeAt before a future one', async ({ assert }) => {
    const { manager, seed } = await setup()
    const [a, b] = await seed(me, 2)
    const later = from(HOUR)
    await manager.snooze(me, [a], later)
    const before = await manager.counts(me, { wake: false })
    assert.equal(before.wakeAt, later.toISOString())
    const ended = from(-30_000)
    await manager.snooze(me, [b], ended)
    const counts = await manager.counts(me, { wake: false })
    assert.equal(counts.wakeAt, ended.toISOString())
  })

  // Fails if a row whose wake keeps failing is logged on every read.
  test('a row that fails to wake is logged once per process', async ({ assert }) => {
    const { manager, seed } = await setup()
    const ids = await seed(me, 2)
    await manager.snooze(me, ids, from(-30_000))
    const errors: unknown[] = []
    const internals = manager as any
    const logger = internals.logger
    internals.logger = { ...logger, error: (...args: unknown[]) => errors.push(args) }
    const db = internals.db
    const transaction = db.transaction
    db.transaction = async () => {
      throw new Error('the database refuses')
    }
    try {
      assert.equal(await manager.wake(me), 0)
      assert.equal(await manager.wake(me), 0)
    } finally {
      db.transaction = transaction
    }
    assert.lengthOf(errors, 2)
  })

  // Fails without the not-archived filter: an archived row snoozed earlier
  // would be "unsnoozed" and the change broadcast for an archived id.
  test('unsnooze leaves archived rows alone', async ({ assert }) => {
    const { manager, seed, changed, row } = await setup()
    const [item] = await seed(me, 1)
    await manager.snooze(me, [item], from(HOUR))
    await manager.mark(me, [item], 'archive')
    changed.length = 0

    assert.deepEqual(await manager.unsnooze(me, [item]), [])
    assert.lengthOf(changed, 0)
    assert.isNotNull((await row(item))!.snoozedUntil)
  })

  // Fails if a direct call can snooze past the cap the route enforces
  // (MySQL's TIMESTAMP ends in 2038).
  test('snooze() refuses a time more than 366 days ahead', async ({ assert }) => {
    const { manager, seed, row } = await setup()
    const [item] = await seed(me, 1)
    await assert.rejects(
      () => manager.snooze(me, [item], from(367 * 24 * HOUR)),
      RangeError,
      /366 days/
    )
    assert.isNull((await row(item))!.snoozedUntil)
    assert.deepEqual(await manager.snooze(me, [item], from(365 * 24 * HOUR)), [item])
  })

  // Fails if a direct call can snooze until a time already gone by, which the route's
  // validator refuses (the same 60 s of clock skew allowed).
  test('snooze() refuses a time more than a minute in the past', async ({ assert }) => {
    const { manager, seed, row } = await setup()
    const [item] = await seed(me, 1)
    await assert.rejects(() => manager.snooze(me, [item], from(-2 * MINUTE)), RangeError, /past/)
    assert.isNull((await row(item))!.snoozedUntil)
    assert.deepEqual(await manager.snooze(me, [item], from(-30_000)), [item])
  })

  // Fails if `filter: 'snoozed'` lists snoozed rows while snoozing is off.
  test('with snoozing off, the snoozed filter lists like all, and snoozes still end', async ({
    assert,
  }) => {
    const { manager, seed, titles, arrived } = await setup({ actions: { snooze: false } })
    const [due, later] = await seed(me, 3)
    await manager.snooze(me, [due], from(-30_000))
    await manager.snooze(me, [later], from(HOUR))

    assert.deepEqual(await titles(me, 'snoozed'), await titles(me, 'all'))
    await manager.counts(me)
    assert.lengthOf(arrived, 1)
    assert.equal(arrived[0].replaces, due)
  })

  // Decision 4 of Stage 6: a key() send over a snoozed row brings it back
  // under the send id; a wake (no send) under an id of its own, the send id
  // kept in collapsed.ids either way.
  test('a send that brings a snoozed row back takes its send id; a wake keeps it as previous', async ({
    assert,
  }) => {
    const { manager } = await setup()
    const mark = (message: InboxMessage, id: string) =>
      message[MARK_INBOX_VERDICT](me, true)[MARK_SEND_ID](id)
    const first = v7()
    const second = v7()
    const keyed = (title: string) => InboxMessage.make(title).type('test').key('k')
    await manager.store(me, mark(keyed('One'), first))
    await manager.snooze(me, [first], from(HOUR))
    const back = await manager.store(me, mark(keyed('Two'), second))
    assert.equal(back!.id, second)
    assert.isNull(back!.snoozedUntil)
    assert.deepEqual(back!.collapsed?.ids, [first])

    await manager.snooze(me, [second], from(-30_000))
    assert.equal(await manager.wake(me), 1)
    const { rows: listed } = await manager.list(me)
    const [woken] = listed
    assert.notInclude([first, second], woken.id)
    assert.deepEqual(woken.collapsed?.ids, [second, first])
  })
})

import { test } from '@japa/runner'
import type { ApplicationService } from '@adonisjs/core/types'
import { createHash } from 'node:crypto'
import { v7, validate, version } from 'uuid'

import { E_INBOX_FIELD_TOO_LONG, E_INBOX_IMPORT_ID_TAKEN } from '../../src/errors.js'
import { importId } from '../../src/inbox/inbox_manager.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import type { InboxBroadcaster, InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * Importing past notifications, after the reference's
 * `REF/tests/DeliveryTest.php` ("imports a past notification with its
 * times, without delivering it, counting it against the throttle, or
 * collapsing it") and `Inbox::import` (`REF/src/Concerns/RecordsNotifications.php`).
 * Here the id is derived from the source id, `sentAt` and the recipient
 * (type, id and tenant) (decision 8), so an import sorts by its original
 * date and a re-import is skipped by the primary key.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const DAY = 86_400_000
/**
 * The suite's "now", cut to the second (MySQL's `TIMESTAMP` keeps no
 * more) and taken once: two calls of `daysAgo(n)` must give the same date,
 * or a re-import across a second boundary would get another id.
 */
const NOW = Math.floor(Date.now() / 1000) * 1000
const daysAgo = (days: number) => new Date(NOW - days * DAY)

type Manager = Awaited<ReturnType<typeof setup>>['manager']
/** The ids of the target's list, newest first. */
async function listed(manager: Manager, target: NotifiableRef, perPage?: number) {
  const { rows } = await manager.list(target, perPage ? { perPage } : {})
  return rows
}
async function unread(manager: Manager) {
  const counts = await manager.counts(me)
  return counts.unread
}

/** A limiter that only records that it was asked. */
class CountingLimiter {
  calls = 0
  config = { stores: { memory: {} } }
  use() {
    return {
      increment: async () => {
        this.calls++
        return { consumed: this.calls }
      },
    }
  }
}

async function setup(inbox: InboxConfig = {}) {
  const limiter = new CountingLimiter()
  const { app, db } = await setupApp({
    inbox: { throttle: { billing: { limit: 1, seconds: 60 } }, ...inbox },
    providers: [
      () =>
        Promise.resolve({
          default: class {
            constructor(protected application: ApplicationService) {}
            register() {
              this.application.container.singleton('limiter.manager' as any, () => limiter)
            }
          },
        }),
    ],
  })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  const events: Array<{ event: string; id?: string }> = []
  const broadcaster: InboxBroadcaster = {
    arrived: (_target, payload) => {
      events.push({ event: 'arrived', id: payload.id })
    },
    changed: () => {
      events.push({ event: 'changed' })
    },
  }
  manager.setBroadcaster(broadcaster)
  const rows = (target: NotifiableRef = me) =>
    db.from('inbox_notifications').where('notifiable_id', target.id).orderBy('id', 'desc')
  return { app, db, manager, events, limiter, rows }
}

const invoice = (title = 'Invoice INV-7 paid') =>
  InboxMessage.make(title).type('invoice.paid').category('billing')

test.group('importId', () => {
  // Fails if uuid's v7 mixes a counter or the clock into an id built from fixed inputs.
  test('v7 with fixed msecs and random gives the same id every time', ({ assert }) => {
    const msecs = Date.UTC(2024, 4, 1, 12, 30)
    const random = createHash('sha256').update('source-1').digest().subarray(0, 16)
    const first = v7({ msecs, random })
    assert.equal(v7({ msecs, random }), first)
    assert.equal(v7({ msecs, random: Uint8Array.from(random) }), first)
    assert.isTrue(validate(first))
    assert.equal(version(first), 7)
  })

  // Fails if the id is not the v7 of (sentAt, sha256([type, id, tenant, sourceId])), or not stable.
  test('is a v7 of sentAt and the first 16 bytes of the owner and source hash', ({ assert }) => {
    const sentAt = new Date(Date.UTC(2024, 4, 1, 12, 30, 15, 250))
    const id = importId(me, 'source-1', sentAt)
    const random = createHash('sha256')
      .update(JSON.stringify(['users', '1', '', 'source-1']))
      .digest()
      .subarray(0, 16)
    assert.equal(id, v7({ msecs: sentAt.getTime(), random }))
    assert.equal(importId({ ...me }, 'source-1', new Date(sentAt)), id)
    assert.notEqual(importId(me, 'source-2', sentAt), id)
    // Another recipient, or the same one in another tenant, gets another id.
    assert.notEqual(importId({ ...me, id: '2' }, 'source-1', sentAt), id)
    assert.notEqual(importId({ ...me, tenantId: 'org-9' }, 'source-1', sentAt), id)
    assert.equal(version(id), 7)
  })

  // Fails if the ids do not sort by sentAt (the list is ordered by id).
  test('sorts by sentAt, whatever the source ids', ({ assert }) => {
    const dates = [
      new Date(Date.UTC(2019, 0, 1)),
      new Date(Date.UTC(2024, 4, 1, 12, 30, 15, 1)),
      new Date(Date.UTC(2024, 4, 1, 12, 30, 15, 2)),
      new Date(Date.UTC(2026, 10, 30)),
    ]
    const ids = dates.map((date, i) => importId(me, `z-${dates.length - i}`, date))
    assert.deepEqual([...ids].sort(), ids)
    // Ids made now sort after every past import.
    assert.isTrue(v7() > ids[ids.length - 1])
  })
})

test.group('InboxManager | import', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if an import goes through store()/#deliver (announced, throttled, collapsed) or loses its times.
  test('imports with its times, seen, without announcing, throttling or collapsing', async ({
    assert,
  }) => {
    const { manager, events, limiter, rows } = await setup()
    const collapsing = () => invoice().group('invoices').collapse(10)

    const paid = await manager.import(me, collapsing(), {
      sourceId: 'paid',
      sentAt: daysAgo(20),
      readAt: daysAgo(19),
    })
    const overdue = await manager.import(me, collapsing(), {
      sourceId: 'overdue',
      sentAt: daysAgo(10),
    })

    assert.equal(paid!.id, importId(me, 'paid', daysAgo(20)))
    assert.equal(paid!.createdAt.toMillis(), daysAgo(20).getTime())
    assert.equal(paid!.seenAt!.toMillis(), daysAgo(20).getTime())
    assert.equal(paid!.readAt!.toMillis(), daysAgo(19).getTime())
    assert.equal(paid!.updatedAt.toMillis(), daysAgo(19).getTime())
    assert.isNull(overdue!.readAt)
    assert.equal(overdue!.seenAt!.toMillis(), daysAgo(10).getTime())
    assert.equal(overdue!.updatedAt.toMillis(), daysAgo(10).getTime())
    for (const row of [paid!, overdue!]) {
      assert.isNull(row.collapsesUntil)
      assert.isNull(row.collapsed)
      assert.isNull(row.uniqueKey)
      assert.isFalse(row.throttled)
      assert.equal(row.groupKey, 'invoices')
    }

    // Newest first, by the original date.
    const stored = await rows()
    assert.deepEqual(
      stored.map((row) => row.id),
      [overdue!.id, paid!.id]
    )
    const counts = await manager.counts(me)
    assert.equal(counts.unread, 1)
    assert.equal(counts.unseen, 0)
    assert.deepEqual(events, [])
    assert.equal(limiter.calls, 0)

    // The next real notification is counted from the start of its throttle.
    await manager.store(me, invoice())
    assert.equal(limiter.calls, 1)
    const [latest] = await rows()
    assert.isFalse(Boolean(latest.throttled))
  })

  // Fails if a re-import writes again (a later read lost) or duplicates the row.
  test('a re-import is skipped and keeps what the user did since', async ({ assert }) => {
    const { manager, rows } = await setup()
    const first = await manager.import(me, invoice(), { sourceId: 'overdue', sentAt: daysAgo(10) })
    await manager.mark(me, [first!.id], 'read')

    const again = await manager.import(me, invoice('Changed title'), {
      sourceId: 'overdue',
      sentAt: daysAgo(10),
    })

    assert.isNull(again)
    const [row] = await listed(manager, me)
    assert.lengthOf(await rows(), 1)
    assert.equal(row.id, first!.id)
    assert.isNotNull(row.readAt)
    assert.equal(row.data.title, 'Invoice INV-7 paid')
    assert.equal(await unread(manager), 0)
  })

  // Fails if the id ignores the owner: a broadcast copied per user shares one sourceId and date.
  test('two owners, or two tenants, importing the same source and date are both stored', async ({
    assert,
  }) => {
    const { manager, db } = await setup()
    const sophie: NotifiableRef = { type: 'users', id: '2', tenantId: null }
    const inOrg: NotifiableRef = { ...me, tenantId: 'org-9' }
    const source = { sourceId: 'broadcast-1', sentAt: daysAgo(5) }

    const mine = await manager.import(me, invoice(), source)
    const hers = await manager.import(sophie, invoice(), source)
    const inTenant = await manager.import(inOrg, invoice(), source)
    assert.isNotNull(mine)
    assert.isNotNull(hers)
    assert.isNotNull(inTenant)
    assert.lengthOf(new Set([mine!.id, hers!.id, inTenant!.id]), 3)
    assert.equal(
      await manager.importMany({ type: 'users', id: '3', tenantId: null }, [
        { message: invoice(), ...source },
      ]),
      1
    )

    // A re-import is still skipped per owner, leaving each row as it was.
    await manager.mark(sophie, [hers!.id], 'read')
    assert.isNull(await manager.import(sophie, invoice('Changed'), source))
    assert.isNull(await manager.import(inOrg, invoice('Changed'), source))
    const row = (await manager.find(sophie, hers!.id))!
    assert.isNotNull(row.readAt)
    assert.equal(row.data.title, 'Invoice INV-7 paid')
    const total = await db.from('inbox_notifications').count('* as n')
    assert.equal(Number(total[0].n), 4)
  })

  // Fails if an id held by another owner is taken for "already imported" (the import lost in silence).
  test('an id held by another owner is an error, not a skip', async ({ assert }) => {
    const { manager, db } = await setup()
    const sentAt = daysAgo(5)
    const id = importId(me, 'x', sentAt)
    const stamp = sqlDateTime(db.connection(), sentAt)
    // Written by other means under another owner (or a hash collision).
    await db.table('inbox_notifications').insert({
      id,
      notifiable_type: 'users',
      notifiable_id: '99',
      tenant_id: '',
      type: 'other',
      data: JSON.stringify({ title: 'Not mine' }),
      created_at: stamp,
      updated_at: stamp,
    })
    await assert.rejects(
      () => manager.import(me, invoice(), { sourceId: 'x', sentAt }),
      E_INBOX_IMPORT_ID_TAKEN
    )
    await assert.rejects(
      () => manager.importMany(me, [{ message: invoice(), sourceId: 'x', sentAt }]),
      /E_INBOX_IMPORT_ID_TAKEN|already used by another/
    )
    assert.lengthOf(await listed(manager, me), 0)
  })

  // Fails if an import replaces or duplicates a once()/key() row the user already has.
  test('a once() or key() the user already has is not imported', async ({ assert }) => {
    const { manager, rows } = await setup()
    const welcome = await manager.store(me, invoice('Welcome').once('welcome'))
    const exported = await manager.store(me, invoice('Export').key('export-7'))

    assert.isNull(
      await manager.import(me, invoice('Old welcome').once('welcome'), {
        sourceId: 'a',
        sentAt: daysAgo(3),
      })
    )
    assert.isNull(
      await manager.import(me, invoice('Old export').key('export-7'), {
        sourceId: 'b',
        sentAt: daysAgo(3),
      })
    )

    const stored = await rows()
    assert.deepEqual(stored.map((row) => row.id).sort(), [welcome!.id, exported!.id].sort())
    assert.equal((await manager.find(me, welcome!.id))!.data.title, 'Welcome')
    assert.equal((await manager.find(me, exported!.id))!.data.title, 'Export')
  })

  // Fails if an imported keyed or once row gets another state than store() gives it (Task 5's table).
  test('imported key() and once() rows behave like stored ones for later sends', async ({
    assert,
  }) => {
    const { manager } = await setup()
    const keyed = await manager.import(me, invoice('Old export').key('export-7'), {
      sourceId: 'k',
      sentAt: daysAgo(2),
    })
    const once = await manager.import(me, invoice('Old welcome').once('welcome'), {
      sourceId: 'o',
      sentAt: daysAgo(2),
    })
    assert.deepEqual(keyed!.collapsed, { v: 1, keyed: true, once: [] })
    assert.deepEqual(once!.collapsed, { v: 1 })
    assert.equal(keyed!.uniqueKey, 'export-7')
    assert.equal(once!.uniqueKey, 'welcome')

    // A key() send replaces the imported keyed row; the once() row holds its key.
    const replaced = await manager.store(me, invoice('New export').key('export-7'))
    assert.notEqual(replaced!.id, keyed!.id)
    // The old id still resolves to the replaced row.
    assert.equal((await manager.findByAnyId(me, keyed!.id))!.id, replaced!.id)
    assert.isNull(await manager.store(me, invoice('Welcome').once('welcome')))
    assert.isNull(await manager.store(me, invoice('Welcome').key('welcome')))
  })

  // Fails if the import reads the tenant from elsewhere than the target.
  test('the tenant comes from the target', async ({ assert }) => {
    const { manager, db } = await setup()
    const inOrg: NotifiableRef = { ...me, tenantId: 'org-9' }
    await manager.import(inOrg, invoice(), { sourceId: 'x', sentAt: daysAgo(1) })
    const [row] = await db.from('inbox_notifications')
    assert.equal(row.tenant_id, 'org-9')
    assert.lengthOf(await listed(manager, me), 0)
    assert.lengthOf(await listed(manager, inOrg), 1)
  })

  // Fails if a mute is applied to an import (the reference imports past any mute).
  test('a muted group is still imported', async ({ assert }) => {
    const { manager } = await setup()
    await manager.mute(me, 'invoices')
    assert.isNotNull(
      await manager.import(me, invoice().group('invoices'), { sourceId: 'm', sentAt: daysAgo(1) })
    )
  })

  // Fails if a date the id or MySQL's TIMESTAMP cannot hold is written (MySQL's IGNORE would store zeros).
  test('refuses a sentAt in the future or before 1970, and a bad readAt, writing nothing', async ({
    assert,
  }) => {
    const { manager, rows } = await setup()
    const future = new Date(Date.now() + DAY)
    await assert.rejects(
      () => manager.import(me, invoice(), { sourceId: 'f', sentAt: future }),
      RangeError
    )
    await assert.rejects(
      () => manager.import(me, invoice(), { sourceId: 'f', sentAt: new Date(-DAY) }),
      RangeError
    )
    await assert.rejects(
      () => manager.import(me, invoice(), { sourceId: 'f', sentAt: new Date(Number.NaN) }),
      RangeError
    )
    await assert.rejects(
      () => manager.import(me, invoice(), { sourceId: 'f', sentAt: daysAgo(1), readAt: future }),
      RangeError
    )
    await assert.rejects(
      () => manager.import(me, invoice(), { sourceId: '', sentAt: daysAgo(1) }),
      TypeError
    )
    assert.lengthOf(await rows(), 0)
  })

  // Fails if the import skips the length check (MySQL's INSERT IGNORE would cut the field short).
  test('refuses a field over its column width', async ({ assert }) => {
    const { manager, rows } = await setup()
    await assert.rejects(
      () =>
        manager.import(me, invoice().type('t'.repeat(256)), { sourceId: 'l', sentAt: daysAgo(1) }),
      E_INBOX_FIELD_TOO_LONG
    )
    await assert.rejects(
      () =>
        manager.import(me, invoice().key('k'.repeat(256)), { sourceId: 'l', sentAt: daysAgo(1) }),
      E_INBOX_FIELD_TOO_LONG
    )
    assert.lengthOf(await rows(), 0)
  })

  // Fails if open clients would not reload: the revision must move on an import.
  test('an import moves the revision', async ({ assert }) => {
    const { manager } = await setup()
    await manager.store(me, invoice('Now'))
    const before = await manager.revision(me)
    await manager.import(me, invoice(), { sourceId: 'r', sentAt: daysAgo(30) })
    assert.notEqual(await manager.revision(me), before)
  })

  // Fails if a conflict inside the caller's transaction raises (and aborts it on Postgres), or the import escapes it.
  test("imports in the caller's transaction, and a conflict there does not abort it", async ({
    assert,
  }) => {
    const { manager, db, rows } = await setup()
    await manager.store(me, invoice('Welcome').once('welcome'))
    await db.transaction(async (trx) => {
      const first = await manager.import(me, invoice().useTransaction(trx), {
        sourceId: 't',
        sentAt: daysAgo(1),
      })
      assert.isNotNull(first)
      const again = await manager.import(me, invoice().useTransaction(trx), {
        sourceId: 't',
        sentAt: daysAgo(1),
      })
      assert.isNull(again)
      const held = await manager.import(me, invoice().once('welcome').useTransaction(trx), {
        sourceId: 'u',
        sentAt: daysAgo(1),
      })
      assert.isNull(held)
      // The transaction is still usable.
      const inTrx = await trx.from('inbox_notifications').count('* as total')
      assert.equal(Number(inTrx[0].total), 2)
    })
    assert.lengthOf(await rows(), 2)

    try {
      await db.transaction(async (trx) => {
        await manager.import(me, invoice().useTransaction(trx), {
          sourceId: 'v',
          sentAt: daysAgo(1),
        })
        throw new Error('rollback')
      })
    } catch {}
    assert.lengthOf(await rows(), 2)
  })
})

test.group('InboxManager | importMany', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if importMany is not chunked by 200, or miscounts what it inserted.
  test('imports in chunks of 200 and returns how many it inserted', async ({ assert }) => {
    const { manager, db, rows, events } = await setup()
    const records = Array.from({ length: 450 }, (_, i) => ({
      message: invoice(`Invoice ${i}`),
      sourceId: `n-${i}`,
      sentAt: new Date(daysAgo(30).getTime() + i * 1000),
    }))

    const inserts: string[] = []
    const listener = (query: { sql: string }) => {
      if (/^insert/i.test(query.sql)) inserts.push(query.sql)
    }
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    let inserted: number
    try {
      inserted = await manager.importMany(me, records)
    } finally {
      knex.off('query', listener)
    }

    assert.equal(inserted, 450)
    assert.lengthOf(inserts, 3)
    assert.lengthOf(await rows(), 450)
    assert.deepEqual(events, [])
    // Ordered by sentAt.
    const newest = await listed(manager, me, 2)
    assert.deepEqual(
      newest.map((row) => row.data.title),
      ['Invoice 449', 'Invoice 448']
    )

    // A re-run inserts nothing.
    assert.equal(await manager.importMany(me, records), 0)
    assert.lengthOf(await rows(), 450)
  })

  // Fails if a once() key repeated inside one batch, or already held, is imported twice.
  test('counts only the rows it inserted, keys included', async ({ assert }) => {
    const { manager } = await setup()
    await manager.store(me, invoice('Held').once('held'))
    const inserted = await manager.importMany(me, [
      { message: invoice('A').once('dup'), sourceId: 'a', sentAt: daysAgo(3) },
      { message: invoice('B').once('dup'), sourceId: 'b', sentAt: daysAgo(2) },
      { message: invoice('C').once('held'), sourceId: 'c', sentAt: daysAgo(2) },
      { message: invoice('D'), sourceId: 'd', sentAt: daysAgo(1) },
      { message: invoice('D again'), sourceId: 'd', sentAt: daysAgo(1) },
    ])
    assert.equal(inserted, 2)
    assert.lengthOf(await listed(manager, me), 3)
  })

  // Fails if one bad row is found only after earlier chunks were written.
  test('checks every row before writing any', async ({ assert }) => {
    const { manager, rows } = await setup()
    const records = Array.from({ length: 250 }, (_, i) => ({
      message: invoice(),
      sourceId: `n-${i}`,
      sentAt: daysAgo(1),
    }))
    records[240].sentAt = new Date(Date.now() + DAY)
    await assert.rejects(() => manager.importMany(me, records), RangeError)
    assert.lengthOf(await rows(), 0)
  })

  // Fails if importMany ignores the messages' transaction, or accepts several.
  test("runs in the messages' transaction, and refuses messages in different ones", async ({
    assert,
  }) => {
    const { manager, db, rows } = await setup()
    try {
      await db.transaction(async (trx) => {
        const n = await manager.importMany(me, [
          { message: invoice().useTransaction(trx), sourceId: 'a', sentAt: daysAgo(1) },
          { message: invoice().useTransaction(trx), sourceId: 'b', sentAt: daysAgo(1) },
        ])
        assert.equal(n, 2)
        throw new Error('rollback')
      })
    } catch {}
    assert.lengthOf(await rows(), 0)

    await db.transaction(async (trx) => {
      await assert.rejects(
        () =>
          manager.importMany(me, [
            { message: invoice().useTransaction(trx), sourceId: 'a', sentAt: daysAgo(1) },
            { message: invoice(), sourceId: 'b', sentAt: daysAgo(1) },
          ]),
        TypeError
      )
    })
  })
})

import { test } from '@japa/runner'
import { v7 } from 'uuid'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { MARK_INBOX_VERDICT, MARK_SEND_ID } from '../../src/inbox/internal.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import { InboxNotification } from '../../src/inbox/models/inbox_notification.js'
import type { InboxBroadcaster, NotifiableRef } from '../../src/types.js'
import { blockedOrSettled, DIALECT, setupApp, teardownApp, waitUntilBlocked } from '../helpers.js'

/**
 * `key()` and `once()` together, after the reference's delivery tests
 * (`REF/tests/DeliveryTest.php`, from "stores and sends a notification
 * only once per user under the key of once()"). Where the reference moves
 * a replaced row to the top by its `created_at`, here it gets a new id
 * (`replaces` names the old one).
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }

const HOUR = 3_600_000

type Arrived = { id: string; replaces?: string; quiet?: true }

async function setup() {
  const { app, db } = await setupApp()
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  const arrived: Arrived[] = []
  const changed: unknown[] = []
  const broadcaster: InboxBroadcaster = {
    arrived: (_target, payload) => {
      arrived.push({
        id: payload.id,
        ...(payload.replaces ? { replaces: payload.replaces } : {}),
        ...(payload.quiet ? { quiet: payload.quiet } : {}),
      })
    },
    changed: (_target, payload) => {
      changed.push(payload.change)
    },
  }
  manager.setBroadcaster(broadcaster)

  const exportStatus = (title: string, once?: string) => {
    const message = InboxMessage.make(title).type('export.status').key('export-7')
    if (once) message.once(once)
    return message
  }
  const ids = async () => {
    const { rows } = await manager.list(me, { filter: 'all' })
    return rows.map((row) => row.id)
  }
  const rows = () => db.from('inbox_notifications').orderBy('id', 'asc')
  return { app, db, manager, arrived, changed, exportStatus, ids, rows }
}

test.group('InboxManager | key and once', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if a keyed re-send stays in place (the blind upsert kept the id),
  // or does not announce the move with `replaces`.
  test('a key() re-send with a new once() replaces the row and brings it to the top', async ({
    assert,
  }) => {
    const { manager, arrived, exportStatus, ids } = await setup()
    const first = await manager.store(me, exportStatus('Exporting your files…', 'started'))
    const plain = await manager.store(me, InboxMessage.make('Other').type('test'))
    await manager.mark(me, [first!.id], 'read')
    arrived.length = 0

    const replaced = await manager.store(me, exportStatus('Your files are ready', 'ready'))

    assert.isNotNull(replaced)
    assert.notEqual(replaced!.id, first!.id)
    assert.equal(replaced!.data.title, 'Your files are ready')
    assert.isNull(replaced!.readAt)
    assert.deepEqual(await ids(), [replaced!.id, plain!.id])
    assert.deepEqual(arrived, [{ id: replaced!.id, replaces: first!.id }])
    assert.deepEqual(replaced!.collapsed?.once, ['started', 'ready'])
    assert.isTrue(replaced!.collapsed?.keyed)
    assert.deepEqual(replaced!.collapsed?.ids, [first!.id])
  })

  // Fails if the once() list is not checked on the replace path: a webhook
  // that arrives twice would bring an older status back.
  test('a once() key that replaced the row before neither replaces nor announces', async ({
    assert,
  }) => {
    const { manager, arrived, exportStatus, rows } = await setup()
    await manager.store(me, exportStatus('Exporting your files…', 'started'))
    const ready = await manager.store(me, exportStatus('Your files are ready', 'ready'))
    arrived.length = 0

    assert.isNull(await manager.store(me, exportStatus('Exporting your files…', 'started')))
    assert.isNull(await manager.store(me, exportStatus('Your files are ready', 'ready')))

    const all = await rows()
    assert.lengthOf(all, 1)
    assert.equal(all[0].id, ready!.id)
    assert.lengthOf(arrived, 0)
  })

  // Fails if the replace path cannot tell a row stored with once() alone
  // from a keyed one: the key() would take the row over.
  test('a row stored with once() alone is never replaced by a key() of the same string', async ({
    assert,
  }) => {
    const { manager, arrived, rows } = await setup()
    const invoice = await manager.store(
      me,
      InboxMessage.make('Invoice INV-7 is overdue').type('invoice').once('export-7')
    )
    arrived.length = 0

    const keyed = InboxMessage.make('Your files are ready').type('export.status').key('export-7')
    assert.isNull(await manager.store(me, keyed))

    const all = await rows()
    assert.lengthOf(all, 1)
    assert.equal(all[0].id, invoice!.id)
    assert.lengthOf(arrived, 0)
  })

  // Fails if a once() send is stored over a keyed row with that string.
  test('a once() send is held back by a keyed row with that string', async ({ assert }) => {
    const { manager, exportStatus, rows } = await setup()
    await manager.store(me, exportStatus('Your files are ready'))

    const invoice = InboxMessage.make('Invoice INV-7 is overdue').type('invoice').once('export-7')
    assert.isNull(await manager.store(me, invoice))
    assert.lengthOf(await rows(), 1)
  })

  // Fails if the replacement keeps any state of the row it replaces.
  test('the replacement is unarchived, unsnoozed, without result, and takes the new columns', async ({
    assert,
  }) => {
    const { manager, db, exportStatus } = await setup()
    const first = await manager.store(
      me,
      exportStatus('Exporting your files…').category('exports').quiet()
    )
    const stamp = sqlDateTime(db.connection(), new Date(Date.now() - HOUR))
    await db
      .from('inbox_notifications')
      .where('id', first!.id)
      .update({
        read_at: stamp,
        seen_at: stamp,
        archived_at: stamp,
        snoozed_until: sqlDateTime(db.connection(), new Date(Date.now() + HOUR)),
        result: JSON.stringify({ action: 0, message: 'Cancelled', completedAt: 'x' }),
      })

    const replaced = await manager.store(
      me,
      InboxMessage.make('Your files are ready')
        .type('export.ready')
        .category('downloads')
        .group('export:7')
        .key('export-7')
    )

    const row = await InboxNotification.findOrFail(replaced!.id)
    assert.isNull(row.readAt)
    assert.isNull(row.seenAt)
    assert.isNull(row.archivedAt)
    assert.isNull(row.snoozedUntil)
    assert.isNull(row.result)
    assert.isFalse(Boolean(row.quiet))
    assert.equal(row.type, 'export.ready')
    assert.equal(row.category, 'downloads')
    assert.equal(row.groupKey, 'export:7')
    assert.equal(row.data.title, 'Your files are ready')
  })

  // Fails if a quiet keyed re-send is announced loudly, or not at all (it
  // arrives quietly, still naming the id it replaces).
  test('a quiet key() re-send replaces the row and arrives quietly', async ({ assert }) => {
    const { manager, arrived, exportStatus } = await setup()
    const first = await manager.store(me, exportStatus('Exporting your files…'))
    arrived.length = 0

    const replaced = await manager.store(me, exportStatus('Your files are ready').quiet())

    assert.notEqual(replaced!.id, first!.id)
    assert.deepEqual(arrived, [{ id: replaced!.id, replaces: first!.id, quiet: true }])
  })

  // Fails if update(key) moves the row, gives it a new id or resets read/seen.
  test('update(key) edits in place: same id, same place, read and seen kept', async ({
    assert,
  }) => {
    const { manager, arrived, exportStatus, ids } = await setup()
    const keyed = await manager.store(me, exportStatus('Exporting your files…'))
    const later = await manager.store(me, InboxMessage.make('Later').type('test'))
    await manager.mark(me, [keyed!.id], 'read')
    const before = await InboxNotification.findOrFail(keyed!.id)
    arrived.length = 0

    assert.isTrue(await manager.update(me, 'export-7', (data) => ({ ...data, title: '50%' })))

    const after = await InboxNotification.findOrFail(keyed!.id)
    assert.equal(after.data.title, '50%')
    assert.equal(after.readAt?.toMillis(), before.readAt?.toMillis())
    assert.equal(after.seenAt?.toMillis(), before.seenAt?.toMillis())
    assert.deepEqual(await ids(), [later!.id, keyed!.id])
    assert.lengthOf(arrived, 0)
  })

  // Fails if two first sends of a key can both insert, or the loser fails on
  // the unique index instead of replacing the winner's row.
  test('two concurrent first sends of a key leave one row', async ({ assert }) => {
    const { manager, db, arrived, exportStatus, rows } = await setup()
    let stored!: () => void
    const holding = new Promise<void>((resolve) => (stored = resolve))
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))

    // The first send's row is inserted but not committed while the second runs.
    const first = db.transaction(async (trx) => {
      const row = await manager.store(me, exportStatus('First').useTransaction(trx))
      stored()
      await gate
      return row
    })
    await holding
    const second = manager.store(me, exportStatus('Second'))
    try {
      await waitUntilBlocked(db)
    } finally {
      release()
    }
    const [winner, loser] = await Promise.all([first, second])

    const all = await rows()
    assert.lengthOf(all, 1)
    // The second send came after the first committed, so it replaced it.
    assert.equal(all[0].id, loser!.id)
    // Each arrival is sent after its own commit, so their order is not fixed.
    assert.sameDeepMembers(arrived, [{ id: winner!.id }, { id: loser!.id, replaces: winner!.id }])
  })

  // Fails without the row lock on the replace path: two re-sends with the
  // same once() key could both read the list without it and both replace.
  test('two concurrent re-sends with the same once() replace once', async ({ assert }) => {
    const { manager, arrived, exportStatus, rows } = await setup()
    await manager.store(me, exportStatus('Exporting your files…'))
    arrived.length = 0

    const results = await Promise.all([
      manager.store(me, exportStatus('Ready', 'ready')),
      manager.store(me, exportStatus('Ready', 'ready')),
    ])

    assert.lengthOf(
      results.filter((row) => row !== null),
      1
    )
    assert.lengthOf(arrived, 1)
    assert.lengthOf(await rows(), 1)
  })

  // Fails if a key() row stored before this stage (collapsed null) is not
  // treated as keyed, or a once() send stops being held back by it.
  test('a keyed row stored before this stage, with no state, is replaced', async ({ assert }) => {
    const { manager, db, arrived, exportStatus, rows } = await setup()
    const legacy = await manager.store(me, exportStatus('Exporting your files…'))
    await db.from('inbox_notifications').where('id', legacy!.id).update({ collapsed: null })
    arrived.length = 0

    const onceOnly = InboxMessage.make('Again').type('export.status').once('export-7')
    assert.isNull(await manager.store(me, onceOnly))

    const replaced = await manager.store(me, exportStatus('Your files are ready', 'ready'))
    assert.notEqual(replaced!.id, legacy!.id)
    assert.deepEqual(replaced!.collapsed?.once, ['ready'])
    assert.lengthOf(await rows(), 1)
    assert.deepEqual(arrived, [{ id: replaced!.id, replaces: legacy!.id }])
  })

  // Fails if the replace path reads the row by a plain select: MySQL's
  // repeatable read would keep the transaction's older snapshot, miss the
  // row another connection committed, and fail on the unique index. Needs
  // a second connection, which SQLite's pool does not have.
  test('a key() in a transaction replaces a row another connection stored after its snapshot', async ({
    assert,
  }) => {
    if (DIALECT === 'sqlite') return
    const { manager, db, exportStatus, rows } = await setup()
    let first: InboxNotification | null = null
    const replaced = await db.transaction(async (trx) => {
      // The transaction reads a snapshot from its first read on.
      assert.isNull(await trx.from('inbox_notifications').where('unique_key', 'export-7').first())
      first = await manager.store(me, exportStatus('Exporting your files…'))
      return manager.store(me, exportStatus('Your files are ready').useTransaction(trx))
    })

    assert.notEqual(replaced!.id, first!.id)
    const all = await rows()
    assert.lengthOf(all, 1)
    assert.equal(all[0].id, replaced!.id)
  })

  // Fails if wouldStore() lets through what store() would skip for a key or
  // a once() key, so withInboxRules() would still send the other channels.
  test('wouldStore() answers the once() and key() rules', async ({ assert }) => {
    const { manager, exportStatus } = await setup()
    await manager.store(me, exportStatus('Exporting your files…', 'started'))
    await manager.store(me, InboxMessage.make('Invoice').type('invoice').once('invoice-7'))

    // A once() key already taken: by a row of its own, or in the keyed row's list.
    assert.isFalse(await manager.wouldStore(me, InboxMessage.make('x').type('t').once('invoice-7')))
    assert.isFalse(await manager.wouldStore(me, exportStatus('Again', 'started')))
    // A key() whose string a row stored with once() alone holds.
    assert.isFalse(await manager.wouldStore(me, InboxMessage.make('x').type('t').key('invoice-7')))
    // A once() whose string is a keyed row's key.
    assert.isFalse(await manager.wouldStore(me, InboxMessage.make('x').type('t').once('export-7')))

    assert.isTrue(await manager.wouldStore(me, exportStatus('Ready', 'ready')))
    assert.isTrue(await manager.wouldStore(me, exportStatus('Ready')))
    assert.isTrue(await manager.wouldStore(me, InboxMessage.make('x').type('t').once('new')))
    assert.isTrue(await manager.wouldStore(me, InboxMessage.make('x').type('t').key('new')))
  })

  // Fails if a muted send records its once() key: the next send of that key,
  // once the thread is unmuted, would be skipped as a repeat.
  test('a send skipped as muted does not record its once() key', async ({ assert }) => {
    const { manager, exportStatus } = await setup()
    await manager.store(me, exportStatus('Exporting your files…').group('export:7'))
    await manager.mute(me, 'export:7')

    assert.isNull(await manager.store(me, exportStatus('Ready', 'ready').group('export:7')))
    await manager.unmute(me, 'export:7')

    const replaced = await manager.store(me, exportStatus('Ready', 'ready').group('export:7'))
    assert.isNotNull(replaced)
    assert.deepEqual(replaced!.collapsed?.once, ['ready'])
  })

  // Fails if a key() send in the app's transaction reads the key locked
  // before the row exists: on MySQL that gap lock blocks the other first
  // send's insert, and this one's next insert then deadlocks.
  test("first key() sends in the app's transactions, for different recipients, all commit", async ({
    assert,
  }) => {
    const { db, manager } = await setup()
    const you: NotifiableRef = { type: 'users', id: '2', tenantId: null }
    const keyed = (k: string) => InboxMessage.make('Status').type('export.status').key(k)
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    let firstDone!: () => void
    const first = new Promise<void>((resolve) => (firstDone = resolve))

    const mine = db.transaction(async (trx) => {
      await manager.store(me, keyed('export-7').useTransaction(trx))
      firstDone()
      await held
      await manager.store(me, keyed('export-8').useTransaction(trx))
    })
    await first
    const yours = db.transaction((trx) => manager.store(you, keyed('export-7').useTransaction(trx)))
    await blockedOrSettled(db, yours)
    release()

    const results = await Promise.allSettled([mine, yours])
    assert.deepEqual(
      results.map((r) => r.status),
      ['fulfilled', 'fulfilled']
    )
    const stored = await db.from('inbox_notifications').count('* as n')
    assert.equal(Number(stored[0].n), 3)
  })

  // Decision 4 of Stage 6: a replacement takes the send id of the send that
  // replaced, and the id before it stays reachable in `collapsed.ids`.
  test('a key() replacement takes the send id, the previous one in collapsed.ids', async ({
    assert,
  }) => {
    const { manager, exportStatus } = await setup()
    const first = v7()
    const second = v7()
    const mark = (message: InboxMessage, id: string) =>
      message[MARK_INBOX_VERDICT](me, true)[MARK_SEND_ID](id)
    const stored = await manager.store(me, mark(exportStatus('Exporting'), first))
    assert.equal(stored!.id, first)
    const replaced = await manager.store(me, mark(exportStatus('Ready'), second))
    assert.equal(replaced!.id, second)
    assert.deepEqual(replaced!.collapsed?.ids, [first])
  })
})

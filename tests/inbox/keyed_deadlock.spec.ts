import { test } from '@japa/runner'

import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { InboxNotification } from '../../src/inbox/models/inbox_notification.js'
import type { NotifiableRef } from '../../src/types.js'
import { DIALECT, setupApp, teardownApp, waitUntilBlocked } from '../helpers.js'

/**
 * A wake (which locks the row by primary key, then rewrites every index
 * entry as the id changes) and a `key()` re-send (which locks the row
 * through the key's index, then the primary key) on the same row take
 * their locks crosswise: on MySQL the database can kill one of them as a
 * deadlock. Outside an app's transaction neither may fail for it: the
 * re-send runs its transaction again, the wake leaves the row for the
 * next read.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }

function deadlock() {
  return Object.assign(new Error('Deadlock found when trying to get lock'), {
    code: 'ER_LOCK_DEADLOCK',
    errno: 1213,
  })
}

async function setup() {
  const { app, db } = await setupApp()
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  const hooks = manager[INBOX_TEST_HOOKS]()
  const errors: unknown[] = []
  ;(manager as any).logger = {
    error: (payload: unknown) => errors.push(payload),
    warn: () => {},
    debug: () => {},
  }
  const status = (title: string) => InboxMessage.make(title).type('export').key('export-7')

  /** Makes the next `count` transactions the manager opens fail as a deadlock would. */
  function failTransactions(count: number) {
    const original = db.transaction.bind(db)
    let left = count
    ;(db as any).transaction = (...args: any[]) => {
      if (left > 0) {
        left--
        return Promise.reject(deadlock())
      }
      return (original as any)(...args)
    }
    return () => {
      ;(db as any).transaction = original
    }
  }
  return { app, db, manager, hooks, errors, status, failTransactions }
}

test.group('InboxManager | key() re-sends and wakes that deadlock', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if #storeKeyed lets a deadlock of its replace transaction reach
  // the caller instead of running it again (documentation: sends outside your
  // transaction never deadlock).
  test('a re-send whose transaction is killed as a deadlock runs it again', async ({ assert }) => {
    const { manager, status, failTransactions } = await setup()
    const first = (await manager.store(me, status('Exporting')))!

    const restore = failTransactions(2)
    let replaced: InboxNotification | null
    try {
      replaced = await manager.store(me, status('Ready'))
    } finally {
      restore()
    }

    assert.isNotNull(replaced!)
    assert.notEqual(replaced!.id, first.id)
    const rows = await InboxNotification.query().where('unique_key', 'export-7')
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].data.title, 'Ready')
  })

  // Fails if a wake that deadlocks is logged as a failure (and remembered
  // as one) instead of being left for the next read.
  test('a wake killed as a deadlock is skipped quietly and wakes on the next read', async ({
    assert,
  }) => {
    const { manager, errors, status, failTransactions } = await setup()
    const row = (await manager.store(me, status('Exporting')))!
    await manager.snooze(me, [row.id], new Date(Math.floor(Date.now() / 1000) * 1000 - 30_000))

    const restore = failTransactions(1)
    try {
      assert.equal(await manager.wake(me), 0)
    } finally {
      restore()
    }
    assert.deepEqual(errors, [])
    assert.equal(await manager.wake(me), 1)
  })

  // The real thing, on MySQL only (Postgres does not lock index entries,
  // and SQLite has one connection): the wake holds the row by its primary
  // key while the re-send holds the key's index entry and waits for the
  // row; the wake then rewrites the index entry. Fails if either side
  // throws, or the row ends up anything but re-sent.
  test('a wake and a re-send crossing on MySQL both settle without an error', async ({
    assert,
  }) => {
    if (DIALECT !== 'mysql') return
    const { db, manager, hooks, errors, status } = await setup()
    const row = (await manager.store(me, status('Exporting')))!
    await manager.snooze(me, [row.id], new Date(Math.floor(Date.now() / 1000) * 1000 - 30_000))
    const seen = await InboxNotification.findOrFail(row.id)

    let locked!: () => void
    const holding = new Promise<void>((resolve) => (locked = resolve))
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const wake = hooks.wakeRow(me, seen, async () => {
      locked()
      await gate
    })
    await holding
    const send = manager.store(me, status('Ready'))
    try {
      await waitUntilBlocked(db)
    } finally {
      release()
    }
    const [, sent] = await Promise.all([wake, send])

    assert.isNotNull(sent)
    const rows = await InboxNotification.query().where('unique_key', 'export-7')
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].data.title, 'Ready')
    assert.isNull(rows[0].snoozedUntil)
    assert.deepEqual(errors, [])
  })

  // Fails if #onLockedRow falls out of its loop after the last deadlock and
  // answers "no such item" (false), as if the row did not exist.
  test('a by-key action deadlocked on every attempt throws the deadlock', async ({ assert }) => {
    const { manager, status, failTransactions } = await setup()
    await manager.store(me, status('Exporting'))

    const restore = failTransactions(5)
    try {
      await assert.rejects(
        () => manager.update(me, 'export-7', status('Ready')),
        'Deadlock found when trying to get lock'
      )
    } finally {
      restore()
    }
    const row = await InboxNotification.query().where('unique_key', 'export-7').firstOrFail()
    assert.equal(row.data.title, 'Exporting')
  })

  // Fails if the rethrow above came before the last attempt: four deadlocks
  // in a row still end in a write.
  test('a by-key action deadlocked four times in a row is written on the fifth', async ({
    assert,
  }) => {
    const { manager, status, failTransactions } = await setup()
    await manager.store(me, status('Exporting'))

    const restore = failTransactions(4)
    try {
      assert.isTrue(await manager.update(me, 'export-7', status('Ready')))
    } finally {
      restore()
    }
    const row = await InboxNotification.query().where('unique_key', 'export-7').firstOrFail()
    assert.equal(row.data.title, 'Ready')
  })
})

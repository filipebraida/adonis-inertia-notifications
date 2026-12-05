import { test } from '@japa/runner'

import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { DIALECT, setupApp, teardownApp, waitUntilBlocked } from '../helpers.js'

/**
 * The upkeep of announcements (Stage 7, Task 6, decision 5): `prune()`
 * deletes the ended ones and those older than `pruneAfterDays`, read or
 * not, with every person's state, deleted first and never through the
 * foreign key's cascade (SQLite applies it only with its `foreign_keys`
 * pragma: better-sqlite3 turns it on, the `sqlite3` driver leaves it off,
 * so these tests turn it off); `forgetOwner()` deletes one person's states, for an
 * account deletion.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const other: NotifiableRef = { type: 'users', id: '2', tenantId: 'org-a' }

const SECOND = 1000
const DAY = 24 * 3600 * SECOND

/** A whole second in the past: the stamps of SQLite and MySQL keep whole seconds. */
const T0 = new Date('2025-03-01T10:00:00.000Z').getTime()

const CONFIG: InboxConfig = { announcements: {} }

async function setup(inbox: InboxConfig = CONFIG) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  // As an app on the `sqlite3` driver runs: no cascade to lean on.
  if (DIALECT === 'sqlite') await db.rawQuery('PRAGMA foreign_keys = OFF')
  let now = T0
  const hooks = manager[INBOX_TEST_HOOKS]()
  hooks.setClock(() => now)
  const publish = async (title: string, options?: { expiresAt?: Date | null }) => {
    const row = await manager.announcements.publish(InboxMessage.make(title), options)
    return row.id
  }
  const ids = async () => {
    const rows = await db.from('inbox_announcements').select('id').orderBy('id')
    return rows.map((r) => String(r.id))
  }
  const states = async () => {
    const rows = await db
      .from('inbox_announcement_states')
      .select('announcement_id', 'notifiable_id')
      .orderBy(['announcement_id', 'notifiable_id'])
    return rows.map((r) => `${r.announcement_id}:${r.notifiable_id}`)
  }
  /** A state row written by hand, as an action (or an older release) leaves it. */
  async function addState(announcementId: string, who: NotifiableRef) {
    const client = db.connection()
    await db.table('inbox_announcement_states').insert({
      announcement_id: announcementId,
      notifiable_type: who.type,
      notifiable_id: who.id,
      read_at: sqlDateTime(client, new Date(now)),
      state_changed_at: sqlDateTime(client, new Date(now)),
    })
  }
  /** The SQL `fn` runs. */
  async function sqlOf(fn: () => Promise<unknown>) {
    const queries: string[] = []
    const listener = (query: { sql: string }) => queries.push(query.sql)
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    try {
      await fn()
    } finally {
      knex.off('query', listener)
    }
    return queries
  }
  return {
    app,
    db,
    manager,
    hooks,
    publish,
    ids,
    states,
    addState,
    sqlOf,
    setNow: (time: number) => {
      now = time
    },
  }
}

test.group('announcements | prune', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if an ended announcement is kept (it is gone for everyone and
  // nothing brings it back but an edit of its end), or a live one goes.
  test('deletes an ended announcement with its states, keeps a live one', async ({ assert }) => {
    const { manager, publish, ids, states, addState, setNow } = await setup()
    const ended = await publish('ended', { expiresAt: new Date(T0 + 60 * SECOND) })
    const live = await publish('live', { expiresAt: new Date(T0 + DAY) })
    const forever = await publish('forever')
    await addState(ended, me)
    await addState(ended, other)
    await addState(live, me)
    setNow(T0 + 60 * SECOND)

    assert.equal(await manager.announcements.prune(), 1)
    assert.deepEqual(await ids(), [live, forever].sort())
    assert.deepEqual(await states(), [`${live}:1`])
  })

  // Fails if the age is not counted from the publication on the manager's
  // clock, if a read one is kept or an unread one spared.
  test('deletes those older than the days given (default pruneAfterDays), read or not', async ({
    assert,
  }) => {
    const { manager, publish, ids, states, addState, setNow } = await setup({
      announcements: {},
      pruneAfterDays: 30,
    })
    const read = await publish('old, read')
    const unread = await publish('old, unread')
    await addState(read, me)
    setNow(T0 + 20 * DAY)
    const recent = await publish('recent')
    await addState(recent, me)

    // 30 days after the first two: exactly 30 is not older than 30.
    setNow(T0 + 30 * DAY)
    assert.equal(await manager.announcements.prune(), 0)
    setNow(T0 + 30 * DAY + SECOND)
    assert.equal(await manager.announcements.prune(100), 0)
    assert.equal(await manager.announcements.prune(), 2)
    assert.deepEqual(await ids(), [recent])
    assert.deepEqual(await states(), [`${recent}:1`])
    assert.isNull(await manager.announcements.find(unread))
  })

  // Fails if a state whose announcement row is already gone (deleted by
  // hand, or left by an older release on SQLite without the cascade)
  // stays forever.
  test('deletes the states of an announcement that is no longer there', async ({ assert }) => {
    const { db, manager, publish, states, addState } = await setup()
    const kept = await publish('kept')
    await addState(kept, me)
    const gone = await publish('gone')
    await addState(gone, me)
    await addState(gone, other)
    // As SQLite leaves it without its foreign keys pragma.
    await db.from('inbox_announcements').where('id', gone).delete()
    assert.lengthOf(await states(), 3)

    assert.equal(await manager.announcements.prune(), 0)
    assert.deepEqual(await states(), [`${kept}:1`])
  }).skip(DIALECT !== 'sqlite', 'Postgres and MySQL keep their foreign key: no orphan can be made')

  // Fails on MySQL with "Deadlock found" when prune deletes the states
  // before it locks the announcement rows (as withdraw did, Task 3).
  test('waits for an action that holds the announcement, then removes its state', async ({
    assert,
  }) => {
    const { db, manager, hooks, publish, states, setNow } = await setup()
    const a = await publish('ending', { expiresAt: new Date(T0 + 60 * SECOND) })
    setNow(T0 + 30 * SECOND)
    let pruning: Promise<number> | null = null
    hooks.setAfterAnnouncementLock(async () => {
      setNow(T0 + 60 * SECOND)
      pruning = manager.announcements.prune()
      await waitUntilBlocked(db)
    })
    try {
      assert.deepEqual(await manager.mark(me, [a], 'read'), [a])
    } finally {
      hooks.setAfterAnnouncementLock(null)
    }
    assert.equal(await pruning!, 1)
    assert.lengthOf(await states(), 0)
  }).timeout(10_000)

  // Fails if prune deletes an announcement whose end was moved out of
  // reach after it was chosen and before it was locked.
  test('an announcement edited to live meanwhile is kept', async ({ assert }) => {
    const { manager, publish, ids, setNow } = await setup()
    const a = await publish('ending', { expiresAt: new Date(T0 + 60 * SECOND) })
    setNow(T0 + 60 * SECOND)
    manager.announcements[INBOX_TEST_HOOKS]().setAfterPruneChoice(async () => {
      setNow(T0 + 61 * SECOND)
      await manager.announcements.update(a, null, { expiresAt: new Date(T0 + DAY) })
      setNow(T0 + 60 * SECOND)
    })
    assert.equal(await manager.announcements.prune(), 0)
    assert.deepEqual(await ids(), [a])
  })

  // Fails if the clock of the manager (testing.setClock) is not the one used.
  test('reads the manager clock', async ({ assert }) => {
    const { manager, publish, ids, setNow } = await setup()
    await publish('one', { expiresAt: new Date(T0 + DAY) })
    setNow(T0 + DAY - SECOND)
    assert.equal(await manager.announcements.prune(), 0)
    setNow(T0 + DAY)
    assert.equal(await manager.announcements.prune(), 1)
    assert.deepEqual(await ids(), [])
  })

  // Task 6 review m-1. Fails if the states of an announcement read by many
  // go in one unbounded statement while its row lock is held (a large undo
  // log, and on MySQL a gap lock on the next announcement's states for as
  // long), or if a batch deletes before its transaction locked the row.
  test('deletes the states in bounded batches, each after the lock on the announcement', async ({
    assert,
  }) => {
    const { manager, publish, ids, states, addState, sqlOf, setNow } = await setup()
    const ended = await publish('ended', { expiresAt: new Date(T0 + 60 * SECOND) })
    const live = await publish('live')
    for (const id of ['1', '2', '3', '4', '5']) {
      await addState(ended, { type: 'users', id, tenantId: null })
    }
    await addState(live, me)
    manager.announcements[INBOX_TEST_HOOKS]().setStateBatch(2)
    setNow(T0 + 60 * SECOND)

    let pruned = -1
    const queries = await sqlOf(async () => {
      pruned = await manager.announcements.prune()
    })
    assert.equal(pruned, 1)
    assert.deepEqual(await ids(), [live])
    assert.deepEqual(await states(), [`${live}:1`])
    const deletes = queries.filter((sql) => /^delete from .inbox_announcement_states. /i.test(sql))
    assert.lengthOf(deletes, 3, queries.join('\n'))
    if (DIALECT === 'sqlite') return
    // Between two deletes of states, a new lock of the announcement row.
    let locked = false
    for (const sql of queries) {
      if (/from .inbox_announcements. .*for update/i.test(sql)) locked = true
      if (/^delete from .inbox_announcement_states. /i.test(sql)) {
        assert.isTrue(locked, queries.join('\n'))
        locked = false
      }
    }
  })

  // Final re-review I-1. Fails if prune deletes states of an over-age
  // announcement that is still live: a person whose state went sees it
  // again, unread, and for good when the prune stops midway.
  test('a prune interrupted after its first batch shows an over-age announcement to nobody; the next one removes the rest', async ({
    assert,
  }) => {
    const { manager, publish, ids, states, addState, setNow } = await setup({
      announcements: {},
      pruneAfterDays: 30,
    })
    const old = await publish('old')
    const people = ['1', '2', '3', '4', '5'].map((id) => ({ type: 'users', id, tenantId: null }))
    for (const who of people) await addState(old, who)
    setNow(T0 + 31 * DAY)
    const recent = await publish('recent')
    const hooks = manager.announcements[INBOX_TEST_HOOKS]()
    hooks.setStateBatch(2)
    hooks.setAfterStateBatch(async () => {
      throw new Error('interrupted')
    })
    await assert.rejects(() => manager.announcements.prune(), 'interrupted')
    hooks.setAfterStateBatch(null)
    assert.lengthOf(await states(), 3)
    for (const who of people) {
      const seen = await manager.announcements.visibleTo(who)
      assert.deepEqual(
        seen.map((row) => row.id),
        [recent],
        `seen by ${who.id}`
      )
    }

    assert.equal(await manager.announcements.prune(), 1)
    assert.deepEqual(await ids(), [recent])
    assert.deepEqual(await states(), [])
  })

  // Task 6 review m-2. Fails if the lock reads an id withdrawn after the
  // choice: on MySQL a locking read that finds nothing locks the gap (up
  // to the supremum for the newest id), holding every publish up.
  test('locks only the chosen rows that are still there, by their id', async ({ assert }) => {
    const { db, manager, publish, ids, setNow } = await setup()
    const a = await publish('a', { expiresAt: new Date(T0 + 60 * SECOND) })
    const b = await publish('b', { expiresAt: new Date(T0 + 60 * SECOND) })
    setNow(T0 + 60 * SECOND)
    const locking: unknown[][] = []
    const listener = (query: { sql: string; bindings?: unknown[] }) => {
      if (/for update/i.test(query.sql)) locking.push(query.bindings ?? [])
    }
    const knex = db.connection().getWriteClient()
    manager.announcements[INBOX_TEST_HOOKS]().setAfterPruneChoice(async () => {
      await manager.announcements.withdraw(b)
      // Prune's own locks from here on.
      knex.on('query', listener)
    })
    try {
      assert.equal(await manager.announcements.prune(), 1)
    } finally {
      knex.off('query', listener)
    }
    assert.deepEqual(await ids(), [])
    assert.isAbove(locking.length, 0)
    for (const bindings of locking) assert.include(bindings, a)
    for (const bindings of locking) assert.notInclude(bindings, b)
  }).skip(DIALECT === 'sqlite', 'SQLite has no row locks')

  // Task 6 review m-3. Fails if Postgres and MySQL, whose foreign key makes
  // an orphan state impossible, pay a scan of every state on each prune.
  test('no search for orphan states where the foreign key holds', async ({ assert }) => {
    const { manager, publish, addState, sqlOf } = await setup()
    await addState(await publish('live'), me)
    const queries = await sqlOf(() => manager.announcements.prune())
    assert.notMatch(queries.join('\n'), /left join/i)
  }).skip(DIALECT === 'sqlite', 'SQLite without its pragma can hold orphans: it looks')

  // Task 6 review m-4. Fails if a day count that is not positive reaches
  // the cutoff: 0 (or less) deletes every live announcement, NaN an error
  // of the date far from its cause.
  test('refuses days that are not a positive number, deleting nothing', async ({ assert }) => {
    const { manager, publish, ids } = await setup()
    const a = await publish('live')
    // Final review A, m-3: a count that overflows a Date (SQLite deleted every row).
    for (const days of [
      0,
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      365_001,
      400_000,
      100_000_001,
    ]) {
      await assert.rejects(() => manager.announcements.prune(days), /positive number/)
    }
    assert.deepEqual(await ids(), [a])
  })

  // Fails if prune costs a query while announcements are off.
  test('off: 0 without a query', async ({ assert }) => {
    const { manager, sqlOf } = await setup({})
    let pruned = -1
    assert.deepEqual(
      await sqlOf(async () => {
        pruned = await manager.announcements.prune()
      }),
      []
    )
    assert.equal(pruned, 0)
  })
})

test.group('announcements | forgetOwner', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if a person's state is kept after their account is deleted, if
  // only one tenant's is deleted (the state is per person), or if another
  // person's or the announcement goes with it.
  test('deletes every state of the person, in every tenant, and nothing else', async ({
    assert,
  }) => {
    const { manager, publish, ids, states, addState } = await setup()
    const a = await publish('a')
    const b = await publish('b')
    await addState(a, me)
    await addState(b, me)
    await addState(a, other)

    assert.equal(await manager.announcements.forgetOwner({ ...me, tenantId: 'org-z' }), 2)
    assert.deepEqual(await states(), [`${a}:2`])
    assert.deepEqual(await ids(), [a, b].sort())
    assert.equal(await manager.announcements.forgetOwner(me), 0)
  })

  test('off: 0 without a query', async ({ assert }) => {
    const { manager, sqlOf } = await setup({})
    let forgot = -1
    assert.deepEqual(
      await sqlOf(async () => {
        forgot = await manager.announcements.forgetOwner(me)
      }),
      []
    )
    assert.equal(forgot, 0)
  })
})

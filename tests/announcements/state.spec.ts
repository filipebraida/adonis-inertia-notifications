import { test } from '@japa/runner'
import { v7 } from 'uuid'

import { applyAnnouncementState } from '../../src/announcements/visibility.js'
import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { parseSqlDateTime, sqlDateTime } from '../../src/inbox/inbox_query.js'
import type { InboxChange, InboxConfig, NotifiableRef } from '../../src/types.js'
import { blockedOrSettled, DIALECT, setupApp, teardownApp, waitUntilBlocked } from '../helpers.js'

/**
 * What a person does to an announcement (Stage 7, Task 3): each action
 * writes that person's state row only (an upsert), after the reference's
 * `REF/src/Models/InboxAnnouncementState.php` and the announcement half of
 * `REF/src/Concerns/RunsBatchActions.php` and
 * `REF/src/Concerns/UpdatesNotificationsInBulk.php`. "Delete" removes it
 * from their center (`dismissed_at`); an announcement they do not see is
 * never written.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const other: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const meInA: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-a' }
const meInB: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-b' }

const SECOND = 1000

const wholeSecond = (date: Date) => new Date(Math.floor(date.getTime() / SECOND) * SECOND)

/** A time as the database keeps it: whole seconds on SQLite and MySQL. */
const stored = (ms: number) => new Date(DIALECT === 'pg' ? ms : Math.floor(ms / SECOND) * SECOND)
const HOUR = 3600 * SECOND
const DAY = 24 * HOUR

const admins = new Set<string>()

const CONFIG: InboxConfig = {
  categories: { product: { label: 'Product' }, billing: { label: 'Billing' } },
  tabs: [{ key: 'product', label: 'Product', category: 'product' }],
  preferences: { channels: { inbox: { label: 'In the app' } } },
  announcements: { audiences: { admins: (owner) => admins.has(owner.id) } },
}

async function setup(inbox: InboxConfig = CONFIG) {
  admins.clear()
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  // A whole second a day back: the stamps of SQLite and MySQL keep whole
  // seconds, and imported notifications must be in the past.
  let now = Math.floor((Date.now() - DAY) / SECOND) * SECOND
  const hooks = manager[INBOX_TEST_HOOKS]()
  hooks.setClock(() => now)
  let source = 0

  const changes: InboxChange[] = []
  manager.setBroadcaster({
    arrived: () => {},
    changed: (_t, payload) => {
      changes.push(payload.change)
    },
  })

  async function publish(
    title: string,
    options?: Parameters<typeof manager.announcements.publish>[1],
    build?: (m: InboxMessage) => void
  ) {
    now += 1
    const message = InboxMessage.make(title)
    build?.(message)
    return await manager.announcements.publish(message, options).then((r) => r.id)
  }

  /** A notification at the clock (imported: its id follows the clock as an announcement's). */
  async function notify(who: NotifiableRef, title: string) {
    now += 1
    const row = await manager.import(who, InboxMessage.make(title).type('test'), {
      sourceId: `s${source++}`,
      sentAt: new Date(now),
    })
    return row!.id
  }

  /** Every state row, as dates. */
  async function states(where: Record<string, string> = {}) {
    const client = db.connection()
    const rows = await db.from('inbox_announcement_states').where(where).orderBy('announcement_id')
    return rows.map((row: Record<string, unknown>) => ({
      announcement: String(row.announcement_id),
      owner: `${row.notifiable_type}:${row.notifiable_id}`,
      readAt: parseSqlDateTime(client, row.read_at),
      seenAt: parseSqlDateTime(client, row.seen_at),
      archivedAt: parseSqlDateTime(client, row.archived_at),
      snoozedUntil: parseSqlDateTime(client, row.snoozed_until),
      dismissedAt: parseSqlDateTime(client, row.dismissed_at),
      changedAt: parseSqlDateTime(client, row.state_changed_at),
    }))
  }

  /** One column of the first state row. */
  async function first<K extends keyof Awaited<ReturnType<typeof states>>[number]>(
    column: K,
    where: Record<string, string> = {}
  ) {
    const [row] = await states(where)
    return row[column]
  }

  /** One number of the counts. */
  async function count(who: NotifiableRef, key: 'unread' | 'visible') {
    const counts = await manager.counts(who)
    return counts[key]
  }

  /** The ids of a list, newest first. */
  async function listed(who: NotifiableRef, opts: Parameters<typeof manager.listEntries>[1] = {}) {
    const { entries } = await manager.listEntries(who, { perPage: 100, ...opts })
    return entries.map((entry) => entry.row.id)
  }

  return {
    app,
    db,
    manager,
    hooks,
    changes,
    publish,
    notify,
    states,
    first,
    count,
    listed,
    now: () => now,
    advance: (ms: number) => {
      now += ms
    },
  }
}

test.group('announcements | a person acts on an announcement', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Final review A, m-6. Fails if an action locks its announcements in an
  // order the plan chooses (no ORDER BY) while prune and withdraw lock by
  // id: one order everywhere keeps two lockers from waiting on each other.
  test('an action locks its announcements ordered by id, as prune does', async ({ assert }) => {
    const { db, manager, publish } = await setup()
    const a = await publish('a')
    const b = await publish('b')
    const locks: string[] = []
    const listener = (query: { sql: string }) => {
      if (/for (key )?share|lock in share mode/i.test(query.sql)) locks.push(query.sql)
    }
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    try {
      await manager.mark(me, [b, a], 'read')
    } finally {
      knex.off('query', listener)
    }
    if (DIALECT === 'sqlite') return assert.lengthOf(locks, 0)
    assert.lengthOf(locks, 1)
    assert.match(locks[0], /order by .?id.? asc/i)
  })

  // Fails if reading writes no state row, writes another person's, or stamps by the real clock.
  test('read creates my state row only, stamped by the manager clock; again is a no-op', async ({
    assert,
  }) => {
    const { manager, publish, states, now, changes, count } = await setup()
    const a = await publish('welcome')
    assert.deepEqual(await manager.mark(me, [a], 'read'), [a])
    const [row] = await states()
    assert.equal(row.owner, 'users:1')
    assert.deepEqual(row.readAt, stored(now()))
    assert.deepEqual(row.seenAt, stored(now()))
    assert.deepEqual(row.changedAt, stored(now()))
    assert.isNull(row.archivedAt)
    assert.lengthOf(await states(), 1)

    assert.deepEqual(await manager.mark(me, [a], 'read'), [])
    assert.equal(await count(me, 'unread'), 0)
    assert.equal(await count(other, 'unread'), 1)
    assert.deepEqual(
      changes.map((change) => change.ids),
      [[a]]
    )
  })

  test('unread clears read and keeps seen; read after seen keeps the first seen time', async ({
    assert,
  }) => {
    const { manager, publish, states, now, advance, count } = await setup()
    const a = await publish('welcome')
    assert.deepEqual(await manager.mark(me, [a], 'unread'), [])
    assert.lengthOf(await states(), 0)

    assert.deepEqual(await manager.mark(me, [a], 'seen'), [a])
    const seenAt = stored(now())
    assert.deepEqual(await manager.mark(me, [a], 'seen'), [])
    advance(5 * SECOND)
    assert.deepEqual(await manager.mark(me, [a], 'read'), [a])
    let [row] = await states()
    assert.deepEqual(row.seenAt, seenAt)
    assert.deepEqual(row.readAt, stored(now()))

    advance(5 * SECOND)
    assert.deepEqual(await manager.mark(me, [a], 'unread'), [a])
    ;[row] = await states()
    assert.isNull(row.readAt)
    assert.deepEqual(row.seenAt, seenAt)
    assert.deepEqual(row.changedAt, stored(now()))
    assert.deepEqual(await manager.mark(me, [a], 'unread'), [])
    assert.equal(await count(me, 'unread'), 1)
  })

  // Task 3 review m-2. Two tabs select the announcement as unseen at once,
  // and both write: fails if the second stamp replaces the first.
  test('seen written twice (two tabs at once) keeps the first stamp', async ({ assert }) => {
    const { db, publish, states, now } = await setup()
    const a = await publish('welcome')
    const tables = { announcements: 'inbox_announcements', states: 'inbox_announcement_states' }
    const first = sqlDateTime(db.connection(), new Date(now()))
    const later = sqlDateTime(db.connection(), new Date(now() + 5 * SECOND))
    await db.transaction((trx) => applyAnnouncementState(trx, tables, me, [a], 'seen', first))
    await db.transaction((trx) => applyAnnouncementState(trx, tables, me, [a], 'seen', later))
    const [row] = await states()
    assert.deepEqual(row.seenAt, stored(now()))
    assert.deepEqual(row.changedAt, stored(now() + 5 * SECOND))
  })

  // Task 3 review m-4. Fails if the merge names the states table unquoted
  // (a configured name with upper case, or a reserved word, would break it).
  test('the merge quotes the states table it keeps a stamp from', async ({ assert }) => {
    const { db, publish, now } = await setup()
    const a = await publish('welcome')
    const tables = { announcements: 'inbox_announcements', states: 'inbox_announcement_states' }
    const stamp = sqlDateTime(db.connection(), new Date(now()))
    const sql: string[] = []
    await db.transaction(async (trx) => {
      const knex = trx.getWriteClient() as unknown as {
        on(event: string, fn: (q: { sql: string }) => void): void
      }
      knex.on('query', (query) => sql.push(query.sql))
      await applyAnnouncementState(trx, tables, me, [a], 'read', stamp)
    })
    const upsert = sql.find((statement) => /coalesce/i.test(statement)) ?? ''
    const quote = DIALECT === 'pg' ? '"' : '`'
    assert.include(
      upsert,
      `COALESCE(${quote}inbox_announcement_states${quote}.${quote}read_at${quote}`
    )
  })

  test('archive and unarchive move it between the lists, for me only', async ({ assert }) => {
    const { manager, publish, listed, first } = await setup()
    const a = await publish('welcome')
    assert.deepEqual(await manager.mark(me, [a], 'unarchive'), [])
    assert.deepEqual(await manager.mark(me, [a], 'archive'), [a])
    assert.deepEqual(await manager.mark(me, [a], 'archive'), [])
    assert.deepEqual(await listed(me), [])
    assert.deepEqual(await listed(me, { filter: 'archived' }), [a])
    assert.deepEqual(await listed(other), [a])
    assert.deepEqual(await manager.mark(me, [a], 'unarchive'), [a])
    assert.deepEqual(await listed(me), [a])
    assert.isNull(await first('archivedAt'))
  })

  test('snooze hides it until the time, in its place after; wake does not touch it', async ({
    assert,
  }) => {
    const { manager, publish, notify, listed, advance, now, first } = await setup()
    const a = await publish('welcome')
    const n = await notify(me, 'later')
    const until = new Date(now() + HOUR)
    assert.deepEqual(await manager.snooze(me, [a], until), [a])
    // Cut to the second on every database, as a notification's.
    assert.deepEqual(await first('snoozedUntil'), wholeSecond(until))
    assert.deepEqual(await listed(me), [n])
    assert.deepEqual(await listed(me, { filter: 'snoozed' }), [a])
    assert.deepEqual(await listed(other), [a])

    // An archived announcement is not snoozed.
    const b = await publish('archived')
    await manager.mark(me, [b], 'archive')
    assert.deepEqual(await manager.snooze(me, [b], until), [])

    advance(HOUR)
    assert.equal(await manager.wake(me), 0)
    assert.deepEqual(await first('snoozedUntil', { announcement_id: a }), wholeSecond(until))
    // Back in its place, under its id, below the later notification.
    assert.deepEqual(await listed(me), [n, a])
    // A snooze that ended is not undone again.
    assert.deepEqual(await manager.unsnooze(me, [a]), [])
  })

  test('unsnooze brings it back now; a snooze past the cap throws', async ({ assert }) => {
    const { manager, publish, listed, now, states } = await setup()
    const a = await publish('welcome')
    await assert.rejects(() => manager.snooze(me, [a], new Date(now() + 400 * DAY)), /at most/)
    assert.lengthOf(await states(), 0)
    assert.deepEqual(await manager.unsnooze(me, [a]), [])
    await manager.snooze(me, [a], new Date(now() + HOUR))
    assert.deepEqual(await manager.unsnooze(me, [a]), [a])
    assert.deepEqual(await listed(me), [a])
    assert.deepEqual(await manager.unsnooze(me, [a]), [])
  })

  test('delete removes it from my center and not from another person’s', async ({ assert }) => {
    const { manager, publish, listed, now, first, count } = await setup()
    const a = await publish('welcome')
    assert.deepEqual(await manager.mark(me, [a], 'delete'), [a])
    assert.equal(await count(me, 'unread'), 0)
    assert.equal(await count(me, 'visible'), 0)
    assert.equal(await count(other, 'unread'), 1)
    assert.deepEqual(await first('dismissedAt'), stored(now()))
    assert.deepEqual(await listed(me), [])
    assert.deepEqual(await listed(me, { filter: 'archived' }), [])
    assert.isNull(await manager.findEntry(me, a))
    assert.deepEqual(await listed(other), [a])
    // Gone for me: nothing more to change, and no other action reaches it.
    assert.deepEqual(await manager.mark(me, [a], 'delete'), [])
    assert.deepEqual(await manager.mark(me, [a], 'read'), [])
    assert.isNull(await first('readAt'))
    // The announcement itself stays.
    assert.isNotNull(await manager.announcements.find(a))
  })

  test('an announcement I do not see is never written', async ({ assert }) => {
    const { manager, publish, states, advance, now } = await setup()
    const forAdmins = await publish('admins', { audience: 'admins' })
    const inA = await publish('in a', { tenantId: 'org-a' })
    const expiring = await publish('expiring', { expiresAt: new Date(now() + HOUR) })
    const product = await publish('product', undefined, (m) => m.category('product'))
    await manager.setPreferences(me, { preferences: { product: { inbox: false } } })
    advance(HOUR)
    const ids = [forAdmins, inA, expiring, product]
    for (const action of ['read', 'seen', 'archive', 'delete'] as const) {
      assert.deepEqual(await manager.mark(me, ids, action), [], action)
    }
    assert.deepEqual(await manager.snooze(me, ids, new Date(now() + HOUR)), [])
    assert.deepEqual(await manager.markAll(me, 'read'), [])
    assert.lengthOf(await states(), 0)
    // In tenant B, where the category is on, only that one: never A's.
    assert.deepEqual(await manager.markAll(meInB, 'archive'), [product])
    assert.deepEqual(await states().then((rows) => rows.map((row) => row.announcement)), [product])
    // An unknown id, as well.
    assert.deepEqual(await manager.mark(me, [v7()], 'read'), [])
    assert.lengthOf(await states(), 1)
  })

  test('read in tenant A is read in tenant B (decision 3)', async ({ assert }) => {
    const { manager, publish, count } = await setup()
    const a = await publish('everyone')
    assert.deepEqual(await manager.mark(meInA, [a], 'read'), [a])
    assert.equal(await count(meInB, 'unread'), 0)
    assert.equal(await count(me, 'unread'), 0)
    assert.deepEqual(await manager.mark(meInB, [a], 'read'), [])
  })

  test('a mixed list changes the notifications and the announcements, one change for all', async ({
    assert,
  }) => {
    const { manager, publish, notify, changes, states, count } = await setup()
    const n = await notify(me, 'n')
    const a = await publish('a')
    const theirs = await notify(other, 'theirs')
    const ids = await manager.mark(me, [a, n, theirs], 'read')
    assert.sameMembers(ids, [n, a])
    assert.lengthOf(changes, 1)
    assert.sameMembers(changes[0].ids, [n, a])
    assert.lengthOf(await states(), 1)
    assert.equal(await count(me, 'unread'), 0)
  })

  test('600 ids in one call are written in chunks', async ({ assert }) => {
    const { manager, db, states, now, count } = await setup()
    const stamp = sqlDateTime(db.connection(), new Date(now() - SECOND))
    const ids: string[] = []
    for (let i = 0; i < 600; i++) ids.push(v7({ msecs: now() - DAY + i }))
    for (let i = 0; i < ids.length; i += 100) {
      await db.table('inbox_announcements').multiInsert(
        ids.slice(i, i + 100).map((id) => ({
          id,
          type: 'announcement',
          data: JSON.stringify(InboxMessage.make('bulk').toData()),
          created_at: stamp,
          updated_at: stamp,
        }))
      )
    }
    const changed = await manager.mark(me, ids, 'read')
    assert.lengthOf(changed, 600)
    assert.sameMembers(changed, ids)
    assert.lengthOf(await states(), 600)
    assert.lengthOf(await manager.mark(me, ids, 'archive'), 600)
    assert.equal(await count(me, 'visible'), 0)
  })
})

test.group('announcements | mark all', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if "mark all" leaves the announcements unread, or reads one that came after `before`.
  test('read with before reads the announcements up to that id, not later ones', async ({
    assert,
  }) => {
    const { manager, publish, notify } = await setup()
    const n1 = await notify(me, 'n1')
    const a1 = await publish('a1')
    const a2 = await publish('a2')
    const later = await publish('later')
    const n2 = await notify(me, 'n2')
    const ids = await manager.markAll(me, 'read', { before: a2 })
    assert.sameMembers(ids, [n1, a1, a2])
    const counts = await manager.counts(me)
    assert.equal(counts.unread, 2)
    assert.sameMembers(await manager.markAll(me, 'read'), [later, n2])
    assert.deepEqual(await manager.markAll(me, 'read'), [])
  })

  test('mark all leaves archived and snoozed announcements as they are', async ({ assert }) => {
    const { manager, publish, states, now } = await setup()
    const archived = await publish('archived')
    const snoozed = await publish('snoozed')
    const plain = await publish('plain')
    await manager.mark(me, [archived], 'archive')
    await manager.snooze(me, [snoozed], new Date(now() + HOUR))
    assert.deepEqual(await manager.markAll(me, 'read'), [plain])
    assert.deepEqual(await manager.markAll(me, 'seen'), [])
    const read = await states().then((rows) => rows.filter((row) => row.readAt !== null))
    assert.deepEqual(
      read.map((row) => row.announcement),
      [plain]
    )
  })

  test('mark all by tab and by category', async ({ assert }) => {
    const { manager, publish } = await setup()
    const product = await publish('p', undefined, (m) => m.category('product'))
    const billing = await publish('b', undefined, (m) => m.category('billing'))
    const plain = await publish('plain')
    assert.deepEqual(await manager.markAll(me, 'read', { tab: 'product' }), [product])
    assert.deepEqual(await manager.markAll(me, 'seen', { category: 'billing' }), [billing])
    assert.deepEqual(await manager.markAll(me, 'archive', { category: 'billing' }), [billing])
    assert.deepEqual(await manager.markAll(me, 'read'), [plain])
  })

  test('archive all with onlyRead archives the read announcements only', async ({ assert }) => {
    const { manager, publish, notify, listed } = await setup()
    const read = await publish('read')
    const unread = await publish('unread')
    const n = await notify(me, 'n')
    await manager.mark(me, [read, n], 'read')
    assert.sameMembers(await manager.markAll(me, 'archive', { onlyRead: true }), [read, n])
    assert.deepEqual(await listed(me), [unread])
    assert.deepEqual(await manager.markAll(me, 'archive'), [unread])
  })
})

test.group('announcements | acting while it is withdrawn', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Carried item (a), withdraw first: fails with a foreign key error on
  // Postgres and MySQL, or an orphan state on SQLite, if the write does not
  // see the announcement go.
  test('an action waiting on a withdrawal changes nothing and leaves no state', async ({
    assert,
  }) => {
    const { manager, db, publish, states } = await setup()
    const a = await publish('welcome')
    const trx = await db.connection(undefined, { mode: 'write' }).transaction()
    let pending: Promise<string[]> | null = null
    try {
      const locked = trx.from('inbox_announcements').where('id', a)
      if (DIALECT !== 'sqlite') locked.forUpdate()
      await locked
      await trx.from('inbox_announcement_states').where('announcement_id', a).delete()
      await trx.from('inbox_announcements').where('id', a).delete()
      pending = manager.mark(me, [a], 'read')
      await blockedOrSettled(db, pending)
    } finally {
      await trx.commit()
    }
    assert.deepEqual(await pending, [])
    assert.lengthOf(await states(), 0)
  })

  // Carried item (a), the action first: the withdrawal commits between the
  // action's lookup and its write.
  test('a withdrawal between the lookup and the write: nothing written, no error', async ({
    assert,
  }) => {
    const { manager, db, hooks, publish, states } = await setup()
    const a = await publish('welcome')
    let withdrawal: Promise<boolean> | null = null
    hooks.setAfterLookup(async (ids) => {
      if (!ids.includes(a) || withdrawal) return
      withdrawal = manager.announcements.withdraw(a)
      // SQLite: the withdrawal waits for the action's connection. Postgres
      // and MySQL: it is done before the action writes.
      await blockedOrSettled(db, withdrawal)
    })
    const changed = await manager.mark(me, [a], 'read')
    hooks.setAfterLookup(null)
    assert.isTrue(await withdrawal!)
    if (DIALECT === 'sqlite') assert.deepEqual(changed, [a])
    else assert.deepEqual(changed, [])
    assert.lengthOf(await states(), 0)
    assert.isNull(await manager.announcements.find(a))
  })

  // The other order: an action holding the announcement makes the withdrawal wait, which then removes its state too.
  test('a withdrawal waits for an action that holds the announcement, then removes its state', async ({
    assert,
  }) => {
    const { manager, db, hooks, publish, states } = await setup()
    const a = await publish('welcome')
    let withdrawal: Promise<boolean> | null = null
    hooks.setAfterAnnouncementLock(async () => {
      withdrawal = manager.announcements.withdraw(a)
      await waitUntilBlocked(db)
    })
    assert.deepEqual(await manager.mark(me, [a], 'read'), [a])
    hooks.setAfterAnnouncementLock(null)
    assert.isTrue(await withdrawal!)
    assert.lengthOf(await states(), 0)
  })

  // Task 3 review m-3. Fails if the action's lock on Postgres blocks an
  // edit of the announcement (FOR SHARE conflicts with an UPDATE; FOR KEY
  // SHARE, the foreign key's own lock, does not, and still holds off a
  // withdrawal's DELETE).
  test('an edit does not wait for an action that holds the announcement (Postgres)', async ({
    assert,
  }) => {
    const { manager, db, hooks, publish, states } = await setup()
    const a = await publish('welcome')
    let edit: Promise<unknown> | null = null
    let settled = false
    let doneWhileHeld = false
    hooks.setAfterAnnouncementLock(async () => {
      edit = manager.announcements.update(a, InboxMessage.make('welcome, edited'))
      void edit.then(() => {
        settled = true
      })
      await blockedOrSettled(db, edit)
      await new Promise((resolve) => setImmediate(resolve))
      doneWhileHeld = settled
    })
    try {
      assert.deepEqual(await manager.mark(me, [a], 'read'), [a])
    } finally {
      hooks.setAfterAnnouncementLock(null)
    }
    await edit
    assert.isTrue(doneWhileHeld, 'the edit waited for the action')
    assert.lengthOf(await states(), 1)
  })
    .skip(DIALECT !== 'pg', 'Postgres row locks')
    .timeout(10_000)
})

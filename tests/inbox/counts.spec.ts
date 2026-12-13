import { test } from '@japa/runner'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * `counts.latest`: the newest id on top of the inbox (not archived, not
 * snoozed past now), which a client without realtime compares with the one
 * its lists were read with to tell that something arrived.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const other: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const meInOrg: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-9' }

const HOUR = 3_600_000

/** A time `offset` ms from now, on a whole second (what every database keeps). */
function from(offset: number) {
  const date = new Date(Date.now() + offset)
  date.setMilliseconds(0)
  return date
}

async function setup(inbox?: InboxConfig) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  async function seed(target: NotifiableRef, n: number, build?: (m: InboxMessage) => void) {
    const ids: string[] = []
    for (let i = 0; i < n; i++) {
      const message = InboxMessage.make(`Item ${i}`).type('test')
      build?.(message)
      ids.push((await manager.store(target, message))!.id)
    }
    return ids
  }
  const top = async (target: NotifiableRef) => {
    const { rows } = await manager.list(target)
    return rows[0]?.id ?? null
  }
  const latestOf = async (target: NotifiableRef) => {
    const counts = await manager.counts(target)
    return counts.latest
  }
  return { db, manager, seed, top, latestOf }
}

test.group('InboxManager | counts.latest', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if `latest` is left out when there is nothing (the client tells
  // "no item" from "an older server" by null against absent).
  test('is null for an empty inbox', async ({ assert }) => {
    const { manager } = await setup()
    const counts = await manager.counts(me)
    assert.property(counts, 'latest')
    assert.isNull(counts.latest)
  })

  // Fails if it is not the newest id, or is read from read state.
  test('is the newest id, read or not', async ({ assert }) => {
    const { manager, seed, latestOf } = await setup()
    const ids = await seed(me, 3)
    await manager.mark(me, [ids[2]], 'read')
    assert.equal(await latestOf(me), ids[2])
  })

  // Fails if archived rows are read: an archived top is not in the inbox.
  test('leaves an archived top out, and is null when everything is archived', async ({
    assert,
  }) => {
    const { manager, seed, top, latestOf } = await setup()
    const ids = await seed(me, 2)
    await manager.mark(me, [ids[1]], 'archive')
    assert.equal(await latestOf(me), ids[0])
    assert.equal(await top(me), ids[0])
    await manager.mark(me, [ids[0]], 'archive')
    assert.isNull(await latestOf(me))
  })

  // Fails if a running snooze is read: the snoozed top is not on the list,
  // so a later arrival under it would not be newer than what the list shows.
  test('leaves a running snooze out, like the list does', async ({ assert }) => {
    const { manager, seed, top } = await setup()
    const ids = await seed(me, 2)
    await manager.snooze(me, [ids[1]], from(HOUR))
    const counts = await manager.counts(me)
    assert.equal(counts.latest, ids[0])
    assert.equal(counts.latest, await top(me))
  })

  // Fails if the counts judge a snooze by the process
  // clock instead of the manager's (`setClock` would not drive them).
  test('judge a running snooze by the manager clock', async ({ assert }) => {
    const { manager, seed } = await setup()
    const ids = await seed(me, 2)
    await manager.snooze(me, [ids[1]], from(HOUR))
    const later = Date.now() + 2 * HOUR
    manager[INBOX_TEST_HOOKS]().setClock(() => later)
    const counts = await manager.counts(me, { wake: false })
    assert.equal(counts.latest, ids[1])
  })

  // Fails if the wake's new id is not what the counts say: a snooze that
  // ended comes back on top, which is an arrival.
  test('is the new id of a snooze that ended', async ({ assert }) => {
    const { manager, seed, top } = await setup()
    const ids = await seed(me, 2)
    await manager.snooze(me, [ids[0]], from(-30_000))
    const counts = await manager.counts(me)
    const back = await top(me)
    assert.notEqual(back, ids[0])
    assert.notEqual(back, ids[1])
    assert.equal(counts.latest, back)
    assert.isTrue(counts.latest! > ids[1])
  })

  // Fails if a keyed send that replaces a row does not move the mark: it
  // comes back on top under a new id.
  test('is the new id of a row a keyed send replaced', async ({ assert }) => {
    const { manager, seed, top } = await setup()
    const [keyed] = await seed(me, 1, (m) => m.key('build'))
    const [plain] = await seed(me, 1)
    const [again] = await seed(me, 1, (m) => m.key('build'))
    assert.notEqual(again, keyed)
    const counts = await manager.counts(me)
    assert.equal(counts.latest, again)
    assert.isTrue(counts.latest! > plain)
    assert.equal(await top(me), again)
  })

  // Fails if another owner's or another tenant's rows are read.
  test('reads only the owner in the tenant', async ({ assert }) => {
    const { seed, latestOf } = await setup()
    const [mine] = await seed(me, 1)
    const [theirs] = await seed(other, 1)
    const [inOrg] = await seed(meInOrg, 1)
    assert.equal(await latestOf(me), mine)
    assert.equal(await latestOf(other), theirs)
    assert.equal(await latestOf(meInOrg), inOrg)
    assert.isNull(await latestOf({ type: 'users', id: '3', tenantId: null }))
  })

  // Fails if the mark costs a query of its own.
  test('comes in the same statement as the other counts', async ({ assert }) => {
    const { db, manager, seed } = await setup()
    await seed(me, 2)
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
})

test.group('InboxManager | counts.visible', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  const visibleOf = async (
    manager: { counts: (t: NotifiableRef) => Promise<{ visible?: number }> },
    target: NotifiableRef
  ) => {
    const counts = await manager.counts(target)
    return counts.visible
  }

  // Fails if `visible` is left out when there is nothing: 0, not absent (absent is an
  // older server).
  test('is 0 for an empty inbox', async ({ assert }) => {
    const { manager } = await setup()
    assert.strictEqual(await visibleOf(manager, me), 0)
  })

  // Fails if it counts read state, archived rows or running snoozes: it is the number of
  // rows the visible list holds.
  test('counts the rows of the visible list, read or not', async ({ assert }) => {
    const { manager, seed } = await setup()
    const ids = await seed(me, 5)
    await manager.mark(me, [ids[0]], 'read')
    await manager.mark(me, [ids[1]], 'archive')
    await manager.snooze(me, [ids[2]], from(HOUR))
    assert.strictEqual(await visibleOf(manager, me), 3)
    const { rows } = await manager.list(me)
    assert.lengthOf(rows, 3)
  })

  // Fails if unarchiving or ending a snooze by hand (which keep the id) does not move it.
  test('moves with an unarchive and a snooze ended by hand', async ({ assert }) => {
    const { manager, seed } = await setup()
    const ids = await seed(me, 3)
    await manager.mark(me, [ids[0]], 'archive')
    await manager.snooze(me, [ids[1]], from(HOUR))
    assert.strictEqual(await visibleOf(manager, me), 1)
    await manager.mark(me, [ids[0]], 'unarchive')
    assert.strictEqual(await visibleOf(manager, me), 2)
    await manager.unsnooze(me, [ids[1]])
    assert.strictEqual(await visibleOf(manager, me), 3)
  })

  // Fails if a snooze that ended is counted twice (old row and woken row) or not at all.
  test('counts a snooze that ended once', async ({ assert }) => {
    const { manager, seed } = await setup()
    const ids = await seed(me, 2)
    await manager.snooze(me, [ids[0]], from(-30_000))
    assert.strictEqual(await visibleOf(manager, me), 2)
    const { rows } = await manager.list(me)
    assert.lengthOf(rows, 2)
  })

  // Fails if another owner's or another tenant's rows are counted.
  test('counts only the owner in the tenant', async ({ assert }) => {
    const { manager, seed } = await setup()
    await seed(me, 2)
    await seed(other, 1)
    await seed(meInOrg, 3)
    assert.strictEqual(await visibleOf(manager, me), 2)
    assert.strictEqual(await visibleOf(manager, other), 1)
    assert.strictEqual(await visibleOf(manager, meInOrg), 3)
  })
})

test.group('InboxManager | counts.pausedUntil', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  const pausedOf = async (
    manager: { counts: (t: NotifiableRef) => Promise<{ pausedUntil?: string | null }> },
    target: NotifiableRef
  ) => {
    const counts = await manager.counts(target)
    return counts.pausedUntil
  }

  /** The queries `fn` runs on the default connection. */
  async function queriesOf(db: { connection: () => any }, fn: () => Promise<unknown>) {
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

  // Fails if the end is missing while paused, or is not null while not paused
  // (null is "not paused"; absent is a server without pausing).
  test('is the end of the pause while pausing is on, else null', async ({ assert }) => {
    const { manager } = await setup({ pause: {} })
    assert.isNull(await pausedOf(manager, me))
    const until = from(HOUR)
    await manager.pause(meInOrg, until)
    assert.equal(await pausedOf(manager, me), until.toISOString())
    assert.equal(await pausedOf(manager, meInOrg), until.toISOString())
    assert.isNull(await pausedOf(manager, other))
    await manager.resume(me)
    assert.isNull(await pausedOf(manager, meInOrg))
  })

  // Fails if pausing off still reads the pause or sends the field (off = zero cost).
  test('is absent, and nothing is read, while pausing is off', async ({ assert }) => {
    const { db, manager, seed } = await setup()
    await seed(me, 1)
    await manager.pause(me, from(HOUR))
    const queries = await queriesOf(db, async () => {
      assert.notProperty(await manager.counts(me), 'pausedUntil')
    })
    assert.lengthOf(queries, 1)
  })

  // Fails if the pause costs more than one small query, or is read before
  // the stamp (an older pause could then win over a newer reading).
  test('costs one small query, after the counts', async ({ assert }) => {
    const { db, manager, seed } = await setup({ pause: {} })
    await seed(me, 1)
    const queries = await queriesOf(db, () => manager.counts(me))
    assert.lengthOf(queries, 2)
    assert.include(queries[0], 'inbox_notifications')
    assert.include(queries[1], 'inbox_preferences')
  })
})

/**
 * The counts and the revision with announcements: one statement still, the
 * notifications' aggregate `UNION ALL` the announcements', added up in JS.
 */
const announcementAdmins = new Set<string>()

const WITH_ANNOUNCEMENTS: InboxConfig = {
  categories: { product: { label: 'Product' }, billing: { label: 'Billing' } },
  tabs: [{ key: 'urgent', label: 'Urgent', meta: { urgent: true } }],
  announcements: {
    audiences: { admins: (owner) => announcementAdmins.has(owner.id) },
  },
}

async function setupAnnouncements(inbox: InboxConfig = WITH_ANNOUNCEMENTS) {
  announcementAdmins.clear()
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  let now = Date.now()
  manager[INBOX_TEST_HOOKS]().setClock(() => now)
  const step = async () => {
    await new Promise((resolve) => setTimeout(resolve, 2))
    now = Math.max(now + 1, Date.now())
  }
  const notify = async (who: NotifiableRef, build?: (m: InboxMessage) => void) => {
    await step()
    const message = InboxMessage.make('n').type('test')
    build?.(message)
    return (await manager.store(who, message))!.id
  }
  /** A notification imported at the clock: its id follows the clock, as an announcement's does. */
  let source = 0
  const imported = async (who: NotifiableRef) => {
    now += 1
    // The import refuses a time ahead of the real clock, which moves in 15 ms steps on Windows.
    while (Date.now() < now) await new Promise((resolve) => setTimeout(resolve, 1))
    const row = await manager.import(who, InboxMessage.make('n').type('test'), {
      sourceId: `s${source++}`,
      sentAt: new Date(now),
    })
    return row!.id
  }
  const publish = async (
    options?: Parameters<typeof manager.announcements.publish>[1],
    build?: (m: InboxMessage) => void
  ) => {
    await step()
    const message = InboxMessage.make('a')
    build?.(message)
    return await manager.announcements.publish(message, options).then((r) => r.id)
  }
  const setState = async (id: string, who: NotifiableRef, columns: Record<string, Date>) => {
    const client = db.connection()
    await db.table('inbox_announcement_states').insert({
      announcement_id: id,
      notifiable_type: who.type,
      notifiable_id: who.id,
      state_changed_at: sqlDateTime(client, new Date(now)),
      ...Object.fromEntries(
        Object.entries(columns).map(([column, date]) => [column, sqlDateTime(client, date)])
      ),
    })
  }
  const sqlOf = async (fn: () => Promise<unknown>) => {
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
    db,
    manager,
    notify,
    imported,
    publish,
    setState,
    sqlOf,
    now: () => now,
    setNow: (time: number) => {
      now = time
    },
  }
}

/** A whole second `ms` after `time`: what every database keeps of an end. */
const secondAfter = (time: number, ms: number) => Math.ceil((time + ms) / 1000) * 1000

test.group('InboxManager | counts with announcements', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('unread, unseen, categories and tabs add the announcements the person sees', async ({
    assert,
  }) => {
    const { manager, notify, publish, setState, now } = await setupAnnouncements()
    await notify(me, (m) => m.category('billing'))
    const seen = await publish({}, (m) => m.category('product'))
    await publish({}, (m) => m.with({ urgent: true }))
    await publish({ audience: 'admins' }, (m) => m.category('product'))
    await setState(seen, me, { seen_at: new Date(now()) })

    const counts = await manager.counts(me)
    assert.equal(counts.unread, 3)
    assert.equal(counts.unseen, 2)
    assert.equal(counts.visible, 3)
    assert.deepEqual(counts.categories, { product: 1, billing: 1 })
    assert.deepEqual(counts.tabs, { urgent: 1 })

    announcementAdmins.add('1')
    const admin = await manager.counts(me)
    assert.equal(admin.unread, 4)
    assert.deepEqual(admin.categories, { product: 2, billing: 1 })
    // A read one counts nowhere, and someone else's state is not mine.
    await setState(seen, other, { read_at: new Date(now()) })
    assert.equal(await manager.counts(me).then((r) => r.unread), 4)
  })

  test('latest is the announcement when it is the newest, and the notification after it', async ({
    assert,
  }) => {
    const { manager, imported, publish, setNow, now } = await setupAnnouncements()
    // A day back: imports are never in the future.
    setNow(now() - 24 * HOUR)
    await imported(me)
    const a = await publish()
    assert.equal(await manager.counts(me).then((r) => r.latest), a)
    const n = await imported(me)
    assert.equal(await manager.counts(me).then((r) => r.latest), n)
    // Only announcements.
    assert.equal(await manager.counts(other).then((r) => r.latest), a)
  })

  test('an announcement snooze ending moves visible, not latest; wakeAt is its end, and nothing wakes', async ({
    assert,
  }) => {
    const { manager, notify, publish, setState, now, setNow, sqlOf } = await setupAnnouncements()
    const a = await publish()
    const n = await notify(me)
    const until = secondAfter(now(), HOUR)
    await setState(a, me, { snoozed_until: new Date(until) })

    const before = await manager.counts(me)
    assert.equal(before.visible, 1)
    assert.equal(before.latest, n)
    assert.equal(before.wakeAt, new Date(until).toISOString())
    assert.equal(before.unread, 1)

    setNow(until)
    let after: Awaited<ReturnType<typeof manager.counts>> | undefined
    const queries = await sqlOf(async () => {
      after = await manager.counts(me)
    })
    assert.equal(after!.visible, 2)
    assert.equal(after!.latest, n)
    assert.equal(after!.unread, 2)
    // Ended in place: no wake to come, and no wake now (the scope and the counts).
    assert.notProperty(after!, 'wakeAt')
    assert.lengthOf(queries, 2, queries.join('\n'))
  })

  test('nextExpiry is the earliest end of a visible announcement, archived too, and absent without one', async ({
    assert,
  }) => {
    const { manager, publish, setState, now, setNow } = await setupAnnouncements()
    await publish()
    assert.notProperty(await manager.counts(me), 'nextExpiry')
    const soon = secondAfter(now(), HOUR)
    const later = secondAfter(now(), 2 * HOUR)
    const archived = await publish({ expiresAt: new Date(soon) })
    await publish({ expiresAt: new Date(later) })
    await setState(archived, me, { archived_at: new Date(now()) })
    assert.equal(await manager.counts(me).then((r) => r.nextExpiry), new Date(soon).toISOString())
    setNow(soon)
    assert.equal(await manager.counts(me).then((r) => r.nextExpiry), new Date(later).toISOString())
    setNow(later)
    const counts = await manager.counts(me)
    assert.notProperty(counts, 'nextExpiry')
    assert.equal(counts.visible, 1)
  })

  // SQLite and MySQL keep whole seconds of an end: the counts say the end
  // the database compares with, so a timer at it never fires early.
  test('nextExpiry is the end the server hides it at, to the millisecond', async ({ assert }) => {
    const { manager, publish, now, setNow } = await setupAnnouncements()
    const asked = secondAfter(now(), 2 * HOUR) + 1500
    await publish({ expiresAt: new Date(asked) })
    const end = new Date(await manager.counts(me).then((r) => r.nextExpiry!)).getTime()
    assert.isAtMost(end, asked)
    setNow(end - 1)
    assert.equal(await manager.counts(me).then((r) => r.unread), 1)
    setNow(end)
    const gone = await manager.counts(me)
    assert.equal(gone.unread, 0)
    assert.notProperty(gone, 'nextExpiry')
  })

  test('one statement for the counts, after the scope', async ({ assert }) => {
    const { manager, notify, publish, sqlOf } = await setupAnnouncements()
    await notify(me)
    await publish({ audience: 'admins' })
    const queries = await sqlOf(() => manager.counts(me))
    assert.lengthOf(queries, 2, queries.join('\n'))
    assert.match(queries[1], /union all/i)
  })

  test('with announcements on and none live, the counts are those without announcements, in one statement more', async ({
    assert,
  }) => {
    const strip = (counts: Record<string, unknown>): Record<string, unknown> => {
      const { at, latest, ...rest } = counts
      return { ...rest, at: typeof at, latest: typeof latest }
    }
    // One app at a time: the suite's SQLite database is shared.
    const read = async (inbox: InboxConfig) => {
      const s = await setupAnnouncements(inbox)
      await s.notify(me, (m) => m.category('billing'))
      await s.notify(me, (m) => m.with({ urgent: true }))
      let counts: Record<string, unknown> = {}
      const queries = await s.sqlOf(async () => {
        counts = await s.manager.counts(me)
      })
      for (const app of apps.splice(0)) await teardownApp(app)
      return { counts: strip(counts), queries }
    }
    const off = await read({ ...WITH_ANNOUNCEMENTS, announcements: undefined })
    const on = await read(WITH_ANNOUNCEMENTS)
    assert.deepEqual(on.counts, off.counts)
    assert.equal(off.counts.unread, 2)
    const offQueries = off.queries
    const onQueries = on.queries
    assert.lengthOf(offQueries, 1)
    // The scope's DISTINCT, then the very statement without announcements.
    assert.lengthOf(onQueries, 2)
    assert.equal(onQueries[1], offQueries[0])
  })
})

test.group('InboxManager | counts with announcements, one clock', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if the counts judge an announcement's snooze
  // by another clock read than the scope's, which the list of the same
  // read uses (the count and the list then disagree across a second).
  test('a snooze ending between the scope and the counts is judged at the scope time', async ({
    assert,
  }) => {
    const { manager, publish, now, setNow } = await setupAnnouncements()
    const a = await publish()
    const until = secondAfter(now(), HOUR)
    await manager.snooze(me, [a], new Date(until))
    setNow(until - 1000)
    const scope = await manager.announcements.scopeFor(me)
    setNow(until)
    const counts = await manager.counts(me, { scope })
    const { entries } = await manager.listEntries(me, {}, scope)
    assert.lengthOf(entries, 0)
    assert.equal(counts.visible, 0)
  })
})

test.group('InboxManager | revision with announcements', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('moves with a publication, an edit, a withdrawal, an end, an audience joined and a state change', async ({
    assert,
  }) => {
    const { manager, notify, publish, setState, now, setNow } = await setupAnnouncements()
    await notify(me)
    const seen: Array<string | null> = [await manager.revision(me)]
    // Each change a second after the last: stamps keep whole seconds on
    // SQLite and MySQL, and two changes of one second that cancel out (a
    // publication and a withdrawal) are the revision's known limit.
    const changed = async (what: string) => {
      setNow(now() + 1000)
      const revision = await manager.revision(me)
      assert.notInclude(seen as string[], revision as string, what)
      seen.push(revision)
      // The same read again agrees.
      assert.equal(await manager.revision(me), revision, `${what}, read again`)
    }

    const end = secondAfter(now(), HOUR)
    const a = await publish({ expiresAt: new Date(end) })
    await changed('published')
    setNow(now() + 60_000)
    await manager.announcements.update(a, InboxMessage.make('edited'))
    await changed('edited')
    const b = await publish()
    await changed('another published')
    await setState(b, me, { read_at: new Date(now()) })
    await changed('read')
    await publish({ audience: 'admins' })
    // Not for me: nothing I see moved.
    assert.equal(await manager.revision(me), seen[seen.length - 1])
    announcementAdmins.add('1')
    await changed('joined the audience')
    await manager.announcements.withdraw(b)
    await changed('withdrawn')
    setNow(end)
    await changed('ended')
  })

  // Fails if an announcement I cannot see changes my
  // revision (every client would reload, and learn that it exists).
  test('an announcement for others going live or ending leaves my revision as it was', async ({
    assert,
  }) => {
    const { manager, notify, publish, now, setNow } = await setupAnnouncements()
    await notify(me)
    const before = await manager.revision(me)
    setNow(now() + 1000)
    const end = secondAfter(now(), HOUR)
    const forAdmins = await publish({ audience: 'admins', expiresAt: new Date(end) })
    setNow(now() + 1000)
    assert.equal(await manager.revision(me), before)
    await manager.announcements.withdraw(forAdmins)
    assert.equal(await manager.revision(me), before)
  })

  // Fails if one announcement ending while another
  // (published earlier) comes into my audience leaves the same revision.
  test('one announcement ending while another joins moves it', async ({ assert }) => {
    const { manager, notify, publish, now, setNow } = await setupAnnouncements()
    const end = secondAfter(now(), HOUR)
    await publish({ expiresAt: new Date(end) })
    await publish({ audience: 'admins' })
    // The newest stamp is the notification's, before and after.
    await notify(me)
    const before = await manager.revision(me)
    setNow(end)
    announcementAdmins.add('1')
    const after = await manager.revision(me)
    assert.isString(after)
    assert.notEqual(after, before)
  })

  test('is null only when both sides are empty', async ({ assert }) => {
    const { manager, publish } = await setupAnnouncements()
    assert.isNull(await manager.revision(me))
    await publish()
    assert.isString(await manager.revision(me))
  })

  test('one statement, after the scope', async ({ assert }) => {
    const { manager, publish, sqlOf } = await setupAnnouncements()
    await publish()
    const queries = await sqlOf(() => manager.revision(me))
    assert.lengthOf(queries, 2)
    assert.match(queries[1], /union all/i)
  })
})

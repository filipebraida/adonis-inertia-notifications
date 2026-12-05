import { test } from '@japa/runner'
import { HttpContextFactory, RequestFactory } from '@adonisjs/core/factories/http'
import type { HttpContext } from '@adonisjs/core/http'
import { InertiaFactory } from '@adonisjs/inertia/factories'

import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import type { InboxEntry, InboxFilter } from '../../src/inbox/inbox_manager.js'
import type { InboxBroadcaster, InboxConfig, InboxCounts, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * The merged reads of Stage 7 (Task 2): the list, the latest ids, the
 * lookup by id and `page()` combine the notifications with the
 * announcements the person sees, after the reference's
 * `REF/src/Concerns/IncludesAnnouncements.php:31-82` (one cursor here: the
 * shared v7 id). With announcements off, every read is the Stage 6 one,
 * query for query.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const other: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const meInA: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-a' }

const MINUTE = 60_000
const HOUR = 60 * MINUTE

const admins = new Set<string>()
const calls: string[] = []

const CONFIG: InboxConfig = {
  categories: { product: { label: 'Product' }, billing: { label: 'Billing' } },
  tabs: [
    { key: 'product', label: 'Product', category: 'product' },
    { key: 'urgent', label: 'Urgent', meta: { urgent: true } },
  ],
  announcements: {
    audiences: {
      admins: (owner) => {
        calls.push('admins')
        return admins.has(owner.id)
      },
    },
  },
}

/** The same config without announcements: Stage 6. */
const OFF: InboxConfig = { ...CONFIG, announcements: undefined }

async function setup(inbox: InboxConfig = CONFIG) {
  admins.clear()
  calls.length = 0
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  // A clock a day back, moved by hand: the notifications are imported at
  // it (their ids are v7 of `sentAt`), the announcements published at it,
  // so the ids of both follow one clock whatever `v7()` keeps of its own
  // state in a long test run.
  let now = Date.now() - 24 * HOUR
  manager[INBOX_TEST_HOOKS]().setClock(() => now)
  let source = 0
  const tick = () => {
    now += 1
  }

  /** A notification for `who`, a millisecond after the last write (imported: unread, seen). */
  async function notify(who: NotifiableRef, title: string, build?: (m: InboxMessage) => void) {
    tick()
    const message = InboxMessage.make(title).type('test')
    build?.(message)
    const row = await manager.import(who, message, {
      sourceId: `s${source++}`,
      sentAt: new Date(now),
    })
    return row!.id
  }

  /** A notification sent now (stored, announced): its id is `v7()`'s, not the clock's. */
  async function store(who: NotifiableRef, title: string) {
    tick()
    return (await manager.store(who, InboxMessage.make(title).type('test')))!.id
  }

  async function publish(
    title: string,
    options?: Parameters<typeof manager.announcements.publish>[1],
    build?: (m: InboxMessage) => void
  ) {
    tick()
    const message = InboxMessage.make(title)
    build?.(message)
    return await manager.announcements.publish(message, options).then((r) => r.id)
  }

  async function setState(id: string, who: NotifiableRef, columns: Record<string, Date>) {
    const client = db.connection()
    const values = Object.fromEntries(
      Object.entries(columns).map(([column, date]) => [column, sqlDateTime(client, date)])
    )
    await db.table('inbox_announcement_states').insert({
      announcement_id: id,
      notifiable_type: who.type,
      notifiable_id: who.id,
      state_changed_at: sqlDateTime(client, new Date(now)),
      ...values,
    })
  }

  /** The SQL of the queries `fn` runs. */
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

  /** Every id of a list, page by page, with the page size given. */
  async function walk(
    who: NotifiableRef,
    perPage: number,
    opts: { filter?: InboxFilter; tab?: string; category?: string } = {}
  ) {
    const ids: string[] = []
    let cursor: string | undefined
    for (let page = 0; page < 100; page++) {
      const { entries, nextCursor } = await manager.listEntries(who, {
        ...opts,
        perPage,
        cursor,
      })
      assert(entries.length <= perPage, 'a page longer than perPage')
      ids.push(...entries.map((entry) => entry.row.id))
      if (nextCursor === null) return ids
      assert(nextCursor === entries[entries.length - 1].row.id, 'the cursor is the last id')
      cursor = nextCursor
    }
    throw new Error('the list never ended')
  }

  return {
    app,
    db,
    manager,
    notify,
    store,
    publish,
    setState,
    sqlOf,
    walk,
    tick,
    now: () => now,
    setNow: (time: number) => {
      now = time
    },
  }
}

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

const newestFirst = (ids: string[]) => [...ids].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))

const kinds = (entries: InboxEntry[]) => entries.map((entry) => entry.kind)

function makeCtx(url = '/', user: number | string = 1): HttpContext {
  const request = new RequestFactory().merge({ url }).create()
  const ctx = new HttpContextFactory().merge({ request }).create()
  ;(ctx as any).auth = { user: { id: user } }
  ;(ctx as any).inertia = new InertiaFactory().merge({ ctx }).create()
  return ctx
}

test.group('announcements | off costs nothing', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if any read asks the announcements tables (or anything more) while off.
  test('counts read one statement, page() three, and none names an announcement table', async ({
    assert: t,
  }) => {
    const { manager, notify, sqlOf } = await setup(OFF)
    await notify(me, 'one')
    const counts = await sqlOf(() => manager.counts(me))
    t.lengthOf(counts, 1, counts.join('\n'))
    const page = await sqlOf(() => manager.page(makeCtx()))
    // The marks, the revision, the rows and the mutes of their groups (none: no query).
    t.lengthOf(page, 3, page.join('\n'))
    for (const sql of [...counts, ...page]) t.notInclude(sql, 'inbox_announcement')
  })

  // Fails if listEntries reads more, or answers something else, than list() while off.
  test('listEntries is list(), query for query, and each entry a notification', async ({
    assert: t,
  }) => {
    const { manager, notify, sqlOf } = await setup(OFF)
    for (let i = 0; i < 5; i++) await notify(me, `n${i}`)
    let listed: Awaited<ReturnType<typeof manager.list>> | undefined
    let merged: Awaited<ReturnType<typeof manager.listEntries>> | undefined
    const plain = await sqlOf(async () => {
      listed = await manager.list(me, { perPage: 2 })
    })
    const entries = await sqlOf(async () => {
      merged = await manager.listEntries(me, { perPage: 2 })
    })
    t.deepEqual(entries, plain)
    t.deepEqual(
      merged!.entries.map((entry) => entry.row.id),
      listed!.rows.map((row) => row.id)
    )
    t.deepEqual(kinds(merged!.entries), ['notification', 'notification'])
    t.equal(merged!.nextCursor, listed!.nextCursor)
  })

  // Fails if the counts of an arrival (no request) read more than the one statement while off.
  test('the counts of an arrival read one statement', async ({ assert: t }) => {
    const { manager, store, sqlOf } = await setup(OFF)
    const sent: InboxCounts[] = []
    const broadcaster: InboxBroadcaster = {
      arrived: (_t, payload) => {
        sent.push(payload.counts)
      },
      changed: () => {},
    }
    manager.setBroadcaster(broadcaster)
    const queries = await sqlOf(() => store(me, 'one'))
    const counting = queries.filter((sql) => /sum\(/i.test(sql))
    t.lengthOf(counting, 1)
    t.notInclude(queries.join('\n'), 'inbox_announcement')
    t.equal(sent[0].unread, 1)
    t.notProperty(sent[0], 'nextExpiry')
  })

  // Fails if the latest ids, the lookup or the revision ask the announcements while off.
  test('latestIds, findEntry and revision read only the notifications', async ({ assert: t }) => {
    const { manager, notify, sqlOf } = await setup(OFF)
    const id = await notify(me, 'one')
    const queries = await sqlOf(async () => {
      t.deepEqual(await manager.latestIds(me, 5), [id])
      t.equal(await manager.findEntry(me, id).then((r) => r?.kind), 'notification')
      t.isNull(await manager.findEntry(me, 'nope'))
      t.isString(await manager.revision(me))
    })
    t.notInclude(queries.join('\n'), 'inbox_announcement')
  })
})

test.group('announcements | the merged list', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if an announcement between two pages of notifications is repeated or lost.
  test('an announcement between notifications is listed once, in id order, with perPage {$self}')
    .with([1, 2, 3, 20])
    .run(async ({ assert: t }, perPage) => {
      const { notify, publish, walk } = await setup()
      const ids = [
        await notify(me, 'n1'),
        await notify(me, 'n2'),
        await publish('a1'),
        await notify(me, 'n3'),
        await publish('a2'),
        await publish('a3'),
        await notify(me, 'n4'),
        await notify(other, 'theirs'),
      ].slice(0, 7)
      t.deepEqual(await walk(me, perPage), newestFirst(ids))
    })

  test('only announcements: pages through them too', async ({ assert: t }) => {
    const { publish, walk, manager } = await setup()
    const ids = [await publish('a1'), await publish('a2'), await publish('a3')]
    t.deepEqual(await walk(me, 2), newestFirst(ids))
    const { entries } = await manager.listEntries(me)
    t.deepEqual(kinds(entries), ['announcement', 'announcement', 'announcement'])
    const [first] = entries
    t.equal(first.kind, 'announcement')
    if (first.kind === 'announcement') t.equal(first.row.data.title, 'a3')
  })

  test('the merged page ends where both lists end, and the cursor may be an announcement id', async ({
    assert: t,
  }) => {
    const { notify, publish, manager } = await setup()
    const n1 = await notify(me, 'n1')
    const a1 = await publish('a1')
    const n2 = await notify(me, 'n2')
    const a2 = await publish('a2')

    const first = await manager.listEntries(me, { perPage: 1 })
    t.deepEqual(
      first.entries.map((e) => e.row.id),
      [a2]
    )
    t.equal(first.nextCursor, a2)
    const after = await manager.listEntries(me, { perPage: 10, cursor: a2 })
    t.deepEqual(
      after.entries.map((e) => e.row.id),
      [n2, a1, n1]
    )
    t.isNull(after.nextCursor)
    // An announcement id as a cursor reads the notifications older than it.
    const fromA1 = await manager.listEntries(me, { cursor: a1 })
    t.deepEqual(
      fromA1.entries.map((e) => e.row.id),
      [n1]
    )
  })

  test('unread leaves out an announcement the person read; the read one stays in all', async ({
    assert: t,
  }) => {
    const { notify, publish, setState, walk, now } = await setup()
    const n1 = await notify(me, 'n1')
    const read = await publish('read')
    const unread = await publish('unread')
    await setState(read, me, { read_at: new Date(now()), seen_at: new Date(now()) })
    t.deepEqual(await walk(me, 1, { filter: 'unread' }), [unread, n1])
    t.deepEqual(await walk(me, 1, { filter: 'all' }), [unread, read, n1])
    // Someone else did not read it.
    t.deepEqual(await walk(other, 5, { filter: 'unread' }), [unread, read])
  })

  test('archived lists the archived announcements only, and the inbox leaves them out', async ({
    assert: t,
  }) => {
    const { notify, publish, setState, walk, manager, now } = await setup()
    const n1 = await notify(me, 'n1')
    const archivedN = await notify(me, 'n2')
    await manager.mark(me, [archivedN], 'archive')
    const archived = await publish('archived')
    const kept = await publish('kept')
    await setState(archived, me, { archived_at: new Date(now()) })
    t.deepEqual(await walk(me, 1, { filter: 'archived' }), newestFirst([archived, archivedN]))
    t.deepEqual(await walk(me, 1), [kept, n1])
  })

  test('snoozed lists an announcement snoozed past now; once it ends it is back in its place', async ({
    assert: t,
  }) => {
    const { notify, publish, setState, walk, now, setNow } = await setup()
    const n1 = await notify(me, 'n1')
    const snoozed = await publish('snoozed')
    const n2 = await notify(me, 'n2')
    const until = new Date(Math.ceil((now() + HOUR) / 1000) * 1000)
    await setState(snoozed, me, { snoozed_until: until })
    t.deepEqual(await walk(me, 2, { filter: 'snoozed' }), [snoozed])
    t.deepEqual(await walk(me, 2), [n2, n1])
    // Ends in place: the same id, between the two.
    setNow(until.getTime())
    t.deepEqual(await walk(me, 2, { filter: 'snoozed' }), [])
    t.deepEqual(await walk(me, 2), [n2, snoozed, n1])
  })

  test('a tab narrows the announcements by its category and by its meta', async ({ assert: t }) => {
    const { notify, publish, walk } = await setup()
    const nProduct = await notify(me, 'n', (m) => m.category('product'))
    const aProduct = await publish('a product', {}, (m) => m.category('product'))
    const aUrgent = await publish('a urgent', {}, (m) => m.with({ urgent: true }))
    await publish('a plain')
    t.deepEqual(await walk(me, 1, { tab: 'product' }), [aProduct, nProduct])
    t.deepEqual(await walk(me, 1, { tab: 'urgent' }), [aUrgent])
  })

  test('a category narrows the announcements', async ({ assert: t }) => {
    const { notify, publish, walk } = await setup()
    const nBilling = await notify(me, 'n', (m) => m.category('billing'))
    const aBilling = await publish('a billing', {}, (m) => m.category('billing'))
    await publish('a product', {}, (m) => m.category('product'))
    t.deepEqual(await walk(me, 1, { category: 'billing' }), [aBilling, nBilling])
  })

  test('only the announcements the person sees: audience, tenant, expiry', async ({
    assert: t,
  }) => {
    const { publish, walk, setNow, now } = await setup()
    const everyone = await publish('everyone')
    const forAdmins = await publish('admins', { audience: 'admins' })
    const inA = await publish('in a', { tenantId: 'org-a' })
    const end = Math.ceil((now() + MINUTE) / 1000) * 1000
    const expiring = await publish('expiring', { expiresAt: new Date(end) })
    t.deepEqual(await walk(me, 2), [expiring, everyone])
    admins.add('1')
    t.deepEqual(await walk(me, 2), [expiring, forAdmins, everyone])
    t.deepEqual(await walk(meInA, 2), [expiring, inA, forAdmins, everyone])
    setNow(end)
    t.deepEqual(await walk(me, 2), [forAdmins, everyone])
  })

  // Decision 22: the list judges a snooze by the manager's clock.
  test('list() ends a notification snooze by the manager clock (setClock)', async ({
    assert: t,
  }) => {
    const { manager, notify, now, setNow } = await setup(OFF)
    const id = await notify(me, 'snoozed')
    const until = new Date(Math.ceil((now() + HOUR) / 1000) * 1000)
    await manager.snooze(me, [id], until)
    t.deepEqual(
      await manager.list(me, { filter: 'snoozed' }).then((r) => r.rows.map((row) => row.id)),
      [id]
    )
    setNow(until.getTime())
    t.deepEqual(await manager.list(me, { filter: 'snoozed' }).then((r) => r.rows), [])
    t.deepEqual(await manager.list(me).then((r) => r.rows.map((row) => row.id)), [id])
  })
})

test.group('announcements | latestIds, findEntry and page()', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('latestIds merges the newest active ids of both, archived and snoozed out', async ({
    assert: t,
  }) => {
    const { manager, notify, publish, setState, now } = await setup()
    const n1 = await notify(me, 'n1')
    const a1 = await publish('a1')
    const n2 = await notify(me, 'n2')
    const archived = await publish('archived')
    const snoozed = await publish('snoozed')
    const a2 = await publish('a2')
    await setState(archived, me, { archived_at: new Date(now()) })
    await setState(snoozed, me, { snoozed_until: new Date(now() + HOUR) })
    t.deepEqual(await manager.latestIds(me, 3), [a2, n2, a1])
    t.deepEqual(await manager.latestIds(me, 10), [a2, n2, a1, n1])
  })

  test('findEntry finds a notification, then an announcement the person sees', async ({
    assert: t,
  }) => {
    const { manager, notify, publish, now, setNow } = await setup()
    const n = await notify(me, 'n')
    const a = await publish('a')
    const forAdmins = await publish('admins', { audience: 'admins' })
    const end = Math.ceil((now() + MINUTE) / 1000) * 1000
    const expiring = await publish('expiring', { expiresAt: new Date(end) })
    const inA = await publish('in a', { tenantId: 'org-a' })

    t.equal(await manager.findEntry(me, n).then((r) => r?.kind), 'notification')
    const found = await manager.findEntry(me, a)
    t.equal(found?.kind, 'announcement')
    t.equal(found?.row.id, a)
    t.isNull(await manager.findEntry(me, forAdmins))
    t.isNull(await manager.findEntry(me, inA))
    t.equal(await manager.findEntry(meInA, inA).then((r) => r?.kind), 'announcement')
    t.isNull(await manager.findEntry(other, n))
    t.equal(await manager.findEntry(me, expiring).then((r) => r?.kind), 'announcement')
    setNow(end)
    t.isNull(await manager.findEntry(me, expiring))
    await manager.announcements.withdraw(a)
    t.isNull(await manager.findEntry(me, a))
  })

  // Task 2 review m-9: fails if a stored notification's id (`v7()`) and a
  // published announcement's (`v7({ msecs })` of the manager clock) do not
  // sort by when they were made, on the real clock, in a full run.
  test('stored notifications and published announcements interleave by time', async ({
    assert: t,
  }) => {
    const { manager } = await setup()
    manager[INBOX_TEST_HOOKS]().setClock(() => Date.now())
    const pause = () => new Promise((resolve) => setTimeout(resolve, 3))
    const ids: string[] = []
    for (let i = 0; i < 3; i++) {
      await pause()
      ids.push((await manager.store(me, InboxMessage.make(`n${i}`).type('test')))!.id)
      await pause()
      const announcement = await manager.announcements.publish(InboxMessage.make(`a${i}`))
      ids.push(announcement.id)
    }
    const { entries } = await manager.listEntries(me, { perPage: 20 })
    t.deepEqual(
      entries.map((entry) => entry.row.id),
      [...ids].reverse()
    )
  })

  // Task 2 review m-5: fails if an announcement is looked for only after
  // the scan of the previous ids (an announcement id is never one of them).
  test('findEntry finds an announcement before scanning previous ids, and still finds a previous id', async ({
    assert: t,
  }) => {
    const { manager, publish, sqlOf } = await setup()
    const a = await publish('a')
    const scope = await manager.announcements.scopeFor(me)
    const queries = await sqlOf(() => manager.findEntry(me, a, scope))
    t.lengthOf(queries, 2, queries.join('\n'))
    t.notMatch(queries.join('\n'), /collapsed/)
    t.isNull(await manager.findEntry(me, 'nope', scope))
  })

  test('page() renders the announcements in their place, serialized, and builds the scope once', async ({
    assert: t,
  }) => {
    const { manager, notify, publish } = await setup()
    admins.add('1')
    const n1 = await notify(me, 'n1')
    const a1 = await publish('a1', { audience: 'admins' })
    const n2 = await notify(me, 'n2')
    calls.length = 0
    const ctx = makeCtx('/')
    const props = await manager.page(ctx)
    const page: any = await (ctx as any).inertia.render('n', props)
    const items = page.props.notifications.data
    t.deepEqual(
      items.map((item: { id: string }) => item.id),
      [n2, a1, n1]
    )
    t.isTrue(items[1].announcement)
    t.equal(items[1].type, 'announcement')
    t.isFalse(items[0].announcement)
    t.isNull(items[0].expiresAt)
    t.equal(props.latest, n2)
    t.equal(props.visible, 3)
    t.deepEqual(calls, ['admins'])
  })

  // Fails if page() builds the scope more than once or reads an aggregate apart.
  test('page() with an announcement live: the scope, the counts, the revision and the rows of each', async ({
    assert: t,
  }) => {
    const { manager, notify, publish, sqlOf } = await setup()
    await notify(me, 'n1')
    await publish('a1')
    const queries = await sqlOf(() => manager.page(makeCtx('/')))
    t.lengthOf(queries, 5, queries.join('\n'))
    t.match(queries[0], /distinct/i)
    t.match(queries[1], /union all/i)
    t.match(queries[2], /union all/i)
  })

  // Final review A, m-7. Fails if the revision writes the configured table
  // name into raw SQL unquoted (a name that needs quoting, such as one with
  // capitals on Postgres, would break every page and the shared prop).
  test('the revision quotes the announcements table it names', async ({ assert: t }) => {
    const { manager, notify, publish, sqlOf } = await setup()
    await notify(me, 'n1')
    await publish('a1')
    const queries = await sqlOf(() => manager.revision(me))
    const statement = queries.find((sql) => /union all/i.test(sql))!
    t.notMatch(statement, /\((MAX|MIN)\(inbox_announcements\./i, statement)
    t.match(statement, /MAX\(["`]inbox_announcements["`]\.["`]updated_at["`]\)/i, statement)
    t.match(statement, /MIN\(["`]inbox_announcements["`]\.["`]id["`]\)/i, statement)
  })

  // Pins the documentation's cost row: fails if counts() reads more than the scope
  // and one UNION ALL with an announcement live.
  test('counts() with an announcement live: the scope, then one UNION ALL', async ({
    assert: t,
  }) => {
    const { manager, notify, publish, sqlOf } = await setup()
    await notify(me, 'n1')
    await publish('a1')
    const queries = await sqlOf(() => manager.counts(me))
    t.lengthOf(queries, 2, queries.join('\n'))
    t.match(queries[0], /distinct/i)
    t.match(queries[1], /union all/i)
  })

  test('page() with announcements off sends items without the announcement keys', async ({
    assert: t,
  }) => {
    const { manager, notify } = await setup(OFF)
    await notify(me, 'n1')
    const ctx = makeCtx('/')
    const page: any = await (ctx as any).inertia.render('n', await manager.page(ctx))
    const [item] = page.props.notifications.data
    t.notProperty(item, 'announcement')
    t.notProperty(item, 'expiresAt')
  })

  // The counts of an arrival come from a job, without a request: the audiences run there too.
  test('the counts of an arrival count the announcements the person sees', async ({
    assert: t,
  }) => {
    const { manager, store, publish } = await setup()
    admins.add('1')
    const a = await publish('for admins', { audience: 'admins' })
    const sent: InboxCounts[] = []
    manager.setBroadcaster({
      arrived: (_t, payload) => {
        sent.push(payload.counts)
      },
      changed: (_t, payload) => {
        sent.push(payload.counts)
      },
    })
    calls.length = 0
    await store(me, 'n')
    t.equal(sent[0].unread, 2)
    t.equal(sent[0].visible, 2)
    t.deepEqual(calls, ['admins'])
    // A change too (#changed).
    const { rows } = await manager.list(me)
    await manager.mark(me, [rows[0].id], 'read')
    t.equal(sent[1].unread, 1)
    t.isTrue(sent[1].latest! > a)
  })
})

test.group('announcements | the counts of an arrival in a transaction', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if the scope of the counts read in a nested transaction aborts the app's
  // transaction when it fails (Postgres aborts a transaction on any failed statement).
  test('a scope read that fails leaves the app transaction usable', async ({ assert: t }) => {
    const { db, manager } = await setup()
    const sent: InboxCounts[] = []
    manager.setBroadcaster({
      arrived: (_t, payload) => {
        sent.push(payload.counts)
      },
      changed: () => {},
    })
    const logger = await apps[0].container.make('logger')
    logger.error = (() => {}) as typeof logger.error
    // Announcements on in the config, their tables not migrated.
    await db.rawQuery('DROP TABLE inbox_announcement_states')
    await db.rawQuery('DROP TABLE inbox_announcements')
    const trx = await db.transaction()
    try {
      const nested = await trx.transaction()
      await manager.store(me, InboxMessage.make('in a job').type('test').useTransaction(nested))
      await nested.commit()
      // Still usable.
      const rows = await trx.from('inbox_notifications').select('id')
      t.lengthOf(rows, 1)
      await trx.commit()
    } finally {
      if (!trx.isCompleted) await trx.rollback()
    }
    t.lengthOf(sent, 0)
  })
})

test.group('announcements | a scope is its owner’s (Task 2 review m-7)', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if a scope built for one person (an admin, a tenant) opens what
  // it sees to another read: the reads must fail closed, as if nothing
  // were visible.
  test("a read given someone else's scope sees no announcement", async ({ assert: t }) => {
    const { manager, notify, publish } = await setup()
    admins.add('1')
    const note = await notify(other, 'a note of mine')
    const forAdmins = await publish('admins', { audience: 'admins' })
    const inA = await publish('in a', { tenantId: 'org-a' })

    const mine = await manager.announcements.scopeFor(me)
    const mineInA = await manager.announcements.scopeFor(meInA)
    t.isNotNull(mine)
    t.isNotNull(mineInA)

    // Another person, with my scope.
    const listed = await manager.listEntries(other, {}, mine)
    t.deepEqual(
      listed.entries.map((entry) => entry.row.id),
      [note]
    )
    t.isNull(await manager.findEntry(other, forAdmins, mine))
    t.deepEqual(await manager.latestIds(other, 5, mine), [note])
    t.equal(await manager.revision(other, mine), await manager.revision(other, null))
    const counts = await manager.counts(other, { scope: mine })
    t.equal(counts.unread, 1)

    // Myself outside the tenant, with my scope of tenant org-a.
    const outside = await manager.listEntries(me, {}, mineInA)
    t.deepEqual(outside.entries, [])
    t.isNull(await manager.findEntry(me, inA, mineInA))
    t.isNull(await manager.findEntry(me, forAdmins, mineInA))
    const outsideCounts = await manager.counts(me, { scope: mineInA })
    t.equal(outsideCounts.unread, 0)

    // And the scope still works for its own owner.
    const own = await manager.listEntries(meInA, {}, mineInA)
    t.include(
      own.entries.map((entry) => entry.row.id),
      inA
    )
    t.isNotNull(await manager.announcements.findVisible(meInA, inA, mineInA))
    t.isNull(await manager.announcements.findVisible(me, inA, mineInA))
  })
})

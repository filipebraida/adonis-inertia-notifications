import { test } from '@japa/runner'

import {
  AUDIENCE_CONCURRENCY,
  evaluateAudiences,
  ONCE_LOG_TTL,
  OnceLog,
} from '../../src/announcements/audiences.js'
import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import { assertAnnouncementHidden, assertAnnouncementVisible } from '../../src/testing/main.js'
import type { InboxAudience, InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * Who sees which announcement (Stage 7, Task 1), after the reference's
 * `REF/src/Models/InboxAnnouncement.php:107-191,438-470` and the tests of
 * audiences, expiry, context and preferences of
 * `REF/tests/AnnouncementTest.php`. Read through the testing helpers,
 * which read the same visibility query.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const other: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const meInA: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-a' }
const meInB: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-b' }

const T0 = new Date('2027-03-01T10:00:00.000Z').getTime()

/** The roles of each user id, for the `role` audience. */
const roles = new Map<string, string[]>()
/** The team slug of each user id, for the `team` audience (slugs are case and accent exact). */
const teams = new Map<string, string>()
/** Each call of an audience predicate, by audience name. */
const calls: string[] = []

const audiences: Record<string, InboxAudience> = {
  role: (owner, ...wanted) => {
    calls.push('role')
    return wanted.some((role) => roles.get(owner.id)?.includes(role) ?? false)
  },
  everyone: () => {
    calls.push('everyone')
    return true
  },
  throws: () => {
    throw new Error('the predicate failed with secret-param')
  },
  stringTrue: () => 'true' as never,
  one: () => 1 as never,
  nothing: () => undefined as never,
  rejects: async () => {
    throw new Error('the predicate failed with secret-param')
  },
  asyncTrue: async () => 'true' as never,
  team: (owner, slug) => teams.get(owner.id) === slug,
}

const CONFIG: InboxConfig = {
  categories: {
    product: { label: 'Product updates' },
    security: { label: 'Security', locked: true },
  },
  preferences: {
    channels: { inbox: { label: 'In the app' } },
  },
  announcements: { audiences },
}

async function setup(inbox: InboxConfig = CONFIG) {
  roles.clear()
  teams.clear()
  calls.length = 0
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  let now = T0
  manager[INBOX_TEST_HOOKS]().setClock(() => now)

  const warned: unknown[][] = []
  const logger = await app.container.make('logger')
  logger.warn = ((...args: unknown[]) => {
    warned.push(args)
  }) as typeof logger.warn

  /** The SQL of the queries `fn` runs on the default connection. */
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

  const publish = (title: string, options?: Parameters<typeof manager.announcements.publish>[1]) =>
    manager.announcements.publish(InboxMessage.make(title), options)

  return {
    app,
    db,
    manager,
    warned,
    sqlOf,
    setState,
    publish,
    setNow: (time: number) => {
      now = time
    },
  }
}

test.group('announcements | who sees what', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('without an audience, every owner sees it, one that did not exist when it was published too', async ({
    assert,
  }) => {
    const { manager, publish } = await setup()
    await publish('for everyone')
    for (const who of [me, other, meInA, { type: 'users', id: '999', tenantId: null }]) {
      await assertAnnouncementVisible(assert, manager, who, 'for everyone')
    }
    // Another notifiable type too.
    await assertAnnouncementVisible(
      assert,
      manager,
      { type: 'teams', id: '1', tenantId: null },
      'for everyone'
    )
  })

  test('an audience with parameters includes its members and leaves the others out', async ({
    assert,
  }) => {
    const { manager, publish } = await setup()
    roles.set('1', ['admin'])
    roles.set('2', ['viewer'])
    await publish('for admins', { audience: ['role', 'admin', 'owner'] })
    await assertAnnouncementVisible(assert, manager, me, 'for admins')
    await assertAnnouncementHidden(assert, manager, other, 'for admins')
    // Joining the audience later shows it: it is checked at each read.
    roles.set('2', ['owner'])
    await assertAnnouncementVisible(assert, manager, other, 'for admins')
  })

  test('leaving the audience hides it, read or not', async ({ assert }) => {
    const { manager, publish, setState } = await setup()
    roles.set('1', ['admin'])
    roles.set('2', ['admin'])
    const announcement = await publish('for admins', { audience: ['role', 'admin'] })
    await setState(announcement.id, me, { read_at: new Date(T0) })
    await assertAnnouncementVisible(assert, manager, me, (row) => row.readAt !== null)
    roles.set('1', [])
    roles.set('2', [])
    await assertAnnouncementHidden(assert, manager, me, 'for admins')
    await assertAnnouncementHidden(assert, manager, other, 'for admins')
  })

  test(
    'an audience that throws, answers {$self} or left the config hides it and warns with its name and the owner only'
  )
    .with(['throws', 'rejects', 'stringTrue', 'asyncTrue', 'one', 'nothing', 'gone'])
    .run(async ({ assert }, name) => {
      const { db, manager, publish, warned } = await setup()
      await publish('for everyone')
      if (name === 'gone') {
        // Published while the config had it; the app removed it since.
        const client = db.connection()
        await db.table('inbox_announcements').insert({
          id: '01900000-0000-7000-8000-000000000001',
          audience: 'gone:secret-param',
          type: 'announcement',
          data: JSON.stringify(InboxMessage.make('for the audience').toData()),
          created_at: sqlDateTime(client, new Date(T0)),
          updated_at: sqlDateTime(client, new Date(T0)),
        })
      } else {
        await publish('for the audience', { audience: [name, 'secret-param'] })
      }
      // One read: one warn.
      await assertAnnouncementHidden(assert, manager, me, 'for the audience')
      assert.lengthOf(warned, 1)
      const [fields, text] = warned[0] as [Record<string, unknown>, string]
      assert.deepEqual(fields, {
        audience: name,
        owner: { type: 'users', id: '1', tenantId: null },
      })
      assert.notInclude(JSON.stringify(warned), 'secret-param')
      assert.isString(text)
      await assertAnnouncementVisible(assert, manager, me, 'for everyone')
    })

  // A broken audience is retried on every read of every person (and of every realtime
  // count): it is logged once (an hour) for each way it fails, not once per read.
  test('a broken audience warns once for each way it fails, whoever reads', async ({ assert }) => {
    const { manager, publish, warned } = await setup()
    await publish('thrown', { audience: ['throws', 'a'] })
    await publish('thrown again', { audience: ['throws', 'b'] })
    await publish('not a boolean', { audience: 'stringTrue' })
    for (const who of [me, other, me, meInA]) await manager.announcements.scopeFor(who)
    const logged = warned.map(([fields]) => (fields as { audience: string }).audience).sort()
    assert.deepEqual(logged, ['stringTrue', 'throws'])
  })

  test('the once-log keys a name with the way it failed, and forgets everything once full', async ({
    assert,
  }) => {
    const warnings: string[] = []
    const logger = { warn: (fields: { audience: string }) => warnings.push(fields.audience) }
    const once = new OnceLog(2)
    const config: Record<string, InboxAudience> = {
      flaky: () => {
        throw new Error('down')
      },
      other: () => 'yes' as never,
      third: () => 0 as never,
    }
    await evaluateAudiences(['flaky', 'flaky:x'], config, me, logger as never, once)
    await evaluateAudiences(['flaky'], config, other, logger as never, once)
    assert.deepEqual(warnings, ['flaky'])
    // The same name failing another way: logged.
    await evaluateAudiences(['flaky'], { flaky: () => 'no' as never }, me, logger as never, once)
    assert.deepEqual(warnings, ['flaky', 'flaky'])
    // Full (2 kept): the next new key clears it, so it never grows past its bound.
    await evaluateAudiences(['other'], config, me, logger as never, once)
    assert.equal(once.size, 1)
    await evaluateAudiences(['flaky'], config, me, logger as never, once)
    assert.deepEqual(warnings, ['flaky', 'flaky', 'other', 'flaky'])
    // Without a once-log, every call warns (Task 1's behaviour for a direct caller).
    await evaluateAudiences(['third'], config, me, logger as never)
    await evaluateAudiences(['third'], config, me, logger as never)
    assert.deepEqual(warnings.slice(-2), ['third', 'third'])
  })

  // Final review A, m-9. Fails if each snooze a read wakes builds the scope
  // again for its arrival's counts (20 due rows: 20 rounds of predicates in
  // one request) instead of the read's own.
  test("the arrivals of a read's wakes use the read's scope", async ({ assert }) => {
    const { manager, publish, setNow } = await setup()
    await publish('for everyone in the audience', { audience: 'everyone' })
    manager.setBroadcaster({ arrived() {}, changed() {} })
    const ids: string[] = []
    for (const title of ['a', 'b', 'c']) {
      ids.push((await manager.store(me, InboxMessage.make(title).type('test')))!.id)
    }
    await manager.snooze(me, ids, new Date(T0 + 60_000))
    setNow(T0 + 120_000)
    calls.length = 0
    const counts = await manager.counts(me)
    assert.equal(counts.unread, 4)
    assert.deepEqual(calls, ['everyone'])
  })

  // Final re-review m-8 (the sweep path of Final review A, m-9). Fails if
  // `inbox:unsnooze` (`wakeAll`) builds the scope for each woken row (one
  // round of predicates per row) instead of once per owner.
  test('a sweep builds one scope per owner for its arrivals', async ({ assert }) => {
    const { manager, publish, setNow } = await setup()
    await publish('for everyone in the audience', { audience: 'everyone' })
    const arrived: string[] = []
    manager.setBroadcaster({
      arrived: (target) => {
        arrived.push(target.id)
      },
      changed() {},
    })
    const you: NotifiableRef = { type: 'users', id: '2', tenantId: null }
    for (const who of [me, you]) {
      const ids: string[] = []
      for (const title of ['a', 'b', 'c']) {
        ids.push((await manager.store(who, InboxMessage.make(title).type('test')))!.id)
      }
      await manager.snooze(who, ids, new Date(T0 + 60_000))
    }
    setNow(T0 + 120_000)
    calls.length = 0
    arrived.length = 0
    assert.equal(await manager.wakeAll(), 6)
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.lengthOf(arrived, 6)
    assert.deepEqual(calls, ['everyone', 'everyone'])
  })

  // Final re-review m-8. Fails if a scope build that failed in a sweep is
  // kept for the owner's later arrivals (each then counted with nothing),
  // instead of being tried again.
  test('a sweep tries a failed scope build again for the next arrival', async ({ assert }) => {
    const { manager, publish, setNow } = await setup()
    await publish('for everyone')
    const arrived: string[] = []
    manager.setBroadcaster({
      arrived: (_target, msg) => {
        arrived.push(msg.id)
      },
      changed() {},
    })
    const ids: string[] = []
    for (const title of ['a', 'b']) {
      ids.push((await manager.store(me, InboxMessage.make(title).type('test')))!.id)
    }
    await manager.snooze(me, ids, new Date(T0 + 60_000))
    setNow(T0 + 120_000)
    arrived.length = 0
    const scopeFor = manager.announcements.scopeFor.bind(manager.announcements)
    let builds = 0
    manager.announcements.scopeFor = async (...args) => {
      builds++
      if (builds === 1) throw new Error('the first build fails')
      return scopeFor(...args)
    }
    assert.equal(await manager.wakeAll(), 2)
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(builds, 2)
    assert.lengthOf(arrived, 1)
  })

  // Final review A, m-13. Fails if the counts of an arrival that fail to
  // read are logged with the driver's error as it is: its message carries
  // the statement with its bindings, the stored audiences among them.
  test('a failed arrival count logs no audience parameter', async ({ assert }) => {
    const { app, manager, publish } = await setup({
      ...CONFIG,
      announcementStatesTable: 'inbox_missing_states',
    })
    await publish('for the team', { audience: ['team', 'secret-param'] })
    teams.set('1', 'secret-param')
    const logged: unknown[][] = []
    const logger = await app.container.make('logger')
    logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof logger.error
    manager.setBroadcaster({ arrived() {}, changed() {} })
    await manager.store(me, InboxMessage.make('hello').type('test'))
    assert.isAbove(logged.length, 0)
    const text = JSON.stringify(logged, (_key, v) =>
      v instanceof Error ? { ...v, message: v.message, stack: v.stack } : v
    )
    assert.notInclude(text, 'secret-param')
    // Final re-review I-3: the driver's reason (which table) stays.
    assert.include(text, 'inbox_missing_states')
  })

  // Final re-review I-3. Fails if a transport's failure, which carries no
  // statement, is logged as its name only.
  test('a failed broadcast that is not the database is logged whole', async ({ assert }) => {
    const { app, manager } = await setup()
    const logged: unknown[][] = []
    const logger = await app.container.make('logger')
    logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof logger.error
    const down = new Error('transmit is down at redis:6390')
    manager.setBroadcaster({
      arrived() {
        throw down
      },
      changed() {},
    })
    await manager.store(me, InboxMessage.make('hello').type('test'))
    assert.lengthOf(logged, 1)
    assert.strictEqual((logged[0][0] as { err: unknown }).err, down)
  })

  // Final re-review I-3. Fails if an app without announcements loses the
  // log it had in Stage 6: the driver's error, whole.
  test('announcements off: a failed arrival count is logged whole, as before', async ({
    assert,
  }) => {
    const { app, db, manager } = await setup({})
    const logged: unknown[][] = []
    const logger = await app.container.make('logger')
    logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof logger.error
    manager.setBroadcaster({ arrived() {}, changed() {} })
    const trx = await db.transaction()
    try {
      await manager.store(me, InboxMessage.make('hello').type('test').useTransaction(trx))
      await trx.rawQuery('DROP TABLE inbox_notifications')
      await trx.commit()
    } catch (error) {
      await trx.rollback()
      throw error
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.lengthOf(logged, 1)
    const err = (logged[0][0] as { err: unknown }).err
    assert.instanceOf(err, Error)
    assert.include((err as Error).message, 'inbox_notifications')
  })

  // Final review A, I-1. Fails if a predicate that never answers stalls the
  // read (every page, every action, a send's counts), if a late answer is
  // taken, or if its timer outlives the read.
  test('a predicate that does not answer in time is hidden and warned as one that threw', async ({
    assert,
  }) => {
    const warnings: Array<[Record<string, unknown>, string]> = []
    const logger = {
      warn: (fields: Record<string, unknown>, text: string) => warnings.push([fields, text]),
    }
    let late!: (v: boolean) => void
    const config: Record<string, InboxAudience> = {
      hangs: () => new Promise<boolean>(() => {}),
      slow: () => new Promise<boolean>((r) => (late = r)),
      quick: () => true,
    }
    const started = Date.now()
    const seen = await evaluateAudiences(
      ['hangs:secret-param', 'slow', 'quick'],
      config,
      me,
      logger as never,
      undefined,
      { timeout: 30 }
    )
    assert.isBelow(Date.now() - started, 1000)
    assert.deepEqual(seen, ['quick'])
    assert.deepEqual(warnings.map(([f]) => f.audience).sort(), ['hangs', 'slow'])
    assert.notInclude(JSON.stringify(warnings), 'secret-param')
    // The answer after the bound changes nothing.
    late(true)
    await new Promise((r) => setTimeout(r, 5))
    assert.deepEqual(seen, ['quick'])
  })

  // Final review A, I-1. Fails if the manager does not pass the config's
  // `audienceTimeout` on: a read would wait the default (or forever).
  test('a read waits for an audience at most announcements.audienceTimeout', async ({ assert }) => {
    const { manager, publish, warned } = await setup({
      ...CONFIG,
      announcements: {
        audiences: { ...audiences, hangs: () => new Promise<boolean>(() => {}) },
        audienceTimeout: 20,
      },
    })
    await publish('for nobody in time', { audience: 'hangs' })
    await publish('for everyone')
    const started = Date.now()
    const page = await manager.announcements.visibleTo(me)
    assert.isBelow(Date.now() - started, 900)
    assert.deepEqual(
      page.map((a) => a.data.title),
      ['for everyone']
    )
    assert.lengthOf(warned, 1)
  })

  // Final review A, I-1. Fails if every distinct audience (one per team,
  // say) is asked at once: a read of 300 starts 300 queries of the app.
  test('the predicates run a few at a time', async ({ assert }) => {
    let running = 0
    let most = 0
    const config: Record<string, InboxAudience> = {
      team: async () => {
        running++
        most = Math.max(most, running)
        await new Promise((r) => setTimeout(r, 1))
        running--
        return true
      },
    }
    const stored = Array.from({ length: 40 }, (_, i) => `team:${i}`)
    const seen = await evaluateAudiences(stored, config, me, undefined, undefined, {
      timeout: 1000,
    })
    assert.lengthOf(seen, 40)
    assert.isAtMost(most, AUDIENCE_CONCURRENCY)
    assert.isAbove(most, 1)
  })

  // Final re-review 2, m-3. Fails if the audiences are asked in the order
  // the database listed them (a DISTINCT without ORDER BY): past the read's
  // budget, which ones are hidden would change from read to read.
  test('the audiences of one read are asked in a stable order, by name', async ({ assert }) => {
    const asked: string[] = []
    const config: Record<string, InboxAudience> = {
      team: (_owner, id) => {
        asked.push(`team:${id}`)
        return true
      },
      admins: () => {
        asked.push('admins')
        return true
      },
    }
    await evaluateAudiences(
      ['team:b', 'admins', 'team:a', 'team:c'],
      config,
      me,
      undefined,
      undefined,
      {
        timeout: 1000,
      }
    )
    assert.deepEqual(asked, ['admins', 'team:a', 'team:b', 'team:c'])
  })

  // Final re-review m-1. Fails if a call that timed out frees its place
  // while it still runs (a hanging team service: all 40 calls pending at
  // once) or if one read waits ceil(40 / 8) × audienceTimeout.
  test('a hanging audience: at most 8 calls ever run, and a read waits audienceTimeout in all', async ({
    assert,
  }) => {
    const warnings: Array<Record<string, unknown>> = []
    const logger = { warn: (fields: Record<string, unknown>) => warnings.push(fields) }
    let started = 0
    const config: Record<string, InboxAudience> = {
      team: () => {
        started++
        return new Promise<boolean>(() => {})
      },
    }
    const stored = Array.from({ length: 40 }, (_, i) => `team:${i}`)
    const begun = Date.now()
    const seen = await evaluateAudiences(stored, config, me, logger as never, undefined, {
      timeout: 100,
    })
    assert.isBelow(Date.now() - begun, 300)
    assert.deepEqual(seen, [])
    assert.isAtMost(started, AUDIENCE_CONCURRENCY)
    assert.lengthOf(warnings, 40)
  })

  // Final review A, m-1 (decision 4: the end is exact). Fails if the end
  // loses its milliseconds (SQLite and MySQL kept whole seconds, so the
  // announcement went up to a second early) or `nextExpiry` names another
  // instant than the one the reads hide it at.
  test('an end 500 ms ahead is exact, in the reads and in nextExpiry', async ({ assert }) => {
    const { manager, publish, setNow } = await setup()
    const now = Date.UTC(2026, 9, 1, 10, 0, 0)
    setNow(now)
    await publish('ends soon', { expiresAt: new Date(now + 500) })
    setNow(now + 499)
    await assertAnnouncementVisible(assert, manager, me, 'ends soon')
    const before = await manager.counts(me)
    assert.equal(before.nextExpiry, new Date(now + 500).toISOString())
    setNow(now + 500)
    await assertAnnouncementHidden(assert, manager, me, 'ends soon')
    assert.notProperty(await manager.counts(me), 'nextExpiry')
  })

  // Final review A, m-1. Fails if the end is kept as a wall clock of the
  // process's zone: on the night the clocks go back, an end inside the
  // repeated hour shows again for its second pass.
  test('an end inside the hour the clocks go back stays ended (a zone with DST)', async ({
    assert,
  }) => {
    const zone = process.env.TZ
    process.env.TZ = 'Europe/Berlin'
    try {
      const { manager, publish, setNow } = await setup()
      // 2026-10-25: 02:30 CEST is 00:30Z; 02:10 CET (40 minutes later) is 01:10Z.
      const end = Date.UTC(2026, 9, 25, 0, 30)
      setNow(Date.UTC(2026, 9, 25, 0, 0))
      await publish('ends in the repeated hour', { expiresAt: new Date(end) })
      setNow(end - 1)
      await assertAnnouncementVisible(assert, manager, me, 'ends in the repeated hour')
      setNow(Date.UTC(2026, 9, 25, 1, 10))
      await assertAnnouncementHidden(assert, manager, me, 'ends in the repeated hour')
      const counted = await manager.counts(me)
      assert.equal(counted.unread, 0)
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  })

  // Task 2 review m-8: a predicate broken for good is logged again after an
  // hour, by the manager's clock. Fails if it is logged once per process
  // only, or again before the hour.
  test('a broken audience is logged again once an hour passed on the manager clock', async ({
    assert,
  }) => {
    const { manager, publish, warned, setNow } = await setup()
    await publish('thrown', { audience: ['throws', 'a'] })
    await manager.announcements.scopeFor(me)
    setNow(T0 + 60 * 60_000 - 1)
    await manager.announcements.scopeFor(other)
    assert.lengthOf(warned, 1)
    setNow(T0 + 60 * 60_000)
    await manager.announcements.scopeFor(me)
    assert.lengthOf(warned, 2)
    // And the hour starts again from that second line.
    setNow(T0 + 2 * 60 * 60_000 - 1)
    await manager.announcements.scopeFor(me)
    assert.lengthOf(warned, 2)
  })

  test('the once-log forgets a key an hour after it logged it, still bounded', ({ assert }) => {
    let now = 0
    const once = new OnceLog(2, () => now)
    assert.isTrue(once.first('a'))
    assert.isFalse(once.first('a'))
    now = ONCE_LOG_TTL - 1
    assert.isFalse(once.first('a'))
    now = ONCE_LOG_TTL
    assert.isTrue(once.first('a'))
    assert.isFalse(once.first('a'))
    assert.isTrue(once.first('b'))
    assert.equal(once.size, 2)
    // Full: a new key clears it, as before.
    assert.isTrue(once.first('c'))
    assert.equal(once.size, 1)
  })

  test('calls each distinct audience once per scope, whatever the number of announcements', async ({
    assert,
  }) => {
    const { manager, publish } = await setup()
    roles.set('1', ['admin'])
    for (let n = 0; n < 10; n++) {
      await publish(`admins ${n}`, { audience: ['role', 'admin'] })
    }
    await publish('everyone 1', { audience: 'everyone' })
    await publish('everyone 2', { audience: 'everyone' })
    calls.length = 0
    const scope = await manager.announcements.scopeFor(me)
    assert.deepEqual([...calls].sort(), ['everyone', 'role'])
    assert.sameMembers(scope!.audiences, ['role:admin', 'everyone'])
  })

  test('an announcement stops showing when its end is now, strictly', async ({ assert }) => {
    const { manager, publish, setNow } = await setup()
    const end = T0 + 60_000
    await publish('ends', { expiresAt: new Date(end) })
    await publish('far', { expiresAt: new Date('2040-01-01T00:00:00.000Z') })
    setNow(end - 1)
    await assertAnnouncementVisible(assert, manager, me, 'ends')
    setNow(end)
    await assertAnnouncementHidden(assert, manager, me, 'ends')
    await assertAnnouncementVisible(assert, manager, me, 'far')
    setNow(Date.parse('2039-12-31T23:59:59.000Z'))
    await assertAnnouncementVisible(assert, manager, me, 'far')
    setNow(Date.parse('2040-01-01T00:00:00.000Z'))
    await assertAnnouncementHidden(assert, manager, me, 'far')
  })

  test('a tenant announcement shows in that tenant only; one without a tenant in every one', async ({
    assert,
  }) => {
    const { manager, publish } = await setup()
    await publish('in A', { tenantId: 'org-a' })
    await publish('everywhere')
    await assertAnnouncementVisible(assert, manager, meInA, 'in A')
    await assertAnnouncementHidden(assert, manager, meInB, 'in A')
    await assertAnnouncementHidden(assert, manager, me, 'in A')
    await assertAnnouncementHidden(assert, manager, { ...me, tenantId: '' }, 'in A')
    for (const who of [meInA, meInB, me]) {
      await assertAnnouncementVisible(assert, manager, who, 'everywhere')
    }
  })

  test('the state is per person, not per tenant', async ({ assert }) => {
    const { manager, publish, setState } = await setup()
    const announcement = await publish('everywhere')
    await setState(announcement.id, me, { read_at: new Date(T0) })
    for (const who of [me, meInA, meInB]) {
      await assertAnnouncementVisible(assert, manager, who, (row) => row.readAt !== null)
    }
    await assertAnnouncementVisible(assert, manager, other, (row) => row.readAt === null)
  })

  test('a category switched off for the inbox hides it until switched back on; a locked one always shows', async ({
    assert,
  }) => {
    const { manager, publish } = await setup()
    await publish('product news', { audience: null })
    await manager.announcements.publish(InboxMessage.make('product').category('product'))
    await manager.announcements.publish(InboxMessage.make('security').category('security'))
    await assertAnnouncementVisible(assert, manager, me, 'product')

    await manager.setPreferences(me, { preferences: { product: { inbox: false } } })
    await assertAnnouncementHidden(assert, manager, me, 'product')
    await assertAnnouncementVisible(assert, manager, me, 'security')
    await assertAnnouncementVisible(assert, manager, me, 'product news')
    // The choice is the owner's in its tenant, as every preference.
    await assertAnnouncementVisible(assert, manager, meInA, 'product')
    await assertAnnouncementVisible(assert, manager, other, 'product')

    await manager.setPreferences(me, { preferences: { product: { inbox: true } } })
    await assertAnnouncementVisible(assert, manager, me, 'product')
  })

  test('reads the preferences once per scope, and not at all without a category', async ({
    assert,
  }) => {
    const { manager, publish, sqlOf } = await setup()
    await publish('plain')
    const plain = await sqlOf(() => manager.announcements.scopeFor(me))
    assert.lengthOf(plain, 1)
    await manager.announcements.publish(InboxMessage.make('a').category('product'))
    await manager.announcements.publish(InboxMessage.make('b').category('product'))
    await manager.announcements.publish(InboxMessage.make('c').category('security'))
    const withCategories = await sqlOf(() => manager.announcements.scopeFor(me))
    assert.lengthOf(withCategories, 2)
    assert.include(withCategories[1], 'inbox_preferences')
  })

  test('removed for the person (dismissed_at) hides it for them only', async ({ assert }) => {
    const { manager, publish, setState } = await setup()
    const announcement = await publish('removed')
    await setState(announcement.id, me, { dismissed_at: new Date(T0) })
    await assertAnnouncementHidden(assert, manager, me, 'removed')
    await assertAnnouncementVisible(assert, manager, other, 'removed')
  })

  test('without a live announcement, scopeFor reads once and answers null', async ({ assert }) => {
    const { manager, publish, sqlOf, setNow } = await setup()
    const none = await sqlOf(async () => {
      assert.isNull(await manager.announcements.scopeFor(me))
    })
    assert.lengthOf(none, 1)
    await publish('ends', { expiresAt: new Date(T0 + 1000) })
    await publish('in A', { tenantId: 'org-a' })
    setNow(T0 + 1000)
    const expired = await sqlOf(async () => {
      assert.isNull(await manager.announcements.scopeFor(me))
    })
    assert.lengthOf(expired, 1)
    assert.isNotNull(await manager.announcements.scopeFor(meInA))
  })

  test('findVisible answers an announcement the person sees, with their state, else null', async ({
    assert,
  }) => {
    const { manager, publish, setState } = await setup()
    roles.set('1', ['admin'])
    const visible = await publish('visible')
    const admins = await publish('admins', { audience: ['role', 'admin'] })
    await setState(visible.id, me, { seen_at: new Date(T0) })
    const scope = await manager.announcements.scopeFor(me)
    const found = await manager.announcements.findVisible(me, visible.id, scope)
    assert.equal(found!.id, visible.id)
    assert.equal(found!.type, 'announcement')
    assert.equal(found!.data.title, 'visible')
    assert.equal(found!.seenAt!.getTime(), T0)
    assert.isNull(found!.readAt)
    assert.equal(found!.createdAt.getTime(), T0)
    assert.isNull(await manager.announcements.findVisible(me, 'missing', scope))
    const otherScope = await manager.announcements.scopeFor(other)
    assert.isNull(await manager.announcements.findVisible(other, admins.id, otherScope))
    assert.isNull(await manager.announcements.findVisible(me, visible.id, null))
  })

  test('with announcements off, scopeFor answers null without a query', async ({ assert }) => {
    const { manager, sqlOf } = await setup({})
    const queries = await sqlOf(async () => {
      assert.isNull(await manager.announcements.scopeFor(me))
      assert.isNull(await manager.announcements.findVisible(me, 'x', null))
    })
    assert.lengthOf(queries, 0)
  })
})

// Task 1 review I-2: MySQL's default collation ignores case, accents (and
// trailing spaces with PAD SPACE): the audience, the tenant and the key are
// compared exactly there too, so an announcement never reaches a look-alike.
test.group('announcements | exact strings on every database', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('an audience parameter differing by case, accent or a trailing space is another audience', async ({
    assert,
  }) => {
    const { manager, publish } = await setup()
    const slugs = ['abc', 'AbC', 'cafe', 'café', 'x', 'x ']
    slugs.forEach((slug, i) => teams.set(String(i + 1), slug))
    for (const slug of slugs) await publish(`for ${slug}`, { audience: ['team', slug] })
    for (const [i, slug] of slugs.entries()) {
      const who: NotifiableRef = { type: 'users', id: String(i + 1), tenantId: null }
      const rows = await manager.announcements.visibleTo(who)
      const seen = rows.map((row) => row.data.title)
      assert.deepEqual(seen, [`for ${slug}`], `team "${slug}"`)
    }
  })

  test('a tenant differing by case or accent is another tenant', async ({ assert }) => {
    const { manager, publish } = await setup()
    await publish('for acme', { tenantId: 'acme' })
    await publish('for orgé', { tenantId: 'orgé' })
    for (const tenantId of ['Acme', 'ACME', 'orge', 'Orgé']) {
      const seen = await manager.announcements.visibleTo({ type: 'users', id: '1', tenantId })
      assert.deepEqual(seen, [], tenantId)
    }
    const own = await manager.announcements.visibleTo({ type: 'users', id: '1', tenantId: 'acme' })
    assert.deepEqual(
      own.map((row) => row.data.title),
      ['for acme']
    )
  })

  test('a key differing by case is another key', async ({ assert }) => {
    const { publish } = await setup()
    const lower = await publish('lower', { key: 'promo' })
    const upper = await publish('upper', { key: 'Promo' })
    assert.notEqual(upper.id, lower.id)
    assert.equal(upper.data.title, 'upper')
  })
})

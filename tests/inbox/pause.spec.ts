import { test } from '@japa/runner'

import { errors } from '../../index.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import { MARK_CRITICAL } from '../../src/inbox/internal.js'
import type {
  InboxBroadcaster,
  InboxConfig,
  InboxPaused,
  InboxResumed,
  NotifiableRef,
} from '../../src/types.js'
import type { InboxChange, InboxCounts } from '../../src/wire.js'
import { setupApp, teardownApp } from '../helpers.js'
import { closeHoldApps, HOLD, holdApp, InvoicePaid, member } from '../digests/hold_app.js'

/**
 * The pause on the server, after the reference's `REF/tests/PauseTest.php`
 * (the tests without digests: :140, :153, :204, :385, :408, :443, :460,
 * :479). Unlike the reference:
 *
 * - the pause quiets everything but locked categories and critical
 *   messages, mentions included, with or without preferences (decision 9);
 * - the mail and other channels still go out without digests (decision 8
 *   of Stage 4, decision 3 of Stage 6); with digests, `withInboxRules()`
 *   holds them until the pause ends (see "Pause | mail" below);
 * - a pause ends at most 366 days ahead (decision 15);
 * - the pause is the person's: it lives on the owner's `('*', '*')` row of
 *   tenant `''` and holds in every tenant (decision 2).
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const sophie: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const meInOrg: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-9' }
const meInOtherOrg: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-3' }

const HOUR = 3_600_000
const DAY = 24 * HOUR

const PAUSE: InboxConfig = {
  categories: {
    comments: { label: 'Comments' },
    security: { label: 'Security', locked: true },
  },
  pause: {},
}

type Arrived = { id: string; replaces?: string; quiet?: true; counts: InboxCounts }
type Changed = { change: InboxChange; counts: InboxCounts; exceptUid?: string }

async function setup(inbox: InboxConfig = PAUSE) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  const emitter = await app.container.make('emitter')

  const arrived: Arrived[] = []
  const changed: Changed[] = []
  const broadcaster: InboxBroadcaster = {
    arrived: (_target, payload) => {
      arrived.push({
        id: payload.id,
        ...(payload.replaces ? { replaces: payload.replaces } : {}),
        ...(payload.quiet ? { quiet: payload.quiet } : {}),
        counts: payload.counts,
      })
    },
    changed: (_target, payload, exceptUid) => {
      changed.push({ change: payload.change, counts: payload.counts, exceptUid })
    },
  }
  manager.setBroadcaster(broadcaster)

  const paused: InboxPaused[] = []
  const resumed: InboxResumed[] = []
  emitter.on('inbox:paused', (event) => {
    paused.push(event)
  })
  emitter.on('inbox:resumed', (event) => {
    resumed.push(event)
  })

  /** The `('*', '*')` rows of an owner, every tenant. */
  async function settingsRows(target: NotifiableRef = me) {
    return db
      .from('inbox_preferences')
      .where({ notifiable_type: target.type, notifiable_id: target.id })
      .where({ category: '*', channel: '*' })
      .select('tenant_id', 'enabled', 'settings')
  }

  /** The stored settings of the owner, parsed (drivers hand JSON back either way). */
  async function settings(target: NotifiableRef = me) {
    const rows = await settingsRows(target)
    if (rows.length === 0) return undefined
    const raw = rows[0].settings
    return typeof raw === 'string' ? JSON.parse(raw) : raw
  }

  /** One stored setting of the owner. */
  async function settingOf(key: string, target: NotifiableRef = me) {
    const stored = await settings(target)
    return stored?.[key]
  }

  /** Stores the settings row by hand, as another writer would. */
  async function writeSettings(target: NotifiableRef, value: Record<string, unknown>) {
    const now = sqlDateTime(db.connection(), new Date())
    await db.table('inbox_preferences').insert({
      notifiable_type: target.type,
      notifiable_id: target.id,
      tenant_id: '',
      category: '*',
      channel: '*',
      enabled: null,
      settings: JSON.stringify(value),
      created_at: now,
      updated_at: now,
    })
  }

  /** Whether the stored row of `id` is quiet. */
  async function quietRow(id: string) {
    const row = await db.from('inbox_notifications').where('id', id).select('quiet').first()
    return Boolean(row.quiet)
  }

  const logged: unknown[][] = []
  const logger = await app.container.make('logger')
  logger.error = ((...args: unknown[]) => {
    logged.push(args)
  }) as typeof logger.error

  return {
    app,
    db,
    manager,
    emitter,
    arrived,
    changed,
    paused,
    resumed,
    settings,
    settingsRows,
    settingOf,
    writeSettings,
    quietRow,
    logged,
  }
}

/** The end of a pause as ISO, or null. */
async function endOf(read: Promise<Date | null>) {
  const until = await read
  return until ? until.toISOString() : null
}

/** A time `offset` ms from now. */
const from = (offset: number) => new Date(Date.now() + offset)

const comment = (title = 'Sophie commented') =>
  InboxMessage.make(title).type('comment').category('comments')

test.group('Pause | pausing and resuming', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if a pause is not stored, not read back, or not ended by resume.
  test('pauses, reads the end back, and resumes', async ({ assert }) => {
    const { manager } = await setup()
    assert.isNull(await manager.pausedUntil(me))

    const until = from(HOUR)
    await manager.pause(me, until)
    assert.equal(await endOf(manager.pausedUntil(me)), until.toISOString())

    assert.isTrue(await manager.resume(me))
    assert.isNull(await manager.pausedUntil(me))
    assert.isFalse(await manager.resume(me))
  })

  // Fails if a time that is not ahead, or past the cap, is saved (REF :385).
  test('refuses a time that is not in the future or more than 366 days ahead', async ({
    assert,
  }) => {
    const { manager, paused, settingsRows } = await setup()
    for (const until of [new Date(), from(-60_000), from(367 * DAY), new Date(Number.NaN)]) {
      try {
        await manager.pause(me, until)
        assert.fail(`paused until ${until.getTime()}`)
      } catch (error) {
        assert.instanceOf(error, errors.E_INBOX_INVALID_PAUSE)
        assert.equal((error as { code: string }).code, 'E_INBOX_INVALID_PAUSE')
      }
    }
    assert.lengthOf(await settingsRows(), 0)
    assert.deepEqual(paused, [])

    // The cap itself is allowed.
    await manager.pause(me, from(366 * DAY - 60_000))
    assert.isNotNull(await manager.pausedUntil(me))
  })

  // Fails if the end is stored in the zone of the date given, or in another
  // shape than ISO in UTC, or on another row than ('*', '*') of tenant ''
  // (REF :408).
  test("stores the end in UTC on the owner's settings row, in no tenant", async ({ assert }) => {
    const { manager, settings, settingsRows } = await setup()
    const soon = from(2 * HOUR)
    await manager.pause(meInOrg, soon)
    const { paused_until: stored } = await settings()
    assert.equal(stored, soon.toISOString())
    assert.match(stored, /Z$/)
    const rows = await settingsRows()
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].tenant_id, '')
    assert.isNull(rows[0].enabled)

    await manager.resume(meInOrg)
    assert.deepEqual(await settings(), { paused_until: null })
  })

  // Fails if a pause overwrites the other settings of the row (REF :408, :422).
  test('keeps the other settings of the owner', async ({ assert }) => {
    const { manager, settings, writeSettings } = await setup()
    await writeSettings(me, { timezone: 'America/New_York' })
    const until = from(HOUR)
    await manager.pause(me, until)
    assert.deepEqual(await settings(), {
      timezone: 'America/New_York',
      paused_until: until.toISOString(),
    })
    await manager.resume(me)
    assert.deepEqual(await settings(), { timezone: 'America/New_York', paused_until: null })
  })

  // Fails if an ended pause still reads as one (REF :204, decision 16).
  test('a pause whose end has come reads as no pause', async ({ assert }) => {
    const { manager, writeSettings } = await setup()
    await writeSettings(me, { paused_until: from(-1000).toISOString() })
    assert.isNull(await manager.pausedUntil(me))
    assert.isFalse(await manager.resume(me))
  })

  // Fails if the pause is per tenant, or reaches another owner (decision 2).
  test('holds in every tenant of the owner and for no one else', async ({ assert }) => {
    const { manager } = await setup()
    const until = from(HOUR)
    await manager.pause(meInOrg, until)
    for (const target of [me, meInOrg, meInOtherOrg]) {
      assert.equal(await endOf(manager.pausedUntil(target)), until.toISOString())
    }
    assert.isNull(await manager.pausedUntil(sophie))
    assert.isNull(await manager.pausedUntil({ type: 'admins', id: '1', tenantId: null }))

    assert.isTrue(await manager.resume(meInOtherOrg))
    assert.isNull(await manager.pausedUntil(meInOrg))
  })

  // Fails if pausing needs the config, or the config off still reads it (REF :443).
  test('saves a pause while pausing is off, and ignores it', async ({ assert }) => {
    const { manager, settings, arrived } = await setup({ ...PAUSE, pause: false })
    const until = from(HOUR)
    await manager.pause(me, until)
    assert.deepEqual(await settings(), { paused_until: until.toISOString() })
    assert.isNull(await manager.pausedUntil(me))

    await manager.store(me, comment())
    assert.notProperty(arrived[0], 'quiet')
    assert.notProperty(await manager.counts(me), 'pausedUntil')
    assert.isTrue(await manager.resume(me))
  })

  // Fails if two pauses at once fail, deadlock (MySQL) or leave two rows.
  test('two simultaneous pauses keep one row with one of their ends', async ({ assert }) => {
    const { manager, settingsRows, settingOf } = await setup()
    const ends = [1, 2, 3, 4, 5, 6].map((n) => from(n * HOUR))
    const results = await Promise.allSettled(ends.map((until) => manager.pause(me, until)))
    assert.deepEqual(
      results.map((r) => r.status),
      Array(6).fill('fulfilled')
    )
    assert.lengthOf(await settingsRows(), 1)
    assert.include(
      ends.map((e) => e.toISOString()),
      await settingOf('paused_until')
    )
  })

  // Fails if concurrent pauses and resumes on a row with other settings lose them.
  test('simultaneous pauses and resumes keep the other settings', async ({ assert }) => {
    const { manager, settingOf, writeSettings, settingsRows } = await setup()
    await writeSettings(me, { timezone: 'Europe/Amsterdam' })
    const results = await Promise.allSettled(
      [1, 2, 3, 4, 5, 6].map((n) =>
        n % 2 === 0 ? manager.resume(me) : manager.pause(me, from(n * HOUR))
      )
    )
    assert.deepEqual(
      results.map((r) => r.status),
      Array(6).fill('fulfilled')
    )
    assert.lengthOf(await settingsRows(), 1)
    assert.equal(await settingOf('timezone'), 'Europe/Amsterdam')
  })
})

test.group('Pause | events and announcements', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if an event is missing, repeated, or carries the wrong end (REF :460).
  test('inbox:paused on a pause or a new end, inbox:resumed on a resume', async ({ assert }) => {
    const { manager, paused, resumed } = await setup()
    const until = from(HOUR)
    await manager.pause(meInOrg, until)
    // The same end again changes nothing.
    await manager.pause(meInOrg, new Date(until.getTime()))
    const later = from(2 * HOUR)
    await manager.pause(meInOrg, later)
    await manager.resume(meInOrg)

    assert.deepEqual(paused, [
      { target: meInOrg, until },
      { target: meInOrg, until: later },
    ])
    assert.deepEqual(resumed, [{ target: meInOrg }])
  })

  // Fails if a resume without an active pause is reported (REF :479).
  test('no inbox:resumed without an active pause', async ({ assert }) => {
    const { manager, resumed, writeSettings } = await setup()
    await manager.resume(me)
    await writeSettings(me, { paused_until: from(-1000).toISOString() })
    assert.isFalse(await manager.resume(me))
    assert.deepEqual(resumed, [])
  })

  // Fails if a listener runs before the pause is visible to others.
  test('the events are sent once the write is committed', async ({ assert }) => {
    const { manager, emitter, db } = await setup()
    const seen: unknown[] = []
    const read = async () => {
      const row = await db
        .from('inbox_preferences')
        .where({ notifiable_id: '1', category: '*', channel: '*' })
        .select('settings')
        .first()
      const value = typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings
      seen.push(value.paused_until)
    }
    emitter.on('inbox:paused', read)
    emitter.on('inbox:resumed', read)
    const until = from(HOUR)
    await manager.pause(me, until)
    await manager.resume(me)
    assert.deepEqual(seen, [until.toISOString(), null])
  })

  // Fails if a listener that throws turns a saved pause into a failure, or is not logged.
  test('a failing listener does not fail the pause and is logged', async ({ assert }) => {
    const { manager, emitter, logged } = await setup()
    const failure = new Error('listener failed')
    emitter.on('inbox:paused', () => {
      throw failure
    })
    emitter.on('inbox:resumed', () => {
      throw failure
    })
    await manager.pause(me, from(HOUR))
    assert.isNotNull(await manager.pausedUntil(me))
    assert.isTrue(await manager.resume(me))
    assert.lengthOf(logged, 2)
    assert.strictEqual((logged[0][0] as { err?: unknown }).err, failure)
    assert.match(String(logged[0][1]), /inbox:paused/)
    assert.match(String(logged[1][1]), /inbox:resumed/)
  })

  // Fails if the other tabs are not told, are told twice, or get counts
  // without the new end.
  test('announces a pause and a resume to the other tabs of the owner', async ({ assert }) => {
    const { manager, changed } = await setup()
    const until = from(HOUR)
    await manager.pause(meInOrg, until, 'uid-1')
    await manager.pause(meInOrg, until, 'uid-1')
    await manager.resume(meInOrg)
    await manager.resume(meInOrg)

    assert.deepEqual(
      changed.map(({ change, exceptUid }) => ({ change, exceptUid })),
      [
        { change: { action: 'pause', ids: [] }, exceptUid: 'uid-1' },
        { change: { action: 'resume', ids: [] }, exceptUid: undefined },
      ]
    )
    assert.equal(changed[0].counts.pausedUntil, until.toISOString())
    assert.isNull(changed[1].counts.pausedUntil)
  })
})

test.group('Pause | arrivals', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if a paused arrival is dropped, not counted, or announced with
  // sound (REF :153).
  test('an arrival during a pause is stored, counted and announced quietly', async ({ assert }) => {
    const { manager, arrived, quietRow } = await setup()
    await manager.pause(me, from(HOUR))
    const row = await manager.store(me, comment())
    assert.isNotNull(row)
    assert.isTrue(row!.quiet)
    assert.isTrue(await quietRow(row!.id))
    const counts = await manager.counts(me)
    assert.equal(counts.unread, 1)
    assert.deepEqual(
      arrived.map(({ id, quiet }) => ({ id, quiet })),
      [{ id: row!.id, quiet: true }]
    )

    await manager.resume(me)
    const after = await manager.store(me, comment())
    assert.isFalse(await quietRow(after!.id))
    assert.notProperty(arrived[1], 'quiet')
  })

  // Fails if the pause quiets a locked category or a critical message (REF :140, decision 9).
  test('a locked category and a critical message arrive with sound', async ({ assert }) => {
    const { manager, arrived, quietRow } = await setup()
    await manager.pause(me, from(HOUR))
    const locked = await manager.store(
      me,
      InboxMessage.make('New sign-in').type('signin').category('security')
    )
    const critical = await manager.store(
      me,
      InboxMessage.make('Password reset').type('reset')[MARK_CRITICAL]()
    )
    assert.isFalse(await quietRow(locked!.id))
    assert.isFalse(await quietRow(critical!.id))
    assert.notProperty(arrived[0], 'quiet')
    assert.notProperty(arrived[1], 'quiet')
  })

  // Fails if a mention goes through the pause (decision 9).
  test('a mention arrives quietly', async ({ assert }) => {
    const { manager, arrived, quietRow } = await setup()
    await manager.pause(me, from(HOUR))
    const row = await manager.store(me, comment('Sophie mentioned you').mention())
    assert.isTrue(await quietRow(row!.id))
    assert.equal(arrived[0].quiet, true)
  })

  // Fails if a message with no category, or with no categories configured,
  // goes through the pause (decision 9: the pause works on its own).
  test('a message without a category arrives quietly, with no categories configured', async ({
    assert,
  }) => {
    const { manager, arrived } = await setup({ pause: {} })
    await manager.pause(me, from(HOUR))
    await manager.store(me, InboxMessage.make('Hello').type('hello'))
    assert.equal(arrived[0].quiet, true)
  })

  // Fails if a path (once, key, collapse) writes or announces with sound.
  test('every store path is quiet during a pause', async ({ assert }) => {
    const { manager, arrived, quietRow } = await setup()
    await manager.pause(me, from(HOUR))
    const once = await manager.store(me, comment('Once').once('o'))
    const keyed = await manager.store(me, comment('Key').key('k'))
    const replaced = await manager.store(me, comment('Key 2').key('k'))
    const collapsing = (actor: string) =>
      comment('{actors} commented').group('issue:42').actor({ name: actor }).collapse(10)
    const window = await manager.store(me, collapsing('Sophie'))
    const joined = await manager.store(me, collapsing('Maria'))

    // The keyed row and the window moved under new ids: the replaced and joined ones.
    for (const row of [once, replaced, joined]) {
      assert.isTrue(await quietRow(row!.id), `row ${row!.id}`)
    }
    assert.notEqual(keyed!.id, replaced!.id)
    assert.notEqual(window!.id, joined!.id)
    assert.deepEqual(
      arrived.map(({ quiet }) => quiet),
      [true, true, true, true, true]
    )
  })

  // Fails if the pause of one tenant does not quiet the others, or reaches another owner.
  test('quiets the owner in every tenant, and no one else', async ({ assert }) => {
    const { manager, arrived } = await setup()
    await manager.pause(meInOrg, from(HOUR))
    await manager.store(me, comment())
    await manager.store(meInOtherOrg, comment())
    await manager.store(sophie, comment())
    assert.deepEqual(
      arrived.map(({ quiet }) => quiet ?? false),
      [true, true, false]
    )
  })

  // Fails if an ended pause still quiets (REF :204).
  test('an ended pause does not quiet', async ({ assert }) => {
    const { manager, arrived, writeSettings } = await setup()
    await writeSettings(me, { paused_until: from(-1000).toISOString() })
    await manager.store(me, comment())
    assert.notProperty(arrived[0], 'quiet')
  })

  // Fails if the after-commit branch announces with sound, or reads the
  // pause outside the caller's transaction (SQLite's one connection).
  test("in the caller's transaction it is quiet once committed", async ({ assert }) => {
    const { db, manager, arrived, quietRow } = await setup()
    await manager.pause(me, from(HOUR))
    let id = ''
    await db.transaction(async (trx) => {
      const row = await manager.store(me, comment().useTransaction(trx))
      id = row!.id
      assert.deepEqual(arrived, [])
    })
    assert.isTrue(await quietRow(id))
    assert.deepEqual(
      arrived.map(({ quiet }) => quiet),
      [true]
    )
  })

  // Fails if a failed read of the pause cancels the send, aborts the
  // caller's transaction (Postgres), or is not logged.
  test("a failed read of the pause stores with sound, keeps the caller's transaction and logs", async ({
    assert,
  }) => {
    const { db, manager, logged, quietRow } = await setup()
    await manager.pause(me, from(HOUR))
    const table = manager.config.preferencesTable
    manager.config.preferencesTable = 'inbox_preferences_missing'
    const ids: string[] = []
    try {
      ids.push((await manager.store(me, comment('Outside')))!.id)
      await db.transaction(async (trx) => {
        const row = await manager.store(me, comment('Inside').useTransaction(trx))
        assert.isNotNull(row)
        ids.push(row!.id)
        const found = await trx.from('inbox_notifications').count('* as n').first()
        assert.equal(Number(found.n), 2)
      })
    } finally {
      manager.config.preferencesTable = table
    }
    // Stored with sound. (Their announcements read the counts, which read
    // the pause from the same missing table: that read fails as any counts
    // read would, and is reported by the broadcast path.)
    assert.isFalse(await quietRow(ids[0]))
    assert.isFalse(await quietRow(ids[1]))
    const reads = logged.filter((entry) =>
      /reading the pause or the notification hours failed/.test(String(entry[1]))
    )
    assert.lengthOf(reads, 2)
  })

  // Fails if pausing reads anything on a send while pausing is off.
  test('with pausing off a send reads no pause', async ({ assert }) => {
    const { db, manager } = await setup({ ...PAUSE, pause: false })
    await manager.pause(me, from(HOUR))
    const queries: string[] = []
    const listener = (query: { sql: string }) => queries.push(query.sql)
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    try {
      await manager.store(me, comment())
    } finally {
      knex.off('query', listener)
    }
    assert.isFalse(queries.some((sql) => sql.includes('inbox_preferences')))
  })

  // Fails if a locked or critical send reads the pause it ignores anyway.
  test('a locked or critical send does not read the pause', async ({ assert }) => {
    const { db, manager } = await setup()
    await manager.pause(me, from(HOUR))
    const queries: string[] = []
    const listener = (query: { sql: string }) => queries.push(query.sql)
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    try {
      await manager.store(me, InboxMessage.make('Sign-in').type('signin').category('security'))
      await manager.store(me, InboxMessage.make('Reset').type('reset')[MARK_CRITICAL]())
    } finally {
      knex.off('query', listener)
    }
    // The counts of the announcements read the pause; the sends do not.
    const reads = queries.filter((sql) => sql.includes('inbox_preferences'))
    assert.lengthOf(reads, 2)
  })
})

test.group('Pause | fail open in a nested transaction', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if the pause read of the counts that announce an arrival, made
  // inside the caller's nested transaction (a savepoint), aborts the
  // caller's transaction when it fails (Postgres): its own write and the
  // notification would roll back.
  test("a failed pause read in the announcement's counts keeps the caller's transaction", async ({
    assert,
  }) => {
    const { db, manager, logged } = await setup()
    await manager.pause(me, from(HOUR))
    const table = manager.config.preferencesTable
    manager.config.preferencesTable = 'inbox_preferences_missing'
    try {
      await db.transaction(async (outer) => {
        await manager.store(me, comment('Outer').useTransaction(outer))
        await outer.transaction(async (inner) => {
          const row = await manager.store(me, comment('Inner').useTransaction(inner))
          assert.isNotNull(row)
        })
        // Still usable after the savepoint was released.
        const found = await outer.from('inbox_notifications').count('* as n').first()
        assert.equal(Number(found.n), 2)
      })
    } finally {
      manager.config.preferencesTable = table
    }
    const rows = await db.from('inbox_notifications').select('id')
    assert.lengthOf(rows, 2)
    assert.isAtLeast(logged.length, 1)
  })
})

test.group('Pause | snoozes that wake', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  /** Stores a message and snoozes it until a moment ago: due on the next read. */
  async function due(
    manager: Awaited<ReturnType<typeof setup>>['manager'],
    target: NotifiableRef,
    message = comment()
  ) {
    const row = await manager.store(target, message)
    await manager.snooze(target, [row!.id], from(-30_000))
    return row!.id
  }

  // Fails if a snooze that ends during a pause comes back with toast and
  // sound, or is not counted, on top and unread like any wake.
  test('a wake during a pause arrives quietly, counted, on top and unread', async ({ assert }) => {
    const { manager, arrived, quietRow } = await setup()
    const old = await due(manager, me)
    await manager.store(me, comment('Newer'))
    await manager.mark(me, [old], 'read')
    await manager.pause(me, from(HOUR))
    arrived.length = 0

    const counts = await manager.counts(me)
    assert.lengthOf(arrived, 1)
    assert.equal(arrived[0].replaces, old)
    assert.equal(arrived[0].quiet, true)
    const { rows } = await manager.list(me)
    assert.equal(rows[0].id, arrived[0].id)
    assert.isNull(rows[0].readAt)
    assert.equal(counts.unread, 2)
    assert.isTrue(await quietRow(arrived[0].id))
  })

  // Fails if a woken item of a locked category is quieted by the pause.
  test('a wake of a locked category during a pause arrives with sound', async ({ assert }) => {
    const { manager, arrived } = await setup()
    await due(manager, me, InboxMessage.make('New sign-in').type('signin').category('security'))
    await manager.pause(me, from(HOUR))
    arrived.length = 0
    await manager.counts(me)
    assert.lengthOf(arrived, 1)
    assert.notProperty(arrived[0], 'quiet')
  })

  // Fails if a pause whose end has come still quiets a wake.
  test('a wake after the pause ended arrives with sound', async ({ assert }) => {
    const { manager, arrived, writeSettings } = await setup()
    await due(manager, me)
    await writeSettings(me, { paused_until: from(-1000).toISOString() })
    arrived.length = 0
    await manager.wake(me)
    assert.lengthOf(arrived, 1)
    assert.notProperty(arrived[0], 'quiet')
  })

  // Fails if a row stored quietly keeps its quiet mark when it wakes with
  // sound: a wake brings the row back to the top as an arrival, like a
  // key() replacement or a collapse, and writes `quiet` either way.
  test('a wake with sound clears the quiet mark of a row stored quietly', async ({ assert }) => {
    const { manager, arrived, quietRow } = await setup()
    // Stored during a pause, so quiet; it wakes after the pause ended.
    await manager.pause(me, from(HOUR))
    const old = await due(manager, me)
    assert.isTrue(await quietRow(old))
    await manager.resume(me)
    arrived.length = 0
    await manager.wake(me)
    assert.lengthOf(arrived, 1)
    assert.notProperty(arrived[0], 'quiet')
    assert.isFalse(await quietRow(arrived[0].id))
  })

  // Fails if a locked category's wake during a pause keeps the quiet mark
  // of a row the message's own quiet() stored quietly.
  test('a wake of a locked category during a pause clears the quiet mark', async ({ assert }) => {
    const { manager, arrived, quietRow } = await setup()
    const old = await due(
      manager,
      me,
      InboxMessage.make('New sign-in').type('signin').category('security').quiet()
    )
    assert.isTrue(await quietRow(old))
    await manager.pause(me, from(HOUR))
    arrived.length = 0
    await manager.counts(me)
    assert.lengthOf(arrived, 1)
    assert.isFalse(await quietRow(arrived[0].id))
  })

  // Fails if wakeAll() ignores the pause, quiets an owner who is not
  // paused, or reads the pause once per row instead of once per owner.
  test("wakeAll() follows each owner's pause, reading it once per owner", async ({ assert }) => {
    const { db, manager } = await setup()
    for (const target of [me, me, meInOrg, sophie, sophie]) await due(manager, target)
    await manager.pause(me, from(HOUR))
    // No announcements: only the wake's own reads of the pause are left.
    manager.setBroadcaster(null)

    const queries: string[] = []
    const listener = (query: { sql: string }) => queries.push(query.sql)
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    try {
      assert.equal(await manager.wakeAll(), 5)
    } finally {
      knex.off('query', listener)
    }
    // One per person: me (in both tenants) and sophie.
    assert.lengthOf(
      queries.filter((sql) => sql.includes('inbox_preferences')),
      2
    )
    const rows = await db.from('inbox_notifications').select('notifiable_id', 'quiet')
    assert.lengthOf(rows, 5)
    for (const row of rows) {
      assert.equal(Boolean(row.quiet), row.notifiable_id === '1', JSON.stringify(row))
    }
  })
})

test.group('Pause | locked without preferences', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if `locked` needs a `preferences` block: a pause-only app's
  // locked category goes through a mute and arrives with sound (decision 9).
  test('a locked category of a pause-only config passes a mute and the pause', async ({
    assert,
  }) => {
    const { manager, arrived, quietRow } = await setup()
    assert.isNull(manager.config.preferences)
    assert.isTrue(manager.config.categories.security.locked)
    await manager.mute(me, 'thread:1')
    await manager.pause(me, from(HOUR))
    const row = await manager.store(
      me,
      InboxMessage.make('New sign-in').type('signin').category('security').group('thread:1')
    )
    assert.isNotNull(row)
    assert.isFalse(await quietRow(row!.id))
    assert.notProperty(arrived[0], 'quiet')
  })
})

test.group('Pause | mail', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if a paused person's mail goes out while digests are on, or does
  // not wait for the hours once the pause is over (REF PauseTest.php:67-218,
  // Review Focus 5); or if it is held while digests are off (decision 3).
  test('with digests the mail waits for the end of the pause and the hours; without, it goes out', async ({
    assert,
  }) => {
    const on = await holdApp()
    await on.hoursOn()
    await on.pauseUntil('2027-01-13T22:30:00Z')
    await on.facteur.notification(InvoicePaid).params({ category: 'product' }).to(member).send()
    assert.lengthOf(on.mail.sent, 0)
    const [held] = await on.items()
    assert.include(held, { sendAt: '2027-01-14T07:00:00.000Z' })
    const [quietRow] = await on.rows()
    assert.isTrue(quietRow.quiet)

    const off = await holdApp({ ...HOLD, digests: false })
    await off.pauseUntil('2027-01-13T22:30:00Z')
    await off.facteur.notification(InvoicePaid).params({ category: 'product' }).to(member).send()
    assert.lengthOf(off.mail.sent, 1)
    assert.lengthOf(await off.items(), 0)
    const [sent] = await off.rows()
    assert.isTrue(sent.quiet)
  })
})

// Task 7 review I-1: the pause follows the manager's clock (`testing.setClock`),
// as the held items and the reschedule do. Fails if pause(), resume() or
// pausedUntil() read the real clock: here the real clock is moved years
// before the manager's. Before, not after: `v7()` never goes back from the
// latest time it saw, so a real clock faked ahead would stamp every later
// id of the run in that future (Task 2 review m-9).
test.group('Pause | the manager clock', (group) => {
  group.each.teardown(closeHoldApps)

  test('pause, pausedUntil and resume judge "now" by the manager clock', async ({ assert }) => {
    const app = await holdApp(HOLD)
    const realNow = Date.now
    // The manager's clock stays at 2027-01-13 10:00 (the hold app's).
    Date.now = () => Date.parse('2020-06-01T00:00:00Z')
    try {
      await app.manager.pause(me, new Date('2027-01-13T12:00:00Z'))
      assert.deepEqual(await app.manager.pausedUntil(me), new Date('2027-01-13T12:00:00Z'))
      assert.isTrue(await app.manager.resume(me))
      await assert.rejects(
        () => app.manager.pause(me, new Date('2027-01-13T09:00:00Z')),
        /must be in the future/
      )
      app.setNow('2027-01-13T13:00:00Z')
      await app.manager.pause(me, new Date('2027-01-13T13:30:00Z'))
      app.setNow('2027-01-13T14:00:00Z')
      // The pause ended on the manager's clock: nothing was running.
      assert.isNull(await app.manager.pausedUntil(me))
      assert.isFalse(await app.manager.resume(me))
    } finally {
      Date.now = realNow
    }
  })

  // The same for a snooze's bounds (a test snoozing to a fixed date of the
  // manager's clock must not expire with the real date).
  test('snooze judges its bounds by the manager clock', async ({ assert }) => {
    const app = await holdApp(HOLD)
    const row = await app.manager.store(me, InboxMessage.make('Snoozed').type('note'))
    const realNow = Date.now
    Date.now = () => Date.parse('2020-06-01T00:00:00Z')
    try {
      assert.deepEqual(await app.manager.snooze(me, [row!.id], new Date('2027-01-20T08:00:00Z')), [
        row!.id,
      ])
      await assert.rejects(
        () => app.manager.snooze(me, [row!.id], new Date('2027-01-13T09:00:00Z')),
        /in the past/
      )
    } finally {
      Date.now = realNow
    }
  })
})

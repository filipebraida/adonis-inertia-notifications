import { readFile, rm, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import { compile } from 'tempura'

import { stubsRoot } from '../../stubs/main.js'
import { parseSqlDateTime, sqlDateTime } from '../../src/inbox/inbox_query.js'
import { InboxDigestItem } from '../../src/digests/models/inbox_digest_item.js'
import { InboxAnnouncement } from '../../src/announcements/models/inbox_announcement.js'
import { BASE_URL, DIALECT, scratchDir, setupApp, teardownApp } from '../helpers.js'

type Db = Awaited<ReturnType<typeof setupApp>>['db']

const TABLES = [
  'inbox_notifications',
  'inbox_mutes',
  'inbox_preferences',
  'inbox_push_subscriptions',
  'inbox_digest_items',
  'inbox_announcements',
  'inbox_announcement_states',
]

/** The body of a migration stub as `make` publishes it, without its export header. */
async function renderStub(name: string): Promise<string> {
  const source = await readFile(join(stubsRoot, `make/migration/${name}.stub`), 'utf8')
  const data = {
    app: { makePath: (...parts: string[]) => parts.join('/') },
    folder: 'database/migrations',
    time: 1700000000000,
    exports: () => '',
  }
  return `${compile(source, { props: Object.keys(data) })(data).trim()}\n`
}

/** The scratch directories written so far, removed by the group's teardown. */
const scratch: URL[] = []

/**
 * Writes migrations into a scratch directory of its own under tests/tmp (see
 * `scratchDir`) and returns its path relative to the app root.
 */
async function migrationsDir(name: string, files: Record<string, string>): Promise<string> {
  const dir = await scratchDir(name)
  scratch.push(dir)
  for (const [file, contents] of Object.entries(files)) {
    await writeFile(new URL(file, dir), contents)
  }
  return relative(fileURLToPath(BASE_URL), fileURLToPath(dir))
}

/** better-sqlite3 answers rows, pg `{ rows }` and mysql2 `[rows, fields]`. */
function rowsOf(result: any): Record<string, any>[] {
  if (Array.isArray(result)) return Array.isArray(result[0]) ? result[0] : result
  return result.rows
}

const byName = <T extends { name: string }>(list: T[]) =>
  [...list].sort((a, b) => a.name.localeCompare(b.name))

/**
 * What the database itself says about a table: every column (type,
 * nullability, default) and every index (unique or not, columns in order).
 * Sorted by name, since `ALTER TABLE ADD COLUMN` appends where a create puts
 * the column elsewhere, and column order changes nothing.
 */
async function describeTable(db: Db, table: string) {
  const raw = async (sql: string, bindings: unknown[] = []) =>
    rowsOf(await db.rawQuery(sql, bindings as any[]))

  if (DIALECT === 'sqlite') {
    const info = await raw(`pragma table_info(${table})`)
    const columns = info.map((c) => ({
      name: c.name,
      type: c.type,
      nullable: c.notnull === 0,
      default: c.dflt_value,
      primary: c.pk > 0,
    }))
    const indexes = []
    for (const index of await raw(`pragma index_list(${table})`)) {
      const parts = await raw(`pragma index_info(${JSON.stringify(index.name)})`)
      indexes.push({
        name: index.name,
        unique: index.unique === 1,
        columns: parts.sort((a, b) => a.seqno - b.seqno).map((p) => p.name),
      })
    }
    return { columns: byName(columns), indexes: byName(indexes) }
  }

  if (DIALECT === 'pg') {
    const info = await raw(
      `select column_name, data_type, is_nullable, column_default, character_maximum_length
         from information_schema.columns
        where table_schema = current_schema() and table_name = ?`,
      [table]
    )
    const columns = info.map((c) => ({
      name: c.column_name,
      type: c.data_type,
      nullable: c.is_nullable === 'YES',
      default: c.column_default,
      length: c.character_maximum_length,
    }))
    const defined = await raw(
      `select indexname, indexdef from pg_indexes
        where schemaname = current_schema() and tablename = ?`,
      [table]
    )
    const indexes = defined.map((i) => ({ name: i.indexname, definition: i.indexdef }))
    return { columns: byName(columns), indexes: byName(indexes) }
  }

  const info = await raw(
    `select column_name as name, column_type as type, is_nullable as nullable,
            column_default as dflt
       from information_schema.columns
      where table_schema = database() and table_name = ?`,
    [table]
  )
  const columns = info.map((c) => ({
    name: c.name,
    type: c.type,
    nullable: c.nullable === 'YES',
    default: c.dflt,
  }))
  const parts = await raw(
    `select index_name as name, non_unique as nonUnique, seq_in_index as seq,
            column_name as col, sub_part as sub
       from information_schema.statistics
      where table_schema = database() and table_name = ?`,
    [table]
  )
  const indexes = new Map<string, { name: string; unique: boolean; columns: string[] }>()
  for (const part of parts.sort((a, b) => a.seq - b.seq)) {
    const index = indexes.get(part.name) ?? {
      name: part.name as string,
      unique: Number(part.nonUnique) === 0,
      columns: [] as string[],
    }
    index.columns.push(part.sub ? `${part.col}(${part.sub})` : part.col)
    indexes.set(part.name, index)
  }
  return { columns: byName(columns), indexes: byName([...indexes.values()]) }
}

async function describeSchema(db: Db) {
  const schema: Record<string, Awaited<ReturnType<typeof describeTable>>> = {}
  for (const table of TABLES) schema[table] = await describeTable(db, table)
  return schema
}

async function schemaOf(migrations: string) {
  const { app, db } = await setupApp({ migrations: [migrations] })
  try {
    return await describeSchema(db)
  } finally {
    await teardownApp(app)
  }
}

test.group('lifecycle migration', (group) => {
  group.each.timeout(30_000)
  group.teardown(async () => {
    for (const dir of scratch.splice(0)) await rm(dir, { recursive: true, force: true })
  })

  // Fails if the suite's alter migration drifts from the stub apps get, so
  // the tests below would prove the schema of a file nobody publishes.
  test('the suite runs the published alter stub', async ({ assert }) => {
    const suite = await readFile(new URL('tests/migrations/2_inbox_lifecycle.ts', BASE_URL), 'utf8')
    assert.equal(suite, await renderStub('inbox_lifecycle'))
  })

  // Same, for the migration that brings the preferences table to an app
  // that ran an older create migration.
  test('the suite runs the published preferences stub', async ({ assert }) => {
    const suite = await readFile(
      new URL('tests/migrations/3_inbox_preferences.ts', BASE_URL),
      'utf8'
    )
    assert.equal(suite, await renderStub('inbox_preferences'))
  })

  // Same, for the migration that brings the push subscriptions table.
  test('the suite runs the published push subscriptions stub', async ({ assert }) => {
    const suite = await readFile(
      new URL('tests/migrations/4_inbox_push_subscriptions.ts', BASE_URL),
      'utf8'
    )
    assert.equal(suite, await renderStub('inbox_push_subscriptions'))
  })

  // Same, for the migration that brings the held items of digests.
  test('the suite runs the published digest items stub', async ({ assert }) => {
    const suite = await readFile(
      new URL('tests/migrations/5_inbox_digest_items.ts', BASE_URL),
      'utf8'
    )
    assert.equal(suite, await renderStub('inbox_digest_items'))
  })

  // Same, for the migration that brings announcements.
  test('the suite runs the published announcements stub', async ({ assert }) => {
    const suite = await readFile(
      new URL('tests/migrations/6_inbox_announcements.ts', BASE_URL),
      'utf8'
    )
    assert.equal(suite, await renderStub('inbox_announcements'))
  })

  // Fails if the alter stub and the create stub disagree on any column,
  // default or index: an upgraded app would run on another schema than a
  // new one.
  test('the old table plus the alter ones is the new create stub, column by column', async ({
    assert,
  }) => {
    const upgraded = await schemaOf('tests/migrations')
    const fresh = await schemaOf(
      await migrationsDir('schema-fresh', {
        '1_create_inbox_notifications_table.ts': await renderStub('inbox_notifications'),
      })
    )
    assert.deepEqual(upgraded, fresh)

    // And the schema has what the lifecycle needs, so two empty or equally
    // wrong descriptions cannot pass.
    const notifications = upgraded.inbox_notifications
    const throttled = notifications.columns.find((c) => c.name === 'throttled')
    assert.isDefined(throttled)
    assert.isFalse(throttled!.nullable)
    const names = notifications.indexes.map((i) => i.name)
    assert.includeMembers(names, [
      'inbox_notifications_snoozed',
      'inbox_notifications_snoozed_until',
      'inbox_notifications_collapse',
      // The by-key actions for every recipient (updateAll...) walk it.
      'inbox_notifications_key',
    ])
    assert.includeMembers(
      upgraded.inbox_mutes.columns.map((c) => c.name),
      ['id', 'notifiable_type', 'notifiable_id', 'tenant_id', 'group_key', 'created_at']
    )
    assert.include(
      upgraded.inbox_mutes.indexes.map((i) => i.name),
      'inbox_mutes_unique'
    )
    assert.includeMembers(
      upgraded.inbox_preferences.columns.map((c) => c.name),
      [
        'id',
        'notifiable_type',
        'notifiable_id',
        'tenant_id',
        'category',
        'channel',
        'enabled',
        'settings',
        'created_at',
        'updated_at',
      ]
    )
    assert.include(
      upgraded.inbox_preferences.indexes.map((i) => i.name),
      'inbox_preferences_unique'
    )
    // A person's devices: no tenant column (decision 10 of Stage 5).
    assert.sameMembers(
      upgraded.inbox_push_subscriptions.columns.map((c) => c.name),
      [
        'id',
        'notifiable_type',
        'notifiable_id',
        'endpoint',
        'endpoint_hash',
        'p256dh',
        'auth',
        'origin',
        'user_agent',
        'expires_at',
        'vapid_public_key',
        'created_at',
        'updated_at',
      ]
    )
    assert.includeMembers(
      upgraded.inbox_push_subscriptions.indexes.map((i) => i.name),
      ['inbox_push_subscriptions_endpoint_hash', 'inbox_push_subscriptions_owner']
    )
    // Held items, by owner and tenant (Stage 6, Task 1).
    assert.sameMembers(
      upgraded.inbox_digest_items.columns.map((c) => c.name),
      [
        'id',
        'notifiable_type',
        'notifiable_id',
        'tenant_id',
        'send_id',
        'kind',
        'channel',
        'category',
        'item_key',
        'item_group',
        'data',
        'unless_read',
        'in_inbox',
        'row_stored',
        'mention',
        'attempts',
        'digest_at',
        'wait_until',
        'send_at',
        'claimed_by',
        'claimed_until',
        'created_at',
        'updated_at',
      ]
    )
    // Task 1 review: no owner index (M-2, the unique key starts with the
    // owner and serves it); one on claimed_by, read back every minute (M-3).
    const digestIndexes = upgraded.inbox_digest_items.indexes.map((i) => i.name)
    assert.includeMembers(digestIndexes, [
      'inbox_digest_items_unique',
      'inbox_digest_items_send_at',
      'inbox_digest_items_claimed_by',
    ])
    assert.notInclude(digestIndexes, 'inbox_digest_items_owner')
    // Announcements, stored once, and each person's state (Stage 7, Task 0).
    const announcementColumns = upgraded.inbox_announcements.columns.map((c) => c.name)
    assert.sameMembers(announcementColumns, [
      'id',
      'unique_key',
      'audience',
      'tenant_id',
      'type',
      'category',
      'data',
      'expires_at',
      'created_at',
      'updated_at',
    ])
    const stateColumns = upgraded.inbox_announcement_states.columns.map((c) => c.name)
    assert.sameMembers(stateColumns, [
      'announcement_id',
      'notifiable_type',
      'notifiable_id',
      'read_at',
      'seen_at',
      'archived_at',
      'snoozed_until',
      'dismissed_at',
      'state_changed_at',
    ])
    // Decision 18: the joined read uses the inbox's unqualified fragments
    // (snoozed_until, category, data...), so no name may be in both tables.
    assert.deepEqual(
      stateColumns.filter((name) => announcementColumns.includes(name)),
      []
    )
    const stateNullable = Object.fromEntries(
      upgraded.inbox_announcement_states.columns.map((c) => [c.name, c.nullable])
    )
    for (const name of ['read_at', 'seen_at', 'archived_at', 'snoozed_until', 'dismissed_at']) {
      assert.isTrue(stateNullable[name], name)
    }
    assert.isFalse(stateNullable.state_changed_at)
    const announcementNullable = Object.fromEntries(
      upgraded.inbox_announcements.columns.map((c) => [c.name, c.nullable])
    )
    for (const name of ['unique_key', 'audience', 'tenant_id', 'category', 'expires_at']) {
      assert.isTrue(announcementNullable[name], name)
    }
    for (const name of ['type', 'data', 'created_at', 'updated_at']) {
      assert.isFalse(announcementNullable[name], name)
    }
    const announcementIndexes = upgraded.inbox_announcements.indexes.map((i) => i.name)
    assert.includeMembers(announcementIndexes, [
      'inbox_announcements_unique_key',
      'inbox_announcements_audience',
      'inbox_announcements_tenant',
      'inbox_announcements_expires_at',
    ])
    assert.include(
      upgraded.inbox_announcement_states.indexes.map((i) => i.name),
      'inbox_announcement_states_owner'
    )
  })

  // Fails if the alter migrations' down() leave anything behind (or fail),
  // so a rollback would not give back the first release's table.
  test('rolling the alter ones back gives the old table back', async ({ assert }) => {
    const legacy = await schemaOf(
      await migrationsDir('schema-legacy', {
        '1_create_inbox_notifications_table.ts': await readFile(
          new URL('tests/migrations/1_create_inbox_notifications_table.ts', BASE_URL),
          'utf8'
        ),
      })
    )

    const { app, db } = await setupApp()
    try {
      const { MigrationRunner } = await import('@adonisjs/lucid/migration')
      const down = new MigrationRunner(db, app, {
        direction: 'down',
        step: 5,
        connectionName: 'primary',
      })
      await down.run()
      if (down.error) throw down.error
      const rolledBack = await describeSchema(db)
      assert.deepEqual(rolledBack.inbox_notifications, legacy.inbox_notifications)
      assert.isFalse(await db.connection().schema.hasTable('inbox_mutes'))
      assert.isFalse(await db.connection().schema.hasTable('inbox_preferences'))
      assert.isFalse(await db.connection().schema.hasTable('inbox_push_subscriptions'))
      assert.isFalse(await db.connection().schema.hasTable('inbox_digest_items'))
      assert.isFalse(await db.connection().schema.hasTable('inbox_announcements'))
      assert.isFalse(await db.connection().schema.hasTable('inbox_announcement_states'))
    } finally {
      await teardownApp(app)
    }
  })
})

test.group('preferences table', (group) => {
  group.each.timeout(30_000)

  // Fails if the unique key of the preferences table grows past what MySQL
  // can index (3072 bytes): the create migration would fail there. Every
  // column of it is counted at its widest (4 bytes a character in utf8mb4).
  test('its unique key fits in a MySQL index', async ({ assert }) => {
    const { app, db } = await setupApp()
    try {
      const result = await db.rawQuery(
        `select s.column_name as col, c.character_octet_length as bytes
           from information_schema.statistics s
           join information_schema.columns c
             on c.table_schema = s.table_schema and c.table_name = s.table_name
            and c.column_name = s.column_name
          where s.table_schema = database() and s.table_name = 'inbox_preferences'
            and s.index_name = 'inbox_preferences_unique'`
      )
      const parts = rowsOf(result)
      assert.sameMembers(
        parts.map((p) => p.col),
        ['notifiable_type', 'notifiable_id', 'tenant_id', 'category', 'channel']
      )
      const bytes = parts.reduce((sum, p) => sum + Number(p.bytes), 0)
      assert.isAtMost(bytes, 3072)
      assert.equal(bytes, 5 * 100 * 4)
    } finally {
      await teardownApp(app)
    }
  }).skip(DIALECT !== 'mysql', 'MySQL only: the others have no such cap')
})

test.group('push subscriptions table', (group) => {
  group.each.timeout(30_000)

  const row = (hash: string, id: string) => ({
    id,
    notifiable_type: 'users',
    notifiable_id: '1',
    endpoint: `https://fcm.googleapis.com/fcm/send/${hash}`,
    endpoint_hash: hash,
    p256dh: 'p',
    auth: 'a',
    origin: 'https://app.test',
    user_agent: null,
    expires_at: null,
    vapid_public_key: 'k',
    created_at: new Date(),
    updated_at: new Date(),
  })

  // Fails if two rows can hold one endpoint: a browser has one, and an
  // upsert by its hash is what moves it from one person to another.
  test('holds one row per endpoint hash', async ({ assert }) => {
    const { app, db } = await setupApp()
    try {
      const hash = 'a'.repeat(64)
      await db
        .table('inbox_push_subscriptions')
        .insert(row(hash, '0190a000-0000-7000-8000-000000000001'))
      await assert.rejects(() =>
        db
          .table('inbox_push_subscriptions')
          .insert(row(hash, '0190a000-0000-7000-8000-000000000002'))
      )
    } finally {
      await teardownApp(app)
    }
  })

  // Fails if an index of the table grows past what MySQL can index (3072
  // bytes): the endpoint itself (up to 2048 characters) is never indexed,
  // its SHA-256 is.
  test('its indexes fit in a MySQL index', async ({ assert }) => {
    const { app, db } = await setupApp()
    try {
      const result = await db.rawQuery(
        `select s.index_name as name, sum(c.character_octet_length) as bytes
           from information_schema.statistics s
           join information_schema.columns c
             on c.table_schema = s.table_schema and c.table_name = s.table_name
            and c.column_name = s.column_name
          where s.table_schema = database() and s.table_name = 'inbox_push_subscriptions'
          group by s.index_name`
      )
      for (const index of rowsOf(result)) {
        assert.isAtMost(Number(index.bytes), 3072, index.name)
      }
    } finally {
      await teardownApp(app)
    }
  }).skip(DIALECT !== 'mysql', 'MySQL only: the others have no such cap')
})

// Stage 6, Task 1: the held items of digests (decisions 4 and 19).
test.group('digest items table', (group) => {
  group.each.timeout(30_000)

  const row = (overrides: Record<string, unknown> = {}) => ({
    notifiable_type: 'users',
    notifiable_id: '1',
    tenant_id: '',
    send_id: '0190a000-0000-7000-8000-000000000001',
    kind: 'digest',
    channel: 'mail',
    category: 'team',
    item_key: null,
    item_group: null,
    data: JSON.stringify({ title: 'Invite' }),
    unless_read: false,
    in_inbox: true,
    digest_at: null,
    send_at: new Date(),
    claimed_by: null,
    claimed_until: null,
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  })

  // Fails if one send could be held twice on a channel (a retried job), in
  // particular without a tenant, stored as '' so the key applies.
  test('holds one row per owner, tenant, send and channel', async ({ assert }) => {
    const { app, db } = await setupApp()
    try {
      await db.table('inbox_digest_items').insert(row())
      await assert.rejects(() => db.table('inbox_digest_items').insert(row()))
      // Another channel, tenant or send is another row.
      await db.table('inbox_digest_items').insert(row({ channel: 'sms' }))
      await db.table('inbox_digest_items').insert(row({ tenant_id: 'acme' }))
      await db
        .table('inbox_digest_items')
        .insert(row({ send_id: '0190a000-0000-7000-8000-000000000002' }))
      const count = await db.from('inbox_digest_items').count('* as total')
      assert.equal(Number(count[0].total), 4)
    } finally {
      await teardownApp(app)
    }
  })

  // Fails if a time does not come back as written (decision 19): DATETIME
  // has no session zone on MySQL and no 2038 end; the write and the read
  // go through sqlDateTime and parseSqlDateTime, and through the model.
  test('send_at comes back as the same instant, to the second', async ({ assert }) => {
    const { app, db } = await setupApp()
    try {
      const client = db.connection()
      const instants = [
        new Date(Date.UTC(2027, 2, 28, 1, 30)),
        new Date(Date.UTC(2040, 0, 1)),
        new Date(Date.UTC(2026, 11, 4, 17, 42, 59)),
      ]
      for (const [index, at] of instants.entries()) {
        const sendId = `0190a000-0000-7000-8000-00000000010${index}`
        await db.table('inbox_digest_items').insert(
          row({
            send_id: sendId,
            send_at: sqlDateTime(client, at),
            digest_at: sqlDateTime(client, at),
            claimed_until: sqlDateTime(client, at),
            // TIMESTAMP columns, like every table's: they end in 2038 on MySQL.
            created_at: sqlDateTime(client, new Date()),
            updated_at: sqlDateTime(client, new Date()),
          })
        )
        const stored = await db.from('inbox_digest_items').where('send_id', sendId).firstOrFail()
        for (const column of ['send_at', 'digest_at', 'claimed_until']) {
          assert.equal(
            parseSqlDateTime(client, stored[column])?.getTime(),
            at.getTime(),
            `${column} ${at.toISOString()}`
          )
        }
        // A comparison with a JS-computed time finds it, a second later does not.
        const due = await db
          .from('inbox_digest_items')
          .where('send_id', sendId)
          .where('send_at', '<=', sqlDateTime(client, at))
        assert.lengthOf(due, 1)
        const early = await db
          .from('inbox_digest_items')
          .where('send_id', sendId)
          .where('send_at', '<=', sqlDateTime(client, new Date(at.getTime() - 1000)))
        assert.lengthOf(early, 0)
        const item = await InboxDigestItem.findByOrFail('sendId', sendId)
        assert.equal(item.sendAt.toMillis(), at.getTime())
        assert.equal(item.digestAt!.toMillis(), at.getTime())
        assert.deepEqual(item.data, { title: 'Invite' })
        assert.strictEqual(item.unlessRead, false)
        assert.strictEqual(item.inInbox, true)
      }
    } finally {
      await teardownApp(app)
    }
  })

  // Task 1 review, I-1: the model writes the instant, whatever zone the
  // DateTime carries (the time math works in the person's zone). Lucid
  // alone formats the wall clock of that zone, which SQLite and MySQL
  // then read back as process-local time.
  test('the model saves the same instant from a DateTime in another zone', async ({ assert }) => {
    const { app, db } = await setupApp()
    try {
      const sendAt = DateTime.fromISO('2027-03-28T08:00', { zone: 'Asia/Kolkata' })
      const digestAt = DateTime.fromISO('2027-03-28T08:00', { zone: 'America/New_York' })
      const claimedUntil = DateTime.fromISO('2027-03-28T08:00:30', { zone: 'Asia/Kathmandu' })
      const item = await InboxDigestItem.create({
        notifiableType: 'users',
        notifiableId: '1',
        tenantId: '',
        sendId: '0190a000-0000-7000-8000-000000000201',
        kind: 'digest',
        channel: 'mail',
        category: 'team',
        itemKey: null,
        itemGroup: null,
        data: { title: 'Invite' },
        unlessRead: false,
        inInbox: true,
        digestAt,
        sendAt,
        claimedBy: null,
        claimedUntil,
      })
      const read = await InboxDigestItem.findOrFail(item.id)
      // Re-review Minor 4: a number on every database (Postgres hands a
      // bigIncrements id back as a string), as the model declares it.
      assert.isNumber(item.id)
      assert.isNumber(read.id)
      const queried = await InboxDigestItem.query().where('id', item.id).firstOrFail()
      assert.isNumber(queried.id)
      assert.equal(read.sendAt.toMillis(), sendAt.toMillis())
      assert.equal(read.digestAt!.toMillis(), digestAt.toMillis())
      assert.equal(read.claimedUntil!.toMillis(), claimedUntil.toMillis())
      // And a raw comparison with sqlDateTime agrees.
      const client = db.connection()
      const due = await db
        .from('inbox_digest_items')
        .where('id', item.id)
        .where('send_at', '<=', sqlDateTime(client, sendAt.toJSDate()))
      assert.lengthOf(due, 1)
      const early = await db
        .from('inbox_digest_items')
        .where('id', item.id)
        .where('send_at', '<=', sqlDateTime(client, new Date(sendAt.toMillis() - 1000)))
      assert.lengthOf(early, 0)
    } finally {
      await teardownApp(app)
    }
  })

  // Task 2 review M-2: a JS Date or a number on a time column is refused,
  // as Lucid refuses it on its own date columns, instead of reaching the
  // driver raw (SQLite would store epoch milliseconds).
  test('the model refuses a time that is not a DateTime', async ({ assert }) => {
    const { app } = await setupApp()
    try {
      for (const value of [new Date('2027-03-28T08:00:00Z'), 1806220800000]) {
        await assert.rejects(
          () =>
            InboxDigestItem.create({
              notifiableType: 'users',
              notifiableId: '1',
              tenantId: '',
              sendId: '0190a000-0000-7000-8000-000000000202',
              kind: 'digest',
              channel: 'mail',
              category: null,
              itemKey: null,
              itemGroup: null,
              data: {},
              unlessRead: false,
              inInbox: false,
              digestAt: null,
              sendAt: value as never,
              claimedBy: null,
              claimedUntil: null,
            }),
          /InboxDigestItem\.sendAt.*luxon DateTime/
        )
      }
      assert.lengthOf(await InboxDigestItem.all(), 0)
    } finally {
      await teardownApp(app)
    }
  })

  // Task 1 review, M-4: the DATETIME round trip in a process whose zone
  // has daylight saving (Europe/London). SQLite and MySQL keep the local
  // wall clock (decision 19), so the autumn's repeated hour cannot round
  // trip: 00:30Z and 01:30Z on 2027-10-31 are both written "01:30:00",
  // and a read gets one of the two. Which one is not guaranteed: it
  // depends on the reader (a JS Date, or Lucid through luxon) and, for
  // luxon, on the season of the clock it runs at (Task 2 review M-4). Every
  // other time round trips, the spring
  // gap included. Postgres keeps the instant. The README asks for the
  // same TZ in every process and recommends TZ=UTC; this pins the limit.
  test('in a process zone with daylight saving, only the repeated hour is lost', async ({
    assert,
  }) => {
    const { app, db } = await setupApp()
    const zone = process.env.TZ
    process.env.TZ = 'Europe/London'
    try {
      const client = db.connection()
      const local = DIALECT !== 'pg'
      const first = '2027-10-31T00:30:00.000Z'
      const second = '2027-10-31T01:30:00.000Z'
      // The two 01:30 of the night London falls back write the same text.
      if (local)
        assert.equal(sqlDateTime(client, new Date(first)), sqlDateTime(client, new Date(second)))
      const instants = ['2027-03-28T01:30:00.000Z', '2027-07-01T12:00:00.000Z', first, second]
      for (const [index, written] of instants.entries()) {
        const sendId = `0190a000-0000-7000-8000-00000000030${index}`
        await db.table('inbox_digest_items').insert(
          row({
            send_id: sendId,
            send_at: sqlDateTime(client, new Date(written)),
            created_at: sqlDateTime(client, new Date()),
            updated_at: sqlDateTime(client, new Date()),
          })
        )
        const stored = await db.from('inbox_digest_items').where('send_id', sendId).firstOrFail()
        const raw = parseSqlDateTime(client, stored.send_at)?.toISOString()
        const item = await InboxDigestItem.findByOrFail('sendId', sendId)
        const model = item.sendAt.toUTC().toISO()
        if (local && (written === first || written === second)) {
          assert.oneOf(raw, [first, second], written)
          assert.oneOf(model, [first, second], `model ${written}`)
        } else {
          assert.equal(raw, written)
          assert.equal(model, written, `model ${written}`)
        }
      }
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
      await teardownApp(app)
    }
  })

  // Fails if an index of the table grows past what MySQL can index (3072
  // bytes); the unique key is five columns, 436 characters, 1744 bytes.
  test('its indexes fit in a MySQL index', async ({ assert }) => {
    const { app, db } = await setupApp()
    try {
      const result = await db.rawQuery(
        `select s.index_name as name, sum(c.character_octet_length) as bytes
           from information_schema.statistics s
           join information_schema.columns c
             on c.table_schema = s.table_schema and c.table_name = s.table_name
            and c.column_name = s.column_name
          where s.table_schema = database() and s.table_name = 'inbox_digest_items'
          group by s.index_name`
      )
      const indexes = rowsOf(result)
      for (const index of indexes) {
        assert.isAtMost(Number(index.bytes), 3072, index.name)
      }
      const unique = indexes.find((index) => index.name === 'inbox_digest_items_unique')
      assert.equal(Number(unique?.bytes), (100 + 100 + 100 + 36 + 100) * 4)
    } finally {
      await teardownApp(app)
    }
  }).skip(DIALECT !== 'mysql', 'MySQL only: the others have no such cap')
})

// Stage 7, Task 0: announcements stored once, each person's state apart
// (decisions 1, 3 and 18).
test.group('announcements tables', (group) => {
  group.each.timeout(30_000)

  const ID = '0190a000-0000-7000-8000-000000000001'

  const announcement = (client: any, overrides: Record<string, unknown> = {}) => ({
    id: ID,
    unique_key: null,
    audience: null,
    tenant_id: null,
    type: 'announcement',
    category: null,
    data: JSON.stringify({ title: 'Maintenance tonight' }),
    expires_at: null,
    created_at: sqlDateTime(client, new Date()),
    updated_at: sqlDateTime(client, new Date()),
    ...overrides,
  })

  const state = (client: any, overrides: Record<string, unknown> = {}) => ({
    announcement_id: ID,
    notifiable_type: 'users',
    notifiable_id: '1',
    read_at: null,
    seen_at: null,
    archived_at: null,
    snoozed_until: null,
    dismissed_at: null,
    state_changed_at: sqlDateTime(client, new Date()),
    ...overrides,
  })

  const id = (n: number) => `0190a000-0000-7000-8000-00000000010${n}`

  // Fails if a keyed publication could be stored twice (decision 12), or
  // if publications without a key could not coexist.
  test('unique_key refuses a duplicate and takes any number of nulls', async ({ assert }) => {
    const { app, db } = await setupApp()
    try {
      const client = db.connection()
      await db.table('inbox_announcements').insert(announcement(client, { unique_key: 'v2' }))
      await assert.rejects(() =>
        db
          .table('inbox_announcements')
          .insert(announcement(client, { id: id(1), unique_key: 'v2' }))
      )
      for (const n of [2, 3, 4]) {
        await db.table('inbox_announcements').insert(announcement(client, { id: id(n) }))
      }
      const count = await db.from('inbox_announcements').count('* as total')
      assert.equal(Number(count[0].total), 4)
    } finally {
      await teardownApp(app)
    }
  })

  // Fails if one person could hold two states of one announcement; the
  // state has no tenant (decision 3), so the pair is the owner and the id.
  test('holds one state per announcement and owner', async ({ assert }) => {
    const { app, db } = await setupApp()
    try {
      const client = db.connection()
      await db.table('inbox_announcements').insert(announcement(client))
      await db.table('inbox_announcements').insert(announcement(client, { id: id(1) }))
      await db.table('inbox_announcement_states').insert(state(client))
      await assert.rejects(() => db.table('inbox_announcement_states').insert(state(client)))
      // Another person, or another announcement, is another row.
      await db.table('inbox_announcement_states').insert(state(client, { notifiable_id: '2' }))
      await db.table('inbox_announcement_states').insert(state(client, { announcement_id: id(1) }))
      const count = await db.from('inbox_announcement_states').count('* as total')
      assert.equal(Number(count[0].total), 3)
    } finally {
      await teardownApp(app)
    }
  })

  // Fails if an end does not come back as written: DATETIME has no 2038
  // end on MySQL and no session zone; an instant just after a spring
  // forward of a zone with daylight saving (2027-03-28 01:30Z, 02:30 BST
  // in London: a wall clock that exists once) round trips too. Read raw
  // and through the model, and written through the model. The autumn
  // overlap, which does not round trip everywhere, is the next test.
  test('expires_at comes back as the same instant, past 2038 and just after a spring forward', async ({
    assert,
  }) => {
    const { app, db } = await setupApp()
    const zone = process.env.TZ
    process.env.TZ = 'Europe/London'
    try {
      const client = db.connection()
      const instants = ['2040-01-01T00:00:00.000Z', '2027-03-28T01:30:00.000Z']
      for (const [index, written] of instants.entries()) {
        await db.table('inbox_announcements').insert(
          announcement(client, {
            id: id(index),
            expires_at: sqlDateTime(client, new Date(written)),
          })
        )
        const stored = await db.from('inbox_announcements').where('id', id(index)).firstOrFail()
        assert.equal(parseSqlDateTime(client, stored.expires_at)?.toISOString(), written)
        // A comparison with a JS-computed time finds it, a second later does not.
        const live = await db
          .from('inbox_announcements')
          .where('id', id(index))
          .where('expires_at', '>', sqlDateTime(client, new Date(Date.parse(written) - 1000)))
        assert.lengthOf(live, 1)
        const gone = await db
          .from('inbox_announcements')
          .where('id', id(index))
          .where('expires_at', '>', sqlDateTime(client, new Date(written)))
        assert.lengthOf(gone, 0)
        const model = await InboxAnnouncement.findOrFail(id(index))
        assert.equal(model.expiresAt!.toUTC().toISO(), written)
        assert.deepEqual(model.data as unknown, { title: 'Maintenance tonight' })
      }
      // Written through the model, from a DateTime in any zone.
      const created = await InboxAnnouncement.create({
        id: id(5),
        uniqueKey: null,
        audience: 'team:42',
        tenantId: 'acme',
        type: 'announcement',
        category: 'news',
        data: { title: 'Hello' } as never,
        expiresAt: DateTime.fromISO('2040-01-01T00:00:00.000Z').setZone('Asia/Kolkata'),
      })
      const stored = await db.from('inbox_announcements').where('id', created.id).firstOrFail()
      assert.equal(
        parseSqlDateTime(client, stored.expires_at)?.toISOString(),
        '2040-01-01T00:00:00.000Z'
      )
      const read = await InboxAnnouncement.findOrFail(id(5))
      assert.equal(read.expiresAt!.toMillis(), Date.parse('2040-01-01T00:00:00.000Z'))
      assert.equal(read.audience, 'team:42')
      assert.equal(read.tenantId, 'acme')
      assert.isNull(read.uniqueKey)
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
      await teardownApp(app)
    }
  })

  // The known limit of the package's convention (Task 0 review M-2), held
  // here so a change to it is seen: SQLite and MySQL keep the process's
  // local wall clock without a zone, and an instant in an autumn overlap
  // (2027-10-31 01:30Z is 01:30 GMT, a wall clock London shows twice)
  // reads back as the first of the two, an hour early: an announcement
  // expiring in that hour goes an hour early. Postgres keeps the instant.
  // A server in UTC has no overlap. For the README task to state.
  test('expires_at in an autumn overlap of the process zone comes back an hour early on SQLite and MySQL, exact on Postgres', async ({
    assert,
  }) => {
    const { app, db } = await setupApp()
    const zone = process.env.TZ
    process.env.TZ = 'Europe/London'
    try {
      const client = db.connection()
      const written = '2027-10-31T01:30:00.000Z'
      await db
        .table('inbox_announcements')
        .insert(announcement(client, { expires_at: sqlDateTime(client, new Date(written)) }))
      const stored = await db.from('inbox_announcements').firstOrFail()
      const read = parseSqlDateTime(client, stored.expires_at)?.toISOString()
      assert.equal(read, DIALECT === 'pg' ? written : '2027-10-31T00:30:00.000Z')
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
      await teardownApp(app)
    }
  })

  // Hygiene only (the code deletes states itself, decision 5): a database
  // that enforces foreign keys drops the states of a deleted announcement.
  // SQLite enforces them only with its pragma: better-sqlite3 (this suite's
  // driver) turns it on, the `sqlite3` driver leaves it off; set here so
  // the test does not lean on the driver's default.
  test('deleting an announcement deletes its states where keys are enforced', async ({
    assert,
  }) => {
    const { app, db } = await setupApp()
    try {
      if (DIALECT === 'sqlite') await db.rawQuery('PRAGMA foreign_keys = ON')
      const client = db.connection()
      await db.table('inbox_announcements').insert(announcement(client))
      await db.table('inbox_announcement_states').insert(state(client))
      await db.from('inbox_announcements').where('id', ID).delete()
      const count = await db.from('inbox_announcement_states').count('* as total')
      assert.equal(Number(count[0].total), 0)
    } finally {
      await teardownApp(app)
    }
  })

  // Fails if an index grows past what MySQL can index (3072 bytes); the
  // primary key of the states is 36 + 100 + 100 characters, 944 bytes.
  test('their indexes fit in a MySQL index', async ({ assert }) => {
    const { app, db } = await setupApp()
    try {
      const result = await db.rawQuery(
        `select s.table_name as tbl, s.index_name as name, sum(c.character_octet_length) as bytes
           from information_schema.statistics s
           join information_schema.columns c
             on c.table_schema = s.table_schema and c.table_name = s.table_name
            and c.column_name = s.column_name
          where s.table_schema = database()
            and s.table_name in ('inbox_announcements', 'inbox_announcement_states')
          group by s.table_name, s.index_name`
      )
      const indexes = rowsOf(result)
      assert.isAtLeast(indexes.length, 7)
      for (const index of indexes) {
        assert.isAtMost(Number(index.bytes), 3072, `${index.tbl}.${index.name}`)
      }
      const primary = indexes.find(
        (index) => index.tbl === 'inbox_announcement_states' && index.name === 'PRIMARY'
      )
      assert.equal(Number(primary?.bytes), (36 + 100 + 100) * 4)
    } finally {
      await teardownApp(app)
    }
  }).skip(DIALECT !== 'mysql', 'MySQL only: the others have no such cap')
})

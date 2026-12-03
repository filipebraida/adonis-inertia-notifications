import { readFile, rm, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from '@japa/runner'
import { compile } from 'tempura'

import { stubsRoot } from '../../stubs/main.js'
import { BASE_URL, DIALECT, scratchDir, setupApp, teardownApp } from '../helpers.js'

type Db = Awaited<ReturnType<typeof setupApp>>['db']

const TABLES = [
  'inbox_notifications',
  'inbox_mutes',
  'inbox_preferences',
  'inbox_push_subscriptions',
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
        step: 3,
        connectionName: 'primary',
      })
      await down.run()
      if (down.error) throw down.error
      const rolledBack = await describeSchema(db)
      assert.deepEqual(rolledBack.inbox_notifications, legacy.inbox_notifications)
      assert.isFalse(await db.connection().schema.hasTable('inbox_mutes'))
      assert.isFalse(await db.connection().schema.hasTable('inbox_preferences'))
      assert.isFalse(await db.connection().schema.hasTable('inbox_push_subscriptions'))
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

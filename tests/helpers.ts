import { mkdir, mkdtemp } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { IgnitorFactory } from '@adonisjs/core/factories'
import { defineConfig as defineLucidConfig } from '@adonisjs/lucid'
import { defineConfig as defineInertiaConfig } from '@adonisjs/inertia'
import { defineConfig as defineSessionConfig, stores } from '@adonisjs/session'
import { defineConfig as defineI18nConfig, formatters, loaders } from '@adonisjs/i18n'
import type { ProviderNode } from '@adonisjs/core/types/app'
import type { Database } from '@adonisjs/lucid/database'

import NotificationsProvider from '../providers/notifications_provider.ts'
import { defineConfig } from '../src/define_config.ts'
import type { InboxConfig } from '../src/types.ts'

export const BASE_URL = new URL('../', import.meta.url)

/**
 * A new, empty folder under `tests/tmp` for one run of a test file, named
 * `<prefix>-<random>`. Two runs sharing the checkout at the same time (a
 * reviewer's and the controller's, or two databases in parallel) never
 * write to each other's folder. It stays inside the checkout, so what is
 * written there still resolves the package's `node_modules`. The caller
 * removes it when done.
 */
export async function scratchDir(prefix: string): Promise<URL> {
  const root = fileURLToPath(new URL('./tests/tmp/', BASE_URL))
  await mkdir(root, { recursive: true })
  return pathToFileURL(`${await mkdtemp(`${root}${prefix}-`)}/`)
}

/**
 * The suite runs on SQLite in memory by default. `DB=pg` points it at a
 * Postgres instead (PG_HOST, PG_PORT, PG_USER, PG_PASSWORD, PG_DATABASE)
 * and `DB=mysql` at a MySQL (MYSQL_HOST, MYSQL_PORT, MYSQL_USER,
 * MYSQL_PASSWORD, MYSQL_DATABASE), because those are what most apps run and
 * the package writes some SQL by hand: the upserts, the date formats, the
 * JSON columns and the tab meta conditions.
 */
const usePg = process.env.DB === 'pg'
const useMysql = process.env.DB === 'mysql'

/**
 * The suite's migrations: the create migration as the first release
 * published it, then the lifecycle alter one, the preferences one and the
 * push subscriptions one, so
 * every test runs on the schema an upgraded app has.
 * `tests/inbox/schema.spec.ts` proves it is the schema a new app gets from
 * the current create stub.
 */
const MIGRATIONS = ['tests/migrations']

const sqlite = {
  client: 'better-sqlite3' as const,
  connection: { filename: ':memory:' },
  useNullAsDefault: true,
  migrations: { paths: MIGRATIONS },
}

const server = usePg
  ? {
      client: 'pg' as const,
      connection: {
        host: process.env.PG_HOST ?? '127.0.0.1',
        port: Number(process.env.PG_PORT ?? 5432),
        user: process.env.PG_USER ?? 'root',
        password: process.env.PG_PASSWORD ?? 'root',
        database: process.env.PG_DATABASE ?? 'inbox_pkg_test',
      },
      migrations: { paths: MIGRATIONS },
    }
  : useMysql
    ? {
        client: 'mysql2' as const,
        connection: {
          host: process.env.MYSQL_HOST ?? '127.0.0.1',
          port: Number(process.env.MYSQL_PORT ?? 3306),
          user: process.env.MYSQL_USER ?? 'root',
          password: process.env.MYSQL_PASSWORD ?? 'root',
          database: process.env.MYSQL_DATABASE ?? 'inbox_pkg_test',
          // A throwaway test server reached without TLS: MySQL 8's default
          // authentication then needs the server's key, which mysql2 only
          // fetches when told to. Never copy this to an app's config.
          allowPublicKeyRetrieval: true,
        },
        migrations: { paths: MIGRATIONS },
      }
    : null

/** The database the suite runs on: `sqlite`, `pg` or `mysql`. */
export const DIALECT: 'sqlite' | 'pg' | 'mysql' = usePg ? 'pg' : useMysql ? 'mysql' : 'sqlite'

type AppOptions = {
  inbox?: InboxConfig
  providers?: ProviderNode['file'][]
  /** `memory` stores sessions where a test can read them, as the Japa session plugin does. */
  sessionStore?: 'cookie' | 'memory'
  /** Migration directories, relative to the package root; `tests/migrations` by default. */
  migrations?: string[]
  /** The app's environment; `test` by default. */
  environment?: 'web' | 'console' | 'test'
}

/**
 * Boots a real app with SQLite in memory, session, i18n and inertia, then
 * runs every migration found in tests/migrations.
 */
export async function setupApp(opts: AppOptions = {}) {
  const app = await initApp(opts)
  await app.boot()
  await app.start(() => {})
  return migrated(app)
}

/**
 * The app `setupApp` boots, only initiated: for code that boots it itself
 * (a command whose boot may fail, say).
 */
export async function initApp(opts: AppOptions = {}) {
  const base = server ?? sqlite
  const connections = {
    primary: { ...base, migrations: { paths: opts.migrations ?? MIGRATIONS } },
  }
  const ignitor = new IgnitorFactory()
    .withCoreConfig()
    .withCoreProviders()
    .merge({
      rcFileContents: {
        providers: [
          () => import('@adonisjs/lucid/database_provider'),
          () => import('@adonisjs/session/session_provider'),
          () => import('@adonisjs/i18n/i18n_provider'),
          () => import('@adonisjs/inertia/inertia_provider'),
          () => Promise.resolve({ default: NotificationsProvider }),
          ...(opts.providers ?? []),
        ],
      },
      config: {
        database: defineLucidConfig({
          connection: 'primary',
          connections,
        }),
        session: defineSessionConfig({
          enabled: true,
          age: '2h',
          cookie: {},
          store: opts.sessionStore ?? 'cookie',
          stores: { cookie: stores.cookie() },
        }),
        i18n: defineI18nConfig({
          defaultLocale: 'en',
          formatter: formatters.icu(),
          loaders: [loaders.fs({ location: new URL('./tmp/resources/lang', BASE_URL) })],
        }),
        inertia: defineInertiaConfig({}),
        ...(opts.inbox ? { inbox: defineConfig(opts.inbox) } : {}),
      },
    })
    .create(BASE_URL)

  const app = ignitor.createApp(opts.environment ?? 'test')
  await app.init()
  return app
}

/** Runs every migration on a booted app's database, emptied first on a server. */
async function migrated(app: Awaited<ReturnType<typeof initApp>>) {
  const db = await app.container.make('lucid.db')
  const { MigrationRunner } = await import('@adonisjs/lucid/migration')
  if (server) {
    const database = String(server.connection.database)
    if (!database.endsWith('_test')) {
      throw new Error(`Refusing to reset "${database}": the test database name must end in _test`)
    }
    // Every app of the suite expects an empty database, which SQLite in
    // memory gives for free.
    await db.rawQuery(
      usePg
        ? 'DROP TABLE IF EXISTS inbox_notifications, inbox_mutes, inbox_preferences, inbox_push_subscriptions, inbox_digest_items, inbox_announcement_states, inbox_announcements, adonis_schema, adonis_schema_versions CASCADE'
        : 'DROP TABLE IF EXISTS inbox_notifications, inbox_mutes, inbox_preferences, inbox_push_subscriptions, inbox_digest_items, inbox_announcement_states, inbox_announcements, adonis_schema, adonis_schema_versions'
    )
  }
  const migrator = new MigrationRunner(db, app, { direction: 'up', connectionName: 'primary' })
  await migrator.run()
  // The runner records a failed migration instead of throwing: a table
  // left half made (no indexes) would fail tests far from the cause.
  if (migrator.error) throw migrator.error

  return { app, db }
}

export async function teardownApp(app: Awaited<ReturnType<typeof setupApp>>['app']) {
  await app.terminate()
}

/**
 * Waits until another transaction of the suite's database is blocked, so a
 * concurrency test can prove that one side waits for the other without a
 * sleep: on Postgres a backend waiting on a lock (`pg_stat_activity`), on
 * MySQL a lock wait (`performance_schema.data_lock_waits`), and on SQLite,
 * whose pool holds its one connection, a pending acquire. Throws after
 * `timeout` ms, which fails the test.
 */
export async function waitUntilBlocked(db: Database, timeout = 5_000): Promise<void> {
  const deadline = Date.now() + timeout
  const blocked = async (): Promise<boolean> => {
    if (DIALECT === 'sqlite') {
      const knex = (db.connection() as any).getWriteClient()
      return knex.client.pool.numPendingAcquires() > 0
    }
    const sql =
      DIALECT === 'pg'
        ? "SELECT COUNT(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'"
        : 'SELECT COUNT(*) AS n FROM performance_schema.data_lock_waits'
    const result = await db.rawQuery(sql)
    const rows = DIALECT === 'pg' ? result.rows : result[0]
    return Number(rows[0].n) > 0
  }
  while (!(await blocked())) {
    if (Date.now() > deadline) throw new Error(`nothing was blocked after ${timeout} ms`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/**
 * Waits until `pending` is either blocked on a lock (`waitUntilBlocked`) or
 * settled, whichever comes first: a test that holds a transaction open can
 * then go on whether the other side had to wait (the old code) or not.
 */
export async function blockedOrSettled(db: Database, pending: Promise<unknown>): Promise<void> {
  const settled = pending.then(
    () => 'settled' as const,
    () => 'settled' as const
  )
  let done = false
  void settled.then(() => {
    done = true
  })
  const blocked = (async () => {
    const deadline = Date.now() + 5_000
    while (!done) {
      try {
        await waitUntilBlocked(db, 50)
        return
      } catch {
        if (Date.now() > deadline) throw new Error('neither blocked nor settled after 5000 ms')
      }
    }
  })()
  await Promise.race([settled, blocked])
  // No probe left running once the caller goes on (and tears the app down).
  done = true
  await blocked.catch(() => {})
}

const WRITE_METHODS = new Set(['insert', 'update', 'del', 'delete', 'truncate'])

/**
 * A read replica that has not caught up, on any database: from now on,
 * every client `db.connection()` hands out in `dual` (or `read`) mode
 * answers a read of one of `tables` with no rows, as a replica that has
 * not applied the last commit does. A write-mode client
 * (`db.connection(name, { mode: 'write' })`) and a transaction read the
 * real rows. Writes are never touched. `hidden` lists each read the
 * replica answered; `restore()` puts `db.connection` back.
 */
export function replicaBehind(db: Database, tables: string[]) {
  const original = db.connection
  const hidden: string[] = []
  ;(db as any).connection = function (name?: string, options?: { mode?: 'read' | 'write' }) {
    const client = original.call(db, name, options)
    if (client.isTransaction || options?.mode === 'write') return client
    const knexQuery = client.knexQuery.bind(client)
    ;(client as any).knexQuery = () => {
      const builder: any = knexQuery()
      const then = builder.then
      builder.then = function (this: any, resolve: any, reject: any) {
        const table = this._single?.table
        if (!WRITE_METHODS.has(this._method) && tables.includes(table)) {
          hidden.push(table)
          return Promise.resolve([]).then(resolve, reject)
        }
        return then.call(this, resolve, reject)
      }
      return builder
    }
    return client
  }
  return {
    hidden,
    restore: () => {
      delete (db as any).connection
    },
  }
}

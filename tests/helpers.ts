import { IgnitorFactory } from '@adonisjs/core/factories'
import { defineConfig as defineLucidConfig } from '@adonisjs/lucid'
import { defineConfig as defineInertiaConfig } from '@adonisjs/inertia'
import { defineConfig as defineSessionConfig, stores } from '@adonisjs/session'
import { defineConfig as defineI18nConfig, formatters, loaders } from '@adonisjs/i18n'
import type { ProviderNode } from '@adonisjs/core/types/app'

import NotificationsProvider from '../providers/notifications_provider.ts'
import { defineConfig } from '../src/define_config.ts'
import type { InboxConfig } from '../src/types.ts'

export const BASE_URL = new URL('../', import.meta.url)

/**
 * The suite runs on SQLite in memory by default. `DB=pg` points it at a
 * Postgres instead (PG_HOST, PG_PORT, PG_USER, PG_PASSWORD, PG_DATABASE),
 * because that is what most apps run and the package writes some SQL by
 * hand: the upserts, the date formats, the JSON columns.
 */
const usePg = process.env.DB === 'pg'

const connections = usePg
  ? {
      primary: {
        client: 'pg' as const,
        connection: {
          host: process.env.PG_HOST ?? '127.0.0.1',
          port: Number(process.env.PG_PORT ?? 5432),
          user: process.env.PG_USER ?? 'root',
          password: process.env.PG_PASSWORD ?? 'root',
          database: process.env.PG_DATABASE ?? 'inbox_pkg_test',
        },
        migrations: { paths: ['tests/migrations'] },
      },
    }
  : {
      primary: {
        client: 'better-sqlite3' as const,
        connection: { filename: ':memory:' },
        useNullAsDefault: true,
        migrations: { paths: ['tests/migrations'] },
      },
    }

/**
 * Boots a real app with SQLite in memory, session, i18n and inertia, then
 * runs every migration found in tests/migrations.
 */
export async function setupApp(
  opts: {
    inbox?: InboxConfig
    providers?: ProviderNode['file'][]
    /** `memory` stores sessions where a test can read them, as the Japa session plugin does. */
    sessionStore?: 'cookie' | 'memory'
  } = {}
) {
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

  const app = ignitor.createApp('test')
  await app.init()
  await app.boot()
  await app.start(() => {})

  const db = await app.container.make('lucid.db')
  const { MigrationRunner } = await import('@adonisjs/lucid/migration')
  if (usePg) {
    const database = String(connections.primary.connection.database)
    if (!database.endsWith('_test')) {
      throw new Error(`Refusing to reset "${database}": the test database name must end in _test`)
    }
    // Every app of the suite expects an empty database, which SQLite in
    // memory gives for free.
    await db.rawQuery(
      'DROP TABLE IF EXISTS inbox_notifications, adonis_schema, adonis_schema_versions CASCADE'
    )
  }
  const migrator = new MigrationRunner(db, app, { direction: 'up', connectionName: 'primary' })
  await migrator.run()

  return { app, db }
}

export async function teardownApp(app: Awaited<ReturnType<typeof setupApp>>['app']) {
  await app.terminate()
}

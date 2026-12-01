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
 * Boots a real app with SQLite in memory, session, i18n and inertia, then
 * runs every migration found in tests/migrations.
 */
export async function setupApp(
  opts: { inbox?: InboxConfig; providers?: ProviderNode['file'][] } = {}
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
          connection: 'sqlite',
          connections: {
            sqlite: {
              client: 'better-sqlite3',
              connection: { filename: ':memory:' },
              useNullAsDefault: true,
              migrations: { paths: ['tests/migrations'] },
            },
          },
        }),
        session: defineSessionConfig({
          enabled: true,
          age: '2h',
          cookie: {},
          store: 'cookie',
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
  const migrator = new MigrationRunner(db, app, { direction: 'up', connectionName: 'sqlite' })
  await migrator.run()

  return { app, db }
}

export async function teardownApp(app: Awaited<ReturnType<typeof setupApp>>['app']) {
  await app.terminate()
}

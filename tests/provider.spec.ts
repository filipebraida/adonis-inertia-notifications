import { test } from '@japa/runner'
import { IgnitorFactory } from '@adonisjs/core/factories'
import { defineConfig as defineLucidConfig } from '@adonisjs/lucid'

import NotificationsProvider from '../providers/notifications_provider.ts'
import { defineConfig } from '../src/define_config.ts'
import { InboxManager } from '../src/inbox/inbox_manager.js'
import type { InboxConfig } from '../src/types.ts'
import { BASE_URL, setupApp, teardownApp } from './helpers.js'

test.group('NotificationsProvider', () => {
  test('registers inbox.manager with the configured values', async ({ assert }) => {
    const { app } = await setupApp({ inbox: { perPage: 30 } })
    const manager = await app.container.make('inbox.manager')
    assert.instanceOf(manager, InboxManager)
    assert.equal(manager.config.table, 'inbox_notifications')
    assert.equal(manager.config.perPage, 30)
    await teardownApp(app)
  })

  test('falls back to the defaults when config/inbox is missing', async ({ assert }) => {
    const { app } = await setupApp()
    const manager = await app.container.make('inbox.manager')
    assert.equal(manager.config.perPage, 20)
    await teardownApp(app)
  })
})

/**
 * Boots an app whose primary connection uses the given client, without
 * migrations or any query: only the connection config is read at boot, so
 * a client whose driver is not even installed (mssql) boots or fails on
 * the config alone.
 */
async function bootWith(client: string, inbox: InboxConfig) {
  const ignitor = new IgnitorFactory()
    .withCoreConfig()
    .withCoreProviders()
    .merge({
      rcFileContents: {
        providers: [
          () => import('@adonisjs/lucid/database_provider'),
          () => Promise.resolve({ default: NotificationsProvider }),
        ],
      },
      config: {
        database: defineLucidConfig({
          connection: 'primary',
          connections: { primary: { client: client as any, connection: {} } as any },
        }),
        inbox: defineConfig(inbox),
      },
    })
    .create(BASE_URL)
  const app = ignitor.createApp('test')
  await app.init()
  try {
    await app.boot()
  } finally {
    await app.terminate().catch(() => {})
  }
}

test.group('NotificationsProvider | tab meta and the database', () => {
  const metaTab: InboxConfig = {
    tabs: [{ key: 'prod', label: 'Prod', meta: { env: 'prod' } }],
  }

  test('a meta tab on a database without JSON support fails at boot', async ({ assert }) => {
    for (const client of ['mssql', 'oracledb', 'redshift']) {
      await assert.rejects(
        () => bootWith(client, metaTab),
        `adonis-inertia-notifications: tab meta is not supported on ${client}`
      )
    }
  })

  test('supported databases, category-only tabs and no tabs boot fine', async ({ assert }) => {
    for (const client of ['pg', 'postgres', 'mysql2', 'better-sqlite3', 'sqlite3', 'libsql']) {
      await assert.doesNotReject(() => bootWith(client, metaTab), client)
    }
    await assert.doesNotReject(() =>
      bootWith('mssql', { tabs: [{ key: 'ops', label: 'Ops', category: 'ops' }] })
    )
    await assert.doesNotReject(() => bootWith('mssql', {}))
  })
})

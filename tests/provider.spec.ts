import { createHash, createHmac } from 'node:crypto'
import { test } from '@japa/runner'
import { IgnitorFactory } from '@adonisjs/core/factories'
import { Secret } from '@adonisjs/core/helpers'
import { defineConfig as defineHttpConfig } from '@adonisjs/core/http'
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

  test('keys the inbox identity with app.appKey when the app has one', async ({ assert }) => {
    const appKey = 'a-test-app-key-of-at-least-32-chars'
    const target = { type: 'users', id: '1', tenantId: null }
    // Mirrors InboxManager.identityOf: length-prefixed parts, cut to 128 bits.
    const input = 'inbox-identity|5:users|1:1|0:'
    const keyed = createHmac('sha256', appKey).update(input).digest().subarray(0, 16)
    const unkeyed = createHash('sha256').update(input).digest().subarray(0, 16)

    // AdonisJS 7 hands the key over as a Secret, which the provider unwraps.
    const identity = await bootWith('better-sqlite3', {}, new Secret(appKey))
    assert.equal(identity(target), keyed.toString('base64url'))
    assert.notEqual(identity(target), unkeyed.toString('base64url'))

    // The same app without a key takes the plain hash.
    const plain = await bootWith('better-sqlite3', {})
    assert.equal(plain(target), unkeyed.toString('base64url'))
  })
})

/**
 * Boots an app whose primary connection uses the given client, without
 * migrations or any query: only the connection config is read at boot, so
 * a client whose driver is not even installed (mssql) boots or fails on
 * the config alone.
 */
async function bootWith(
  client: string,
  inbox: InboxConfig,
  appKey?: unknown
): Promise<InboxManager['identityOf']> {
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
        // The merge replaces the core `app` config whole, so it is restated.
        ...(appKey === undefined
          ? {}
          : { app: { appUrl: 'http://localhost:3333', http: defineHttpConfig({}), appKey } }),
      },
    })
    .create(BASE_URL)
  const app = ignitor.createApp('test')
  await app.init()
  try {
    await app.boot()
    const manager = await app.container.make('inbox.manager')
    return (target) => manager.identityOf(target)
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

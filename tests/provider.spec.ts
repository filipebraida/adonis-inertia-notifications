import { createHash, createHmac } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from '@japa/runner'
import { IgnitorFactory } from '@adonisjs/core/factories'
import { Secret } from '@adonisjs/core/helpers'
import { defineConfig as defineHttpConfig } from '@adonisjs/core/http'
import { defineConfig as defineLucidConfig } from '@adonisjs/lucid'

import NotificationsProvider from '../providers/notifications_provider.ts'
import { generateVapidKeys } from '../src/push/keys.ts'
import { defineConfig } from '../src/define_config.ts'
import { setLuxonImporter } from '../src/digests/luxon.ts'
import { InboxManager } from '../src/inbox/inbox_manager.js'
import { InboxAnnouncement } from '../src/announcements/models/inbox_announcement.js'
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

  // Stage 7, Task 0: the announcements model follows the configured table,
  // as the digest items one does.
  test('points the announcements model at the configured table', async ({ assert }) => {
    const { app } = await setupApp({ inbox: { announcementsTable: 'notices' } })
    try {
      assert.equal(InboxAnnouncement.table, 'notices')
    } finally {
      await teardownApp(app)
    }
    const { app: other } = await setupApp()
    try {
      assert.equal(InboxAnnouncement.table, 'inbox_announcements')
    } finally {
      await teardownApp(other)
    }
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

test.group('NotificationsProvider | the resolved config', () => {
  // Fails if the provider resolves the config of `config/inbox.ts` again:
  // that second pass refused a configured group when no category offers a
  // channel.
  test('boots with a grouped category that offers no channel', async ({ assert }) => {
    await assert.doesNotReject(() =>
      bootWith('better-sqlite3', {
        categories: { billing: { label: 'Billing', group: 'work', channels: [] } },
        preferences: { channels: { inbox: {} }, groups: { work: { label: 'Work' } } },
      })
    )
  })
})

/**
 * Boots an app with the given inbox config and Facteur's (`notifications`),
 * and returns the warnings the logger received.
 */
async function warningsAtBoot(inbox: InboxConfig, notifications?: unknown): Promise<string[]> {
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
          connections: { primary: { client: 'better-sqlite3', connection: {} } as any },
        }),
        inbox: defineConfig(inbox),
        ...(notifications === undefined ? {} : { notifications }),
      },
    })
    .create(BASE_URL)
  const app = ignitor.createApp('test')
  await app.init()
  const warnings: string[] = []
  app.container.resolving('logger', (logger: any) => {
    const warn = logger.warn.bind(logger)
    logger.warn = (...args: unknown[]) => {
      warnings.push(args.map((arg) => (typeof arg === 'string' ? arg : '')).join(' '))
      return warn(...args)
    }
  })
  try {
    await app.boot()
    return warnings
  } finally {
    await app.terminate().catch(() => {})
  }
}

test.group('NotificationsProvider | preference channels and Facteur', () => {
  const categories = { billing: { label: 'Billing' } }
  const facteur = { channels: { inbox: {}, mail: {} } }

  // Final review M2: fails if a column whose `via` names no Facteur channel boots
  // silently: its switches save and never skip a send.
  test('a preference channel naming an unknown Facteur channel logs one warning naming it', async ({
    assert,
  }) => {
    const warnings = await warningsAtBoot(
      { categories, preferences: { channels: { inbox: {}, email: {}, sms: { via: ['texts'] } } } },
      facteur
    )
    const ours = warnings.filter((w) => w.includes('adonis-inertia-notifications'))
    assert.lengthOf(ours, 2)
    assert.match(ours[0], /"email".*"email"/)
    assert.match(ours[1], /"sms".*"texts"/)
  })

  // Fails if known channels warn, or if the check runs without Facteur's config.
  test('known channels, and an app without Facteur config, warn nothing', async ({ assert }) => {
    const config = { categories, preferences: { channels: { inbox: {}, mail: {} } } }
    const known = await warningsAtBoot(config, facteur)
    assert.isEmpty(known.filter((w) => w.includes('adonis-inertia-notifications')))
    const unseen = await warningsAtBoot(
      { categories, preferences: { channels: { email: {} } } },
      undefined
    )
    assert.isEmpty(unseen.filter((w) => w.includes('adonis-inertia-notifications')))
  })
})

test.group('NotificationsProvider | web push', () => {
  const subject = 'mailto:ops@acme.test'

  // Decision 14 of Stage 5: `push` in a column's via is web push, not a Facteur channel.
  test('a column covering "push" warns nothing while push is configured', async ({ assert }) => {
    const warnings = await warningsAtBoot(
      {
        categories: { billing: { label: 'Billing' } },
        preferences: { channels: { inbox: {}, push: { via: ['push'] } } },
        push: { ...generateVapidKeys(), subject },
      },
      { channels: { inbox: {} } }
    )
    assert.isEmpty(warnings.filter((w) => w.includes('adonis-inertia-notifications')))
  })

  // Decision 18 of Stage 5: keys that are not one pair stop the boot, with
  // the fix, and no message quotes a key.
  test('VAPID keys that are not one P-256 pair stop the boot, saying how to fix them', async ({
    assert,
  }) => {
    const keys = generateVapidKeys()
    const other = generateVapidKeys()
    const cases: Array<[Record<string, string>, RegExp]> = [
      [{ ...keys, privateKey: other.privateKey }, /not one P-256 pair/],
      [{ ...keys, privateKey: 'not-a-key' }, /VAPID_PRIVATE_KEY/],
      [{ ...keys, publicKey: keys.publicKey.slice(0, 30) }, /VAPID_PUBLIC_KEY/],
      [{ ...keys, privateKey: Buffer.alloc(32, 0).toString('base64url') }, /VAPID_PRIVATE_KEY/],
    ]
    for (const [pair, expected] of cases) {
      const error = await bootWith('better-sqlite3', { push: { ...pair, subject } as any }).then(
        () => null,
        (failure: any) => failure
      )
      assert.isNotNull(error, String(expected))
      assert.equal(error.code, 'E_INBOX_INVALID_CONFIG')
      assert.match(error.message, expected)
      assert.include(error.message, 'node ace inbox:push:vapid')
      for (const secret of [keys.privateKey, other.privateKey, keys.publicKey]) {
        assert.notInclude(error.message, secret)
      }
    }
    await assert.doesNotReject(() => bootWith('better-sqlite3', { push: { ...keys, subject } }))
  })

  // Task 2 review M3: a machine without the keys boots, push off, and says so once.
  test('a push block without keys and subject boots with push off and one warning', async ({
    assert,
  }) => {
    const warnings = await warningsAtBoot(
      {
        categories: { billing: { label: 'Billing' } },
        preferences: { channels: { inbox: {}, push: { via: ['push'] } } },
        push: { publicKey: undefined, privateKey: undefined, subject: undefined } as any,
      },
      { channels: { inbox: {} } }
    )
    const ours = warnings.filter((w) => w.includes('adonis-inertia-notifications'))
    assert.lengthOf(ours, 1)
    assert.include(ours[0], 'web push is off')
    assert.include(ours[0], 'VAPID_PUBLIC_KEY')
    const quiet = await warningsAtBoot({ push: { ...generateVapidKeys(), subject } })
    assert.isEmpty(quiet.filter((w) => w.includes('adonis-inertia-notifications')))
  })

  // Off = zero cost: no key check, no file read.
  test('without push nothing about it is read at boot', async ({ assert }) => {
    for (const [inbox, worker] of [
      [{}, false],
      [{ push: { ...generateVapidKeys(), subject } }, true],
    ] as const) {
      const { app } = await setupApp({ inbox })
      try {
        const manager = await app.container.make('inbox.manager')
        const source = manager.push.workerSource()
        if (worker) assert.include(source!, "addEventListener('install'")
        else assert.isNull(source)
      } finally {
        await teardownApp(app)
      }
    }
  })
})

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

/**
 * Boots an app with the given inbox config and, when `limiter` is given, a
 * provider that binds it as `limiter.manager` (as `@adonisjs/limiter`'s
 * does). `limiter` may be a factory that throws, to prove it is never made.
 */
async function bootWithLimiter(
  inbox: InboxConfig,
  limiter?: () => unknown,
  inspect?: (app: any) => Promise<void>
) {
  const limiterProvider = class {
    constructor(protected app: any) {}
    register() {
      this.app.container.singleton('limiter.manager', limiter!)
    }
  }
  const ignitor = new IgnitorFactory()
    .withCoreConfig()
    .withCoreProviders()
    .merge({
      rcFileContents: {
        providers: [
          () => import('@adonisjs/lucid/database_provider'),
          ...(limiter ? [() => Promise.resolve({ default: limiterProvider })] : []),
          () => Promise.resolve({ default: NotificationsProvider }),
        ],
      },
      config: {
        database: defineLucidConfig({
          connection: 'primary',
          connections: { primary: { client: 'better-sqlite3', connection: {} } as any },
        }),
        inbox: defineConfig(inbox),
      },
    })
    .create(BASE_URL)
  const app = ignitor.createApp('test')
  await app.init()
  try {
    await app.boot()
    if (inspect) await inspect(app)
  } finally {
    await app.terminate().catch(() => {})
  }
}

test.group('NotificationsProvider | throttle and @adonisjs/limiter', () => {
  const throttle: InboxConfig = { throttle: { comments: { limit: 3, seconds: 60 } } }
  const fakeLimiter = () => ({
    config: { default: 'memory', stores: { memory: {} } },
    use: () => ({ increment: async () => ({ consumed: 1 }) }),
  })

  // Fails if a configured throttle without a limiter boots (it would never count).
  test('a throttle without @adonisjs/limiter fails at boot, saying how to install it', async ({
    assert,
  }) => {
    const error = await bootWithLimiter(throttle).then(
      () => null,
      (reason) => reason
    )
    assert.equal(error?.code, 'E_INBOX_INVALID_CONFIG')
    assert.include(error?.message, '"throttle" needs @adonisjs/limiter')
    assert.include(error?.message, 'node ace add @adonisjs/limiter')
  })

  // Fails if the limiter is resolved when no throttle is configured.
  test('without a throttle the limiter is never touched', async ({ assert }) => {
    const broken = () => {
      throw new Error('the limiter was made')
    }
    await assert.doesNotReject(() => bootWithLimiter({}))
    await assert.doesNotReject(() => bootWithLimiter({ throttle: {} }))
    await assert.doesNotReject(() => bootWithLimiter({}, broken))
  })

  // Fails if a throttle with a limiter installed does not boot.
  test('a throttle with @adonisjs/limiter installed boots', async ({ assert }) => {
    await assert.doesNotReject(() => bootWithLimiter(throttle, fakeLimiter))
  })

  // Fails if an unknown throttleStore is left to fail on every send.
  test('a throttleStore the limiter does not have fails at boot', async ({ assert }) => {
    await assert.rejects(
      () => bootWithLimiter({ ...throttle, throttleStore: 'redis' }, fakeLimiter),
      /throttleStore "redis" is not a store of config\/limiter.ts/
    )
  })
})

// Stage 6, Task 1 (decision 10): luxon is an optional peer, imported only
// while digests or notification hours are on.
test.group('NotificationsProvider | luxon', (group) => {
  group.each.teardown(() => setLuxonImporter(null))

  const digests: InboxConfig = {
    categories: { team: { label: 'Team', digest: true } },
    preferences: { channels: { inbox: {}, mail: {} } },
    digests: { url: 'https://app.acme.test', notifiableOf: () => null },
  }
  // The hours alone: they need the preferences table, as digests do.
  const hours: InboxConfig = {
    categories: { team: { label: 'Team' } },
    preferences: { channels: { mail: {} } },
    notificationHours: {},
  }

  test('digests or hours without luxon fail at boot, saying how to install it', async ({
    assert,
  }) => {
    setLuxonImporter(async () => {
      throw Object.assign(new Error("Cannot find package 'luxon'"), {
        code: 'ERR_MODULE_NOT_FOUND',
      })
    })
    for (const inbox of [digests, hours] as InboxConfig[]) {
      const error = await bootWithLimiter(inbox).then(
        () => null,
        (reason) => reason
      )
      assert.equal(error?.code, 'E_INBOX_INVALID_CONFIG', JSON.stringify(Object.keys(inbox)))
      assert.include(error?.message, 'luxon')
      assert.include(error?.message, 'install luxon')
    }
  })

  test('without digests or hours luxon is never imported', async ({ assert }) => {
    let imported = 0
    setLuxonImporter(async () => {
      imported++
      throw new Error('luxon was imported')
    })
    await assert.doesNotReject(() => bootWithLimiter({}))
    await assert.doesNotReject(() => bootWithLimiter({ notificationHours: false }))
    assert.equal(imported, 0)
  })

  test('the package declares luxon as an optional peer', async ({ assert }) => {
    const pkg = JSON.parse(await readFile(new URL('package.json', BASE_URL), 'utf8'))
    assert.equal(pkg.peerDependencies.luxon, '^3.0.0')
    assert.deepEqual(pkg.peerDependenciesMeta.luxon, { optional: true })
    // Decision 24: mail only to test the default digest mail.
    assert.property(pkg.devDependencies, '@adonisjs/mail')
    assert.notProperty(pkg.dependencies, '@adonisjs/mail')
  })

  test('digests and hours boot with luxon installed', async ({ assert }) => {
    await assert.doesNotReject(() => bootWithLimiter({ ...digests, notificationHours: {} }))
  })

  // Stage 6, Task 2: the manager keeps the time math made at boot, only
  // while digests or hours are on.
  test('the manager holds the time math only while digests or hours are on', async ({ assert }) => {
    const seen: Array<unknown> = []
    const keep = async (app: any) => {
      const manager = await app.container.make('inbox.manager')
      seen.push(manager.zoneMath)
    }
    await bootWithLimiter(hours, undefined, keep)
    await bootWithLimiter(digests, undefined, keep)
    await bootWithLimiter({}, undefined, keep)
    assert.isFunction((seen[0] as any)?.withinHours)
    assert.isFunction((seen[1] as any)?.nextDigestAt)
    assert.isNull(seen[2])
  })
})

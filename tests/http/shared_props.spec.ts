import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from '@japa/runner'
import { HttpContextFactory, RequestFactory } from '@adonisjs/core/factories/http'
import type { HttpContext } from '@adonisjs/core/http'
import { symbols } from '@adonisjs/inertia'
import { InertiaFactory } from '@adonisjs/inertia/factories'
import type { AlwaysProp, PageProps } from '@adonisjs/inertia/types'

import { shareInbox } from '../../src/http/shared_props.js'
import { SCOPE_CASES } from '../fixtures/scope_cases.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import { generateVapidKeys } from '../../src/push/keys.js'
import { endpointHash, PUSH_DEVICE_COOKIE } from '../../src/push/push_manager.js'
import type { InboxBroadcaster, InboxConfig, NotifiableRef } from '../../src/types.js'
import { TIME_ZONE_COOKIE, type InboxSharedProp } from '../../src/wire.js'
import { setupApp, teardownApp } from '../helpers.js'

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'))

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
// Opaque for clients; today the newest updated_at, the row count and the counts of
// read, archived and snoozed rows.
const REVISION = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z#\d+\.\d+\.\d+\.\d+$/
/** Statements of the shared prop on a plain config: the counts, latestIds and the revision. */
const SHARED_STATEMENTS = 3

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }

const CENTER: InboxConfig = {
  categories: { billing: { label: 'inbox.categories.billing' }, security: { label: 'Security' } },
  categoryFilter: true,
  tabs: [{ key: 'urgent', label: 'Urgent', category: 'security', meta: { urgent: true } }],
}

/** Stands in for `ctx.i18n`: only the keys below exist. */
const MESSAGES: Record<string, string> = { 'inbox.categories.billing': 'Cobrança' }
function withI18n(ctx: HttpContext) {
  Object.defineProperty(ctx, 'i18n', {
    configurable: true,
    value: {
      hasMessage: (key: string) => Object.hasOwn(MESSAGES, key),
      formatMessage: (key: string) => MESSAGES[key],
      formatRawMessage: (text: string) => text,
    },
  })
  return ctx
}

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

async function setup(inbox?: InboxConfig) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')

  async function seed(target: NotifiableRef, n: number) {
    const ids: string[] = []
    for (let i = 0; i < n; i++) {
      ids.push((await manager.store(target, InboxMessage.make(`Item ${i}`).type('test')))!.id)
    }
    return ids
  }
  return { app, db, manager, seed }
}

/**
 * A request context with an optional fake auth and, unless turned off, an
 * Inertia instance the way the Inertia middleware attaches it.
 */
function makeCtx(opts: { auth?: unknown; url?: string; inertia?: boolean } = {}): HttpContext {
  const request = new RequestFactory().merge({ url: opts.url ?? '/' }).create()
  const ctx = new HttpContextFactory().merge({ request }).create()
  if ('auth' in opts) (ctx as any).auth = opts.auth
  if (opts.inertia !== false) {
    ;(ctx as any).inertia = new InertiaFactory().merge({ ctx }).create()
  }
  return ctx
}

const withUser = (id: number | string = 1) => ({ user: { id } })

/** What a logger would write of `value`: an error's message, stack and own fields too. */
function dump(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v instanceof Error ? { ...v, message: v.message, stack: v.stack } : v
  )
}

/** Resolves the lazy value of an always prop, as Inertia does when rendering. */
async function resolve(prop: any) {
  ensureAlways(prop)
  return typeof prop.value === 'function' ? await prop.value() : prop.value
}
function ensureAlways(prop: any) {
  if (!prop || prop[symbols.ALWAYS_PROP] !== true) throw new Error('not an always prop')
}

test.group('shareInbox', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('matches the shared prop shape for a user with 3 unread items', async ({ assert }) => {
    const { seed, manager } = await setup(CENTER)
    const ids = await seed(me, 3)
    const bill = await manager.store(me, InboxMessage.make('Bill').type('test').category('billing'))
    const alert = await manager.store(
      me,
      InboxMessage.make('Alert').type('test').category('security').with({ urgent: true })
    )
    // Read: still listed, counted nowhere.
    const read = await manager.store(me, InboxMessage.make('Old').type('test').category('billing'))
    await manager.mark(me, [read!.id], 'read')
    ids.push(bill!.id, alert!.id, read!.id)
    await seed({ type: 'users', id: '2', tenantId: null }, 2)

    const shared = shareInbox(withI18n(makeCtx({ auth: withUser() })))
    assert.deepEqual(Object.keys(shared), ['inbox'])
    const value = await resolve(shared.inbox)

    const expected = fixture('shared_prop.json')
    assert.sameMembers(Object.keys(value), Object.keys(expected))
    for (const id of value.latestIds) assert.match(id, UUID)
    assert.match(value.revision, REVISION)
    assert.isNumber(value.counts.at)
    assert.match(value.identity, /^[A-Za-z0-9_-]{22}$/)
    assert.deepEqual(value, {
      ...expected,
      identity: value.identity,
      counts: { ...expected.counts, at: value.counts.at, latest: value.latestIds[0] },
      latestIds: [...ids].reverse().slice(0, 5),
      revision: value.revision,
    })
  })

  test('without categories or tabs it sends empty lists and the defaults', async ({ assert }) => {
    const { seed } = await setup()
    await seed(me, 1)
    const value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.deepEqual(value.categories, [])
    assert.deepEqual(value.tabs, [])
    assert.isFalse(value.categoryFilter)
    assert.deepEqual(value.filterCategories, [])
    assert.isTrue(value.selectable)
    assert.sameMembers(Object.keys(value.counts), ['unread', 'unseen', 'at', 'latest', 'visible'])
  })

  test('category and tab labels go through the translation rule', async ({ assert }) => {
    const { app } = await setup({ ...CENTER, translate: false })
    void app
    const value = await resolve(shareInbox(withI18n(makeCtx({ auth: withUser() }))).inbox)
    // With translate: false the label goes out as written.
    assert.equal(value.categories[0].label, 'inbox.categories.billing')
  })

  // Fails if the client cannot tell that preferences are on, or an app
  // without them sees a new key.
  test('preferences: true while preferences are on, absent otherwise', async ({ assert }) => {
    await setup({
      categories: { billing: { label: 'Billing' } },
      preferences: { channels: { inbox: {} } },
    })
    const on = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.isTrue(on.preferences)
    for (const app of apps.splice(0)) await teardownApp(app)

    // A channel with no category offering it: still off.
    await setup({
      categories: { billing: { label: 'Billing', channels: [] } },
      preferences: { channels: { inbox: {} } },
    })
    const off = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.notProperty(off, 'preferences')
  })

  // Fails if the presets are missing while pausing is on, if the pause is
  // not in the counts, or if an app without pausing gets a new key (its
  // prop stays as it was before pausing existed).
  test('pause: the presets while pausing is on, absent otherwise; the end in the counts', async ({
    assert,
  }) => {
    const { manager } = await setup({ pause: { presets: [15, 'tomorrow'] } })
    const before = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.deepEqual(before.pause, { presets: [15, 'tomorrow'] })
    assert.isNull(before.counts.pausedUntil)

    const until = new Date(Date.now() + 3_600_000)
    await manager.pause(me, until)
    const during = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.equal(during.counts.pausedUntil, until.toISOString())
    for (const app of apps.splice(0)) await teardownApp(app)

    const off = await setup()
    await off.manager.pause(me, until)
    const value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.notProperty(value, 'pause')
    assert.notProperty(value.counts, 'pausedUntil')
  })

  test("timeZone: the browser's zone from its cookie, absent without one or for an unknown one", async ({
    assert,
  }) => {
    await setup()
    const withCookie = (value: string) => {
      const ctx = makeCtx({ auth: withUser() })
      ctx.request.request.headers.cookie = `${TIME_ZONE_COOKIE}=${value}`
      return ctx
    }
    const zoneOf = async (ctx: HttpContext) => {
      const value = await resolve(shareInbox(ctx).inbox)
      return value.timeZone
    }

    // As the client writes it: URI-encoded.
    assert.equal(await zoneOf(withCookie('America%2FSao_Paulo')), 'America/Sao_Paulo')
    assert.isUndefined(await zoneOf(withCookie('Mars%2FOlympus')))
    assert.isUndefined(await zoneOf(makeCtx({ auth: withUser() })))
  })

  test('selectable follows the config', async ({ assert }) => {
    await setup({ selectable: false })
    const value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.isFalse(value.selectable)
  })

  test('identity: one opaque key per notifiable and tenant, the same on every request', async ({
    assert,
  }) => {
    const { manager } = await setup()
    manager.resolveContextUsing((ctx) => ctx.request.header('x-tenant') ?? null)
    const of = async (user: number | string, tenant?: string) => {
      const ctx = makeCtx({ auth: withUser(user) })
      if (tenant) ctx.request.request.headers['x-tenant'] = tenant
      const value = await resolve(shareInbox(ctx).inbox)
      return value.identity as string
    }

    const one = await of(1)
    assert.match(one, /^[A-Za-z0-9_-]{22}$/)
    // The same user: the same key, request after request.
    assert.equal(await of(1), one)
    assert.equal(await of('1'), one)
    // Another user, another tenant, the same user in two tenants: all apart.
    const keys = [
      one,
      await of(2),
      await of(1, 'org-1'),
      await of(1, 'org-2'),
      await of(2, 'org-1'),
    ]
    assert.lengthOf(new Set(keys), keys.length)
    assert.equal(await of(1, 'org-1'), keys[2])
    // An id that is another's prefix does not collide through the separator.
    assert.notEqual(await of(11), await of(1, '1'))
  })

  test('identity: follows the notifiable type and never carries the raw ids', async ({
    assert,
  }) => {
    const { manager } = await setup()
    const identityOf = async () => {
      const value = await resolve(shareInbox(makeCtx({ auth: withUser(4242) })).inbox)
      return value.identity as string
    }
    const user = await identityOf()
    manager.resolveNotifiableUsing(() => ({ type: 'admins', id: 4242 }))
    const admin = await identityOf()
    assert.notEqual(admin, user)
    for (const key of [user, admin]) {
      assert.notInclude(key, '4242')
      assert.notInclude(key, 'users')
      assert.notInclude(Buffer.from(key, 'base64url').toString('latin1'), '4242')
    }
    assert.equal(manager.identityOf({ type: 'users', id: '4242', tenantId: null }), user)
  })

  test('identity: keyed with the app key, so it cannot be recomputed from the ids alone', async ({
    assert,
  }) => {
    const { manager } = await setup()
    const target = { type: 'users', id: '1', tenantId: null }
    const first = manager.identityOf(target)
    manager.setIdentitySecret('another-app-key')
    const second = manager.identityOf(target)
    assert.notEqual(second, first)
    manager.setIdentitySecret(null)
    assert.notEqual(manager.identityOf(target), second)
  })

  test('categoryFilter as a list: the chips are that subset, in its order, with its labels', async ({
    assert,
  }) => {
    const { manager } = await setup({
      ...CENTER,
      categoryFilter: [{ key: 'security', label: 'inbox.categories.billing' }, 'billing'],
    })
    await manager.store(me, InboxMessage.make('Bill').type('test').category('billing'))
    const value = await resolve(shareInbox(withI18n(makeCtx({ auth: withUser() }))).inbox)
    assert.isTrue(value.categoryFilter)
    assert.deepEqual(value.filterCategories, [
      // Its own label, translated like a category's.
      { key: 'security', label: 'Cobrança', unread: 0 },
      // No label: the configured category's.
      { key: 'billing', label: 'Cobrança', unread: 1 },
    ])
    // Every configured category is still counted and named.
    assert.deepEqual(
      value.categories.map((c: { key: string }) => c.key),
      ['billing', 'security']
    )
  })

  test('categoryFilter true is every configured category; false is none', async ({ assert }) => {
    await setup({ ...CENTER, categoryFilter: true })
    const on = await resolve(shareInbox(withI18n(makeCtx({ auth: withUser() }))).inbox)
    assert.deepEqual(on.filterCategories, on.categories)
    for (const app of apps.splice(0)) await teardownApp(app)

    await setup({ ...CENTER, categoryFilter: false })
    const off = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.isFalse(off.categoryFilter)
    assert.deepEqual(off.filterCategories, [])
  })

  test('latestIds keeps the 5 newest visible items; revision counts archived ones', async ({
    assert,
  }) => {
    const { seed, manager, db } = await setup()
    const ids = await seed(me, 7)
    // Archived: out of latestIds, but its change still moves the revision.
    await manager.mark(me, [ids[6]], 'archive')
    await db
      .from('inbox_notifications')
      .where('id', ids[6])
      .update({ updated_at: sqlDateTime(db.connection(), new Date('2030-01-02T03:04:05.000Z')) })

    const value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.deepEqual(value.latestIds, [ids[5], ids[4], ids[3], ids[2], ids[1]])
    assert.equal(value.revision, '2030-01-02T03:04:05.000Z#7.0.1.0')
    assert.equal(value.counts.unread, 6)
  })

  // Fails if latestIds judges a snooze by the
  // real clock while the counts judge it by the manager's: an item whose
  // snooze is over for the real clock but not for the manager's would be
  // listed while the counts still see it snoozed.
  test("latestIds judges a snooze by the manager's clock", async ({ assert }) => {
    const { seed, manager, db } = await setup()
    const ids = await seed(me, 2)
    const now = Date.now()
    manager[INBOX_TEST_HOOKS]().setClock(() => now - 2 * 3_600_000)
    await db
      .from('inbox_notifications')
      .where('id', ids[1])
      .update({ snoozed_until: sqlDateTime(db.connection(), new Date(now - 3_600_000)) })

    const value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.deepEqual(value.latestIds, [ids[0]])
  })

  test('revision changes when an item is deleted', async ({ assert }) => {
    const { seed, manager, db } = await setup()
    const ids = await seed(me, 3)
    // Same second for every row, as on SQLite/MySQL within one second: the
    // newest updated_at alone cannot tell that a row went away.
    await db
      .from('inbox_notifications')
      .update({ updated_at: sqlDateTime(db.connection(), new Date('2030-01-02T03:04:05.000Z')) })

    const before = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    await manager.mark(me, [ids[0]], 'delete')
    const after = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.notEqual(after.revision, before.revision)
  })

  // Fails if the revision misses a change made in the same second as the newest write
  // (second precision on SQLite and MySQL): a read, an archive and a snooze each move it,
  // whatever the clock says, as a delete does.
  test('revision changes on a read, an archive or a snooze within the same second', async ({
    assert,
  }) => {
    const { seed, manager, db } = await setup({ actions: { archive: true, snooze: true } })
    const ids = await seed(me, 4)
    // Every row written at one instant, later than the changes below will stamp: the
    // newest updated_at cannot move, as with several writes inside one second.
    await db
      .from('inbox_notifications')
      .update({ updated_at: sqlDateTime(db.connection(), new Date('2030-01-02T03:04:05.000Z')) })
    const steps: Array<[string, () => Promise<unknown>]> = [
      ['read', () => manager.mark(me, [ids[0]], 'read')],
      ['archive', () => manager.mark(me, [ids[1]], 'archive')],
      ['snooze', () => manager.snooze(me, [ids[2]], new Date(Date.now() + 3_600_000))],
    ]
    for (const [name, step] of steps) {
      const before = await manager.revision(me)
      await step()
      assert.notEqual(await manager.revision(me), before, name)
    }
  })

  // Fails if the shared prop costs more statements than its counts, its latestIds and one
  // for the revision (it was two before).
  test('reads the revision in one statement', async ({ assert }) => {
    const { db, seed } = await setup()
    await seed(me, 2)
    const statements: string[] = []
    const listener = (query: { sql: string }) => statements.push(query.sql)
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    try {
      await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    } finally {
      knex.off('query', listener)
    }
    assert.lengthOf(statements, SHARED_STATEMENTS, statements.join('\n'))
  })

  test('a user with no items gets zero counts and a null revision', async ({ assert }) => {
    await setup()
    const value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.deepEqual(value.latestIds, [])
    assert.isNull(value.revision)
    assert.containsSubset(value.counts, { unread: 0, unseen: 0 })
  })

  test('runs its queries one after another', async ({ assert }) => {
    const { db, seed } = await setup()
    await seed(me, 2)

    // Inside a transaction every query shares one pg client, and pg rejects
    // (pg@9) or warns about a query sent while another runs. SQLite queues
    // them silently, so overlap is observed where it starts: a connection
    // asked for while another is still held.
    const knexClient = (db.connection().getWriteClient() as any).client
    const acquire = knexClient.acquireConnection
    const release = knexClient.releaseConnection
    let held = 0
    let maxHeld = 0
    knexClient.acquireConnection = function (...args: unknown[]) {
      held++
      maxHeld = Math.max(maxHeld, held)
      return acquire.apply(this, args)
    }
    knexClient.releaseConnection = function (...args: unknown[]) {
      held--
      return release.apply(this, args)
    }
    try {
      const value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
      assert.equal(value.counts.unread, 2)
    } finally {
      knexClient.acquireConnection = acquire
      knexClient.releaseConnection = release
    }
    assert.equal(maxHeld, 1)
  })

  test('is null without auth or without a user, and runs no query', async ({ assert }) => {
    const { manager } = await setup()
    // Any query would blow up here.
    const boom = () => {
      throw new Error('queried')
    }
    manager.counts = boom as any
    manager.query = boom as any
    manager.targetFor = boom as any

    let checked = false
    const contexts = [
      makeCtx(),
      makeCtx({ auth: undefined }),
      makeCtx({ auth: { user: undefined } }),
      makeCtx({ auth: { user: null } }),
      // A silent check would load the user: shareInbox must not trigger it.
      makeCtx({
        auth: {
          user: undefined,
          check: async () => {
            checked = true
          },
        },
      }),
    ]
    for (const ctx of contexts) {
      const shared = shareInbox(ctx)
      assert.isNull(await resolve(shared.inbox))
    }
    assert.isFalse(checked)
  })

  test('uses the notifiable resolver when one is set', async ({ assert }) => {
    const { seed, manager } = await setup()
    await seed(me, 2)
    await seed({ type: 'admins', id: '5', tenantId: null }, 1)

    manager.resolveNotifiableUsing(() => ({ type: 'admins', id: '5' }))
    const admin = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.containsSubset(admin.counts, { unread: 1, unseen: 1 })
    // The resolver may read another guard, so auth.user is not required.
    const noUser = await resolve(shareInbox(makeCtx()).inbox)
    assert.containsSubset(noUser.counts, { unread: 1, unseen: 1 })

    manager.resolveNotifiableUsing(() => null)
    assert.isNull(await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox))
  })

  test('works on a partial context without ctx.inertia', async ({ assert }) => {
    const { seed } = await setup()
    await seed(me, 1)

    const guest = shareInbox(makeCtx({ inertia: false }))
    assert.isNull(await resolve(guest.inbox))

    const user = shareInbox(makeCtx({ auth: withUser(), inertia: false }))
    const value = await resolve(user.inbox)
    assert.equal(value.counts.unread, 1)
  })

  test('sharedProp changes the key', async ({ assert }) => {
    await setup({ sharedProp: 'notificationsInbox' })
    const shared = shareInbox<'notificationsInbox'>(makeCtx({ auth: withUser() }))
    assert.deepEqual(Object.keys(shared), ['notificationsInbox'])
    const value = await resolve(shared.notificationsInbox)
    assert.equal(value.url, '/_notifications')
  })

  test('is typed under the default key, or under the key the app names', async ({ assert }) => {
    await setup({ sharedProp: 'notificationsInbox' })
    const ctx = makeCtx({ auth: withUser() })

    const shared = shareInbox<'notificationsInbox'>(ctx)
    const prop: AlwaysProp<InboxSharedProp | null> = shared.notificationsInbox
    const value = await resolve(prop)
    assert.isNull(value.channel)

    const byDefault = shareInbox(ctx)
    // @ts-expect-error the default key is `inbox`, so another key is a type error
    assert.isUndefined(byDefault.other)
  })

  test('url and allowedActions follow the config', async ({ assert }) => {
    await setup({ routePrefix: '/inbox', actions: { archive: false, complete: false } })
    const value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.equal(value.url, '/inbox')
    assert.deepEqual(value.allowedActions, [
      'read',
      'seen',
      'unread',
      'delete',
      'snooze',
      'unsnooze',
      'mute',
      'unmute',
    ])
    assert.isNull(value.channel)
  })

  // Fails if snooze or mute are announced while the config turns them off.
  test('allowedActions leaves out snooze and mute when they are off', async ({ assert }) => {
    await setup({ actions: { snooze: false, mute: false } })
    const value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.deepEqual(value.allowedActions, [
      'read',
      'seen',
      'unread',
      'archive',
      'unarchive',
      'delete',
      'complete',
    ])
  })

  test('url follows the prefix the routes were registered with', async ({ assert }) => {
    const { app } = await setup()
    const router = await app.container.make('router')
    router.notifications({ prefix: '/inbox' })
    // Before commit the router cannot resolve names yet: the config wins.
    const early = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.equal(early.url, '/_notifications')

    router.commit()
    const value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.equal(value.url, '/inbox')
  })

  test('url includes the prefix of an enclosing group', async ({ assert }) => {
    const { app } = await setup()
    const router = await app.container.make('router')
    router
      .group(() => {
        router.notifications({ prefix: '/inbox' })
      })
      .prefix('/app')
    router.commit()
    const value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.equal(value.url, '/app/inbox')
  })

  test('url follows renamed routes, not an app route with the default name', async ({ assert }) => {
    const { app } = await setup()
    const router = await app.container.make('router')
    router.get('/notifications', () => 'page').as('notifications.index')
    router
      .group(() => {
        router.notifications({ as: 'inbox' })
      })
      .as('app')
    router.commit()
    const value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.equal(value.url, '/_notifications')
  })

  test('url follows the registered route even when an app route has its name', async ({
    assert,
  }) => {
    const { app } = await setup()
    const router = await app.container.make('router')
    // Names are unique per domain only, so the default name can coexist with
    // an app route on another domain; a lookup by name finds the app's page.
    router.get('/notifications', () => 'page').as('notifications.index')
    router
      .group(() => {
        router.notifications()
      })
      .domain('inbox.example.com')
    router.commit()
    const value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.equal(value.url, '/_notifications')
  })

  test('channel comes from the broadcaster when it names one', async ({ assert }) => {
    const { manager } = await setup()
    const noop = () => {}
    manager.setBroadcaster({ arrived: noop, changed: noop })
    let value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.isNull(value.channel)

    manager.setBroadcaster({
      arrived: async () => {},
      changed: async () => {},
      channelFor: (target) => `inbox/${target.type}/${target.id}`,
    })
    value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.equal(value.channel, 'inbox/users/1')
  })

  test('is rendered as an always prop by Inertia', async ({ assert }) => {
    const { seed } = await setup()
    await seed(me, 2)
    const ctx = makeCtx({ auth: withUser() })

    // Typed as what an InertiaMiddleware `share()` returns.
    const shared: PageProps = { ...shareInbox(ctx) }
    const page: any = await (ctx as any).inertia.render('home', shared)
    assert.containsSubset(page.props.inbox.counts, { unread: 2, unseen: 2 })
    assert.lengthOf(page.props.inbox.latestIds, 2)
  })
})

test.group('InboxManager.page', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('returns filter "all" and a scroll prop with the first page', async ({ assert }) => {
    const { seed, manager } = await setup({ perPage: 2 })
    const ids = await seed(me, 3)
    const ctx = makeCtx({ auth: withUser() })

    const props = await manager.page(ctx)
    assert.equal(props.filter, 'all')
    assert.equal((props.notifications as any)[symbols.SCROLL_PROP], true)

    const page: any = await (ctx as any).inertia.render('notifications/index', props)
    assert.equal(page.props.filter, 'all')
    assert.deepEqual(
      page.props.notifications.data.map((item: any) => item.id),
      [ids[2], ids[1]]
    )
    assert.equal(page.props.notifications.data[0].title, 'Item 2')
    assert.deepEqual(page.scrollProps.notifications, {
      pageName: 'cursor',
      currentPage: null,
      nextPage: ids[1],
      previousPage: null,
      reset: false,
    })
  })

  // Fails if the page carries no arrival marks, or reads them after its
  // rows. An arrival between the two reads must be newer than the rows' mark, so a
  // client without realtime reloads for it instead of crediting the rows with it.
  test('carries the arrival marks, read before the rows', async ({ assert }) => {
    const { seed, manager } = await setup()
    const ids = await seed(me, 2)
    const ctx = makeCtx({ auth: withUser() })

    const props = await manager.page(ctx)
    const counts = await manager.counts(me)
    assert.equal(props.latest, counts.latest)
    assert.equal(props.visible, 2)
    assert.equal(props.latest, ids[1])

    // An arrival lands while the rows are read: the marks predate it.
    const list = manager.listEntries.bind(manager)
    let late: string | null = null
    manager.listEntries = (async (...args: Parameters<typeof list>) => {
      const added = await seed(me, 1)
      late = added[0]
      return list(...args)
    }) as typeof manager.listEntries
    const during = await manager.page(ctx)
    const page: any = await (ctx as any).inertia.render('n', during)
    assert.equal(page.props.notifications.data[0].id, late)
    assert.equal(during.latest, ids[1])
    assert.equal(during.visible, 2)
    assert.isTrue(late! > during.latest!)
  })

  // Fails if page() probes for due snoozes and then reads the counts again,
  // or reads the pause it never sends: one counts read, before the rows,
  // whether pausing is on or off.
  test('reads the counts once, before the rows, and never the pause', async ({ assert }) => {
    const totals: number[] = []
    for (const pause of [false, true]) {
      const { db, seed, manager } = await setup(pause ? { pause: { presets: [15] } } : {})
      await seed(me, 2)
      if (pause) await manager.pause(me, new Date(Date.now() + 15 * 60_000))
      const statements: string[] = []
      const listener = (query: { sql: string }) => statements.push(query.sql)
      const knex = db.connection().getWriteClient()
      knex.on('query', listener)
      try {
        await manager.page(makeCtx({ auth: withUser() }))
      } finally {
        knex.off('query', listener)
      }
      const counts = statements.flatMap((sql, i) => (/ as latest\b/i.test(sql) ? [i] : []))
      assert.deepEqual(counts, [0], `${pause}: ${statements.join('\n')}`)
      assert.isEmpty(
        statements.filter((sql) => sql.includes('inbox_preferences')),
        `${pause}: the pause was read`
      )
      totals.push(statements.length)
    }
    assert.equal(totals[0], totals[1])
    // The counts, the revision (one statement) and the rows.
    assert.equal(totals[0], 3)
  })

  // Fails if the page reads its revision after the rows. A change
  // made elsewhere between the rows and that read would vouch for rows that lack it, and
  // the client would keep them; read before, the page carries the old revision and the
  // client reloads the rows once.
  test('reads the revision before the rows', async ({ assert }) => {
    const { seed, manager, db } = await setup()
    const ids = await seed(me, 2)
    // Written long ago, so the read below moves the newest updated_at on every database.
    await db
      .from('inbox_notifications')
      .update({ updated_at: sqlDateTime(db.connection(), new Date('2020-01-02T03:04:05.000Z')) })
    const before = await manager.revision(me)
    const list = manager.listEntries.bind(manager)
    manager.listEntries = (async (...args: Parameters<typeof list>) => {
      // Read elsewhere after the page's revision, before its rows.
      await manager.mark(me, [ids[0]], 'read')
      return list(...args)
    }) as typeof manager.listEntries
    const props = await manager.page(makeCtx({ auth: withUser() }))
    const after = await manager.revision(me)
    assert.notEqual(after, before)
    assert.equal(props.revision, before)
  })

  // With a snooze that already ended, the page brings it back and reads the
  // marks after the wake (the woken row is on top) and before the rows.
  test('a due snooze: woken first, then the marks, then the rows', async ({ assert }) => {
    const { db, seed, manager } = await setup()
    const [id] = await seed(me, 2)
    await db
      .from('inbox_notifications')
      .where('id', id)
      .update({ snoozed_until: sqlDateTime(db.connection(), new Date(Date.now() - 60_000)) })
    const statements: string[] = []
    const listener = (query: { sql: string }) => statements.push(query.sql)
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    let props
    try {
      props = await manager.page(makeCtx({ auth: withUser() }))
    } finally {
      knex.off('query', listener)
    }
    const counts = await manager.counts(me)
    assert.equal(props.latest, counts.latest)
    assert.notEqual(props.latest, id)
    assert.equal(props.visible, 2)
    const marks = statements.flatMap((sql, i) => (/ as latest\b/i.test(sql) ? [i] : []))
    // Read before the wake (it found the due row) and after it, never more.
    assert.lengthOf(marks, 2)
    const rows = statements.findIndex((sql, i) => i > marks[1] && /\blimit\b/i.test(sql))
    assert.isAbove(rows, marks[1])
  })

  test('reads cursor and per_page from the query string', async ({ assert }) => {
    const { seed, manager } = await setup()
    const ids = await seed(me, 4)
    const ctx = makeCtx({ auth: withUser(), url: `/?cursor=${ids[3]}&per_page=2` })

    const page: any = await (ctx as any).inertia.render('n', await manager.page(ctx))
    assert.deepEqual(
      page.props.notifications.data.map((item: any) => item.id),
      [ids[2], ids[1]]
    )
    assert.deepEqual(page.scrollProps.notifications, {
      pageName: 'cursor',
      currentPage: ids[3],
      nextPage: ids[1],
      previousPage: null,
      reset: false,
    })
  })

  test('ignores an invalid query string instead of failing the page', async ({ assert }) => {
    const { seed, manager } = await setup()
    await seed(me, 2)
    const ctx = makeCtx({ auth: withUser(), url: '/?cursor=nope&per_page=500' })

    const page: any = await (ctx as any).inertia.render('n', await manager.page(ctx))
    assert.lengthOf(page.props.notifications.data, 2)
    assert.isNull(page.scrollProps.notifications.currentPage)
    assert.isNull(page.scrollProps.notifications.nextPage)
  })

  test('the perPage option sets the page size; the query string still wins, the config caps it', async ({
    assert,
  }) => {
    const { seed, manager } = await setup({ perPage: 1, maxPerPage: 4 })
    const ids = await seed(me, 6)
    const render = async (url: string, opts?: { perPage?: number }) => {
      const ctx = makeCtx({ auth: withUser(), url })
      const page: any = await (ctx as any).inertia.render('n', await manager.page(ctx, opts))
      return page
    }
    const rows = async (url: string, opts?: { perPage?: number }) => {
      const page = await render(url, opts)
      return page.props.notifications.data as unknown[]
    }

    const two = await render('/', { perPage: 2 })
    assert.deepEqual(
      two.props.notifications.data.map((item: any) => item.id),
      [ids[5], ids[4]]
    )
    assert.equal(two.props.nextCursor, ids[4])
    assert.equal(two.scrollProps.notifications.nextPage, ids[4])
    // `?per_page=` is the request's own word (the next pages ask with it).
    assert.lengthOf(await rows('/?per_page=3', { perPage: 2 }), 3)
    // A bad one is dropped, and the option stands.
    assert.lengthOf(await rows('/?per_page=nope', { perPage: 2 }), 2)
    // Never above `maxPerPage`.
    assert.lengthOf(await rows('/', { perPage: 50 }), 4)
  })

  test('honours the filter option', async ({ assert }) => {
    const { seed, manager } = await setup()
    const ids = await seed(me, 3)
    await manager.mark(me, [ids[0]], 'archive')
    const ctx = makeCtx({ auth: withUser() })

    const props = await manager.page(ctx, { filter: 'archived' })
    assert.equal(props.filter, 'archived')
    const page: any = await (ctx as any).inertia.render('n', props)
    assert.deepEqual(
      page.props.notifications.data.map((item: any) => item.id),
      [ids[0]]
    )
  })

  test('applies tab and category from the query string', async ({ assert }) => {
    const { manager } = await setup(CENTER)
    const store = (title: string, category: string, meta: Record<string, unknown> = {}) =>
      manager.store(me, InboxMessage.make(title).type('test').category(category).with(meta))
    const urgent = await store('Urgent', 'security', { urgent: true })
    await store('Calm', 'security')
    const bill = await store('Bill', 'billing')

    const ctx = makeCtx({ auth: withUser(), url: '/?tab=urgent' })
    const props = await manager.page(ctx)
    assert.equal(props.tab, 'urgent')
    assert.isNull(props.category)
    const page: any = await (ctx as any).inertia.render('n', props)
    assert.deepEqual(
      page.props.notifications.data.map((item: any) => item.id),
      [urgent!.id]
    )
    // Page items name the tabs they match, like the list route's.
    assert.deepEqual(page.props.notifications.data[0].tabs, ['urgent'])

    const byCategory = makeCtx({ auth: withUser(), url: '/?category=billing' })
    const categoryPage: any = await (byCategory as any).inertia.render(
      'n',
      await manager.page(byCategory)
    )
    assert.equal(categoryPage.props.category, 'billing')
    assert.deepEqual(
      categoryPage.props.notifications.data.map((item: any) => item.id),
      [bill!.id]
    )
  })

  test('tab and category options win over the query string', async ({ assert }) => {
    const { manager } = await setup(CENTER)
    const urgent = await manager.store(
      me,
      InboxMessage.make('Urgent').type('test').category('security').with({ urgent: true })
    )
    await manager.store(me, InboxMessage.make('Bill').type('test').category('billing'))

    const ctx = makeCtx({ auth: withUser(), url: '/?category=billing' })
    const props = await manager.page(ctx, { tab: 'urgent', category: 'security' })
    assert.equal(props.tab, 'urgent')
    assert.equal(props.category, 'security')
    const page: any = await (ctx as any).inertia.render('n', props)
    assert.deepEqual(
      page.props.notifications.data.map((item: any) => item.id),
      [urgent!.id]
    )
  })

  test('an unknown tab or category in the query string falls back to every item', async ({
    assert,
  }) => {
    const { manager, seed } = await setup(CENTER)
    await seed(me, 2)
    const ctx = makeCtx({ auth: withUser(), url: '/?tab=nope' })
    const props = await manager.page(ctx)
    assert.isNull(props.tab)
    const page: any = await (ctx as any).inertia.render('n', props)
    assert.lengthOf(page.props.notifications.data, 2)
  })

  test('a bad unrelated query param does not drop a valid tab or category', async ({ assert }) => {
    const { manager } = await setup(CENTER)
    const urgent = await manager.store(
      me,
      InboxMessage.make('Urgent').type('test').category('security').with({ urgent: true })
    )
    await manager.store(me, InboxMessage.make('Bill').type('test').category('billing'))

    const ctx = makeCtx({
      auth: withUser(),
      url: '/?tab=urgent&category=security&per_page=500&cursor=nope',
    })
    const props = await manager.page(ctx)
    assert.equal(props.tab, 'urgent')
    assert.equal(props.category, 'security')
    const page: any = await (ctx as any).inertia.render('n', props)
    assert.deepEqual(
      page.props.notifications.data.map((item: any) => item.id),
      [urgent!.id]
    )
    // And a bad tab keeps a valid category.
    const other = makeCtx({ auth: withUser(), url: '/?tab=nope&category=billing' })
    const otherProps = await manager.page(other)
    assert.isNull(otherProps.tab)
    assert.equal(otherProps.category, 'billing')
  })

  test('an unknown tab or category given as an option throws, naming it', async ({ assert }) => {
    const { manager } = await setup(CENTER)
    const ctx = makeCtx({ auth: withUser() })
    try {
      await manager.page(ctx, { tab: 'nope' })
      assert.fail('should have thrown')
    } catch (error: any) {
      assert.equal(error.code, 'E_INBOX_UNKNOWN_TAB')
      assert.include(error.message, '"nope"')
    }
    try {
      await manager.page(ctx, { category: 'ghost' })
      assert.fail('should have thrown')
    } catch (error: any) {
      assert.equal(error.code, 'E_INBOX_UNKNOWN_CATEGORY')
      assert.include(error.message, '"ghost"')
    }
  })

  test('reads ?filter= like the other fields, with tab and category', async ({ assert }) => {
    const { manager } = await setup(CENTER)
    const store = (title: string, category: string, meta: Record<string, unknown> = {}) =>
      manager.store(me, InboxMessage.make(title).type('test').category(category).with(meta))
    const urgent = await store('Urgent', 'security', { urgent: true })
    const urgentRead = await store('Urgent read', 'security', { urgent: true })
    await manager.mark(me, [urgentRead!.id], 'read')
    const bill = await store('Bill', 'billing')
    await manager.mark(me, [bill!.id], 'read')

    const ids = async (url: string) => {
      const ctx = makeCtx({ auth: withUser(), url })
      const props = await manager.page(ctx)
      const page: any = await (ctx as any).inertia.render('n', props)
      return { props, ids: page.props.notifications.data.map((item: any) => item.id) }
    }
    const unread = await ids('/?filter=unread')
    assert.equal(unread.props.filter, 'unread')
    assert.deepEqual(unread.ids, [urgent!.id])
    const unreadTab = await ids('/?filter=unread&tab=urgent&category=security')
    assert.deepInclude(unreadTab.props, { filter: 'unread', tab: 'urgent', category: 'security' })
    assert.deepEqual(unreadTab.ids, [urgent!.id])
    // A bad filter is dropped alone.
    const bad = await ids('/?filter=nope&category=billing')
    assert.deepInclude(bad.props, { filter: 'all', category: 'billing' })
    assert.deepEqual(bad.ids, [bill!.id])
    // The option still wins.
    const ctx = makeCtx({ auth: withUser(), url: '/?filter=unread' })
    const forced = await manager.page(ctx, { filter: 'all' })
    assert.equal(forced.filter, 'all')
  })

  test('?filter=archived needs archiving: without it, every item', async ({ assert }) => {
    const on = await setup({ actions: { archive: true } })
    const [a] = await on.seed(me, 2)
    await on.manager.mark(me, [a], 'archive')
    let ctx = makeCtx({ auth: withUser(), url: '/?filter=archived' })
    let props = await on.manager.page(ctx)
    assert.equal(props.filter, 'archived')
    let page: any = await (ctx as any).inertia.render('n', props)
    assert.deepEqual(
      page.props.notifications.data.map((item: any) => item.id),
      [a]
    )

    const off = await setup({ actions: { archive: false } })
    await off.seed(me, 2)
    ctx = makeCtx({ auth: withUser(), url: '/?filter=archived' })
    props = await off.manager.page(ctx)
    assert.equal(props.filter, 'all')
    page = await (ctx as any).inertia.render('n', props)
    assert.lengthOf(page.props.notifications.data, 2)
  })

  test('echoes the scope, the revision of the shared prop and a plain nextCursor', async ({
    assert,
  }) => {
    const { manager, seed } = await setup({ perPage: 2 })
    const ids = await seed(me, 3)
    const ctx = makeCtx({ auth: withUser() })
    const props = await manager.page(ctx)
    const shared = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.match(props.revision!, REVISION)
    assert.equal(props.revision, shared.revision)
    assert.equal(props.nextCursor, ids[1])
    const page: any = await (ctx as any).inertia.render('n', props)
    assert.deepInclude(page.props, {
      filter: 'all',
      tab: null,
      category: null,
      revision: shared.revision,
      nextCursor: ids[1],
    })
    // The scroll prop stays for Inertia's infinite scroll.
    assert.equal(page.scrollProps.notifications.nextPage, ids[1])

    // An empty inbox: no revision, no next page.
    const empty = await manager.page(makeCtx({ auth: withUser(2) }))
    assert.isNull(empty.revision)
    assert.isNull(empty.nextCursor)
  })

  test('reads the shared table of urls as the browser does', async ({ assert }) => {
    const archiving = await setup(CENTER)
    const without = await setup({ ...CENTER, actions: { archive: false } })
    const noSnooze = await setup({ ...CENTER, actions: { snooze: false } })
    for (const c of SCOPE_CASES) {
      const { manager } = c.snooze === false ? noSnooze : c.archive ? archiving : without
      const props = await manager.page(makeCtx({ auth: withUser(), url: `/?${c.query}` }))
      assert.deepEqual(
        { filter: props.filter, tab: props.tab, category: props.category },
        c.scope,
        c.query
      )
    }
  })

  test('throws a 401 without a user', async ({ assert }) => {
    const { manager } = await setup()
    try {
      await manager.page(makeCtx())
      assert.fail('should have thrown')
    } catch (error: any) {
      assert.equal(error.status, 401)
      assert.equal(error.code, 'E_INBOX_UNAUTHENTICATED')
    }
  })
})

test.group('shareInbox | push', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  const WORKER = readFileSync(new URL('../../src/push/worker.js', import.meta.url), 'utf8')
  const keys = generateVapidKeys()
  const PUSH: InboxConfig = { push: { ...keys, subject: 'mailto:ops@acme.test' } }
  const meta = { origin: 'https://app.acme.test', userAgent: null }
  const subscription = () => ({
    endpoint: `https://fcm.googleapis.com/fcm/send/${Math.random().toString(36).slice(2)}`,
    expirationTime: null,
    keys: {
      p256dh: generateVapidKeys().publicKey,
      auth: Buffer.alloc(16, 7).toString('base64url'),
    },
  })

  /** A context whose signed device cookie holds `hash`, as `request.cookie()` reads it. */
  function withDevice(ctx: HttpContext, hash: string | null) {
    const read = ctx.request.cookie.bind(ctx.request)
    ctx.request.cookie = ((name: string, fallback?: string) =>
      name === PUSH_DEVICE_COOKIE ? (hash ?? fallback) : read(name, fallback)) as any
    return ctx
  }

  /** Whether the context's response expired the device cookie. */
  function forgot(ctx: HttpContext) {
    const raw = ([] as string[]).concat((ctx.response.getHeader('set-cookie') as string[]) ?? [])
    return raw.some(
      (line) =>
        line.startsWith(`${PUSH_DEVICE_COOKIE}=`) &&
        /(Max-Age=(0|-1)|Expires=Thu, 01 Jan 1970)/i.test(line)
    )
  }

  /** The statements `fn` runs on the default connection. */
  async function statementsOf(db: any, fn: () => Promise<unknown>) {
    const statements: string[] = []
    const listener = (query: { sql: string }) => statements.push(query.sql)
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    try {
      await fn()
    } finally {
      knex.off('query', listener)
    }
    return statements
  }

  // Off = zero cost: the prop of an app without push is the one it had
  // before (no key, not even null), and costs no statement more.
  test('has no push key, and no statement more, while push is off', async ({ assert }) => {
    const { db } = await setup()
    const ctx = withDevice(makeCtx({ auth: withUser() }), 'a'.repeat(64))
    let value: any
    const statements = await statementsOf(db, async () => {
      value = await resolve(shareInbox(ctx).inbox)
    })
    assert.notProperty(value, 'push')
    assert.lengthOf(statements, SHARED_STATEMENTS, statements.join('\n'))
  })

  test('shares the public key, the versioned worker and whether this browser is subscribed', async ({
    assert,
  }) => {
    const { db, manager } = await setup(PUSH)
    const version = createHash('sha256').update(WORKER).digest('hex').slice(0, 16)
    let value: any
    // No cookie: no statement for push.
    const statements = await statementsOf(db, async () => {
      value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    })
    assert.deepEqual(value.push, {
      publicKey: keys.publicKey,
      worker: `/_notifications/push/worker.js?v=${version}`,
      subscribed: false,
      owner: manager.personKeyOf(me),
      preview: 'full',
    })
    assert.lengthOf(statements, SHARED_STATEMENTS, statements.join('\n'))
  })

  // the page's own system notification follows `preview`.
  test("push.preview 'generic' is shared with its title, in the request's language", async ({
    assert,
  }) => {
    await setup({ push: { ...PUSH.push!, preview: 'generic' } })
    const plain = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.equal(plain.push.preview, 'generic')
    assert.equal(plain.push.genericTitle, 'New notification')
    const ctx = makeCtx({ auth: withUser() })
    Object.defineProperty(ctx, 'i18n', {
      configurable: true,
      value: {
        hasMessage: (key: string) => key === 'inbox.push_generic_title',
        formatMessage: () => 'Nova notificação',
        formatRawMessage: (text: string) => text,
      },
    })
    const translated = await resolve(shareInbox(ctx).inbox)
    assert.equal(translated.push.genericTitle, 'Nova notificação')
  })

  // The person's key, so a tenant switch of the same person
  // is told from another person (devices are the person's).
  test('push.owner: one opaque key per person, the same in every tenant, never the raw ids', async ({
    assert,
  }) => {
    const { manager } = await setup(PUSH)
    manager.resolveContextUsing((ctx) => ctx.request.header('x-tenant') ?? null)
    const of = async (user: number, tenant?: string) => {
      const ctx = makeCtx({ auth: withUser(user) })
      if (tenant) ctx.request.request.headers['x-tenant'] = tenant
      const value = await resolve(shareInbox(ctx).inbox)
      return { owner: value.push.owner as string, identity: value.identity as string }
    }
    const plain = await of(4242)
    const one = await of(4242, 'org-1')
    const two = await of(4242, 'org-2')
    const other = await of(4243, 'org-1')
    assert.match(plain.owner, /^[A-Za-z0-9_-]{22}$/)
    // The same person in every tenant; the identity still tells the tenants apart.
    assert.equal(one.owner, plain.owner)
    assert.equal(two.owner, plain.owner)
    assert.notEqual(one.identity, two.identity)
    // Another person, another key; and the key is not the identity.
    assert.notEqual(other.owner, plain.owner)
    assert.notEqual(plain.owner, plain.identity)
    assert.notInclude(plain.owner, '4242')
    assert.notInclude(Buffer.from(plain.owner, 'base64url').toString('latin1'), '4242')
    // Keyed with the app key, as the identity.
    const target = { type: 'users', id: '4242', tenantId: null }
    assert.equal(manager.personKeyOf(target), plain.owner)
    manager.setIdentitySecret('another-app-key')
    assert.notEqual(manager.personKeyOf(target), plain.owner)
    // Another notifiable type is another person.
    manager.setIdentitySecret(null)
    assert.notEqual(
      manager.personKeyOf({ type: 'admins', id: '4242', tenantId: null }),
      manager.personKeyOf(target)
    )
  })

  test('subscribed: the cookie points at a device of this user, with one statement', async ({
    assert,
  }) => {
    const { db, manager } = await setup(PUSH)
    const mine = subscription()
    const hers = subscription()
    await manager.push.subscribe(me, mine, meta)
    await manager.push.subscribe({ ...me, id: '2' }, hers, meta)

    const ctx = withDevice(makeCtx({ auth: withUser() }), endpointHash(mine.endpoint))
    let value: any
    const statements = await statementsOf(db, async () => {
      value = await resolve(shareInbox(ctx).inbox)
    })
    assert.isTrue(value.push.subscribed)
    assert.lengthOf(statements, SHARED_STATEMENTS + 1, statements.join('\n'))

    // This user's own device: the cookie is kept.
    assert.isFalse(forgot(ctx))

    // Another user's device, or a cookie that is no hash: not this user's.
    for (const cookie of [endpointHash(hers.endpoint), 'not-a-hash']) {
      const other = await resolve(
        shareInbox(withDevice(makeCtx({ auth: withUser() }), cookie)).inbox
      )
      assert.isFalse(other.push.subscribed, cookie)
    }
  })

  // The shared prop only READS the
  // device cookie. Clearing it from a page races with a subscribe made
  // meanwhile, and a lagging replica would make it clear the cookie of the
  // user's own new device. A stale cookie stays until a route that owns it
  // runs (subscribe, unsubscribe, release, sign-out).
  test('never forgets the device cookie, even one no device of the user has', async ({
    assert,
  }) => {
    const { db, manager } = await setup(PUSH)
    const hers = subscription()
    await manager.push.subscribe({ ...me, id: '2' }, hers, meta)

    for (const cookie of [endpointHash(hers.endpoint), 'c'.repeat(64)]) {
      const ctx = withDevice(makeCtx({ auth: withUser() }), cookie)
      let value: any
      const statements = await statementsOf(db, async () => {
        value = await resolve(shareInbox(ctx).inbox)
      })
      assert.isFalse(value.push.subscribed)
      assert.isFalse(forgot(ctx), cookie)
      assert.isUndefined(ctx.response.getHeader('set-cookie'), cookie)
      assert.lengthOf(statements, SHARED_STATEMENTS + 1, statements.join('\n'))
    }
    assert.lengthOf(await manager.push.devices({ ...me, id: '2' }), 1)
  })

  // The client acts on `subscribed: false` (the page releases the browser's
  // subscription), so the answer must not come from a replica that has not
  // seen the subscribe yet: the lookup reads on the write connection.
  test('reads the device on the write connection, never on a read replica', async ({ assert }) => {
    const { db, manager } = await setup(PUSH)
    const mine = subscription()
    await manager.push.subscribe(me, mine, meta)

    // A read replica that has not caught up: any use of it fails the read.
    const connection = (db as any).manager.get(db.primaryConnectionName).connection
    const readClient = connection.readClient
    const used: string[] = []
    connection.readClient = new Proxy(
      {},
      {
        get(_target, property) {
          used.push(String(property))
          throw new Error('the read replica was used')
        },
      }
    )
    try {
      const settings = await manager.push.settings(me, endpointHash(mine.endpoint))
      assert.isTrue(settings.subscribed)
    } finally {
      connection.readClient = readClient
    }
    assert.deepEqual(used, [])
  })

  test('leaves the cookie alone without one, with a value that is no hash, or signed out', async ({
    assert,
  }) => {
    const { manager } = await setup(PUSH)
    const mine = subscription()
    await manager.push.subscribe(me, mine, meta)

    const none = makeCtx({ auth: withUser() })
    await resolve(shareInbox(none).inbox)
    assert.isFalse(forgot(none))

    const garbage = withDevice(makeCtx({ auth: withUser() }), 'not-a-hash')
    await resolve(shareInbox(garbage).inbox)
    assert.isFalse(forgot(garbage))

    // Signed out: the sign-out already handled the device, and the same
    // user signing in again must find the cookie.
    const guest = withDevice(makeCtx({ auth: { user: null } }), endpointHash(mine.endpoint))
    assert.isNull(await resolve(shareInbox(guest).inbox))
    assert.isFalse(forgot(guest))
  })

  // Fails open: a push table that is not there yet must not take the inbox prop down.
  test('a failing device lookup reads as not subscribed', async ({ assert }) => {
    const { manager } = await setup(PUSH)
    manager.push.device = (async () => {
      throw new Error('no such table')
    }) as any
    const ctx = withDevice(makeCtx({ auth: withUser() }), 'b'.repeat(64))
    const value = await resolve(shareInbox(ctx).inbox)
    assert.isNotNull(value)
    assert.isFalse(value.push.subscribed)
    assert.equal(value.push.publicKey, keys.publicKey)
    // Not knowing is not "dead": the cookie is kept.
    assert.isFalse(forgot(ctx))
  })

  test('the worker url follows the prefix the routes were registered with', async ({ assert }) => {
    const { app } = await setup(PUSH)
    const router = await app.container.make('router')
    router.group(() => router.notifications({ prefix: '/inbox' })).prefix('/app')
    router.commit()
    const value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.match(value.push.worker, /^\/app\/inbox\/push\/worker\.js\?v=[0-9a-f]{16}$/)
  })
})

test.group('shareInbox | announcements', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  const calls: string[] = []
  const WITH_ANNOUNCEMENTS: InboxConfig = {
    announcements: {
      audiences: {
        staff: () => {
          calls.push('staff')
          return true
        },
      },
    },
  }

  // Fails if the prop builds the scope for each read (the predicates run per read), or its
  // latest ids leave the announcements out.
  test('latestIds merges the announcements, the counts count them, each predicate runs once', async ({
    assert,
  }) => {
    calls.length = 0
    const { db, manager, seed } = await setup(WITH_ANNOUNCEMENTS)
    let now = Date.now()
    manager[INBOX_TEST_HOOKS]().setClock(() => now)
    const ids: string[] = []
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, 2))
      ids.push(...(await seed(me, 1)))
      await new Promise((r) => setTimeout(r, 2))
      now = Math.max(now + 1, Date.now())
      const message = InboxMessage.make(`Announcement ${i}`)
      ids.push(
        await manager.announcements.publish(message, { audience: 'staff' }).then((r) => r.id)
      )
    }
    calls.length = 0
    const statements: string[] = []
    const listener = (query: { sql: string }) => statements.push(query.sql)
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    let value: InboxSharedProp
    try {
      value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    } finally {
      knex.off('query', listener)
    }
    const newest = [...ids].sort().reverse()
    assert.deepEqual(value!.latestIds, newest.slice(0, 5))
    assert.equal(value!.counts.unread, 8)
    assert.deepEqual(calls, ['staff'])
    // The scope, the counts, the latest ids of each side and the revision:
    // 5, as the documentation's cost row says (3 while off).
    assert.lengthOf(statements, 5, statements.join('\n'))
    assert.equal(SHARED_STATEMENTS, 3)
    assert.match(value!.revision!, /~\d+\.\d+\.\d+\.\d+\.[\da-f-]{36}\.[\da-f-]{36}$/)
  })

  // Fails if the prop of an app without announcements reads more than before announcements existed.
  test('with announcements off: the statements without announcements, none on an announcement table', async ({
    assert,
  }) => {
    const { db, seed } = await setup()
    await seed(me, 2)
    const statements: string[] = []
    const listener = (query: { sql: string }) => statements.push(query.sql)
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    let value: InboxSharedProp
    try {
      value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    } finally {
      knex.off('query', listener)
    }
    assert.lengthOf(statements, SHARED_STATEMENTS)
    assert.notInclude(statements.join('\n'), 'inbox_announcement')
    // Off: the key is absent, not null.
    assert.notProperty(value!, 'announcements')
  })

  /** A broadcaster that tells announcements, as the Transmit one does. */
  function telling(): InboxBroadcaster {
    return {
      arrived() {},
      changed() {},
      announced() {},
      announcementChannelsFor: (target) => [
        'notifications/announcements',
        ...(target.tenantId === null
          ? []
          : [`notifications/tenants/${target.tenantId}/announcements`]),
      ],
    }
  }

  // Fails if the prop does not hand the client the
  // announcement channels and the spread while broadcast is on.
  test('broadcast on: the announcement channels of the person and the spread', async ({
    assert,
  }) => {
    const { manager } = await setup({
      announcements: { broadcast: true, spread: 400, audiences: {} },
    })
    manager.setBroadcaster(telling())
    const value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.deepEqual(value.announcements, {
      channels: ['notifications/announcements'],
      spread: 400,
    })

    manager.resolveContextUsing(() => 'acme')
    const inTenant = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.deepEqual(inTenant.announcements, {
      channels: ['notifications/announcements', 'notifications/tenants/acme/announcements'],
      spread: 400,
    })
  })

  // Fails if a failed read is logged with the
  // driver's error as it is: knex puts the statement, its bindings filled
  // in, in the message, and the stored audiences (`team:secret-param`) are
  // bindings of the announcements' side. Identifiers only.
  test('a failed read logs no audience parameter', async ({ assert }) => {
    const { manager } = await setup({
      announcements: { audiences: { team: () => true } },
      announcementStatesTable: 'inbox_missing_states',
    })
    await manager.announcements.publish(InboxMessage.make('hello'), {
      audience: ['team', 'secret-param'],
    })
    const ctx = makeCtx({ auth: withUser() })
    const logged: unknown[][] = []
    ctx.logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof ctx.logger.error
    assert.isNull(await resolve(shareInbox(ctx).inbox))
    assert.lengthOf(logged, 1)
    assert.notInclude(dump(logged), 'secret-param')
    // the driver's reason (which table) and where it
    // failed stay, without the statement.
    const err = (logged[0][0] as { err: Record<string, unknown> }).err
    assert.isString(err.code)
    assert.include(String(err.reason), 'inbox_missing_states')
    assert.notMatch(String(err.reason), /select/i)
    assert.match(String(err.stack), /^\s+at /m)
  })

  // Fails if an error that carries no statement (an
  // app's resolver with a typo, a bug) is logged as its name only: the
  // bell vanishes and the log says nothing of where or why.
  test("an error that is not the database's is logged whole", async ({ assert }) => {
    const { manager } = await setup({ announcements: { audiences: {} } })
    const typo = new TypeError('user.tenant is undefined')
    manager.resolveNotifiableUsing(() => {
      throw typo
    })
    const ctx = makeCtx({ auth: withUser() })
    const logged: unknown[][] = []
    ctx.logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof ctx.logger.error
    assert.isNull(await resolve(shareInbox(ctx).inbox))
    assert.lengthOf(logged, 1)
    assert.strictEqual((logged[0][0] as { err: unknown }).err, typo)
  })

  // Fails if a connection-level error raised while
  // a query runs (pg's "Connection terminated unexpectedly", "Query read
  // timeout": no driver fields) is logged whole: knex still prefixes its
  // message with the statement and its bindings.
  test('a connection error during a query logs no statement', async ({ assert }) => {
    const { manager } = await setup({ announcements: { audiences: {} } })
    const dropped = new Error(
      `select "audience" from "inbox_announcements" where "audience" in ('team:secret-param') - Connection terminated unexpectedly`
    )
    manager.resolveNotifiableUsing(() => {
      throw dropped
    })
    const ctx = makeCtx({ auth: withUser() })
    const logged: unknown[][] = []
    ctx.logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof ctx.logger.error
    assert.isNull(await resolve(shareInbox(ctx).inbox))
    assert.lengthOf(logged, 1)
    assert.notInclude(dump(logged), 'secret-param')
    const err = (logged[0][0] as { err: Record<string, unknown> }).err
    assert.equal(err.reason, 'Connection terminated unexpectedly')
    assert.match(String(err.stack), /^\s+at /m)
  })

  // Fails if an app without announcements loses the
  // log it had before: the driver's error, whole.
  test('announcements off: a failed read is logged whole, as before', async ({ assert }) => {
    await setup({ table: 'inbox_missing_notifications' })
    const ctx = makeCtx({ auth: withUser() })
    const logged: unknown[][] = []
    ctx.logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof ctx.logger.error
    assert.isNull(await resolve(shareInbox(ctx).inbox))
    assert.lengthOf(logged, 1)
    const err = (logged[0][0] as { err: unknown }).err
    assert.instanceOf(err, Error)
    assert.include((err as Error).message, 'inbox_missing_notifications')
  })

  // Fails if a tab subscribes to channels nobody tells on (broadcast off,
  // no transport, or a broadcaster that cannot tell announcements).
  test('broadcast off, or no transport that tells: no channels, the spread still', async ({
    assert,
  }) => {
    const off = await setup({ announcements: { audiences: {} } })
    off.manager.setBroadcaster(telling())
    const value = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.deepEqual(value.announcements, { channels: [], spread: 1000 })

    const bare = await setup({ announcements: { broadcast: true, audiences: {} } })
    const without = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.deepEqual(without.announcements, { channels: [], spread: 1000 })

    bare.manager.setBroadcaster({ arrived() {}, changed() {} })
    const plain = await resolve(shareInbox(makeCtx({ auth: withUser() })).inbox)
    assert.deepEqual(plain.announcements, { channels: [], spread: 1000 })
  })
})

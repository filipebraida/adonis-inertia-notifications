import { test } from '@japa/runner'

import { defineConfig } from '../../src/define_config.js'
import { InboxManager, SAVE_ATTEMPTS } from '../../src/inbox/inbox_manager.js'
import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import { generateVapidKeys } from '../../src/push/keys.js'
import { fakePush } from '../../src/testing/push.js'
import type { InboxConfig, InboxPreferencesChanged, NotifiableRef } from '../../src/types.js'
import { blockedOrSettled, DIALECT, replicaBehind, setupApp, teardownApp } from '../helpers.js'

/**
 * Preferences on the server, after the reference's
 * `REF/tests/PreferencesTest.php:73-535` (without digests, notification
 * hours and time zones). Here preferences are per owner and tenant
 * (decision 2 of the stage), and the category comes from the config's
 * `categories`, where the reference has its own `preferences.categories`.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const sophie: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const meInOrg: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-9' }

/** The reference's categories and channels, with `inbox` also covering `database`. */
const PREFERENCES: InboxConfig = {
  categories: {
    billing: { label: 'Billing', description: 'Invoices and payments.' },
    comments: { label: 'Comments', channels: ['inbox'] },
    security: { label: 'Security', locked: true },
    product: { label: 'Product updates', optIn: true },
  },
  preferences: {
    channels: {
      inbox: { label: 'In the app', via: ['inbox', 'database'] },
      mail: { label: 'Email' },
    },
  },
}

async function setup(inbox: InboxConfig = PREFERENCES) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  const emitter = await app.container.make('emitter')

  /** The SQL of the queries `fn` runs on the default connection. */
  async function sqlOf(fn: () => Promise<unknown>) {
    const queries: string[] = []
    const listener = (query: { sql: string }) => queries.push(query.sql)
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    try {
      await fn()
    } finally {
      knex.off('query', listener)
    }
    return queries
  }

  /** The stored rows of an owner, as `category/channel=enabled`, sorted. */
  async function rows(target: NotifiableRef = me) {
    const found: Array<{ category: string; channel: string; enabled: unknown }> = await db
      .from('inbox_preferences')
      .where({
        notifiable_type: target.type,
        notifiable_id: target.id,
        tenant_id: target.tenantId ?? '',
      })
      .select('category', 'channel', 'enabled')
    return found
      .map((r) => `${r.category}/${r.channel}=${r.enabled === null ? 'null' : Boolean(r.enabled)}`)
      .sort()
  }

  /** Stores a row the way an older release or a direct write would. */
  async function insertRow(
    target: NotifiableRef,
    category: string,
    channel: string,
    enabled: boolean | null
  ) {
    const now = sqlDateTime(db.connection(), new Date())
    await db.table('inbox_preferences').insert({
      notifiable_type: target.type,
      notifiable_id: target.id,
      tenant_id: target.tenantId ?? '',
      category,
      channel,
      enabled,
      created_at: now,
      updated_at: now,
    })
  }

  const events: InboxPreferencesChanged[] = []
  emitter.on('inbox:preferences_changed', (event) => {
    events.push(event)
  })

  return { app, db, manager, emitter, sqlOf, rows, insertRow, events }
}

/** The choices of a response, by category then channel. */
function choices(response: { categories: Array<{ key: string; channels: object }> }) {
  return Object.fromEntries(response.categories.map((c) => [c.key, c.channels]))
}

test.group('Preferences | listing', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if the listing leaves a field out, reads another owner's choices,
  // shows an unoffered channel, or a locked category as anything but on.
  test('lists the categories and channels with the choices of the owner', async ({ assert }) => {
    const { manager } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { mail: false } } })
    await manager.setPreferences(sophie, { preferences: { comments: { inbox: false } } })

    assert.deepEqual(await manager.preferencesFor(me), {
      channels: [
        {
          key: 'inbox',
          label: 'In the app',
          globalSwitch: true,
          enabled: true,
          digest: false,
          inbox: true,
          push: false,
        },
        {
          key: 'mail',
          label: 'Email',
          globalSwitch: true,
          enabled: true,
          digest: false,
          inbox: false,
          push: false,
        },
      ],
      groups: [],
      categories: [
        {
          key: 'billing',
          label: 'Billing',
          description: 'Invoices and payments.',
          group: null,
          locked: false,
          channels: { inbox: true, mail: false },
          frequency: null,
        },
        {
          key: 'comments',
          label: 'Comments',
          description: null,
          group: null,
          locked: false,
          channels: { inbox: true },
          frequency: null,
        },
        {
          key: 'security',
          label: 'Security',
          description: null,
          group: null,
          locked: true,
          channels: { inbox: true, mail: true },
          frequency: null,
        },
        {
          key: 'product',
          label: 'Product updates',
          description: null,
          group: null,
          locked: false,
          channels: { inbox: false, mail: false },
          frequency: null,
        },
      ],
    })
  })

  // Fails if a group without categories shows, or the config order is lost.
  test('lists the groups that have categories, in the order of the config', async ({ assert }) => {
    const { manager } = await setup({
      categories: {
        billing: { label: 'Billing', group: 'account' },
        comments: { label: 'Comments', group: 'activity' },
        security: { label: 'Security', group: 'account', locked: true },
        product: { label: 'Product' },
      },
      preferences: {
        channels: { inbox: {} },
        groups: {
          news: { label: 'News' },
          activity: { label: 'Activity' },
          account: { label: 'Account', description: 'Your payments and sign-ins.' },
        },
      },
    })
    const response = await manager.preferencesFor(me)
    assert.deepEqual(response.groups, [
      { key: 'activity', label: 'Activity', description: null },
      { key: 'account', label: 'Account', description: 'Your payments and sign-ins.' },
    ])
    assert.deepEqual(
      response.categories.map((c) => c.group),
      ['account', 'activity', 'account', null]
    )
  })

  // Fails if a label or description skips the translation rule.
  test('labels and descriptions go through the translator', async ({ assert }) => {
    const { manager } = await setup({
      categories: {
        billing: { label: 'inbox.billing', description: 'inbox.billing_about', group: 'you' },
      },
      preferences: {
        channels: { mail: { label: 'inbox.mail' } },
        groups: { you: { label: 'inbox.you', description: 'inbox.you_about' } },
      },
    })
    const messages: Record<string, string> = {
      'inbox.billing': 'Cobrança',
      'inbox.billing_about': 'Faturas',
      'inbox.mail': 'E-mail',
      'inbox.you': 'Você',
      'inbox.you_about': 'Sua conta',
    }
    const translator = {
      hasMessage: (key: string) => Object.hasOwn(messages, key),
      formatMessage: (key: string) => messages[key],
      formatRawMessage: (text: string) => text,
    }
    const response = await manager.preferencesFor(me, translator)
    assert.equal(response.channels[0].label, 'E-mail')
    assert.deepEqual(response.groups, [{ key: 'you', label: 'Você', description: 'Sua conta' }])
    assert.equal(response.categories[0].label, 'Cobrança')
    assert.equal(response.categories[0].description, 'Faturas')
    // Without a translator the texts go out as written.
    const untranslated = await manager.preferencesFor(me)
    assert.equal(untranslated.categories[0].label, 'inbox.billing')
  })

  // Fails if a read costs more than the one query of the owner's rows.
  test('reads the preferences of an owner with one query', async ({ assert }) => {
    const { manager, sqlOf } = await setup()
    await manager.setPreferences(me, {
      preferences: { billing: { mail: false } },
      channels: { inbox: false },
    })
    assert.lengthOf(await sqlOf(() => manager.preferencesFor(me)), 1)
    assert.lengthOf(await sqlOf(() => manager.allows(me, 'billing', 'inbox')), 1)
    assert.lengthOf(await sqlOf(() => manager.channelVerdicts(me, 'billing')), 1)
  })
})

test.group('Preferences | saving', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if a save is not read back, or stores more than the changed cells.
  test('saves the choices and answers the new state', async ({ assert }) => {
    const { manager, rows } = await setup()
    const first = await manager.setPreferences(me, {
      preferences: { billing: { mail: false }, comments: { inbox: false } },
    })
    assert.deepEqual(choices(first).billing, { inbox: true, mail: false })
    assert.deepEqual(choices(first).comments, { inbox: false })

    const second = await manager.setPreferences(me, { preferences: { billing: { mail: true } } })
    assert.deepEqual(choices(second).billing, { inbox: true, mail: true })
    assert.deepEqual(choices(second).comments, { inbox: false })
    assert.deepEqual(await rows(), ['billing/mail=true', 'comments/inbox=false'])
    assert.deepEqual(await manager.preferencesFor(me), second)
  })

  // Fails if a locked or unknown category, or an unoffered channel, is
  // refused (the reference ignores them) or stored.
  test('ignores locked and unknown categories and unoffered channels', async ({ assert }) => {
    const { manager, rows } = await setup()
    const response = await manager.setPreferences(me, {
      preferences: {
        comments: { mail: false },
        security: { inbox: false },
        marketing: { mail: false },
        billing: { sms: false },
      },
      channels: { sms: false },
    })
    assert.deepEqual(choices(response).comments, { inbox: true })
    assert.deepEqual(choices(response).security, { inbox: true, mail: true })
    assert.deepEqual(await rows(), [])
  })

  // Fails if a value equal to what is already stored is written again. A
  // default with no row is written (Task 5 review m-1, below).
  test('writes nothing for what is already stored', async ({ assert }) => {
    const { manager, rows, insertRow } = await setup()
    await insertRow(me, 'billing', 'inbox', true)
    await insertRow(me, '*', 'mail', true)
    const before = await rows()
    await manager.setPreferences(me, {
      preferences: { billing: { inbox: true } },
      channels: { mail: true },
    })
    assert.deepEqual(await rows(), before)
  })

  // Fails if turning a channel off forgets the choices per category, or a
  // channel switch reaches a locked category or a category off its channel.
  test('a channel switched off keeps the choices per category', async ({ assert }) => {
    const { manager, rows } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { mail: false } } })

    const off = await manager.setPreferences(me, { channels: { mail: false } })
    assert.deepEqual(
      off.channels.map((c) => [c.key, c.enabled]),
      [
        ['inbox', true],
        ['mail', false],
      ]
    )
    assert.deepEqual(choices(off).billing, { inbox: true, mail: false })
    assert.isFalse(await manager.allows(me, 'product', 'mail'))
    assert.isFalse(await manager.allows(me, 'billing', 'mail'))
    assert.isTrue(await manager.allows(me, 'security', 'mail'))
    assert.isTrue(await manager.allows(me, 'billing', 'inbox'))

    const on = await manager.setPreferences(me, { channels: { mail: true } })
    assert.isTrue(on.channels[1].enabled)
    assert.deepEqual(choices(on).billing, { inbox: true, mail: false })
    assert.isFalse(await manager.allows(me, 'billing', 'mail'))
    assert.deepEqual(await rows(), ['*/mail=true', 'billing/mail=false'])
  })

  // Fails if a channel without a switch can be turned off, by a save or by a
  // row already stored.
  test('keeps a channel without a switch on', async ({ assert }) => {
    const { manager, rows, insertRow } = await setup({
      ...PREFERENCES,
      preferences: {
        channels: { inbox: { label: 'In the app' }, mail: { label: 'Email', globalSwitch: false } },
      },
    })
    await insertRow(me, '*', 'mail', false)

    const response = await manager.setPreferences(me, { channels: { mail: true, inbox: true } })
    assert.deepEqual(response.channels[1], {
      key: 'mail',
      label: 'Email',
      globalSwitch: false,
      enabled: true,
      digest: false,
      inbox: false,
      push: false,
    })
    assert.isTrue(await manager.allows(me, 'billing', 'mail'))
    // `inbox` at its default is written, having no row (Task 5 review m-1).
    assert.deepEqual(await rows(), ['*/inbox=true', '*/mail=false'])
  })

  // Fails if an opt-in category starts on, or a saved choice of it is lost.
  test('an opt-in category stays off until the owner turns it on', async ({ assert }) => {
    const { manager } = await setup()
    assert.isFalse(await manager.allows(me, 'product', 'inbox'))
    assert.isTrue(await manager.allows(me, 'billing', 'inbox'))

    await manager.setPreferences(me, { preferences: { product: { inbox: true } } })
    assert.isTrue(await manager.allows(me, 'product', 'inbox'))
    assert.isFalse(await manager.allows(me, 'product', 'mail'))
  })

  // Fails if changing `optIn` in the config rewrites what an owner chose.
  test('changing optIn in the config only moves the cells nobody chose', async ({ assert }) => {
    const { manager, db, emitter } = await setup()
    await manager.setPreferences(me, {
      preferences: { billing: { mail: false }, product: { inbox: true } },
    })

    const flipped = new InboxManager(
      defineConfig({
        ...PREFERENCES,
        categories: {
          ...PREFERENCES.categories,
          billing: { label: 'Billing', optIn: true },
          product: { label: 'Product updates' },
        },
      }),
      db,
      emitter
    )
    const response = await flipped.preferencesFor(me)
    // Chosen: kept. Never touched: the new default.
    assert.deepEqual(choices(response).billing, { inbox: false, mail: false })
    assert.deepEqual(choices(response).product, { inbox: true, mail: true })
  })

  // Fails if a choice or a switch reaches another tenant or another owner.
  test('preferences are per owner and tenant', async ({ assert }) => {
    const { manager, rows } = await setup()
    await manager.setPreferences(me, {
      preferences: { billing: { inbox: false } },
      channels: { mail: false },
    })

    assert.isFalse(await manager.allows(me, 'billing', 'inbox'))
    assert.isTrue(await manager.allows(meInOrg, 'billing', 'inbox'))
    assert.isTrue(await manager.allows(meInOrg, 'billing', 'mail'))
    assert.isTrue(await manager.allows(sophie, 'billing', 'inbox'))
    assert.deepEqual(choices(await manager.preferencesFor(meInOrg)).billing, {
      inbox: true,
      mail: true,
    })

    await manager.setPreferences(meInOrg, { preferences: { comments: { inbox: false } } })
    assert.deepEqual(await rows(meInOrg), ['comments/inbox=false'])
    assert.deepEqual(await rows(me), ['*/mail=false', 'billing/inbox=false'])
    assert.deepEqual(await rows(sophie), [])
  })

  // Fails if two saves of one cell at once fail, or leave two rows.
  test('concurrent saves of the same cell keep one row', async ({ assert }) => {
    const { manager, rows } = await setup()
    const results = await Promise.allSettled(
      [false, true, false, true, false, true].map((mail, i) =>
        manager.setPreferences(me, {
          preferences: { billing: { mail, inbox: i % 2 === 0 } },
          channels: { mail: i % 2 === 1 },
        })
      )
    )
    assert.deepEqual(
      results.map((r) => r.status),
      Array(6).fill('fulfilled')
    )
    const stored = await rows()
    assert.lengthOf(
      stored.filter((r) => r.startsWith('billing/mail=')),
      1
    )
    assert.lengthOf(
      stored.filter((r) => r.startsWith('billing/inbox=')),
      1
    )
    assert.isAtMost(stored.filter((r) => r.startsWith('*/mail=')).length, 1)
  })
})

test.group('Preferences | the event', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if the event carries what did not change, or is sent twice.
  test('carries only the choices that changed', async ({ assert }) => {
    const { manager, events } = await setup()
    await manager.setPreferences(meInOrg, {
      preferences: {
        billing: { inbox: true, mail: false },
        product: { mail: true },
        security: { mail: false },
      },
      channels: { inbox: true, mail: false },
    })
    assert.deepEqual(events, [
      {
        target: meInOrg,
        categories: { billing: { mail: false }, product: { mail: true } },
        channels: { mail: false },
      },
    ])
  })

  // Fails if a save that changed nothing announces a change.
  test('is not sent when nothing changed', async ({ assert }) => {
    const { manager, events } = await setup()
    await manager.setPreferences(me, {
      preferences: { billing: { mail: false } },
      channels: { mail: false },
    })
    events.length = 0

    await manager.setPreferences(me, {
      preferences: { billing: { mail: false }, comments: { inbox: true } },
    })
    await manager.setPreferences(me, {
      preferences: { security: { mail: false } },
      channels: { mail: false },
    })
    await manager.setPreferences(me, { preferences: { product: { mail: false } } })
    assert.deepEqual(events, [])

    await manager.setPreferences(me, { preferences: { billing: { mail: true } } })
    assert.deepEqual(events, [
      { target: me, categories: { billing: { mail: true } }, channels: {} },
    ])
  })

  // Fails if a listener can run before the save is visible to others (it
  // reads on the default connection, as a queued job would).
  test('is sent once the save is committed', async ({ assert }) => {
    const { manager, emitter, db } = await setup()
    let seen: unknown = 'not called'
    emitter.on('inbox:preferences_changed', async () => {
      const row = await db
        .from('inbox_preferences')
        .where({ notifiable_id: '1', category: 'billing', channel: 'mail' })
        .select('enabled')
        .first()
      seen = row ? Boolean(row.enabled) : null
    })
    await manager.setPreferences(me, { preferences: { billing: { mail: false } } })
    assert.isFalse(seen)
  })

  // Fails if a listener that throws turns a saved choice into a failure.
  test('a failing listener does not fail the save', async ({ assert }) => {
    const { manager, emitter, rows } = await setup()
    emitter.on('inbox:preferences_changed', () => {
      throw new Error('listener failed')
    })
    const response = await manager.setPreferences(me, { preferences: { billing: { mail: false } } })
    assert.deepEqual(choices(response).billing, { inbox: true, mail: false })
    assert.deepEqual(await rows(), ['billing/mail=false'])
  })

  // Fails if a listener's error is swallowed silently (or logged somewhere
  // the app does not see) instead of through the app's logger.
  test("a failing listener is logged through the app's logger", async ({ assert }) => {
    const { app, manager, emitter } = await setup()
    const logged: unknown[][] = []
    const logger = await app.container.make('logger')
    logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof logger.error
    const failure = new Error('listener failed')
    emitter.on('inbox:preferences_changed', async () => {
      throw failure
    })

    await manager.setPreferences(me, { preferences: { billing: { mail: false } } })

    assert.lengthOf(logged, 1)
    assert.strictEqual((logged[0][0] as { err?: unknown }).err, failure)
    assert.match(String(logged[0][1]), /inbox:preferences_changed/)
  })
})

test.group('Preferences | verdicts', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if a Facteur channel is not mapped to its preference channel by `via`.
  test('refuses every Facteur channel that a choice turned off covers', async ({ assert }) => {
    const { manager } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { inbox: false, mail: false } } })
    assert.isFalse(await manager.allows(me, 'billing', 'mail'))
    assert.isFalse(await manager.allows(me, 'billing', 'inbox'))
    assert.isFalse(await manager.allows(me, 'billing', 'database'))
    assert.deepEqual(await manager.channelVerdicts(me, 'billing'), {
      inbox: false,
      database: false,
      mail: false,
    })
  })

  // Fails if one of the "always sends" cases reads the database or refuses.
  test('always allows what the preferences do not cover, without a query', async ({ assert }) => {
    const { manager, sqlOf, insertRow } = await setup()
    await manager.setPreferences(me, {
      preferences: { billing: { inbox: false, mail: false } },
      channels: { inbox: false, mail: false },
    })
    await insertRow(me, 'security', 'inbox', false)

    const cases: Array<[string | null, string]> = [
      [null, 'inbox'],
      ['marketing', 'mail'],
      ['security', 'inbox'],
      ['billing', 'sms'],
      ['comments', 'mail'],
      ['x'.repeat(300), 'mail'],
    ]
    for (const [category, channel] of cases) {
      const queries = await sqlOf(async () => {
        assert.isTrue(await manager.allows(me, category, channel), `${category}/${channel}`)
      })
      assert.lengthOf(queries, 0, `${category}/${channel}`)
    }
    const queries = await sqlOf(async () => {
      assert.deepEqual(await manager.channelVerdicts(me, 'security'), {
        inbox: true,
        database: true,
        mail: true,
      })
      assert.deepEqual(await manager.channelVerdicts(me, null), {
        inbox: true,
        database: true,
        mail: true,
      })
    })
    assert.lengthOf(queries, 0)
    // A category off a channel is decided without reading; the others read once.
    assert.deepEqual(await manager.channelVerdicts(me, 'comments'), {
      inbox: false,
      database: false,
      mail: true,
    })
  })

  // Fails if a locked category that is also opt-in starts off.
  test('a locked category that is also opt-in is always sent', async ({ assert }) => {
    const { manager } = await setup({
      ...PREFERENCES,
      categories: { security: { label: 'Security', locked: true, optIn: true } },
    })
    assert.isTrue(await manager.allows(me, 'security', 'inbox'))
    assert.deepEqual(choices(await manager.preferencesFor(me)).security, {
      inbox: true,
      mail: true,
    })
  })

  // Fails if `allows` and `channelVerdicts` ever disagree, whatever is stored.
  test('allows and channelVerdicts give the same answers', async ({ assert }) => {
    const scenarios: Array<{
      name: string
      update?: Parameters<InboxManager['setPreferences']>[1]
      rows?: Array<[string, string, boolean | null]>
      mailSwitch?: boolean
    }> = [
      { name: 'without choices' },
      { name: 'a category turned off', update: { preferences: { billing: { mail: false } } } },
      { name: 'an opt-in turned on', update: { preferences: { product: { mail: true } } } },
      {
        name: 'a channel turned off',
        update: { preferences: { product: { inbox: true } }, channels: { inbox: false } },
      },
      {
        name: 'a channel turned off and on again',
        update: { preferences: { billing: { inbox: false } }, channels: { inbox: true } },
      },
      {
        name: 'a stored switch of a channel without a switch',
        update: { preferences: { product: { mail: true } } },
        rows: [['*', 'mail', false]],
        mailSwitch: false,
      },
      { name: 'a choice of a locked category', rows: [['security', 'inbox', false]] },
      {
        name: 'a choice and a switch without a value',
        rows: [
          ['billing', 'mail', null],
          ['*', 'inbox', null],
        ],
      },
    ]
    for (const scenario of scenarios) {
      const { manager, insertRow } = await setup({
        ...PREFERENCES,
        preferences: {
          channels: {
            inbox: { label: 'In the app', via: ['inbox', 'database'] },
            mail: { label: 'Email', globalSwitch: scenario.mailSwitch ?? true },
          },
        },
      })
      if (scenario.update) await manager.setPreferences(me, scenario.update)
      for (const [category, channel, enabled] of scenario.rows ?? []) {
        await insertRow(me, category, channel, enabled)
      }
      for (const category of ['billing', 'comments', 'security', 'product', 'marketing']) {
        const verdicts = await manager.channelVerdicts(me, category)
        for (const channel of ['inbox', 'database', 'mail']) {
          assert.equal(
            verdicts[channel],
            await manager.allows(me, category, channel),
            `${scenario.name}: ${category}/${channel}`
          )
        }
      }
      for (const app of apps.splice(0)) await teardownApp(app)
    }
  })

  // Fails if a stored `null` reads as off instead of as the default.
  test('a stored choice or switch without a value reads as the default', async ({ assert }) => {
    const { manager, insertRow } = await setup()
    await insertRow(me, 'billing', 'mail', null)
    await insertRow(me, '*', 'inbox', null)
    await insertRow(me, 'product', 'mail', null)
    const response = await manager.preferencesFor(me)
    assert.deepEqual(choices(response).billing, { inbox: true, mail: true })
    assert.deepEqual(choices(response).product, { inbox: false, mail: false })
    assert.isTrue(response.channels[0].enabled)
  })
})

test.group('Preferences | off', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if an app without preferences pays a query, or stores a row.
  test('without preferences every method answers without the database', async ({ assert }) => {
    const { manager, sqlOf, rows, events } = await setup({
      categories: { billing: { label: 'Billing' } },
    })
    const queries = await sqlOf(async () => {
      assert.deepEqual(await manager.preferencesFor(me), {
        channels: [],
        groups: [],
        categories: [],
      })
      assert.deepEqual(
        await manager.setPreferences(me, { preferences: { billing: { inbox: false } } }),
        { channels: [], groups: [], categories: [] }
      )
      assert.isTrue(await manager.allows(me, 'billing', 'inbox'))
      assert.deepEqual(await manager.channelVerdicts(me, 'billing'), {})
    })
    assert.deepEqual(queries, [])
    assert.deepEqual(await rows(), [])
    assert.deepEqual(events, [])
  })
})

/** The app declares the push column itself (decision 14 of Stage 5). */
const WITH_PUSH: InboxConfig = {
  ...PREFERENCES,
  preferences: {
    channels: {
      inbox: { label: 'In the app', via: ['inbox', 'database'] },
      mail: { label: 'Email' },
      push: { label: 'Push', via: ['push'] },
    },
  },
  push: { ...generateVapidKeys(), subject: 'mailto:ops@acme.test' },
}

test.group('Preferences | the push column', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if the client cannot tell the push column apart.
  test('the listing marks the column that covers push', async ({ assert }) => {
    const { manager } = await setup(WITH_PUSH)
    const { channels } = await manager.preferencesFor(me)
    assert.deepEqual(
      channels.map((channel) => [channel.key, channel.inbox, channel.push]),
      [
        ['inbox', true, false],
        ['mail', false, false],
        ['push', false, true],
      ]
    )
    // Without one, no column says push.
    const off = await setup()
    const plain = await off.manager.preferencesFor(me)
    assert.isFalse(plain.channels.some((channel) => channel.push))
  })

  test('allows answers for "push" as for a Facteur channel', async ({ assert }) => {
    const { manager } = await setup(WITH_PUSH)
    assert.isTrue(await manager.allows(me, 'billing', 'push'))
    await manager.setPreferences(me, { preferences: { billing: { push: false } } })
    assert.isFalse(await manager.allows(me, 'billing', 'push'))
    assert.isTrue(await manager.allows(me, 'billing', 'inbox'))
    // A locked category is always sent; an opt-in one waits for the owner.
    assert.isTrue(await manager.allows(me, 'security', 'push'))
    assert.isFalse(await manager.allows(me, 'product', 'push'))
    // The column's own switch turns every category off at once.
    await manager.setPreferences(me, { preferences: { billing: { push: true } } })
    await manager.setPreferences(me, { channels: { push: false } })
    assert.isFalse(await manager.allows(me, 'billing', 'push'))
    // A category that does not offer the column is not its to refuse.
    assert.isTrue(await manager.allows(me, 'comments', 'push'))
    assert.isTrue(await manager.allows(sophie, 'billing', 'push'))
  })

  // Task 8 follow-up: a user is never offered a switch that does nothing.
  test('push off: the push-only column is not listed and a write to it is ignored', async ({
    assert,
  }) => {
    // Without a push block the column is a boot error: keys unset is the only way to be off.
    {
      const { manager, rows, insertRow, events } = await setup({
        ...WITH_PUSH,
        push: { publicKey: undefined, privateKey: undefined, subject: undefined } as any,
      })
      await insertRow(me, 'billing', 'push', false)
      await insertRow(me, '*', 'push', false)

      const listed = await manager.preferencesFor(me)
      assert.deepEqual(
        listed.channels.map((channel) => channel.key),
        ['inbox', 'mail']
      )
      for (const category of listed.categories) assert.notProperty(category.channels, 'push')

      const saved = await manager.setPreferences(me, {
        preferences: { billing: { push: true, mail: false } },
        channels: { push: true },
      })
      assert.deepEqual(
        saved.channels.map((channel) => channel.key),
        ['inbox', 'mail']
      )
      // The stored choices stay as they were, for when push is on again.
      assert.deepEqual(await rows(), ['*/push=false', 'billing/mail=false', 'billing/push=false'])
      assert.deepEqual(
        events.map((event) => [event.categories, event.channels]),
        [[{ billing: { mail: false } }, {}]]
      )
    }
  })

  test('push on: the column is listed with its stored choices', async ({ assert }) => {
    const { manager, insertRow } = await setup(WITH_PUSH)
    await insertRow(me, 'billing', 'push', false)
    const listed = await manager.preferencesFor(me)
    assert.deepEqual(
      listed.channels.map((channel) => channel.key),
      ['inbox', 'mail', 'push']
    )
    assert.isFalse((choices(listed).billing as Record<string, boolean>).push)
  })

  test('push off: a column that also covers a Facteur channel stays', async ({ assert }) => {
    const { manager } = await setup({
      ...PREFERENCES,
      preferences: {
        channels: {
          inbox: { label: 'In the app', via: ['inbox', 'database'] },
          mail: { label: 'Email and push', via: ['mail', 'push'] },
        },
      },
      push: { publicKey: undefined, privateKey: undefined, subject: undefined } as any,
    })
    const listed = await manager.preferencesFor(me)
    assert.deepEqual(
      listed.channels.map((channel) => [channel.key, channel.push]),
      [
        ['inbox', false],
        ['mail', true],
      ]
    )
    assert.property(choices(listed).billing, 'mail')
  })

  test('a keyless fakePush() lists the column while it is on', async ({ assert }) => {
    const { manager } = await setup({
      ...WITH_PUSH,
      push: { publicKey: undefined, privateKey: undefined, subject: undefined } as any,
    })
    const keys = async () => {
      const listed = await manager.preferencesFor(me)
      return listed.channels.map(({ key }) => key)
    }
    assert.deepEqual(await keys(), ['inbox', 'mail'])
    const fake = fakePush(manager)
    try {
      assert.deepEqual(await keys(), ['inbox', 'mail', 'push'])
      await manager.setPreferences(me, { preferences: { billing: { push: false } } })
      assert.isFalse(await manager.allows(me, 'billing', 'push'))
    } finally {
      await fake.restore()
    }
    assert.deepEqual(await keys(), ['inbox', 'mail'])
  })
})

/**
 * Digests, notification hours and the time zone in the preferences
 * (Task 3 of Stage 6), after the reference's
 * `REF/src/Concerns/UpdatesPreferences.php` and
 * `REF/tests/NotificationHoursTest.php:415,447`. The frequency is per
 * owner and tenant, on the `(category, '*')` row; the hours and the zone
 * are the person's, on the `('*', '*')` row of tenant `''` (decision 1).
 */
const HOURS_DAYS = {
  monday: ['07:00-22:00'],
  tuesday: ['07:00-22:00'],
  wednesday: ['07:00-22:00'],
  thursday: ['07:00-22:00'],
  friday: ['07:00-22:00'],
  saturday: ['09:00-12:00'],
  sunday: [],
}

const DIGESTS: InboxConfig = {
  categories: {
    billing: { label: 'Billing', digest: true },
    comments: { label: 'Comments', channels: ['inbox'] },
    security: { label: 'Security', locked: true },
    team: { label: 'Team', digest: true },
    product: { label: 'Product updates' },
  },
  preferences: {
    channels: {
      inbox: { label: 'In the app', via: ['inbox', 'database'] },
      mail: { label: 'Email' },
    },
  },
  digests: {
    url: 'https://app.acme.test',
    notifiableOf: () => null,
    frequencies: ['daily', 'weekly'],
    timezone: 'Europe/Lisbon',
  },
  notificationHours: { days: { saturday: ['09:00-12:00'], sunday: [] } },
}

/** The settings of the person's `('*', '*')` row of tenant `''`, parsed. */
async function personSettings(db: Awaited<ReturnType<typeof setup>>['db'], target = me) {
  const row = await db
    .from('inbox_preferences')
    .where({
      notifiable_type: target.type,
      notifiable_id: target.id,
      tenant_id: '',
      category: '*',
      channel: '*',
    })
    .select('settings')
    .first()
  if (!row || row.settings === null) return null
  return typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings
}

/** The frequency of each category in a response. */
function frequencies(response: { categories: Array<{ key: string; frequency: unknown }> }) {
  return Object.fromEntries(response.categories.map((c) => [c.key, c.frequency]))
}

test.group('Preferences | digests and hours, listing', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if a digest channel or a frequency is not marked, a category
  // without a digest gets one, or a new key is missing.
  test('lists the digest channels, the frequencies, the hours and the zone', async ({ assert }) => {
    const { manager } = await setup(DIGESTS)
    const table = await manager.preferencesFor(me)

    assert.deepEqual(
      table.channels.map((c) => [c.key, c.digest]),
      [
        ['inbox', false],
        ['mail', true],
      ]
    )
    assert.deepEqual(frequencies(table), {
      billing: 'instant',
      comments: null,
      security: null,
      team: 'instant',
      product: null,
    })
    assert.deepEqual(table.frequencies, ['instant', 'daily', 'weekly'])
    // Off until the person turns them on, with the config's days.
    assert.deepEqual(table.notificationHours, { enabled: false, days: HOURS_DAYS })
    assert.isNull(table.timezone)
  })

  // Fails if digests without hours list hours, or hours without digests
  // list frequencies (feature off = key absent, not null).
  test('each feature adds only its own keys', async ({ assert }) => {
    const onlyDigests = await setup({ ...DIGESTS, notificationHours: false })
    const a = await onlyDigests.manager.preferencesFor(me)
    assert.notProperty(a, 'notificationHours')
    assert.deepEqual(a.frequencies, ['instant', 'daily', 'weekly'])
    assert.property(a, 'timezone')

    const withoutDigests = { ...DIGESTS, digests: false as const }
    const onlyHours = await setup({
      ...withoutDigests,
      categories: { ...DIGESTS.categories, billing: { label: 'Billing' }, team: { label: 'Team' } },
    })
    const b = await onlyHours.manager.preferencesFor(me)
    assert.notProperty(b, 'frequencies')
    assert.deepEqual(frequencies(b), {
      billing: null,
      comments: null,
      security: null,
      team: null,
      product: null,
    })
    assert.isTrue(b.channels.every((c) => c.digest === false))
    assert.deepEqual(b.notificationHours, { enabled: false, days: HOURS_DAYS })
    assert.property(b, 'timezone')
  })

  // Fails if the listing with digests and hours pays a second query, or the
  // one without them reads more than before (off = zero cost).
  test('reads with one query, and without the features as before', async ({ assert }) => {
    const on = await setup(DIGESTS)
    await on.manager.setPreferences(meInOrg, {
      frequencies: { billing: 'daily' },
      notificationHours: { enabled: true },
      timezone: 'Asia/Kolkata',
    })
    const queries = await on.sqlOf(() => on.manager.preferencesFor(meInOrg))
    assert.lengthOf(queries, 1)
    const table = await on.manager.preferencesFor(meInOrg)
    assert.equal(frequencies(table).billing, 'daily')
    assert.isTrue(table.notificationHours?.enabled)
    assert.equal(table.timezone, 'Asia/Kolkata')

    const off = await setup()
    const plain = await off.sqlOf(() => off.manager.preferencesFor(me))
    assert.lengthOf(plain, 1)
    assert.notMatch(plain[0], /settings|\bor\b/i)
    const listed = await off.manager.preferencesFor(me)
    assert.deepEqual(Object.keys(listed), ['channels', 'groups', 'categories'])
    assert.isTrue(listed.channels.every((c) => c.digest === false))
    assert.isTrue(listed.categories.every((c) => c.frequency === null))
  })

  // Fails if a frequency the config no longer offers, or a garbled one, is
  // listed instead of `instant` (REF `ChecksPreferences.php:83-90`).
  test('a stored frequency that is no longer offered reads as instant', async ({ assert }) => {
    const { manager, db } = await setup(DIGESTS)
    const now = sqlDateTime(db.connection(), new Date())
    for (const [category, frequency] of [
      ['billing', 'hourly'],
      ['team', 'weekly'],
    ]) {
      await db.table('inbox_preferences').insert({
        notifiable_type: 'users',
        notifiable_id: '1',
        tenant_id: '',
        category,
        channel: '*',
        enabled: null,
        settings: JSON.stringify({ frequency }),
        created_at: now,
        updated_at: now,
      })
    }
    const table = await manager.preferencesFor(me)
    assert.equal(frequencies(table).billing, 'instant')
    assert.equal(frequencies(table).team, 'weekly')
  })
})

test.group('Preferences | digests and hours, saving', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if a frequency is not saved, not read back, or no event says so.
  test('saves a frequency and reads it back', async ({ assert }) => {
    const { manager, events } = await setup(DIGESTS)
    const table = await manager.setPreferences(me, { frequencies: { billing: 'weekly' } })
    assert.equal(frequencies(table).billing, 'weekly')
    assert.equal(frequencies(await manager.preferencesFor(me)).billing, 'weekly')
    assert.deepEqual(events, [
      { target: me, categories: {}, channels: {}, frequencies: { billing: 'weekly' } },
    ])

    // Back to instant, then the same again: one more event, not two.
    await manager.setPreferences(me, { frequencies: { billing: 'instant' } })
    await manager.setPreferences(me, { frequencies: { billing: 'instant' } })
    assert.lengthOf(events, 2)
    assert.equal(frequencies(await manager.preferencesFor(me)).billing, 'instant')
  })

  // Fails if a frequency not offered, or one for a category without a
  // digest (locked, no digest channel, unknown), is stored.
  test('ignores a frequency it cannot save', async ({ assert }) => {
    const { manager, rows, events } = await setup(DIGESTS)
    const table = await manager.setPreferences(me, {
      frequencies: {
        billing: 'hourly',
        comments: 'daily',
        security: 'daily',
        product: 'daily',
        marketing: 'daily',
        team: 'nightly' as never,
      },
    })
    assert.deepEqual(frequencies(table), {
      billing: 'instant',
      comments: null,
      security: null,
      team: 'instant',
      product: null,
    })
    assert.deepEqual(await rows(), [])
    assert.deepEqual(events, [])
  })

  // Fails if the frequency leaks between tenants, or the hours do not
  // follow the person into every tenant (decision 1).
  test('the frequency is per tenant, the hours and the zone are the person’s', async ({
    assert,
  }) => {
    const { manager, db } = await setup(DIGESTS)
    await manager.setPreferences(meInOrg, {
      frequencies: { billing: 'daily' },
      notificationHours: { enabled: true, days: { monday: ['09:00-17:00'] } },
      timezone: 'America/Sao_Paulo',
    })
    const inOrg = await manager.preferencesFor(meInOrg)
    const inNone = await manager.preferencesFor(me)
    const inOther = await manager.preferencesFor({ ...me, tenantId: 'org-3' })
    assert.equal(frequencies(inOrg).billing, 'daily')
    assert.equal(frequencies(inNone).billing, 'instant')
    assert.equal(frequencies(inOther).billing, 'instant')
    for (const table of [inOrg, inNone, inOther]) {
      assert.deepEqual(table.notificationHours, {
        enabled: true,
        days: { ...HOURS_DAYS, monday: ['09:00-17:00'] },
      })
      assert.equal(table.timezone, 'America/Sao_Paulo')
    }
    assert.deepEqual(await personSettings(db), {
      timezone: 'America/Sao_Paulo',
      notification_hours: { enabled: true, days: { ...HOURS_DAYS, monday: ['09:00-17:00'] } },
    })
    // Another owner is untouched.
    const theirs = await manager.preferencesFor(sophie)
    assert.equal(frequencies(theirs).billing, 'instant')
    assert.deepEqual(theirs.notificationHours, { enabled: false, days: HOURS_DAYS })
    assert.isNull(theirs.timezone)
    assert.isNull(await personSettings(db, sophie))
  })

  // Fails if turning the hours on does not start from the config's days,
  // a day saved replaces the others, or the ranges are not sorted
  // (REF `NotificationHoursTest.php:415`).
  test('hours: on with the config’s days; a day saved keeps the others', async ({ assert }) => {
    const { manager, events } = await setup(DIGESTS)
    const on = await manager.setPreferences(me, { notificationHours: { enabled: true } })
    assert.deepEqual(on.notificationHours, { enabled: true, days: HOURS_DAYS })

    const changed = await manager.setPreferences(me, {
      notificationHours: { days: { monday: [], tuesday: ['14:00-18:00', '08:00-10:00'] } },
      timezone: 'Europe/Amsterdam',
    })
    const days = { ...HOURS_DAYS, monday: [], tuesday: ['08:00-10:00', '14:00-18:00'] }
    assert.deepEqual(changed.notificationHours, { enabled: true, days })
    assert.equal(changed.timezone, 'Europe/Amsterdam')

    // The same again changes nothing, and says nothing.
    await manager.setPreferences(me, {
      notificationHours: { days: { tuesday: ['08:00-10:00', '14:00-18:00'] } },
      timezone: 'Europe/Amsterdam',
    })
    assert.deepEqual(
      events.map((e) => [e.notificationHours, e.timezone]),
      [
        [{ enabled: true, days: HOURS_DAYS }, undefined],
        [{ enabled: true, days }, 'Europe/Amsterdam'],
      ]
    )
  })

  // Fails if a save could leave the hours on with no range in the week, or
  // stores ranges it should refuse, or half a save (REF :100-112).
  test('hours: refuses a week without a range while on, and saves nothing', async ({ assert }) => {
    const { manager, db } = await setup(DIGESTS)
    const empty = Object.fromEntries(Object.keys(HOURS_DAYS).map((day) => [day, []]))
    await assert.rejects(
      () =>
        manager.setPreferences(me, {
          notificationHours: { enabled: true, days: empty },
          frequencies: { billing: 'daily' },
        }),
      /at least one range/
    )
    assert.isNull(await personSettings(db))
    assert.equal(frequencies(await manager.preferencesFor(me)).billing, 'instant')

    // Off, an empty week is kept; turning them on is then refused.
    await manager.setPreferences(me, { notificationHours: { days: empty } })
    await assert.rejects(
      () => manager.setPreferences(me, { notificationHours: { enabled: true } }),
      /at least one range/
    )
    for (const days of [
      { monday: ['7-22'] },
      { monday: ['01:00-02:00', '03:00-04:00', '05:00-06:00', '07:00-08:00', '09:00-10:00'] },
    ]) {
      await assert.rejects(
        () => manager.setPreferences(me, { notificationHours: { days } }),
        /notificationHours\.days\.monday/
      )
    }
    for (const timezone of ['Mars/Olympus', '+03:00', '']) {
      await assert.rejects(() => manager.setPreferences(me, { timezone }), /time zone/)
    }
  })

  // Fails if the zone is stored as typed instead of its spelling, or an
  // alias of the stored zone counts as a change.
  test('the zone: stored in its spelling; an alias is no change', async ({ assert }) => {
    const { manager, db, events } = await setup(DIGESTS)
    await manager.setPreferences(me, { timezone: 'utc' })
    assert.deepEqual(await personSettings(db), { timezone: 'UTC' })
    await manager.setPreferences(me, { timezone: 'Asia/Kolkata' })
    await manager.setPreferences(me, { timezone: 'Asia/Calcutta' })
    const settings = await personSettings(db)
    assert.equal(settings.timezone, 'Asia/Kolkata')
    assert.deepEqual(
      events.map((e) => e.timezone),
      ['UTC', 'Asia/Kolkata']
    )
  })

  // Fails if the flags Task 7 reschedules from miss a change, or report one
  // that did not happen.
  test('reports what changed, for rescheduling', async ({ assert }) => {
    const { manager } = await setup(DIGESTS)
    const first = await manager.savePreferences(me, {
      frequencies: { billing: 'daily', team: 'instant' },
      notificationHours: { enabled: true },
      timezone: 'Asia/Tokyo',
    })
    assert.deepEqual(first.changed, { frequencies: ['billing'], hours: true, timezone: true })
    const again = await manager.savePreferences(me, {
      frequencies: { billing: 'daily' },
      notificationHours: { enabled: true },
      timezone: 'Asia/Tokyo',
    })
    assert.deepEqual(again.changed, { frequencies: [], hours: false, timezone: false })
  })

  // Fails if a zone saved while the app's hook answers one is reported as
  // a change to reschedule from (decision 5: the hook's zone applies).
  test('a zone saved under the app’s hook is no change to reschedule from', async ({ assert }) => {
    const { manager, events } = await setup({ ...DIGESTS, timezoneOf: () => 'Asia/Tokyo' })
    const saved = await manager.savePreferences(me, { timezone: 'Europe/Paris' })
    assert.deepEqual(saved.changed, { frequencies: [], hours: false, timezone: false })
    const table = await manager.preferencesFor(me)
    // The zone the hours run in (final review B, I-1): the hook's.
    assert.equal(table.timezone, 'Asia/Tokyo')
    assert.equal(await manager.timezoneOf(me), 'Asia/Tokyo')
    assert.deepEqual(
      events.map((e) => e.timezone),
      ['Europe/Paris']
    )
  })

  // Final review B, I-1. Fails if the listing names the zone saved while
  // the app's timezoneOf answers another, which outranks it: the editor
  // would say the hours run in a zone they do not run in.
  test('the listing and the save answer the zone of the app’s hook', async ({ assert }) => {
    const { manager } = await setup({ ...DIGESTS, timezoneOf: () => 'Asia/Tokyo' })
    const listed = await manager.preferencesFor(me)
    assert.equal(listed.timezone, 'Asia/Tokyo')
    const saved = await manager.setPreferences(me, { timezone: 'Europe/Paris' })
    assert.equal(saved.timezone, 'Asia/Tokyo')
    const unchanged = await manager.setPreferences(me, { timezone: 'Europe/Paris' })
    assert.equal(unchanged.timezone, 'Asia/Tokyo')
    const again = await manager.preferencesFor(me)
    assert.equal(again.timezone, 'Asia/Tokyo')

    // A hook that answers nothing: the zone saved.
    const none = await setup({ ...DIGESTS, timezoneOf: () => null })
    await none.manager.setPreferences(me, { timezone: 'Europe/Paris' })
    const saved2 = await none.manager.preferencesFor(me)
    assert.equal(saved2.timezone, 'Europe/Paris')
  })

  // Fails if a key whose feature is off is stored by a direct call.
  test('a feature that is off ignores its keys', async ({ assert }) => {
    const { manager, rows, db, events } = await setup()
    const table = await manager.setPreferences(me, {
      frequencies: { billing: 'daily' },
      notificationHours: { enabled: true },
      timezone: 'Asia/Tokyo',
    })
    assert.notProperty(table, 'frequencies')
    assert.deepEqual(await rows(), [])
    assert.isNull(await personSettings(db))
    assert.deepEqual(events, [])
  })
})

test.group('Preferences | hours at the same time', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if one save of a day overwrites another made at the same time
  // (a read-modify-write without the lock; REF NotificationHoursTest :447).
  test('two saves of different days at once keep both days', async ({ assert }) => {
    const { manager } = await setup(DIGESTS)
    const results = await Promise.allSettled([
      manager.setPreferences(me, { notificationHours: { days: { monday: ['09:00-17:00'] } } }),
      manager.setPreferences(meInOrg, {
        notificationHours: { days: { tuesday: ['10:00-11:00'] } },
      }),
      manager.setPreferences(me, { notificationHours: { days: { friday: ['12:00-13:00'] } } }),
      manager.setPreferences(me, { notificationHours: { enabled: true } }),
    ])
    assert.deepEqual(
      results.map((r) => r.status),
      Array(4).fill('fulfilled')
    )
    const table = await manager.preferencesFor(me)
    assert.deepEqual(table.notificationHours, {
      enabled: true,
      days: {
        ...HOURS_DAYS,
        monday: ['09:00-17:00'],
        tuesday: ['10:00-11:00'],
        friday: ['12:00-13:00'],
      },
    })
  })

  // Fails if a pause and an hours save at once lose one of them.
  test('a save of the hours and a pause at once keep both', async ({ assert }) => {
    const { manager, db } = await setup({ ...DIGESTS, pause: {} })
    const until = new Date(Date.now() + 3_600_000)
    const results = await Promise.allSettled([
      manager.setPreferences(me, { notificationHours: { days: { monday: ['09:00-17:00'] } } }),
      manager.pause(meInOrg, until),
      manager.setPreferences(me, { timezone: 'Asia/Tokyo' }),
    ])
    assert.deepEqual(
      results.map((r) => r.status),
      Array(3).fill('fulfilled')
    )
    const settings = await personSettings(db)
    assert.equal(settings.paused_until, until.toISOString())
    assert.equal(settings.timezone, 'Asia/Tokyo')
    assert.deepEqual(settings.notification_hours.days.monday, ['09:00-17:00'])
  })
})

test.group('Preferences | timezoneOf and quietState', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if the sources are read in another order (decision 5): the app's
  // hook, the zone saved, `digests.timezone`, then UTC.
  test('timezoneOf: the hook, then the zone saved, then the config, then UTC', async ({
    assert,
  }) => {
    const zones: Record<string, string | null> = { '1': 'Asia/Kathmandu', '2': null }
    const { manager } = await setup({
      ...DIGESTS,
      timezoneOf: (owner) => zones[owner.id],
    })
    assert.equal(await manager.timezoneOf(me), 'Asia/Kathmandu')
    assert.equal(await manager.timezoneOf(sophie), 'Europe/Lisbon')
    await manager.setPreferences({ ...sophie, tenantId: 'org-9' }, { timezone: 'utc' })
    assert.equal(await manager.timezoneOf(sophie), 'UTC')
    await manager.setPreferences(sophie, { timezone: 'Asia/Tokyo' })
    assert.equal(await manager.timezoneOf({ ...sophie, tenantId: 'org-3' }), 'Asia/Tokyo')

    const hoursOnly = { ...DIGESTS, digests: false as const }
    const plain = await setup({
      ...hoursOnly,
      categories: { billing: { label: 'Billing' } },
    })
    assert.equal(await plain.manager.timezoneOf(me), 'UTC')
  })

  // Fails if a hook that throws, or answers a zone that is not one, fails
  // the caller, is not logged, or is logged with more than identifiers.
  test('timezoneOf: a failing or wrong hook is logged and skipped', async ({ assert }) => {
    let answer: () => unknown = () => {
      throw new TypeError('secret detail')
    }
    const { app, manager } = await setup({
      ...DIGESTS,
      timezoneOf: () => answer() as string,
    })
    const logged: unknown[][] = []
    const logger = await app.container.make('logger')
    logger.error = ((...args: unknown[]) => logged.push(args)) as typeof logger.error
    logger.warn = ((...args: unknown[]) => logged.push(args)) as typeof logger.warn
    await manager.setPreferences(meInOrg, { timezone: 'Asia/Tokyo' })

    assert.equal(await manager.timezoneOf(meInOrg), 'Asia/Tokyo')
    assert.deepEqual(logged[0][0], {
      owner: { type: 'users', id: '1', tenantId: 'org-9' },
      err: { name: 'TypeError' },
    })
    assert.notInclude(JSON.stringify(logged), 'secret detail')

    answer = async () => '+03:00'
    assert.equal(await manager.timezoneOf(meInOrg), 'Asia/Tokyo')
    assert.deepEqual(logged[1][0], { owner: { type: 'users', id: '1', tenantId: 'org-9' } })
    assert.notInclude(JSON.stringify(logged[1]), '+03:00')

    answer = () => 'europe/paris'
    assert.equal(await manager.timezoneOf(meInOrg), 'Europe/Paris')
    assert.lengthOf(logged, 2)
  })

  // Fails if the state takes more than one read, misses the pause or the
  // hours, or reports hours the person has not turned on.
  test('quietState: the pause, the hours and the zone from one read', async ({ assert }) => {
    const { manager, sqlOf } = await setup({ ...DIGESTS, pause: {} })
    assert.deepEqual(await manager.quietState(me), {
      pausedUntil: null,
      hours: null,
      timezone: 'Europe/Lisbon',
    })
    const until = new Date(Date.now() + 3_600_000)
    await manager.pause(me, until)
    await manager.setPreferences(meInOrg, {
      notificationHours: { enabled: true, days: { monday: ['09:00-17:00'] } },
      timezone: 'Asia/Kolkata',
    })
    let state: Awaited<ReturnType<typeof manager.quietState>> | undefined
    const queries = await sqlOf(async () => {
      state = await manager.quietState(meInOrg)
    })
    assert.lengthOf(queries, 1)
    assert.deepEqual(state, {
      pausedUntil: new Date(Math.floor(until.getTime())),
      hours: { ...HOURS_DAYS, monday: ['09:00-17:00'] },
      timezone: 'Asia/Kolkata',
    })
  })
})

/** The raw settings of the owner's `(category, '*')` row, parsed, or `null`. */
async function categorySettings(
  db: Awaited<ReturnType<typeof setup>>['db'],
  category: string,
  target = me
) {
  const row = await db
    .from('inbox_preferences')
    .where({
      notifiable_type: target.type,
      notifiable_id: target.id,
      tenant_id: target.tenantId ?? '',
      category,
      channel: '*',
    })
    .select('settings')
    .first()
  if (!row || row.settings === null) return null
  return typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings
}

/** Stores a `(category, '*')` settings row as an older release or a direct write would. */
async function insertCategorySettings(
  db: Awaited<ReturnType<typeof setup>>['db'],
  category: string,
  settings: Record<string, unknown>
) {
  const now = sqlDateTime(db.connection(), new Date())
  await db.table('inbox_preferences').insert({
    notifiable_type: me.type,
    notifiable_id: me.id,
    tenant_id: '',
    category,
    channel: '*',
    enabled: null,
    settings: JSON.stringify(settings),
    created_at: now,
    updated_at: now,
  })
}

test.group('Preferences | saving, Task 3 review fixes', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // m-1: fails if what changed is decided from the default connection: a
  // replica that has not applied the last save makes a real change look
  // like none, and nothing is written.
  test('what a save changes is read on the write connection', async ({ assert }) => {
    const { manager, db, rows } = await setup(DIGESTS)
    await manager.setPreferences(me, {
      frequencies: { billing: 'daily' },
      preferences: { billing: { mail: false } },
    })
    const replica = replicaBehind(db, ['inbox_preferences'])
    let table: Awaited<ReturnType<typeof manager.setPreferences>>
    try {
      table = await manager.setPreferences(me, {
        frequencies: { billing: 'instant' },
        preferences: { billing: { mail: true } },
      })
    } finally {
      replica.restore()
    }
    assert.deepEqual(await categorySettings(db, 'billing'), { frequency: 'instant' })
    assert.include(await rows(), 'billing/mail=true')
    // The answer is read there too.
    assert.equal(frequencies(table!).billing, 'instant')
  })

  // m-2: fails if the save decides from a read taken before its write,
  // outside its transaction: a save that lands after another one is then
  // taken for "no change" and lost.
  test('a save waiting on another one decides from what that one wrote', async ({ assert }) => {
    if (DIALECT === 'sqlite') return // one connection: nothing runs alongside
    const { manager, db } = await setup(DIGESTS)
    await manager.setPreferences(me, { frequencies: { billing: 'daily' } })
    const trx = await db.transaction()
    try {
      await trx
        .from('inbox_preferences')
        .where({ notifiable_id: '1', category: 'billing', channel: '*' })
        .update({ settings: JSON.stringify({ frequency: 'weekly' }) })
      const pending = manager.setPreferences(me, { frequencies: { billing: 'daily' } })
      await blockedOrSettled(db, pending)
      await trx.commit()
      await pending
    } catch (error) {
      if (!trx.isCompleted) await trx.rollback()
      throw error
    }
    assert.deepEqual(await categorySettings(db, 'billing'), { frequency: 'daily' })
  })

  // m-3: fails if saving instant over a frequency the config no longer
  // offers counts as no change: offering it again would silently put the
  // person back on it.
  test('instant over a frequency no longer offered is written', async ({ assert }) => {
    const { manager, db } = await setup(DIGESTS)
    await insertCategorySettings(db, 'billing', { frequency: 'hourly' })
    await manager.setPreferences(me, { frequencies: { billing: 'instant' } })
    assert.deepEqual(await categorySettings(db, 'billing'), { frequency: 'instant' })
  })

  // m-4: fails if a zone or hours save that changes nothing writes the
  // person's empty row.
  test('a zone or hours save that changes nothing writes nothing', async ({ assert }) => {
    const { manager, db } = await setup(DIGESTS)
    const { changed } = await manager.savePreferences(me, {
      notificationHours: { enabled: false, days: { saturday: ['09:00-12:00'] } },
    })
    assert.deepEqual(changed, { frequencies: [], hours: false, timezone: false })
    const [{ n }] = await db.from('inbox_preferences').count('* as n')
    assert.equal(Number(n), 0)

    await manager.setPreferences(me, { timezone: 'Asia/Tokyo' })
    const before = await personSettings(db)
    const again = await manager.savePreferences(me, { timezone: 'Asia/Tokyo' })
    assert.isFalse(again.changed.timezone)
    assert.deepEqual(await personSettings(db), before)
  })

  // m-6: fails if the person's settings, the cells and the frequencies of
  // one save are not one transaction: a failure after the settings are
  // written must leave nothing written and emit nothing.
  test('a save is all or nothing, and emits only once it is committed', async ({ assert }) => {
    const { manager, db, rows, events } = await setup(DIGESTS)
    const hooks = manager[INBOX_TEST_HOOKS]()
    hooks.setAfterSettingsSaved(async () => {
      throw new Error('boom')
    })
    try {
      await assert.rejects(
        () =>
          manager.setPreferences(me, {
            timezone: 'Asia/Tokyo',
            notificationHours: { enabled: true },
            frequencies: { billing: 'daily' },
            preferences: { billing: { mail: false } },
          }),
        'boom'
      )
    } finally {
      hooks.setAfterSettingsSaved(null)
    }
    assert.isNull(await personSettings(db))
    assert.isNull(await categorySettings(db, 'billing'))
    assert.deepEqual(await rows(), [])
    assert.lengthOf(events, 0)
  })

  // m-7: fails if a frequency save replaces the whole settings of the
  // category's row instead of merging into it.
  test('a frequency save keeps the other settings of the row', async ({ assert }) => {
    const { manager, db } = await setup(DIGESTS)
    await insertCategorySettings(db, 'billing', { frequency: 'daily', other: 'kept' })
    await manager.setPreferences(me, { frequencies: { billing: 'weekly' } })
    assert.deepEqual(await categorySettings(db, 'billing'), { frequency: 'weekly', other: 'kept' })
  })

  // Task 4 review M-6: two saves that each find no row for the other's
  // cell decide from that absence (a choice at its default writes
  // nothing). Run side by side, each would write only its own cell and
  // the result would be a mix that neither save asked for. The end state
  // must be one of the two saves, whole.
  test('two first saves at the same time end as one of them, never a mix', async ({ assert }) => {
    const { manager } = await setup(DIGESTS)
    const hooks = manager[INBOX_TEST_HOOKS]()
    // Both saves read before either writes (SQLite runs them one after the other).
    let arrived = 0
    let release!: () => void
    const both = new Promise<void>((resolve) => (release = resolve))
    hooks.setAfterSettingsSaved(async () => {
      if (++arrived === 2) release()
      await Promise.race([both, new Promise((resolve) => setTimeout(resolve, 1_000))])
    })
    const x = { billing: { mail: false }, team: { mail: true } }
    const y = { billing: { mail: true }, team: { mail: false } }
    try {
      const results = await Promise.allSettled([
        manager.setPreferences(me, { preferences: x }),
        manager.setPreferences(me, { preferences: y }),
      ])
      assert.deepEqual(
        results.map((r) => r.status),
        ['fulfilled', 'fulfilled']
      )
    } finally {
      hooks.setAfterSettingsSaved(null)
    }
    const table = await manager.preferencesFor(me)
    const mail = (key: string) =>
      table.categories.find((category) => category.key === key)!.channels.mail
    const final = { billing: { mail: mail('billing') }, team: { mail: mail('team') } }
    assert.oneOf(JSON.stringify(final), [JSON.stringify(x), JSON.stringify(y)])
  })

  // Test gap: fails if two frequency saves of one owner at once lose one,
  // or one fails for the caller (MySQL's upsert may deadlock: retried).
  test('frequency saves at the same time all land', async ({ assert }) => {
    const { manager, db } = await setup(DIGESTS)
    const results = await Promise.allSettled([
      manager.setPreferences(me, { frequencies: { billing: 'weekly' } }),
      manager.setPreferences(me, { frequencies: { team: 'daily' } }),
      manager.setPreferences(me, { frequencies: { billing: 'daily', team: 'daily' } }),
      manager.setPreferences(me, { frequencies: { team: 'weekly' }, timezone: 'Asia/Tokyo' }),
    ])
    assert.deepEqual(
      results.map((r) => r.status),
      Array(4).fill('fulfilled')
    )
    const billing = await categorySettings(db, 'billing')
    const team = await categorySettings(db, 'team')
    const person = await personSettings(db)
    assert.include(['weekly', 'daily'], billing.frequency)
    assert.include(['daily', 'weekly'], team.frequency)
    assert.equal(person.timezone, 'Asia/Tokyo')
  })
})

test.group('Preferences | saving, Task 5 review fixes', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // m-1: fails if a choice at its default writes nothing when no row
  // exists: a save running alongside that inserts the other value would
  // then win although it finished first (serializable accepts that order).
  test('a choice at its default is written when no row exists, and is no change', async ({
    assert,
  }) => {
    const { manager, rows, events } = await setup()
    await manager.setPreferences(me, {
      preferences: { billing: { mail: true }, product: { inbox: false } },
      channels: { mail: true },
    })
    assert.deepEqual(await rows(), ['*/mail=true', 'billing/mail=true', 'product/inbox=false'])
    assert.lengthOf(events, 0)

    // With the row there, the same value again writes nothing new.
    await manager.setPreferences(me, { preferences: { billing: { mail: true } } })
    assert.deepEqual(await rows(), ['*/mail=true', 'billing/mail=true', 'product/inbox=false'])
    assert.lengthOf(events, 0)
  })

  // m-6: fails if a save that keeps conflicting retries without pause or
  // forever, or the caller gets the database's raw 40001.
  test('a save that keeps conflicting stops with a clear error, after a backoff', async ({
    assert,
  }) => {
    const { manager, rows } = await setup()
    const hooks = manager[INBOX_TEST_HOOKS]()
    let attempts = 0
    hooks.setAfterSettingsSaved(async () => {
      attempts++
      throw Object.assign(new Error('could not serialize access'), { code: '40001' })
    })
    const started = Date.now()
    try {
      await assert.rejects(
        () => manager.setPreferences(me, { preferences: { billing: { mail: false } } }),
        /could not be saved/
      )
      const error = await manager
        .setPreferences(me, { preferences: { billing: { mail: false } } })
        .catch((e) => e)
      assert.equal(error.code, 'E_INBOX_PREFERENCES_BUSY')
    } finally {
      hooks.setAfterSettingsSaved(null)
    }
    assert.equal(attempts, 2 * SAVE_ATTEMPTS)
    assert.isAbove(Date.now() - started, SAVE_ATTEMPTS * 2)
    assert.deepEqual(await rows(), [])
  }).timeout(20_000)
})

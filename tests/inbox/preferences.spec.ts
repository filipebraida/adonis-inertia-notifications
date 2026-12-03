import { test } from '@japa/runner'

import { defineConfig } from '../../src/define_config.js'
import { InboxManager } from '../../src/inbox/inbox_manager.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import { generateVapidKeys } from '../../src/push/keys.js'
import { fakePush } from '../../src/testing/push.js'
import type { InboxConfig, InboxPreferencesChanged, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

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

  // Fails if a value equal to the effective one is written (a default, or
  // what is already stored).
  test('writes only what changes against the effective value', async ({ assert }) => {
    const { manager, rows } = await setup()
    await manager.setPreferences(me, {
      preferences: { billing: { inbox: true }, product: { mail: false } },
      channels: { mail: true },
    })
    assert.deepEqual(await rows(), [])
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
    assert.deepEqual(await rows(), ['*/mail=false'])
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

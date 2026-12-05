import { test } from '@japa/runner'
import { canonicalTimeZone, defineConfig, pushWithoutKeys } from '../src/define_config.js'
import * as errors from '../src/errors.js'
import { InboxDigestNotification } from '../src/digests/inbox_digest_notification.js'
import type { InboxConfig } from '../src/types.js'

test.group('defineConfig', () => {
  test('returns the defaults', ({ assert }) => {
    assert.deepEqual(defineConfig({}), {
      table: 'inbox_notifications',
      notifiableType: 'users',
      routePrefix: '/_notifications',
      sharedProp: 'inbox',
      flashKey: 'notifications',
      perPage: 20,
      maxPerPage: 100,
      pruneAfterDays: 90,
      actions: {
        unread: true,
        archive: true,
        delete: true,
        complete: true,
        snooze: true,
        mute: true,
      },
      realtime: 'auto',
      translate: true,
      categories: {},
      categoryFilter: [],
      tabs: [],
      selectable: true,
      mutesTable: 'inbox_mutes',
      preferencesTable: 'inbox_preferences',
      throttle: {},
      throttleStore: null,
      preferences: null,
      pause: null,
      pushTable: 'inbox_push_subscriptions',
      push: null,
      localeOf: null,
      digestTable: 'inbox_digest_items',
      timezoneOf: null,
      findNotifiable: null,
      digests: null,
      notificationHours: null,
      announcementsTable: 'inbox_announcements',
      announcementStatesTable: 'inbox_announcement_states',
      announcements: null,
    })
  })

  test('keeps other defaults when overriding some values', ({ assert }) => {
    const config = defineConfig({ perPage: 50, actions: { delete: false } })
    assert.equal(config.perPage, 50)
    assert.equal(config.maxPerPage, 100)
    assert.deepEqual(config.actions, {
      unread: true,
      archive: true,
      delete: false,
      complete: true,
      snooze: true,
      mute: true,
    })
  })

  // Fails if snooze or mute stop defaulting to on, or stop following the config.
  test('snooze and mute are on by default and can be turned off', ({ assert }) => {
    assert.include(defineConfig({ actions: { delete: false } }).actions, {
      snooze: true,
      mute: true,
    })
    assert.include(defineConfig({ actions: { snooze: false, mute: false } }).actions, {
      snooze: false,
      mute: false,
    })
  })

  // Fails if the mutes table name stops defaulting or ignores the config.
  test('the mutes table defaults to inbox_mutes', ({ assert }) => {
    assert.equal(defineConfig().mutesTable, 'inbox_mutes')
    assert.equal(defineConfig({ mutesTable: 'app_mutes' }).mutesTable, 'app_mutes')
  })

  // Final review M8: fails if the preferences table name stops defaulting or ignores the
  // config, as the inbox and mutes tables are configurable.
  test('the preferences table defaults to inbox_preferences', ({ assert }) => {
    assert.equal(defineConfig().preferencesTable, 'inbox_preferences')
    assert.equal(
      defineConfig({ preferencesTable: 'app_preferences' }).preferencesTable,
      'app_preferences'
    )
  })

  // Fails if a valid throttle or its store stop reaching the resolved config.
  test('keeps a valid throttle and its store', ({ assert }) => {
    const config = defineConfig({
      categories: { team: { label: 'Team' } },
      throttle: { team: { limit: 3, seconds: 60 } },
      throttleStore: 'redis',
    })
    assert.deepEqual(config.throttle, { team: { limit: 3, seconds: 60 } })
    assert.equal(config.throttleStore, 'redis')
  })

  // Fails if defineConfig stops validating the throttle entries.
  test('rejects a throttle on an unknown category or with a bad limit or window', ({ assert }) => {
    const categories = { team: { label: 'Team' } }
    const invalid = (throttle: Record<string, unknown>) => {
      try {
        defineConfig({ categories, throttle: throttle as any })
      } catch (error) {
        assert.equal((error as { code: string }).code, 'E_INBOX_INVALID_CONFIG')
        return (error as Error).message
      }
      assert.fail(`accepted ${JSON.stringify(throttle)}`)
    }
    assert.match(
      invalid({ billing: { limit: 3, seconds: 60 } })!,
      /throttle.*"billing".*not configured/
    )
    assert.match(invalid({ team: { limit: 0, seconds: 60 } })!, /throttle "team".*limit/)
    assert.match(invalid({ team: { limit: 1.5, seconds: 60 } })!, /throttle "team".*limit/)
    assert.match(invalid({ team: { limit: 3, seconds: -1 } })!, /throttle "team".*seconds/)
    assert.match(invalid({ team: { limit: 3 } })!, /throttle "team".*seconds/)
    assert.match(invalid({ team: null })!, /throttle "team"/)
    assert.match(invalid({ '1x': { limit: 1, seconds: 1 } })!, /throttle "1x".*letter/)
  })

  // Fails if a throttle without configured categories is refused: then any
  // stored category may be limited, as tabs may name any.
  test('a throttle may name any category while none are configured', ({ assert }) => {
    const config = defineConfig({ throttle: { team: { limit: 3, seconds: 60 } } })
    assert.deepEqual(Object.keys(config.throttle), ['team'])
  })

  test('throws when perPage is greater than maxPerPage', ({ assert }) => {
    assert.throws(() => defineConfig({ perPage: 200 }), /perPage/)
    try {
      defineConfig({ perPage: 200 })
    } catch (error) {
      assert.equal((error as { code: string }).code, 'E_INBOX_INVALID_CONFIG')
    }
  })

  // Stage 7 Task 6 review m-4: the rule of prune(days) and --days.
  test('throws when pruneAfterDays is not a positive number', ({ assert }) => {
    // Final review A, m-3: 100000001 days overflows a Date.
    for (const days of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, '30', 365_001, 100_000_001]) {
      assert.throws(
        () => defineConfig({ pruneAfterDays: days as number }),
        /"pruneAfterDays" must be a positive number/
      )
    }
    assert.equal(defineConfig({ pruneAfterDays: 0.5 }).pruneAfterDays, 0.5)
    assert.equal(defineConfig({ pruneAfterDays: 365_000 }).pruneAfterDays, 365_000)
  })

  test('keeps categories, tabs, categoryFilter and selectable as given', ({ assert }) => {
    const config = defineConfig({
      categories: { billing: { label: 'Billing' }, security: { label: 'inbox.security' } },
      categoryFilter: true,
      tabs: [
        { key: 'production', label: 'Production', category: 'billing', meta: { env: 'prod' } },
        { key: 'alerts', label: 'Alerts', category: ['billing', 'security'] },
      ],
      selectable: false,
    })
    assert.deepEqual(Object.keys(config.categories), ['billing', 'security'])
    // `true` is every configured category, with its label.
    assert.deepEqual(config.categoryFilter, [
      { key: 'billing', label: 'Billing' },
      { key: 'security', label: 'inbox.security' },
    ])
    assert.deepEqual(
      config.tabs.map((tab) => tab.key),
      ['production', 'alerts']
    )
    assert.isFalse(config.selectable)
  })

  test('categoryFilter as a list: a chosen subset, in order, with labels of its own', ({
    assert,
  }) => {
    const categories = { billing: { label: 'Billing' }, security: { label: 'Security' } }
    const config = defineConfig({
      categories,
      categoryFilter: [{ key: 'security', label: 'Alerts' }, 'billing'],
    })
    assert.deepEqual(config.categoryFilter, [
      { key: 'security', label: 'Alerts' },
      { key: 'billing', label: 'Billing' },
    ])
    // A resolved config goes through again unchanged (the provider does it).
    assert.deepEqual(defineConfig(config), config)
    assert.deepEqual(defineConfig({ categories, categoryFilter: false }).categoryFilter, [])
    assert.deepEqual(defineConfig({ categories, categoryFilter: [] }).categoryFilter, [])
    // Without configured categories, any key with a label of its own.
    assert.deepEqual(
      defineConfig({ categoryFilter: [{ key: 'comments', label: 'Comments' }] }).categoryFilter,
      [{ key: 'comments', label: 'Comments' }]
    )
    assert.deepEqual(defineConfig({ categoryFilter: true }).categoryFilter, [])
  })

  test('categoryFilter as a list: rejects what can never show', ({ assert }) => {
    const categories = { billing: { label: 'Billing' } }
    assert.throws(() => defineConfig({ categories, categoryFilter: ['nope'] }), /nope/)
    assert.throws(
      () => defineConfig({ categories, categoryFilter: ['billing', { key: 'billing' }] }),
      /more than once/
    )
    assert.throws(() => defineConfig({ categoryFilter: ['comments'] }), /label/)
    assert.throws(() => defineConfig({ categoryFilter: [{ key: 'bad key', label: 'X' }] }), /key/)
    assert.throws(
      () => defineConfig({ categories, categoryFilter: [{ key: 'billing', label: ' ' }] }),
      /label/
    )
    assert.throws(() => defineConfig({ categoryFilter: 'all' as any }), /categoryFilter/)
    assert.throws(() => defineConfig({ categoryFilter: [42 as any] }), /categoryFilter/)
  })

  test('rejects category keys that do not match the key pattern', ({ assert }) => {
    for (const key of ['bad key', "o'neil", '1st', 'a.b', '']) {
      assert.throws(
        () => defineConfig({ categories: { [key]: { label: 'X' } } }),
        /category/,
        `"${key}" should be rejected`
      )
    }
    // Letters first, then letters, digits, dashes and underscores.
    assert.doesNotThrow(() => defineConfig({ categories: { 'team_chat-2': { label: 'X' } } }))
  })

  test('rejects a category without a label', ({ assert }) => {
    assert.throws(() => defineConfig({ categories: { billing: { label: '' } } }), /label/)
    assert.throws(() => defineConfig({ categories: { billing: {} as any } }), /label/)
  })

  test('rejects invalid, duplicate and reserved tab keys', ({ assert }) => {
    assert.throws(
      () => defineConfig({ tabs: [{ key: 'bad key', label: 'X', category: 'a' }] }),
      /tab/
    )
    assert.throws(
      () =>
        defineConfig({
          tabs: [
            { key: 'prod', label: 'A', category: 'a' },
            { key: 'prod', label: 'B', category: 'a' },
          ],
        }),
      /duplicate|more than once/i
    )
    for (const key of ['all', 'unread', 'archived', 'snoozed']) {
      assert.throws(
        () => defineConfig({ tabs: [{ key, label: 'X', category: 'a' }] }),
        /built-in/,
        key
      )
    }
    assert.throws(
      () => defineConfig({ tabs: [{ key: 'prod', label: '', category: 'a' }] }),
      /label/
    )
  })

  test('rejects a tab whose category is not configured', ({ assert }) => {
    const categories = { billing: { label: 'Billing' } }
    assert.throws(
      () => defineConfig({ categories, tabs: [{ key: 'x', label: 'X', category: 'nope' }] }),
      /nope/
    )
    assert.throws(
      () =>
        defineConfig({
          categories,
          tabs: [{ key: 'x', label: 'X', category: ['billing', 'nope'] }],
        }),
      /nope/
    )
    assert.throws(
      () => defineConfig({ categories, tabs: [{ key: 'x', label: 'X', category: [] }] }),
      /category/
    )
    // Without configured categories a tab may name any stored category.
    assert.doesNotThrow(() => defineConfig({ tabs: [{ key: 'x', label: 'X', category: 'any' }] }))
  })

  test('rejects meta keys outside the strict pattern and non-scalar values', ({ assert }) => {
    for (const key of ['a.b', "x')", 'a b', '$', 'a-b', '']) {
      assert.throws(
        () => defineConfig({ tabs: [{ key: 't', label: 'T', meta: { [key]: 'v' } }] }),
        /meta/,
        `"${key}" should be rejected`
      )
    }
    for (const value of [null, { a: 1 }, [1], Number.NaN, Number.POSITIVE_INFINITY, undefined]) {
      assert.throws(
        () => defineConfig({ tabs: [{ key: 't', label: 'T', meta: { env: value as any } }] }),
        /meta/
      )
    }
    assert.doesNotThrow(() =>
      defineConfig({ tabs: [{ key: 't', label: 'T', meta: { env: 'prod', n: 2, ok: true } }] })
    )
  })

  test('collects every problem with the invalid-config code', ({ assert }) => {
    try {
      defineConfig({ tabs: [{ key: 'all', label: 'X', category: 'a' }] })
      assert.fail('should throw')
    } catch (error) {
      assert.equal((error as { code: string }).code, 'E_INBOX_INVALID_CONFIG')
    }
  })

  test('reports a tab entry that is not an object instead of crashing', ({ assert }) => {
    for (const entry of [null, 'prod', 3]) {
      assert.throws(() => defineConfig({ tabs: [entry as any] }), /tab #1 must be an object/)
    }
  })

  test('rejects a tab with neither category nor meta', ({ assert }) => {
    assert.throws(
      () => defineConfig({ tabs: [{ key: 'everything', label: 'X' }] }),
      /matches everything/
    )
    assert.throws(
      () => defineConfig({ tabs: [{ key: 'everything', label: 'X', meta: {} }] }),
      /matches everything/
    )
  })
})

/** A category config with preferences, as the documentation shows it. */
const channels = {
  inbox: { label: 'notifications.channels.inbox' },
  mail: { label: 'notifications.channels.mail', via: ['mail', 'ses'], globalSwitch: false },
}

test.group('defineConfig | preferences', () => {
  // Fails if preferences stop being off by default: an app that never
  // configured them would pay for a read on every send.
  test('are off without the block, without channels, or when no category offers one', ({
    assert,
  }) => {
    assert.isNull(defineConfig({}).preferences)
    assert.isNull(defineConfig({ categories: { billing: { label: 'Billing' } } }).preferences)
    assert.isNull(
      defineConfig({
        categories: { billing: { label: 'Billing' } },
        preferences: { channels: {} },
      }).preferences
    )
    // Channels but no category: nothing to choose.
    assert.isNull(defineConfig({ preferences: { channels } }).preferences)
    // Every category offers no channel.
    assert.isNull(
      defineConfig({
        categories: { billing: { label: 'Billing', channels: [] } },
        preferences: { channels },
      }).preferences
    )
  })

  // Fails if a default changes: via is the key, the switch is on, a category
  // offers every channel, nothing is locked or opt-in.
  test('fill in the defaults of channels and categories', ({ assert }) => {
    const config = defineConfig({
      categories: { billing: { label: 'Billing' } },
      preferences: { channels: { inbox: {}, mail: { label: 'Email' } } },
    })
    assert.deepEqual(config.preferences, {
      channels: [
        { key: 'inbox', label: 'inbox', via: ['inbox'], globalSwitch: true },
        { key: 'mail', label: 'Email', via: ['mail'], globalSwitch: true },
      ],
      groups: [],
      categories: [
        {
          key: 'billing',
          label: 'Billing',
          description: null,
          group: null,
          channels: ['inbox', 'mail'],
          locked: false,
          optIn: false,
          digest: false,
        },
      ],
    })
  })

  test('keep what is given, in config order, with groups', ({ assert }) => {
    const config = defineConfig({
      categories: {
        account: { label: 'Account', locked: true, group: 'you' },
        // Listed in another order than the channels: the columns keep theirs.
        team: { label: 'Team', description: 'Invites', channels: ['mail', 'inbox'], optIn: true },
        comments: { label: 'Comments', channels: ['inbox'], group: 'work' },
      },
      preferences: {
        channels,
        groups: {
          work: { label: 'Work' },
          you: { label: 'You', description: 'About your account' },
        },
      },
    })
    assert.deepEqual(config.preferences, {
      channels: [
        { key: 'inbox', label: 'notifications.channels.inbox', via: ['inbox'], globalSwitch: true },
        {
          key: 'mail',
          label: 'notifications.channels.mail',
          via: ['mail', 'ses'],
          globalSwitch: false,
        },
      ],
      groups: [
        { key: 'work', label: 'Work', description: null },
        { key: 'you', label: 'You', description: 'About your account' },
      ],
      categories: [
        {
          key: 'account',
          label: 'Account',
          description: null,
          group: 'you',
          channels: ['inbox', 'mail'],
          locked: true,
          optIn: false,
          digest: false,
        },
        {
          key: 'team',
          label: 'Team',
          description: 'Invites',
          group: null,
          channels: ['inbox', 'mail'],
          locked: false,
          optIn: true,
          digest: false,
        },
        {
          key: 'comments',
          label: 'Comments',
          description: null,
          group: 'work',
          channels: ['inbox'],
          locked: false,
          optIn: false,
          digest: false,
        },
      ],
    })
    // The categories stay where they were, with their new fields, for the
    // chips, the counts and the tabs.
    assert.deepEqual(Object.keys(config.categories), ['account', 'team', 'comments'])
    assert.equal(config.categories.team.label, 'Team')
  })

  // Fails if `locked` is dropped without a `preferences` block: the mute
  // and the pause read it from the categories (decision 9 of Stage 4).
  test('keeps locked on the categories without preferences', ({ assert }) => {
    const config = defineConfig({
      categories: { account: { label: 'Account', locked: true }, billing: { label: 'Billing' } },
      pause: {},
    })
    assert.isNull(config.preferences)
    assert.isTrue(config.categories.account.locked)
    assert.isUndefined(config.categories.billing.locked)
  })

  // Fails if `optIn`, `description` or an empty `channels` list without a
  // `preferences` block stops being accepted and ignored: an app that
  // removes the block to switch preferences off keeps its categories as
  // they are. (A channel or group named there is still refused: see below.)
  test('ignores optIn, description and an empty channels list without preferences', ({
    assert,
  }) => {
    const config = defineConfig({
      categories: {
        product: { label: 'Product', optIn: true, description: 'News', channels: [] },
        billing: { label: 'Billing' },
      },
    })
    assert.isNull(config.preferences)
    assert.deepEqual(Object.keys(config.categories), ['product', 'billing'])
  })

  // Fails if a locked category can read as opt-in: it would start off for
  // everyone, and nobody could turn it on.
  test('locked wins over optIn', ({ assert }) => {
    const config = defineConfig({
      categories: { account: { label: 'Account', locked: true, optIn: true } },
      preferences: { channels },
    })
    assert.include(config.preferences!.categories[0], { locked: true, optIn: false })
  })

  test('a category that offers no channel is left out of the table', ({ assert }) => {
    const config = defineConfig({
      categories: {
        billing: { label: 'Billing' },
        system: { label: 'System', channels: [] },
      },
      preferences: { channels },
    })
    assert.deepEqual(
      config.preferences!.categories.map((c) => c.key),
      ['billing']
    )
  })

  // Fails if a category with only a label stops being valid next to
  // preferences, or the old shape of the config breaks.
  test('a category with only a label stays valid, with or without preferences', ({ assert }) => {
    assert.doesNotThrow(() => defineConfig({ categories: { billing: { label: 'Billing' } } }))
    assert.doesNotThrow(() =>
      defineConfig({ categories: { billing: { label: 'Billing' } }, preferences: { channels } })
    )
  })

  test('reject a category channel or group that is not configured, naming it', ({ assert }) => {
    assert.throws(
      () =>
        defineConfig({
          categories: { billing: { label: 'Billing', channels: ['sms'] } },
          preferences: { channels },
        }),
      /category "billing".*"sms"/
    )
    // Without preferences no channel is configured.
    assert.throws(
      () => defineConfig({ categories: { billing: { label: 'Billing', channels: ['inbox'] } } }),
      /category "billing".*"inbox"/
    )
    assert.throws(
      () =>
        defineConfig({
          categories: { billing: { label: 'Billing', group: 'money' } },
          preferences: { channels, groups: { work: { label: 'Work' } } },
        }),
      /category "billing".*"money"/
    )
    assert.throws(
      () => defineConfig({ categories: { billing: { label: 'Billing', group: 'money' } } }),
      /category "billing".*"money"/
    )
  })

  // Fails if "*" can be a key: it stands for "every category" or "every
  // channel" in the stored rows.
  test('reject "*" as a channel, group or category key', ({ assert }) => {
    const label = { label: 'X' }
    assert.throws(
      () =>
        defineConfig({
          categories: { billing: label },
          preferences: { channels: { '*': {} } },
        }),
      /channel "\*"/
    )
    assert.throws(
      () =>
        defineConfig({
          categories: { billing: label },
          preferences: { channels, groups: { '*': label } },
        }),
      /group "\*"/
    )
    assert.throws(
      () => defineConfig({ categories: { '*': label }, preferences: { channels } }),
      /category "\*"/
    )
  })

  // Fails if a key longer than the preference columns (100 characters) gets
  // through: the database would refuse it, or MySQL cut it short.
  test('reject a key longer than 100 characters, naming it', ({ assert }) => {
    const long = `k${'x'.repeat(100)}`
    const fits = `k${'x'.repeat(99)}`
    const label = { label: 'X' }
    assert.throws(
      () =>
        defineConfig({ categories: { billing: label }, preferences: { channels: { [long]: {} } } }),
      new RegExp(`channel "${long}".*100`)
    )
    assert.throws(
      () =>
        defineConfig({
          categories: { billing: label },
          preferences: { channels, groups: { [long]: label } },
        }),
      new RegExp(`group "${long}".*100`)
    )
    assert.throws(
      () => defineConfig({ categories: { [long]: label }, preferences: { channels } }),
      new RegExp(`category "${long}".*100`)
    )
    assert.doesNotThrow(() =>
      defineConfig({
        categories: { [fits]: label },
        preferences: { channels: { [fits]: {} }, groups: { [fits]: label } },
      })
    )
  })

  test('reject fields of the wrong type', ({ assert }) => {
    const base = { preferences: { channels } }
    for (const [category, pattern] of [
      [{ label: 'B', locked: 'yes' }, /locked/],
      [{ label: 'B', optIn: 1 }, /optIn/],
      [{ label: 'B', channels: 'inbox' }, /channels/],
      [{ label: 'B', description: 3 }, /description/],
    ] as const) {
      assert.throws(
        () => defineConfig({ ...base, categories: { billing: category as any } }),
        pattern
      )
    }
    const categories = { billing: { label: 'B' } }
    assert.throws(
      () => defineConfig({ categories, preferences: { channels: { mail: { via: [] } } } }),
      /channel "mail".*via/
    )
    assert.throws(
      () =>
        defineConfig({
          categories,
          preferences: { channels: { mail: { globalSwitch: 1 as any } } },
        }),
      /channel "mail".*globalSwitch/
    )
    assert.throws(
      () =>
        defineConfig({ categories, preferences: { channels, groups: { work: { label: '' } } } }),
      /group "work".*label/
    )
    assert.throws(() => defineConfig({ categories, preferences: 'yes' as any }), /preferences/)
  })

  // Final review M2: fails if two preference channels covering one Facteur channel boot:
  // only the first would ever decide, and the user's choice in the other does nothing.
  test('two preference channels covering one Facteur channel fail at boot, naming both', ({
    assert,
  }) => {
    const categories = { billing: { label: 'B' } }
    assert.throws(
      () =>
        defineConfig({
          categories,
          preferences: { channels: { email: { via: ['mail'] }, mail: {} } },
        }),
      /"email" and "mail".*"mail"/
    )
    assert.throws(
      () =>
        defineConfig({
          categories,
          preferences: { channels: { inbox: {}, mail: { via: ['mail', 'ses'] }, ses: {} } },
        }),
      /"mail" and "ses"/
    )
    // One channel naming a Facteur channel twice is not a clash.
    assert.doesNotThrow(() =>
      defineConfig({ categories, preferences: { channels: { mail: { via: ['mail', 'mail'] } } } })
    )
  })

  // Fails if the provider's second pass (it resolves the resolved config
  // again) changes or refuses preferences and pause.
  test('a resolved config goes through again unchanged', ({ assert }) => {
    for (const config of [
      defineConfig({}),
      defineConfig({ pause: {} }),
      defineConfig({
        categories: {
          account: { label: 'Account', locked: true, group: 'you' },
          team: { label: 'Team', channels: ['mail'], optIn: true },
        },
        preferences: { channels, groups: { you: { label: 'You', description: 'Yours' } } },
        pause: { presets: ['tomorrow', 15] },
      }),
    ]) {
      assert.deepEqual(defineConfig(config as any), config)
    }
  })

  // Fails if a resolved config is resolved again (the provider hands it
  // back): a second pass read `preferences: null` as "no block" and refused
  // a group that is configured.
  test('a resolved config is returned as is, even when nothing is offered', ({ assert }) => {
    const config = defineConfig({
      categories: { billing: { label: 'Billing', group: 'work', channels: [] } },
      preferences: { channels: { inbox: {} }, groups: { work: { label: 'Work' } } },
    })
    assert.isNull(config.preferences)
    assert.strictEqual(defineConfig(config), config)
    // The mark is not part of the config's own keys.
    assert.notInclude(Reflect.ownKeys(config).map(String), 'inbox.resolvedConfig')
    assert.deepEqual(Object.keys(defineConfig({})), Object.keys(config))
  })

  // Fails if a config is told resolved by its shape: a list where a record
  // of channels or groups is expected must be refused, naming the key.
  test('a list where a record is expected is an invalid config naming the key', ({ assert }) => {
    const invalid = (given: unknown, key: RegExp) => {
      try {
        defineConfig(given as any)
        assert.fail('should throw')
      } catch (error) {
        assert.equal((error as { code: string }).code, 'E_INBOX_INVALID_CONFIG')
        assert.match((error as Error).message, key)
      }
    }
    const categories = { billing: { label: 'Billing' } }
    invalid({ categories, preferences: { channels: ['inbox', 'mail'] } }, /"preferences\.channels"/)
    invalid(
      { categories, preferences: { channels: ['inbox'], groups: { work: { label: 'Work' } } } },
      /"preferences\.channels"/
    )
    invalid(
      { categories, preferences: { channels: { inbox: {} }, groups: [{ key: 'work' }] } },
      /"preferences\.groups"/
    )
    invalid({ categories: [{ label: 'Billing' }] }, /"categories"/)
    invalid({ throttle: [] }, /"throttle"/)
    invalid({ actions: [] }, /"actions"/)
    // A copy of a resolved config lost its mark: it is input, and its lists
    // are refused instead of read back.
    const resolved = defineConfig({
      categories,
      preferences: { channels: { inbox: {} } },
    })
    invalid({ ...resolved }, /"preferences\.channels"/)
  })

  test('report the problems with the invalid-config code', ({ assert }) => {
    try {
      defineConfig({ preferences: { channels: { '*': {} } } })
      assert.fail('should throw')
    } catch (error) {
      assert.equal((error as { code: string }).code, 'E_INBOX_INVALID_CONFIG')
    }
  })
})

test.group('defineConfig | pause', () => {
  // Fails if pausing is on without being asked for.
  test('is off without the block, or with false', ({ assert }) => {
    assert.isNull(defineConfig({}).pause)
    assert.isNull(defineConfig({ pause: false }).pause)
  })

  test('defaults its presets', ({ assert }) => {
    assert.deepEqual(defineConfig({ pause: {} }).pause, { presets: [30, 60, 120, 'tomorrow'] })
  })

  // Pausing works without preferences: it needs the table, not the config.
  test('needs no preferences', ({ assert }) => {
    const config = defineConfig({ pause: { presets: [15] } })
    assert.isNull(config.preferences)
    assert.deepEqual(config.pause, { presets: [15] })
  })

  test('keeps the given presets in order, without duplicates', ({ assert }) => {
    assert.deepEqual(
      defineConfig({ pause: { presets: ['tomorrow', 45, 45, 'tomorrow', 5] } }).pause,
      {
        presets: ['tomorrow', 45, 5],
      }
    )
  })

  // Fails if a preset the routes would refuse (not whole minutes, past the
  // 366-day cap) gets through to the menu.
  test('rejects presets that are not positive whole minutes up to 366 days', ({ assert }) => {
    for (const preset of [0, -5, 1.5, Number.NaN, Infinity, '30', 'later', null, 366 * 1440 + 1]) {
      assert.throws(
        () => defineConfig({ pause: { presets: [preset as any] } }),
        /pause/,
        String(preset)
      )
    }
    assert.doesNotThrow(() => defineConfig({ pause: { presets: [366 * 1440] } }))
    assert.throws(() => defineConfig({ pause: { presets: [] } }), /pause/)
    assert.throws(() => defineConfig({ pause: { presets: 30 as any } }), /pause/)
    assert.throws(() => defineConfig({ pause: true as any }), /pause/)
  })
})

/** A config's push block with placeholder keys: defineConfig checks their shape at boot, not here. */
const PUSH = { publicKey: 'public', privateKey: 'private', subject: 'mailto:ops@acme.test' }

test.group('defineConfig | push', () => {
  // Fails if push turns on without being asked for: off is `null`, as pause.
  test('is off without the block', ({ assert }) => {
    assert.isNull(defineConfig({}).push)
    assert.equal(defineConfig({}).pushTable, 'inbox_push_subscriptions')
    assert.equal(defineConfig({ pushTable: 'devices' }).pushTable, 'devices')
  })

  test('fills in the defaults', ({ assert }) => {
    const push = defineConfig({ push: PUSH }).push!
    assert.deepInclude(push, {
      publicKey: 'public',
      subject: 'mailto:ops@acme.test',
      ttl: 86400,
      urgency: 'normal',
      icon: null,
      url: null,
      hosts: [
        'fcm.googleapis.com',
        '*.push.services.mozilla.com',
        '*.push.apple.com',
        '*.notify.windows.com',
      ],
      preview: 'full',
      dispatch: null,
      concurrency: 50,
      ownerOf: null,
    })
    assert.notProperty(push, 'localeOf')
    assert.equal(push.privateKey, 'private')
  })

  // Fails if the private key shows when the config is printed or serialized.
  test('keeps the private key out of a printed or serialized config', ({ assert }) => {
    const config = defineConfig({ push: { ...PUSH, privateKey: 'very-secret-scalar' } })
    assert.notInclude(JSON.stringify(config), 'very-secret-scalar')
    assert.notInclude(Object.keys(config.push!), 'privateKey')
    assert.equal(config.push!.privateKey, 'very-secret-scalar')
  })

  test('keeps what is given', ({ assert }) => {
    const dispatch = (send: () => Promise<void>) => void send()
    const ownerOf = (user: unknown) => ({ type: 'members', id: String((user as any).id) })
    const push = defineConfig({
      push: {
        ...PUSH,
        subject: 'https://acme.test/contact',
        ttl: 60,
        urgency: 'high',
        icon: 'https://cdn.acme.test/icon.png',
        url: 'https://app.acme.test',
        hosts: ['push.acme.test', '*.Push.Example.org'],
        preview: 'generic',
        dispatch,
        concurrency: 5,
        ownerOf,
      },
    }).push!
    assert.deepInclude(push, {
      subject: 'https://acme.test/contact',
      ttl: 60,
      urgency: 'high',
      icon: 'https://cdn.acme.test/icon.png',
      url: 'https://app.acme.test',
      hosts: ['push.acme.test', '*.push.example.org'],
      preview: 'generic',
      concurrency: 5,
    })
    assert.strictEqual(push.dispatch, dispatch)
    assert.strictEqual(push.ownerOf, ownerOf)
  })

  // Fails if a subject push services refuse gets past boot.
  test('rejects a subject that is not a mailto: or https: URL', ({ assert }) => {
    for (const subject of [undefined, '', 'ops@acme.test', 'http://acme.test', 'mailto:', 42]) {
      assert.throws(
        () => defineConfig({ push: { ...PUSH, subject: subject as any } }),
        /E_INBOX_INVALID_CONFIG|push\.subject/,
        String(subject)
      )
      try {
        defineConfig({ push: { ...PUSH, subject: subject as any } })
      } catch (error: any) {
        assert.equal(error.code, 'E_INBOX_INVALID_CONFIG')
        assert.include(error.message, '"push.subject"')
      }
    }
  })

  // Fails if a host the server would never match, or a pattern that matches
  // too much, is accepted: the server calls only the hosts of this list.
  test('rejects a malformed host, naming it', ({ assert }) => {
    for (const host of [
      '',
      'https://fcm.googleapis.com',
      'fcm.googleapis.com/path',
      'fcm.googleapis.com:443',
      '*',
      '*.com',
      'push.*.com',
      'user@fcm.googleapis.com',
      'fcm googleapis.com',
      42,
    ]) {
      try {
        defineConfig({ push: { ...PUSH, hosts: [host as any] } })
        assert.fail(`accepted ${String(host)}`)
      } catch (error: any) {
        assert.equal(error.code, 'E_INBOX_INVALID_CONFIG', String(host))
        assert.include(error.message, '"push.hosts"', String(host))
      }
    }
    assert.throws(() => defineConfig({ push: { ...PUSH, hosts: [] } }), /push\.hosts/)
    assert.throws(() => defineConfig({ push: { ...PUSH, hosts: 'x' as any } }), /push\.hosts/)
  })

  test('rejects options of the wrong type', ({ assert }) => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ ttl: 0 }, 'push.ttl'],
      [{ ttl: 1.5 }, 'push.ttl'],
      [{ urgency: 'urgent' }, 'push.urgency'],
      [{ preview: 'none' }, 'push.preview'],
      [{ url: 'acme.test' }, 'push.url'],
      [{ url: 'ftp://acme.test' }, 'push.url'],
      [{ icon: 42 }, 'push.icon'],
      // Fix round 2 (N5): an absolute https url without a user name, checked at boot.
      [{ icon: '/icon-192.png' }, 'push.icon'],
      [{ icon: 'http://cdn.acme.test/icon.png' }, 'push.icon'],
      [{ icon: 'https://user:pw@cdn.acme.test/icon.png' }, 'push.icon'],
      [{ icon: 'not a url' }, 'push.icon'],
      [{ dispatch: 'later' }, 'push.dispatch'],
      [{ concurrency: 0 }, 'push.concurrency'],
      [{ concurrency: 2.5 }, 'push.concurrency'],
      [{ concurrency: '10' }, 'push.concurrency'],
      [{ ownerOf: 'users' }, 'push.ownerOf'],
      [{ ownerOf: { type: 'users' } }, 'push.ownerOf'],
      [{ localeOf: 'pt' }, 'push.localeOf'],
    ]
    for (const [option, name] of cases) {
      assert.throws(
        () => defineConfig({ push: { ...PUSH, ...option } as any }),
        new RegExp(name.replace('.', '\\.')),
        JSON.stringify(option)
      )
    }
    assert.throws(() => defineConfig({ push: true as any }), /"push"/)
  })

  // Fails if `push` in a channel's via is accepted while nothing could send it.
  test('accepts "push" in a channel\'s via only while push is configured', ({ assert }) => {
    const preferences = {
      channels: { inbox: { label: 'In the app' }, push: { label: 'Push', via: ['push'] } },
    }
    const categories = { billing: { label: 'Billing' } }
    assert.throws(
      () => defineConfig({ categories, preferences }),
      /channel "push" covers "push", which needs the "push" config/
    )
    const on = defineConfig({ categories, preferences, push: PUSH })
    assert.deepEqual(
      on.preferences!.channels.map((channel) => channel.via),
      [['inbox'], ['push']]
    )
  })

  // Task 2 review M3 (the controller's ruling): a machine without the keys
  // boots with push off; a block with only some of them is a mistake.
  test('is off when the keys and the subject are all missing', ({ assert }) => {
    for (const block of [
      { publicKey: undefined, privateKey: undefined, subject: undefined },
      { publicKey: '', privateKey: '', subject: '' },
      { publicKey: undefined, privateKey: '', subject: undefined, ttl: 60 },
      {},
    ]) {
      const config = defineConfig({ push: block as any })
      assert.isNull(config.push, JSON.stringify(block))
      assert.isTrue(pushWithoutKeys(config), JSON.stringify(block))
    }
    assert.isFalse(pushWithoutKeys(defineConfig({})))
    assert.isFalse(pushWithoutKeys(defineConfig({ push: PUSH })))
    // Through defineConfig again, as the provider may.
    assert.isTrue(pushWithoutKeys(defineConfig(defineConfig({ push: {} as any }))))
  })

  test('names what is missing when only some of the keys and the subject are set', ({ assert }) => {
    const cases: Array<[Record<string, unknown>, string[], string[]]> = [
      [{ ...PUSH, privateKey: undefined }, ['"push.privateKey"'], ['"push.publicKey"']],
      [{ ...PUSH, publicKey: '' }, ['"push.publicKey"'], ['"push.privateKey"']],
      [{ ...PUSH, subject: undefined }, ['"push.subject"'], ['"push.publicKey"']],
      [
        { publicKey: 'public', privateKey: undefined, subject: undefined },
        ['"push.privateKey"', '"push.subject"'],
        ['"push.publicKey"'],
      ],
    ]
    for (const [block, named, notNamed] of cases) {
      try {
        defineConfig({ push: block as any })
        assert.fail(`accepted ${JSON.stringify(block)}`)
      } catch (error: any) {
        assert.equal(error.code, 'E_INBOX_INVALID_CONFIG')
        for (const name of named) assert.include(error.message, name, JSON.stringify(block))
        for (const name of notNamed) assert.notInclude(error.message, name, JSON.stringify(block))
      }
    }
  })

  test('a column covering "push" boots while push is off for missing keys', ({ assert }) => {
    const preferences = {
      channels: { inbox: { label: 'In the app' }, push: { label: 'Push', via: ['push'] } },
    }
    const categories = { billing: { label: 'Billing' } }
    const config = defineConfig({ categories, preferences, push: { publicKey: undefined } as any })
    assert.isNull(config.push)
  })

  // Task 2 review M7: a Stage 4 app with a column or a Facteur channel named
  // "push" learns how to get out of it.
  test('says how to rename a column or a Facteur channel named "push"', ({ assert }) => {
    const preferences = { channels: { inbox: { label: 'In the app' }, push: { label: 'Push' } } }
    const categories = { billing: { label: 'Billing' } }
    try {
      defineConfig({ categories, preferences })
      assert.fail('accepted')
    } catch (error: any) {
      assert.include(error.message, 'reserved for web push')
      assert.include(error.message, 'rename')
      assert.include(error.message, 'via')
    }
  })

  test('a resolved config goes through again unchanged', ({ assert }) => {
    const resolved = defineConfig({ push: PUSH })
    assert.strictEqual(defineConfig(resolved), resolved)
    assert.isNull(defineConfig(defineConfig({})).push)
  })
})

// Stage 6, Task 0: the person's language is the config's, not push's (the
// digest needs it too); `push.localeOf` stays as an alias.
test.group('defineConfig | localeOf', () => {
  test('is null without a hook', ({ assert }) => {
    assert.isNull(defineConfig({}).localeOf)
    assert.isNull(defineConfig({ push: PUSH }).localeOf)
  })

  test('keeps the top-level hook', ({ assert }) => {
    const localeOf = () => 'pt'
    assert.strictEqual(defineConfig({ localeOf }).localeOf, localeOf)
    assert.strictEqual(defineConfig({ localeOf, push: PUSH }).localeOf, localeOf)
  })

  // Fails if the alias stops working: an app (the kit) that set `push.localeOf`.
  test('takes push.localeOf as an alias, with or without the push keys', ({ assert }) => {
    const localeOf = () => 'pt'
    const on = defineConfig({ push: { ...PUSH, localeOf } })
    assert.strictEqual(on.localeOf, localeOf)
    assert.notProperty(on.push!, 'localeOf')
    const keyless = defineConfig({
      push: { publicKey: undefined, privateKey: undefined, subject: undefined, localeOf },
    })
    assert.isNull(keyless.push)
    assert.strictEqual(keyless.localeOf, localeOf)
  })

  test('refuses both at once', ({ assert }) => {
    try {
      defineConfig({ localeOf: () => 'pt', push: { ...PUSH, localeOf: () => 'en' } })
      assert.fail('accepted both')
    } catch (error: any) {
      assert.equal(error.code, 'E_INBOX_INVALID_CONFIG')
      assert.include(error.message, 'use only the top-level `localeOf`')
    }
  })

  test('refuses a hook that is not a function, naming its key', ({ assert }) => {
    try {
      defineConfig({ localeOf: 'pt' as any })
      assert.fail('accepted a string')
    } catch (error: any) {
      assert.equal(error.code, 'E_INBOX_INVALID_CONFIG')
      assert.include(error.message, '"localeOf" must be a function')
      assert.notInclude(error.message, 'push.localeOf')
    }
    for (const push of [
      { ...PUSH, localeOf: 'pt' },
      { publicKey: undefined, privateKey: undefined, subject: undefined, localeOf: 'pt' },
    ]) {
      try {
        defineConfig({ push: push as any })
        assert.fail('accepted a string')
      } catch (error: any) {
        assert.equal(error.code, 'E_INBOX_INVALID_CONFIG')
        assert.include(error.message, '"push.localeOf" must be a function')
      }
    }
  })
})

// Stage 6, Task 1: digests (decisions 3, 5, 17 and 19).
test.group('defineConfig | digests', () => {
  const columns = { inbox: { label: 'In the app' }, mail: { label: 'E-mail' } }
  const categories = {
    team: { label: 'Team', digest: true },
    billing: { label: 'Billing' },
  }
  const notifiableOf = () => null
  const DIGESTS = { url: 'https://app.acme.test', notifiableOf }
  const base = { categories, preferences: { channels: columns }, digests: DIGESTS }

  /** The message of the boot error the config raises; fails when it boots. */
  const problemOf = (config: unknown): string => {
    try {
      defineConfig(config as any)
    } catch (error: any) {
      if (error.code !== 'E_INBOX_INVALID_CONFIG') throw error
      return error.message
    }
    throw new Error(`accepted ${JSON.stringify(config)}`)
  }

  test('is off without the block, and digest is then ignored', ({ assert }) => {
    const config = defineConfig({ categories, preferences: { channels: columns } })
    assert.isNull(config.digests)
    assert.isFalse(config.preferences!.categories.find((c) => c.key === 'team')!.digest)
    assert.equal(config.digestTable, 'inbox_digest_items')
  })

  // Task 1 review, M-8: false is off, as for notificationHours and push.
  test('is off with digests: false, and digest is then ignored', ({ assert }) => {
    const config = defineConfig({
      categories,
      preferences: { channels: columns },
      digests: false,
    })
    assert.isNull(config.digests)
    assert.isFalse(config.preferences!.categories.find((c) => c.key === 'team')!.digest)
    // Off needs no preferences either.
    assert.isNull(defineConfig({ digests: false }).digests)
  })

  test('fills in the defaults (decision 17)', ({ assert }) => {
    const config = defineConfig(base)
    assert.deepEqual(config.digests, {
      channels: ['mail'],
      frequencies: ['hourly', 'daily', 'weekly'],
      time: '08:00',
      weekday: 'monday',
      timezone: 'UTC',
      url: 'https://app.acme.test',
      inboxUrl: null,
      preferencesUrl: null,
      notification: null,
      notifiableOf,
      redeliver: {},
      lease: 600,
      batch: 100,
    })
    const team = config.preferences!.categories.find((c) => c.key === 'team')!
    const billing = config.preferences!.categories.find((c) => c.key === 'billing')!
    assert.isTrue(team.digest)
    assert.isFalse(billing.digest)
  })

  test('keeps what is given', ({ assert }) => {
    const notification = async () => ({ default: class extends InboxDigestNotification {} })
    // Keyed by the notification's `options.name` (Task 1 review, M-6).
    const redeliver = { invite: async () => ({ default: class {} }) }
    const config = defineConfig({
      ...base,
      categories: { team: { label: 'Team', digest: true, channels: ['inbox', 'sms'] } },
      preferences: { channels: { ...columns, sms: { label: 'SMS' } } },
      digestTable: 'held_items',
      timezoneOf: () => 'America/Sao_Paulo',
      digests: {
        channels: ['sms', 'mail'],
        frequencies: ['weekly', 'daily'],
        time: '18:30',
        weekday: 'friday',
        timezone: 'Asia/Kolkata',
        url: 'https://acme.test/app',
        inboxUrl: '/notifications',
        preferencesUrl: 'https://acme.test/app/settings',
        notification,
        notifiableOf,
        redeliver,
        lease: 60,
        batch: 5,
      },
    })
    assert.equal(config.digestTable, 'held_items')
    assert.isFunction(config.timezoneOf)
    assert.deepInclude(config.digests!, {
      channels: ['sms', 'mail'],
      frequencies: ['daily', 'weekly'],
      time: '18:30',
      weekday: 'friday',
      timezone: 'Asia/Kolkata',
      url: 'https://acme.test/app',
      inboxUrl: '/notifications',
      preferencesUrl: 'https://acme.test/app/settings',
      lease: 60,
      batch: 5,
    })
    assert.strictEqual(config.digests!.notification, notification)
    assert.deepEqual(config.digests!.redeliver, redeliver)
    assert.isTrue(config.preferences!.categories[0].digest)
  })

  // Task 6 review m-4. Fails if the links cannot be a function of the
  // owner, which a multi-tenant app needs (decision 1).
  test('digests: inboxUrl and preferencesUrl may be functions of the owner', ({ assert }) => {
    const inboxUrl = (owner: { tenantId: string | null }) => `/${owner.tenantId}/inbox`
    const preferencesUrl = async () => null
    const config = defineConfig({
      ...base,
      digests: { ...DIGESTS, inboxUrl, preferencesUrl },
    })
    assert.strictEqual(config.digests!.inboxUrl, inboxUrl)
    assert.strictEqual(config.digests!.preferencesUrl, preferencesUrl)
  })

  test('needs preferences (decision 3)', ({ assert }) => {
    assert.include(problemOf({ categories, digests: DIGESTS }), '"digests" needs "preferences"')
    // A table nobody is offered is no table either.
    assert.include(
      problemOf({ preferences: { channels: columns }, digests: DIGESTS }),
      '"digests" needs "preferences"'
    )
  })

  test('refuses a digest channel that is not a preference channel, or covers the inbox or push', ({
    assert,
  }) => {
    assert.include(
      problemOf({ ...base, digests: { ...DIGESTS, channels: ['sms'] } }),
      '"digests.channels"'
    )
    assert.include(
      problemOf({ ...base, digests: { ...DIGESTS, channels: ['inbox'] } }),
      '"digests.channels"'
    )
    assert.include(
      problemOf({
        ...base,
        preferences: { channels: { ...columns, app: { via: ['inbox'] } } },
        digests: { ...DIGESTS, channels: ['app'] },
      }),
      '"digests.channels"'
    )
    assert.include(
      problemOf({
        ...base,
        preferences: { channels: { ...columns, push: { via: ['push'] } } },
        push: { publicKey: 'p', privateKey: 'k', subject: 'mailto:ops@acme.test' },
        digests: { ...DIGESTS, channels: ['push'] },
      }),
      '"digests.channels"'
    )
    assert.include(
      problemOf({ ...base, digests: { ...DIGESTS, channels: [] } }),
      '"digests.channels"'
    )
    // The default `['mail']` with no mail column (Task 1 review, M-7):
    // says it is the default, for a key the app never wrote.
    assert.include(
      problemOf({ ...base, preferences: { channels: { inbox: {}, sms: {} } } }),
      `"digests.channels" defaults to ['mail'], which is not in "preferences.channels": set it to your e-mail column's key`
    )
  })

  // Task 1 review, M-7: a category without the default mail channel says so.
  test('a category without the default digest channel says the default', ({ assert }) => {
    const message = problemOf({
      ...base,
      preferences: { channels: { ...columns, email: {} } },
      categories: { team: { label: 'Team', channels: ['inbox', 'email'], digest: true } },
    })
    assert.include(
      message,
      `category "team" asks for a digest but offers none of "digests.channels" (mail, the default: set "digests.channels" to your e-mail column's key)`
    )
  })

  test('refuses digest on a locked category or one without a digest channel, naming it', ({
    assert,
  }) => {
    const locked = problemOf({
      ...base,
      categories: { ...categories, account: { label: 'Account', locked: true, digest: true } },
    })
    assert.include(locked, 'category "account"')
    assert.include(locked, 'locked')
    const inboxOnly = problemOf({
      ...base,
      categories: { ...categories, chat: { label: 'Chat', channels: ['inbox'], digest: true } },
    })
    assert.include(inboxOnly, 'category "chat"')
    assert.include(inboxOnly, 'digest')
    assert.include(
      problemOf({ ...base, categories: { team: { label: 'Team', digest: 'yes' } } }),
      'category "team": digest must be a boolean'
    )
  })

  test('refuses options of the wrong shape, naming the key', ({ assert }) => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ time: '8:00' }, 'digests.time'],
      [{ time: '24:00' }, 'digests.time'],
      [{ time: '08:60' }, 'digests.time'],
      [{ weekday: 'mon' }, 'digests.weekday'],
      [{ frequencies: [] }, 'digests.frequencies'],
      [{ frequencies: ['instant'] }, 'digests.frequencies'],
      [{ frequencies: ['monthly'] }, 'digests.frequencies'],
      [{ timezone: 'Mars/Olympus' }, 'digests.timezone'],
      [{ timezone: '+03:00' }, 'digests.timezone'],
      [{ timezone: '-0530' }, 'digests.timezone'],
      [{ url: '/app' }, 'digests.url'],
      [{ url: 'ftp://acme.test' }, 'digests.url'],
      [{ url: undefined }, 'digests.url'],
      [{ notifiableOf: undefined }, 'digests.notifiableOf'],
      [{ notifiableOf: 'users' }, 'digests.notifiableOf'],
      [{ notification: 'Digest' }, 'digests.notification'],
      [{ inboxUrl: 42 }, 'digests.inboxUrl'],
      [{ preferencesUrl: '' }, 'digests.preferencesUrl'],
      [{ redeliver: { Invite: 'x' } }, 'digests.redeliver'],
      [{ redeliver: [] }, 'digests.redeliver'],
      [{ lease: 59 }, 'digests.lease'],
      [{ lease: 90.5 }, 'digests.lease'],
      [{ batch: 0 }, 'digests.batch'],
    ]
    for (const [option, name] of cases) {
      assert.include(
        problemOf({ ...base, digests: { ...DIGESTS, ...option } }),
        `"${name}"`,
        JSON.stringify(option)
      )
    }
    assert.include(problemOf({ ...base, digests: true }), '"digests"')
    assert.include(
      problemOf({ ...base, digests: { ...DIGESTS, redeliver: [] } }),
      `"digests.redeliver" must be an object of imports by the notification's name (its options.name)`
    )
    assert.include(problemOf({ ...base, timezoneOf: 'UTC' }), '"timezoneOf"')
  })

  // Task 1 review, M-1: the zone is kept as Intl spells it, so a stored
  // zone compares equal to the same zone written another way.
  test('keeps the canonical spelling of the zone', ({ assert }) => {
    for (const [given, canonical] of [
      ['utc', 'UTC'],
      ['america/sao_paulo', 'America/Sao_Paulo'],
      ['UTC', 'UTC'],
      ['Asia/Kolkata', 'Asia/Kolkata'],
      // A valid IANA name (UTC-3, no daylight saving): accepted, a ruling.
      ['Etc/GMT+3', 'Etc/GMT+3'],
      // Task 2 review M-1: every segment in its case, an alias included.
      ['asia/kolkata', 'Asia/Kolkata'],
      ['ASIA/CALCUTTA', 'Asia/Calcutta'],
      ['Asia/Calcutta', 'Asia/Calcutta'],
      ['america/port-au-prince', 'America/Port-au-Prince'],
      ['antarctica/mcmurdo', 'Antarctica/McMurdo'],
      ['africa/dar_es_salaam', 'Africa/Dar_es_Salaam'],
      ['etc/gmt+3', 'Etc/GMT+3'],
      ['etc/utc', 'Etc/UTC'],
      ['gmt', 'GMT'],
      ['us/eastern', 'US/Eastern'],
      ['europe/kyiv', 'Europe/Kyiv'],
    ]) {
      assert.equal(canonicalTimeZone(given), canonical, given)
      assert.equal(
        defineConfig({ ...base, digests: { ...DIGESTS, timezone: given } }).digests!.timezone,
        canonical
      )
    }
    for (const value of ['+03:00', '-0530', 'Foo/Bar', '', 3, null]) {
      assert.isNull(canonicalTimeZone(value), String(value))
    }
  })

  test('accepts UTC and named zones, whatever the offset', ({ assert }) => {
    for (const timezone of [
      'UTC',
      'Asia/Kolkata',
      'Asia/Kathmandu',
      'Australia/Lord_Howe',
      'America/Sao_Paulo',
    ]) {
      assert.equal(
        defineConfig({ ...base, digests: { ...DIGESTS, timezone } }).digests!.timezone,
        timezone
      )
    }
  })

  // Fails if an app of Stage 5 must change its config for Stage 6.
  test('a Stage 5 config stays valid, with digests and hours off', ({ assert }) => {
    const config = defineConfig({
      categories: {
        account: { label: 'Account', locked: true },
        team: { label: 'Team', optIn: true },
      },
      preferences: { channels: { ...columns, push: { via: ['push'] } } },
      pause: {},
      push: { publicKey: undefined, privateKey: undefined, subject: undefined },
    })
    assert.isNull(config.digests)
    assert.isNull(config.notificationHours)
    assert.isNull(config.timezoneOf)
    assert.isTrue(config.preferences!.categories.every((category) => category.digest === false))
  })

  test('a resolved config goes through again unchanged', ({ assert }) => {
    const resolved = defineConfig({ ...base, notificationHours: {} })
    assert.strictEqual(defineConfig(resolved), resolved)
  })
})

// Stage 6, Task 1: notification hours (decision 18).
test.group('defineConfig | notificationHours', () => {
  const EVERY_DAY = ['07:00-22:00']
  const week = (ranges: string[]) => ({
    monday: ranges,
    tuesday: ranges,
    wednesday: ranges,
    thursday: ranges,
    friday: ranges,
    saturday: ranges,
    sunday: ranges,
  })

  const WITH_TABLE: InboxConfig = {
    categories: { comments: { label: 'Comments' } },
    preferences: { channels: { mail: { label: 'Email' } } },
  }

  const problemOf = (notificationHours: unknown): string => {
    try {
      defineConfig({ ...WITH_TABLE, notificationHours: notificationHours as any })
    } catch (error: any) {
      if (error.code !== 'E_INBOX_INVALID_CONFIG') throw error
      return error.message
    }
    throw new Error(`accepted ${JSON.stringify(notificationHours)}`)
  }

  test('is off without the block, or with false', ({ assert }) => {
    assert.isNull(defineConfig({}).notificationHours)
    assert.isNull(defineConfig({ notificationHours: false }).notificationHours)
  })

  test('defaults to 07:00-22:00 every day', ({ assert }) => {
    assert.deepEqual(defineConfig({ ...WITH_TABLE, notificationHours: {} }).notificationHours, {
      days: week(EVERY_DAY),
    })
  })

  // Final review B, I-2: fails if the hours boot without the preferences
  // table, where nobody can ever turn them on (the routes answer 404, the
  // editor renders nothing), and nothing says so.
  test('needs preferences, as digests do', ({ assert }) => {
    const refused = (config: InboxConfig) => {
      try {
        defineConfig(config)
      } catch (error: any) {
        if (error.code !== 'E_INBOX_INVALID_CONFIG') throw error
        return error.message as string
      }
      throw new Error(`accepted ${JSON.stringify(config)}`)
    }
    assert.include(refused({ notificationHours: {} }), '"notificationHours" needs "preferences"')
    // A table nobody is offered is no table either.
    assert.include(
      refused({ preferences: { channels: { mail: { label: 'Email' } } }, notificationHours: {} }),
      '"notificationHours" needs "preferences"'
    )
    // Off needs nothing.
    assert.isNull(defineConfig({ notificationHours: false }).notificationHours)
  })

  // Re-review Minor 5. Fails if the message names "at least one category"
  // when the categories exist but none offers a channel of the table, or
  // adds the hours line on top of a preferences block that is itself wrong.
  test('the preferences error names the real gap, and only once', ({ assert }) => {
    const refused = (config: InboxConfig) => {
      try {
        defineConfig(config)
      } catch (error: any) {
        if (error.code !== 'E_INBOX_INVALID_CONFIG') throw error
        return error.message as string
      }
      throw new Error(`accepted ${JSON.stringify(config)}`)
    }
    assert.include(
      refused({
        categories: { billing: { label: 'Billing', channels: [] } },
        preferences: { channels: { mail: { label: 'Email' } } },
        notificationHours: {},
      }),
      'with a category that offers one of its channels'
    )
    const wrong = refused({ preferences: { channels: 42 } as any, notificationHours: {} })
    assert.include(wrong, '"preferences.channels" must be an object')
    assert.notInclude(wrong, 'notificationHours')
  })

  test('takes the given days over the defaults', ({ assert }) => {
    const config = defineConfig({
      ...WITH_TABLE,
      notificationHours: {
        days: { saturday: [], sunday: [], monday: ['09:00-12:00', '22:00-02:00', '00:00-00:00'] },
      },
    })
    assert.deepEqual(config.notificationHours, {
      days: {
        ...week(EVERY_DAY),
        monday: ['09:00-12:00', '22:00-02:00', '00:00-00:00'],
        saturday: [],
        sunday: [],
      },
    })
  })

  test('refuses bad ranges, days and weeks, naming the key', ({ assert }) => {
    for (const days of [
      { monday: ['7:00-22:00'] },
      { monday: ['07:00-24:00'] },
      { monday: ['07:00'] },
      { monday: ['07:00 - 22:00'] },
      { monday: '07:00-22:00' },
    ]) {
      assert.include(problemOf({ days }), '"notificationHours.days.monday"', JSON.stringify(days))
    }
    assert.include(
      problemOf({
        days: {
          monday: ['01:00-02:00', '03:00-04:00', '05:00-06:00', '07:00-08:00', '09:00-10:00'],
        },
      }),
      'at most 4'
    )
    assert.include(problemOf({ days: { someday: ['07:00-22:00'] } }), '"someday"')
    assert.include(problemOf({ days: week([]) }), 'at least one range')
    assert.include(problemOf({ days: [] }), '"notificationHours.days"')
    assert.include(problemOf(true), '"notificationHours"')
  })
})

// Stage 7, Task 0: announcements (decisions 2, 10, 11 and 18).
test.group('defineConfig | announcements', () => {
  const admins = () => true
  const team = async (_owner: unknown, id: string) => id === '1'

  /** The message of the boot error the config raises; fails when it boots. */
  const problemOf = (config: unknown): string => {
    try {
      defineConfig(config as any)
    } catch (error: any) {
      if (error.code !== 'E_INBOX_INVALID_CONFIG') throw error
      return error.message
    }
    throw new Error(`accepted ${JSON.stringify(config)}`)
  }

  // Fails if an app that never asked for announcements pays for them
  // (decision 11): off is null, and every read checks only that.
  test('is off without the block, or with false', ({ assert }) => {
    assert.isNull(defineConfig({}).announcements)
    assert.isNull(defineConfig({ announcements: false }).announcements)
  })

  test('fills in the defaults: no audience, no realtime, a spread of one second', ({ assert }) => {
    assert.deepEqual(defineConfig({ announcements: {} }).announcements, {
      audiences: {},
      broadcast: false,
      spread: 1000,
      audienceTimeout: 1000,
    })
  })

  test('keeps what is given', ({ assert }) => {
    const resolved = defineConfig({
      announcements: {
        audiences: { admins, team },
        broadcast: true,
        spread: 0,
        audienceTimeout: 250,
      },
    }).announcements
    assert.deepEqual(resolved, {
      audiences: { admins, team },
      broadcast: true,
      spread: 0,
      audienceTimeout: 250,
    })
    assert.strictEqual(resolved!.audiences.admins, admins)
    assert.equal(defineConfig({ announcements: { spread: 60_000 } }).announcements!.spread, 60_000)
  })

  // Fails if a name the audience column cannot hold unambiguously boots:
  // a publication stores "name:param,param".
  test('refuses an audience name that is empty, has ":" or ",", or passes 100 characters', ({
    assert,
  }) => {
    for (const name of ['', 'team:1', 'a,b', 'x'.repeat(101)]) {
      const problem = problemOf({ announcements: { audiences: { [name]: admins } } })
      assert.include(problem, '"announcements.audiences"', name)
      assert.include(problem, JSON.stringify(name), name)
    }
    // 100 characters is the limit, not past it.
    const longest = 'x'.repeat(100)
    assert.property(
      defineConfig({ announcements: { audiences: { [longest]: admins } } }).announcements!
        .audiences,
      longest
    )
  })

  // Fails if `__proto__` vanishes into the object's prototype without a
  // word, or a name of Object.prototype (`constructor`) is taken for an
  // audience the app defined (Task 0 review M-5).
  test('refuses an audience named after Object.prototype, such as __proto__ or constructor', ({
    assert,
  }) => {
    for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      const audiences = Object.defineProperty({}, name, {
        value: admins,
        enumerable: true,
        writable: true,
        configurable: true,
      })
      const problem = problemOf({ announcements: { audiences } })
      assert.include(problem, '"announcements.audiences"', name)
      assert.include(problem, JSON.stringify(name), name)
      assert.include(problem, 'reserved', name)
    }
  })

  test('refuses an audience that is not a function, naming it', ({ assert }) => {
    for (const audience of ['admins', true, null, { role: 'admin' }]) {
      assert.include(
        problemOf({ announcements: { audiences: { admins: audience } } }),
        '"announcements.audiences.admins"',
        JSON.stringify(audience)
      )
    }
  })

  test('refuses a spread that is not whole milliseconds from 0 to 60000', ({ assert }) => {
    for (const spread of [-1, 60_001, 1.5, '1000', Number.NaN, Infinity]) {
      assert.include(
        problemOf({ announcements: { spread } }),
        '"announcements.spread"',
        String(spread)
      )
    }
  })

  // Final review A, I-1: a predicate that never answers would stall every
  // read; its wait is bounded, and the bound is checked at boot.
  test('refuses an audienceTimeout that is not whole milliseconds from 1 to 60000', ({
    assert,
  }) => {
    for (const audienceTimeout of [0, -1, 60_001, 1.5, '1000', Number.NaN, Infinity]) {
      assert.include(
        problemOf({ announcements: { audienceTimeout } }),
        '"announcements.audienceTimeout"',
        String(audienceTimeout)
      )
    }
    assert.equal(
      defineConfig({ announcements: { audienceTimeout: 60_000 } }).announcements!.audienceTimeout,
      60_000
    )
  })

  test('refuses options of the wrong shape, naming the key', ({ assert }) => {
    assert.include(problemOf({ announcements: true }), '"announcements"')
    assert.include(problemOf({ announcements: [] }), '"announcements"')
    assert.include(
      problemOf({ announcements: { audiences: [admins] } }),
      '"announcements.audiences"'
    )
    assert.include(problemOf({ announcements: { broadcast: 'yes' } }), '"announcements.broadcast"')
  })

  // Decision 18: two tables of their own, named at the top like digestTable.
  test('names its tables, by default or as given', ({ assert }) => {
    const defaults = defineConfig({})
    assert.equal(defaults.announcementsTable, 'inbox_announcements')
    assert.equal(defaults.announcementStatesTable, 'inbox_announcement_states')
    const given = defineConfig({
      announcements: {},
      announcementsTable: 'notices',
      announcementStatesTable: 'notice_states',
    })
    assert.equal(given.announcementsTable, 'notices')
    assert.equal(given.announcementStatesTable, 'notice_states')
  })

  // Fails if an app of Stage 6 must change its config for Stage 7.
  test('a Stage 6 config stays valid, with announcements off', ({ assert }) => {
    const config = defineConfig({
      categories: { team: { label: 'Team', digest: true }, account: { label: 'Account' } },
      preferences: { channels: { inbox: {}, mail: { label: 'E-mail' } } },
      pause: {},
      notificationHours: {},
      digests: { url: 'https://app.acme.test', notifiableOf: () => null },
      digestTable: 'inbox_digest_items',
    })
    assert.isNull(config.announcements)
    assert.isNotNull(config.digests)
  })

  test('a resolved config goes through again unchanged', ({ assert }) => {
    const resolved = defineConfig({ announcements: { audiences: { admins } } })
    assert.strictEqual(defineConfig(resolved), resolved)
  })

  // The two errors the publishing API raises (Tasks 1 and 3).
  test('names an unknown audience and the feature being off', ({ assert }) => {
    const unknown = new errors.E_INBOX_UNKNOWN_AUDIENCE(['staff'])
    assert.equal(unknown.code, 'E_INBOX_UNKNOWN_AUDIENCE')
    assert.include(unknown.message, '"staff"')
    assert.include(unknown.message, 'announcements.audiences')
    const off = new errors.E_INBOX_ANNOUNCEMENTS_OFF()
    assert.equal(off.code, 'E_INBOX_ANNOUNCEMENTS_OFF')
    assert.include(off.message, 'announcements')
  })
})

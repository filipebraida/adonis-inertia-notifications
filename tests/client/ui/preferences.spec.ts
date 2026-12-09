// Adapted from inertiaui/notifications (js/preferences.test.ts, react/src/NotificationPreferences.test.tsx), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import type { PreferencesState } from '../../../src/client/core/preferences_store.ts'
import {
  frequencyCell,
  frequencyColumn,
  frequencyMenuIds,
  preferencesLabel,
  preferencesTable,
  preferencesView,
} from '../../../src/client/ui/preferences.ts'
import {
  setTranslations,
  registerDefaults,
  resetTranslations,
} from '../../../src/client/ui/translations.ts'
import { DEFAULT_TRANSLATIONS } from '../../../src/client/ui/translations/all.ts'
import type { PreferencesResponse } from '../../../src/wire.ts'

type Channel = PreferencesResponse['channels'][number]
type Category = PreferencesResponse['categories'][number]

const channel = (key: string, label: string, over: Partial<Channel> = {}): Channel => ({
  key,
  label,
  globalSwitch: false,
  enabled: true,
  digest: false,
  inbox: false,
  push: false,
  ...over,
})

const category = (key: string, label: string, over: Partial<Category> = {}): Category => ({
  key,
  label,
  description: null,
  group: null,
  locked: false,
  channels: { inbox: true, mail: true },
  frequency: null,
  ...over,
})

/**
 * In-app (no switch) and Email (with one); a group "Work"; categories in
 * config order: one in the group, two without, one in a group the answer
 * does not list.
 */
const data = (over: Partial<PreferencesResponse> = {}): PreferencesResponse => ({
  channels: [
    channel('inbox', 'In-app', { inbox: true }),
    channel('mail', 'Email', { globalSwitch: true }),
  ],
  groups: [{ key: 'work', label: 'Work', description: 'Your projects' }],
  categories: [
    category('comments', 'Comments', {
      description: 'Replies to you',
      group: 'work',
      channels: { inbox: true, mail: false },
    }),
    category('billing', 'Billing', { channels: { inbox: true } }),
    category('account', 'Account', { locked: true, channels: { inbox: true, mail: false } }),
    category('legacy', 'Legacy', { group: 'old', channels: { inbox: false } }),
  ],
  ...over,
})

test.group('preferences table', (group) => {
  group.each.teardown(() => {
    resetTranslations()
    registerDefaults(DEFAULT_TRANSLATIONS)
  })

  // Fails if a column is missing or out of the answer's order.
  test('one column per channel, in order', ({ assert }) => {
    assert.deepEqual(preferencesTable(data()).columns, [
      { key: 'inbox', label: 'In-app' },
      { key: 'mail', label: 'Email' },
    ])
  })

  // Fails if ungrouped categories do not come first, configured groups do not
  // follow in their order, or a group the answer does not list is lost or not last.
  test('ungrouped categories first, then each group, a group not listed last', ({ assert }) => {
    const sections = preferencesTable(data()).sections
    assert.deepEqual(
      sections.map((section) => [section.group, section.rows.map((row) => row.key)]),
      [
        [null, ['billing', 'account']],
        [{ key: 'work', label: 'Work', description: 'Your projects' }, ['comments']],
        [{ key: 'old', label: 'old', description: null }, ['legacy']],
      ]
    )
  })

  // Fails if a group without categories leaves an empty section, or no
  // ungrouped categories leave an empty first one.
  test('no empty sections', ({ assert }) => {
    const table = preferencesTable(
      data({
        groups: [
          { key: 'work', label: 'Work', description: null },
          { key: 'empty', label: 'Empty', description: null },
        ],
        categories: [category('comments', 'Comments', { group: 'work' })],
      })
    )
    assert.deepEqual(
      table.sections.map((section) => section.group?.key ?? null),
      ['work']
    )
  })

  // Fails if a row's cells do not line up with the columns, a channel the
  // category does not offer is not `null`, or the label or switch state is wrong.
  test('a row: its label, description and one cell per column, null where not offered', ({
    assert,
  }) => {
    const [work] = preferencesTable(data()).sections.slice(1)
    assert.deepEqual(work.rows[0], {
      key: 'comments',
      label: 'Comments',
      description: 'Replies to you',
      locked: false,
      cells: [
        {
          channel: 'inbox',
          checked: true,
          disabled: false,
          reason: null,
          ariaLabel: 'Comments: In-app',
        },
        {
          channel: 'mail',
          checked: false,
          disabled: false,
          reason: null,
          ariaLabel: 'Comments: Email',
        },
      ],
    })
    const billing = preferencesTable(data()).sections[0].rows[0]
    assert.deepEqual(
      billing.cells.map((cell) => cell?.channel ?? null),
      ['inbox', null]
    )
  })

  // Fails if a locked category shows a choice the server ignores, can be switched,
  // or its switch, reached by Tab, does not say why it is fixed.
  test('a locked category: on and disabled on every channel it offers, its name says why', ({
    assert,
  }) => {
    const account = preferencesTable(data()).sections[0].rows[1]
    assert.isTrue(account.locked)
    assert.deepEqual(account.cells, [
      {
        channel: 'inbox',
        checked: true,
        disabled: true,
        reason: 'locked',
        ariaLabel: 'Account: In-app, Always on',
      },
      {
        channel: 'mail',
        checked: true,
        disabled: true,
        reason: 'locked',
        ariaLabel: 'Account: Email, Always on',
      },
    ])
  })

  // Fails if a channel turned off at its switch still shows its categories on,
  // lets them be switched, or its switches do not say that the global row is the cause.
  test('a channel off at its switch: its cells off and disabled, the global switch off', ({
    assert,
  }) => {
    const off = data({
      channels: [
        channel('inbox', 'In-app', { inbox: true }),
        channel('mail', 'Email', { globalSwitch: true, enabled: false }),
      ],
      categories: [category('comments', 'Comments', { channels: { inbox: true, mail: true } })],
    })
    const table = preferencesTable(off)
    assert.deepEqual(table.sections[0].rows[0].cells[1], {
      channel: 'mail',
      checked: false,
      disabled: true,
      reason: 'channelOff',
      ariaLabel: 'Comments: Email, Email is turned off in All notifications',
    })
    assert.deepEqual(table.global?.cells[1], {
      channel: 'mail',
      checked: false,
      ariaLabel: 'All notifications: Email',
    })
  })

  // The push switch of a category waits for its in-app switch.
  test('push needs the category in the app: disabled with the reason while in-app is off', ({
    assert,
  }) => {
    const withPush = data({
      channels: [
        channel('inbox', 'In-app', { inbox: true }),
        channel('push', 'Push', { push: true }),
      ],
      categories: [
        category('comments', 'Comments', { channels: { inbox: false, push: true } }),
        category('billing', 'Billing', { channels: { inbox: true, push: true } }),
        category('account', 'Account', { locked: true, channels: { inbox: false, push: true } }),
      ],
    })
    const rows = preferencesTable(withPush).sections[0].rows
    assert.deepEqual(rows[0].cells[1], {
      channel: 'push',
      checked: false,
      disabled: true,
      reason: 'needsInbox',
      ariaLabel: 'Comments: Push, Turn on In-app to use Push',
    })
    // The in-app switch itself stays free.
    assert.deepInclude(rows[0].cells[0], { disabled: false, reason: null })
    assert.deepInclude(rows[1].cells[1], { checked: true, disabled: false, reason: null })
    // Locked wins: always on, and says so.
    assert.deepInclude(rows[2].cells[1], { checked: true, reason: 'locked' })
    assert.equal(
      preferencesLabel({ needsInbox: '{channel} precisa de {inbox}' }, 'needsInbox', {
        channel: 'Push',
        inbox: 'No app',
      }),
      'Push precisa de No app'
    )
  })

  // Fails if the global row is missing while a channel has a switch, or its
  // cells do not line up with the columns.
  test('the global row: a switch for each channel that has one, aligned with the columns', ({
    assert,
  }) => {
    assert.deepEqual(preferencesTable(data()).global, {
      label: 'All notifications',
      description: 'Turn a channel off for every category, except those that are always on.',
      cells: [null, { channel: 'mail', checked: true, ariaLabel: 'All notifications: Email' }],
    })
  })

  // Fails if a table without any channel switch gets a global row.
  test('no global row while no channel has a switch', ({ assert }) => {
    const table = preferencesTable(
      data({ channels: [channel('inbox', 'In-app'), channel('mail', 'Email')] })
    )
    assert.isNull(table.global)
  })

  // Fails if a locked category's switch on a channel turned off names the channel
  // as the cause: it still receives, being locked.
  test('locked wins over a channel turned off', ({ assert }) => {
    const table = preferencesTable(
      data({
        channels: [channel('mail', 'Email', { globalSwitch: true, enabled: false })],
        categories: [category('account', 'Account', { locked: true, channels: { mail: true } })],
      })
    )
    assert.include(table.sections[0].rows[0].cells[0], {
      checked: true,
      reason: 'locked',
      ariaLabel: 'Account: Email, Always on',
    })
  })

  // Fails if a channel no category offers and without a switch keeps an empty
  // column, or the cells stop lining up with the columns.
  test('a channel with no switch that no category offers has no column', ({ assert }) => {
    const table = preferencesTable(
      data({
        channels: [
          channel('sms', 'SMS'),
          channel('inbox', 'In-app', { inbox: true }),
          channel('push', 'Push', { globalSwitch: true }),
          channel('mail', 'Email', { globalSwitch: true }),
        ],
        categories: [category('billing', 'Billing', { channels: { inbox: true, mail: false } })],
      })
    )
    // Push stays: its own switch is something to choose.
    assert.deepEqual(
      table.columns.map((column) => column.key),
      ['inbox', 'push', 'mail']
    )
    assert.deepEqual(
      table.global?.cells.map((cell) => cell?.channel ?? null),
      [null, 'push', 'mail']
    )
    assert.deepEqual(
      table.sections[0].rows[0].cells.map((cell) => cell?.channel ?? null),
      ['inbox', null, 'mail']
    )
  })

  // Fails if every category locked breaks the table, or makes a switch active.
  test('every category locked: every cell on and disabled', ({ assert }) => {
    const table = preferencesTable(
      data({
        categories: [
          category('account', 'Account', { locked: true }),
          category('security', 'Security', { locked: true, group: 'work' }),
        ],
      })
    )
    const cells = table.sections.flatMap((section) => section.rows.flatMap((row) => row.cells))
    assert.lengthOf(cells, 4)
    for (const cell of cells) {
      assert.include(cell, { checked: true, disabled: true })
    }
  })

  // Fails if labels or the translation table do not reach the accessible names.
  test('labels and translations name the switches and the global row', ({ assert }) => {
    const labels = {
      toggle: '{channel} for {category}',
      global: 'Everything',
      locked: 'Fixed',
      toggleDisabled: '{label} [{reason}]',
    }
    const table = preferencesTable(data(), labels)
    assert.equal(table.sections[0].rows[1].cells[0]?.ariaLabel, 'In-app for Account [Fixed]')
    const off = preferencesTable(
      data({
        channels: [channel('mail', 'Email', { globalSwitch: true, enabled: false })],
        categories: [category('comments', 'Comments', { channels: { mail: true } })],
      }),
      { channelOff: '{channel} off ({global})', global: 'All' }
    )
    assert.equal(off.sections[0].rows[0].cells[0]?.ariaLabel, 'Comments: Email, Email off (All)')
    assert.equal(table.sections[0].rows[0].cells[0]?.ariaLabel, 'In-app for Billing')
    assert.equal(table.global?.label, 'Everything')
    assert.equal(table.global?.cells[1]?.ariaLabel, 'Email for Everything')

    setTranslations({ inbox_preferences_global_description: 'Tudo' })
    assert.equal(preferencesTable(data()).global?.description, 'Tudo')
  })
})

test.group('preferences view', (group) => {
  group.each.teardown(() => {
    resetTranslations()
    registerDefaults(DEFAULT_TRANSLATIONS)
  })

  const state = (
    status: PreferencesState['status'],
    table: PreferencesResponse | null
  ): PreferencesState => ({ status, data: table, reloading: false })

  // Fails if the component would render anything while the app has no preferences.
  test('nothing while preferences are off', ({ assert }) => {
    assert.isNull(preferencesView(false, state('ready', data())))
    assert.isNull(preferencesView(false, state('error', null)))
  })

  // Fails if the first load does not show the loading text.
  test('loading before the first table', ({ assert }) => {
    assert.deepEqual(preferencesView(true, state('idle', null)), {
      kind: 'loading',
      text: 'Loading preferences…',
    })
    assert.deepEqual(preferencesView(true, state('loading', null)), {
      kind: 'loading',
      text: 'Loading preferences…',
    })
  })

  // Fails if a failed first load has no message or no retry.
  test('an error without a table: the message and the retry', ({ assert }) => {
    assert.deepEqual(preferencesView(true, state('error', null)), {
      kind: 'error',
      text: 'The preferences could not be loaded.',
      retry: 'Try again',
    })
  })

  // Fails if a failed reload hides the table it kept, or says nothing.
  test('an error with a table: the table, and an inline error with the retry', ({ assert }) => {
    const view = preferencesView(true, state('error', data()))
    assert.equal(view?.kind, 'table')
    if (view?.kind !== 'table') return
    assert.deepEqual(view.error, {
      text: 'The latest preferences could not be loaded.',
      retry: 'Try again',
    })
    assert.deepEqual(view.table, preferencesTable(data()))
  })

  // Fails if a loaded table lacks its texts, or carries an error.
  test('a table: with its caption, its first column heading and the locked badge', ({ assert }) => {
    assert.deepEqual(preferencesView(true, state('ready', data())), {
      kind: 'table',
      table: preferencesTable(data()),
      title: 'Notification preferences',
      category: 'Category',
      locked: 'Always on',
      error: null,
    })
    // A table the page handed in (`hydrate`) before any load: still a table.
    assert.equal(preferencesView(true, state('idle', data()))?.kind, 'table')
    assert.equal(preferencesView(true, state('loading', data()))?.kind, 'table')
  })

  // Fails if nothing to choose shows a table of fixed switches instead of the empty text.
  test('empty when every category is locked, or there is none', ({ assert }) => {
    const empty = {
      kind: 'empty',
      text: 'There are no notification preferences you can change.',
      error: null,
    }
    const locked = data({
      categories: [
        category('account', 'Account', { locked: true }),
        category('security', 'Security', { locked: true }),
      ],
    })
    assert.deepEqual(preferencesView(true, state('ready', locked)), empty)
    assert.deepEqual(preferencesView(true, state('ready', data({ categories: [] }))), empty)
  })

  // Fails if a failed reload of a table with nothing to change loses its error and retry.
  test('empty after a failed reload: the inline error with the retry', ({ assert }) => {
    const locked = data({ categories: [category('account', 'Account', { locked: true })] })
    assert.deepEqual(preferencesView(true, state('error', locked)), {
      kind: 'empty',
      text: 'There are no notification preferences you can change.',
      error: { text: 'The latest preferences could not be loaded.', retry: 'Try again' },
    })
  })

  // Fails if labels do not reach the texts of the states.
  test('labels in place of the translations', ({ assert }) => {
    const labels = { loading: 'Carregando', error: 'Falhou', retry: 'De novo' }
    assert.deepEqual(preferencesView(true, state('loading', null), labels), {
      kind: 'loading',
      text: 'Carregando',
    })
    assert.deepEqual(preferencesView(true, state('error', null), labels), {
      kind: 'error',
      text: 'Falhou',
      retry: 'De novo',
    })
    assert.equal(preferencesLabel({ saveFailed: 'Não salvou' }, 'saveFailed'), 'Não salvou')
    assert.equal(preferencesLabel(undefined, 'saveFailed'), 'Your preferences could not be saved.')
  })
})

/** Mail is a digest channel; `billing` has a frequency, `comments` none. */
const digests = (over: Partial<PreferencesResponse> = {}): PreferencesResponse => ({
  channels: [
    channel('inbox', 'In-app', { inbox: true }),
    channel('mail', 'Email', { globalSwitch: true, digest: true }),
  ],
  groups: [],
  categories: [
    category('billing', 'Billing', { frequency: 'daily' }),
    category('comments', 'Comments', { channels: { inbox: true } }),
  ],
  frequencies: ['instant', 'daily', 'weekly'],
  ...over,
})

test.group('preferences frequency', (group) => {
  group.each.teardown(() => {
    resetTranslations()
    registerDefaults(DEFAULT_TRANSLATIONS)
  })

  // Fails if an older server (or digests off) gets a frequency column:
  // the table must have no frequency column.
  test('no column without `frequencies`, or when no category has a frequency', ({ assert }) => {
    assert.isFalse(frequencyColumn(data()))
    const older = digests()
    delete older.frequencies
    assert.isFalse(frequencyColumn(older))
    assert.isNull(frequencyCell('billing', older))
    assert.isFalse(
      frequencyColumn(
        digests({ categories: [category('comments', 'Comments', { channels: { inbox: true } })] })
      )
    )
    assert.isTrue(frequencyColumn(digests()))
  })

  // Fails if the menu offers what the server does not, or its texts and
  // name are not the labels.
  test('a cell: the value, the offered options with their texts, its name', ({ assert }) => {
    assert.deepEqual(frequencyCell('billing', digests()), {
      value: 'daily',
      options: [
        { value: 'instant', label: 'Instantly' },
        { value: 'daily', label: 'Daily digest' },
        { value: 'weekly', label: 'Weekly digest' },
      ],
      disabled: false,
      reason: null,
      name: 'Billing: frequency',
      label: 'Billing: frequency',
      error: null,
    })
    assert.isNull(frequencyCell('comments', digests()))
    assert.isNull(frequencyCell('unknown', digests()))
  })

  // Fails if the menu stays enabled while it changes nothing (no digest
  // channel on for the category): a dead control, without the reason.
  test('disabled, with the reason, while the user gets the category on no digest channel', ({
    assert,
  }) => {
    const off = digests({
      categories: [
        category('billing', 'Billing', {
          frequency: 'daily',
          channels: { inbox: true, mail: false },
        }),
      ],
    })
    const cell = frequencyCell('billing', off)!
    assert.isTrue(cell.disabled)
    assert.equal(cell.reason, 'Turn on Email to choose how often')
    assert.equal(cell.label, 'Billing: frequency, Turn on Email to choose how often')
    // The name alone, for a menu that gives the reason as its description.
    assert.equal(cell.name, 'Billing: frequency')

    // The channel off at its own switch disables it too.
    const channelOff = digests({
      channels: [
        channel('inbox', 'In-app', { inbox: true }),
        channel('mail', 'Email', { globalSwitch: true, digest: true, enabled: false }),
      ],
    })
    assert.isTrue(frequencyCell('billing', channelOff)!.disabled)
  })

  // Fails if the reason names an empty channel ("Turn on  to…").
  test('disabled with no digest channel among its channels: a reason without a channel name', ({
    assert,
  }) => {
    const none = digests({
      channels: [
        channel('inbox', 'In-app', { inbox: true }),
        channel('mail', 'Email', { globalSwitch: true }),
      ],
    })
    const cell = frequencyCell('billing', none)!
    assert.isTrue(cell.disabled)
    assert.equal(cell.reason, 'No digest channel is on for this category')
    assert.notInclude(cell.label, '  ')
  })

  // Fails if a frequency the server no longer offers
  // leaves the menu without its current value.
  test('a current frequency no longer offered stays shown, marked, after the offered ones', ({
    assert,
  }) => {
    const cell = frequencyCell('billing', digests({ frequencies: ['instant', 'weekly'] }))!
    assert.equal(cell.value, 'daily')
    assert.deepEqual(cell.options, [
      { value: 'instant', label: 'Instantly' },
      { value: 'weekly', label: 'Weekly digest' },
      { value: 'daily', label: 'Daily digest (no longer offered)' },
    ])
  })

  // Fails if a refusal of the server is not shown by its own menu.
  test('the error the server gave for the category', ({ assert }) => {
    const invalid = { 'frequency:billing': { problem: 'frequency' as const, message: 'x' } }
    assert.equal(
      frequencyCell('billing', digests(), undefined, invalid)!.error,
      'This frequency is not offered any more.'
    )
    assert.isNull(frequencyCell('billing', digests(), undefined, {})!.error)
  })

  // Fails if labels or the global translations do not reach the cell.
  test('labels in place of the translations', ({ assert }) => {
    const cell = frequencyCell('billing', digests(), {
      frequencyLabel: '{category}: frequência',
      frequencyInstant: 'Na hora',
    })!
    assert.equal(cell.label, 'Billing: frequência')
    assert.equal(cell.options[0].label, 'Na hora')
    setTranslations({ inbox_preferences_frequency_daily: 'Resumo diário' })
    assert.equal(frequencyCell('billing', digests())!.options[1].label, 'Resumo diário')
    assert.equal(preferencesLabel(undefined, 'frequency'), 'Frequency')
  })
})

test.group('frequency menu ids', () => {
  // Fails if a key an IDREF list cannot hold (a space) breaks the menu's
  // description, or a reason or an error is left out of it.
  test('the reason and error ids of a category, and the menu’s description', ({ assert }) => {
    const ids = frequencyMenuIds(':r1:', 'billing plan', { reason: 'why', error: null })
    assert.equal(ids.reasonId, ':r1:-frequency-billing_20_plan-reason')
    assert.equal(ids.errorId, ':r1:-frequency-billing_20_plan-error')
    assert.equal(ids.describedBy, ids.reasonId)
    assert.equal(
      frequencyMenuIds('b', 'x', { reason: 'why', error: 'bad' }).describedBy,
      'b-frequency-x-reason b-frequency-x-error'
    )
    assert.isUndefined(frequencyMenuIds('b', 'x', { reason: null, error: null }).describedBy)
  })
})

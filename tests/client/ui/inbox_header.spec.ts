// Adapted from inertiaui/notifications (js/notificationCenter.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import {
  canArchiveAll,
  canMarkAllRead,
  inboxTabId,
  inboxTabs,
  listHref,
  INBOX_FILTERS,
  fallbackScope,
  headerMenu,
  listScope,
  pauseChoices,
  pausedLine,
  scopeUnread,
  tabForKey,
  toggleSelected,
} from '../../../src/client/ui/inbox_header.ts'
import { batchControls } from '../../../src/client/ui/inbox_item.ts'
import { SCOPE_CASES } from '../../fixtures/scope_cases.ts'
import type { InboxSharedState } from '../../../src/client/core/inbox_store.ts'

const ALL = ['read', 'unread', 'archive', 'unarchive', 'delete']

const shared = (over: Partial<InboxSharedState> = {}) =>
  ({
    allowedActions: ALL,
    counts: { unread: 4, unseen: 1, at: 0, categories: { billing: 2 }, tabs: { urgent: 3 } },
    tabs: [{ key: 'urgent', label: 'Urgent', unread: 9 }],
    categories: [
      { key: 'billing', label: 'Billing', unread: 7 },
      { key: 'security', label: 'Security', unread: 5 },
    ],
    ...over,
  }) as Pick<InboxSharedState, 'allowedActions' | 'counts' | 'tabs' | 'categories'>

test.group('inbox header helpers', () => {
  test('moves between tabs with the arrow keys, wrapping around and following the reading direction', ({
    assert,
  }) => {
    const tabs = ['all', 'unread', 'archived'] as const
    assert.equal(tabForKey('ArrowRight', 'all', tabs), 'unread')
    assert.equal(tabForKey('ArrowRight', 'archived', tabs), 'all')
    assert.equal(tabForKey('ArrowLeft', 'all', tabs), 'archived')
    assert.equal(tabForKey('ArrowRight', 'all', tabs, true), 'archived')
    assert.equal(tabForKey('ArrowLeft', 'all', tabs, true), 'unread')
    assert.equal(tabForKey('End', 'all', tabs), 'archived')
    assert.equal(tabForKey('Home', 'archived', tabs), 'all')
    assert.isUndefined(tabForKey('Enter', 'all', tabs))
  })

  test('the built-in tabs, then the configured ones, each with its scope, label and count', ({
    assert,
  }) => {
    const tabs = inboxTabs(shared(), { filter: 'unread', tab: null })
    assert.deepEqual(
      tabs.map(({ key, filter, tab, label, selected, count }) => [
        key,
        filter,
        tab,
        label,
        selected,
        count,
      ]),
      [
        ['all', 'all', null, 'All', false, null],
        ['unread', 'unread', null, 'Unread', true, 4],
        ['archived', 'archived', null, 'Archived', false, null],
        // A configured tab lists all of its items; its count is the live one.
        ['urgent', 'all', 'urgent', 'Urgent', false, 3],
      ]
    )
  })

  test('the Archived tab shows only while archiving is allowed', ({ assert }) => {
    const keys = (allowedActions: string[]) =>
      inboxTabs(shared({ allowedActions }), { filter: 'all', tab: null }).map((t) => t.key)
    assert.deepEqual(keys(['archive']), ['all', 'unread', 'archived', 'urgent'])
    assert.deepEqual(keys(['read', 'delete']), ['all', 'unread', 'urgent'])
  })

  // Fails if the Snoozed tab is missing, out of place, offered without snoozing, or counted.
  test('the Snoozed tab sits third while snoozing is allowed, without a count', ({ assert }) => {
    const tabs = (allowedActions: string[], filter: 'all' | 'snoozed' = 'all') =>
      inboxTabs(shared({ allowedActions }), { filter, tab: null })
    assert.deepEqual(
      tabs([...ALL, 'snooze', 'unsnooze']).map((t) => t.key),
      ['all', 'unread', 'snoozed', 'archived', 'urgent']
    )
    assert.deepEqual(
      tabs(['read', 'snooze']).map((t) => t.key),
      ['all', 'unread', 'snoozed', 'urgent']
    )
    assert.deepEqual(
      tabs(ALL).map((t) => t.key),
      ['all', 'unread', 'archived', 'urgent']
    )
    const snoozed = tabs(['snooze'], 'snoozed').find((t) => t.key === 'snoozed')!
    assert.deepEqual(snoozed, {
      key: 'snoozed',
      filter: 'snoozed',
      tab: null,
      label: 'Snoozed',
      selected: true,
      count: null,
    })
    assert.equal(
      inboxTabs(
        shared({ allowedActions: ['snooze'] }),
        { filter: 'all', tab: null },
        { snoozed: 'Later' }
      )[2].label,
      'Later'
    )
  })

  // Fails if a Snoozed (or Archived) view the app does not offer leaves no tab selected.
  test('a view on a tab that is not offered selects All, as the list falls back', ({ assert }) => {
    const selected = (allowedActions: string[], filter: 'snoozed' | 'archived') =>
      inboxTabs(shared({ allowedActions }), { filter, tab: null })
        .filter((t) => t.selected)
        .map((t) => t.key)
    assert.deepEqual(selected(['read'], 'snoozed'), ['all'])
    assert.deepEqual(selected(['read'], 'archived'), ['all'])
    assert.deepEqual(selected(['snooze'], 'snoozed'), ['snoozed'])
  })

  // Fails if a configured tab the server no longer offers highlights nothing while the
  // list shows All (what a view on an unknown tab holds).
  test('a view on a configured tab that is not offered selects All', ({ assert }) => {
    const selected = inboxTabs(shared(), { filter: 'all', tab: 'gone' })
      .filter((t) => t.selected)
      .map((t) => t.key)
    assert.deepEqual(selected, ['all'])
  })

  test('a view on a configured tab selects that tab, whatever its filter', ({ assert }) => {
    const selected = (view: { filter: 'all' | 'unread' | 'archived'; tab: string | null }) =>
      inboxTabs(shared(), view).find((t) => t.selected)?.key
    assert.equal(selected({ filter: 'all', tab: 'urgent' }), 'urgent')
    assert.equal(selected({ filter: 'unread', tab: 'urgent' }), 'urgent')
    assert.equal(selected({ filter: 'archived', tab: null }), 'archived')
    // Falls back to the prop entry before the counts carry the tab.
    const fallback = inboxTabs(shared({ counts: { unread: 0, unseen: 0, at: 0 } }), {
      filter: 'all',
      tab: null,
    })
    assert.equal(fallback.at(-1)!.count, 9)
  })

  test('the unread of the scope "mark all as read" changes', ({ assert }) => {
    const s = shared()
    assert.equal(scopeUnread(s, { tab: null, category: null }), 4)
    assert.equal(scopeUnread(s, { tab: null, category: 'billing' }), 2)
    assert.equal(scopeUnread(s, { tab: 'urgent', category: null }), 3)
    // A tab and a category: no count for both, so the smaller bound.
    assert.equal(scopeUnread(s, { tab: 'urgent', category: 'billing' }), 2)
    assert.equal(scopeUnread(s, { tab: 'urgent', category: 'nope' }), 0)
  })

  test('mark all as read outside the archive; archive all in the lists of every item', ({
    assert,
  }) => {
    assert.isTrue(canMarkAllRead({ filter: 'all' }))
    assert.isTrue(canMarkAllRead({ filter: 'unread' }))
    assert.isFalse(canMarkAllRead({ filter: 'archived' }))
    // Fails if the Snoozed list offers it: it would mark the inbox's items, not the snoozed ones.
    assert.isFalse(canMarkAllRead({ filter: 'snoozed' }))
    assert.isTrue(canArchiveAll({ filter: 'all' }, ['archive']))
    assert.isFalse(canArchiveAll({ filter: 'all' }, ['delete']))
    assert.isFalse(canArchiveAll({ filter: 'unread' }, ['archive']))
    assert.isFalse(canArchiveAll({ filter: 'archived' }, ['archive']))
  })

  test('links the tabs and categories of a page to its other lists, from their newest items', ({
    assert,
  }) => {
    const scope = (
      filter: 'all' | 'unread' | 'archived',
      tab: string | null,
      category: string | null
    ) => ({
      filter,
      tab,
      category,
    })
    // The cursor of the old list leaves; the page's other parameters stay.
    assert.equal(
      listHref(scope('archived', null, 'billing'), '/inbox?team=4&page=abc&filter=unread', 'page'),
      '/inbox?team=4&filter=archived&category=billing'
    )
    // All and every category are the page without the parameters.
    assert.equal(
      listHref(scope('all', null, null), '/inbox?category=billing&filter=unread'),
      '/inbox'
    )
    assert.equal(
      listHref(scope('all', 'urgent', null), '/inbox?cursor=abc'),
      '/inbox?cursor=abc&tab=urgent'
    )
    assert.equal(
      listHref(scope('unread', 'urgent', 'billing'), '/inbox'),
      '/inbox?filter=unread&tab=urgent&category=billing'
    )
    // Without the page's url: the query alone, which keeps the path.
    assert.equal(listHref(scope('unread', null, null)), '?filter=unread')
    assert.equal(listHref(scope('all', null, null)), '?')
  })

  test('reads the scope of a page from the url its tabs link to', ({ assert }) => {
    const s = shared()
    assert.deepEqual(listScope('/inbox?filter=unread&tab=urgent&category=billing', s), {
      filter: 'unread',
      tab: 'urgent',
      category: 'billing',
    })
    assert.deepEqual(listScope('/inbox', s), { filter: 'all', tab: null, category: null })
    // What the server would refuse (422) or the app does not offer lists everything.
    assert.deepEqual(listScope('/inbox?filter=nope&tab=nope&category=nope', s), {
      filter: 'all',
      tab: null,
      category: null,
    })
    assert.deepEqual(listScope('/inbox?filter=archived', shared({ allowedActions: ['read'] })), {
      filter: 'all',
      tab: null,
      category: null,
    })
    // Without configured categories, any stored category is accepted.
    assert.deepEqual(listScope('/inbox?category=misc&category=', shared({ categories: [] })), {
      filter: 'all',
      tab: null,
      category: 'misc',
    })
    assert.deepEqual(listScope('/inbox?category=', shared({ categories: [] })).category, null)
  })

  test('listScope falls back as the header does: a gone tab or archive moves to All', ({
    assert,
  }) => {
    const s = shared()
    // A gone tab takes its filter with it (the header's fallback), keeping a valid category.
    assert.deepEqual(listScope('/inbox?filter=unread&tab=gone', s), {
      filter: 'all',
      tab: null,
      category: null,
    })
    assert.deepEqual(listScope('/inbox?tab=gone&category=billing', s), {
      filter: 'all',
      tab: null,
      category: 'billing',
    })
    // A gone category alone only drops the category.
    assert.deepEqual(listScope('/inbox?filter=unread&tab=urgent&category=gone', s), {
      filter: 'unread',
      tab: 'urgent',
      category: null,
    })
    // The same answer as the header's fallback, for any url.
    for (const url of ['/inbox?filter=archived&category=gone', '/inbox?tab=x&filter=unread']) {
      const raw = listScope(url, { ...s, ready: false })
      assert.deepEqual(listScope(url, s), fallbackScope(s, raw) ?? raw)
    }
    // Before the shared prop is known: the url as it asks (only the filter is checked).
    assert.deepEqual(listScope('/inbox?filter=unread&tab=gone', { ...s, ready: false }), {
      filter: 'unread',
      tab: 'gone',
      category: null,
    })
    assert.equal(listScope('/inbox?filter=bogus', { ...s, ready: false }).filter, 'all')
    assert.deepEqual(INBOX_FILTERS, ['all', 'unread', 'snoozed', 'archived'])
  })

  test('adds an item the user selects at the end, and leaves out one the user unselects', ({
    assert,
  }) => {
    assert.deepEqual(toggleSelected(['a', 'b'], 'c', true), ['a', 'b', 'c'])
    assert.deepEqual(toggleSelected(['a', 'b'], 'a', true), ['b', 'a'])
    assert.deepEqual(toggleSelected(['a', 'b'], 'a', false), ['b'])
  })

  test('batch controls: unarchive in the archive, and only what allowedActions names', ({
    assert,
  }) => {
    assert.deepEqual(batchControls('all', ALL), ['read', 'unread', 'archive', 'delete'])
    assert.deepEqual(batchControls('unread', ALL), ['read', 'unread', 'archive', 'delete'])
    assert.deepEqual(batchControls('archived', ALL), ['read', 'unread', 'unarchive', 'delete'])
    assert.deepEqual(batchControls('all', ['read', 'archive']), ['read', 'archive'])
    assert.deepEqual(batchControls('archived', ['archive']), [])
  })

  // Fails if mute becomes a batch action, snooze is offered in the archive or without being
  // allowed, or the Snoozed list snoozes again instead of unsnoozing.
  test('batch controls: snooze after unread, unsnooze in the Snoozed list, never mute', ({
    assert,
  }) => {
    const all = [...ALL, 'snooze', 'unsnooze', 'mute', 'unmute']
    assert.deepEqual(batchControls('all', all), ['read', 'unread', 'snooze', 'archive', 'delete'])
    assert.deepEqual(batchControls('unread', all), [
      'read',
      'unread',
      'snooze',
      'archive',
      'delete',
    ])
    assert.deepEqual(batchControls('snoozed', all), [
      'read',
      'unread',
      'unsnooze',
      'archive',
      'delete',
    ])
    assert.deepEqual(batchControls('archived', all), ['read', 'unread', 'unarchive', 'delete'])
    assert.deepEqual(batchControls('all', ['snooze', 'mute', 'unmute', 'delete']), [
      'snooze',
      'delete',
    ])
    assert.deepEqual(batchControls('snoozed', ['snooze']), [])
    assert.deepEqual(batchControls('all', ['unsnooze', 'mute']), [])
  })

  test('tab ids are deterministic from a prefix; a configured tab never meets a built-in one', ({
    assert,
  }) => {
    assert.equal(inboxTabId('inbox', { filter: 'unread', tab: null }), 'inbox-unread')
    assert.equal(inboxTabId('inbox', { filter: 'all', tab: 'all' }), 'inbox-tab-all')
    // A view on a configured tab is that tab, whatever its filter.
    assert.equal(
      inboxTabId('inbox', { filter: 'unread', tab: 'urgent' }),
      inboxTabId('inbox', { filter: 'all', tab: 'urgent' })
    )
  })

  test('listScope reads the shared table of urls as the server does', ({ assert }) => {
    for (const c of SCOPE_CASES) {
      const state = shared({
        allowedActions: [
          ...(c.archive ? ALL : ['read', 'unread']),
          ...(c.snooze === false ? [] : ['snooze', 'unsnooze']),
        ],
      })
      assert.deepEqual(listScope(`/inbox?${c.query}`, state), c.scope, c.query)
    }
  })
})

/**
 * The pause choices and line are in the browser's local time. Node applies
 * a change of `process.env.TZ` at once, so each case runs in New York and
 * the instants are absolute.
 */
test.group('inbox header: pause', (group) => {
  const zone = process.env.TZ
  group.each.setup(() => {
    process.env.TZ = 'America/New_York'
  })
  group.each.teardown(() => {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })

  const PRESETS: Array<number | 'tomorrow'> = [30, 60, 120, 'tomorrow']
  // Wednesday 18 Nov 2026, 10:00 in New York.
  const NOW = Date.parse('2026-11-18T15:00:00Z')
  const plain = (text: string) => text.replace(/\s/g, ' ')
  const shown = (choices: ReturnType<typeof pauseChoices>) =>
    choices.map((choice) => ({
      key: choice.key,
      preset: choice.preset,
      label: choice.label,
      until: choice.until.toISOString(),
      time: plain(choice.time),
    }))

  // Fails if a preset is misnamed, its end is not counted from `now`, or its
  // time is not the end as the paused line will show it.
  test('one choice per preset: its name, its end from now, and that end as a time', ({
    assert,
  }) => {
    assert.deepEqual(shown(pauseChoices(PRESETS, NOW, undefined, 'en')), [
      {
        key: '30',
        preset: 30,
        label: 'For 30 minutes',
        until: '2026-11-18T15:30:00.000Z',
        time: '10:30 AM',
      },
      {
        key: '60',
        preset: 60,
        label: 'For 1 hour',
        until: '2026-11-18T16:00:00.000Z',
        time: '11:00 AM',
      },
      {
        key: '120',
        preset: 120,
        label: 'For 2 hours',
        until: '2026-11-18T17:00:00.000Z',
        time: '12:00 PM',
      },
      {
        key: 'tomorrow',
        preset: 'tomorrow',
        label: 'Until tomorrow',
        until: '2026-11-19T13:00:00.000Z',
        time: 'Thu 8:00 AM',
      },
    ])
    // A Date works as `now` too.
    assert.deepEqual(
      shown(pauseChoices([30], new Date(NOW), undefined, 'en')),
      shown(pauseChoices([30], NOW, undefined, 'en'))
    )
  })

  // Fails if a pause that ends on another day shows a bare time that reads as today.
  test('a pause that ends on another day shows its weekday', ({ assert }) => {
    // Wednesday 23:00 in New York: two hours ends on Thursday.
    const late = Date.parse('2026-11-19T04:00:00Z')
    const [choice] = pauseChoices([120], late, undefined, 'en')
    assert.equal(choice.until.toISOString(), '2026-11-19T06:00:00.000Z')
    assert.equal(plain(choice.time), 'Thu 1:00 AM')
  })

  // Fails if a preset that is not a positive number of minutes shows, or a repeated one twice.
  test('leaves out presets that are not a positive number of minutes, and repeats', ({
    assert,
  }) => {
    const choices = pauseChoices(
      [0, -15, Number.NaN, 90, 90, 'tomorrow', 'tomorrow'],
      NOW,
      undefined,
      'en'
    )
    assert.deepEqual(
      choices.map((choice) => choice.label),
      ['For 90 minutes', 'Until tomorrow']
    )
  })

  // Fails if labels, the minutes for plurals, or the locale do not reach the names.
  test('labels in place of the translations, with the minutes and the locale', ({ assert }) => {
    const labels = {
      pauseFor: ({ minutes }: Record<string, unknown>) => `${minutes} min`,
      pauseTomorrow: 'Amanhã',
    }
    assert.deepEqual(
      pauseChoices([45, 180, 'tomorrow'], NOW, labels, 'en').map((choice) => choice.label),
      ['45 min', '180 min', 'Amanhã']
    )
    const pt = pauseChoices([30, 60], NOW, { pauseFor: 'Por {duration}' }, 'pt-BR')
    assert.deepEqual(
      pt.map((choice) => [choice.label, plain(choice.time)]),
      [
        ['Por 30 minutos', '10:30'],
        ['Por 1 hora', '11:00'],
      ]
    )
  })

  // Fails if the paused line does not name the end as the snooze times do.
  test('the paused line: the end today, on another day, and weeks ahead', ({ assert }) => {
    const line = (until: string, labels?: Parameters<typeof pausedLine>[2], locale = 'en') =>
      plain(pausedLine(until, NOW, labels, locale))
    assert.equal(line('2026-11-18T15:30:00Z'), 'Notifications paused until 10:30 AM')
    assert.equal(line('2026-11-19T13:00:00Z'), 'Notifications paused until Thu 8:00 AM')
    assert.equal(line('2026-12-24T13:00:00Z'), 'Notifications paused until Thu, Dec 24, 8:00 AM')
    assert.equal(
      line('2026-11-18T15:30:00Z', { pausedUntil: 'Pausado até {time}' }, 'pt-BR'),
      'Pausado até 10:30'
    )
    assert.equal(
      plain(pausedLine(new Date('2026-11-18T15:30:00Z'), new Date(NOW), undefined, 'en')),
      'Notifications paused until 10:30 AM'
    )
  })

  const menuState = (
    allowedActions: string[],
    pauseOptions: { presets: Array<number | 'tomorrow'> } | null
  ) => ({ allowedActions, pauseOptions })

  // Fails if the menu needs archiving to exist, or exists with nothing in it.
  test('the "More actions" menu exists while archive all or pausing is offered', ({ assert }) => {
    const all = { filter: 'all' as const }
    assert.isNull(headerMenu(menuState(['read'], null), all, NOW))
    assert.deepEqual(headerMenu(menuState(['archive'], null), all, NOW), {
      archiveAll: true,
      pause: null,
    })

    const paused = headerMenu(
      menuState(['read'], { presets: [30, 'tomorrow'] }),
      all,
      NOW,
      undefined,
      'en'
    )
    assert.isFalse(paused?.archiveAll)
    assert.equal(paused?.pause?.label, 'Pause notifications')
    assert.deepEqual(
      paused?.pause?.choices.map((choice) => choice.key),
      ['30', 'tomorrow']
    )

    // In the Unread list, "Archive all" leaves, the pause stays.
    const unread = headerMenu(menuState(['archive'], { presets: [30] }), { filter: 'unread' }, NOW)
    assert.isFalse(unread?.archiveAll)
    assert.lengthOf(unread?.pause?.choices ?? [], 1)
  })

  // Fails if pausing without a usable preset leaves an empty group, or a menu with nothing.
  test('pausing without a usable preset is no pause group', ({ assert }) => {
    assert.isNull(headerMenu(menuState([], { presets: [] }), { filter: 'all' }, NOW))
    assert.isNull(headerMenu(menuState([], { presets: [0] }), { filter: 'all' }, NOW))
  })

  // Fails if the group's name ignores its label.
  test('the pause group takes its label', ({ assert }) => {
    const menu = headerMenu(menuState([], { presets: [30] }), { filter: 'all' }, NOW, {
      pause: 'Pausar',
    })
    assert.equal(menu?.pause?.label, 'Pausar')
  })
})

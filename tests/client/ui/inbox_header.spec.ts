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
  listScope,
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

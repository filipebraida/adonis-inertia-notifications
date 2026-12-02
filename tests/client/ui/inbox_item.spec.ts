// Adapted from inertiaui/notifications (js/inbox.test.ts, js/notificationCenter.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import {
  absoluteTime,
  groupItems,
  initials,
  itemControls,
  relativeTime,
  runItemControl,
} from '../../../src/client/ui/inbox_item.ts'
import type { InboxItem } from '../../../src/wire.ts'
import { item as fixture } from '../inbox_setup.ts'

const item = (id: string, createdAt: string, over: Partial<InboxItem> = {}): InboxItem =>
  fixture(id, { group: null, createdAt, ...over })

test.group('inbox item helpers', () => {
  test('groups items by key at the place of the newest one', ({ assert }) => {
    const thread = [
      item('a', '2026-11-15T10:00:00Z', { group: 'issue:7' }),
      item('c', '2026-11-15T08:00:00Z', { group: 'issue:7' }),
    ]
    const groups = groupItems([
      thread[0],
      item('b', '2026-11-15T09:00:00Z'),
      thread[1],
      item('d', '2026-11-15T07:00:00Z', { group: 'issue:8' }),
      item('e', '2026-11-15T06:00:00Z'),
    ])
    assert.deepEqual(
      groups.map(({ key, item: first, others }) => [key, first.id, others.map((o) => o.id)]),
      [
        ['group:issue:7', 'a', ['c']],
        ['b', 'b', []],
        ['group:issue:8', 'd', []],
        ['e', 'e', []],
      ]
    )
    // A thread keeps its key when its newest item leaves, and when a newer one arrives.
    assert.deepEqual(
      groupItems([thread[1]]).map(({ key, item: first }) => [key, first.id]),
      [['group:issue:7', 'c']]
    )
    assert.deepEqual(
      groupItems([item('z', '2026-11-15T11:00:00Z', { group: 'issue:7' }), ...thread]).map(
        ({ key, item: first }) => [key, first.id]
      ),
      [['group:issue:7', 'z']]
    )
    // Without grouping, every item stays alone under its id.
    assert.deepEqual(
      groupItems(thread, false).map(({ key, item: first, others }) => [
        key,
        first.id,
        others.length,
      ]),
      [
        ['a', 'a', 0],
        ['c', 'c', 0],
      ]
    )
  })

  test('formats relative times, with the just-now text under a minute', ({ assert }) => {
    const now = Date.parse('2026-11-15T12:00:00Z')
    assert.equal(relativeTime('2026-11-15T11:59:40Z', now, 'en', 'Just now'), 'Just now')
    assert.equal(relativeTime('2026-11-15T12:00:20Z', now, 'en', 'Just now'), 'Just now')
    assert.equal(relativeTime('2026-11-15T11:55:00Z', now, 'en', 'Just now'), '5 minutes ago')
    assert.equal(relativeTime('2026-11-14T12:00:00Z', now, 'en', 'Just now'), 'yesterday')
    assert.equal(relativeTime('2026-11-01T12:00:00Z', now, 'en', 'Just now'), '2 weeks ago')
    assert.equal(relativeTime('2026-11-15T11:55:00Z', now, 'pt-BR', 'agora'), 'há 5 minutos')
    // A date the browser cannot read shows nothing rather than "NaN".
    assert.equal(relativeTime('not a date', now, 'en', 'Just now'), '')
    assert.equal(absoluteTime('not a date', 'en'), '')
    assert.include(absoluteTime('2026-11-15T12:00:00Z', 'en'), '2026')
  })

  test('a time ahead of the clock reads as just now; a bad locale falls back', ({ assert }) => {
    const now = Date.parse('2026-11-15T12:00:00Z')
    // The server's clock may run ahead of the browser's.
    assert.equal(relativeTime('2026-11-15T12:05:00Z', now, 'en', 'Just now'), 'Just now')
    assert.equal(relativeTime('2026-11-16T12:00:00Z', now, 'en', 'Just now'), 'Just now')
    // An invalid tag never throws: the default locale is used instead.
    assert.isNotEmpty(relativeTime('2026-11-15T11:55:00Z', now, 'not a locale!', 'Just now'))
    assert.include(absoluteTime('2026-11-15T12:00:00Z', 'not a locale!'), '2026')
  })

  test('shows up to two initials of an actor without an avatar', ({ assert }) => {
    assert.equal(initials('sophie  martin'), 'SM')
    assert.equal(initials('Maria Garcia Smith'), 'MG')
    assert.equal(initials('Émile'), 'É')
    assert.equal(initials('   '), '')
  })

  test('offers only the controls allowedActions names, by the state of the item', ({ assert }) => {
    const all = ['read', 'seen', 'unread', 'archive', 'unarchive', 'delete', 'complete']
    const unread = item('a', '2026-11-15T10:00:00Z', { readAt: null, archivedAt: null })
    const read = { ...unread, readAt: 'x' }
    const archived = { ...unread, archivedAt: 'x' }
    assert.deepEqual(itemControls(unread, all), { read: 'read', archive: 'archive', delete: true })
    assert.deepEqual(itemControls(read, all), {
      read: 'unread',
      archive: 'archive',
      delete: true,
    })
    assert.deepEqual(itemControls(archived, all).archive, 'unarchive')
    // Read and seen are the inbox itself; unread, archive and delete follow the config.
    assert.deepEqual(itemControls(read, ['read', 'seen']), {
      read: null,
      archive: null,
      delete: false,
    })
    assert.deepEqual(itemControls(archived, ['read', 'archive']).archive, null)
    // Names the client does not render yet (snooze, mute) are ignored.
    assert.deepEqual(itemControls(unread, ['read', 'snooze', 'mute']), {
      read: 'read',
      archive: null,
      delete: false,
    })
  })

  test('runs a control through the inbox, delete through remove()', async ({ assert }) => {
    const calls: string[] = []
    const record = (name: string) => async (id: string) => void calls.push(`${name} ${id}`)
    const api = {
      read: record('read'),
      unread: record('unread'),
      archive: record('archive'),
      unarchive: record('unarchive'),
      remove: record('remove'),
    }
    for (const control of ['read', 'unread', 'archive', 'unarchive', 'delete'] as const) {
      await runItemControl(api, control, 'a')
    }
    assert.deepEqual(calls, ['read a', 'unread a', 'archive a', 'unarchive a', 'remove a'])
  })
})

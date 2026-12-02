import { readFileSync } from 'node:fs'
import { test } from '@japa/runner'

import {
  adjustCounts,
  applyToList,
  entersView,
  restoreItem,
  transitionItem,
} from '../../src/client/core/inbox_reducers.ts'
import type { InboxItem } from '../../src/wire.ts'

const fixture: InboxItem = JSON.parse(readFileSync('tests/fixtures/inbox_item.json', 'utf8'))
const item = (id: string, over: Partial<InboxItem> = {}): InboxItem => ({
  ...fixture,
  id,
  readAt: null,
  seenAt: null,
  archivedAt: null,
  ...over,
})
const NOW = '2026-12-01T12:00:00.000Z'

test.group('Inbox reducers', () => {
  test('transitions return the same item when nothing changes', ({ assert }) => {
    const read = item('a', { readAt: 'r', seenAt: 's' })
    assert.strictEqual(transitionItem(read, 'read', NOW), read)
    assert.strictEqual(transitionItem(item('a'), 'unread', NOW).readAt, null)
    assert.strictEqual(transitionItem(read, 'seen', NOW), read)
  })

  test('read keeps existing timestamps and fills the missing ones', ({ assert }) => {
    const next = transitionItem(item('a', { seenAt: 's' }), 'read', NOW)
    assert.equal(next.readAt, NOW)
    assert.equal(next.seenAt, 's')
  })

  // The store applies a change with `applyToList` (each list) and `adjustCounts` (once,
  // over the items it changes): these exercise the two as the store calls them.
  test('archived items do not count', ({ assert }) => {
    const c = { unread: 1, unseen: 1, at: 0 }
    assert.strictEqual(adjustCounts(c, [item('a', { archivedAt: 'x' })], 'read', NOW), c)
  })

  test('no match keeps the same array', ({ assert }) => {
    const items = [item('a')]
    assert.strictEqual(
      applyToList(items, 'all', 'read', () => false, NOW),
      items
    )
    const c = { unread: 1, unseen: 1, at: 0 }
    assert.strictEqual(adjustCounts(c, [], 'read', NOW), c)
  })

  test('counts never go below zero', ({ assert }) => {
    assert.deepEqual(adjustCounts({ unread: 0, unseen: 0, at: 0 }, [item('a')], 'delete', NOW), {
      unread: 0,
      unseen: 0,
      at: 0,
    })
  })

  test('restoreItem puts an item back in id order', ({ assert }) => {
    const items = [item('c'), item('a')]
    assert.deepEqual(
      restoreItem(items, item('b')).map((i) => i.id),
      ['c', 'b', 'a']
    )
    assert.deepEqual(
      restoreItem(items, item('0')).map((i) => i.id),
      ['c', 'a', '0']
    )
  })

  test('entersView decides membership by filter and category', ({ assert }) => {
    const all = { filter: 'all' as const, category: null }
    assert.isTrue(entersView(item('a'), all))
    assert.isFalse(entersView(item('a', { archivedAt: 'x' }), all))
    assert.isTrue(
      entersView(item('a', { archivedAt: 'x' }), { filter: 'archived', category: null })
    )
    assert.isFalse(entersView(item('a', { readAt: 'x' }), { filter: 'unread', category: null }))
    assert.isTrue(entersView(item('a'), { filter: 'all', category: 'billing' }))
    assert.isFalse(entersView(item('a'), { filter: 'all', category: 'security' }))
  })

  test('adjustCounts moves the category map along with unread', ({ assert }) => {
    const c = {
      unread: 2,
      unseen: 2,
      at: 4,
      categories: { billing: 2, security: 0 },
      tabs: { x: 1 },
    }
    const out = adjustCounts(c, [item('a'), item('b', { readAt: 'r', seenAt: 's' })], 'read', NOW)
    assert.deepEqual(out, {
      unread: 1,
      unseen: 1,
      at: 4,
      categories: { billing: 1, security: 0 },
      tabs: { x: 1 },
    })
    assert.strictEqual(adjustCounts(c, [], 'read', NOW), c)
  })
})

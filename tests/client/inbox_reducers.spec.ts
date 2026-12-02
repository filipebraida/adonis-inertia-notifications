import { readFileSync } from 'node:fs'
import { test } from '@japa/runner'

import {
  adjustCounts,
  applyChange,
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

  test('archived items do not count', ({ assert }) => {
    const state = {
      items: [item('a', { archivedAt: 'x' })],
      counts: { unread: 1, unseen: 1, at: 0 },
      filter: 'archived' as const,
    }
    const out = applyChange(state, 'read', () => true, NOW)
    assert.strictEqual(out.counts, state.counts)
  })

  test('no match keeps the same arrays', ({ assert }) => {
    const state = {
      items: [item('a')],
      counts: { unread: 1, unseen: 1, at: 0 },
      filter: 'all' as const,
    }
    const out = applyChange(state, 'read', () => false, NOW)
    assert.strictEqual(out.items, state.items)
    assert.strictEqual(out.counts, state.counts)
  })

  test('counts never go below zero', ({ assert }) => {
    const state = {
      items: [item('a')],
      counts: { unread: 0, unseen: 0, at: 0 },
      filter: 'all' as const,
    }
    assert.deepEqual(applyChange(state, 'delete', () => true, NOW).counts, {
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

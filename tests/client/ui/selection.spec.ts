import { test } from '@japa/runner'

import {
  pruneSelection,
  replacedSelection,
  selectionScopeKey,
  toggledSelection,
} from '../../../src/client/ui/selection.ts'

const scope = (filter: string, tab: string | null = null, category: string | null = null) =>
  selectionScopeKey({ filter, tab, category })

test.group('selectionScopeKey', () => {
  test('one key per filter, tab and category', ({ assert }) => {
    assert.equal(scope('all'), scope('all'))
    assert.notEqual(scope('all'), scope('unread'))
    assert.notEqual(scope('all', 't'), scope('all'))
    assert.notEqual(scope('all', null, 'c'), scope('all'))
    assert.notEqual(scope('all', 'c', null), scope('all', null, 'c'))
  })
})

test.group('pruneSelection', () => {
  const listed = new Set(['a', 'b', 'c'])

  test('the same object when nothing changes', ({ assert }) => {
    const held = { key: scope('all'), ids: ['a', 'b'] }
    assert.strictEqual(pruneSelection(held, scope('all'), listed, true), held)
    const empty = { key: scope('all'), ids: [] }
    assert.strictEqual(pruneSelection(empty, scope('all'), listed, true), empty)
    assert.strictEqual(pruneSelection(empty, scope('all'), listed, false), empty)
  })

  test('an item that left the list leaves the selection', ({ assert }) => {
    const held = { key: scope('all'), ids: ['a', 'x', 'c'] }
    assert.deepEqual(pruneSelection(held, scope('all'), listed, true), {
      key: scope('all'),
      ids: ['a', 'c'],
    })
  })

  test('a scope change empties it under the new key', ({ assert }) => {
    const held = { key: scope('all'), ids: ['a'] }
    assert.deepEqual(pruneSelection(held, scope('unread'), listed, true), {
      key: scope('unread'),
      ids: [],
    })
    const empty = { key: scope('all'), ids: [] }
    assert.deepEqual(pruneSelection(empty, scope('unread'), listed, true), {
      key: scope('unread'),
      ids: [],
    })
  })

  test('selectable: false empties it', ({ assert }) => {
    const held = { key: scope('all'), ids: ['a'] }
    assert.deepEqual(pruneSelection(held, scope('all'), listed, false), {
      key: scope('all'),
      ids: [],
    })
  })
})

test.group('toggledSelection and replacedSelection', () => {
  const listed = new Set(['a', 'b', 'c'])

  test('a checked item moves to the end, an unchecked one leaves', ({ assert }) => {
    assert.deepEqual(toggledSelection(['a', 'b'], 'a', true, listed, true), ['b', 'a'])
    assert.deepEqual(toggledSelection(['a', 'b'], 'c', true, listed, true), ['a', 'b', 'c'])
    assert.deepEqual(toggledSelection(['a', 'b'], 'a', false, listed, true), ['b'])
  })

  test('only listed ids, nothing when not selectable', ({ assert }) => {
    assert.deepEqual(toggledSelection(['a', 'x'], 'b', true, listed, true), ['a', 'b'])
    assert.deepEqual(toggledSelection(['a'], 'b', true, listed, false), [])
    assert.deepEqual(replacedSelection(['c', 'x', 'a', 'c'], listed, true), ['c', 'a'])
    assert.deepEqual(replacedSelection(new Set(['a']), listed, false), [])
  })
})

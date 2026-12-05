import { test } from '@japa/runner'

import {
  clearedSelection,
  pruneSelection,
  replacedSelection,
  selectionScopeKey,
  toggledHeldSelection,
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

  test('an emptied selection is its own array: changing one leaves the others alone', ({
    assert,
  }) => {
    const a = pruneSelection({ key: scope('all'), ids: ['a'] }, scope('unread'), listed, true)
    const b = pruneSelection({ key: scope('all'), ids: ['b'] }, scope('unread'), listed, true)
    assert.notStrictEqual(a.ids, b.ids)
    ;(a.ids as string[]).push('a')
    assert.deepEqual(b.ids, [])
    assert.deepEqual(
      pruneSelection({ key: scope('all'), ids: ['c'] }, scope('unread'), listed, true).ids,
      []
    )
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

test.group('toggledHeldSelection and clearedSelection', () => {
  const listed = new Set(['a', 'b', 'c'])

  test('a toggle builds on the held ids of the same list', ({ assert }) => {
    const held = { key: scope('all'), ids: ['a'] }
    assert.deepEqual(toggledHeldSelection(held, scope('all'), 'b', true, listed, true), {
      key: scope('all'),
      ids: ['a', 'b'],
    })
  })

  test('a toggle after a scope change starts from nothing, under the new key', ({ assert }) => {
    const held = { key: scope('all'), ids: ['a'] }
    assert.deepEqual(toggledHeldSelection(held, scope('unread'), 'b', true, listed, true), {
      key: scope('unread'),
      ids: ['b'],
    })
  })

  test('cleared: nothing selected, under the given key, a new array each time', ({ assert }) => {
    const a = clearedSelection(scope('all'))
    assert.deepEqual(a, { key: scope('all'), ids: [] })
    assert.notStrictEqual(clearedSelection(scope('all')).ids, a.ids)
  })
})

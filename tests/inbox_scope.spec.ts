import { test } from '@japa/runner'

import { askedScope, MAX_CATEGORY, resolveScope } from '../src/inbox_scope.ts'

test.group('inbox scope', () => {
  test('a category past the list route’s bound reads as none, on both sides', ({ assert }) => {
    const offered = { tabs: [], categories: [], archive: true, snooze: true }
    const long = 'x'.repeat(MAX_CATEGORY + 1)
    assert.isNull(askedScope({ category: long }).category)
    assert.equal(askedScope({ category: 'x'.repeat(MAX_CATEGORY) }).category?.length, MAX_CATEGORY)
    assert.isNull(resolveScope(offered, { category: long }).category)
    // The bound applies to the trimmed value, as the route's validator does.
    assert.equal(
      askedScope({ category: ` ${'x'.repeat(MAX_CATEGORY)} ` }).category?.length,
      MAX_CATEGORY
    )
  })

  test('a repeated key reads as its first value; anything else as none', ({ assert }) => {
    assert.deepEqual(
      askedScope({ filter: ['unread', 'archived'], tab: ['a', 'b'], category: [] }),
      {
        filter: 'unread',
        tab: 'a',
        category: null,
      }
    )
    assert.deepEqual(askedScope({ filter: 3, tab: {}, category: '' }), {
      filter: 'all',
      tab: null,
      category: null,
    })
  })
})

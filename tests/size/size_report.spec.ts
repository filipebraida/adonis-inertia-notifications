import { test } from '@japa/runner'

import { compare } from '../../bin/size.ts'

const current = { total: 26000, byDependency: { 'tailwind-merge': 9500, 'lib': 16500 } }
const baseline = { total: 24000, byDependency: { 'tailwind-merge': 8000, 'lib': 16000 } }

test.group('size report', () => {
  test('fails above the limit and shows the growth per dependency', ({ assert }) => {
    const result = compare(current, baseline, { limit: 25600 })
    assert.isFalse(result.ok)
    assert.include(result.report, 'tailwind-merge  +1.5 KB')
    assert.include(result.report, 'lib  +0.5 KB')
  })

  test('passes below the limit', ({ assert }) => {
    assert.isTrue(compare(current, baseline, { limit: 30000 }).ok)
  })
})

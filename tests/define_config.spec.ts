import { test } from '@japa/runner'
import { defineConfig } from '../src/define_config.js'

test.group('defineConfig', () => {
  test('returns the defaults', ({ assert }) => {
    assert.deepEqual(defineConfig({}), {
      table: 'inbox_notifications',
      notifiableType: 'users',
      routePrefix: '/_notifications',
      sharedProp: 'inbox',
      flashKey: 'notifications',
      perPage: 20,
      maxPerPage: 100,
      pruneAfterDays: 90,
      actions: { unread: true, archive: true, delete: true, complete: true },
      realtime: 'auto',
      translate: true,
      categories: {},
      categoryFilter: false,
      tabs: [],
      selectable: true,
    })
  })

  test('keeps other defaults when overriding some values', ({ assert }) => {
    const config = defineConfig({ perPage: 50, actions: { delete: false } })
    assert.equal(config.perPage, 50)
    assert.equal(config.maxPerPage, 100)
    assert.deepEqual(config.actions, { unread: true, archive: true, delete: false, complete: true })
  })

  test('throws when perPage is greater than maxPerPage', ({ assert }) => {
    assert.throws(() => defineConfig({ perPage: 200 }), /perPage/)
    try {
      defineConfig({ perPage: 200 })
    } catch (error) {
      assert.equal((error as { code: string }).code, 'E_INBOX_INVALID_CONFIG')
    }
  })

  test('keeps categories, tabs, categoryFilter and selectable as given', ({ assert }) => {
    const config = defineConfig({
      categories: { billing: { label: 'Billing' }, security: { label: 'inbox.security' } },
      categoryFilter: true,
      tabs: [
        { key: 'production', label: 'Production', category: 'billing', meta: { env: 'prod' } },
        { key: 'alerts', label: 'Alerts', category: ['billing', 'security'] },
      ],
      selectable: false,
    })
    assert.deepEqual(Object.keys(config.categories), ['billing', 'security'])
    assert.isTrue(config.categoryFilter)
    assert.deepEqual(
      config.tabs.map((tab) => tab.key),
      ['production', 'alerts']
    )
    assert.isFalse(config.selectable)
  })

  test('rejects category keys that do not match the key pattern', ({ assert }) => {
    for (const key of ['bad key', "o'neil", '1st', 'a.b', '']) {
      assert.throws(
        () => defineConfig({ categories: { [key]: { label: 'X' } } }),
        /category/,
        `"${key}" should be rejected`
      )
    }
    // Letters first, then letters, digits, dashes and underscores.
    assert.doesNotThrow(() => defineConfig({ categories: { 'team_chat-2': { label: 'X' } } }))
  })

  test('rejects a category without a label', ({ assert }) => {
    assert.throws(() => defineConfig({ categories: { billing: { label: '' } } }), /label/)
    assert.throws(() => defineConfig({ categories: { billing: {} as any } }), /label/)
  })

  test('rejects invalid, duplicate and reserved tab keys', ({ assert }) => {
    assert.throws(
      () => defineConfig({ tabs: [{ key: 'bad key', label: 'X', category: 'a' }] }),
      /tab/
    )
    assert.throws(
      () =>
        defineConfig({
          tabs: [
            { key: 'prod', label: 'A', category: 'a' },
            { key: 'prod', label: 'B', category: 'a' },
          ],
        }),
      /duplicate|more than once/i
    )
    for (const key of ['all', 'unread', 'archived', 'snoozed']) {
      assert.throws(
        () => defineConfig({ tabs: [{ key, label: 'X', category: 'a' }] }),
        /built-in/,
        key
      )
    }
    assert.throws(
      () => defineConfig({ tabs: [{ key: 'prod', label: '', category: 'a' }] }),
      /label/
    )
  })

  test('rejects a tab whose category is not configured', ({ assert }) => {
    const categories = { billing: { label: 'Billing' } }
    assert.throws(
      () => defineConfig({ categories, tabs: [{ key: 'x', label: 'X', category: 'nope' }] }),
      /nope/
    )
    assert.throws(
      () =>
        defineConfig({
          categories,
          tabs: [{ key: 'x', label: 'X', category: ['billing', 'nope'] }],
        }),
      /nope/
    )
    assert.throws(
      () => defineConfig({ categories, tabs: [{ key: 'x', label: 'X', category: [] }] }),
      /category/
    )
    // Without configured categories a tab may name any stored category.
    assert.doesNotThrow(() => defineConfig({ tabs: [{ key: 'x', label: 'X', category: 'any' }] }))
  })

  test('rejects meta keys outside the strict pattern and non-scalar values', ({ assert }) => {
    for (const key of ['a.b', "x')", 'a b', '$', 'a-b', '']) {
      assert.throws(
        () => defineConfig({ tabs: [{ key: 't', label: 'T', meta: { [key]: 'v' } }] }),
        /meta/,
        `"${key}" should be rejected`
      )
    }
    for (const value of [null, { a: 1 }, [1], Number.NaN, Number.POSITIVE_INFINITY, undefined]) {
      assert.throws(
        () => defineConfig({ tabs: [{ key: 't', label: 'T', meta: { env: value as any } }] }),
        /meta/
      )
    }
    assert.doesNotThrow(() =>
      defineConfig({ tabs: [{ key: 't', label: 'T', meta: { env: 'prod', n: 2, ok: true } }] })
    )
  })

  test('collects every problem with the invalid-config code', ({ assert }) => {
    try {
      defineConfig({ tabs: [{ key: 'all', label: 'X', category: 'a' }] })
      assert.fail('should throw')
    } catch (error) {
      assert.equal((error as { code: string }).code, 'E_INBOX_INVALID_CONFIG')
    }
  })

  test('reports a tab entry that is not an object instead of crashing', ({ assert }) => {
    for (const entry of [null, 'prod', 3]) {
      assert.throws(() => defineConfig({ tabs: [entry as any] }), /tab #1 must be an object/)
    }
  })

  test('rejects a tab with neither category nor meta', ({ assert }) => {
    assert.throws(
      () => defineConfig({ tabs: [{ key: 'everything', label: 'X' }] }),
      /matches everything/
    )
    assert.throws(
      () => defineConfig({ tabs: [{ key: 'everything', label: 'X', meta: {} }] }),
      /matches everything/
    )
  })
})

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
})

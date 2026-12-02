// Adapted from inertiaui/notifications (js/iconResolver.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import { icons } from '../../../src/client/ui/icons.ts'
import { customIcon, resolveIcon, setIconResolver } from '../../../src/client/ui/icon_resolver.ts'

test.group('icon resolver', (group) => {
  group.each.teardown(() => setIconResolver(null))

  test('falls back to the built-in icon without a resolver', ({ assert }) => {
    assert.equal(resolveIcon('success', 'toast'), icons.success)
    assert.isNull(resolveIcon('unheard-of', 'toast'))
    assert.isUndefined(customIcon('success', 'toast'))
  })

  test('asks the resolver with the name and the context, and falls back for names it leaves out', ({
    assert,
  }) => {
    const calls: Array<[string, string]> = []
    setIconResolver((icon, context) => {
      calls.push([icon, context])
      return icon === 'success' ? 'CheckIcon' : undefined
    })
    assert.equal(resolveIcon('success', 'toast'), 'CheckIcon')
    assert.equal(resolveIcon('error', 'toast'), icons.error)
    assert.equal(customIcon('success', 'toast'), 'CheckIcon')
    assert.isUndefined(customIcon('error', 'toast'))
    assert.deepEqual(calls[0], ['success', 'toast'])

    setIconResolver(() => null)
    assert.isUndefined(customIcon('success', 'toast'))
  })

  test('lets the resolver prop replace the global one, and the icons prop win over both', ({
    assert,
  }) => {
    setIconResolver(() => 'Global')
    assert.equal(customIcon('success', 'toast'), 'Global')
    assert.equal(
      customIcon('success', 'toast', {}, (name) => (name === 'success' ? 'Local' : null)),
      'Local'
    )
    assert.isUndefined(customIcon('error', 'toast', {}, () => null))
    assert.equal(
      customIcon('success', 'toast', { success: 'Prop' }, () => 'Local'),
      'Prop'
    )
  })

  test('keeps the built-in icon when the resolver answers false', ({ assert }) => {
    setIconResolver(() => false)
    assert.equal(resolveIcon('success', 'toast'), icons.success)
  })

  test('ignores names that an icons prop only inherits, such as constructor', ({ assert }) => {
    assert.isUndefined(customIcon('constructor', 'toast', {}))
    assert.isNull(resolveIcon('constructor', 'toast'))
  })
})

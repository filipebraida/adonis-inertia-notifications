import { test } from '@japa/runner'

import { intlFor } from '../../../src/client/ui/locale.js'
import { weekdayName } from '../../../src/client/ui/notification_hours.js'

test.group('intlFor', () => {
  test('reads pt_BR as pt-BR', ({ assert }) => {
    const format = intlFor('pt_BR', (tag) => new Intl.NumberFormat(tag))
    assert.equal(format.resolvedOptions().locale, 'pt-BR')
  })

  test('a tag Intl rejects takes the default locale', ({ assert }) => {
    const format = intlFor('not a tag', (tag) => new Intl.NumberFormat(tag))
    assert.equal(format.resolvedOptions().locale, new Intl.NumberFormat().resolvedOptions().locale)
  })

  test('a weekday name does not throw on a tag Intl rejects', ({ assert }) => {
    assert.equal(weekdayName('monday', 'pt_BR'), 'segunda-feira')
    assert.isString(weekdayName('monday', 'not a tag'))
  })
})

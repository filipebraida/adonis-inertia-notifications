import { test } from '@japa/runner'

import { interpolate, translate, translatorOf } from '../src/i18n.js'

test.group('i18n helpers', () => {
  test('translatorOf reads ctx.i18n loosely', ({ assert }) => {
    const i18n = {
      hasMessage: () => false,
      formatMessage: () => '',
      formatRawMessage: (msg: string) => msg,
    }
    assert.strictEqual(translatorOf({ i18n } as any), i18n)
    assert.isNull(translatorOf({} as any))
  })

  test('translate falls back to interpolation without a translator', ({ assert }) => {
    assert.equal(translate('Hi {name}', { name: 'Ana' }, null), 'Hi Ana')
    assert.equal(interpolate('Hi {toString}', {}), 'Hi {toString}')
  })
})

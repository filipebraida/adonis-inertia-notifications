import { test } from '@japa/runner'

import { DEFAULT_TRANSLATIONS } from '../../../src/client/ui/translations/all.ts'
import { ptBR } from '../../../src/client/ui/translations/pt_br.ts'
import { resetTranslations, setTranslations, trans } from '../../../src/client/ui/translations.ts'

const placeholders = (text: string) => [...new Set(text.match(/\{\w+\}/g) ?? [])].sort()

test.group('pt-BR translations', (group) => {
  group.each.teardown(() => resetTranslations())

  test('has every built-in key and no other', ({ assert }) => {
    assert.deepEqual(Object.keys(ptBR).sort(), Object.keys(DEFAULT_TRANSLATIONS).sort())
  })

  test('each text takes the same values as the English one', ({ assert }) => {
    for (const [key, english] of Object.entries(DEFAULT_TRANSLATIONS)) {
      const value = ptBR[key as keyof typeof ptBR]
      const forms = typeof value === 'string' ? [value] : Object.values(value)
      for (const form of forms) {
        assert.isString(form, key)
        assert.deepEqual(placeholders(form as string), placeholders(english), key)
        if (english !== '') assert.notEqual(form, '', key)
      }
    }
  })

  test('picks the Portuguese plural form', ({ assert }) => {
    setTranslations(ptBR, { locale: 'pt-BR' })
    assert.equal(trans('inbox_selected', { count: 1 }), '1 selecionada')
    assert.equal(trans('inbox_selected', { count: 3 }), '3 selecionadas')
    assert.equal(trans('inbox_bell_new', { count: '99+', number: 120 }), 'Notificações, 99+ novas')
    assert.equal(trans('inbox_title'), 'Notificações')
  })
})

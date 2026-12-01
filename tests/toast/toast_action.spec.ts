import { test } from '@japa/runner'

import { ToastAction } from '../../src/toast/toast_action.js'

test.group('ToastAction', () => {
  test('defaults', ({ assert }) => {
    assert.deepEqual(ToastAction.make('Ver').toJSON(), {
      label: 'Ver',
      url: null,
      method: 'get',
      data: null,
      external: false,
      newTab: false,
      event: null,
      payload: null,
      preserveScroll: null,
      preserveState: null,
      only: null,
      keepOpen: false,
      altText: null,
      result: null,
    })
  })

  test('visit options, keepOpen, altText and result', ({ assert }) => {
    const json = ToastAction.make('Undo')
      .post('/undo')
      .preserveScroll()
      .preserveState()
      .only(['items', 'counts'])
      .keepOpen()
      .altText('Undo from the Trash page')
      .result('Undone')
      .toJSON()
    assert.containsSubset(json, {
      preserveScroll: true,
      preserveState: true,
      only: ['items', 'counts'],
      keepOpen: true,
      altText: 'Undo from the Trash page',
      result: 'Undone',
    })

    const off = ToastAction.make('a')
      .preserveScroll()
      .preserveScroll(false)
      .preserveState(false)
      .keepOpen(false)
      .altText(null)
      .result(null)
      .toJSON()
    // An explicit false is kept apart from "not set" (null), so the client
    // can tell an override from its per-method default.
    assert.isFalse(off.preserveScroll)
    assert.isFalse(off.preserveState)
    assert.isFalse(off.keepOpen)
    assert.isNull(off.altText)
    assert.isNull(off.result)
  })

  test('only() copies the list it is given', ({ assert }) => {
    const keys = ['a']
    const action = ToastAction.make('a').only(keys)
    keys.push('b')
    assert.deepEqual(action.toJSON().only, ['a'])
  })

  test('post with data', ({ assert }) => {
    assert.containsSubset(ToastAction.make('Ver').post('/x', { a: 1 }).toJSON(), {
      method: 'post',
      url: '/x',
      data: { a: 1 },
    })
  })

  test('put, patch, delete', ({ assert }) => {
    assert.equal(ToastAction.make('a').put('/x').toJSON().method, 'put')
    assert.equal(ToastAction.make('a').patch('/x').toJSON().method, 'patch')
    assert.equal(ToastAction.make('a').delete('/x').toJSON().method, 'delete')
  })

  test('url resets method to get', ({ assert }) => {
    const json = ToastAction.make('a').post('/x').url('/y').toJSON()
    assert.equal(json.method, 'get')
    assert.equal(json.url, '/y')
  })

  test('external and new tab', ({ assert }) => {
    const json = ToastAction.make('a').url('/x').external().openUrlInNewTab().toJSON()
    assert.isTrue(json.external)
    assert.isTrue(json.newTab)
  })

  test('event', ({ assert }) => {
    const json = ToastAction.make('a').event('undo', { id: 1 }).toJSON()
    assert.equal(json.event, 'undo')
    assert.deepEqual(json.payload, { id: 1 })
    assert.isNull(json.url)
    assert.isNull(ToastAction.make('a').event('x').toJSON().payload)
  })

  test('texts take placeholder values and are translated by serialize()', ({ assert }) => {
    const action = ToastAction.make('actions.view', { n: 2 })
      .url('/x')
      .altText('Open {page}', { page: 'Invoices' })
      .result('actions.done', { by: 'Ana' })
    // Without a translator the placeholders are interpolated.
    assert.containsSubset(action.toJSON(), {
      label: 'actions.view',
      altText: 'Open Invoices',
      result: 'actions.done',
    })
    const messages: Record<string, string> = {
      'actions.view': 'Ver {n}',
      'actions.done': 'Feito por {by}',
    }
    const fill = (text: string, values?: object) =>
      text.replace(/\{(\w+)\}/g, (_, n: string) => String((values as any)?.[n]))
    const json = action.serialize({
      hasMessage: (key) => Object.hasOwn(messages, key),
      formatMessage: (key, values) => fill(messages[key], values),
      formatRawMessage: fill,
    })
    assert.equal(json.label, 'Ver 2')
    assert.equal(json.altText, 'Open Invoices')
    assert.equal(json.result, 'Feito por Ana')
    assert.notProperty(json, 'values')
  })

  test('toStored() keeps the raw texts and their values for the inbox', ({ assert }) => {
    const stored = ToastAction.make('actions.view', { n: 2 })
      .url('/x')
      .altText('Open {page}', { page: 'Invoices' })
      .toStored()
    assert.equal(stored.label, 'actions.view')
    assert.equal(stored.altText, 'Open {page}')
    assert.isNull(stored.result)
    assert.deepEqual(stored.values, {
      label: { n: 2 },
      altText: { page: 'Invoices' },
      result: {},
    })
  })

  test('altText(null) and result(null) clear their values too', ({ assert }) => {
    const stored = ToastAction.make('a').altText('x {a}', { a: 1 }).altText(null).toStored()
    assert.isNull(stored.altText)
    assert.deepEqual(stored.values?.altText, {})
  })
})

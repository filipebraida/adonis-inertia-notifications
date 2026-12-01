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
      preserveScroll: false,
      preserveState: false,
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
})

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
    })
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

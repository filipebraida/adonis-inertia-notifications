import { readFileSync } from 'node:fs'
import { test } from '@japa/runner'

import { Toast } from '../../src/toast/toast.js'
import { ToastQueue } from '../../src/toast/toast_queue.js'
import { ToastAction } from '../../src/toast/toast_action.js'

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

const UNSAFE = [
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  'data:text/html,x',
  '//evil.com',
  '\\\\evil.com',
  '/\\evil.com',
  '/a\nb',
  'invoices/1',
]
const SAFE = ['/x', 'https://x.y']

const fixture = JSON.parse(readFileSync(new URL('../fixtures/toast.json', import.meta.url), 'utf8'))

test.group('Toast', () => {
  test('serializes to the fixture shape', ({ assert }) => {
    const { id, ...rest } = Toast.success('Salvo').description('ok').toJSON()
    const expected = { ...fixture }
    delete expected.id
    assert.match(id, UUID_V7)
    assert.deepEqual(rest, expected)
  })

  test('persistent() clears the duration', ({ assert }) => {
    assert.isNull(Toast.info('x').persistent().toJSON().duration)
    assert.equal(Toast.info('x').duration(1000).toJSON().duration, 1000)
  })

  test('make defaults to info, typed factories, id and actions', ({ assert }) => {
    assert.equal(Toast.make('x').toJSON().type, 'info')
    assert.equal(Toast.make('x', 'error').toJSON().type, 'error')
    assert.equal(Toast.warning('x').toJSON().type, 'warning')
    assert.equal(Toast.error('x').toJSON().type, 'error')
    assert.equal(Toast.info('x').id('fixed').toJSON().id, 'fixed')
    assert.notEqual(Toast.info('x').toJSON().id, Toast.info('x').toJSON().id)
    const json = Toast.info('x').action(ToastAction.make('Ver').url('/a')).toJSON()
    assert.deepEqual(json.actions, [ToastAction.make('Ver').url('/a').toJSON()])
  })
})

test.group('ToastQueue', () => {
  test('queues, drains in order and empties', ({ assert }) => {
    const queue = new ToastQueue()
    assert.isTrue(queue.isEmpty())
    queue.success('A', { description: 'd' })
    queue.info('B')
    queue.warning('C')
    queue.error('D').persistent()
    queue.push(Toast.make('E'))
    assert.isFalse(queue.isEmpty())

    const drained = queue.drain()
    assert.deepEqual(
      drained.map((t) => [t.title, t.type]),
      [
        ['A', 'success'],
        ['B', 'info'],
        ['C', 'warning'],
        ['D', 'error'],
        ['E', 'info'],
      ]
    )
    assert.equal(drained[0].description, 'd')
    assert.isNull(drained[3].duration)
    assert.isTrue(queue.isEmpty())
    assert.deepEqual(queue.drain(), [])
  })
})

test.group('Toast | urls', () => {
  test('unsafe action urls become null in the toast JSON', ({ assert }) => {
    for (const url of UNSAFE) {
      const json = Toast.info('x').action(ToastAction.make('Go').url(url)).toJSON()
      assert.isNull(json.actions[0].url, url)
      assert.isNull(ToastAction.make('Go').post(url).toJSON().url, url)
    }
    for (const url of SAFE) {
      const json = Toast.info('x').action(ToastAction.make('Go').url(url)).toJSON()
      assert.equal(json.actions[0].url, url)
    }
  })
})

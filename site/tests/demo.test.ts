import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createDemo } from '../demo/client.ts'

const API = '/_notifications'

function setup() {
  const demo = createDemo()
  const messages: any[] = []
  demo.adapter.subscribe('demo', (message) => messages.push(message))
  const call = async (method: 'get' | 'post' | 'delete', path: string, data?: any) =>
    (await demo.bindings.request(method, API + path, data)) as { status: number; data: any }
  const list = async (query = '') => (await call('get', query)).data.items as any[]
  return { demo, messages, call, list }
}

test('send() delivers an arrival on top of the list, with a higher count', async () => {
  const { demo, messages, list } = setup()
  const before = await list()
  demo.send()
  demo.send()
  assert.deepEqual(
    messages.map((message) => message.event),
    ['arrived', 'arrived']
  )
  assert.deepEqual(
    messages.map((message) => message.counts.unread),
    [2, 3]
  )
  const after = await list()
  assert.equal(after.length, before.length + 2)
  assert.deepEqual(
    after.slice(0, 2).map((item) => item.id),
    [messages[1].id, messages[0].id]
  )
  const ids = after.map((item) => item.id)
  assert.deepEqual(ids, ids.toSorted().reverse())
  assert.equal(after[1].title, 'Invoice 1042 was paid')
})

test('every listener gets the page', () => {
  const { demo } = setup()
  const seen: string[] = []
  demo.bindings.onPage(() => seen.push('first'))
  const off = demo.bindings.onPage(() => seen.push('second'))
  demo.start()
  off()
  demo.start()
  assert.deepEqual(seen, ['first', 'second', 'first'])
})

test('the actions change the list, and answer with the change and newer counts', async () => {
  const { call, list } = setup()
  const [first, second] = await list()
  let at = 0
  const act = async (path: string, data?: any, method: 'post' | 'delete' = 'post') => {
    const { status, data: body } = await call(method, path, data)
    assert.equal(status, 200)
    assert.ok(body.counts.at > at)
    at = body.counts.at
    return body
  }

  assert.deepEqual((await act(`/${first.id}/read`)).change, { action: 'read', ids: [first.id] })
  assert.ok((await list())[0].readAt)
  assert.equal((await act(`/${first.id}/unread`)).counts.unread, 1)
  assert.equal((await list('?filter=unread')).length, 1)

  assert.equal((await act('/seen/items', { ids: [first.id] })).counts.unseen, 0)

  await act(`/${first.id}/archive`)
  assert.deepEqual(
    (await list()).map((item) => item.id),
    [second.id]
  )
  assert.deepEqual(
    (await list('?filter=archived')).map((item) => item.id),
    [first.id]
  )
  await act(`/${first.id}/unarchive`)

  await act('/batch', { action: 'unread', ids: [first.id, second.id] })
  assert.equal((await list('?filter=unread')).length, 2)
  assert.equal((await act('/read')).counts.unread, 0)

  await act(`/${first.id}`, undefined, 'delete')
  assert.deepEqual(
    (await list()).map((item) => item.id),
    [second.id]
  )
})

test('an unknown address answers 404', async () => {
  const { call } = setup()
  assert.equal((await call('get', '/preferences/x')).status, 404)
  assert.equal((await call('get', '/missing')).status, 404)
  assert.equal((await call('post', '/missing/read')).status, 404)
  assert.equal((await call('post', '/subscriptions')).status, 404)
})

import { test } from '@japa/runner'

import { InboxHttp, InboxHttpError } from '../../src/client/core/http.ts'
import { TRANSMIT_UID_HEADER } from '../../src/wire.ts'
import { fakeBindings } from './helpers.ts'

const ID = '0190b6e2-7c1a-7b3e-9a4f-1d2c3b4a5e6f'

function setup(opts: { base?: () => string; uid?: () => string | null } = {}) {
  const bindings = fakeBindings()
  const http = new InboxHttp(bindings, {
    baseUrl: opts.base ?? (() => '/notifications'),
    uid: opts.uid ?? (() => null),
  })
  return { bindings, http }
}

test.group('InboxHttp', () => {
  test('list builds the query string and omits missing params', async ({ assert }) => {
    const { bindings, http } = setup()
    await http.list({ filter: 'unread', cursor: 'c' })
    await http.list({ category: 'billing', cursor: null, perPage: 20 })
    await http.list({})

    assert.deepEqual(
      bindings.requests.map((r) => [r.method, r.url]),
      [
        ['get', '/notifications?filter=unread&cursor=c'],
        ['get', '/notifications?category=billing&per_page=20'],
        ['get', '/notifications'],
      ]
    )
  })

  test('list returns the parsed body', async ({ assert }) => {
    const { bindings, http } = setup()
    const body = { items: [], nextCursor: null, counts: { unread: 1, unseen: 2, at: 0 } }
    bindings.respond(() => ({ status: 200, headers: {}, data: body }))
    assert.deepEqual(await http.list({}), body)
  })

  test('counts and item hit their routes', async ({ assert }) => {
    const { bindings, http } = setup()
    await http.counts()
    await http.item(ID)
    await http.item('a/b c')
    assert.deepEqual(
      bindings.requests.map((r) => [r.method, r.url]),
      [
        ['get', '/notifications/counts'],
        ['get', `/notifications/${ID}`],
        ['get', '/notifications/a%2Fb%20c'],
      ]
    )
  })

  test('act posts to /<id>/<action> with the body', async ({ assert }) => {
    const { bindings, http } = setup()
    await http.act(ID, 'read')
    await http.act(ID, 'complete', { action: 1, message: 'ok' })
    assert.deepEqual(
      bindings.requests.map((r) => [r.method, r.url, r.data]),
      [
        ['post', `/notifications/${ID}/read`, undefined],
        ['post', `/notifications/${ID}/complete`, { action: 1, message: 'ok' }],
      ]
    )
  })

  test('bulk and batch post to their routes', async ({ assert }) => {
    const { bindings, http } = setup()
    await http.bulk('read', { before: ID })
    await http.bulk('seen')
    await http.batch('archive', [ID])
    await http.seenItems([ID])
    await http.bulk('archive', { before: ID, category: 'billing' })
    await http.list({ filter: 'unread', tab: 'urgent', category: 'billing' })
    assert.deepEqual(
      bindings.requests.map((r) => [r.method, r.url, r.data]),
      [
        ['post', '/notifications/read', { before: ID }],
        ['post', '/notifications/seen', undefined],
        ['post', '/notifications/batch', { action: 'archive', ids: [ID] }],
        ['post', '/notifications/seen/items', { ids: [ID] }],
        ['post', '/notifications/archive', { before: ID, category: 'billing' }],
        ['get', '/notifications?filter=unread&tab=urgent&category=billing', undefined],
      ]
    )
  })

  test('sends the transmit uid header only when there is one', async ({ assert }) => {
    let uid: string | null = 'uid-1'
    const { bindings, http } = setup({ uid: () => uid })
    await http.counts()
    uid = null
    await http.counts()
    assert.equal(bindings.requests[0].headers[TRANSMIT_UID_HEADER], 'uid-1')
    assert.notProperty(bindings.requests[1].headers, TRANSMIT_UID_HEADER)
  })

  test('a non 2xx status rejects with InboxHttpError', async ({ assert }) => {
    const { bindings, http } = setup()
    bindings.respond(() => ({ status: 404, headers: {}, data: { message: 'Not found' } }))
    try {
      await http.item(ID)
      assert.fail('should have rejected')
    } catch (error) {
      assert.instanceOf(error, InboxHttpError)
      assert.equal((error as InboxHttpError).status, 404)
      assert.deepEqual((error as InboxHttpError).body, { message: 'Not found' })
    }
  })

  test('reads the base url on every call', async ({ assert }) => {
    let base = '/notifications'
    const { bindings, http } = setup({ base: () => base })
    await http.counts()
    base = '/t/acme/notifications/'
    await http.counts()
    assert.deepEqual(
      bindings.requests.map((r) => r.url),
      ['/notifications/counts', '/t/acme/notifications/counts']
    )
  })
})

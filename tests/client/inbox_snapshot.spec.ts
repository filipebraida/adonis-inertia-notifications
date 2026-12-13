import { test } from '@japa/runner'

import {
  inboxSnapshot,
  primeClientFromPage,
  readInboxProp,
} from '../../src/client/core/inbox_snapshot.ts'
import { getNotificationsClient } from '../../src/client/core/init.ts'
import { fakeBindings, initAll } from './helpers.ts'
import { counts, prop } from './inbox_setup.ts'

function withoutWindow<T>(fn: () => T): T {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')!
  Reflect.deleteProperty(globalThis, 'window')
  try {
    return fn()
  } finally {
    Object.defineProperty(globalThis, 'window', descriptor)
  }
}

test.group('readInboxProp', () => {
  test('null is a logged-out page', ({ assert }) => {
    assert.isNull(readInboxProp({ inbox: null }, 'inbox'))
  })

  test('missing props, a missing prop or one without a url carry nothing', ({ assert }) => {
    assert.isUndefined(readInboxProp(undefined, 'inbox'))
    assert.isUndefined(readInboxProp({}, 'inbox'))
    assert.isUndefined(readInboxProp({ inbox: { counts: counts(1, 1) } }, 'inbox'))
    assert.isUndefined(readInboxProp({ inbox: 'x' }, 'inbox'))
  })

  test('an object with a url is the prop, read under its name', ({ assert }) => {
    const value = prop()
    assert.strictEqual(readInboxProp({ alerts: value }, 'alerts'), value)
    assert.isUndefined(readInboxProp({ alerts: value }, 'inbox'))
  })
})

test.group('inboxSnapshot', () => {
  test('without a page: nothing is known', ({ assert }) => {
    for (const page of [null, undefined]) {
      assert.deepEqual(inboxSnapshot(page, 'inbox'), {
        shared: undefined,
        url: undefined,
        now: undefined,
        timeZone: undefined,
      })
    }
  })

  test("the page's prop makes the shared state, its counts' stamp the time", ({ assert }) => {
    const value = prop({ counts: counts(4, 2, 1_700_000_000_000) })
    const snapshot = inboxSnapshot({ url: '/inbox?tab=x', props: { inbox: value } }, 'inbox', {
      timeZone: 'America/Sao_Paulo',
    })
    assert.isTrue(snapshot.shared?.ready)
    assert.equal(snapshot.shared?.counts.unread, 4)
    assert.equal(snapshot.url, '/inbox?tab=x')
    assert.equal(snapshot.now, 1_700_000_000_000)
    assert.equal(snapshot.timeZone, 'America/Sao_Paulo')
  })

  test('an explicit now wins; a zero stamp is no time', ({ assert }) => {
    const page = { url: '/', props: { inbox: prop() } }
    assert.isUndefined(inboxSnapshot(page, 'inbox').now)
    assert.equal(inboxSnapshot(page, 'inbox', { now: 5 }).now, 5)
  })

  test("the zone is the provider's, else the one the server read from the cookie", ({ assert }) => {
    const page = { url: '/', props: { inbox: { ...prop(), timeZone: 'Asia/Tokyo' } } }
    assert.equal(inboxSnapshot(page, 'inbox').timeZone, 'Asia/Tokyo')
    assert.equal(inboxSnapshot(page, 'inbox', { timeZone: 'UTC' }).timeZone, 'UTC')
    assert.isUndefined(inboxSnapshot({ url: '/', props: { inbox: prop() } }, 'inbox').timeZone)
  })

  test('a page without the prop is an absent inbox', ({ assert }) => {
    const snapshot = inboxSnapshot({ url: '/', props: {} }, 'inbox')
    assert.isTrue(snapshot.shared?.inboxAbsent)
    assert.isFalse(snapshot.shared?.ready)
  })
})

test.group('primeClientFromPage', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test("hydrates the active client's store when it is not ready yet", ({ assert }) => {
    const client = initAll(fakeBindings(), { crossTab: false })
    primeClientFromPage(prop({ counts: counts(6, 6) }))
    assert.isTrue(client.inbox.store.getSnapshot().ready)
    assert.equal(client.inbox.store.getSnapshot().counts.unread, 6)
  })

  test('a ready store is left alone', ({ assert }) => {
    const bindings = fakeBindings()
    const client = initAll(bindings, { crossTab: false })
    bindings.emitPage({ inbox: prop({ counts: counts(2, 2) }) })
    primeClientFromPage(prop({ counts: counts(9, 9) }))
    assert.equal(client.inbox.store.getSnapshot().counts.unread, 2)
  })

  test('nothing without a prop, without a client, or on a server', ({ assert }) => {
    primeClientFromPage(prop())
    const client = initAll(fakeBindings(), { crossTab: false })
    primeClientFromPage(null)
    primeClientFromPage(undefined)
    withoutWindow(() => primeClientFromPage(prop()))
    assert.isFalse(client.inbox.store.getSnapshot().ready)
  })
})

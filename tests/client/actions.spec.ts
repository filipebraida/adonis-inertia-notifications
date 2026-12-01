import { test } from '@japa/runner'

import { runAction } from '../../src/client/core/actions.ts'
import type { ActionData } from '../../src/wire.ts'
import { fakeBindings } from './helpers.ts'

const base: ActionData = {
  label: 'Go',
  url: '/x',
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
}

test.group('runAction', (group) => {
  const realOpen = window.open
  const realAssign = window.location.assign
  const opened: unknown[][] = []
  const assigned: string[] = []
  group.each.setup(() => {
    opened.length = 0
    assigned.length = 0
    window.open = ((...args: unknown[]) => {
      opened.push(args)
      return null
    }) as unknown as typeof window.open
    window.location.assign = (url: string | URL) => {
      assigned.push(String(url))
    }
    return () => {
      window.open = realOpen
      window.location.assign = realAssign
    }
  })

  test('event dispatches a CustomEvent with the payload', ({ assert }) => {
    const bindings = fakeBindings()
    let detail: unknown = null
    const listener = (e: Event) => (detail = (e as CustomEvent).detail)
    window.addEventListener('my:event', listener)
    runAction({ ...base, url: null, event: 'my:event', payload: { a: 1 } }, bindings)
    window.removeEventListener('my:event', listener)
    assert.deepEqual(detail, { a: 1 })
    assert.lengthOf(bindings.visits, 0)
  })

  test('external opens in the same window with noopener', ({ assert }) => {
    runAction({ ...base, url: 'https://a.test', external: true }, fakeBindings())
    assert.deepEqual(opened, [['https://a.test', '_self', 'noopener']])
  })

  test('newTab opens a new tab', ({ assert }) => {
    runAction({ ...base, newTab: true }, fakeBindings())
    assert.deepEqual(opened, [['/x', '_blank', 'noopener']])
  })

  test('otherwise it visits through Inertia', ({ assert }) => {
    const bindings = fakeBindings()
    runAction({ ...base, method: 'post', data: { k: 1 } }, bindings)
    assert.deepEqual(bindings.visits, [{ url: '/x', method: 'post', data: { k: 1 } }])
    assert.lengthOf(opened, 0)
  })

  test('null url without event does nothing', ({ assert }) => {
    const bindings = fakeBindings()
    runAction({ ...base, url: null }, bindings)
    assert.lengthOf(bindings.visits, 0)
    assert.lengthOf(opened, 0)
  })

  test('unsafe schemes are refused', ({ assert }) => {
    const bindings = fakeBindings()
    const warn = console.warn
    console.warn = () => {}
    try {
      for (const url of ['javascript:alert(1)', 'JaVaScRiPt:x', 'data:text/html,x']) {
        runAction({ ...base, url, external: true }, bindings)
        runAction({ ...base, url }, bindings)
      }
    } finally {
      console.warn = warn
    }
    assert.lengthOf(opened, 0)
    assert.lengthOf(bindings.visits, 0)
  })

  test('relative paths that are not rooted are refused', ({ assert }) => {
    const bindings = fakeBindings()
    const warn = console.warn
    console.warn = () => {}
    try {
      for (const url of ['x', '//evil.com', '/\\evil.com', '/\t/evil.com']) {
        runAction({ ...base, url }, bindings)
      }
    } finally {
      console.warn = warn
    }
    assert.lengthOf(bindings.visits, 0)
    assert.lengthOf(assigned, 0)
  })

  test('another origin without external leaves through the browser, not Inertia', ({ assert }) => {
    // An Inertia visit to another origin would fail as a cross-origin XHR.
    const bindings = fakeBindings()
    runAction({ ...base, url: 'https://elsewhere.test/a' }, bindings)
    runAction({ ...base, url: 'mailto:a@b.c' }, bindings)
    assert.deepEqual(assigned, ['https://elsewhere.test/a', 'mailto:a@b.c'])
    assert.lengthOf(bindings.visits, 0)
    assert.lengthOf(opened, 0)
  })

  test('an absolute url on the current origin is still an Inertia visit', ({ assert }) => {
    const happyDOM = (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM
    const previous = window.location.href
    happyDOM.setURL('http://app.test/page')
    try {
      const bindings = fakeBindings()
      runAction({ ...base, url: 'http://app.test/same' }, bindings)
      runAction({ ...base, url: 'http://other.test/same' }, bindings)
      assert.deepEqual(
        bindings.visits.map((v) => v.url),
        ['http://app.test/same']
      )
      assert.deepEqual(assigned, ['http://other.test/same'])
    } finally {
      happyDOM.setURL(previous)
    }
  })

  test('mailto and https external urls open', ({ assert }) => {
    runAction({ ...base, url: 'https://x.y', external: true }, fakeBindings())
    runAction({ ...base, url: 'mailto:a@b.c', external: true }, fakeBindings())
    assert.lengthOf(opened, 2)
  })
})

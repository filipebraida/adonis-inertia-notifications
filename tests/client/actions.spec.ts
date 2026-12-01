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
  preserveScroll: null,
  preserveState: null,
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
    assert.lengthOf(bindings.visits, 1)
    assert.include(bindings.visits[0], { url: '/x', method: 'post' })
    assert.deepEqual(bindings.visits[0].data, { k: 1 })
    assert.lengthOf(opened, 0)
  })

  test('a change that lands on the current page keeps its state and scroll by default', ({
    assert,
  }) => {
    const happyDOM = (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM
    const previous = window.location.href
    happyDOM.setURL('https://app.test/dashboard')
    try {
      const bindings = fakeBindings()
      runAction({ ...base, url: '/invoices/7/restore', method: 'post' }, bindings)
      runAction({ ...base, url: '/invoices/7' }, bindings)
      runAction(
        {
          ...base,
          url: '/invoices/7/unsend',
          method: 'patch',
          preserveState: false,
          preserveScroll: true,
          only: ['invoices'],
        },
        bindings
      )
      const [undo, view, unsend] = bindings.visits as unknown as Array<Record<string, unknown>>
      const lands = undo.preserveState as (page: { url: string }) => boolean
      assert.isFunction(lands)
      assert.strictEqual(undo.preserveScroll, lands)
      assert.isTrue(lands({ url: '/dashboard' }))
      assert.isTrue(lands({ url: 'https://app.test/dashboard#activity' }))
      assert.isFalse(lands({ url: '/dashboard?tab=archived' }))
      assert.isFalse(lands({ url: '/invoices' }))
      assert.isFalse(lands({ url: 'https://admin.app.test/dashboard' }))

      // The query is compared without regard to the order of its keys.
      happyDOM.setURL('https://app.test/invoices?status=open&q=late+fee&page=2')
      assert.isTrue(lands({ url: '/invoices?page=2&q=late%20fee&status=open' }))
      assert.isFalse(lands({ url: '/invoices?page=2&q=late%20fee&status=paid' }))

      // GET visits start fresh, like a link; an explicit flag always wins.
      assert.notProperty(view, 'preserveState')
      assert.notProperty(view, 'preserveScroll')
      assert.notProperty(view, 'only')
      assert.include(unsend, { preserveState: false, preserveScroll: true })
      assert.deepEqual(unsend.only, ['invoices'])
    } finally {
      happyDOM.setURL(previous)
    }
  })

  test('reports when a visit settles, and whether it succeeded', ({ assert }) => {
    const bindings = fakeBindings()
    const settled: boolean[] = []
    assert.equal(
      runAction({ ...base, method: 'post' }, bindings, (ok) => settled.push(ok)),
      'pending'
    )
    const v = bindings.visits[0] as { onSuccess(page: unknown): void; onFinish(): void }
    v.onSuccess({})
    v.onFinish()
    assert.equal(
      runAction({ ...base, method: 'delete' }, bindings, (ok) => settled.push(ok)),
      'pending'
    )
    ;(bindings.visits[1] as { onFinish(): void }).onFinish()
    assert.deepEqual(settled, [true, false])
    assert.equal(runAction({ ...base, url: null, event: 'x' }, bindings), 'done')
  })

  test('another method than GET is always an Inertia visit, also external or newTab', ({
    assert,
  }) => {
    const bindings = fakeBindings()
    runAction({ ...base, method: 'post', external: true }, bindings)
    runAction({ ...base, method: 'delete', newTab: true }, bindings)
    assert.deepEqual(
      bindings.visits.map((v) => v.method),
      ['post', 'delete']
    )
    assert.lengthOf(opened, 0)
  })

  test('an action with an event and a url dispatches the event and still runs', ({ assert }) => {
    const bindings = fakeBindings()
    let fired = 0
    const listener = () => fired++
    window.addEventListener('both:event', listener)
    runAction({ ...base, event: 'both:event' }, bindings)
    window.removeEventListener('both:event', listener)
    assert.equal(fired, 1)
    assert.lengthOf(bindings.visits, 1)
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

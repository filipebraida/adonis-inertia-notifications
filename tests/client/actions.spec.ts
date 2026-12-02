// Adapted from inertiaui/notifications (js/actionResults.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import { runAction, runItemAction } from '../../src/client/core/actions.ts'
import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import type { ActionData, InboxItem } from '../../src/wire.ts'
import { fakeBindings, fakeClock } from './helpers.ts'
import { BASE, counts, inboxWith, item, ok as answered, prop, tick } from './inbox_setup.ts'

const failed = (): HttpResponseLike => ({ status: 500, headers: {}, data: {} })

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

const A = '0192f1c0-7a3b-7c1e-9d4f-000000000003'

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

const approve: ActionData = {
  ...base,
  label: 'Approve',
  url: '/expenses/9/approve',
  method: 'post',
  result: 'Approved',
}
const view: ActionData = { ...base, label: 'Open', url: '/expenses/9' }

type Visit = {
  url: string
  method?: string
  data?: unknown
  onSuccess?(p: unknown): void
  onFinish?(): void
}

/** An inbox with one loaded approval request; the complete route answers on demand. */
async function approval(actions: ActionData[] = [approve, view], over: Partial<InboxItem> = {}) {
  const completing = deferred<HttpResponseLike>()
  const ctx = inboxWith({
    [`get ${BASE}`]: answered({
      items: [item(A, { actions, ...over })],
      nextCursor: null,
      counts: counts(1, 1),
    }),
    [`post ${BASE}/${A}/read`]: answered({
      change: { action: 'read', ids: [A] },
      counts: counts(0, 0, 5),
    }),
    [`post ${BASE}/${A}/complete`]: () => completing.promise,
  })
  ctx.api.hydrate(prop({ counts: counts(1, 1) }))
  await ctx.api.view().load()
  ctx.bindings.requests.length = 0
  const shown = () => ctx.api.view().store.getSnapshot().items[0]
  const posts = () =>
    ctx.bindings.requests.filter((r) => r.method === 'post').map((r) => [r.url, r.data])
  const visits = () => ctx.bindings.visits as unknown as Visit[]
  const answer = () =>
    completing.resolve(
      answered({ change: { action: 'complete', ids: [A] }, counts: counts(0, 0, 6) })
    )
  const refuse = () => completing.resolve(failed())
  const pendingActions = () => ctx.api.store.getSnapshot().pendingActions
  return { ...ctx, shown, posts, visits, answer, refuse, pendingActions }
}

test.group('runItemAction', (group) => {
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

  test('keeps the result of an action once its visit succeeded', async ({ assert }) => {
    const { api, bindings, shown, posts, visits, answer } = await approval()
    const running = runItemAction(api, shown(), 0, bindings)
    assert.deepEqual(posts(), [[`${BASE}/${A}/read`, undefined]])
    assert.isNull(shown().result)
    visits()[0].onSuccess!({})
    visits()[0].onFinish!()
    assert.deepEqual(posts(), [
      [`${BASE}/${A}/read`, undefined],
      [`${BASE}/${A}/complete`, { action: 0 }],
    ])
    // Shown at once, with the action's own text.
    assert.include(shown().result!, { action: 0, message: 'Approved' })
    answer()
    await running
    assert.include(shown().result!, { action: 0, message: 'Approved' })
    assert.isNull(api.store.getSnapshot().actionError)
  })

  test('keeps no result when the visit failed or was cancelled', async ({ assert }) => {
    const { api, bindings, shown, posts, visits } = await approval()
    const running = runItemAction(api, shown(), 0, bindings)
    // Inertia calls onFinish without onSuccess for a failed, an invalid
    // (onError) and a cancelled visit alike.
    visits()[0].onFinish!()
    await running
    assert.deepEqual(posts(), [[`${BASE}/${A}/read`, undefined]])
    assert.isNull(shown().result)
  })

  test('keeps no result for an action without one', async ({ assert }) => {
    const { api, bindings, shown, posts, visits } = await approval()
    const running = runItemAction(api, shown(), 1, bindings)
    visits()[0].onSuccess!({})
    visits()[0].onFinish!()
    await running
    assert.deepEqual(posts(), [[`${BASE}/${A}/read`, undefined]])
    assert.isNull(shown().result)
  })

  test('visits another method than GET with Inertia, also with newTab or external', async ({
    assert,
  }) => {
    const reject = {
      ...approve,
      label: 'Reject',
      method: 'delete' as const,
      newTab: true,
      result: 'Rejected',
    }
    const patch = { ...approve, method: 'patch' as const, data: { amount: 120 }, external: true }
    const failing = await approval([reject, patch])
    const running = runItemAction(failing.api, failing.shown(), 0, failing.bindings)
    failing.visits()[0].onFinish!()
    await running
    assert.deepEqual(
      failing.visits().map((v) => [v.url, v.method]),
      [['/expenses/9/approve', 'delete']]
    )
    assert.deepEqual(failing.posts(), [[`${BASE}/${A}/read`, undefined]])

    const succeeding = await approval([reject, patch])
    const again = runItemAction(succeeding.api, succeeding.shown(), 1, succeeding.bindings)
    succeeding.visits()[0].onSuccess!({})
    succeeding.visits()[0].onFinish!()
    succeeding.answer()
    await again
    assert.deepEqual(succeeding.visits()[0].data, { amount: 120 })
    assert.deepEqual(succeeding.posts()[1], [`${BASE}/${A}/complete`, { action: 1 }])
    assert.lengthOf(opened, 0)
    assert.lengthOf(assigned, 0)
  })

  test('a link to another site in this tab leaves once its result saved', async ({ assert }) => {
    const pay = { ...base, label: 'Pay', url: 'https://billing.test/invoices/9', result: 'Paid' }
    const { api, bindings, shown, posts, visits, answer } = await approval([pay])
    const running = runItemAction(api, shown(), 0, bindings)
    await tick()
    assert.deepEqual(
      posts().map(([url]) => url),
      [`${BASE}/${A}/read`, `${BASE}/${A}/complete`]
    )
    assert.lengthOf(assigned, 0)
    answer()
    await running
    assert.deepEqual(assigned, ['https://billing.test/invoices/9'])
    assert.lengthOf(visits(), 0)
  })

  test('a link that leaves in this tab does not wait more than 1.5 s for the save', async ({
    assert,
  }) => {
    const download = {
      ...base,
      url: '/expenses/9/receipt.pdf',
      external: true,
      result: 'Downloaded',
    }
    const { api, bindings, shown } = await approval([download])
    // The timer is set within the call: the fake one is installed only for it.
    const clock = fakeClock()
    const realSet = globalThis.setTimeout
    const realClear = globalThis.clearTimeout
    globalThis.setTimeout = ((fn: () => void, ms: number) =>
      clock.setTimer(fn, ms)) as unknown as typeof setTimeout
    globalThis.clearTimeout = ((h: unknown) => clock.clearTimer(h)) as typeof clearTimeout
    try {
      void runItemAction(api, shown(), 0, bindings)
    } finally {
      globalThis.setTimeout = realSet
      globalThis.clearTimeout = realClear
    }
    clock.advance(1499)
    assert.lengthOf(opened, 0)
    clock.advance(1)
    assert.deepEqual(opened, [['/expenses/9/receipt.pdf', '_self', 'noopener']])
  })

  test('a new tab opens at once and its result saves without waiting', async ({ assert }) => {
    const open = { ...base, url: '/expenses/9/receipt.pdf', newTab: true, result: 'Opened' }
    const { api, bindings, shown, posts } = await approval([open])
    void runItemAction(api, shown(), 0, bindings)
    assert.deepEqual(opened, [['/expenses/9/receipt.pdf', '_blank', 'noopener']])
    assert.deepEqual(
      posts().map(([url]) => url),
      [`${BASE}/${A}/read`, `${BASE}/${A}/complete`]
    )
  })

  test('a link without a result leaves at once', async ({ assert }) => {
    const download = { ...base, url: '/expenses/9/receipt.pdf', external: true }
    const { api, bindings, shown, posts } = await approval([download])
    await runItemAction(api, shown(), 0, bindings)
    assert.deepEqual(opened, [['/expenses/9/receipt.pdf', '_self', 'noopener']])
    assert.deepEqual(
      posts().map(([url]) => url),
      [`${BASE}/${A}/read`]
    )
  })

  test('an action that only dispatches an event saves its result at once', async ({ assert }) => {
    const done = { ...base, url: null, event: 'expense:done', result: 'Done' }
    const { api, bindings, shown, posts, answer } = await approval([done])
    const running = runItemAction(api, shown(), 0, bindings)
    assert.deepEqual(posts()[1], [`${BASE}/${A}/complete`, { action: 0 }])
    answer()
    await running
    assert.include(shown().result!, { message: 'Done' })
  })

  test('an action refused by the url rule saves nothing', async ({ assert }) => {
    const bad = { ...base, url: 'javascript:alert(1)', result: 'Never' }
    const { api, bindings, shown, posts } = await approval([bad])
    const warn = console.warn
    console.warn = () => {}
    try {
      await runItemAction(api, shown(), 0, bindings)
    } finally {
      console.warn = warn
    }
    assert.deepEqual(
      posts().map(([url]) => url),
      [`${BASE}/${A}/read`]
    )
    assert.isNull(shown().result)
  })

  test('a second click while the action runs does nothing', async ({ assert }) => {
    const { api, bindings, shown, posts, visits, answer } = await approval([approve], {
      readAt: 'x',
      seenAt: 'x',
    })
    const first = runItemAction(api, shown(), 0, bindings)
    const second = runItemAction(api, shown(), 0, bindings)
    await second
    assert.lengthOf(visits(), 1)
    visits()[0].onSuccess!({})
    visits()[0].onFinish!()
    answer()
    await first
    assert.deepEqual(posts(), [[`${BASE}/${A}/complete`, { action: 0 }]])
    // Completed now: its actions do not run again.
    await runItemAction(api, shown(), 0, bindings)
    assert.lengthOf(visits(), 1)
  })

  test('an index without an action does nothing', async ({ assert }) => {
    const { api, bindings, shown, posts, visits } = await approval()
    await runItemAction(api, shown(), 5, bindings)
    assert.lengthOf(posts(), 0)
    assert.lengthOf(visits(), 0)
  })

  test('a read item is not marked read again', async ({ assert }) => {
    const { api, bindings, shown, posts, visits } = await approval([view], {
      readAt: 'x',
      seenAt: 'x',
    })
    const running = runItemAction(api, shown(), 0, bindings)
    visits()[0].onSuccess!({})
    visits()[0].onFinish!()
    await running
    assert.lengthOf(posts(), 0)
  })

  test('the running action is in pendingActions until it and its save settle', async ({
    assert,
  }) => {
    const { api, bindings, shown, visits, answer, pendingActions } = await approval()
    assert.deepEqual(pendingActions(), {})
    const running = runItemAction(api, shown(), 0, bindings)
    assert.deepEqual(pendingActions(), { [A]: 0 })
    visits()[0].onSuccess!({})
    visits()[0].onFinish!()
    // The visit is over, the save is not.
    assert.deepEqual(pendingActions(), { [A]: 0 })
    answer()
    await running
    assert.deepEqual(pendingActions(), {})
  })

  test('an identity reset keeps the lock of an action still running', async ({ assert }) => {
    const { api, bindings, shown, visits, pendingActions } = await approval()
    const row = shown()
    const running = runItemAction(api, row, 0, bindings)
    // Logout (the prop is gone) while the visit runs.
    api.hydrate(null)
    assert.deepEqual(pendingActions(), { [A]: 0 })
    // A second click on the same row still does nothing.
    await runItemAction(api, row, 0, bindings)
    assert.lengthOf(visits(), 1)
    // The visit fails: the lock goes once it settled.
    visits()[0].onFinish!()
    await running
    assert.deepEqual(pendingActions(), {})
  })

  test('a new tab keeps the item locked until its save answers', async ({ assert }) => {
    const open = { ...base, url: '/receipt.pdf', newTab: true, result: 'Opened' }
    const { api, bindings, shown, posts, refuse, pendingActions } = await approval([open])
    const first = runItemAction(api, shown(), 0, bindings)
    await runItemAction(api, shown(), 0, bindings)
    assert.lengthOf(opened, 1)
    assert.deepEqual(pendingActions(), { [A]: 0 })
    // The save fails: the row shows its actions again and may run again.
    refuse()
    await first
    assert.deepEqual(pendingActions(), {})
    assert.isNull(shown().result)
    assert.isNotNull(api.store.getSnapshot().actionError)
    void runItemAction(api, shown(), 0, bindings)
    assert.lengthOf(opened, 2)
    assert.lengthOf(
      posts().filter(([url]) => url === `${BASE}/${A}/complete`),
      2
    )
  })

  test('a link that leaves this tab keeps the item locked until it leaves', async ({ assert }) => {
    const pay = { ...base, url: 'https://billing.test/9', result: 'Paid' }
    const { api, bindings, shown, posts, answer, pendingActions } = await approval([pay])
    const first = runItemAction(api, shown(), 0, bindings)
    await runItemAction(api, shown(), 0, bindings)
    assert.lengthOf(
      posts().filter(([url]) => url === `${BASE}/${A}/complete`),
      1
    )
    assert.deepEqual(pendingActions(), { [A]: 0 })
    answer()
    await first
    assert.deepEqual(assigned, ['https://billing.test/9'])
    assert.deepEqual(pendingActions(), {})
  })

  /** A click as the browser reports it; `prevented` tells whether the default was prevented. */
  const click = (over: Partial<MouseEvent> = {}) => {
    const event = {
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      prevented: false,
      preventDefault() {
        event.prevented = true
      },
      ...over,
    }
    return event
  }

  test('a modified click on a GET link marks read, leaves it to the browser, takes no lock', async ({
    assert,
  }) => {
    const { api, bindings, shown, posts, visits, pendingActions } = await approval([view])
    const event = click({ ctrlKey: true })
    await runItemAction(api, shown(), 0, bindings, event)
    assert.isFalse(event.prevented)
    assert.lengthOf(visits(), 0)
    assert.lengthOf(opened, 0)
    assert.deepEqual(pendingActions(), {})
    assert.deepEqual(posts(), [[`${BASE}/${A}/read`, undefined]])
  })

  test('a middle click on a GET link with a result also completes the item', async ({ assert }) => {
    const receipt = { ...view, result: 'Opened' }
    const { api, bindings, shown, posts, answer } = await approval([receipt])
    const event = click({ button: 1 })
    const done = runItemAction(api, shown(), 0, bindings, event)
    assert.isFalse(event.prevented)
    // The completion shows at once, before the server answers.
    assert.equal(shown().result?.message, 'Opened')
    answer()
    await done
    assert.deepEqual(posts(), [
      [`${BASE}/${A}/read`, undefined],
      [`${BASE}/${A}/complete`, { action: 0 }],
    ])
    assert.equal(shown().result?.message, 'Opened')
  })

  test('a modified click while the item is busy is swallowed and does nothing', async ({
    assert,
  }) => {
    const receipt = { ...view, result: 'Opened' }
    const { api, bindings, shown, posts, visits } = await approval([approve, receipt])
    void runItemAction(api, shown(), 0, bindings, click())
    const before = posts().length
    const event = click({ metaKey: true })
    await runItemAction(api, shown(), 1, bindings, event)
    assert.isTrue(event.prevented)
    assert.lengthOf(visits(), 1)
    assert.lengthOf(posts(), before)
  })

  test('a plain click prevents the default and runs the action', async ({ assert }) => {
    const { api, bindings, shown, visits } = await approval([view])
    const event = click()
    void runItemAction(api, shown(), 0, bindings, event)
    assert.isTrue(event.prevented)
    assert.deepEqual(
      visits().map((v) => v.url),
      ['/expenses/9']
    )
  })

  test('an item already completed runs none of its actions', async ({ assert }) => {
    const { api, bindings, shown, posts, visits } = await approval([approve, view], {
      result: { action: 0, message: 'Approved', completedAt: 'x' },
    })
    await runItemAction(api, shown(), 0, bindings)
    await runItemAction(api, shown(), 1, bindings)
    assert.lengthOf(visits(), 0)
    assert.lengthOf(posts(), 0)
  })
})

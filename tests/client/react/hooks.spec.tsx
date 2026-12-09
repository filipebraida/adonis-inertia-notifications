import { test } from '@japa/runner'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { StrictMode, useEffect } from 'react'
import { renderToString } from 'react-dom/server'

import { getNotificationsClient } from '../../../src/client/core/init.ts'
import { allParts } from '../../../src/client/parts/all.ts'
import {
  initNotifications,
  runAction,
  toast,
  useNotifications,
  useToasts,
} from '../../../src/client/react/index.ts'
import type { ActionData } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings, initAll } from '../helpers.ts'
import { BASE, ID1, counts, item, ok, prop, tick } from '../inbox_setup.ts'

const CHANNEL = 'notifications/users/1'

const action = (url: string): ActionData => ({
  label: 'Go',
  url,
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

function Bell() {
  const { counts: c, ready } = useNotifications()
  return (
    <span data-testid="bell">
      {ready ? 'ready' : 'idle'}:{c.unread}
    </span>
  )
}

function Toasts() {
  const { toasts, dismiss } = useToasts()
  return (
    <ul>
      {toasts
        .filter((t) => t.state === 'visible')
        .map((t) => (
          <li key={t.id}>
            {t.title}
            <button type="button" onClick={() => dismiss(t.id)}>
              close {t.title}
            </button>
          </li>
        ))}
    </ul>
  )
}

function boot() {
  const bindings = fakeBindings()
  bindings.respond((req) =>
    req.url === `${BASE}/counts`
      ? ok({ counts: counts(3, 3) })
      : { status: 404, headers: {}, data: {} }
  )
  const adapter = fakeAdapter()
  const client = initAll(bindings, { realtime: adapter, crossTab: false })
  return { bindings, adapter, client }
}

function captureWarnings() {
  const warnings: unknown[][] = []
  const original = console.warn
  console.warn = (...args: unknown[]) => warnings.push(args)
  return { warnings, restore: () => (console.warn = original) }
}

/** Server markup without React's text separators. */
const text = (html: string) => html.replaceAll('<!-- -->', '')

/** Runs `fn` as if on a server: no `window` global. */
function withoutWindow<T>(fn: () => T): T {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')!
  Reflect.deleteProperty(globalThis, 'window')
  try {
    return fn()
  } finally {
    Object.defineProperty(globalThis, 'window', descriptor)
  }
}

test.group('React hooks', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  test('useNotifications shows the counts and follows realtime messages', async ({ assert }) => {
    const { bindings, adapter } = boot()
    render(<Bell />)
    assert.equal(screen.getByTestId('bell').textContent, 'idle:0')

    await act(async () => {
      bindings.emitPage({ inbox: prop({ channel: CHANNEL, counts: counts(3, 3) }) })
    })
    assert.equal(screen.getByTestId('bell').textContent, 'ready:3')

    await act(async () => {
      await tick()
      adapter.emit(CHANNEL, { event: 'arrived', id: ID1, counts: counts(4, 4) })
      await tick()
    })
    assert.equal(screen.getByTestId('bell').textContent, 'ready:4')
  })

  test('useNotifications actions keep their identity across renders', async ({ assert }) => {
    const { bindings } = boot()
    const seen: Array<ReturnType<typeof useNotifications>> = []
    function Probe() {
      seen.push(useNotifications())
      return null
    }
    render(<Probe />)
    await act(async () => {
      bindings.emitPage({ inbox: prop({ counts: counts(5, 5) }) })
    })
    assert.isAtLeast(seen.length, 2)
    const [first, last] = [seen[0], seen[seen.length - 1]]
    assert.notStrictEqual(first.counts, last.counts)
    for (const name of ['read', 'load', 'loadMore', 'reload', 'markAllRead', 'refresh'] as const) {
      assert.strictEqual(first[name], last[name])
    }
    assert.notProperty(last, 'hydrate')
    assert.notProperty(last, 'store')
  })

  test('useNotifications({ view }) reads another view; the default one stays apart', async ({
    assert,
  }) => {
    const { bindings } = boot()
    bindings.respond((req) =>
      req.url === `${BASE}?filter=unread`
        ? ok({ items: [item(ID1)], nextCursor: null, counts: counts(1, 1) })
        : { status: 404, headers: {}, data: {} }
    )
    const seen: Record<string, ReturnType<typeof useNotifications>> = {}
    function Panel() {
      seen.panel = useNotifications({ view: 'panel' })
      seen.main = useNotifications()
      return null
    }
    render(<Panel />)
    await act(async () => {
      bindings.emitPage({ inbox: prop({ counts: counts(1, 1) }) })
    })
    await act(async () => {
      await seen.panel.load({ filter: 'unread' })
    })
    assert.equal(seen.panel.filter, 'unread')
    assert.deepEqual(
      seen.panel.items.map((i) => i.id),
      [ID1]
    )
    assert.equal(seen.main.filter, 'all')
    assert.deepEqual(seen.main.items, [])
    // Shared fields come along with every view.
    assert.isTrue(seen.panel.ready)
    assert.deepEqual(seen.panel.counts, counts(1, 1))
    for (const name of [
      'batch',
      'archiveAll',
      'open',
      'holdArrivals',
      'showPending',
      'reload',
      'clearError',
      'clearActionError',
    ] as const) {
      assert.isFunction(seen.panel[name])
    }
    // `reload` is the view's background reload, bound to that view.
    assert.notStrictEqual(seen.panel.reload, seen.main.reload)
    // Shared actions are the same functions in every view; view ones are not.
    assert.strictEqual(seen.panel.read, seen.main.read)
    assert.notStrictEqual(seen.panel.load, seen.main.load)
  })

  test('a view survives StrictMode, is released on unmount and remounts fresh', async ({
    assert,
  }) => {
    const { bindings, client } = boot()
    let title = 'first'
    bindings.respond((req) =>
      req.url === `${BASE}?filter=unread`
        ? ok({ items: [item(ID1, { title })], nextCursor: null, counts: counts(1, 1) })
        : { status: 404, headers: {}, data: {} }
    )
    await act(async () => {
      bindings.emitPage({ inbox: prop({ counts: counts(1, 1) }) })
    })
    function Panel() {
      const { items, loaded, load } = useNotifications({ view: 'panel' })
      useEffect(() => {
        if (!loaded) void load({ filter: 'unread' })
      }, [loaded, load])
      return <span data-testid="panel">{items.map((i) => i.title).join(',')}</span>
    }
    const first = render(
      <StrictMode>
        <Panel />
      </StrictMode>
    )
    await act(async () => {
      await tick()
    })
    assert.equal(screen.getByTestId('panel').textContent, 'first')
    const panel = client.inbox.view('panel')

    first.unmount()
    await act(async () => {
      await tick()
    })
    // Released: the name is free, and the next mount loads it again.
    assert.notStrictEqual(client.inbox.view('panel'), panel)
    title = 'second'
    render(<Panel />)
    await act(async () => {
      await tick()
    })
    assert.equal(screen.getByTestId('panel').textContent, 'second')
  })

  test('useToasts lists the toasts and drops a dismissed one', async ({ assert }) => {
    boot()
    render(<Toasts />)
    await act(async () => {
      toast.success('Saved', { duration: null })
      toast.error('Failed', { duration: null })
    })
    assert.deepEqual(
      screen.getAllByRole('listitem').map((li) => li.firstChild?.textContent),
      ['Saved', 'Failed']
    )

    fireEvent.click(screen.getByText('close Saved'))
    assert.deepEqual(
      screen.getAllByRole('listitem').map((li) => li.firstChild?.textContent),
      ['Failed']
    )
  })

  test('toast is a no-op with one warning before init', async ({ assert }) => {
    const { warnings, restore } = captureWarnings()
    try {
      assert.equal(toast.info('ignored'), '')
      assert.equal(toast('ignored'), '')
      toast.dismiss()
      assert.isNull(toast.timer('x'))
      // The promise still runs and unwraps; only the toast is skipped.
      const tracked = toast.promise(() => Promise.resolve(7), { loading: 'L' })
      assert.equal(tracked.id, '')
      assert.equal(await tracked.unwrap(), 7)
      const callbacks = toast.track({ loading: 'L' }, { preserveScroll: true })
      assert.isTrue(callbacks.preserveScroll)
      callbacks.onStart({})
      assert.lengthOf(warnings, 1)
    } finally {
      restore()
    }
  })

  test('toast() is callable, defaults to info and reaches the active client', ({ assert }) => {
    const { client } = boot()
    toast('Plain')
    toast.default('Neutral')
    const id = toast.loading('Working')
    toast.update(id, { title: 'Still working' })
    assert.deepEqual(
      client.toast.store.getSnapshot().toasts.map((t) => [t.type, t.title]),
      [
        ['info', 'Plain'],
        ['default', 'Neutral'],
        ['loading', 'Still working'],
      ]
    )
    client.destroy()
  })

  test('useToasts exposes the state and the full api with stable identities', async ({
    assert,
  }) => {
    const { client } = boot()
    const seen: Array<ReturnType<typeof useToasts>> = []
    function Probe() {
      seen.push(useToasts())
      return null
    }
    render(<Probe />)
    await act(async () => {
      client.toast.info('a', { duration: null })
    })
    const [first, last] = [seen[0], seen[seen.length - 1]]
    assert.equal(last.state.toasts.length, 1)
    assert.equal(last.state.queued, 0)
    assert.deepEqual(last.toasts, last.state.toasts)
    for (const name of [
      'show',
      'update',
      'promise',
      'track',
      'timer',
      'pause',
      'resume',
      'dismiss',
      'runAction',
    ] as const) {
      assert.isFunction(last[name])
      assert.strictEqual(first[name], last[name])
    }
    // The same functions as the `toast` helper: setup and teardown stay on the client.
    for (const name of ['store', 'configure', 'clear', 'destroy', 'attach', 'runToastAction']) {
      assert.notProperty(last, name)
    }
    client.destroy()
  })

  test('useToasts(name) keeps the toasts of that Toaster; without one, the unnamed', async ({
    assert,
  }) => {
    const { client } = boot()
    const seen: Record<string, string[]> = {}
    function Probe({ name }: { name?: string }) {
      seen[name ?? 'default'] = useToasts(name).toasts.map((t) => t.title)
      return null
    }
    const { warnings, restore } = captureWarnings()
    try {
      render(
        <>
          <Probe />
          <Probe name="sidebar" />
        </>
      )
      await act(async () => {
        client.toast.info('main', { duration: null })
        client.toast.info('side', { duration: null, toaster: 'sidebar' })
        await new Promise((resolve) => setTimeout(resolve, 5))
      })
    } finally {
      restore()
    }
    assert.deepEqual(seen.default, ['main'])
    assert.deepEqual(seen.sidebar, ['side'])
    // The hook counts as showing its toasts: nothing to warn about.
    assert.lengthOf(warnings, 0)
    client.destroy()
  })

  test('a hook before initNotifications throws a clear error in the browser', ({ assert }) => {
    const original = console.error
    console.error = () => {}
    try {
      assert.throws(() => render(<Bell />), 'call initNotifications() before createInertiaApp')
      assert.throws(() => render(<Toasts />), 'call initNotifications() before createInertiaApp')
    } finally {
      console.error = original
    }
  })

  test('renderToString without window and without init renders the empty state', ({ assert }) => {
    const html = withoutWindow(() =>
      renderToString(
        <>
          <Bell />
          <Toasts />
        </>
      )
    )
    assert.include(text(html), 'idle:0')
  })

  test('renderToString after init still renders the server snapshot', ({ assert }) => {
    const { bindings } = boot()
    bindings.emitPage({ inbox: prop({ counts: counts(8, 8) }) })
    const html = withoutWindow(() =>
      renderToString(
        <>
          <Bell />
          <Toasts />
        </>
      )
    )
    assert.include(text(html), 'idle:0')
  })

  test('initNotifications binds to the Inertia router and http client', ({ assert }) => {
    const client = initNotifications({ parts: allParts({ crossTab: false }) })
    assert.strictEqual(getNotificationsClient(), client)
    assert.strictEqual(initNotifications({ parts: allParts({ crossTab: false }) }), client)
    client.destroy()
    assert.isNull(getNotificationsClient())
  })
  test('the hooks run actions through the active client', async ({ assert }) => {
    const { bindings } = boot()
    const seen: Array<{
      inbox: ReturnType<typeof useNotifications>
      toasts: ReturnType<typeof useToasts>
    }> = []
    function Probe() {
      seen.push({ inbox: useNotifications(), toasts: useToasts() })
      return null
    }
    render(<Probe />)
    await act(async () => {
      bindings.emitPage({ inbox: prop({ counts: counts(2, 2) }) })
    })
    const [first, last] = [seen[0], seen[seen.length - 1]]
    assert.strictEqual(first.inbox.runAction, last.inbox.runAction)
    assert.strictEqual(first.toasts.runAction, last.toasts.runAction)

    last.inbox.runAction(action('/from-inbox'))
    let id = ''
    await act(async () => {
      id = last.toasts.show('Go', { action: action('/from-toast') })
    })
    seen[seen.length - 1].toasts.runAction(id, 0)
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/from-inbox', '/from-toast']
    )
  })

  // Fails if useNotifications() leaves out the muted-threads calls, or binds them anew on
  // each render (an effect listing them would run again).
  test('useNotifications lists the muted threads and unmutes one by group', async ({ assert }) => {
    const { bindings } = boot()
    bindings.respond((req) =>
      req.method === 'get'
        ? ok({ mutes: [{ group: 'g', mutedAt: '2026-12-01T10:00:00.000Z' }], counts: counts(1, 1) })
        : ok({ change: { action: 'unmute', ids: [], group: 'g' }, counts: counts(1, 1) })
    )
    const seen: Array<ReturnType<typeof useNotifications>> = []
    function Probe() {
      seen.push(useNotifications())
      return null
    }
    render(<Probe />)
    await act(async () => {
      bindings.emitPage({ inbox: prop({ counts: counts(1, 1) }) })
    })
    const [first, last] = [seen[0], seen[seen.length - 1]]
    assert.strictEqual(first.mutes, last.mutes)
    assert.strictEqual(first.unmuteGroup, last.unmuteGroup)
    bindings.requests.length = 0
    let groups: string[] = []
    await act(async () => {
      const mutes = await last.mutes()
      groups = mutes.map((m) => m.group)
      await last.unmuteGroup('g')
    })
    assert.deepEqual(groups, ['g'])
    assert.deepEqual(
      bindings.requests.map((r) => [r.method, r.url.replace(/^.*\/_notifications/, '')]),
      [
        ['get', '/mutes'],
        ['delete', '/mutes'],
      ]
    )
  })

  test('useNotifications runs item actions and shows which one is running', async ({ assert }) => {
    const { bindings } = boot()
    const seen: Array<ReturnType<typeof useNotifications>> = []
    function Probe() {
      seen.push(useNotifications())
      return null
    }
    render(<Probe />)
    await act(async () => {
      bindings.emitPage({ inbox: prop({ counts: counts(1, 1) }) })
    })
    const last = () => seen[seen.length - 1]
    assert.deepEqual(last().pendingActions, {})
    assert.strictEqual(seen[0].runItemAction, last().runItemAction)
    const approval = item(ID1, {
      readAt: 'x',
      seenAt: 'x',
      actions: [{ ...action('/approve'), method: 'post', result: 'Approved' }],
    })
    await act(async () => {
      void last().runItemAction(approval, 0)
    })
    assert.deepEqual(last().pendingActions, { [ID1]: 0 })
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/approve']
    )
    await act(async () => {
      bindings.visits[0].onFinish?.()
      await tick()
    })
    assert.deepEqual(last().pendingActions, {})
  })

  test('top-level runAction uses the active client, and warns once before init', ({ assert }) => {
    const { warnings, restore } = captureWarnings()
    try {
      runAction(action('/ignored'))
      runAction(action('/ignored'))
      assert.lengthOf(warnings, 1)
    } finally {
      restore()
    }
    const { bindings } = boot()
    runAction(action('/go'))
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/go']
    )
  })

  test('destroy() with mounted hooks does not throw, now or on a later render', async ({
    assert,
  }) => {
    const { bindings, client } = boot()
    function Both({ label }: { label: string }) {
      const { counts: c } = useNotifications()
      const { toasts } = useToasts()
      return (
        <span data-testid="both">
          {label}:{c.unread}:{toasts.length}
        </span>
      )
    }
    const view = render(<Both label="a" />)
    await act(async () => {
      bindings.emitPage({ inbox: prop({ counts: counts(4, 4) }) })
      client.toast.info('hello', { duration: null })
    })
    assert.equal(screen.getByTestId('both').textContent, 'a:4:1')

    const original = console.error
    const errors: unknown[] = []
    console.error = (...args: unknown[]) => errors.push(args)
    try {
      await act(async () => client.destroy())
      assert.isNull(getNotificationsClient())
      view.rerender(<Both label="b" />)
      // The stores keep their last state and no longer change.
      assert.equal(screen.getByTestId('both').textContent, 'b:4:0')
      bindings.emitPage({ inbox: prop({ counts: counts(9, 9) }) })
      view.rerender(<Both label="c" />)
      assert.equal(screen.getByTestId('both').textContent, 'c:4:0')
    } finally {
      console.error = original
    }
    assert.lengthOf(errors, 0)
  })
})

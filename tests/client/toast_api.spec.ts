// Ported in part from inertiaui/notifications (js/toast.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import { connectToastSources, createToastApi } from '../../src/client/core/toast_store.ts'
import { fakeBindings, fakeClock, type FakeBindings } from './helpers.ts'

function setup() {
  const clock = fakeClock()
  const bindings = fakeBindings()
  const api = createToastApi({ ...clock, bindings, settings: { removeDelay: 0 } })
  return { clock, bindings, api }
}

type Api = ReturnType<typeof createToastApi>
const open = (api: Api) => api.store.getSnapshot().toasts.filter((t) => t.state !== 'closing')
const byTitle = (api: Api, title: string) => open(api).find((t) => t.title === title)
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

/** The options of the n-th visit, with Inertia's callbacks typed. */
const visit = (bindings: FakeBindings, n: number) =>
  bindings.visits[n] as FakeBindings['visits'][number] & {
    onSuccess?: (page: unknown) => void
    onFinish?: () => void
    preserveScroll?: unknown
    preserveState?: unknown
    only?: string[]
  }

test.group('toast.promise', () => {
  test('replaces the loading toast in place when the promise settles', async ({ assert }) => {
    const { api } = setup()
    const saved = api.promise(Promise.resolve({ name: 'Q3 report' }), {
      loading: 'Building report…',
      success: (report) => ({
        title: `${report.name} is ready`,
        description: 'Download it from Reports.',
      }),
      error: 'Could not build the report',
    })
    assert.deepEqual(
      open(api).map((t) => [t.id, t.type, t.title, t.duration]),
      [[saved.id, 'loading', 'Building report…', null]]
    )

    assert.deepEqual(await saved.unwrap(), { name: 'Q3 report' })
    assert.deepEqual(
      open(api).map((t) => [t.id, t.type, t.title, t.description]),
      [[saved.id, 'success', 'Q3 report is ready', 'Download it from Reports.']]
    )

    const failed = api.promise(() => Promise.reject(new Error('Disk full')), {
      loading: 'Exporting…',
      error: (error) => `Export failed: ${(error as Error).message}`,
    })
    await assert.rejects(() => failed.unwrap(), 'Disk full')
    assert.include(byTitle(api, 'Export failed: Disk full'), { id: failed.id, type: 'error' })
  })

  test('a failed Response shows the error message and unwrap still resolves with it', async ({
    assert,
  }) => {
    const { api } = setup()
    const response = new Response('Server Error', { status: 500 })
    const seen: unknown[] = []
    const exporting = api.promise(Promise.resolve(response), {
      loading: 'Exporting…',
      success: 'Exported',
      error: (failure) => {
        seen.push(failure)
        return `Export failed with ${(failure as Response).status}`
      },
    })
    assert.strictEqual(await exporting.unwrap(), response)
    assert.deepEqual(seen, [response])
    assert.include(byTitle(api, 'Export failed with 500'), { id: exporting.id, type: 'error' })

    const saving = api.promise(Promise.resolve(new Response(null, { status: 204 })), {
      loading: 'Saving…',
      success: 'Saved',
      error: 'Failed',
    })
    await saving.unwrap()
    assert.include(byTitle(api, 'Saved'), { id: saving.id, type: 'success' })
  })

  test('closes the loading toast when no message is given for the result', async ({ assert }) => {
    const { api } = setup()
    await api.promise(Promise.resolve(), { loading: 'Syncing…' }).unwrap()
    assert.deepEqual(open(api), [])
  })

  test('a rejection never becomes an unhandled one', async ({ assert }) => {
    const { api } = setup()
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    try {
      api.promise(Promise.reject(new Error('x')), { loading: 'L', error: 'E' })
      await flush()
      await new Promise((r) => setImmediate(r))
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
    assert.deepEqual(unhandled, [])
    assert.equal(open(api)[0].title, 'E')
  })
})

test.group('toast api: hardening', () => {
  test('a promise function that throws synchronously becomes a rejection', async ({ assert }) => {
    const { api } = setup()
    const failed = api.promise(
      () => {
        throw new Error('boom')
      },
      { loading: 'Working…', error: (e) => `Failed: ${(e as Error).message}` }
    )
    await assert.rejects(() => failed.unwrap(), 'boom')
    assert.deepEqual(
      open(api).map((t) => [t.id, t.type, t.title]),
      [[failed.id, 'error', 'Failed: boom']]
    )
  })

  test('after destroy(), late settles and new toasts are no-ops and leave no timer', async ({
    assert,
  }) => {
    const { api, clock } = setup()
    let resolve!: (v: number) => void
    const pending = api.promise(new Promise<number>((r) => (resolve = r)), {
      loading: 'L',
      success: 'S',
    })
    const tracked = api.track({ loading: 'Saving…', success: 'Saved' })
    tracked.onStart({})
    const id = api.show('Undo?', {
      action: { label: 'Undo', onClick: () => new Promise(() => {}) },
    })
    api.runToastAction(id, 0)

    api.destroy()
    assert.deepEqual(api.store.getSnapshot().toasts, [])
    assert.equal(clock.pending(), 0)

    resolve(1)
    assert.equal(await pending.unwrap(), 1)
    tracked.onProgress({ progress: 0.5 })
    tracked.onSuccess({})
    tracked.onFinish({})
    assert.equal(api.show('late'), '')
    api.success('late too', { duration: 1000 })
    api.pause()
    api.resume()
    assert.deepEqual(api.store.getSnapshot().toasts, [])
    assert.equal(api.store.getSnapshot().queued, 0)
    assert.equal(clock.pending(), 0)
  })

  test('a non-string title is coerced, with one warning', ({ assert }) => {
    const { api } = setup()
    const warnings: unknown[] = []
    const warn = console.warn
    console.warn = (...a: unknown[]) => void warnings.push(a)
    try {
      api.show({ title: 'From object' } as never)
      api.success(42 as never)
      api.info({ nope: 1 } as never)
    } finally {
      console.warn = warn
    }
    assert.deepEqual(
      open(api).map((t) => t.title),
      ['From object', '42', '[object Object]']
    )
    assert.lengthOf(warnings, 1)
  })
})

test.group('toast.track', () => {
  test('shows a loading toast during the visit and keeps the visit options and callbacks', ({
    assert,
  }) => {
    const { api } = setup()
    const successes: unknown[] = []
    const callbacks = api.track(
      {
        loading: 'Saving…',
        success: 'Saved',
        error: (errors) => `Fix ${Object.keys(errors).length} fields`,
      },
      { preserveScroll: true, onSuccess: (page: unknown) => successes.push(page) }
    )
    assert.isTrue(callbacks.preserveScroll)

    callbacks.onStart({})
    assert.deepEqual(
      open(api).map((t) => [t.type, t.title]),
      [['loading', 'Saving…']]
    )
    callbacks.onSuccess({ component: 'Home' })
    callbacks.onFinish({})
    assert.deepEqual(
      open(api).map((t) => [t.type, t.title]),
      [['success', 'Saved']]
    )
    assert.deepEqual(successes, [{ component: 'Home' }])

    callbacks.onStart({})
    callbacks.onError({ name: 'Required', email: 'Invalid' })
    assert.deepEqual(
      open(api).map((t) => [t.type, t.title]),
      [['error', 'Fix 2 fields']]
    )
  })

  test('fills the loading toast with the upload progress and keeps the visit callback', ({
    assert,
  }) => {
    const { api } = setup()
    const progress: unknown[] = []
    const callbacks = api.track(
      { loading: 'Uploading report.pdf…', success: 'Report uploaded' },
      { onProgress: (p: unknown) => progress.push(p) }
    )
    callbacks.onStart({})
    assert.isNull(byTitle(api, 'Uploading report.pdf…')!.progress)

    // A percentage of 0 while the size is unknown shows no bar.
    const unknown = { progress: undefined, loaded: 600, total: undefined, percentage: 0 }
    callbacks.onProgress(unknown)
    assert.isNull(byTitle(api, 'Uploading report.pdf…')!.progress)
    assert.deepEqual(progress, [unknown])

    callbacks.onProgress({ progress: 0, loaded: 0, total: 1000, percentage: 0 })
    assert.equal(byTitle(api, 'Uploading report.pdf…')!.progress, 0)
    callbacks.onProgress({ progress: 0.25, loaded: 250, total: 1000, percentage: 25 })
    assert.equal(byTitle(api, 'Uploading report.pdf…')!.progress, 0.25)

    callbacks.onSuccess({ component: 'Reports' })
    assert.isNull(byTitle(api, 'Report uploaded')!.progress)
  })

  test('keeps the toast the server flashed with the id of the loading toast', ({ assert }) => {
    const { api, bindings } = setup()
    connectToastSources(api, bindings, 'notifications')
    const callbacks = api.track({ id: 'review', loading: 'Requesting review…' })
    callbacks.onStart({})
    // The flash of the response arrives before the visit's onSuccess.
    bindings.emitFlash({
      notifications: { toasts: [{ id: 'review', type: 'success', title: 'Review requested' }] },
    })
    callbacks.onSuccess({ component: 'Artboard' })
    callbacks.onFinish({})
    assert.deepEqual(
      open(api).map((t) => [t.id, t.type, t.title]),
      [['review', 'success', 'Review requested']]
    )
  })

  test('closes the loading toast when the visit is cancelled', ({ assert }) => {
    const { api } = setup()
    const callbacks = api.track({ loading: 'Saving…' })
    callbacks.onStart({})
    callbacks.onFinish({})
    assert.deepEqual(open(api), [])
  })
})

test.group('toast actions', (group) => {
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
    window.location.assign = (url: string | URL) => void assigned.push(String(url))
    return () => {
      window.open = realOpen
      window.location.assign = realAssign
    }
  })

  test('keeps the toast open with a pending action until onClick settles', async ({ assert }) => {
    const { clock, api } = setup()
    let resolve!: () => void
    let reject!: () => void
    const results = [
      new Promise<void>((_, fail) => (reject = fail)),
      new Promise<void>((done) => (resolve = done)),
    ]
    let calls = 0
    const reasons: string[] = []
    const id = api.show('Message archived', {
      duration: 1000,
      action: { label: 'Undo', onClick: () => results[calls++] },
      onClose: (r) => reasons.push(r),
    })

    api.runToastAction(id, 0)
    assert.equal(byTitle(api, 'Message archived')!.pendingAction, 0)
    // The running action holds the timer.
    clock.advance(5000)
    assert.isDefined(byTitle(api, 'Message archived'))

    // A second click while it runs is ignored.
    api.runToastAction(id, 0)
    assert.equal(calls, 1)

    reject()
    await flush()
    assert.isNull(byTitle(api, 'Message archived')!.pendingAction)

    api.runToastAction(id, 0)
    resolve()
    await flush()
    assert.isUndefined(byTitle(api, 'Message archived'))
    assert.deepEqual(reasons, ['action'])
  })

  test('dispatches events and keeps the toast open when asked', ({ assert }) => {
    const { api } = setup()
    const received: unknown[] = []
    const listener = (e: Event) => received.push((e as CustomEvent).detail)
    window.addEventListener('copy-import', listener)
    const id = api.show('Import ready', {
      action: { label: 'Copy ID', event: 'copy-import', payload: { id: 7 }, keepOpen: true },
    })
    api.runToastAction(id, 0)
    window.removeEventListener('copy-import', listener)
    assert.deepEqual(received, [{ id: 7 }])
    assert.isDefined(byTitle(api, 'Import ready'))

    const closing = api.show('Copied', { action: { label: 'Copy', event: 'copy-import' } })
    api.runToastAction(closing, 0)
    assert.isUndefined(byTitle(api, 'Copied'))
  })

  test('visits with Inertia and closes the toast only when the visit succeeds', ({ assert }) => {
    const { api, bindings } = setup()
    const id = api.show('Invoice sent', {
      actions: [
        {
          label: 'Unsend',
          url: '/invoices/7/unsend',
          method: 'post',
          data: { notify: false },
          preserveScroll: true,
        },
        { label: 'Download', url: '/invoices/7.pdf', external: true },
      ],
    })

    api.runToastAction(id, 0)
    assert.include(visit(bindings, 0), {
      url: '/invoices/7/unsend',
      method: 'post',
      preserveScroll: true,
    })
    assert.deepEqual(visit(bindings, 0).data, { notify: false })

    // A failed visit (no onSuccess) leaves the toast open for another try.
    visit(bindings, 0).onFinish!()
    assert.isNull(byTitle(api, 'Invoice sent')!.pendingAction)

    api.runToastAction(id, 0)
    visit(bindings, 1).onSuccess!({})
    visit(bindings, 1).onFinish!()
    assert.isUndefined(byTitle(api, 'Invoice sent'))

    const other = api.show('Invoice ready', {
      action: { label: 'Download', url: '/invoices/7.pdf', external: true },
    })
    api.runToastAction(other, 0)
    assert.deepEqual(opened, [['/invoices/7.pdf', '_self', 'noopener']])
    assert.isUndefined(byTitle(api, 'Invoice ready'))
  })

  test('leaves a toast that replaced the running one by its id open', ({ assert }) => {
    const { api, bindings } = setup()
    const id = api.loading('Importing', {
      id: 'import-1',
      action: { label: 'Cancel', url: '/imports/1/cancel', method: 'post' },
    })
    api.runToastAction(id, 0)
    // The endpoint flashes its confirmation with the same id before the visit finishes.
    api.success('Import cancelled', { id: 'import-1' })
    visit(bindings, 0).onSuccess!({})
    visit(bindings, 0).onFinish!()
    assert.isDefined(byTitle(api, 'Import cancelled'))
  })

  test('settles only the run that is still running on the toast', async ({ assert }) => {
    const { api } = setup()
    const resolvers: Array<() => void> = []
    const onClick = () => new Promise<void>((done) => resolvers.push(done))
    const id = api.show('Syncing', { id: 'sync-1', action: { label: 'Retry', onClick } })

    api.runToastAction(id, 0)
    api.show('Sync failed', { id: 'sync-1', action: { label: 'Retry', onClick } })
    api.runToastAction(id, 0)
    api.update(id, { description: 'Retrying' })

    resolvers[0]()
    await flush()
    assert.equal(byTitle(api, 'Sync failed')!.pendingAction, 0)

    resolvers[1]()
    await flush()
    assert.isUndefined(byTitle(api, 'Sync failed'))
  })

  test('never runs a javascript: url, even from a toast made in the browser', ({ assert }) => {
    const { api, bindings } = setup()
    const warn = console.warn
    console.warn = () => {}
    try {
      const id = api.show('Hacked', { action: { label: 'Run', url: 'javascript:alert(1)' } })
      api.runToastAction(id, 0)
      // The action was dropped at normalization; a bypass through runAction is refused too.
    } finally {
      console.warn = warn
    }
    assert.lengthOf(bindings.visits, 0)
    assert.lengthOf(assigned, 0)
    assert.lengthOf(opened, 0)
  })

  test('a store without bindings follows GET links in the browser and fails other methods', ({
    assert,
  }) => {
    const api = createToastApi({ ...fakeClock(), settings: { removeDelay: 0 } })
    const id = api.show('Done', {
      actions: [
        { label: 'View', url: '/x' },
        { label: 'Undo', url: '/undo', method: 'post' },
      ],
    })
    api.runToastAction(id, 1)
    assert.isDefined(byTitle(api, 'Done'))
    api.runToastAction(id, 0)
    assert.deepEqual(assigned, ['/x'])
    assert.isUndefined(byTitle(api, 'Done'))
  })

  test('ignores unknown ids, indexes and closing toasts', ({ assert }) => {
    const { api, bindings } = setup()
    api.runToastAction('missing', 0)
    const id = api.show('a', { action: { label: 'Go', url: '/go' } })
    api.runToastAction(id, 3)
    assert.lengthOf(bindings.visits, 0)
  })
})

import { test } from '@japa/runner'

import { getNotificationsClient, initNotifications } from '../../src/client/core/init.ts'
import type { ActionData } from '../../src/wire.ts'
import { fakeBindings } from './helpers.ts'

type Facade = typeof import('../../src/client/core/facade.ts')

/**
 * A fresh copy of the facade, with its own "warned once" flags: the warnings
 * are once per process, and the React entry's tests count them from the
 * shared copy. The copy still reads the shared client (`init.ts`).
 */
async function freshFacade(): Promise<Facade> {
  const url = new URL('../../src/client/core/facade.ts', import.meta.url)
  url.search = `fresh=${Math.random()}`
  return (await import(url.href)) as Facade
}

function captureWarnings() {
  const warnings: unknown[][] = []
  const original = console.warn
  console.warn = (...args: unknown[]) => warnings.push(args)
  return { warnings, restore: () => (console.warn = original) }
}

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

function boot() {
  const bindings = fakeBindings()
  const client = initNotifications(bindings, { crossTab: false })
  return { bindings, client }
}

test.group('core facade | before initNotifications', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('toast calls are dropped with one warning, ids are empty', async ({ assert }) => {
    const { toast } = await freshFacade()
    const { warnings, restore } = captureWarnings()
    try {
      assert.equal(toast('a'), '')
      assert.equal(toast.show('a'), '')
      assert.equal(toast.info('a'), '')
      assert.equal(toast.success('a'), '')
      assert.equal(toast.error('a'), '')
      assert.isUndefined(toast.update('x', { title: 'b' }))
      assert.isUndefined(toast.dismiss())
      assert.isNull(toast.timer('x'))
      toast.pause()
      toast.resume()
      toast.runAction('x', 0)
      toast.fromHeaders({})
    } finally {
      restore()
    }
    assert.lengthOf(warnings, 1)
    assert.match(String(warnings[0][0]), /toast called before initNotifications/)
  })

  test('promise still runs the work; a rejection is not unhandled', async ({ assert }) => {
    const { toast } = await freshFacade()
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    const { warnings, restore } = captureWarnings()
    try {
      const ran = toast.promise(() => Promise.resolve(7), { loading: 'L' })
      assert.equal(ran.id, '')
      assert.equal(await ran.unwrap(), 7)
      const failed = toast.promise(Promise.reject(new Error('no')), { loading: 'L' })
      const thrown = toast.promise(
        () => {
          throw new Error('sync')
        },
        { loading: 'L' }
      )
      await new Promise((resolve) => setTimeout(resolve, 10))
      await assert.rejects(() => failed.unwrap(), 'no')
      await assert.rejects(() => thrown.unwrap(), 'sync')
    } finally {
      restore()
      process.off('unhandledRejection', onUnhandled)
    }
    assert.lengthOf(unhandled, 0)
    assert.lengthOf(warnings, 1)
  })

  test("track keeps the visit's options and calls its own callbacks", async ({ assert }) => {
    const { toast } = await freshFacade()
    const { restore } = captureWarnings()
    const calls: string[] = []
    try {
      const visit = toast.track(
        { loading: 'L' },
        { preserveScroll: true, onSuccess: () => calls.push('success') }
      )
      assert.isTrue(visit.preserveScroll)
      visit.onStart({})
      visit.onSuccess({})
      visit.onFinish({})
    } finally {
      restore()
    }
    assert.deepEqual(calls, ['success'])
  })

  test('runActiveAction is dropped with its own single warning', async ({ assert }) => {
    const { runActiveAction, toast } = await freshFacade()
    const { warnings, restore } = captureWarnings()
    try {
      runActiveAction(action('/a'))
      runActiveAction(action('/b'))
      toast('a')
    } finally {
      restore()
    }
    assert.lengthOf(warnings, 2)
    assert.match(String(warnings[0][0]), /runAction called before initNotifications/)
  })
})

test.group('core facade | after initNotifications', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('toast reaches the active client', async ({ assert }) => {
    const { toast } = await freshFacade()
    const { client } = boot()
    toast('Plain')
    const id = toast.loading('Working')
    toast.update(id, { title: 'Still working' })
    assert.deepEqual(
      client.toast.store.getSnapshot().toasts.map((t) => [t.type, t.title]),
      [
        ['info', 'Plain'],
        ['loading', 'Still working'],
      ]
    )
  })

  test('runActiveAction visits through the active client', async ({ assert }) => {
    const { runActiveAction } = await freshFacade()
    const { bindings } = boot()
    runActiveAction(action('/somewhere'))
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/somewhere']
    )
  })

  test('the shared facade is the one the React entry exports', async ({ assert }) => {
    const core = await import('../../src/client/core/facade.ts')
    const react = await import('../../src/client/react/index.ts')
    assert.strictEqual(react.toast, core.toast)
    assert.strictEqual(react.runAction, core.runActiveAction)
  })
})

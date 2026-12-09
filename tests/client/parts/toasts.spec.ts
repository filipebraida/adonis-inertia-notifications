import { test } from '@japa/runner'

import { getNotificationsClient } from '../../../src/client/core/init.ts'
import { counts } from '../../../src/client/parts/counts.ts'
import { toasts } from '../../../src/client/parts/toasts.ts'
import { TOASTS_HEADER } from '../../../src/wire.ts'
import { fakeBindings } from '../helpers.ts'
import { boot, captureWarnings, shownToasts } from './boot.ts'

const toastFixture = { id: 't1', type: 'success', title: 'Saved', duration: null }

type Facade = typeof import('../../../src/client/core/facade.ts')

/** A copy of the facade with its own "warned once" flag. */
async function freshFacade(): Promise<Facade> {
  const url = new URL('../../../src/client/core/facade.ts', import.meta.url)
  url.search = `fresh=${Math.random()}`
  return (await import(url.href)) as Facade
}

test.group('toasts part', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('alone, it takes flash and header toasts under its flash key', ({ assert }) => {
    const { client, bindings } = boot([toasts()], fakeBindings(), 'notes')
    assert.isUndefined(client.counts)
    assert.isUndefined(client.inbox)
    bindings.emitFlash({ notifications: { toasts: [toastFixture] } })
    assert.deepEqual(shownToasts(client), [])
    bindings.emitFlash({ notes: { toasts: [toastFixture] } })
    assert.deepEqual(shownToasts(client), ['Saved'])

    const header = Buffer.from(JSON.stringify([{ ...toastFixture, id: 't2' }])).toString('base64')
    bindings.emitHttpResponse({
      status: 200,
      headers: { [TOASTS_HEADER.toLowerCase()]: header },
      data: null,
    })
    assert.lengthOf(shownToasts(client), 2)
  })

  test('limit and the other settings reach the store', ({ assert }) => {
    const { client } = boot([toasts({ limit: 2, overflow: 'drop-oldest' })])
    client.toast!.info('a')
    client.toast!.info('b')
    client.toast!.info('c')
    assert.deepEqual(shownToasts(client), ['b', 'c'])
  })

  test('errorToasts is off by default, on by option, and swapped by configure()', ({ assert }) => {
    const failure = { status: 500, headers: {}, data: '<h1>Server Error</h1>' }
    const fail = (b: ReturnType<typeof fakeBindings>) => {
      b.emitRequestFailure({ type: 'response', url: '/reports', response: failure })
      return b.emitHttpException(failure)
    }
    const { client, bindings } = boot([toasts()], fakeBindings())
    assert.isTrue(fail(bindings))
    assert.deepEqual(shownToasts(client), [])

    client.configure({ errorToasts: true })
    assert.isFalse(fail(bindings))
    assert.lengthOf(shownToasts(client), 1)
    client.destroy()

    const on = boot([toasts({ errorToasts: true })], fakeBindings())
    assert.isFalse(fail(on.bindings))
  })

  test('destroy releases every listener and clears the toasts', ({ assert }) => {
    const bindings = fakeBindings()
    const { client } = boot([toasts({ errorToasts: true })], bindings)
    client.toast!.info('stays?', { duration: 10 })
    client.destroy()
    assert.equal(bindings.listenerCount(), 0)
    assert.lengthOf(client.toast!.store.getSnapshot().toasts, 0)
  })

  test('the toast() facade without the toasts part warns once, naming the part, and does nothing', async ({
    assert,
  }) => {
    const facade = await freshFacade()
    boot([counts()])
    const { warnings, restore } = captureWarnings()
    try {
      assert.equal(facade.toast('hi'), '')
      assert.equal(facade.toast.success('hi'), '')
      assert.deepEqual(warnings, [
        [
          `[adonis-inertia-notifications] toast() needs the "toasts" part: add toasts() from 'adonis-inertia-notifications/client/toasts'`,
        ],
      ])
    } finally {
      restore()
    }
  })
})

import { test } from '@japa/runner'

import {
  sharedActionsOf,
  toastActionsOf,
  viewActionsOf,
} from '../../src/client/core/bound_actions.ts'
import { getNotificationsClient } from '../../src/client/core/init.ts'
import type { ActionData } from '../../src/wire.ts'
import { fakeBindings, initAll } from './helpers.ts'

function boot() {
  const bindings = fakeBindings()
  const client = initAll(bindings, { crossTab: false })
  return { bindings, client }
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

test.group('bound actions', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('the shared actions keep their identity per inbox', ({ assert }) => {
    const { client } = boot()
    const a = sharedActionsOf(client.inbox, client.bindings)
    assert.strictEqual(sharedActionsOf(client.inbox, client.bindings), a)
    assert.strictEqual(a.read, client.inbox.read)
    assert.strictEqual(a.clearActionError, client.inbox.clearError)
    client.destroy()
    const other = boot().client
    assert.notStrictEqual(sharedActionsOf(other.inbox, other.bindings), a)
  })

  test("runAction visits through the client's bindings", ({ assert }) => {
    const { client, bindings } = boot()
    sharedActionsOf(client.inbox, client.bindings).runAction(action('/there'))
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/there']
    )
  })

  test('the view actions keep their identity per view and are scoped to it', async ({ assert }) => {
    const { client } = boot()
    const view = client.inbox.view('side')
    const calls: unknown[][] = []
    const inbox = {
      ...client.inbox,
      markAllRead: async (...args: unknown[]) => void calls.push(['read', ...args]),
      markAllSeen: async (...args: unknown[]) => void calls.push(['seen', ...args]),
      archiveAll: async (...args: unknown[]) => void calls.push(['archive', ...args]),
    }
    const a = viewActionsOf(inbox, view)
    assert.strictEqual(viewActionsOf(inbox, view), a)
    assert.notStrictEqual(viewActionsOf(inbox, client.inbox.view('default')), a)
    assert.strictEqual(a.load, view.load)
    assert.strictEqual(a.showPending, view.showPending)
    await a.markAllRead({ category: 'c', view: 'other' } as { category: string })
    await a.markAllSeen()
    await a.archiveAll({ onlyRead: true })
    assert.deepEqual(calls, [
      ['read', { category: 'c', view: 'side' }],
      ['seen', { view: 'side' }],
      ['archive', { onlyRead: true, view: 'side' }],
    ])
  })

  test('the toast actions keep their identity per toast store, without setup functions', ({
    assert,
  }) => {
    const { client } = boot()
    const a = toastActionsOf(client.toast)
    assert.strictEqual(toastActionsOf(client.toast), a)
    assert.strictEqual(a.success, client.toast.success)
    for (const name of ['store', 'clear', 'destroy', 'configure']) {
      assert.notProperty(a, name)
    }
  })
})

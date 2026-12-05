import { test } from '@japa/runner'
import { act, cleanup, render } from '@testing-library/react'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import { NotificationList } from '../../../src/client/react/index.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ID1, counts, item, ok, prop, tick } from '../inbox_setup.ts'

/**
 * Task 1 review m1: the list page's claim on failed actions lives with the
 * inbox, not with the controller of one view, so switching the `view` prop
 * of a mounted list keeps a failed action's message on screen.
 */
test.group('NotificationList | lifetimes', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  test('a change of the view prop keeps a failed action’s message; leaving clears it', async ({
    assert,
  }) => {
    const bindings = fakeBindings()
    bindings.respond((req) =>
      req.method === 'get' && req.url.startsWith(BASE)
        ? ok({ items: [item(ID1)], nextCursor: null, counts: counts(1, 1) })
        : { status: 500, headers: {}, data: {} }
    )
    const client = initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
    await act(async () => bindings.emitPage({ inbox: prop({ counts: counts(1, 1) }) }))
    const view = render(<NotificationList view="first" syncUrl={false} />)
    await act(async () => {
      await tick()
      await client.inbox.read(ID1)
    })
    assert.isNotNull(client.inbox.store.getSnapshot().actionError)
    await act(async () => {
      view.rerender(<NotificationList view="second" syncUrl={false} />)
      await tick()
    })
    assert.isNotNull(client.inbox.store.getSnapshot().actionError)
    // Still claimed: no toast doubles the banner.
    assert.lengthOf(client.toast.store.getSnapshot().toasts, 0)
    view.unmount()
    assert.isNull(client.inbox.store.getSnapshot().actionError)
  })
})

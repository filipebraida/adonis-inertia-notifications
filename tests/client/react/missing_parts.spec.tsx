import { test } from '@japa/runner'
import { act, cleanup, render } from '@testing-library/react'
import type { ReactNode } from 'react'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import {
  NotificationCenter,
  NotificationPreferences,
  PushDevices,
  Toaster,
  usePush,
} from '../../../src/client/react/index.ts'
import { counts } from '../../../src/client/parts/counts.ts'
import { preferences } from '../../../src/client/parts/preferences.ts'
import { toasts } from '../../../src/client/parts/toasts.ts'
import { digestTable } from './digest_fixtures.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ok, prop, tick } from '../inbox_setup.ts'

/** What rendering `tree` threw, with React's own error log kept quiet. */
function thrownBy(tree: ReactNode): string | null {
  const original = console.error
  console.error = () => {}
  try {
    render(tree)
    return null
  } catch (error) {
    return (error as Error).message
  } finally {
    console.error = original
  }
}

function PushState() {
  usePush()
  return null
}

test.group('React components and the parts they read', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  test('a toast-only client renders the Toaster', ({ assert }) => {
    initNotifications(fakeBindings(), { parts: [toasts()] })
    assert.isNull(thrownBy(<Toaster />))
  })

  test('the center on a client without inbox names the part to add', ({ assert }) => {
    initNotifications(fakeBindings(), { parts: [toasts()] })
    assert.equal(
      thrownBy(<NotificationCenter />),
      `[adonis-inertia-notifications] NotificationCenter needs the "inbox" part: add inbox() from 'adonis-inertia-notifications/client/inbox'`
    )
  })

  test('usePush and PushDevices without push name the part', ({ assert }) => {
    initNotifications(fakeBindings(), { parts: [counts(), preferences()] })
    const message = thrownBy(<PushState />)
    assert.include(message, 'usePush() needs the "push" part')
    assert.include(thrownBy(<PushDevices />), 'needs the "push" part')
  })

  test('the preferences screen without push shows the table and no device control', async ({
    assert,
  }) => {
    const bindings = fakeBindings()
    bindings.respond(() => ok(digestTable({ notificationHours: null })))
    initNotifications(bindings, { parts: [counts(), preferences()] })
    await act(async () => bindings.emitPage({ inbox: prop({ preferences: true }) }))
    const view = render(<NotificationPreferences />)
    await act(async () => tick())
    assert.isNotNull(view.container.querySelector('[data-inbox-preference-category="billing"]'))
    assert.isNull(view.container.querySelector('[data-inbox-push-device]'))
    assert.isTrue(bindings.requests.some((req) => req.url === `${BASE}/preferences`))
  })
})

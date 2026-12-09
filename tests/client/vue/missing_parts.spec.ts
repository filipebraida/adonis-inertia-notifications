import { test } from '@japa/runner'
import { defineComponent, h, type VNode } from 'vue'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import { counts } from '../../../src/client/parts/counts.ts'
import { preferences } from '../../../src/client/parts/preferences.ts'
import { toasts } from '../../../src/client/parts/toasts.ts'
import {
  NotificationCenter,
  NotificationPreferences,
  PushDevices,
  Toaster,
  usePush,
} from '../../../src/client/vue/index.ts'
import { digestTable } from '../react/digest_fixtures.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ok, prop } from '../inbox_setup.ts'
import { cleanupVue, flush, mountVue } from './harness.ts'

/** What mounting `tree` threw, or null. */
function thrownBy(tree: () => VNode): string | null {
  try {
    mountVue(tree).unmount()
    return null
  } catch (error) {
    return (error as Error).message
  }
}

const PushState = defineComponent({
  setup() {
    usePush()
    return () => null
  },
})

test.group('Vue components and the parts they read', (group) => {
  group.each.teardown(() => {
    cleanupVue()
    getNotificationsClient()?.destroy()
  })

  test('a toast-only client renders the Toaster', ({ assert }) => {
    initNotifications(fakeBindings(), { parts: [toasts()] })
    assert.isNull(thrownBy(() => h(Toaster)))
  })

  test('the center on a client without inbox names the part to add', ({ assert }) => {
    initNotifications(fakeBindings(), { parts: [toasts()] })
    assert.equal(
      thrownBy(() => h(NotificationCenter)),
      `[adonis-inertia-notifications] NotificationCenter needs the "inbox" part: add inbox() from 'adonis-inertia-notifications/client/inbox'`
    )
  })

  test('usePush and PushDevices without push name the part', ({ assert }) => {
    initNotifications(fakeBindings(), { parts: [counts(), preferences()] })
    assert.include(
      thrownBy(() => h(PushState)),
      'usePush() needs the "push" part'
    )
    assert.include(
      thrownBy(() => h(PushDevices)),
      'PushDevices needs the "push" part'
    )
  })

  test('the preferences screen without push shows the table and no device control', async ({
    assert,
  }) => {
    const bindings = fakeBindings()
    bindings.respond(() => ok(digestTable({ notificationHours: null })))
    initNotifications(bindings, { parts: [counts(), preferences()] })
    bindings.emitPage({ inbox: prop({ preferences: true }) })
    const { container, unmount } = mountVue(() => h(NotificationPreferences))
    await flush()
    assert.isNotNull(container.querySelector('[data-inbox-preference-category="billing"]'))
    assert.isNull(container.querySelector('[data-inbox-push-device]'))
    assert.isTrue(bindings.requests.some((req) => req.url === `${BASE}/preferences`))
    unmount()
  })
})

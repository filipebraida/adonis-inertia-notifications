import { test } from '@japa/runner'
import { defineComponent, h, type VNode } from 'vue'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import { counts } from '../../../src/client/parts/counts.ts'
import { item } from '../../../src/client/parts/item.ts'
import { preferences } from '../../../src/client/parts/preferences.ts'
import { toasts } from '../../../src/client/parts/toasts.ts'
import {
  NotificationCenter,
  NotificationList,
  NotificationPreferences,
  PushDevices,
  Toaster,
  usePush,
} from '../../../src/client/vue/index.ts'
import { forgetPanel, loadPanel } from '../../../src/client/vue/notification_center.ts'
import { digestTable } from '../react/digest_fixtures.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ID1, item as row, ok, prop } from '../inbox_setup.ts'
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

/** The window and document listeners `fn` adds and leaves in place. */
async function listenersLeftBy(fn: () => Promise<void>): Promise<string[]> {
  const left: string[] = []
  const targets = [window, document] as EventTarget[]
  const add = targets.map((target) => target.addEventListener)
  const remove = targets.map((target) => target.removeEventListener)
  targets.forEach((target, index) => {
    target.addEventListener = function (this: EventTarget, type: string, ...rest: unknown[]) {
      left.push(type)
      return (add[index] as (...args: unknown[]) => void).call(this, type, ...rest)
    } as EventTarget['addEventListener']
    target.removeEventListener = function (this: EventTarget, type: string, ...rest: unknown[]) {
      const at = left.indexOf(type)
      if (at !== -1) left.splice(at, 1)
      return (remove[index] as (...args: unknown[]) => void).call(this, type, ...rest)
    } as EventTarget['removeEventListener']
  })
  try {
    await fn()
  } finally {
    targets.forEach((target, index) => {
      target.addEventListener = add[index]
      target.removeEventListener = remove[index]
    })
  }
  return left
}

test.group('Vue components and the parts they read', (group) => {
  group.each.teardown(() => {
    cleanupVue()
    getNotificationsClient()?.destroy()
  })

  test('a toast-only client renders the Toaster', ({ assert }) => {
    initNotifications(fakeBindings(), { parts: [toasts()] })
    assert.isNull(thrownBy(() => h(Toaster)))
  })

  test('the center on a client without counts names the part to add', ({ assert }) => {
    initNotifications(fakeBindings(), { parts: [toasts()] })
    assert.equal(
      thrownBy(() => h(NotificationCenter)),
      `[adonis-inertia-notifications] NotificationCenter needs the "counts" part: add counts() from 'adonis-inertia-notifications/client/counts'`
    )
  })

  test('the list starts the inbox part on a client made without it', async ({ assert }) => {
    const bindings = fakeBindings()
    bindings.respond(() => ok({ items: [row(ID1, { title: 'One' })], nextCursor: null }))
    initNotifications(bindings, { parts: [counts(), item()] })
    bindings.emitPage({ inbox: prop() })
    const { container } = mountVue(() => h(NotificationList))
    await flush()
    assert.isTrue(getNotificationsClient()!.has('inbox'))
    assert.isNotNull(container.querySelector('[data-inbox-page]'))
  })

  test('the center starts the inbox part with its panel, not before', async ({ assert }) => {
    forgetPanel()
    initNotifications(fakeBindings(), { parts: [counts(), item()] })
    // The panel opens with the Popover API only, which happy-dom lacks.
    const proto = HTMLElement.prototype as { showPopover?: () => void }
    proto.showPopover = () => {}
    try {
      const { container } = mountVue(() => h(NotificationCenter))
      await flush()
      assert.isFalse(getNotificationsClient()!.has('inbox'))
      container
        .querySelector<HTMLElement>('[data-inbox-bell]')!
        .dispatchEvent(new FocusEvent('focus'))
      await loadPanel()
      await flush()
    } finally {
      delete proto.showPopover
    }
    assert.isTrue(getNotificationsClient()!.has('inbox'))
  })

  test('the preferences screen starts the preferences part on a client made without it', async ({
    assert,
  }) => {
    const bindings = fakeBindings()
    bindings.respond(() => ok(digestTable({ notificationHours: null })))
    initNotifications(bindings, { parts: [counts()] })
    bindings.emitPage({ inbox: prop({ preferences: true }) })
    const { container } = mountVue(() => h(NotificationPreferences))
    await flush()
    assert.isTrue(getNotificationsClient()!.has('preferences'))
    assert.isNotNull(container.querySelector('[data-inbox-preference-category="billing"]'))
  })

  test('the list on a client without counts names the part the lists need', ({ assert }) => {
    initNotifications(fakeBindings(), { parts: [toasts()] })
    assert.include(
      thrownBy(() => h(NotificationList)),
      'the "inbox" part needs "counts"'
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
    const left = await listenersLeftBy(async () => {
      const { container, unmount } = mountVue(() => h(NotificationPreferences))
      await flush()
      assert.isNotNull(container.querySelector('[data-inbox-preference-category="billing"]'))
      assert.isNull(container.querySelector('[data-inbox-push-device]'))
      unmount()
    })
    // No push store, and no inert counts behind one, left listening.
    assert.deepEqual(left, [])
    assert.isTrue(bindings.requests.some((req) => req.url === `${BASE}/preferences`))
  })
})

import { test } from '@japa/runner'
import { defineComponent, h, type VNode } from 'vue'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import { allParts } from '../../../src/client/parts/all.ts'
import { resetTranslations, trans } from '../../../src/client/ui/translations.ts'
import {
  NotificationCenter,
  NotificationsProvider,
  Toaster,
  useCounts,
} from '../../../src/client/vue/index.ts'
import { fakeBindings } from '../helpers.ts'
import { ownTextsScenarios } from '../own_texts.ts'
import { frameworks } from '../parity/driver.ts'
import { counts as countsOf, prop } from '../inbox_setup.ts'
import { cleanupVue, hydrateVue, renderVueToString } from './harness.ts'

/** A bell of the app's own, on the counts alone. */
const Bell = defineComponent({
  setup() {
    const { counts, signedOut, ready } = useCounts()
    return () =>
      h(
        'span',
        {
          'data-bell': '',
          'data-ready': String(ready.value),
          'data-signed-out': String(signedOut.value),
        },
        String(counts.value.unseen)
      )
  },
})

/**
 * A server render has no client: each component stands on an inert copy of
 * the one part it reads, and the browser's client, with every part, hydrates
 * that markup as is.
 */
test.group('Vue server render without a client', (group) => {
  group.each.teardown(() => {
    cleanupVue()
    getNotificationsClient()?.destroy()
  })

  const cases: Array<[string, () => VNode]> = [
    ['Toaster', () => h(Toaster)],
    ['NotificationCenter', () => h(NotificationCenter)],
    ['useCounts', () => h(Bell)],
  ]

  for (const [name, tree] of cases) {
    test(`${name}: rendered with no client, hydrated by a full client without a mismatch`, async ({
      assert,
    }) => {
      const html = await renderVueToString(tree)
      // The server made no client of its own.
      assert.isNull(getNotificationsClient())
      initNotifications(fakeBindings(), { parts: allParts({ crossTab: false }) })
      const run = await hydrateVue(html, tree)
      assert.deepEqual(run.warnings, [])
      run.unmount()
    })
  }

  test('useCounts in the provider: the server shows the count of the page, and hydration keeps it', async ({
    assert,
  }) => {
    const page = { url: '/', props: { inbox: prop({ counts: countsOf(4, 4, 1) }) } }
    const tree = () => h(NotificationsProvider, { page }, () => h(Bell))
    const html = await renderVueToString(tree)
    assert.include(html, 'data-ready="true"')
    assert.include(html, '>4</span>')
    assert.isNull(getNotificationsClient())
    initNotifications(fakeBindings(), { parts: allParts({ crossTab: false }) })
    const run = await hydrateVue(html, tree)
    assert.deepEqual(run.warnings, [])
    run.unmount()
  })

  test('a server render with no client brings its own English texts', async ({ assert }) => {
    resetTranslations()
    try {
      await renderVueToString(() => h(Toaster))
      assert.equal(trans('toaster_label'), 'Notifications')
      assert.equal(trans('toast_type_error'), 'Error')
      const html = await renderVueToString(() => h(NotificationCenter))
      assert.include(html, 'aria-label="Notifications"')
      // The bell alone registers no inbox text.
      assert.equal(trans('inbox_load_more'), 'inbox_load_more')
    } finally {
      resetTranslations()
    }
  })
})

ownTextsScenarios(frameworks.find((fw) => fw.name === 'vue')!)

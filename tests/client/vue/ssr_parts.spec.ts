import { test } from '@japa/runner'
import { h, type VNode } from 'vue'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import { allParts } from '../../../src/client/parts/all.ts'
import { NotificationCenter, Toaster } from '../../../src/client/vue/index.ts'
import { fakeBindings } from '../helpers.ts'
import { cleanupVue, hydrateVue, renderVueToString } from './harness.ts'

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
})

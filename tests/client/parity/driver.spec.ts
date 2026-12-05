import { test } from '@japa/runner'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings } from '../helpers.ts'
import { cleanupFrameworks, frameworks } from './driver.ts'

/**
 * The driver itself: what one framework reports while a scenario runs fails
 * the scenario, as Vue's warnings do, so a behaviour that shows only as a
 * warning cannot pass parity.
 */
test.group('parity driver', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  // Fails if the React side lets through what React logs (an update during
  // another component's render, a missing key, an `act` warning).
  test('react: an error React logs while a scenario runs fails its cleanup', async ({ assert }) => {
    const react = frameworks.find((fw) => fw.name === 'react')!
    initCore(fakeBindings(), { realtime: fakeAdapter(), crossTab: false })
    const original = console.error
    console.error = () => {}
    try {
      const view = await react.mount('Toaster', {})
      await react.act(() =>
        console.error('Warning: Each child in a list should have a unique "key" prop.')
      )
      await view.unmount().catch(() => {})
    } finally {
      console.error = original
    }
    assert.throws(() => cleanupFrameworks(), /unique "key" prop/)
    // Reported once: the next scenario starts clean.
    assert.doesNotThrow(() => cleanupFrameworks())
  })
})

import { test } from '@japa/runner'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings } from '../helpers.ts'
import { cleanupFrameworks, frameworks, takeReactErrors } from './driver.ts'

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

  // Final re-review m3: a scenario that expects a log (the library's own,
  // such as a failed realtime subscribe) takes it; anything else still fails.
  test('react: a scenario takes the errors it expects; the others still fail its cleanup', async ({
    assert,
  }) => {
    const react = frameworks.find((fw) => fw.name === 'react')!
    initCore(fakeBindings(), { realtime: fakeAdapter(), crossTab: false })
    const original = console.error
    console.error = () => {}
    try {
      const view = await react.mount('Toaster', {})
      await react.act(() => {
        console.error('[adonis-inertia-notifications] subscribe failed')
        console.error('Warning: Each child in a list should have a unique "key" prop.')
      })
      await view.unmount().catch(() => {})
    } finally {
      console.error = original
    }
    assert.deepEqual(takeReactErrors(/subscribe failed/), [
      '[adonis-inertia-notifications] subscribe failed',
    ])
    assert.throws(() => cleanupFrameworks(), /unique "key" prop/)
    // Taken without a pattern: every error, and the cleanup passes.
    const again = await react.mount('Toaster', {})
    console.error = () => {}
    try {
      await react.act(() => console.error('expected'))
    } finally {
      console.error = original
    }
    await again.unmount()
    assert.deepEqual(takeReactErrors(), ['expected'])
    assert.doesNotThrow(() => cleanupFrameworks())
  })
})

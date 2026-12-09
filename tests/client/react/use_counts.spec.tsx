import { test } from '@japa/runner'
import { act, cleanup, render } from '@testing-library/react'
import type { ReactNode } from 'react'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import { counts } from '../../../src/client/parts/counts.ts'
import { toasts } from '../../../src/client/parts/toasts.ts'
import { useCounts } from '../../../src/client/react/index.ts'
import { fakeBindings } from '../helpers.ts'
import { ID1, counts as countsOf, prop } from '../inbox_setup.ts'

function Bell() {
  const { counts: c, signedOut, ready } = useCounts()
  return (
    <span data-bell="" data-signed-out={String(signedOut)} data-ready={String(ready)}>
      {c.unseen > 0 ? c.unseen : ''}
    </span>
  )
}

const bell = () => document.querySelector<HTMLElement>('[data-bell]')!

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

test.group('React useCounts', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  test('follows the counts part: an arrival updates the badge', async ({ assert }) => {
    const bindings = fakeBindings()
    const client = initNotifications(bindings, { parts: [counts()] })
    render(<Bell />)
    assert.equal(bell().dataset.ready, 'false')
    assert.equal(bell().textContent, '')

    await act(async () => bindings.emitPage({ inbox: prop({ counts: countsOf(2, 2, 1) }) }))
    assert.equal(bell().dataset.ready, 'true')
    assert.equal(bell().textContent, '2')

    await act(() =>
      client.counts!.receive({ event: 'arrived', id: ID1, counts: countsOf(3, 3, 2) })
    )
    assert.equal(bell().textContent, '3')
  })

  test('signedOut once the prop is null', async ({ assert }) => {
    const bindings = fakeBindings()
    const client = initNotifications(bindings, { parts: [counts()] })
    render(<Bell />)
    await act(async () => bindings.emitPage({ inbox: prop({ counts: countsOf(2, 2, 1) }) }))
    assert.equal(bell().dataset.signedOut, 'false')

    await act(async () => client.counts!.hydrate(null))
    assert.equal(bell().dataset.signedOut, 'true')
    assert.equal(bell().dataset.ready, 'false')
    assert.equal(bell().textContent, '')
  })

  test('without the counts part it names the part to add', ({ assert }) => {
    initNotifications(fakeBindings(), { parts: [toasts()] })
    assert.equal(
      thrownBy(<Bell />),
      `[adonis-inertia-notifications] useCounts() needs the "counts" part: add counts() from 'adonis-inertia-notifications/client/counts'`
    )
  })
})

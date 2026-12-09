import { test } from '@japa/runner'
import { act, cleanup } from '@testing-library/react'
import type { ReactNode } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import {
  NotificationCenter,
  NotificationsProvider,
  Toaster,
  useCounts,
} from '../../../src/client/react/index.ts'
import { allParts } from '../../../src/client/parts/all.ts'
import { resetTranslations, trans } from '../../../src/client/ui/translations.ts'
import { fakeBindings } from '../helpers.ts'
import { ownTextsScenarios } from '../own_texts.ts'
import { frameworks } from '../parity/driver.ts'
import { counts as countsOf, prop } from '../inbox_setup.ts'

/**
 * A server render has no client: each component stands on an inert copy of
 * the one part it reads, and the browser's client, with every part, hydrates
 * that markup as is.
 */

/** A bell of the app's own, on the counts alone. */
function Bell() {
  const { counts, signedOut, ready } = useCounts()
  return (
    <span data-bell="" data-ready={String(ready)} data-signed-out={String(signedOut)}>
      {counts.unseen}
    </span>
  )
}

/** Runs `fn` as if on a server: no `window` and no `document` globals. */
function withoutWindow<T>(fn: () => T): T {
  const names = ['window', 'document'] as const
  const descriptors = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name)!)
  for (const name of names) Reflect.deleteProperty(globalThis, name)
  try {
    return fn()
  } finally {
    names.forEach((name, index) => Object.defineProperty(globalThis, name, descriptors[index]))
  }
}

/** Hydrates `html` with `tree` under a client of every part; what React reported. */
async function hydrate(html: string, tree: ReactNode) {
  initNotifications(fakeBindings(), { parts: allParts({ crossTab: false }) })
  const container = document.createElement('div')
  document.body.append(container)
  container.innerHTML = html
  const errors: string[] = []
  const original = console.error
  console.error = (...args: unknown[]) => errors.push(args.map(String).join(' '))
  let root: ReturnType<typeof hydrateRoot> | undefined
  try {
    await act(async () => {
      root = hydrateRoot(container, tree, {
        onRecoverableError: (error) => errors.push(String(error)),
      })
    })
  } finally {
    console.error = original
  }
  await act(async () => root!.unmount())
  container.remove()
  return errors
}

test.group('React server render without a client', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  const cases: Array<[string, () => ReactNode]> = [
    ['Toaster', () => <Toaster />],
    ['NotificationCenter', () => <NotificationCenter />],
    ['useCounts', () => <Bell />],
  ]

  for (const [name, tree] of cases) {
    test(`${name}: rendered with no client, hydrated by a full client without a mismatch`, async ({
      assert,
    }) => {
      const html = withoutWindow(() => renderToString(tree()))
      // The server made no client of its own.
      assert.isNull(getNotificationsClient())
      const errors = await hydrate(html, tree())
      assert.deepEqual(
        errors.filter((error) => /hydrat|did not match|mismatch/i.test(error)),
        []
      )
      assert.deepEqual(errors, [])
    })
  }

  test('useCounts in the provider: the server shows the count of the page, and hydration keeps it', async ({
    assert,
  }) => {
    const page = { url: '/', props: { inbox: prop({ counts: countsOf(4, 4, 1) }) } }
    const tree = () => (
      <NotificationsProvider page={page}>
        <Bell />
      </NotificationsProvider>
    )
    const html = withoutWindow(() => renderToString(tree()))
    assert.include(html, 'data-ready="true"')
    assert.include(html, '>4</span>')
    assert.isNull(getNotificationsClient())
    assert.deepEqual(await hydrate(html, tree()), [])
  })

  test('a server render with no client brings its own English texts', ({ assert }) => {
    resetTranslations()
    try {
      withoutWindow(() => renderToString(<Toaster />))
      assert.equal(trans('toaster_label'), 'Notifications')
      assert.equal(trans('toast_type_error'), 'Error')
      const html = withoutWindow(() => renderToString(<NotificationCenter />))
      assert.include(html, 'aria-label="Notifications"')
      // The bell alone registers no inbox text.
      assert.equal(trans('inbox_load_more'), 'inbox_load_more')
    } finally {
      resetTranslations()
    }
  })
})

ownTextsScenarios(frameworks.find((fw) => fw.name === 'react')!)

import { test } from '@japa/runner'
import { act, cleanup } from '@testing-library/react'
import type { ReactNode } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import { NotificationCenter, Toaster } from '../../../src/client/react/index.ts'
import { allParts } from '../../../src/client/parts/all.ts'
import { fakeBindings } from '../helpers.ts'

/**
 * A server render has no client: each component stands on an inert copy of
 * the one part it reads, and the browser's client, with every part, hydrates
 * that markup as is.
 */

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
})

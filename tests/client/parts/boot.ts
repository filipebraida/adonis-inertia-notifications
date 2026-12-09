import { initNotifications } from '../../../src/client/core/init.ts'
import type { NotificationsPart } from '../../../src/client/core/parts.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ID1, counts, item, ok } from '../inbox_setup.ts'

export const CHANNEL = 'notifications/users/1'

/** Fake bindings answering the counts, item and read routes of the inbox. */
export function routedBindings(base = BASE) {
  const bindings = fakeBindings()
  bindings.respond((req) => {
    if (req.url === `${base}/counts`) return ok({ counts: counts(7, 7) })
    if (req.url === `${base}/${ID1}`) return ok({ item: item(ID1) })
    if (req.url === `${base}/${ID1}/read`) {
      return ok({ change: { action: 'read', ids: [ID1] }, counts: counts(0, 0) })
    }
    return { status: 404, headers: {}, data: {} }
  })
  return bindings
}

/** A client of just these parts. */
export function boot(parts: NotificationsPart[], bindings = routedBindings(), flashKey?: string) {
  const client = initNotifications(bindings, { parts, flashKey })
  return { client, bindings }
}

export function captureWarnings() {
  const warnings: unknown[][] = []
  const original = console.warn
  console.warn = (...args: unknown[]) => warnings.push(args)
  return { warnings, restore: () => (console.warn = original) }
}

export const shownToasts = (client: {
  toast?: { store: { getSnapshot(): { toasts: Array<{ title: string; state: string }> } } }
}) =>
  client
    .toast!.store.getSnapshot()
    .toasts.filter((t) => t.state !== 'closing')
    .map((t) => t.title)

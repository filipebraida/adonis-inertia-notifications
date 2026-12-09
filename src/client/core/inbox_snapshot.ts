import type { InboxSharedProp } from '../../wire.js'
import { serverSharedState, type InboxSharedState } from './inbox_counts.js'
import { getNotificationsClient, readInboxProp } from './init.js'

/** What the server render and the browser's hydration both start from. */
export interface InboxSnapshot {
  /** The shared state of the page's inbox prop; `undefined` without a page. */
  shared: InboxSharedState | undefined
  /** The page's url (path and query). */
  url: string | undefined
  /** The time relative times and day headings use until hydration. */
  now: number | undefined
  /** The time zone of the list page's day headings. */
  timeZone: string | undefined
}

/** The page a provider renders with: Inertia's page object, or its `url` and `props`. */
export interface NotificationsPage {
  url: string
  props: Record<string, unknown>
}

export { readInboxProp }

/**
 * The provider's snapshot of a page. `now` falls back to `counts.at`. Returns
 * a new object per call: memoize it on the prop.
 */
export function inboxSnapshot(
  page: NotificationsPage | null | undefined,
  sharedProp: string,
  opts: { now?: number; timeZone?: string } = {}
): InboxSnapshot {
  const known = page !== null && page !== undefined
  const prop = readInboxProp(page?.props, sharedProp)
  const shared = known ? serverSharedState(prop) : undefined
  const at = shared?.counts.at ?? 0
  return {
    shared,
    url: page?.url,
    now: opts.now ?? (at > 0 ? at : undefined),
    timeZone: opts.timeZone,
  }
}

/**
 * Primes the client with the page's prop on the browser's first render, as
 * Inertia's first `navigate` can arrive late (history encryption, Chrome on
 * iOS, back/forward full load). Does nothing on the server, whose stores
 * outlive the request.
 */
export function primeClientFromPage(prop: InboxSharedProp | null | undefined): void {
  if (typeof window === 'undefined' || !prop) return
  const inbox = getNotificationsClient()?.inbox
  if (inbox && !inbox.store.getSnapshot().ready) inbox.hydrate(prop, { rendered: true })
}

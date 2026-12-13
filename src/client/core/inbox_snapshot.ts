import type { InboxSharedProp } from '../../wire.js'
import type { InboxSharedState } from './inbox_counts.js'
import { serverSharedState } from './shared_state.js'
import { getNotificationsClient } from './active_client.js'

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

/**
 * The prop as the client store reads it: an object with a url, or `null`
 * (logged out, which clears the inbox). Anything else is `undefined`: a
 * page that does not share the prop carries no information.
 */
export function readInboxProp(
  props: Record<string, unknown> | undefined,
  name: string
): InboxSharedProp | null | undefined {
  const value = props?.[name]
  if (value === null) return null
  if (typeof value !== 'object' || typeof (value as { url?: unknown }).url !== 'string') {
    return undefined
  }
  return value as InboxSharedProp
}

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
    // The provider's, else the browser's as the server read it from the cookie.
    timeZone: opts.timeZone ?? prop?.timeZone,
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
  const counts = getNotificationsClient()?.counts
  if (counts && !counts.store.getSnapshot().ready) counts.hydrate(prop, { rendered: true })
}

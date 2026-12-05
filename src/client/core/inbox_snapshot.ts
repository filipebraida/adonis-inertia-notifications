// What a framework provider (`NotificationsProvider`) starts from: the
// page's inbox prop read as the client store reads it, the snapshot the
// server render and the browser's hydration share, and the browser's first
// render priming the client with the page's prop.
import type { InboxSharedProp } from '../../wire.js'
import { serverSharedState, type InboxSharedState } from './inbox_store.js'
import { getNotificationsClient } from './init.js'

/** What the server render and the browser's hydration both start from. */
export interface InboxSnapshot {
  /**
   * The shared state the page's inbox prop makes (`ready` once there is
   * one, `inboxAbsent` without); `undefined` without a page.
   */
  shared: InboxSharedState | undefined
  /** The page's url (path and query), which a list page reads its scope from. */
  url: string | undefined
  /** The time relative times and day headings use until the page hydrated. */
  now: number | undefined
  /** The time zone of the list page's day headings, unless the list names one. */
  timeZone: string | undefined
}

/** The page a provider renders with: Inertia's page object, or its `url` and `props`. */
export interface NotificationsPage {
  url: string
  props: Record<string, unknown>
}

/** The prop as the client store reads it: an object with a url, or `null` (logged out). */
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
 * The provider's snapshot of a page: the shared state its inbox prop makes,
 * its url, and the time to render with (`now`, else when the server read
 * the counts, `counts.at`). Nothing is known without a page. A new object
 * per call: memoize it on the prop.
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
 * The browser's first render: the store takes the page's prop now if
 * Inertia's first `navigate` has not delivered it yet (it can be late:
 * history encryption, Chrome on iOS, a back/forward full load), so the
 * render right after hydration never lacks the tabs or the count. The same
 * prop again later changes nothing. Never on the server, whose stores
 * outlive the request.
 */
export function primeClientFromPage(prop: InboxSharedProp | null | undefined): void {
  if (typeof window === 'undefined' || !prop) return
  const inbox = getNotificationsClient()?.inbox
  if (inbox && !inbox.store.getSnapshot().ready) inbox.hydrate(prop, { rendered: true })
}

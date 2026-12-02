import { createContext, useMemo, useState, type ReactNode } from 'react'

import type { InboxSharedProp } from '../../wire.js'
import {
  serverSharedState,
  type InboxSharedState,
  type InboxViewInitial,
} from '../core/inbox_store.js'
import { getNotificationsClient } from '../core/init.js'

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

/** Internal: the provider's snapshot, or `null` without a provider. */
export const InboxSnapshotContext = createContext<InboxSnapshot | null>(null)

/**
 * Internal: where one view starts, for every component under the list that
 * reads it (`InboxHeader`, `SelectionBar`, `useSelection`).
 */
export const ViewInitialContext = createContext<{
  view: string
  initial: InboxViewInitial
} | null>(null)

/** The page a provider renders with: Inertia's page object, or its `url` and `props`. */
export interface NotificationsPage {
  url: string
  props: Record<string, unknown>
}

export interface NotificationsProviderProps {
  /**
   * The page the app first rendered: Inertia's `initialPage` (`props.initialPage`
   * in `createInertiaApp`'s `setup`), in the browser and in the SSR entry
   * alike. Its inbox prop and url are what the server rendered from.
   */
  page: NotificationsPage | null | undefined
  /** The name of the inbox shared prop, as given to `initNotifications`. Defaults to `inbox`. */
  sharedProp?: string
  /**
   * The time relative times and day headings use on the server and while
   * the page hydrates (then the browser's clock takes over). Defaults to
   * when the server read the counts (`counts.at`).
   */
  now?: number
  /**
   * The user's time zone, for the day headings of every `NotificationList`
   * below (a list's own `timeZone` wins). Known to the server (a cookie the
   * browser writes, say), the server groups the days as the browser will.
   */
  timeZone?: string
  children?: ReactNode
}

/** The prop as the client store reads it: an object with a url, or `null` (logged out). */
function readProp(props: Record<string, unknown> | undefined, name: string) {
  const value = props?.[name]
  if (value === null) return null
  if (typeof value !== 'object' || typeof (value as { url?: unknown }).url !== 'string') {
    return undefined
  }
  return value as InboxSharedProp
}

/**
 * Lets the server render the inbox as the page's props describe it, and the
 * browser hydrate the same markup: the bell's count, every tab and category
 * chip of a list page with the right one current, its first page when the
 * page passes it (`NotificationList`'s `initial`). Without it, the server
 * renders the empty state (no counts, no configured tabs) and the browser
 * fills it in after hydrating.
 *
 * Wrap the app with it in both entries, with the same page:
 *
 * ```tsx
 * // app.tsx and ssr.tsx
 * setup: ({ el, App, props }) => (
 *   <NotificationsProvider page={props.initialPage}>
 *     <App {...props} />
 *   </NotificationsProvider>
 * )
 * ```
 *
 * Only the first render reads it: after hydration every component follows
 * the client's store, which the page visits keep current.
 */
export function NotificationsProvider({
  page,
  sharedProp = 'inbox',
  now,
  timeZone,
  children,
}: NotificationsProviderProps) {
  const prop = readProp(page?.props, sharedProp)
  const url = page?.url
  const known = page !== null && page !== undefined
  // The browser's first render: the store takes the page's prop now if
  // Inertia's first `navigate` has not delivered it yet (it can be late:
  // history encryption, Chrome on iOS, a back/forward full load), so the
  // render right after hydration never lacks the tabs or the count. The
  // same prop again later changes nothing. Never on the server, whose
  // stores outlive the request.
  useState(() => {
    if (typeof window === 'undefined' || !prop) return null
    const inbox = getNotificationsClient()?.inbox
    if (inbox && !inbox.store.getSnapshot().ready) inbox.hydrate(prop, { rendered: true })
    return null
  })
  const value = useMemo<InboxSnapshot>(() => {
    const shared = known ? serverSharedState(prop) : undefined
    const at = shared?.counts.at ?? 0
    return { shared, url, now: now ?? (at > 0 ? at : undefined), timeZone }
  }, [known, prop, url, now, timeZone])
  return <InboxSnapshotContext.Provider value={value}>{children}</InboxSnapshotContext.Provider>
}

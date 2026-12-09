import { createContext, useMemo, useRef, useState, type ReactNode } from 'react'

import type { InboxViewInitial } from '../core/inbox_store.js'
import {
  inboxSnapshot,
  primeClientFromPage,
  readInboxProp,
  type InboxSnapshot,
  type NotificationsPage,
} from '../core/inbox_snapshot.js'
import {
  LabelsContext,
  NO_LABELS,
  type NotificationLabels,
  type ProvidedLabels,
} from './provided.js'

export type { InboxSnapshot, NotificationsPage } from '../core/inbox_snapshot.js'
export {
  LabelsContext,
  useLabels,
  useLocale,
  useNotificationLabels,
  useTranslate,
  type NotificationLabels,
  type ProvidedLabels,
} from './provided.js'

/** Internal: the provider's snapshot, or `null` without a provider. */
export const InboxSnapshotContext = createContext<InboxSnapshot | null>(null)

/** Internal: where one view starts, for the components under a list. */
export const ViewInitialContext = createContext<{
  view: string
  initial: InboxViewInitial
} | null>(null)

/** The same object while its entries are the same (an inline `labels={{ ... }}`). */
function useStableEntries<T extends object | undefined>(value: T): T {
  const held = useRef(value)
  const a = held.current as Record<string, unknown> | undefined
  const b = value as Record<string, unknown> | undefined
  const same =
    a === b ||
    (a !== undefined &&
      b !== undefined &&
      Object.keys(a).length === Object.keys(b).length &&
      Object.keys(a).every((key) => Object.is(a[key], b[key])))
  // Written while rendering on purpose: a discarded render leaves nothing wrong.
  if (!same) held.current = value
  return held.current
}

export interface NotificationsProviderProps {
  /** Inertia's `initialPage` (`props.initialPage` in `setup`), in the browser and in the SSR entry. */
  page: NotificationsPage | null | undefined
  /** The name of the inbox shared prop, as given to `initNotifications`. Defaults to `inbox`. */
  sharedProp?: string
  /**
   * The time that relative times and day headings use on the server and
   * during hydration. Defaults to `counts.at`.
   */
  now?: number
  /**
   * The browser's time zone, when the server knows it: the zone of the times and day headings
   * below on the server and while hydrating. Then the browser's own takes over.
   */
  timeZone?: string
  /**
   * The package's texts for everything below, by translation key (the shape
   * `setTranslations` takes). Unlike the global table, it belongs to this
   * render, so a server can render each request in its own language.
   * A component's own `labels` prop wins; missing keys fall through to
   * `setTranslations`, then to the English defaults. Function values
   * (plurals) must keep their identity: define them once.
   */
  labels?: NotificationLabels
  /** The `Intl` locale of numbers, dates and relative times below, such as `pt-BR`. A component's own `locale` wins. */
  locale?: string
  children?: ReactNode
}

/**
 * Lets the server render the inbox as the page's props describe it, and the
 * browser hydrate the same markup. Without it, the server renders the empty
 * state and the browser fills it in after hydrating.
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
 * Only the first render reads it: afterwards components follow the client's store.
 */
export function NotificationsProvider({
  page,
  sharedProp = 'inbox',
  now,
  timeZone,
  labels: labelsProp,
  locale,
  children,
}: NotificationsProviderProps) {
  const prop = readInboxProp(page?.props, sharedProp)
  const url = page?.url
  const known = page !== null && page !== undefined
  // Primes the client on the browser's first render; never on the server.
  useState(() => {
    primeClientFromPage(prop)
    return null
  })
  // Keyed on prop and url, not on the page object, which Inertia may replace.
  const value = useMemo<InboxSnapshot>(
    () => inboxSnapshot(page, sharedProp, { now, timeZone }),
    [known, prop, url, now, timeZone]
  )
  // Stable while texts and locale are the same: the items are memoized.
  const labels = useStableEntries(labelsProp)
  const provided = useMemo<ProvidedLabels>(
    () => (labels === undefined && locale === undefined ? NO_LABELS : { labels, locale }),
    [labels, locale]
  )
  return (
    <InboxSnapshotContext.Provider value={value}>
      <LabelsContext.Provider value={provided}>{children}</LabelsContext.Provider>
    </InboxSnapshotContext.Provider>
  )
}

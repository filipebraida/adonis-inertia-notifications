import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from 'react'

import type { InboxSharedProp } from '../../wire.js'
import {
  serverSharedState,
  type InboxSharedState,
  type InboxViewInitial,
} from '../core/inbox_store.js'
import { getNotificationsClient } from '../core/init.js'
import {
  labelsFrom,
  translatorFor,
  type Translate,
  type TranslationOverrideKey,
  type TranslationOverrides,
} from '../ui/translations.js'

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

/**
 * Texts by translation key (`inbox_title`, `toast_dismiss`...): the shape
 * `setTranslations` takes, given to `NotificationsProvider` for one render.
 */
export type NotificationLabels = TranslationOverrides

/** The provider's texts and locale, for every component below it. */
export interface ProvidedLabels {
  /** The provider's `labels`; `undefined` without a provider (or without the prop). */
  labels: NotificationLabels | undefined
  /** The provider's `locale`; `undefined` without one. */
  locale: string | undefined
}

const NO_LABELS: ProvidedLabels = Object.freeze({ labels: undefined, locale: undefined })

/** Internal: the provider's texts and locale. */
export const LabelsContext = createContext<ProvidedLabels>(NO_LABELS)

/**
 * The texts and the locale the nearest `NotificationsProvider` was given,
 * for a custom component that renders the package's strings itself: pass
 * `labels` to `bellLabel(counts, { translations })`, `locale` to `Intl`.
 * Both `undefined` without a provider. The object keeps its identity while
 * neither changes.
 */
export function useNotificationLabels(): ProvidedLabels {
  return useContext(LabelsContext)
}

/**
 * Internal: a component's `labels` prop with the gaps filled from the
 * provider's (see `labelsFrom`). Stable while both are: the same object
 * comes back, so memoized items do not render again. Keep `labels` stable
 * (`useShallowStable`) and `keys` a module constant.
 */
export function useLabels<Labels extends object>(
  labels: Labels | undefined,
  keys: Readonly<Record<string, TranslationOverrideKey>>
): Labels | undefined {
  const table = useContext(LabelsContext).labels
  return useMemo(() => labelsFrom(labels, table, keys), [labels, table, keys])
}

/** Internal: a component's `locale` prop, else the provider's. */
export function useLocale(locale: string | undefined): string | undefined {
  const provided = useContext(LabelsContext).locale
  return locale ?? provided
}

/** Internal: `trans` with the provider's texts in front of the global ones. */
export function useTranslate(): Translate {
  const table = useContext(LabelsContext).labels
  return useMemo(() => translatorFor(table), [table])
}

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
  // Written while rendering on purpose: the result depends only on the
  // entries of `value`, so a render React throws away leaves nothing wrong.
  if (!same) held.current = value
  return held.current
}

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
  /**
   * The package's texts for everything below, by translation key (the
   * shape `setTranslations` takes): `<Toaster>`, `<NotificationCenter>`,
   * `<NotificationList>` and every part of them read it. Unlike the global
   * table it belongs to this render alone, so a server can render each
   * request in its own language (the global one is shared by every request
   * of the process), and the browser hydrates the same strings when both
   * entries build it from the same input (the page's locale and messages).
   * A component's own `labels` prop wins; keys left out fall through to
   * `setTranslations`, then to the English defaults. A new object with the
   * same entries re-renders nothing; function values (plurals) must keep
   * their identity for that (define them once, outside the render).
   */
  labels?: NotificationLabels
  /**
   * The locale of the numbers, dates and relative times of everything
   * below (`Intl`), such as `pt-BR`; a component's own `locale` wins.
   * Without it each side uses its default locale, which a server and a
   * browser rarely share.
   */
  locale?: string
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
  labels: labelsProp,
  locale,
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
  // One object while the texts and the locale are the same: every
  // component below reads it, and the items are memoized.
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

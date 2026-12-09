import {
  computed,
  defineComponent,
  inject,
  onMounted,
  provide,
  ref,
  type InjectionKey,
  type PropType,
  type SlotsType,
  type VNode,
} from 'vue'

import type { InboxViewInitial } from '../core/inbox_store.js'
import {
  inboxSnapshot,
  primeClientFromPage,
  readInboxProp,
  type InboxSnapshot,
  type NotificationsPage,
} from '../core/inbox_snapshot.js'
import {
  FIRST_RENDER,
  NO_LABELS,
  PROVIDED_LABELS,
  type NotificationLabels,
  type ProvidedLabels,
} from './provided.js'

export type { InboxSnapshot, NotificationsPage } from '../core/inbox_snapshot.js'
export {
  FIRST_RENDER,
  PROVIDED_LABELS,
  startsFromServer,
  useFirstRender,
  useLabels,
  useLocale,
  useNotificationLabels,
  useTranslate,
  type NotificationLabels,
  type ProvidedLabels,
  type UseNotificationLabels,
} from './provided.js'

/** Internal: the provider's snapshot, or `null` without a provider. */
export const INBOX_SNAPSHOT: InjectionKey<InboxSnapshot | null> = Symbol('inbox-snapshot')

/**
 * Internal: where one view starts, for components under the list that reads it. Read when a view
 * starts (the list page provides getters).
 */
export const VIEW_INITIAL: InjectionKey<{
  readonly view: string
  readonly initial: InboxViewInitial | undefined
} | null> = Symbol('view-initial')

/** Internal: the provider's snapshot, `null` without a provider. */
export function useInboxSnapshot(): InboxSnapshot | null {
  return inject(INBOX_SNAPSHOT, null)
}

/** Whether two label tables have the same entries. */
function sameEntries(a: object | undefined, b: object | undefined): boolean {
  if (a === b) return true
  if (a === undefined || b === undefined) return false
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  const keys = Object.keys(x)
  return keys.length === Object.keys(y).length && keys.every((key) => Object.is(x[key], y[key]))
}

export interface NotificationsProviderProps {
  /**
   * The page the app first rendered: Inertia's `initialPage`, in the browser and the SSR entry
   * alike.
   */
  page: NotificationsPage | null | undefined
  /** The name of the inbox shared prop, as given to `initNotifications`. Defaults to `inbox`. */
  sharedProp?: string
  /**
   * The time relative times and day headings use on the server and during hydration. Defaults to
   * when the server read the counts (`counts.at`).
   */
  now?: number
  /**
   * The browser's time zone, when the server knows it: the zone of the times and day headings
   * below on the server and while hydrating. Then the browser's own takes over.
   */
  timeZone?: string
  /**
   * The package's texts for everything below, by translation key (the `setTranslations` shape).
   * Scoped to this render, so a server can render each request in its own language. A component's
   * `labels` prop wins; missing keys fall back to `setTranslations`, then the English defaults.
   * Reactive.
   */
  labels?: NotificationLabels
  /** The locale of the numbers, dates and relative times of everything below (`Intl`). */
  locale?: string
}

/**
 * Lets the server render the inbox from the page's props and the browser hydrate the same markup.
 * Wrap the app with it in both entries, with the same page:
 *
 * ```ts
 * // app.ts and ssr.ts
 * setup({ el, App, props, plugin }) {
 *   createSSRApp({
 *     render: () => h(NotificationsProvider, { page: props.initialPage }, () => h(App, props)),
 *   }).use(plugin).mount(el)
 * }
 * ```
 *
 * Only the first render reads the page; after it every component follows the client's store.
 */
export const NotificationsProvider = defineComponent({
  name: 'NotificationsProvider',
  props: {
    // `null` as the type: Vue's check passes any value, while `required` still makes TypeScript
    // ask for it.
    page: {
      type: null as unknown as PropType<NotificationsPage | null | undefined>,
      required: true,
    },
    sharedProp: { type: String, default: 'inbox' },
    now: { type: Number, default: undefined },
    timeZone: { type: String, default: undefined },
    labels: { type: Object as PropType<NotificationLabels>, default: undefined },
    locale: { type: String, default: undefined },
  },
  slots: Object as SlotsType<{ default?: () => VNode[] }>,
  setup(props, { slots }) {
    // The browser's first setup primes the client from the page (`primeClientFromPage`); never on
    // the server.
    primeClientFromPage(readInboxProp(props.page?.props, props.sharedProp))

    // Recomputed only when its prop or url changes, not on a new page object.
    let held: { deps: unknown[]; value: InboxSnapshot } | null = null
    const snapshot = computed(() => {
      const page = props.page
      const deps = [
        page !== null && page !== undefined,
        readInboxProp(page?.props, props.sharedProp),
        page?.url,
        props.now,
        props.timeZone,
      ]
      if (held && held.deps.every((dep, index) => Object.is(dep, deps[index]))) return held.value
      held = {
        deps,
        value: inboxSnapshot(page, props.sharedProp, { now: props.now, timeZone: props.timeZone }),
      }
      return held.value
    })
    provide(INBOX_SNAPSHOT, {
      get shared() {
        return snapshot.value.shared
      },
      get url() {
        return snapshot.value.url
      },
      get now() {
        return snapshot.value.now
      },
      get timeZone() {
        return snapshot.value.timeZone
      },
    })

    // One object while the texts and the locale are the same.
    let labels: NotificationLabels | undefined
    let last: ProvidedLabels = NO_LABELS
    const provided = computed<ProvidedLabels>(() => {
      if (!sameEntries(labels, props.labels)) labels = props.labels
      if (labels === last.labels && props.locale === last.locale) return last
      last =
        labels === undefined && props.locale === undefined
          ? NO_LABELS
          : { labels, locale: props.locale }
      return last
    })
    provide(PROVIDED_LABELS, provided)

    const first = ref(true)
    provide(FIRST_RENDER, first)
    onMounted(() => (first.value = false))

    return () => slots.default?.()
  },
})

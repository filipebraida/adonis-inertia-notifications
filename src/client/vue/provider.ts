import {
  computed,
  defineComponent,
  getCurrentInstance,
  inject,
  onMounted,
  provide,
  ref,
  type ComputedRef,
  type InjectionKey,
  type PropType,
  type Ref,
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
  labelsFrom,
  translatorFor,
  type Translate,
  type TranslationOverrideKey,
  type TranslationOverrides,
} from '../ui/translations.js'
import { inSetup } from './use_store.js'

export type { InboxSnapshot, NotificationsPage } from '../core/inbox_snapshot.js'

/** Internal: the provider's snapshot, or `null` without a provider. */
export const INBOX_SNAPSHOT: InjectionKey<InboxSnapshot | null> = Symbol('inbox-snapshot')

/** Internal: the provider's texts and locale. */
export const PROVIDED_LABELS: InjectionKey<Readonly<Ref<ProvidedLabels>>> =
  Symbol('provided-labels')

/**
 * Internal: whether the app's first render runs (the provider's `setup`
 * until its `onMounted`): in the browser, the hydration of the server's
 * markup. Always true on the server.
 */
export const FIRST_RENDER: InjectionKey<Readonly<Ref<boolean>>> = Symbol('first-render')

/**
 * Internal: where one view starts, for every component under the list that
 * reads it (`InboxHeader`, `SelectionBar`, `useSelection`). Read when a view
 * starts (the list page provides getters: its start follows the url).
 */
export const VIEW_INITIAL: InjectionKey<{
  readonly view: string
  readonly initial: InboxViewInitial | undefined
} | null> = Symbol('view-initial')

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
const NONE: Readonly<Ref<ProvidedLabels>> = computed(() => NO_LABELS)

/** What `useNotificationLabels` returns: one read-only ref per field. */
export type UseNotificationLabels = {
  readonly [K in keyof ProvidedLabels]: Readonly<Ref<ProvidedLabels[K]>>
}

/** Internal: the provider's texts and locale as one ref. */
function providedLabels(): Readonly<Ref<ProvidedLabels>> {
  return inject(PROVIDED_LABELS, NONE)
}

/**
 * The texts and the locale the nearest `NotificationsProvider` was given,
 * for a custom component that renders the package's strings itself:
 * `const { labels, locale } = useNotificationLabels()`, then pass
 * `labels.value` to `bellLabel(counts, { translations })`, `locale.value`
 * to `Intl`. Both `undefined` without a provider. `labels.value` keeps its
 * identity while its entries do not change.
 */
export function useNotificationLabels(): UseNotificationLabels {
  inSetup('useNotificationLabels')
  const provided = providedLabels()
  return {
    labels: computed(() => provided.value.labels),
    locale: computed(() => provided.value.locale),
  }
}

/**
 * Internal: a component's `labels` prop with the gaps filled from the
 * provider's (see `labelsFrom`). `keys` is a module constant.
 */
export function useLabels<L extends object>(
  labels: () => L | undefined,
  keys: Readonly<Record<string, TranslationOverrideKey>>
): ComputedRef<L | undefined> {
  const provided = providedLabels()
  return computed(() => labelsFrom(labels(), provided.value.labels, keys))
}

/** Internal: a component's `locale` prop, else the provider's. */
export function useLocale(locale: () => string | undefined): ComputedRef<string | undefined> {
  const provided = providedLabels()
  return computed(() => locale() ?? provided.value.locale)
}

/** Internal: `trans` with the provider's texts in front of the global ones. */
export function useTranslate(): ComputedRef<Translate> {
  const provided = providedLabels()
  return computed(() => translatorFor(provided.value.labels))
}

/**
 * Internal: whether this component is set up during the app's first render
 * under a provider, or while it hydrates the server's markup (a component
 * that hydrates late included). `false` for a later mount.
 */
export function useFirstRender(): boolean {
  return (inject(FIRST_RENDER, null)?.value ?? false) || hydratingInstance()
}

/**
 * Whether the component being set up is hydrating the server's markup:
 * Vue hands the instance its element before `setup` exactly then, also for
 * a component that hydrates after the provider mounted (`<Suspense>`, an
 * async component, lazy hydration). Pinned in `conditions.spec.ts` (f, g).
 */
function hydratingInstance(): boolean {
  const el = getCurrentInstance()?.vnode.el as Node | null | undefined
  // A hydrating node sits in the page; a vnode an app kept and mounts again
  // carries its old element, which Vue took out of the page (itself, or an
  // ancestor of it).
  return el !== null && el !== undefined && el.isConnected
}

/**
 * Internal: whether a component starts from the server's state (the
 * provider's snapshot, the stores' server snapshots) rather than the live
 * one: on the server; while this component hydrates the server's markup
 * (also after the provider mounted: an async component, `<Suspense>`, lazy
 * hydration); during the app's first render under a provider; and,
 * without a provider, until it is mounted (the reference's rule: no render
 * before mounting can tell a hydration from a later mount).
 */
export function startsFromServer(): boolean {
  if (typeof window === 'undefined' || hydratingInstance()) return true
  const first = inject(FIRST_RENDER, null)
  return first === null || first.value
}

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
   * below (a list's own `timeZone` wins).
   */
  timeZone?: string
  /**
   * The package's texts for everything below, by translation key (the
   * shape `setTranslations` takes). It belongs to this render alone, so a
   * server renders each request in its own language. A component's own
   * `labels` prop wins; keys left out fall through to `setTranslations`,
   * then to the English defaults. Reactive: a new language re-renders the
   * texts without remounting anything.
   */
  labels?: NotificationLabels
  /** The locale of the numbers, dates and relative times of everything below (`Intl`). */
  locale?: string
}

/**
 * Lets the server render the inbox as the page's props describe it, and the
 * browser hydrate the same markup. Wrap the app with it in both entries,
 * with the same page:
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
 * Only the app's first render reads the page: after it every component
 * follows the client's store, which the page visits keep current.
 */
export const NotificationsProvider = defineComponent({
  name: 'NotificationsProvider',
  props: {
    // `null` as the type: any value passes Vue's check (`undefined` too, which
    // the type allows), while `required` still makes TypeScript ask for it.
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
    // The browser's first setup primes the client with the page's prop
    // (see `primeClientFromPage`); never on the server.
    primeClientFromPage(readInboxProp(props.page?.props, props.sharedProp))

    // Recomputed only when what the snapshot reads from the page changes
    // (its prop and url), not on a new page object.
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

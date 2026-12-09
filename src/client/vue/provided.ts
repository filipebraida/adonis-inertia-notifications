// The provider's texts, locale and first-render flag, apart from the page it
// reads, so a component that only needs these (the Toaster) does not pull the
// inbox in.
import {
  computed,
  getCurrentInstance,
  inject,
  type ComputedRef,
  type InjectionKey,
  type Ref,
} from 'vue'

import {
  labelsFrom,
  translatorFor,
  type Translate,
  type TranslationOverrideKey,
  type TranslationOverrides,
} from '../ui/translations.js'
import { inSetup } from './use_store.js'

/** Internal: the provider's texts and locale. */
export const PROVIDED_LABELS: InjectionKey<Readonly<Ref<ProvidedLabels>>> =
  Symbol('provided-labels')

/**
 * Internal: whether the app's first render runs (the provider's `setup` until its `onMounted`): in
 * the browser, the hydration. Always true on the server.
 */
export const FIRST_RENDER: InjectionKey<Readonly<Ref<boolean>>> = Symbol('first-render')

/**
 * Texts by translation key (`inbox_title`, `toast_dismiss`...): the shape `setTranslations` takes.
 */
export type NotificationLabels = TranslationOverrides

/** The provider's texts and locale, for every component below it. */
export interface ProvidedLabels {
  /** The provider's `labels`; `undefined` without a provider (or without the prop). */
  labels: NotificationLabels | undefined
  /** The provider's `locale`; `undefined` without one. */
  locale: string | undefined
}

/** Internal: the texts and locale without a provider. */
export const NO_LABELS: ProvidedLabels = Object.freeze({ labels: undefined, locale: undefined })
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
 * The texts and locale the nearest `NotificationsProvider` was given, for a custom component that
 * renders the package's strings itself: `const { labels, locale } = useNotificationLabels()`. Both
 * are `undefined` without a provider. `labels.value` keeps its identity while its entries do not
 * change.
 */
export function useNotificationLabels(): UseNotificationLabels {
  inSetup('useNotificationLabels')
  const provided = providedLabels()
  return {
    labels: computed(() => provided.value.labels),
    locale: computed(() => provided.value.locale),
  }
}

/** Internal: a component's `labels` prop with gaps filled from the provider's (see `labelsFrom`). */
export function useLabels<L extends object>(
  labels: () => L | undefined,
  keys: Readonly<Record<string, TranslationOverrideKey>>
): ComputedRef<L | undefined> {
  const provided = providedLabels()
  return computed(() => labelsFrom(labels(), provided.value.labels, keys, provided.value.locale))
}

/** Internal: a component's `locale` prop, else the provider's. */
export function useLocale(locale: () => string | undefined): ComputedRef<string | undefined> {
  const provided = providedLabels()
  return computed(() => locale() ?? provided.value.locale)
}

/** Internal: `trans` with the provider's texts in front of the global ones. */
export function useTranslate(): ComputedRef<Translate> {
  const provided = providedLabels()
  return computed(() => translatorFor(provided.value.labels, provided.value.locale))
}

/**
 * Internal: whether this component is set up during the first render under a provider or while
 * hydrating (a late hydration included).
 */
export function useFirstRender(): boolean {
  return (inject(FIRST_RENDER, null)?.value ?? false) || hydratingInstance()
}

/**
 * Whether the component being set up is hydrating the server's markup: Vue hands the instance its
 * element before `setup` exactly then, including late hydration (`<Suspense>`, async components,
 * lazy hydration).
 */
function hydratingInstance(): boolean {
  const el = getCurrentInstance()?.vnode.el as Node | null | undefined
  // A hydrating node sits in the page; a vnode an app kept and mounts again carries an old element
  // that Vue removed from the page.
  return el !== null && el !== undefined && el.isConnected
}

/**
 * Internal: whether a component starts from the server's state rather than the live one: on the
 * server; while hydrating; during the first render under a provider; and, without a provider,
 * until mounted (no earlier render can tell a hydration from a later mount).
 */
export function startsFromServer(): boolean {
  if (typeof window === 'undefined' || hydratingInstance()) return true
  const first = inject(FIRST_RENDER, null)
  return first === null || first.value
}

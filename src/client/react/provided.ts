// The provider's texts and locale, apart from the page it reads, so a
// component that only needs texts (the Toaster) does not pull the inbox in.
import { createContext, useContext, useMemo } from 'react'

import {
  labelsFrom,
  translatorFor,
  type Translate,
  type TranslationOverrideKey,
  type TranslationOverrides,
} from '../ui/translations.js'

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

/** Internal: the texts and locale without a provider. */
export const NO_LABELS: ProvidedLabels = Object.freeze({ labels: undefined, locale: undefined })

/** Internal: the provider's texts and locale. */
export const LabelsContext = createContext<ProvidedLabels>(NO_LABELS)

/**
 * The texts and locale the nearest `NotificationsProvider` was given, for a
 * custom component that renders the package's strings itself: pass `labels`
 * to `bellLabel(counts, { translations })`, `locale` to `Intl`. Both are
 * `undefined` without a provider.
 */
export function useNotificationLabels(): ProvidedLabels {
  return useContext(LabelsContext)
}

/**
 * Internal: a component's `labels` prop with the gaps filled from the
 * provider's. Keep `labels` stable and `keys` a module constant.
 */
export function useLabels<Labels extends object>(
  labels: Labels | undefined,
  keys: Readonly<Record<string, TranslationOverrideKey>>
): Labels | undefined {
  const { labels: table, locale } = useContext(LabelsContext)
  return useMemo(() => labelsFrom(labels, table, keys, locale), [labels, table, keys, locale])
}

/** Internal: a component's `locale` prop, else the provider's. */
export function useLocale(locale: string | undefined): string | undefined {
  const provided = useContext(LabelsContext).locale
  return locale ?? provided
}

/** Internal: `trans` with the provider's texts in front of the global ones. */
export function useTranslate(): Translate {
  const { labels: table, locale } = useContext(LabelsContext)
  return useMemo(() => translatorFor(table, locale), [table, locale])
}

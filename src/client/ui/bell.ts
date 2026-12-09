// Adapted from inertiaui/notifications (js/notificationCenter.ts), MIT, © Protone Media B.V.
// The bell's own helpers, apart from the panel's, so a bell needs no list code.
import type { InboxCounts } from '../../wire.js'
import { badgeText } from './badge_text.js'
import {
  formatTranslation,
  labelsFrom,
  registerDefaults,
  trans,
  type TranslationOverrides,
  type TranslationParams,
  type TranslationValue,
} from './translations.js'
import { COUNTS_TRANSLATIONS } from './translations/counts.js'

export interface BellLabelOptions {
  /** Which count the bell announces: `unseen` (the default, as the badge) or `unread`. */
  count?: 'unseen' | 'unread'
  /** The highest number said; larger counts read as this number with a plus. Defaults to 99. */
  max?: number
  /** The locale of the number; defaults to the browser's. */
  locale?: string
  /** Whether notifications are paused (`pausedUntil` is set); the name is wrapped by `inbox_bell_paused`. */
  paused?: boolean
  /** Text in place of the `inbox_bell`, `inbox_bell_new` and `inbox_bell_paused` translations. */
  labels?: { bell?: TranslationValue; bellNew?: TranslationValue; bellPaused?: TranslationValue }
  /** Translations asked before the global table, such as the provider's; `labels` still wins. */
  translations?: TranslationOverrides
}

/** The translation key of each bell label. */
export const BELL_LABEL_KEYS = {
  bell: 'inbox_bell',
  bellNew: 'inbox_bell_new',
  bellPaused: 'inbox_bell_paused',
} as const

/**
 * The accessible name of the bell, such as "Notifications, 3 new". `{count}`
 * is the count as the badge shows it ("99+"); a function translation also
 * receives `number`, the raw count, for plurals.
 */
export function bellLabel(
  counts: Pick<InboxCounts, 'unread' | 'unseen'>,
  options: BellLabelOptions = {}
): string {
  const { count = 'unseen', max = 99, locale, paused = false } = options
  registerDefaults(COUNTS_TRANSLATIONS)
  const labels = labelsFrom(options.labels, options.translations, BELL_LABEL_KEYS, locale) ?? {}
  const text = (name: keyof typeof BELL_LABEL_KEYS, values: TranslationParams = {}) => {
    const given = labels[name]
    return given === undefined
      ? trans(BELL_LABEL_KEYS[name], values)
      : formatTranslation(given, values)
  }
  const value = counts[count]
  const name =
    value <= 0
      ? text('bell')
      : text('bellNew', { count: badgeText(value, max, locale), number: value })
  return paused ? text('bellPaused', { label: name }) : name
}

/**
 * What the bell is: a button that opens the panel (with the Popover API), a
 * link to the full page (`href`) without it, or a button that does nothing.
 */
export function bellKind(
  popover: boolean,
  href: string | undefined
): 'button' | 'link' | 'disabled' {
  if (popover) return 'button'
  return href !== undefined ? 'link' : 'disabled'
}

// Adapted from inertiaui/notifications (js/translations.ts), MIT, © Protone Media B.V.

import type { DEFAULT_TRANSLATIONS } from './translations/all.js'

export type TranslationParams = Record<string, unknown>

/**
 * The forms of a text by plural category (`Intl.PluralRules`), picked by the
 * `number` parameter, else `count`: `{ "one": "{count} item", "other": "{count} items" }`.
 * `other` is used for a category left out, or without a count.
 */
export type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string }

/**
 * A string with `{name}` placeholders, plural forms, or a function that
 * receives the parameters.
 */
export type TranslationValue = string | PluralForms | ((values: TranslationParams) => string)

export type TranslationKey = keyof typeof DEFAULT_TRANSLATIONS

/** A key `setTranslations` accepts: a built-in one, or `toast_type_<name>` for a custom toast type. */
export type TranslationOverrideKey = TranslationKey | `toast_type_${string}`

/** Texts by key: what `setTranslations` takes for the app and `NotificationsProvider`'s `labels` for one render. */
export type TranslationOverrides = Partial<Record<TranslationOverrideKey, TranslationValue>>

// Two tables, so an app's text wins over a default whenever each arrived.
// No prototype, so a key such as __proto__ from JSON is stored like any other.
const defaults: Record<string, TranslationValue> = Object.create(null)
const custom: Record<string, TranslationValue> = Object.create(null)
const registered = new Set<object>()
// The language plural forms follow, from `setTranslations`.
let pluralLocale: string | undefined

/**
 * Adds a part's English texts. Each part and each component registers its
 * own table on first use; a table already added is skipped.
 */
export function registerDefaults(table: Readonly<Record<string, TranslationValue>>): void {
  if (registered.has(table)) return
  registered.add(table)
  Object.assign(defaults, table)
}

/** Forgets every default and override; for tests. */
export function resetTranslations(): void {
  registered.clear()
  for (const key of Object.keys(defaults)) delete defaults[key]
  for (const key of Object.keys(custom)) delete custom[key]
  pluralLocale = undefined
  rules.clear()
}

/** The text for a key: the app's, else the default. */
function lookup(key: string): TranslationValue | undefined {
  if (Object.hasOwn(custom, key)) return custom[key]
  return Object.hasOwn(defaults, key) ? defaults[key] : undefined
}

/**
 * Changes built-in strings for the whole app. Keys left out keep their
 * text. With `replace`, the table resets to the registered English defaults plus
 * `overrides` (for a language switch). `locale` is the language whose plural
 * rules pick among plural forms; without it, the `lang` of `<html>`.
 */
export function setTranslations(
  overrides: TranslationOverrides,
  opts: { replace?: boolean; locale?: string } = {}
): void {
  if (opts.replace) {
    for (const key of Object.keys(custom)) delete custom[key]
  }
  if (opts.locale !== undefined) pluralLocale = opts.locale
  else if (opts.replace) pluralLocale = undefined
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) custom[key] = value
  }
}

/** Fills the `{name}` placeholders. Unknown ones stay as written. */
function replacePlaceholders(template: string, values: TranslationParams): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : match
  )
}

// Cached by locale: a list formats a count on every render.
const rules = new Map<string, Intl.PluralRules>()

function pluralRules(given: string | undefined): Intl.PluralRules {
  const locale =
    given ?? pluralLocale ?? (typeof document === 'undefined' ? '' : document.documentElement.lang)
  let cached = rules.get(locale)
  if (!cached) {
    try {
      cached = new Intl.PluralRules(locale || undefined)
    } catch {
      // A tag Intl rejects, such as pt_BR: the default locale.
      cached = new Intl.PluralRules()
    }
    rules.set(locale, cached)
  }
  return cached
}

/** The form of `forms` for the count: its plural category's, else `other`. */
function pluralForm(forms: PluralForms, count: unknown, locale: string | undefined): string {
  const n = typeof count === 'number' ? count : Number(count)
  // A table from JSON may lack `other`: an empty text rather than a throw.
  const other = forms.other ?? ''
  if (count === undefined || count === null || Number.isNaN(n)) return other
  return forms[pluralRules(locale).select(n)] ?? other
}

/**
 * The text of a translation value given in place of a key, such as a component
 * prop. Plural forms follow `locale`, else the one of `setTranslations`.
 */
export function formatTranslation(
  value: TranslationValue,
  values: TranslationParams = {},
  locale?: string
): string {
  if (typeof value === 'function') return value(values)
  // `number` is the raw count where `count` is a text such as "99+".
  const count = values.number ?? values.count
  const template = typeof value === 'string' ? value : pluralForm(value, count, locale)
  return replacePlaceholders(template, values)
}

/** Plural forms bound to `locale`, as a function value; other values as they are. */
function inLocale(value: TranslationValue, locale: string | undefined): TranslationValue {
  if (locale === undefined || typeof value !== 'object') return value
  return (values) => formatTranslation(value, values, locale)
}

/** Whether a key has a translation: a built-in one, or one the app registered. */
export function hasTranslation(key: string): boolean {
  return Object.hasOwn(custom, key) || Object.hasOwn(defaults, key)
}

/** The text of a key with its values. A key without a translation renders as the key. */
export function trans(key: TranslationOverrideKey, values: TranslationParams = {}): string {
  const value = lookup(key)
  if (value === undefined) return key
  return formatTranslation(value, values)
}

/** A table's own entry for a key, never an inherited one. */
function ownEntry(
  table: TranslationOverrides | undefined,
  key: string
): TranslationValue | undefined {
  if (table === undefined || !Object.hasOwn(table, key)) return undefined
  return (table as Record<string, TranslationValue | undefined>)[key]
}

/** Resolves a key to its text, like `trans`. */
export type Translate = (key: TranslationOverrideKey, values?: TranslationParams) => string

/**
 * `trans` with a table in front of the global one; keys the table lacks fall
 * through. The table's plural forms follow `locale` (a provider's).
 */
export function translatorFor(table: TranslationOverrides | undefined, locale?: string): Translate {
  if (table === undefined) return trans
  return (key, values = {}) => {
    const value = ownEntry(table, key)
    return value === undefined ? trans(key, values) : formatTranslation(value, values, locale)
  }
}

/**
 * A component's `labels` with gaps filled from a translations table
 * (`keys` maps label names to translation keys). The given label wins.
 * Returns `labels` itself when nothing is added, so memoized children see
 * the same object.
 */
export function labelsFrom<Labels extends object>(
  labels: Labels | undefined,
  table: TranslationOverrides | undefined,
  keys: Readonly<Record<string, TranslationOverrideKey>>,
  locale?: string
): Labels | undefined {
  if (table === undefined) return labels
  let filled: Record<string, unknown> | undefined
  const given = labels as Record<string, unknown> | undefined
  for (const name of Object.keys(keys)) {
    if (given?.[name] !== undefined) continue
    const value = ownEntry(table, keys[name])
    if (value === undefined) continue
    filled ??= { ...given }
    filled[name] = inLocale(value, locale)
  }
  return filled === undefined ? labels : (filled as Labels)
}

// `actorsText` is adapted from inertiaui/notifications, MIT, © Protone Media B.V.
// (its doc comment cites the source).
import type { HttpContext } from '@adonisjs/core/http'

import { activeConfig } from './registry.js'

/**
 * Translation helpers shared by inbox items and toasts. Both store or keep
 * their texts untranslated, with placeholder values, and resolve them when
 * they are delivered, in the locale of the request that delivers them.
 */

/**
 * Same shape as the `I18n` instance from `@adonisjs/i18n`, so HTTP code can
 * hand `ctx.i18n` over directly. Null means the app has no i18n installed.
 */
export type Translator = {
  hasMessage(key: string): boolean
  /**
   * The message of a key, as `@adonisjs/i18n` resolves it: read only to
   * tell whether a translated text uses a placeholder. Optional; without
   * it the placeholder is assumed used.
   */
  resolveIdentifier?(key: string): { message: string } | null
  formatMessage(key: string, values?: object): string
  formatRawMessage(msg: string, values?: object): string
} | null

/**
 * The request's `ctx.i18n`. It only exists when the app installed
 * @adonisjs/i18n (and its locale middleware), so it is read loosely. With
 * `translate: false` in the config there is none, so texts go out as
 * written (as the reference's `translate` switch).
 */
export function translatorOf(ctx: HttpContext): Translator {
  if (activeConfig().translate === false) return null
  return (ctx as { i18n?: Translator }).i18n ?? null
}

/**
 * Replaces `{name}` with the matching value. Only own keys count, so
 * placeholders without a value (or names like `toString`) stay intact.
 */
export function interpolate(text: string, values: Record<string, unknown>): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : match
  )
}

/**
 * A text is either a translation key or a literal message that may carry
 * placeholders. Without a translator the placeholders are only filled in.
 */
export function translate(
  text: string,
  values: Record<string, unknown>,
  translator: Translator
): string {
  if (!translator) return interpolate(text, values)
  // intl-messageformat throws on malformed messages (unbalanced braces, missing
  // values); one bad text must not turn a whole response into a 500.
  try {
    return translator.hasMessage(text)
      ? translator.formatMessage(text, values)
      : translator.formatRawMessage(text, values)
  } catch {
    return interpolate(text, values)
  }
}

/**
 * The server texts of `{actors}`, by how many actors there are: the
 * translation key the app may define, and the English ICU message used
 * when the translator lacks it (or there is none). `count` is the number
 * of actors besides the newest.
 */
export const ACTORS_TEXTS = {
  one: { key: 'inbox.actors_one', fallback: '{name}' },
  two: { key: 'inbox.actors_two', fallback: '{name} and {other}' },
  many: {
    key: 'inbox.actors_many',
    fallback: '{name} and {count, plural, one {# other} other {# others}}',
  },
} as const

/** The English fallbacks of `ACTORS_TEXTS` without an ICU formatter (no translator). */
const ENGLISH_ACTORS = {
  one: (v: { name: string }) => v.name,
  two: (v: { name: string; other: string }) => `${v.name} and ${v.other}`,
  many: (v: { name: string; count: number }) =>
    `${v.name} and ${v.count} ${v.count === 1 ? 'other' : 'others'}`,
}

/**
 * The `{actors}` value of a title or body, after the reference's
 * `actorsText` (`src/Models/InboxNotification.php` of
 * inertiaui/notifications): "Sophie", "Sophie and Maria", "Sophie and 2
 * others". `names` are the newest actors first, `count` how many distinct
 * actors there are in all; '' without any.
 */
export function actorsText(names: string[], count: number, translator: Translator): string {
  const [name, other] = names
  if (name === undefined) return ''
  if (count > 2) return actorsForm('many', { name, count: count - 1 }, translator)
  if (count === 2 && other !== undefined) return actorsForm('two', { name, other }, translator)
  return actorsForm('one', { name }, translator)
}

function actorsForm<F extends keyof typeof ACTORS_TEXTS>(
  form: F,
  values: Parameters<(typeof ENGLISH_ACTORS)[F]>[0],
  translator: Translator
): string {
  const { key, fallback } = ACTORS_TEXTS[form]
  if (translator) {
    // A missing key is told by `hasMessage`, as for any other text; a
    // malformed translation falls back to English rather than failing.
    try {
      return translator.hasMessage(key)
        ? translator.formatMessage(key, values)
        : translator.formatRawMessage(fallback, values)
    } catch {}
  }
  return (ENGLISH_ACTORS[form] as (v: typeof values) => string)(values)
}

/**
 * Whether `text` (a literal, or the message of a translation key) may use
 * the `{name}` placeholder: values that cost something to compute (the
 * `{actors}` text) are only computed for texts that use them. When the
 * translator cannot show a key's message, it is assumed to.
 */
export function usesPlaceholder(text: string, name: string, translator: Translator): boolean {
  const mark = new RegExp(`\\{\\s*${name}\\b`)
  if (mark.test(text)) return true
  if (!translator) return false
  try {
    if (!translator.hasMessage(text)) return false
    if (typeof translator.resolveIdentifier !== 'function') return true
    const message = translator.resolveIdentifier(text)?.message
    return typeof message !== 'string' || mark.test(message)
  } catch {
    return true
  }
}

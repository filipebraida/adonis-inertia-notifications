// `actorsText` is adapted from inertiaui/notifications, MIT, © Protone Media B.V.
import type { HttpContext } from '@adonisjs/core/http'

import { interpolate } from './interpolate.js'
import { activeConfig } from './registry.js'

export { interpolate }

/**
 * The shape of the `I18n` instance from `@adonisjs/i18n`, so `ctx.i18n` can
 * be handed over directly. `null` means the app has no i18n.
 */
export type Translator = {
  hasMessage(key: string): boolean
  /**
   * The message of a key, read only to tell whether a translated text uses
   * a placeholder. Without it the placeholder is assumed used.
   */
  resolveIdentifier?(key: string): { message: string } | null
  formatMessage(key: string, values?: object): string
  formatRawMessage(msg: string, values?: object): string
} | null

/**
 * The request's `ctx.i18n`, or `null` when the app has none or the config
 * sets `translate: false`.
 */
export function translatorOf(ctx: HttpContext): Translator {
  if (activeConfig().translate === false) return null
  return (ctx as { i18n?: Translator }).i18n ?? null
}

/**
 * Resolves a text, which is a translation key or a literal with
 * placeholders. Without a translator the placeholders are only filled in.
 */
export function translate(
  text: string,
  values: Record<string, unknown>,
  translator: Translator
): string {
  if (!translator) return interpolate(text, values)
  // intl-messageformat throws on malformed messages: one bad text must not
  // turn a whole response into a 500.
  try {
    return translator.hasMessage(text)
      ? translator.formatMessage(text, values)
      : translator.formatRawMessage(text, values)
  } catch {
    return interpolate(text, values)
  }
}

/**
 * The texts of `{actors}` by how many actors there are: the translation key
 * the app may define, and the English ICU message used when it lacks it.
 */
export const ACTORS_TEXTS = {
  one: { key: 'inbox.actors_one', fallback: '{name}' },
  two: { key: 'inbox.actors_two', fallback: '{name} and {other}' },
  many: {
    key: 'inbox.actors_many',
    fallback: '{name} and {count, plural, one {# other} other {# others}}',
  },
} as const

/** The English fallbacks of `ACTORS_TEXTS`, for when there is no translator. */
const ENGLISH_ACTORS = {
  one: (v: { name: string }) => v.name,
  two: (v: { name: string; other: string }) => `${v.name} and ${v.other}`,
  many: (v: { name: string; count: number }) =>
    `${v.name} and ${v.count} ${v.count === 1 ? 'other' : 'others'}`,
}

/**
 * The `{actors}` value of a title or body: "Sophie", "Sophie and Maria",
 * "Sophie and 2 others". `names` are the newest actors first, `count` the
 * number of distinct actors in all; '' without any.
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
    // A malformed translation falls back to English rather than failing.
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
 * the `{name}` placeholder, so costly values are only computed when needed.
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

/**
 * The texts of a digest mail: the translation key the app may define, and
 * the English ICU message used when it lacks it. `subject` takes `{count}`,
 * `lead` takes `{count}` and `{category}`, `other` labels notifications
 * without a category.
 */
export const DIGEST_TEXTS = {
  subject: {
    key: 'inbox.digest_subject',
    fallback: 'You have {count, plural, one {# new notification} other {# new notifications}}',
  },
  lead: { key: 'inbox.digest_lead', fallback: '{count} in {category}' },
  viewAll: { key: 'inbox.digest_view_all', fallback: 'View all notifications' },
  manage: { key: 'inbox.digest_manage', fallback: 'Manage your preferences' },
  footer: {
    key: 'inbox.digest_footer',
    fallback: 'You receive this digest because of your notification preferences.',
  },
  other: { key: 'inbox.digest_other', fallback: 'Other' },
} as const

export type DigestTextName = keyof typeof DIGEST_TEXTS

/** The English fallbacks of `DIGEST_TEXTS`, for when there is no translator. */
const ENGLISH_DIGEST: Record<DigestTextName, (values: Record<string, unknown>) => string> = {
  subject: (v) => `You have ${v.count} new ${v.count === 1 ? 'notification' : 'notifications'}`,
  lead: (v) => `${v.count} in ${v.category}`,
  viewAll: () => DIGEST_TEXTS.viewAll.fallback,
  manage: () => DIGEST_TEXTS.manage.fallback,
  footer: () => DIGEST_TEXTS.footer.fallback,
  other: () => DIGEST_TEXTS.other.fallback,
}

/**
 * A text of the digest mail in the translator's language: the app's
 * translation, else the English fallback. Never the key itself.
 */
export function digestText(
  name: DigestTextName,
  values: Record<string, unknown>,
  translator: Translator
): string {
  const { key, fallback } = DIGEST_TEXTS[name]
  if (translator) {
    try {
      return translator.hasMessage(key)
        ? translator.formatMessage(key, values)
        : translator.formatRawMessage(fallback, values)
    } catch {}
  }
  return ENGLISH_DIGEST[name](values)
}

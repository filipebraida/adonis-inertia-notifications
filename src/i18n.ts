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

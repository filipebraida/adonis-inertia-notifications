import type { DateTime } from 'luxon'

import { sanitizeUrl } from '../http/safe_url.js'
import { ACTION_DEFAULTS } from '../toast/toast_action.js'
import type { ActionData, InboxCounts, InboxItem } from '../types.js'
import type { InboxNotification } from './models/inbox_notification.js'

export type { InboxCounts, InboxItem }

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
 * Replaces `{name}` with the matching value. Only own keys count, so
 * placeholders without a value (or names like `toString`) stay intact.
 */
export function interpolate(text: string, values: Record<string, unknown>): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : match
  )
}

/**
 * Titles and bodies are stored untranslated and resolved at read time, so each
 * viewer gets their own locale. A stored string is either a translation key or
 * a literal message that may carry placeholders. Toasts use the same rule
 * when they are delivered.
 */
export function translate(text: string, values: Record<string, unknown>, translator: Translator) {
  if (!translator) return interpolate(text, values)
  // intl-messageformat throws on malformed messages (unbalanced braces, missing
  // values); one bad row must not turn the whole list into a 500.
  try {
    return translator.hasMessage(text)
      ? translator.formatMessage(text, values)
      : translator.formatRawMessage(text, values)
  } catch {
    return interpolate(text, values)
  }
}

function iso(date: DateTime | null): string | null {
  return date ? (date.toUTC().toISO() as string) : null
}

/**
 * Stored urls are sanitized on the way out rather than on the way in, so
 * rows written before (or by hand) get the same treatment. Rows written
 * before an action field existed get its default, so every action reaches
 * the client with the same shape.
 */
function serializeAction(action: ActionData): ActionData {
  return { ...ACTION_DEFAULTS, ...action, url: sanitizeUrl(action.url) }
}

export function serializeItem(row: InboxNotification, translator: Translator): InboxItem {
  const data = row.data
  // Rows written by older versions may lack the values objects.
  const titleValues = data.titleValues ?? {}
  const bodyValues = data.bodyValues ?? {}
  return {
    id: row.id,
    type: row.type,
    category: row.category,
    group: row.groupKey,
    title: translate(data.title, titleValues, translator),
    body: data.body === null ? null : translate(data.body, bodyValues, translator),
    icon: data.icon,
    image: data.image,
    url: sanitizeUrl(data.url),
    actions: (data.actions ?? []).map(serializeAction),
    actor: data.actor,
    toast: data.toast,
    meta: data.meta,
    readAt: iso(row.readAt),
    seenAt: iso(row.seenAt),
    archivedAt: iso(row.archivedAt),
    result: row.result,
    createdAt: iso(row.createdAt) as string,
  }
}

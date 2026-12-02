import type { DateTime } from 'luxon'

import { sanitizeUrl } from '../http/safe_url.js'
import { interpolate, translate, type Translator } from '../i18n.js'
import { ACTION_DEFAULTS } from '../toast/toast_action.js'
import type {
  ActionData,
  InboxCounts,
  InboxItem,
  JsonObject,
  InboxTabConfig,
  StoredActionData,
} from '../types.js'
import type { InboxNotification } from './models/inbox_notification.js'
import { matchingTabs } from './tab_match.js'

export type { InboxCounts, InboxItem }

// The helpers moved to a neutral module shared with the toasts; re-exported
// here, where they were first exported.
export { interpolate, translate, type Translator }

function iso(date: DateTime | null): string | null {
  return date ? (date.toUTC().toISO() as string) : null
}

/**
 * Stored urls are sanitized on the way out rather than on the way in, so
 * rows written before (or by hand) get the same treatment. Rows written
 * before an action field existed get its default, so every action reaches
 * the client with the same shape. The texts are translated here, with the
 * values stored next to them (none in rows written before they were), and
 * the values stay on the server.
 */
function serializeAction(stored: StoredActionData, translator: Translator): ActionData {
  const { values, ...action } = { ...ACTION_DEFAULTS, ...stored }
  const text = (value: string | null, vars: Record<string, unknown> | undefined) =>
    value === null ? null : translate(value, vars ?? {}, translator)
  return {
    ...action,
    label: translate(action.label, values?.label ?? {}, translator),
    altText: text(action.altText, values?.altText),
    result: text(action.result, values?.result),
    url: sanitizeUrl(action.url),
  }
}

/**
 * `tabs` is the config's: each item names the tabs it matches, so the
 * browser can place it in a tab's list without knowing the tab's meta.
 * `extras` carries what is read per page rather than per row (`muted`).
 */
export function serializeItem(
  row: InboxNotification,
  translator: Translator,
  tabs: Pick<InboxTabConfig, 'key' | 'category' | 'meta'>[] = [],
  extras: { muted?: boolean } = {}
): InboxItem {
  const data = row.data
  // Rows written by older versions may lack the values objects.
  const titleValues = data.titleValues ?? {}
  const bodyValues = data.bodyValues ?? {}
  // Translated in reading order (title, body, actions), as before the
  // result needed the actions first.
  const title = translate(data.title, titleValues, translator)
  const body = data.body === null ? null : translate(data.body, bodyValues, translator)
  const actions = (data.actions ?? []).map((action) => serializeAction(action, translator))
  // A completion stored by index (what the client sends) keeps no text: its
  // message is the action's `result`, translated here like the other action
  // texts, so each reader gets it in their locale. A message given
  // explicitly wins.
  const result =
    row.result && row.result.message === null && row.result.action !== null
      ? { ...row.result, message: actions[row.result.action]?.result ?? null }
      : row.result
  return {
    id: row.id,
    type: row.type,
    category: row.category,
    group: row.groupKey,
    title,
    body,
    icon: data.icon,
    image: data.image,
    url: sanitizeUrl(data.url),
    actions,
    actor: data.actor,
    toast: data.toast,
    // Read back from the JSON column.
    meta: data.meta as JsonObject,
    tabs: matchingTabs({ category: row.category, meta: data.meta }, tabs),
    readAt: iso(row.readAt),
    seenAt: iso(row.seenAt),
    archivedAt: iso(row.archivedAt),
    result,
    createdAt: iso(row.createdAt) as string,
    snoozedUntil: iso(row.snoozedUntil),
    // Whether the reader muted the item's thread: read for a whole page at
    // once by the caller (`InboxManager.mutedFor`), so it comes in apart.
    muted: extras.muted === true,
    // Neutral until collapsing is read: a plain row stands for one
    // notification, by its own actor.
    actors: data.actor ? [data.actor] : [],
    actorCount: data.actor ? 1 : 0,
    total: 1,
  }
}

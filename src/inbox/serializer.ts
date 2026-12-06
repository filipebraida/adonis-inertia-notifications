import type { DateTime } from 'luxon'

import { sanitizeUrl } from '../http/safe_url.js'
import { actorsText, interpolate, translate, type Translator, usesPlaceholder } from '../i18n.js'
import { ACTION_DEFAULTS } from '../toast/toast_action.js'
import type {
  ActionData,
  InboxActor,
  InboxCounts,
  InboxItem,
  JsonObject,
  InboxTabConfig,
  StoredActionData,
} from '../types.js'
import type { InboxNotification } from './models/inbox_notification.js'
import { matchingTabs } from './tab_match.js'
import { pushTagOf } from '../push/tag.js'

export type { InboxCounts, InboxItem }

// Re-exported from the module shared with the toasts.
export { interpolate, translate, type Translator }

function iso(date: DateTime | null): string | null {
  return date ? (date.toUTC().toISO() as string) : null
}

/**
 * Urls are sanitized on the way out, so rows written by hand get the same
 * treatment. Missing action fields get their default. The texts are
 * translated here and the stored values stay on the server.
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
 * The texts of an item in the reader's locale: its title and body, with
 * `{actors}` and `{count}` filled from who is behind it, and its actions.
 * Shared by the notifications and the announcements, which have no actor.
 *
 * @internal
 */
export function translatedTexts(
  data: InboxItemTexts,
  translator: Translator,
  actors: InboxActor[],
  actorCount: number
): { title: string; body: string | null; actions: ActionData[] } {
  // `{actors}` names who is behind the item ("Sophie and 2 others") and
  // `{count}` is how many, unless the message set those values itself.
  let named: string | undefined
  const withActors = (text: string, values: Record<string, unknown>) => {
    let given = values
    if (!Object.hasOwn(values, 'actors') && usesPlaceholder(text, 'actors', translator)) {
      named ??= actorsText(
        actors.map((actor) => actor.name),
        actorCount,
        translator
      )
      given = { actors: named, ...given }
    }
    if (
      !Object.hasOwn(values, 'count') &&
      (given !== values || usesPlaceholder(text, 'count', translator))
    ) {
      given = { count: actorCount, ...given }
    }
    return given
  }
  // Older rows may lack the values objects.
  const titleValues = withActors(data.title, data.titleValues ?? {})
  const bodyValues = data.body === null ? {} : withActors(data.body, data.bodyValues ?? {})
  const title = translate(data.title, titleValues, translator)
  const body = data.body === null ? null : translate(data.body, bodyValues, translator)
  const actions = (data.actions ?? []).map((action) => serializeAction(action, translator))
  return { title, body, actions }
}

/** What `translatedTexts` reads of an item's data. */
type InboxItemTexts = Pick<
  InboxNotification['data'],
  'title' | 'titleValues' | 'body' | 'bodyValues' | 'actions'
>

/**
 * `tabs` is the config's: each item names the tabs it matches, so the
 * browser needs no tab meta. `extras` carries what is read per page
 * (`muted`) and whether announcements are on; then the item says it is not
 * one (`announcement: false`, `expiresAt: null`), otherwise both keys are
 * absent.
 */
export function serializeItem(
  row: InboxNotification,
  translator: Translator,
  tabs: Pick<InboxTabConfig, 'key' | 'category' | 'meta'>[] = [],
  extras: { muted?: boolean; announcements?: boolean } = {}
): InboxItem {
  const data = row.data
  const { actors, actorCount, total } = actorsOf(row)
  const { title, body, actions } = translatedTexts(data, translator, actors, actorCount)
  // A completion stored by index keeps no text: its message is the action's
  // `result`, translated here. An explicit message wins.
  const result =
    row.result && row.result.message === null && row.result.action !== null
      ? { ...row.result, message: actions[row.result.action]?.result ?? null }
      : row.result
  const item: InboxItem = {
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
    meta: data.meta as JsonObject,
    tabs: matchingTabs({ category: row.category, meta: data.meta }, tabs),
    readAt: iso(row.readAt),
    seenAt: iso(row.seenAt),
    archivedAt: iso(row.archivedAt),
    result,
    createdAt: iso(row.createdAt) as string,
    snoozedUntil: iso(row.snoozedUntil),
    // Read per page by the caller (`InboxManager.mutedFor`).
    muted: extras.muted === true,
    actors,
    actorCount,
    total,
    tag: pushTagOf(row),
  }
  if (extras.announcements === true) {
    item.announcement = false
    item.expiresAt = null
  }
  return item
}

/**
 * Who is behind a row: a collapsed one keeps its newest actors, how many
 * distinct actors it counted and how many deliveries it took; a plain row
 * stands for one notification.
 */
function actorsOf(row: InboxNotification): {
  actors: InboxActor[]
  actorCount: number
  total: number
} {
  const state = row.collapsed
  if (state && typeof state.total === 'number') {
    const actors = (state.actors ?? []).map(({ name, avatar }) => ({
      name,
      avatar: avatar ?? null,
    }))
    // `actorTotal` stays exact past the 200 keys a row keeps.
    const actorCount = state.actorTotal ?? state.actorKeys?.length ?? actors.length
    return { actors, actorCount, total: state.total }
  }
  const actor = row.data.actor
  return { actors: actor ? [actor] : [], actorCount: actor ? 1 : 0, total: 1 }
}

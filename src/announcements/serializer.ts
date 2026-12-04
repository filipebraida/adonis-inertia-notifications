// Adapted from inertiaui/notifications (src/Models/InboxAnnouncement.php, `toInboxArray`),
// MIT, © Protone Media B.V.
import { sanitizeUrl } from '../http/safe_url.js'
import type { Translator } from '../i18n.js'
import { matchingTabs } from '../inbox/tab_match.js'
import { translatedTexts } from '../inbox/serializer.js'
import type { InboxItem, InboxTabConfig, JsonObject } from '../types.js'
import type { AnnouncementRow } from './visibility.js'

const iso = (date: Date | null) => (date ? date.toISOString() : null)

/**
 * An announcement as the notification center lists it: an item like a
 * notification's, translated in the reader's locale, with the person's own
 * state, and what an announcement never has fixed (no thread, toast,
 * actor, result or mute; one delivery). `announcement: true` and its end
 * (`expiresAt`) tell the client what it is; the tag of a system
 * notification is its id.
 *
 * `snoozedUntil` only while the snooze runs at `now`: an ended one stays
 * stored (decision 8) but the announcement is back in the inbox under its
 * id, as a woken notification is (whose `snoozedUntil` is cleared).
 */
export function serializeAnnouncement(
  row: AnnouncementRow,
  translator: Translator,
  tabs: Pick<InboxTabConfig, 'key' | 'category' | 'meta'>[] = [],
  now?: Date
): InboxItem {
  const data = row.data
  const { title, body, actions } = translatedTexts(data, translator, [], 0)
  return {
    id: row.id,
    type: 'announcement',
    category: row.category,
    group: null,
    title,
    body,
    icon: data.icon,
    image: data.image,
    url: sanitizeUrl(data.url),
    actions,
    actor: null,
    toast: null,
    meta: data.meta as JsonObject,
    tabs: matchingTabs({ category: row.category, meta: data.meta }, tabs),
    readAt: iso(row.readAt),
    seenAt: iso(row.seenAt),
    archivedAt: iso(row.archivedAt),
    result: null,
    createdAt: row.createdAt.toISOString(),
    snoozedUntil:
      row.snoozedUntil !== null && (now === undefined || row.snoozedUntil > now)
        ? iso(row.snoozedUntil)
        : null,
    muted: false,
    actors: [],
    actorCount: 0,
    total: 1,
    tag: row.id,
    announcement: true,
    expiresAt: iso(row.expiresAt),
  }
}

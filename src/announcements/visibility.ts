// Adapted from inertiaui/notifications (src/Models/InboxAnnouncement.php, `scopeVisibleTo`,
// `scopeUnexpired`, `applyContext` and `applyPreferences`), MIT, © Protone Media B.V.
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { DatabaseQueryBuilderContract } from '@adonisjs/lucid/types/querybuilder'

import { parseJson, parseSqlDateTime, sqlDateTime } from '../inbox/inbox_query.js'
import type { InboxData, NotifiableRef } from '../types.js'

/**
 * What one read of a person needs to tell which announcements they see,
 * built once per read entry point by `inbox.announcements.scopeFor()`
 * (decision 19): the time of the read, the tenant read, the stored
 * audiences that include the person and the categories they switched off
 * for the inbox among the live announcements'.
 */
export type AnnouncementScope = {
  now: Date
  tenantId: string | null
  audiences: string[]
  switchedOff: string[]
}

/** The tables of the announcements and of each person's state of them. */
export type AnnouncementTables = { announcements: string; states: string }

/** An announcement as one person sees it: the announcement, with their own state. */
export type AnnouncementRow = {
  id: string
  type: string
  category: string | null
  data: InboxData
  expiresAt: Date | null
  createdAt: Date
  readAt: Date | null
  seenAt: Date | null
  archivedAt: Date | null
  snoozedUntil: Date | null
}

export type AnnouncementQuery = DatabaseQueryBuilderContract<Record<string, unknown>>

/** The tenant of a read: no tenant is stored as `''` in the inbox tables, and is `null` here. */
export function scopeTenant(target: NotifiableRef): string | null {
  return target.tenantId === null || target.tenantId === undefined || target.tenantId === ''
    ? null
    : target.tenantId
}

/**
 * Not expired at `now`, strictly (decision 4: an end that is now is
 * gone), in the tenant read: an announcement without a tenant shows in
 * every tenant and in an app without tenants; one with a tenant only in
 * that tenant. The two conditions of the scope's own `DISTINCT` read too.
 */
export function whereLive<Q extends AnnouncementQuery>(
  query: Q,
  client: QueryClientContract,
  table: string,
  now: Date,
  tenantId: string | null
): Q {
  query.where((q: AnnouncementQuery) =>
    q.whereNull(`${table}.expires_at`).orWhere(`${table}.expires_at`, '>', sqlDateTime(client, now))
  )
  if (tenantId === null) query.whereNull(`${table}.tenant_id`)
  else
    query.where((q: AnnouncementQuery) =>
      q.whereNull(`${table}.tenant_id`).orWhere(`${table}.tenant_id`, tenantId)
    )
  return query
}

/**
 * The announcements `target` sees, with their state: the person's state
 * row left joined (none until they act on it), not removed by them
 * (`dismissed_at`), live (`whereLive`), for everyone or an audience that
 * includes them, and without a category they switched off. An empty list
 * of audiences or categories adds no `IN ()`. Unordered; the columns of
 * `AnnouncementRow`, raw (`toAnnouncementRow` reads them).
 */
export function visibleAnnouncements(
  client: QueryClientContract,
  tables: AnnouncementTables,
  target: NotifiableRef,
  scope: AnnouncementScope
): AnnouncementQuery {
  const a = tables.announcements
  const s = tables.states
  const query = client
    .from(a)
    .leftJoin(s, (join) => {
      join
        .on(`${s}.announcement_id`, '=', `${a}.id`)
        .andOnVal(`${s}.notifiable_type`, '=', target.type)
        .andOnVal(`${s}.notifiable_id`, '=', target.id)
    })
    .whereNull(`${s}.dismissed_at`)
    .select(
      `${a}.id`,
      `${a}.type`,
      `${a}.category`,
      `${a}.data`,
      `${a}.expires_at`,
      `${a}.created_at`,
      `${s}.read_at`,
      `${s}.seen_at`,
      `${s}.archived_at`,
      `${s}.snoozed_until`
    ) as AnnouncementQuery
  whereLive(query, client, a, scope.now, scope.tenantId)
  if (scope.audiences.length === 0) query.whereNull(`${a}.audience`)
  else {
    query.where((q: AnnouncementQuery) =>
      q.whereNull(`${a}.audience`).orWhereIn(`${a}.audience`, scope.audiences)
    )
  }
  if (scope.switchedOff.length > 0) {
    query.where((q: AnnouncementQuery) =>
      q.whereNull(`${a}.category`).orWhereNotIn(`${a}.category`, scope.switchedOff)
    )
  }
  return query
}

/** A row of `visibleAnnouncements`, read. */
export function toAnnouncementRow(
  client: QueryClientContract,
  row: Record<string, unknown>
): AnnouncementRow {
  return {
    id: String(row.id),
    type: String(row.type),
    category: (row.category as string | null) ?? null,
    data: parseJson<InboxData>(row.data),
    expiresAt: parseSqlDateTime(client, row.expires_at),
    createdAt: parseSqlDateTime(client, row.created_at)!,
    readAt: parseSqlDateTime(client, row.read_at),
    seenAt: parseSqlDateTime(client, row.seen_at),
    archivedAt: parseSqlDateTime(client, row.archived_at),
    snoozedUntil: parseSqlDateTime(client, row.snoozed_until),
  }
}

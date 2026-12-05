// Adapted from inertiaui/notifications (src/Models/InboxAnnouncement.php, `scopeVisibleTo`,
// `scopeUnexpired`, `applyContext` and `applyPreferences`; the state upserts of
// src/Models/InboxAnnouncementState.php and `updateStates`), MIT, © Protone Media B.V.
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { DatabaseQueryBuilderContract } from '@adonisjs/lucid/types/querybuilder'

import { parseJson, parseSqlDateTime } from '../inbox/inbox_query.js'
import type { InboxData, NotifiableRef } from '../types.js'

/**
 * What one read of a person needs to tell which announcements they see,
 * built once per read entry point by `inbox.announcements.scopeFor()`
 * (decision 19): the person it was built for (`owner`), the time of the
 * read, the tenant read, the stored audiences that include the person and
 * the categories they switched off for the inbox among the live
 * announcements'. A read given a scope built for someone else, or for
 * another tenant, sees no announcement (`scopeFits`, fail closed).
 */
export type AnnouncementScope = {
  owner: { type: string; id: string }
  now: Date
  tenantId: string | null
  audiences: string[]
  switchedOff: string[]
  /**
   * The stored audiences (with their parameters) whose call threw or did
   * not answer in time in this read: hidden, but not a "no" (Final
   * re-review m-5). Absent when every audience answered.
   */
  unsure?: string[]
}

/**
 * Whether `scope` was built for `target`: the same owner (type and id) in
 * the same tenant read. Anything else answers `false`, and the read then
 * sees no announcement (Task 2 review m-7).
 */
export function scopeFits(scope: AnnouncementScope, target: NotifiableRef): boolean {
  return (
    scope.owner?.type === target.type &&
    scope.owner?.id === target.id &&
    scope.tenantId === scopeTenant(target)
  )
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
 * An end as the `expires_at` column keeps it, epoch milliseconds (a
 * BIGINT, exact on every database; Final review A, m-1), read back: pg
 * hands a BIGINT as a string. `null` without an end.
 */
export function instantOf(value: unknown): Date | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  const ms = Number(value)
  return Number.isFinite(ms) ? new Date(ms) : null
}

/**
 * Not expired at `now`, strictly (decision 4: an end that is now is
 * gone), in the tenant read: an announcement without a tenant shows in
 * every tenant and in an app without tenants; one with a tenant only in
 * that tenant. The two conditions of the scope's own `DISTINCT` read too.
 */
export function whereLive<Q extends AnnouncementQuery>(
  query: Q,
  table: string,
  now: Date,
  tenantId: string | null
): Q {
  query.where((q: AnnouncementQuery) =>
    q.whereNull(`${table}.expires_at`).orWhere(`${table}.expires_at`, '>', now.getTime())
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
  whereLive(query, a, scope.now, scope.tenantId)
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
    expiresAt: instantOf(row.expires_at),
    createdAt: parseSqlDateTime(client, row.created_at)!,
    readAt: parseSqlDateTime(client, row.read_at),
    seenAt: parseSqlDateTime(client, row.seen_at),
    archivedAt: parseSqlDateTime(client, row.archived_at),
    snoozedUntil: parseSqlDateTime(client, row.snoozed_until),
  }
}

/** What a person can do to an announcement: the inbox's state changes, `delete` removing it from their center. */
export type AnnouncementAction =
  'read' | 'unread' | 'seen' | 'archive' | 'unarchive' | 'delete' | 'snooze' | 'unsnooze'

/** The state rows are written in chunks of this many, under every database's bound parameter limit. */
const STATE_CHUNK = 500

/**
 * Narrows a `visibleAnnouncements` query to the ones `action` would
 * change for the person, as `#pending` does the notifications (no state
 * row reads as all nulls). Unlike a notification, a snooze that ended
 * stays stored (decision 8: it ends in place, no wake), so `unsnooze`
 * only takes a snooze still running at `stamp`.
 */
export function pendingAnnouncements<Q extends AnnouncementQuery>(
  query: Q,
  action: AnnouncementAction,
  stamp: string
): Q {
  switch (action) {
    case 'read':
      return query.where((q: AnnouncementQuery) =>
        q.whereNull('read_at').orWhereNull('seen_at')
      ) as Q
    case 'unread':
      return query.whereNotNull('read_at') as Q
    case 'seen':
      return query.whereNull('seen_at') as Q
    case 'archive':
    case 'snooze':
      return query.whereNull('archived_at') as Q
    case 'unarchive':
      return query.whereNotNull('archived_at') as Q
    // Visible means not removed yet.
    case 'delete':
      return query
    case 'unsnooze':
      return query.whereNull('archived_at').where('snoozed_until', '>', stamp) as Q
  }
}

/**
 * Writes `action` into the person's state of each of `ids` (announcements
 * the caller found visible and pending, `pendingAnnouncements`): one
 * upsert per chunk on the person's key, the other columns kept. `read`
 * keeps a read or seen time already there (`COALESCE`, as the
 * notifications' `#apply`); `delete` is `dismissed_at`; every write moves
 * `state_changed_at`, which the revision reads. `stamp` and `until` are
 * `sqlDateTime` values. Returns `ids`.
 */
export async function applyAnnouncementState(
  trx: TransactionClientContract,
  tables: AnnouncementTables,
  target: NotifiableRef,
  ids: string[],
  action: AnnouncementAction,
  stamp: string,
  until?: string
): Promise<string[]> {
  if (ids.length === 0) return []
  const s = tables.states
  // The stamp already there wins (two tabs writing at once keep the first),
  // the table name quoted as an identifier (a configured name may need it).
  const kept = (column: string) => trx.knexRawQuery('COALESCE(??, ?)', [`${s}.${column}`, stamp])
  const written: Record<AnnouncementAction, { insert: Record<string, unknown>; merge?: object }> = {
    read: {
      insert: { read_at: stamp, seen_at: stamp },
      merge: { read_at: kept('read_at'), seen_at: kept('seen_at') },
    },
    unread: { insert: { read_at: null } },
    seen: { insert: { seen_at: stamp }, merge: { seen_at: kept('seen_at') } },
    archive: { insert: { archived_at: stamp } },
    unarchive: { insert: { archived_at: null } },
    delete: { insert: { dismissed_at: stamp } },
    snooze: { insert: { snoozed_until: until ?? null } },
    unsnooze: { insert: { snoozed_until: null } },
  }
  const { insert, merge = insert } = written[action]
  for (let i = 0; i < ids.length; i += STATE_CHUNK) {
    await trx
      .knexQuery()
      .table(s)
      .insert(
        ids.slice(i, i + STATE_CHUNK).map((id) => ({
          announcement_id: id,
          notifiable_type: target.type,
          notifiable_id: target.id,
          ...insert,
          state_changed_at: stamp,
        }))
      )
      .onConflict(['announcement_id', 'notifiable_type', 'notifiable_id'])
      .merge({ ...merge, state_changed_at: stamp })
  }
  return ids
}

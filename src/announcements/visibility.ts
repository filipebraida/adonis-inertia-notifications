// Adapted from inertiaui/notifications (src/Models/InboxAnnouncement.php, `scopeVisibleTo`,
// `scopeUnexpired`, `applyContext` and `applyPreferences`; the state upserts of
// src/Models/InboxAnnouncementState.php and `updateStates`), MIT, © Protone Media B.V.
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { DatabaseQueryBuilderContract } from '@adonisjs/lucid/types/querybuilder'

import { parseJson, parseSqlDateTime } from '../inbox/inbox_query.js'
import type { InboxData, NotifiableRef } from '../types.js'

/** What one read of a person needs to tell which announcements they see, built once per read by `inbox.announcements.scopeFor()`. A read given a scope built for someone else, or another tenant, sees nothing (`scopeFits`, fail closed). */
export type AnnouncementScope = {
  owner: { type: string; id: string }
  now: Date
  tenantId: string | null
  audiences: string[]
  switchedOff: string[]
  /** Stored audiences whose call threw or timed out in this read: hidden, but not a "no". */
  unsure?: string[]
}

/** Whether `scope` was built for `target`: the same owner in the same tenant read. */
export function scopeFits(scope: AnnouncementScope, target: NotifiableRef): boolean {
  return (
    scope.owner?.type === target.type &&
    scope.owner?.id === target.id &&
    scope.tenantId === scopeTenant(target)
  )
}

export type AnnouncementTables = { announcements: string; states: string }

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

export function scopeTenant(target: NotifiableRef): string | null {
  return target.tenantId === null || target.tenantId === undefined || target.tenantId === ''
    ? null
    : target.tenantId
}

/** An end as the `expires_at` column keeps it, epoch milliseconds (pg hands a BIGINT back as a string). `null` without an end. */
export function instantOf(value: unknown): Date | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  const ms = Number(value)
  return Number.isFinite(ms) ? new Date(ms) : null
}

/** Not expired at `now`, strictly, in the tenant read: an announcement without a tenant shows in every tenant, one with a tenant only in that tenant. */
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

/** The announcements `target` sees, with their state: not removed by them, live, for everyone or an audience that includes them, and without a category they switched off. Unordered; raw columns for `toAnnouncementRow`. */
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

export type AnnouncementAction =
  'read' | 'unread' | 'seen' | 'archive' | 'unarchive' | 'delete' | 'snooze' | 'unsnooze'

const STATE_CHUNK = 500

/** Narrows a `visibleAnnouncements` query to the ones `action` would change for the person. Unlike a notification, a snooze that ended stays stored, so `unsnooze` only takes a snooze still running at `stamp`. */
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
    case 'delete':
      return query
    case 'unsnooze':
      return query.whereNull('archived_at').where('snoozed_until', '>', stamp) as Q
  }
}

/** Writes `action` into the person's state of each of `ids`: one upsert per chunk, other columns kept. `read` keeps a read or seen time already there; every write moves `state_changed_at`, which the revision reads. Returns `ids`. */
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
  // The stamp already there wins (two tabs writing at once keep the first); the table name is
  // quoted since a configured name may need it.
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

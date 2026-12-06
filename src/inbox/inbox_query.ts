import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { LucidModel, LucidRow, ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { DateTime } from 'luxon'

import { E_INBOX_FIELD_TOO_LONG, E_INBOX_OWNER_TOO_LONG } from '../errors.js'
import { isPruneDays, MAX_PRUNE_DAYS } from '../prune_days.js'
import type { InboxTabConfig, NotifiableRef } from '../types.js'
import { InboxNotification } from './models/inbox_notification.js'

export type InboxQuery = ModelQueryBuilderContract<typeof InboxNotification>

/** The size of the owner columns in the migration stub. */
export const MAX_OWNER_LENGTH = 100

/**
 * The columns that identify whose item a row is. "No tenant" is stored as
 * '', so a null tenant becomes '' here too.
 *
 * Every read and write resolves the owner here, so an owner longer than its
 * column is refused here, on reads as well as writes, instead of failing
 * with a raw database error or finding nothing.
 */
export function ownerScope(target: NotifiableRef) {
  const scope = {
    notifiable_type: target.type,
    notifiable_id: target.id,
    tenant_id: target.tenantId ?? '',
  }
  for (const [field, value] of Object.entries(scope)) {
    if (value.length > MAX_OWNER_LENGTH) {
      throw new E_INBOX_OWNER_TOO_LONG([field, value.length, MAX_OWNER_LENGTH])
    }
  }
  return scope
}

/** A deadlock reported by the database (MySQL `ER_LOCK_DEADLOCK`, Postgres `40P01`): the transaction can run again. */
export function isDeadlock(error: unknown): boolean {
  const { code, errno } = (error ?? {}) as { code?: unknown; errno?: unknown }
  return code === 'ER_LOCK_DEADLOCK' || errno === 1213 || code === '40P01'
}

/** The width of `type`, `category`, `group_key` and `unique_key` in the migration stub. */
export const MAX_FIELD_LENGTH = 255

/** The fields of a message that land in a bounded column, by their message names. */
export type BoundedFields = {
  key?: string | null
  once?: string | null
  type?: string | null
  category?: string | null
  group?: string | null
}

/**
 * Refuses a field longer than its column (`E_INBOX_FIELD_TOO_LONG`) before
 * anything is written. Without it MySQL's `INSERT IGNORE` (the key and once
 * paths) would store it cut short, and no later send would match it. Counted
 * in characters, as `VARCHAR` counts them, not UTF-16 units.
 */
export function checkFieldLengths(fields: BoundedFields): void {
  for (const [field, value] of Object.entries(fields)) {
    if (typeof value === 'string' && isFieldTooLong(value)) {
      throw new E_INBOX_FIELD_TOO_LONG([field, [...value].length, MAX_FIELD_LENGTH])
    }
  }
}

/** Whether a value is longer than a bounded column, counted in code points as `VARCHAR(255)` does. */
export function isFieldTooLong(value: string): boolean {
  return value.length > MAX_FIELD_LENGTH && [...value].length > MAX_FIELD_LENGTH
}

/** Every read and write starts from this query, so a row of another owner is never reached by id alone. */
export function inboxQuery(target: NotifiableRef, client?: QueryClientContract): InboxQuery {
  return InboxNotification.query(client ? { client } : undefined).where(ownerScope(target))
}

/**
 * Formats a date the way Lucid writes date columns for the dialect, so bulk
 * updates compare like rows saved by the model. SQLite and MySQL store local
 * time without a zone; the others accept ISO. Done by hand to avoid a
 * runtime import of luxon.
 */
export function sqlDateTime(client: QueryClientContract, date: Date): string {
  if (client.dialect.dateTimeFormat !== 'yyyy-MM-dd HH:mm:ss') return date.toISOString()
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  )
}

/**
 * The instant `days` before `now`, what every `prune(days)` deletes before.
 * `days` must be positive and finite, at most `MAX_PRUNE_DAYS`, with the
 * cutoff in the year 1000 or later, else `RangeError`: 0 would delete
 * everything, and an earlier cutoff compares as text after every row on
 * SQLite and MySQL.
 */
export function pruneCutoff(now: number, days: number): Date {
  const cutoff = new Date(now - days * 24 * 60 * 60 * 1000)
  if (!isPruneDays(days) || Number.isNaN(cutoff.getTime())) {
    throw new RangeError(
      `adonis-inertia-notifications: prune days must be a positive number of days up to ${MAX_PRUNE_DAYS}, not ${String(days)}`
    )
  }
  if (cutoff.getFullYear() < 1000 || cutoff.getUTCFullYear() < 1000) {
    throw new RangeError(
      `adonis-inertia-notifications: prune days ${String(days)} put the cutoff before the year 1000`
    )
  }
  return cutoff
}

/**
 * A DATETIME column written as its instant, whatever zone the `DateTime`
 * carries: Lucid alone formats the wall clock of that zone, which SQLite and
 * MySQL read back as local time (a `Asia/Kolkata` time comes back 5h30 off).
 * Written by `sqlDateTime`, like every raw query of the package. Anything
 * but a `DateTime`, `null` or a string is refused, as Lucid does. `model`
 * names the model in the errors.
 */
export function instantColumn(model: string) {
  return {
    prepare: (value: unknown, attribute: string, row: LucidRow) => {
      if (value === null || value === undefined || typeof value === 'string') return value
      const toJSDate = (value as Partial<DateTime>).toJSDate
      if (typeof toJSDate !== 'function' || value instanceof Date) {
        throw new Error(
          `${model}.${attribute}: the value must be a luxon DateTime (DateTime.fromJSDate(date) for a Date)`
        )
      }
      if ((value as DateTime).isValid === false) {
        throw new Error(`${model}.${attribute}: an invalid DateTime`)
      }
      const lucidModel = row.constructor as LucidModel
      return sqlDateTime(lucidModel.query(row.$options).client, toJSDate.call(value))
    },
  }
}

/** Some drivers hand JSON columns back as strings and others as parsed values. */
export function parseJson<T = unknown>(value: unknown): T {
  return (typeof value === 'string' ? JSON.parse(value) : value) as T
}

/**
 * Reads a date that came back untyped (an aggregate such as
 * `MIN(snoozed_until)`) by the convention `sqlDateTime` writes: a
 * `yyyy-MM-dd HH:mm:ss` is local time on SQLite and MySQL; pg and mysql2
 * already hand a `Date`. `null` when there is no date.
 */
export function parseSqlDateTime(client: QueryClientContract, value: unknown): Date | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (typeof value !== 'string') return null
  const local = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3})\d*)?$/.exec(
    value
  )
  if (local && client.dialect.dateTimeFormat === 'yyyy-MM-dd HH:mm:ss') {
    const [, y, mo, d, h, mi, sec, ms] = local
    return new Date(+y, +mo - 1, +d, +h, +mi, +sec, ms ? +ms.padEnd(3, '0') : 0)
  }
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : new Date(time)
}

/** The same instant cut to the whole second, the precision every dialect keeps. */
export function wholeSeconds(date: Date): Date {
  return new Date(Math.floor(date.getTime() / 1000) * 1000)
}

/**
 * Whether a row is not snoozed at `stamp` (the `sqlDateTime` of now): never
 * snoozed, or the snooze ended. SQL for a `where` and for the counts' `CASE`.
 */
export function notSnoozedCondition(stamp: string): SqlCondition {
  return { sql: '(snoozed_until IS NULL OR snoozed_until <= ?)', bindings: [stamp] }
}

/** The rows in the inbox: not archived, and not snoozed past `now`. The counts write the same condition into their sums. */
export function whereActive<Q extends InboxQuery>(query: Q, now: Date = new Date()): Q {
  const { sql, bindings } = notSnoozedCondition(sqlDateTime(query.client, now))
  query.whereNull('archived_at').whereRaw(sql, bindings as any[])
  return query
}

/** The Snoozed list: not archived, snoozed until a time still to come. */
export function whereSnoozed<Q extends InboxQuery>(query: Q, now: Date = new Date()): Q {
  query.whereNull('archived_at').where('snoozed_until', '>', sqlDateTime(query.client, now))
  return query
}

/** The rows the wake brings back: not archived, and snoozed until a time that has come. */
export function whereDue<Q extends InboxQuery>(query: Q, now: Date = new Date()): Q {
  query
    .whereNull('archived_at')
    .whereNotNull('snoozed_until')
    .where('snoozed_until', '<=', sqlDateTime(query.client, now))
  return query
}

/** The dialects whose JSON functions `tabCondition` writes for SQLite. */
const SQLITE_DIALECTS = new Set(['sqlite3', 'better-sqlite3', 'libsql'])

/** Whether the client talks to SQLite, which has no `SELECT ... FOR UPDATE` (knex warns) and serializes writes anyway. */
export function isSqlite(client: QueryClientContract): boolean {
  return SQLITE_DIALECTS.has(client.dialect.name)
}

/**
 * Dialect and connection `client` names `tabCondition` can write tab meta
 * for. Both are listed so the boot check needs no connection.
 */
const META_CLIENTS = new Set([
  'postgres',
  'pg',
  'postgresql',
  'mysql',
  'mysql2',
  ...SQLITE_DIALECTS,
])

/** Fails when a tab filters by meta on a database whose JSON functions the package does not write. Called at boot and again per query. */
export function assertTabMetaSupported(
  dialectOrClient: string,
  tabs: Pick<InboxTabConfig, 'meta'>[]
): void {
  if (META_CLIENTS.has(dialectOrClient)) return
  if (!tabs.some((tab) => Object.keys(tab.meta ?? {}).length > 0)) return
  throw new Error(`adonis-inertia-notifications: tab meta is not supported on ${dialectOrClient}`)
}

/** A piece of SQL with its bindings, to use in `whereRaw()` or inside a `CASE`. */
export type SqlCondition = { sql: string; bindings: unknown[] }

/**
 * What a tab matches: its category and each meta value, compared by type and
 * value. Values and the JSON path are bound; the path comes only from meta
 * keys `defineConfig` held to `\w+`, never from a request.
 */
export function tabCondition(
  client: QueryClientContract,
  tab: Pick<InboxTabConfig, 'category' | 'meta'>
): SqlCondition {
  const parts: string[] = []
  const bindings: unknown[] = []

  if (tab.category !== undefined) {
    const categories = Array.isArray(tab.category) ? tab.category : [tab.category]
    parts.push(`category IN (${categories.map(() => '?').join(', ')})`)
    bindings.push(...categories)
  }

  const meta = Object.entries(tab.meta ?? {})
  if (meta.length > 0) {
    const dialect = client.dialect.name
    assertTabMetaSupported(dialect, [tab])
    if (dialect === 'postgres') {
      // jsonb containment is typed: {"n": 3} does not contain {"n": "3"}.
      parts.push(`data->'meta' @> CAST(? AS jsonb)`)
      bindings.push(JSON.stringify(Object.fromEntries(meta)))
    } else if (dialect === 'mysql') {
      // Not JSON_CONTAINS: it finds a scalar inside an array ([3] contains
      // 3), which no other dialect nor `matchesTab` does. A missing key
      // extracts as NULL and matches nothing. Strings compare as utf8mb4_bin.
      for (const [key, value] of meta) {
        const path = `$.meta.${key}`
        if (typeof value === 'boolean') {
          parts.push(`JSON_TYPE(JSON_EXTRACT(data, ?)) = 'BOOLEAN' AND JSON_EXTRACT(data, ?) = ?`)
          bindings.push(path, path, value)
        } else if (typeof value === 'number') {
          parts.push(
            `JSON_TYPE(JSON_EXTRACT(data, ?)) IN ('INTEGER', 'UNSIGNED INTEGER', 'DOUBLE', 'DECIMAL')` +
              ` AND JSON_EXTRACT(data, ?) = ?`
          )
          bindings.push(path, path, value)
        } else {
          parts.push(
            `JSON_TYPE(JSON_EXTRACT(data, ?)) = 'STRING' AND JSON_UNQUOTE(JSON_EXTRACT(data, ?)) = ?`
          )
          bindings.push(path, path, value)
        }
      }
    } else if (SQLITE_DIALECTS.has(dialect)) {
      // json_extract turns JSON true into 1, so the JSON type is checked too.
      for (const [key, value] of meta) {
        const path = `$.meta.${key}`
        if (typeof value === 'boolean') {
          parts.push('json_type(data, ?) = ?')
          bindings.push(path, value ? 'true' : 'false')
        } else if (typeof value === 'number') {
          parts.push(`json_type(data, ?) IN ('integer', 'real') AND json_extract(data, ?) = ?`)
          bindings.push(path, path, value)
        } else {
          parts.push(`json_type(data, ?) = 'text' AND json_extract(data, ?) = ?`)
          bindings.push(path, path, value)
        }
      }
    } else {
      // Better a clear error than SQL another database reads differently.
      throw new Error(`adonis-inertia-notifications: tab meta is not supported on ${dialect}`)
    }
  }

  return { sql: parts.length > 0 ? parts.join(' AND ') : '1 = 1', bindings }
}

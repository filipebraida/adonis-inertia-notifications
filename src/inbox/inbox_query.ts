import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'

import { E_INBOX_OWNER_TOO_LONG } from '../errors.js'
import type { InboxTabConfig, NotifiableRef } from '../types.js'
import { InboxNotification } from './models/inbox_notification.js'

export type InboxQuery = ModelQueryBuilderContract<typeof InboxNotification>

/** The size of the owner columns in the migration stub. */
export const MAX_OWNER_LENGTH = 100

/**
 * The columns that identify whose item a row is. "No tenant" is stored as
 * '' (see the migration), so a null tenant has to become '' here too or it
 * would never match.
 *
 * Every read and write resolves the owner here, so this is where an owner
 * longer than its column is refused: a write would otherwise fail with a
 * raw database error (Postgres, MySQL) or be stored where no other
 * database could, and a read could only ever find nothing. Throwing on
 * both, like a missing target does, points at the resolver at fault.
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

/**
 * Every read and write of the inbox starts from this query, so a row of
 * another notifiable or tenant can never be reached by id alone.
 */
export function inboxQuery(target: NotifiableRef, client?: QueryClientContract): InboxQuery {
  return InboxNotification.query(client ? { client } : undefined).where(ownerScope(target))
}

/**
 * Formats a date the way Lucid writes date columns for the dialect, so rows
 * updated in bulk compare and parse exactly like rows saved by the model.
 * Done by hand to avoid a runtime import of luxon: SQLite and MySQL store
 * local time without a zone, the other dialects accept ISO with an offset.
 */
export function sqlDateTime(client: QueryClientContract, date: Date): string {
  if (client.dialect.dateTimeFormat !== 'yyyy-MM-dd HH:mm:ss') return date.toISOString()
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  )
}

/** The dialects whose JSON functions `tabCondition` writes for SQLite. */
const SQLITE_DIALECTS = new Set(['sqlite3', 'better-sqlite3', 'libsql'])

/**
 * Every Lucid dialect name, and connection `client` name, that `tabCondition`
 * can write tab meta for. Clients and dialects are both listed so the boot
 * check can read the connection config without opening a connection.
 */
const META_CLIENTS = new Set([
  'postgres',
  'pg',
  'postgresql',
  'mysql',
  'mysql2',
  ...SQLITE_DIALECTS,
])

/**
 * Fails when a tab filters by meta on a database whose JSON functions the
 * package does not write. The provider calls it at boot with the client of
 * the connection; `tabCondition` repeats it per query as a second line.
 */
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
 * What a tab matches: its category (one or several) and each of its meta
 * values, compared by type and value. Values always travel as bindings.
 * The JSON path is bound too, and built only from meta keys that
 * `defineConfig` held to `\w+`: nothing from a request ever reaches it,
 * since the browser only sends a tab's key.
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
      // 3), which no other dialect nor `matchesTab` does. Each value is
      // compared by JSON type and value instead; a missing key extracts as
      // SQL NULL, which matches nothing. Strings compare as utf8mb4_bin
      // (JSON_UNQUOTE's collation): exact, like the other dialects.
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
      // SQLite: json_extract turns JSON true into 1 and leaves "3" and 3
      // apart only by storage class, so the JSON type is checked as well.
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
      // Better a clear error than SQL another database would reject or,
      // worse, read differently. Tabs with only a category work anywhere.
      throw new Error(`adonis-inertia-notifications: tab meta is not supported on ${dialect}`)
    }
  }

  return { sql: parts.length > 0 ? parts.join(' AND ') : '1 = 1', bindings }
}

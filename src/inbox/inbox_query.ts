import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'

import type { InboxTabConfig, NotifiableRef } from '../types.js'
import { InboxNotification } from './models/inbox_notification.js'

export type InboxQuery = ModelQueryBuilderContract<typeof InboxNotification>

/**
 * The columns that identify whose item a row is. "No tenant" is stored as
 * '' (see the migration), so a null tenant has to become '' here too or it
 * would never match.
 */
export function ownerScope(target: NotifiableRef) {
  return {
    notifiable_type: target.type,
    notifiable_id: target.id,
    tenant_id: target.tenantId ?? '',
  }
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
    if (dialect === 'postgres') {
      // jsonb containment is typed: {"n": 3} does not contain {"n": "3"}.
      parts.push(`data->'meta' @> CAST(? AS jsonb)`)
      bindings.push(JSON.stringify(Object.fromEntries(meta)))
    } else if (dialect === 'mysql') {
      parts.push(`JSON_CONTAINS(data, ?, '$.meta')`)
      bindings.push(JSON.stringify(Object.fromEntries(meta)))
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

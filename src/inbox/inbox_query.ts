import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'

import type { NotifiableRef } from '../types.js'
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

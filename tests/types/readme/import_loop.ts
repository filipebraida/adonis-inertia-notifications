/**
 * Compile-only mirror of the documentation's import loop example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import inbox from 'adonis-inertia-notifications/services/main'
import { InboxMessage } from 'adonis-inertia-notifications'
import type { InboxImportRow, NotifiableRef } from 'adonis-inertia-notifications'

let after = 0
for (;;) {
  const rows = await db.from('notifications').where('id', '>', after).orderBy('id').limit(500)
  if (rows.length === 0) break
  after = rows[rows.length - 1].id

  // importMany() takes one target: group the page by recipient and tenant.
  const byOwner = new Map<string, { target: NotifiableRef; rows: InboxImportRow[] }>()
  for (const row of rows) {
    let content
    try {
      content = typeof row.content === 'string' ? JSON.parse(row.content) : row.content
    } catch (error) {
      // Malformed legacy JSON: log it and go on with the next row.
      logger.warn({ err: error, id: row.id }, 'notification with unreadable content, not imported')
      continue
    }
    if (!content?.title) {
      logger.warn({ id: row.id }, 'notification without a title, not imported')
      continue
    }
    const target = { type: 'users', id: String(row.notifiable_id), tenantId: row.tenant_id ?? null }
    const owner = `${target.id}|${target.tenantId ?? ''}`
    if (!byOwner.has(owner)) byOwner.set(owner, { target, rows: [] })
    byOwner.get(owner)!.rows.push({
      // Your mapping: whatever your toDatabase() stored.
      message: InboxMessage.make(content.title)
        .body(content.body ?? '')
        .type(row.type),
      sourceId: `facteur:${row.id}`,
      sentAt: new Date(row.created_at),
      readAt: row.read_at ? new Date(row.read_at) : null,
    })
  }
  for (const { target, rows: page } of byOwner.values()) {
    try {
      await inbox.importMany(target, page)
    } catch {
      // importMany() checks every row first, so one bad legacy row (a
      // created_at in the future, a read_at before 1970, a type over 255
      // characters) refuses the whole group: import its rows one by one,
      // log the bad ones and go on. Rows already stored are skipped.
      for (const { message, ...source } of page) {
        try {
          await inbox.import(target, message, source)
        } catch (error) {
          logger.warn({ err: error, sourceId: source.sourceId }, 'notification not imported')
        }
      }
    }
  }
}
// #endregion

export {}

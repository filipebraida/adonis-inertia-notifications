/**
 * Compile-only mirror of the README's item lifecycle examples (snoozing,
 * muting, `withInboxRules()`, `key()` + `once()`, collapsing, throttling,
 * importing, the by-key operations, the testing helpers), checked by
 * `pnpm typecheck` (tsconfig.types.json). Never executed. What the README
 * leaves to the app (`ctx`, `user`, `id`, the test's `assert`) is declared.
 */
import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import type { Assert } from '@japa/assert'
import { Notification } from '@facteurjs/adonisjs/types'

import {
  defineConfig,
  InboxMessage,
  withInboxRules,
  type InboxImportRow,
  type NotifiableRef,
} from '../../index.js'
import inbox from '../../services/main.js'
import { assertMuted, assertNotSnoozed, assertSnoozed } from '../../src/testing/main.js'

declare const ctx: HttpContext
declare const id: string
declare const assert: Assert
interface User {
  id: number
  notificationTargets(): { inbox: { notifiableId: string } }
}
interface Issue {
  id: number
  number: number
}
declare const user: User

// ---- Configuration ---------------------------------------------------------

export const config = defineConfig({
  actions: { unread: true, archive: true, delete: true, complete: true, snooze: true, mute: true },
  mutesTable: 'inbox_mutes',
  throttle: { comments: { limit: 5, seconds: 60 } },
  throttleStore: null,
})

// ---- Snoozing ----------------------------------------------------------------

export async function snoozing() {
  const target = await inbox.targetFor(ctx)
  if (target) {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
    const changed: string[] = await inbox.snooze(target, [id], tomorrow)
    const back: string[] = await inbox.unsnooze(target, [id])
    const woken: number = await inbox.wake(target)
    const all: number = await inbox.wakeAll()
    const counts = await inbox.counts(target, { wake: false })
    const wakeAt: string | undefined = counts.wakeAt
    return { changed, back, woken, all, wakeAt }
  }
}

// ---- Muting threads ------------------------------------------------------------

export async function muting(target: NotifiableRef) {
  await inbox.mute(target, 'issue:42')
  const muted: boolean = await inbox.isMuted(target, 'issue:42')
  const groups: Set<string> = await inbox.mutedGroups(target, ['issue:42', 'issue:43'])
  await inbox.unmute(target, 'issue:42')
  const stored: boolean = await inbox.wouldStore(target, InboxMessage.make('x').type('reply'))
  const row = await inbox.findByAnyId(target, id)
  return { muted, groups, stored, row }
}

export default class ReplyPosted extends withInboxRules(Notification<User, { issue: Issue }>) {
  asInboxMessage() {
    return InboxMessage.make('New reply on #{number}', { number: this.params.issue.number })
      .from(this)
      .group(`issue:${this.params.issue.id}`)
      .mention()
  }
}

// ---- key() and once(), collapse --------------------------------------------------

export const keyed = [
  InboxMessage.make('Exporting your files…').key('export-7').once('export-7:started'),
  InboxMessage.make('Your files are ready').key('export-7').once('export-7:ready'),
]

export class Commented extends Notification<User, { author: { name: string; avatar?: string } }> {
  asInboxMessage() {
    return InboxMessage.make('{actors} commented on issue #{number}', { number: 42 })
      .from(this)
      .group('issue:42')
      .actor(this.params.author)
      .collapse(10)
  }
}

// ---- For every recipient -------------------------------------------------------

export async function byKey(target: NotifiableRef) {
  const counts: number[] = [
    await inbox.updateAll('build-42', InboxMessage.make('Build #42 passed').type('build')),
    await inbox.updateAll('build-42', (row) =>
      InboxMessage.make('Build #42 passed').type('build').with({ for: row.notifiableId })
    ),
    await inbox.completeAll('approval-7', { message: 'Approved by Sophie' }),
    await inbox.revertResultAll('approval-7'),
    await inbox.retractAll('invite-9'),
  ]
  const reverted: boolean = await inbox.revertResult(target, { key: 'approval-7' })
  return { counts, reverted }
}

// ---- Importing (the README's loop, verbatim) ---------------------------------------

export async function importing() {
  let after = 0
  for (;;) {
    const rows = await db.from('notifications').where('id', '>', after).orderBy('id').limit(500)
    if (rows.length === 0) break
    after = rows[rows.length - 1].id

    const byOwner = new Map<string, { target: NotifiableRef; rows: InboxImportRow[] }>()
    for (const row of rows) {
      let content
      try {
        content = typeof row.content === 'string' ? JSON.parse(row.content) : row.content
      } catch (error) {
        logger.warn(
          { err: error, id: row.id },
          'notification with unreadable content, not imported'
        )
        continue
      }
      if (!content?.title) {
        logger.warn({ id: row.id }, 'notification without a title, not imported')
        continue
      }
      const target = {
        type: 'users',
        id: String(row.notifiable_id),
        tenantId: row.tenant_id ?? null,
      }
      const owner = `${target.id}|${target.tenantId ?? ''}`
      if (!byOwner.has(owner)) byOwner.set(owner, { target, rows: [] })
      byOwner.get(owner)!.rows.push({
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
}

// ---- Testing (the helper calls; the README's request chain needs
// @japa/api-client and @adonisjs/auth, which the package does not install) ----

export async function testing() {
  const target = { type: 'users', id: String(user.id), tenantId: null }
  await assertSnoozed(assert, inbox, target, id)
  await assertMuted(assert, inbox, target, 'issue:42')
  await assertNotSnoozed(assert, inbox, target, id)
}

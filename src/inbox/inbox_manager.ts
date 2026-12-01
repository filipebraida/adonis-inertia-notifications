import type { EmitterService } from '@adonisjs/core/types'
import type { Database } from '@adonisjs/lucid/database'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import { v7 } from 'uuid'

import { E_INBOX_MISSING_TYPE } from '../errors.js'
import type { InboxBroadcaster, InboxCounts, NotifiableRef, ResolvedInboxConfig } from '../types.js'
import type { InboxMessage } from './inbox_message.js'
import { InboxNotification } from './models/inbox_notification.js'

export class InboxManager {
  #broadcaster: InboxBroadcaster | null = null

  constructor(
    readonly config: ResolvedInboxConfig,
    protected db: Database,
    protected emitter: EmitterService
  ) {}

  /**
   * The transport is optional and plugged in from outside, so storing works
   * the same with or without realtime.
   */
  setBroadcaster(broadcaster: InboxBroadcaster | null): void {
    this.#broadcaster = broadcaster
  }

  /**
   * Persists a message for the target and announces it. Returns `null` when
   * a `once()` key already exists, since nothing new was stored.
   */
  async store(target: NotifiableRef, message: InboxMessage): Promise<InboxNotification | null> {
    const type = message.getType()
    if (!type) throw new E_INBOX_MISSING_TYPE()

    // Every read and write goes through the caller's transaction when there
    // is one: a query outside it could miss uncommitted rows, or wait forever
    // on a single-connection pool such as SQLite's.
    const trx = message.getTransaction()
    const scope = {
      notifiable_type: target.type,
      notifiable_id: target.id,
      tenant_id: target.tenantId ?? '',
    }

    const unique = message.getUniqueKey()
    let row: InboxNotification | null = null
    if (unique) {
      row = await InboxNotification.query(trx ? { client: trx } : undefined)
        .where(scope)
        .where('unique_key', unique.key)
        .first()
      if (row && unique.mode === 'once') return null
    }

    // A replaced notification keeps its id (and so its place in the list,
    // which is ordered by id) but comes back as brand new for the user.
    if (!row) {
      row = new InboxNotification()
      row.id = v7()
      row.notifiableType = scope.notifiable_type
      row.notifiableId = scope.notifiable_id
      row.tenantId = scope.tenant_id
      row.uniqueKey = unique?.key ?? null
    }
    row.type = type
    row.category = message.getCategory()
    row.groupKey = message.getGroup()
    row.data = message.toData()
    row.quiet = message.isQuiet()
    row.readAt = null
    row.seenAt = null
    row.archivedAt = null
    row.result = null
    if (trx) row.useTransaction(trx)
    await row.save()

    if (!message.isQuiet()) await this.#announce(target, row.id, trx)
    return row
  }

  /**
   * Unread and unseen totals for a notifiable. Archived items never count,
   * since they are out of the user's way.
   */
  counts(target: NotifiableRef): Promise<InboxCounts> {
    return this.#counts(this.db.connection(), target)
  }

  async #counts(client: QueryClientContract, target: NotifiableRef): Promise<InboxCounts> {
    const base = () =>
      client
        .from(this.config.table)
        .where('notifiable_type', target.type)
        .where('notifiable_id', target.id)
        .where('tenant_id', target.tenantId ?? '')
        .whereNull('archived_at')

    const [unread] = await base().whereNull('read_at').count('* as total')
    const [unseen] = await base().whereNull('seen_at').count('* as total')
    // Postgres returns counts as strings.
    return { unread: Number(unread.total), unseen: Number(unseen.total) }
  }

  /**
   * Counts are taken inside the transaction so they include the new row,
   * but the event only leaves after commit: a rolled back notification must
   * never reach the browser.
   */
  async #announce(target: NotifiableRef, id: string, trx: TransactionClientContract | null) {
    const broadcaster = this.#broadcaster
    if (!broadcaster) return

    const counts = await this.#counts(trx ?? this.db.connection(), target)
    if (trx) {
      trx.after('commit', () => broadcaster.arrived(target, { id, counts }))
    } else {
      broadcaster.arrived(target, { id, counts })
    }
  }
}

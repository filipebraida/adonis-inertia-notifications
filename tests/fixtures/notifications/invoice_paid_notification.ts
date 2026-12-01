import { Notification } from '@facteurjs/core/types'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

import { InboxMessage } from '../../../src/inbox/inbox_message.js'

export interface InvoicePaidParams {
  title?: string
  untyped?: boolean
  once?: string
  key?: string
  quiet?: boolean
  trx?: TransactionClientContract
}

/**
 * Test notification whose params toggle each InboxMessage feature, so one
 * class covers every channel scenario.
 */
export default class InvoicePaidNotification extends Notification<any, InvoicePaidParams> {
  static options = {
    name: 'Invoice paid',
    category: 'billing',
    deliverBy: { inbox: true },
  }

  asInboxMessage() {
    const message = InboxMessage.make(this.params.title ?? 'Invoice paid')
    if (!this.params.untyped) message.from(this)
    if (this.params.once) message.once(this.params.once)
    if (this.params.key) message.key(this.params.key)
    if (this.params.quiet) message.quiet()
    if (this.params.trx) message.useTransaction(this.params.trx)
    return message
  }
}

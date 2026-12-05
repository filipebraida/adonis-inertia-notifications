/**
 * Compile-only mirror of the documentation's web push notification example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
interface User {
  notificationTargets(): { inbox: { notifiableId: string } }
}
interface Invoice {
  id: number
  number: string
}

// #region readme
// app/notifications/invoice_paid.ts
import { Notification } from '@facteurjs/adonisjs/types'
import { InboxMessage } from 'adonis-inertia-notifications'

export default class InvoicePaid extends Notification<User, { invoice: Invoice }> {
  static options = { name: 'InvoicePaid', category: 'invoices', deliverBy: { inbox: true } }

  asInboxMessage() {
    return InboxMessage.make('Invoice {number} paid', { number: this.params.invoice.number })
      .from(this)
      .url(`/invoices/${this.params.invoice.id}`)
      .push() // also on the user's devices, once stored
  }
}
// #endregion

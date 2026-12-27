/**
 * Compile-only mirror of the home page's example, checked by `pnpm typecheck`
 * (tsconfig.types.json) and kept equal to the documentation block tagged
 * `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import facteur from '@facteurjs/adonisjs/services/main'
import { Notification } from '@facteurjs/adonisjs/types'
import { InboxMessage } from 'adonis-inertia-notifications'

interface User {
  notificationTargets(): { inbox: { notifiableId: string } }
}
interface Params {
  invoice: { id: number; number: number }
}
declare const user: User
declare const invoice: Params['invoice']

// #region readme
// app/notifications/invoice_paid.ts
class InvoicePaid extends Notification<User, Params> {
  static options = {
    name: 'invoice-paid',
    deliverBy: { inbox: true },
  }

  asInboxMessage() {
    const { id, number } = this.params.invoice
    return InboxMessage.make('Invoice {number} was paid', { number })
      .body('Paid by card')
      .toRoute('invoices.show', { id })
      .from(this)
  }
}

await facteur
  // From a controller, a job or a command
  .notification(InvoicePaid)
  .params({ invoice })
  .to(user)
  .send()
// #endregion

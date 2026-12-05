/**
 * Compile-only mirror of the documentation's class held for a digest, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// app/notifications/invoice_paid.ts
import { Notification } from '@facteurjs/adonisjs/types'
import { MailMessage } from '@facteurjs/adonisjs/channels/mail'
import { InboxMessage, withInboxRules } from 'adonis-inertia-notifications'
import type User from '#models/user'

export default class InvoicePaid extends withInboxRules(Notification<User, { number: string }>) {
  static options = {
    name: 'InvoicePaid',
    category: 'billing', // a `digest: true` category
    deliverBy: { inbox: true, mail: true },
  }

  asInboxMessage() {
    return InboxMessage.make('Invoice {number} paid', { number: this.params.number }).from(this)
  }

  asMailMessage() {
    return MailMessage.create()
      .subject(`Invoice ${this.params.number} paid`)
      .text('Thank you for your payment.')
  }
}

// app/models/user.ts, in the User class (composed with withInbox()):
// notificationTargets() {
//   return { inbox: { notifiableId: String(this.id) }, mail: { email: this.email } }
// }
// #endregion

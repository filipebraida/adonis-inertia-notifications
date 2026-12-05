/**
 * Compile-only mirror of the documentation's web push testing example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import type { Assert } from '@japa/assert'
import { Notification } from '@facteurjs/adonisjs/types'
import { InboxMessage } from 'adonis-inertia-notifications'

declare function test(
  title: string,
  run: (ctx: { assert: Assert; cleanup(fn: () => unknown): void }) => Promise<void>
): void
declare const user: { id: number; notificationTargets(): Record<string, unknown> }

// The class the example sends: step 5 of "Turn it on" (category
// "invoices", a push column in the preferences of step 3).
interface Invoice {
  id: number
  number: string
}
declare const InvoiceFactory: { createMany(count: number): Promise<Invoice[]> }

class InvoicePaid extends Notification<typeof user, { invoice: Invoice }> {
  static options = { name: 'InvoicePaid', category: 'invoices', deliverBy: { inbox: true } }

  asInboxMessage() {
    return InboxMessage.make('Invoice {number} paid', { number: this.params.invoice.number })
      .from(this)
      .url(`/invoices/${this.params.invoice.id}`)
      .push()
  }
}

// #region readme
import facteur from '@facteurjs/adonisjs/services/main'
import inbox from 'adonis-inertia-notifications/services/main'
import {
  assertNotPushed,
  assertPushed,
  createPushSubscription,
  fakePush,
} from 'adonis-inertia-notifications/testing'

test('a paid invoice is pushed, unless the user turned pushes off for invoices', async ({
  assert,
  cleanup,
}) => {
  const fake = fakePush(inbox)
  cleanup(() => fake.restore())
  const target = { type: 'users', id: String(user.id), tenantId: null }
  await createPushSubscription(inbox, target)
  const [first, second] = await InvoiceFactory.createMany(2)

  // A real send, not facteur.fake(): the inbox channel decides the push.
  await facteur.notification(InvoicePaid).params({ invoice: first }).to(user).send()
  await assertPushed(assert, fake, target, `Invoice ${first.number} paid`)
  await assertPushed(assert, fake, target, (notification) =>
    notification.navigate.endsWith('/open')
  )

  // The push column off for invoices: the same send is stored, not pushed.
  await inbox.setPreferences(target, { preferences: { invoices: { push: false } } })
  await facteur.notification(InvoicePaid).params({ invoice: second }).to(user).send()
  await assertNotPushed(assert, fake, target, `Invoice ${second.number} paid`)
})
// #endregion

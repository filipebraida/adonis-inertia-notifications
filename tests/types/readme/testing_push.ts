/**
 * Compile-only mirror of the README's web push testing example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the README block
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

// The class the example sends: a notification of category "invoices" that pushes.
class InvoicePaid extends Notification<typeof user, { number: string }> {
  static options = { name: 'InvoicePaid', category: 'invoices', deliverBy: { inbox: true } }

  asInboxMessage() {
    return InboxMessage.make('Invoice {number} paid', { number: this.params.number })
      .from(this)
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

test('a paid invoice is pushed, unless the user paused', async ({ assert, cleanup }) => {
  const fake = fakePush(inbox)
  cleanup(() => fake.restore())
  const target = { type: 'users', id: String(user.id), tenantId: null }
  await createPushSubscription(inbox, target)

  // A real send, not facteur.fake(): the inbox channel decides the push.
  await facteur.notification(InvoicePaid).params({ number: 'INV-7' }).to(user).send()
  await assertPushed(assert, fake, target, 'Invoice INV-7 paid')
  await assertPushed(assert, fake, target, (notification) =>
    notification.navigate.endsWith('/open')
  )

  // Paused, the same send is stored and arrives quietly: no push.
  await inbox.pause(target, new Date(Date.now() + 60 * 60 * 1000))
  await facteur.notification(InvoicePaid).params({ number: 'INV-8' }).to(user).send()
  await assertNotPushed(assert, fake, target, 'Invoice INV-8 paid')
})
// #endregion

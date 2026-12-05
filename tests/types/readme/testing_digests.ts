/**
 * Compile-only mirror of the documentation's digests testing example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import type { Assert } from '@japa/assert'
import { Notification } from '@facteurjs/adonisjs/types'
import { InboxMessage, withInboxRules } from 'adonis-inertia-notifications'

declare function test(title: string, run: (ctx: { assert: Assert }) => Promise<void>): void
declare const user: { id: number; notificationTargets(): Record<string, unknown> }

class InvoicePaid extends withInboxRules(Notification<typeof user, { number: string }>) {
  static options = {
    name: 'InvoicePaid',
    category: 'billing',
    deliverBy: { inbox: true, mail: true },
  }

  asInboxMessage() {
    return InboxMessage.make('Invoice {number} paid', { number: this.params.number }).from(this)
  }

  asMailMessage() {
    return null
  }
}

// #region readme
import facteur from '@facteurjs/adonisjs/services/main'
import inbox from 'adonis-inertia-notifications/services/main'
import {
  assertDigestSent,
  assertHeldForDigest,
  assertNoDigestSent,
  assertNothingHeldForDigest,
  sendDueDigests,
} from 'adonis-inertia-notifications/testing'
import { sentMail } from '#config/notifications'

test('a daily billing digest holds the mail and sends it at 08:00; instant mails at once', async ({
  assert,
}) => {
  const target = { type: 'users', id: String(user.id), tenantId: null }
  sentMail.clear()

  // Daily: the send is held for the digest; no digest yet, and nothing mailed at once
  // (assertNoDigestSent sees only digests: the channel's own list sees every mail).
  await inbox.setPreferences(target, { frequencies: { billing: 'daily' } })
  await facteur.notification(InvoicePaid).params({ number: 'INV-8' }).to(user).send()
  await assertHeldForDigest(assert, inbox, target, 'Invoice {number} paid')
  assertNoDigestSent(assert, sentMail, target)
  assert.lengthOf(sentMail.sent, 0)

  // At 08:00 UTC the next day (the zone of a user who saved none), the digest goes.
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
  tomorrow.setUTCHours(8, 0, 0, 0)
  await sendDueDigests(inbox, tomorrow)
  assertDigestSent(assert, sentMail, target, 'Invoice INV-8 paid')
  await assertNothingHeldForDigest(assert, inbox, target)

  // Instant: the same send mails at once, and nothing is held.
  sentMail.clear()
  await inbox.setPreferences(target, { frequencies: { billing: 'instant' } })
  await facteur.notification(InvoicePaid).params({ number: 'INV-9' }).to(user).send()
  assert.lengthOf(sentMail.sent, 1)
  await assertNothingHeldForDigest(assert, inbox, target)
})
// #endregion

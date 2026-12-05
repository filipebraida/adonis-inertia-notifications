/**
 * Compile-only mirror of the documentation's preferences testing example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed. `#config/notifications` maps
 * (tsconfig.types.json) to the test channel example's mirror, so the
 * `sentMail` it imports is the one that example exports.
 */
import type { Assert } from '@japa/assert'
import { Notification } from '@facteurjs/adonisjs/types'
import { InboxMessage, withInboxRules } from 'adonis-inertia-notifications'

declare function test(
  title: string,
  run: (ctx: { client: any; assert: Assert }) => Promise<void>
): void
declare const user: { id: number; notificationTargets(): Record<string, unknown> }

// The class the example sends: category "billing", mail in deliverBy, an
// asMailMessage(), and the mixin that reads the choice.
class InvoicePaid extends withInboxRules(Notification<typeof user, {}>) {
  static options = {
    name: 'InvoicePaid',
    category: 'billing',
    deliverBy: { inbox: true, mail: true },
  }

  asInboxMessage() {
    return InboxMessage.make('Invoice paid').from(this)
  }

  asMailMessage() {
    return { subject: 'Invoice paid' }
  }
}

// #region readme
import facteur from '@facteurjs/adonisjs/services/main'
import inbox from 'adonis-inertia-notifications/services/main'
import {
  assertNotPaused,
  assertPaused,
  assertPreferenceSet,
} from 'adonis-inertia-notifications/testing'
import { sentMail } from '#config/notifications'

// InvoicePaid: a withInboxRules() class of category "billing", with mail in deliverBy and an asMailMessage().
test('a category switched off by mail sends no mail', async ({ client, assert }) => {
  const target = { type: 'users', id: String(user.id), tenantId: null }

  // A real send, not facteur.fake(): the class's withInboxRules() reads the choice.
  // On (the default), the mail reaches the test channel: it is in place.
  sentMail.clear()
  await facteur.notification(InvoicePaid).params({}).to(user).send()
  assert.lengthOf(sentMail.sent, 1)

  await client
    .post('/_notifications/preferences')
    .json({ preferences: { billing: { mail: false } } })
    .accept('json')
    .loginAs(user)
  await assertPreferenceSet(assert, inbox, target, 'billing', 'mail', false)

  // Off, the same send leaves the mail out.
  sentMail.clear()
  await facteur.notification(InvoicePaid).params({}).to(user).send()
  assert.lengthOf(sentMail.sent, 0)
})

test('pausing for an hour', async ({ client, assert }) => {
  const target = { type: 'users', id: String(user.id), tenantId: null }
  const until = new Date(Date.now() + 60 * 60 * 1000)
  await client
    .post('/_notifications/pause')
    .json({ until: until.toISOString() })
    .accept('json')
    .loginAs(user)
  await assertPaused(assert, inbox, target, until)
  await client.post('/_notifications/resume').accept('json').loginAs(user)
  await assertNotPaused(assert, inbox, target)
})
// #endregion

export {}

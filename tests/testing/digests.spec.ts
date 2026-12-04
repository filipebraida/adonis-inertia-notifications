import { test } from '@japa/runner'
import { Notification } from '@facteurjs/core/types'

import { InboxDigestNotification } from '../../src/digests/inbox_digest_notification.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { withInboxRules } from '../../src/inbox/with_inbox_rules.js'

import {
  assertDigestFrequency,
  assertDigestSent,
  assertHeldForDigest,
  assertNoDigestSent,
  assertNothingHeldForDigest,
  assertOutsideNotificationHours,
  assertWithinNotificationHours,
  sendDueDigests,
} from '../../src/testing/main.js'
import type { NotifiableRef } from '../../src/types.js'
import { closeHoldApps } from '../digests/hold_app.js'
import { Note, owner, person, SEND, sendApp, sendConfig } from '../digests/send_app.js'

/**
 * The digest helpers of `./testing`, after the reference's
 * `REF/src/Testing/InteractsWithNotificationCenter.php:195-322,490-520`:
 * what is held for a digest, what digest a `TestChannel` received, a
 * category's frequency and the notification hours. Each case that holds
 * comes with one that does not, and each failure is read for what it
 * says was found.
 */

const me = owner('1')
const other = owner('2')
const meInOrg: NotifiableRef = owner('1', 'org-9')
/** Thursday 08:00 UTC: the daily digest of a hold at the app's Wednesday 10:00. */
const THURSDAY_8 = new Date('2027-01-14T08:00:00.000Z')

/** Fails like @japa/assert does, so a failing helper can be observed. */
type Failing = { fail(message: string): never }

async function failure(run: (assert: Failing) => unknown) {
  const messages: string[] = []
  const assert: Failing = {
    fail(message: string): never {
      messages.push(message)
      throw new Error(message)
    },
  }
  try {
    await run(assert)
  } catch (error) {
    return messages[0] ?? (error as Error).message
  }
  return null
}

/** A daily `billing` for `who`, and a send of a `Note` to them. */
async function dailyApp(config = SEND) {
  const app = await sendApp(config)
  const send = (params: Record<string, unknown> = {}, who = '1', tenant?: string) => {
    const builder = app.facteur.notification(Note).params(params).to(person(who))
    return (tenant ? builder.tenant(tenant) : builder).send()
  }
  return { ...app, send }
}

test.group('testing: assertHeldForDigest', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if a held mail is not found by the title as the notification gave
  // it (its key), by that title formatted with its values, or by a
  // predicate; or if a mail sent at once passes as held.
  test('finds a held mail by its title, its values or a predicate; a mail sent at once is not', async ({
    assert,
  }) => {
    const app = await dailyApp()
    // Instant: mailed at once, nothing held.
    await app.send({ title: 'Payout {id} sent', actor: 'Sophie' })
    const instant = await failure((a) =>
      assertHeldForDigest(a, app.manager, me, 'Payout {id} sent')
    )
    assert.include(instant ?? '', 'Expected "Payout {id} sent" to be held for a digest for users:1')
    assert.include(instant ?? '', 'but nothing is held for users:1')

    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.send()
    for (const matcher of ['Invoice {number} paid', 'Invoice INV-7 paid']) {
      assert.isNull(await failure((a) => assertHeldForDigest(a, app.manager, me, matcher)))
    }
    assert.isNull(
      await failure((a) =>
        assertHeldForDigest(
          a,
          app.manager,
          me,
          (item) => item.category === 'billing' && item.digestAt?.getTime() === THURSDAY_8.getTime()
        )
      )
    )
    const missing = await failure((a) => assertHeldForDigest(a, app.manager, me, 'Card declined'))
    assert.include(missing ?? '', 'but it is not held. Held for users:1:')
    assert.include(
      missing ?? '',
      '"Invoice {number} paid" (mail, sent at 2027-01-14T08:00:00.000Z)'
    )
  })

  // Fails if `times` counts items instead of sends, or `channel` is ignored.
  test('times counts the sends held; channel narrows them', async ({ assert }) => {
    const app = await dailyApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.send()
    await app.send()
    assert.isNull(
      await failure((a) =>
        assertHeldForDigest(a, app.manager, me, 'Invoice INV-7 paid', { times: 2 })
      )
    )
    const once = await failure((a) =>
      assertHeldForDigest(a, app.manager, me, 'Invoice INV-7 paid', { times: 1 })
    )
    assert.include(once ?? '', 'to be held for a digest 1 time for users:1, but it is held 2 times')
    const sms = await failure((a) =>
      assertHeldForDigest(a, app.manager, me, 'Invoice INV-7 paid', { channel: 'sms' })
    )
    assert.include(sms ?? '', 'on "sms"')
    assert.include(sms ?? '', 'but it is not held')
  })

  // Fails if another owner's or another tenant's held mail passes.
  test('reads the target in its tenant only', async ({ assert }) => {
    const app = await dailyApp()
    await app.manager.savePreferences(meInOrg, { frequencies: { billing: 'daily' } })
    await app.send({}, '1', 'org-9')
    assert.isNull(
      await failure((a) => assertHeldForDigest(a, app.manager, meInOrg, 'Invoice INV-7 paid'))
    )
    assert.isNull(await failure((a) => assertNothingHeldForDigest(a, app.manager, me)))
    const tenant = await failure((a) =>
      assertHeldForDigest(a, app.manager, me, 'Invoice INV-7 paid')
    )
    assert.include(tenant ?? '', 'nothing is held for users:1')
  })

  // Fails if a mail kept for a pause (no digest time: it goes when the
  // pause ends) does not count as held.
  test('a mail kept for a pause is held too, without a digest time', async ({ assert }) => {
    const app = await dailyApp()
    await app.pauseUntil('2027-01-13T12:00:00Z')
    await app.send()
    assert.isNull(
      await failure((a) =>
        assertHeldForDigest(
          a,
          app.manager,
          me,
          (item) =>
            item.digestAt === null && item.sendAt.toISOString() === '2027-01-13T12:00:00.000Z'
        )
      )
    )
  })
})

/** A reply whose mail goes only if still unread after 30 minutes (`unlessReadWithin`). */
class WaitingReply extends withInboxRules(Notification<any, { n: number }>) {
  static options = {
    name: 'waiting-reply',
    category: 'billing',
    deliverBy: { inbox: true, mail: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    return InboxMessage.make('Reply {n}', { n: this.params.n })
      .type('reply')
      .category('billing')
      .unlessReadWithin(30, ['mail'])
  }

  asMailMessage() {
    return { subject: `Reply ${this.params.n}` }
  }
}

test.group('testing: assertNothingHeldForDigest', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if a held mail passes, or the message does not name it.
  test('passes with nothing held, fails naming what is', async ({ assert }) => {
    const app = await dailyApp()
    assert.isNull(await failure((a) => assertNothingHeldForDigest(a, app.manager, me)))
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.send()
    const message = await failure((a) => assertNothingHeldForDigest(a, app.manager, me))
    assert.include(message ?? '', 'Expected nothing to be held for a digest for users:1')
    assert.include(message ?? '', 'but 1 is: "Invoice {number} paid" (mail')
  })

  // Fails if a mail waiting for `unlessReadWithin()` (sent again on its
  // own, never in a digest) counts as held for a digest.
  test('a mail waiting for unlessReadWithin is not held for a digest', async ({ assert }) => {
    const app = await dailyApp(
      sendConfig({ redeliver: { 'waiting-reply': async () => ({ default: WaitingReply }) } })
    )
    await app.facteur.notification(WaitingReply).params({ n: 1 }).to(person('1')).send()
    assert.lengthOf(await app.manager.digests.held(me), 1)
    assert.isNull(await failure((a) => assertNothingHeldForDigest(a, app.manager, me)))
  })

  // Fails if the helpers pass while digests are off (nothing could be held).
  test('fails while digests are off', async ({ assert }) => {
    const app = await dailyApp({ ...SEND, digests: false })
    for (const run of [
      (a: Failing) => assertNothingHeldForDigest(a, app.manager, me),
      (a: Failing) => assertHeldForDigest(a, app.manager, me, 'x'),
    ]) {
      assert.include(
        (await failure(run)) ?? '',
        'digests are off (no "digests" in config/inbox.ts)'
      )
    }
  })
})

test.group('testing: assertDigestSent, assertNoDigestSent, sendDueDigests', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if a digest is not found by an item's title (sent, as given or
  // formatted), by a predicate or by none; if a mail sent at once counts
  // as a digest; or if a digest to another owner passes.
  test('finds the digest a TestChannel received, for the target, by an item', async ({
    assert,
  }) => {
    const app = await dailyApp()
    // A mail at once is no digest.
    await app.send()
    assert.lengthOf(app.mail.sent, 1)
    assert.isNull(await failure((a) => assertNoDigestSent(a, app.mail, me)))
    const atOnce = await failure((a) => assertDigestSent(a, app.mail, me))
    assert.include(atOnce ?? '', 'Expected a digest to users:1 on "mail", but no digest was sent')
    assert.include(atOnce ?? '', '(1 other send on "mail")')

    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.send()
    // Not due yet.
    await sendDueDigests(app.manager, new Date('2027-01-14T07:59:00.000Z'))
    assert.isNull(await failure((a) => assertNoDigestSent(a, app.mail)))
    const run = await sendDueDigests(app.manager, THURSDAY_8)
    assert.equal(run.sent, 1)

    for (const matcher of [undefined, 'Invoice INV-7 paid', 'Invoice {number} paid']) {
      assert.isNull(await failure((a) => assertDigestSent(a, app.mail, me, matcher)))
    }
    assert.isNull(
      await failure((a) =>
        assertDigestSent(a, app.mail, me, (entry, digest) => entry.id !== '' && digest.count === 1)
      )
    )
    const item = await failure((a) => assertDigestSent(a, app.mail, me, 'Card declined'))
    assert.include(item ?? '', 'Expected a digest to users:1 on "mail" with "Card declined"')
    assert.include(item ?? '', 'but the digest sent lists: "Invoice INV-7 paid"')
    const someoneElse = await failure((a) => assertDigestSent(a, app.mail, other))
    assert.include(someoneElse ?? '', 'no digest was sent to users:2. Digests sent: to users:1')

    const sent = await failure((a) => assertNoDigestSent(a, app.mail, me))
    assert.include(sent ?? '', 'Expected no digest to users:1 on "mail", but 1 was')
    assert.isNull(await failure((a) => assertNoDigestSent(a, app.mail, other)))
    const anyone = await failure((a) => assertNoDigestSent(a, app.mail))
    assert.include(anyone ?? '', 'Expected no digest on "mail", but 1 was: to users:1')
  })

  // Fails if the tenant of a digest is ignored.
  test('a digest is the target tenant’s', async ({ assert }) => {
    const app = await dailyApp()
    await app.manager.savePreferences(meInOrg, { frequencies: { billing: 'daily' } })
    await app.send({}, '1', 'org-9')
    await sendDueDigests(app.manager, THURSDAY_8)
    assert.isNull(await failure((a) => assertDigestSent(a, app.mail, meInOrg)))
    const plain = await failure((a) => assertDigestSent(a, app.mail, me))
    assert.include(plain ?? '', 'to users:1 in tenant "org-9"')
  })

  // Fails if the package's own mail (no subclass) is not recognised.
  test("the package's own mail is a digest too", async ({ assert }) => {
    const app = await dailyApp(sendConfig({ notification: undefined }))
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.send()
    await sendDueDigests(app.manager, THURSDAY_8)
    assert.isNull(await failure((a) => assertDigestSent(a, app.mail, me, 'Invoice INV-7 paid')))
  })

  // Task 11 review m-6. Fails if a subclass whose builder is a class field
  // (defined after the base constructor ran) sends an unmarked mail: then
  // assertNoDigestSent passes in the very test meant to catch a digest.
  test('a subclass with its builder as a class field is a digest too, for both assertions', async ({
    assert,
  }) => {
    class FieldDigest extends InboxDigestNotification {
      asMailMessage = async () => ({ subject: this.digest.subject })
    }
    const app = await dailyApp(sendConfig({ notification: async () => ({ default: FieldDigest }) }))
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.send()
    await sendDueDigests(app.manager, THURSDAY_8)

    assert.lengthOf(app.mail.sent, 1)
    assert.isNull(await failure((a) => assertDigestSent(a, app.mail, me, 'Invoice INV-7 paid')))
    const none = await failure((a) => assertNoDigestSent(a, app.mail, me))
    assert.include(none ?? '', 'Expected no digest to users:1 on "mail", but 1 was')
    // Facteur names a class without an identifier by its class name.
    const sentWith = await app.manager.digests.notificationClass()
    assert.equal(sentWith.name, 'FieldDigest')
  })

  // Fails if sending due digests while digests are off passes silently.
  test('sendDueDigests throws while digests are off', async ({ assert }) => {
    const app = await dailyApp({ ...SEND, digests: false })
    await assert.rejects(
      () => sendDueDigests(app.manager, THURSDAY_8),
      /digests are off \(no "digests" in config\/inbox\.ts\)/
    )
  })
})

test.group('testing: assertDigestFrequency', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if the default or a saved frequency is misread, or a typo passes.
  test('the frequency the target gets a category with', async ({ assert }) => {
    const app = await dailyApp()
    assert.isNull(
      await failure((a) => assertDigestFrequency(a, app.manager, me, 'billing', 'instant'))
    )
    await app.manager.savePreferences(me, { frequencies: { billing: 'weekly' } })
    assert.isNull(
      await failure((a) => assertDigestFrequency(a, app.manager, me, 'billing', 'weekly'))
    )
    const wrong = await failure((a) =>
      assertDigestFrequency(a, app.manager, me, 'billing', 'daily')
    )
    assert.include(
      wrong ?? '',
      'Expected "billing" to be sent daily for users:1, but it is sent weekly'
    )
    // Another tenant keeps its own.
    assert.isNull(
      await failure((a) => assertDigestFrequency(a, app.manager, meInOrg, 'billing', 'instant'))
    )
    const unknown = await failure((a) =>
      assertDigestFrequency(a, app.manager, me, 'biling', 'daily')
    )
    assert.include(unknown ?? '', 'the category "biling" is not in the preferences table')
    const locked = await failure((a) =>
      assertDigestFrequency(a, app.manager, me, 'account', 'instant')
    )
    assert.include(locked ?? '', 'the category "account" offers no digest')
  })

  test('fails while digests are off', async ({ assert }) => {
    const app = await dailyApp({ ...SEND, digests: false })
    const off = await failure((a) =>
      assertDigestFrequency(a, app.manager, me, 'billing', 'instant')
    )
    assert.include(off ?? '', 'digests are off')
  })
})

test.group('testing: assertWithinNotificationHours, assertOutsideNotificationHours', (group) => {
  group.each.teardown(closeHoldApps)

  const NIGHT = new Date('2027-01-13T23:00:00.000Z')
  const NOON = new Date('2027-01-13T12:00:00.000Z')

  // Fails if the person's hours, their zone or the time are misread; or if
  // hours the person never turned on count as outside.
  test('within or outside the person’s hours, in their zone', async ({ assert }) => {
    const app = await dailyApp()
    // Never turned on: always within.
    assert.isNull(await failure((a) => assertWithinNotificationHours(a, app.manager, me, NIGHT)))
    const off = await failure((a) => assertOutsideNotificationHours(a, app.manager, me, NIGHT))
    assert.include(off ?? '', 'users:1 has not turned their notification hours on')

    await app.hoursOn()
    assert.isNull(await failure((a) => assertWithinNotificationHours(a, app.manager, me, NOON)))
    assert.isNull(await failure((a) => assertOutsideNotificationHours(a, app.manager, me, NIGHT)))
    const within = await failure((a) => assertWithinNotificationHours(a, app.manager, me, NIGHT))
    assert.include(
      within ?? '',
      'Expected 2027-01-13T23:00:00.000Z to be within the notification hours of users:1, but it is outside them (Wednesday 23:00 in UTC; Wednesday: 07:00-22:00)'
    )
    const outside = await failure((a) => assertOutsideNotificationHours(a, app.manager, me, NOON))
    assert.include(outside ?? '', 'but it is within them (Wednesday 12:00 in UTC')
  })

  // Fails if the zone the person is in is ignored: 23:00 UTC is 20:00 in São Paulo.
  test('the person’s zone decides', async ({ assert }) => {
    const app = await dailyApp({ ...SEND, timezoneOf: () => 'America/Sao_Paulo' })
    await app.hoursOn()
    assert.isNull(await failure((a) => assertWithinNotificationHours(a, app.manager, me, NIGHT)))
  })

  test('fail while notification hours are off', async ({ assert }) => {
    const app = await dailyApp({ ...SEND, notificationHours: false })
    for (const run of [
      (a: Failing) => assertWithinNotificationHours(a, app.manager, me, NOON),
      (a: Failing) => assertOutsideNotificationHours(a, app.manager, me, NIGHT),
    ]) {
      assert.include(
        (await failure(run)) ?? '',
        'notification hours are off (no "notificationHours" in config/inbox.ts)'
      )
    }
  })
})

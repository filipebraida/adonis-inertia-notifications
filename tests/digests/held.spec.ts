import { strict as nodeAssert } from 'node:assert'

import { test } from '@japa/runner'

import type { InboxConfig, InboxDigest } from '../../src/types.js'
import { HOLD, InvoicePaid, closeHoldApps, holdApp, me, member } from './hold_app.js'
import { Note, person, SEND, sendApp, sendConfig } from './send_app.js'

/**
 * `inbox.digests.held(target)`: what waits in the held table for one owner
 * in its tenant, read as the sender would (what the testing helpers of
 * `./testing` read, and an app that shows "3 waiting for your digest").
 */

test.group('inbox.digests.held()', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if a held mail is not listed with its times and data, or another
  // owner's or tenant's items leak into the answer.
  test('lists the owner items in its tenant, oldest first, with their times', async ({
    assert,
  }) => {
    const app = await holdApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.manager.savePreferences(
      { ...me, tenantId: 'org-9' },
      { frequencies: { billing: 'weekly' } }
    )
    await app.facteur.notification(InvoicePaid).params({}).to(member).send()
    await app.facteur.notification(InvoicePaid).params({}).to(member).tenant('org-9').send()

    const held = await app.manager.digests.held(me)
    assert.lengthOf(held, 1)
    const [item] = held
    assert.equal(item.kind, 'digest')
    assert.equal(item.channel, 'mail')
    assert.equal(item.category, 'billing')
    assert.equal(item.digestAt?.toISOString(), '2027-01-14T08:00:00.000Z')
    assert.equal(item.sendAt.toISOString(), '2027-01-14T08:00:00.000Z')
    assert.isNull(item.waitUntil)
    assert.equal(item.attempts, 0)
    assert.isFalse(item.unlessRead)
    assert.deepInclude(item.data as object, {
      title: 'Invoice {number} paid',
      titleValues: { number: 'INV-7' },
    })
    const other = await app.manager.digests.held({ ...me, tenantId: 'org-9' })
    assert.deepEqual(
      other.map((one) => one.digestAt?.toISOString()),
      ['2027-01-18T08:00:00.000Z']
    )
    assert.lengthOf(await app.manager.digests.held({ ...me, id: '2' }), 0)
  })

  // Fails if a manager without digests reads anything.
  test('answers [] without a query while digests are off', async ({ assert }) => {
    const app = await holdApp({ ...HOLD, digests: false })
    const queries = await app.statements(async () => {
      assert.deepEqual(await app.manager.digests.held(me), [])
    })
    assert.deepEqual(queries, [])
  })
})

/** Where a digest's message carries its digest (a registered symbol, as `./testing` reads it). */
const DIGEST_OF = Symbol.for('adonis-inertia-notifications.digest')

test.group('a sent digest carries what the testing helpers match', (group) => {
  group.each.teardown(closeHoldApps)

  async function sentDigest(config: InboxConfig = SEND) {
    const app = await sendApp(config)
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({ actor: 'Sophie' }).to(person('1')).send()
    await app.sendDue('2027-01-14T08:00:00.000Z')
    nodeAssert.equal(app.mail.sent.length, 1, 'one digest sent')
    return app.mail.sent[0].message as Record<symbol, unknown>
  }

  // Fails if the package's mail does not say which digest (and so which
  // owner) it is, or says it in a way that shows when the mail is read.
  test("the package's mail names its digest, unseen by its readers", async ({ assert }) => {
    const message = await sentDigest(sendConfig({ notification: undefined }))
    const digest = message[DIGEST_OF] as InboxDigest
    assert.deepEqual(digest.owner, { type: 'users', id: '1', tenantId: null })
    assert.deepEqual(digest.channels, ['mail'])
    assert.isFalse(Object.getOwnPropertyDescriptor(message, DIGEST_OF)!.enumerable)
  })

  // Fails if a subclass that builds its own mail (a branded one) loses the mark.
  test("a subclass's own mail names its digest too", async ({ assert }) => {
    const message = await sentDigest()
    assert.equal((message[DIGEST_OF] as InboxDigest).count, 1)
  })

  // Fails if an entry keeps only the translated title: a test could not
  // match the key and values the notification gave.
  test('each entry keeps the title as the notification gave it', async ({ assert }) => {
    const message = await sentDigest()
    const [entry] = (message[DIGEST_OF] as InboxDigest).sections[0].items
    assert.deepEqual(entry.source, {
      title: 'Invoice {number} paid',
      titleValues: { number: 'INV-7' },
      untranslatedTitle: 'Invoice INV-7 paid',
    })
  })
})

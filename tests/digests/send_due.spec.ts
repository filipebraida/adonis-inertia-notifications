import { test } from '@japa/runner'
import { MailMessage } from '@facteurjs/adonisjs/channels/mail'
import { v7 } from 'uuid'

import { DIGEST_TEST_HOOKS, missingDeliverBy } from '../../src/digests/digest_manager.js'
import { InboxDigestNotification } from '../../src/digests/inbox_digest_notification.js'
import { defineConfig } from '../../src/define_config.js'
import type { Translator } from '../../src/i18n.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import { MARK_INBOX_VERDICT, MARK_SEND_ID } from '../../src/inbox/internal.js'
import type { InboxConfig, InboxDigestsConfig } from '../../src/types.js'
import { initApp } from '../helpers.js'
import { closeHoldApps } from './hold_app.js'
import { Note, owner, person, SEND, sendApp, sendConfig } from './send_app.js'

/**
 * The sender (Task 6 of Stage 6), after the reference's
 * `REF/src/Digest.php:261-467` and `REF/tests/DigestTest.php` (sending,
 * grouping, failures, `:467`): `inbox.digests.sendDue()` claims the due
 * items, checks them again, and sends one digest per owner, tenant and
 * channel through Facteur, at the digest time in the person's zone.
 */

const me = owner('1')
/** Wednesday 2027-01-13 10:00 UTC: the hold app's clock. */
const THURSDAY_8 = '2027-01-14T08:00:00.000Z'

/** A held item written directly, due at once (Thursday 08:00 UTC). */
function heldItem(sendId: string, over: Record<string, unknown> = {}) {
  return {
    sendId,
    kind: 'digest' as const,
    channel: 'mail',
    category: 'billing',
    data: InboxMessage.make('Held {n}', { n: 1 }).type('note').toData(),
    key: null,
    group: null,
    unlessRead: false,
    inInbox: true,
    digestAt: new Date(THURSDAY_8),
    sendAt: new Date(THURSDAY_8),
    ...over,
  }
}

/** A message marked as `withInboxRules()` marks a held send, for `store()`. */
const marked = (id: string, title = 'Stored') =>
  InboxMessage.make(title)
    .type('note')
    .category('billing')
    [MARK_INBOX_VERDICT](me, true)
    [MARK_SEND_ID](id)

test.group('sendDue | sending', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if a daily digest goes out before 08:00 in the person's zone, or
  // not then; or if its items, its event or its time are wrong.
  test('a daily held at 15:00 goes out the next day at 08:00 in the person zone', async ({
    assert,
  }) => {
    const app = await sendApp({ ...SEND, timezoneOf: () => 'America/Sao_Paulo' })
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    // 15:00 in São Paulo.
    app.setNow('2027-01-13T18:00:00Z')
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    assert.lengthOf(app.mail.sent, 0)

    // 07:59:59 there: not yet.
    assert.deepEqual(await app.sendDue('2027-01-14T10:59:59Z'), {
      owners: 0,
      sent: 0,
      left: 0,
      failed: 0,
      moved: 0,
    })
    assert.lengthOf(app.digests(), 0)

    assert.deepEqual(await app.sendDue('2027-01-14T11:00:00Z'), {
      owners: 1,
      sent: 1,
      left: 0,
      failed: 0,
      moved: 0,
    })
    const [mail] = app.digests()
    assert.equal(mail.to, '1@x.test')
    assert.equal(mail.subject, 'You have 1 new notification')
    assert.equal(mail.digest.timezone, 'America/Sao_Paulo')
    assert.deepEqual(mail.digest.owner, { type: 'users', id: '1', tenantId: null })
    const [item] = mail.digest.sections[0].items
    assert.equal(item.title, 'Invoice INV-7 paid')
    assert.equal(item.at, '2027-01-13T18:00:00.000Z')
    assert.equal(item.time, 'Wed 3:00 PM')
    assert.equal(mail.digest.inboxUrl, 'https://app.acme.test/notifications')
    assert.lengthOf(await app.items(), 0)
    assert.deepEqual(app.events, [{ target: me, count: 1, channels: ['mail'] }])
    // Nothing more to send.
    const again = await app.sendDue('2027-01-14T11:01:00Z')
    assert.equal(again.owners, 0)
  })

  // Task 6 review m-4, decision 1. Fails if a tenant's digest cannot carry
  // that tenant's links, or a link function that throws stops the digest
  // (it fails open: no button), or is logged without its name.
  test("links from functions of the owner: each tenant's own; one that throws hides its link", async ({
    assert,
  }) => {
    const app = await sendApp(
      sendConfig({
        inboxUrl: async (who) => `/${who.tenantId}/inbox`,
        preferencesUrl: (who) => {
          if (who.tenantId === 'org-2') throw new Error('no settings for 1@x.test')
          return `/${who.tenantId}/settings`
        },
      })
    )
    for (const tenant of ['org-1', 'org-2']) {
      await app.manager.savePreferences(owner('1', tenant), { frequencies: { billing: 'daily' } })
      await app.facteur.notification(Note).params({}).to(person('1')).tenant(tenant).send()
    }
    app.logged.length = 0

    assert.include(await app.sendDue(THURSDAY_8), { sent: 2 })
    const links = app
      .digests()
      .map((mail) => [mail.tenantId, mail.digest.inboxUrl, mail.digest.preferencesUrl])
      .sort()
    assert.deepEqual(links, [
      ['org-1', 'https://app.acme.test/org-1/inbox', 'https://app.acme.test/org-1/settings'],
      ['org-2', 'https://app.acme.test/org-2/inbox', null],
    ])
    const logs = JSON.stringify(app.logged)
    assert.include(logs, '\\"preferencesUrl\\"')
    assert.notInclude(logs, 'x.test')
  })

  // Task 7 review m-6. Fails if a link function's answer reaches the
  // digest's href unsanitized (a `javascript:` URL), or a non-string answer
  // is dropped without a word.
  test('a link function: an unsafe answer is left out, a non-string one is logged by name', async ({
    assert,
  }) => {
    const app = await sendApp(
      sendConfig({
        inboxUrl: () => 'javascript:alert(1)',
        preferencesUrl: () => 42 as unknown as string,
      })
    )
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    app.logged.length = 0

    assert.include(await app.sendDue(THURSDAY_8), { sent: 1 })
    const [mail] = app.digests()
    assert.isNull(mail.digest.inboxUrl)
    assert.isNull(mail.digest.preferencesUrl)
    assert.notInclude(mail.html, 'javascript:')
    const warnings = app.logged.filter((entry) => entry.level === 'warn')
    assert.isTrue(warnings.some((entry) => String(entry.args[1]).includes('"preferencesUrl"')))
    assert.isTrue(warnings.some((entry) => String(entry.args[1]).includes('"inboxUrl"')))
  })

  // Fails if hourly, daily and weekly items due together go in more than one digest.
  test('hourly, daily and weekly items due together go out in one digest', async ({ assert }) => {
    const app = await sendApp()
    app.setNow('2027-01-17T10:00:00Z')
    await app.manager.savePreferences(me, {
      frequencies: { billing: 'hourly', team: 'daily', product: 'weekly' },
    })
    for (const category of ['product', 'team', 'billing']) {
      await app.facteur
        .notification(Note)
        .params({ category, title: `In ${category}` })
        .to(person('1'))
        .send()
    }

    const run = await app.sendDue('2027-01-18T08:00:00Z')
    assert.include(run, { owners: 1, sent: 1 })
    const [mail] = app.digests()
    assert.equal(mail.digest.count, 3)
    assert.deepEqual(
      mail.digest.sections.map((section) => section.label),
      ['Billing', 'Team', 'Product updates']
    )
    assert.equal(mail.digest.lead, '1 in Billing, 1 in Team, and 1 in Product updates')
    assert.equal(mail.subject, 'You have 3 new notifications')
  })

  // Fails if two tenants of one person share a digest, or one gets the other's links.
  test('two tenants: two digests, each with its own links', async ({ assert }) => {
    const app = await sendApp()
    for (const tenant of ['org-1', 'org-2']) {
      await app.manager.savePreferences(owner('1', tenant), { frequencies: { billing: 'daily' } })
      await app.facteur
        .notification(Note)
        .params({ url: `/${tenant}/invoices/7` })
        .to(person('1'))
        .tenant(tenant)
        .send()
    }

    const run = await app.sendDue(THURSDAY_8)
    assert.include(run, { owners: 2, sent: 2 })
    const sent = app
      .digests()
      .map((mail) => [
        mail.tenantId,
        mail.digest.owner.tenantId,
        mail.digest.sections[0].items[0].url,
      ])
      .sort()
    assert.deepEqual(sent, [
      ['org-1', 'org-1', 'https://app.acme.test/org-1/invoices/7'],
      ['org-2', 'org-2', 'https://app.acme.test/org-2/invoices/7'],
    ])
    assert.sameDeepMembers(app.events, [
      { target: owner('1', 'org-1'), count: 1, channels: ['mail'] },
      { target: owner('1', 'org-2'), count: 1, channels: ['mail'] },
    ])
  })

  // Fails if the digest is not written in the person's locale (`localeOf`).
  test("the digest is in the person's locale", async ({ assert }) => {
    const asked: string[] = []
    const app = await sendApp({
      ...SEND,
      localeOf: (who) => {
        asked.push(who.id)
        return 'pt-BR'
      },
    })
    const pt: Translator = {
      hasMessage: (key) => key === 'inbox.digest_subject',
      formatMessage: (_key, values) => `Você tem ${(values as { count: number }).count} novas`,
      formatRawMessage: (text) => text,
    }
    const locales: Array<string | undefined> = []
    app.manager.digests.useTranslator(async (locale) => {
      locales.push(locale)
      return { translator: pt, lang: locale ?? 'en' }
    })
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    await app.facteur.notification(Note).params({ category: 'team' }).to(person('1')).send()
    asked.length = 0

    await app.sendDue(THURSDAY_8)

    const [mail] = app.digests()
    assert.equal(mail.subject, 'Você tem 1 novas')
    assert.equal(mail.digest.locale, 'pt-BR')
    // 10:00 UTC, the day before: the weekday and a 24 h clock in pt-BR.
    assert.equal(mail.digest.sections[0].items[0].time, 'qua., 10:00')
    assert.deepEqual(asked, ['1'])
    assert.deepEqual(locales, ['pt-BR'])
  })

  // Fails if the manager keeps the clock it was built with: an app test
  // that fakes the time (sinon, timekeeper) to drive its own scheduler,
  // which calls sendDue() without a time, would never see a digest due.
  test('the hold and a sender without a time read the process clock when called', async ({
    assert,
    cleanup,
  }) => {
    const realNow = Date.now
    cleanup(() => {
      Date.now = realNow
    })
    // Times in the past, never ahead of the real clock: a send mints its id
    // with `v7()`, which never goes back from the latest time it was given,
    // so a faked time ahead would push every later id of the run into that
    // future (found in Stage 7: order-based tests broke after this one).
    const wednesday10 = '2025-01-15T10:00:00.000Z'
    const thursday8 = '2025-01-16T08:00:00.000Z'
    const app = await sendApp(SEND, { realClock: true })
    Date.now = () => Date.parse(wednesday10)
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    const [held] = await app.items()
    assert.equal(held.digestAt, thursday8)

    Date.now = () => Date.parse(thursday8)
    const run = await app.manager.digests.sendDue()

    assert.equal(run.sent, 1)
    assert.lengthOf(app.digests(), 1)
  })

  // Decision 24: fails if the package's class does not build Facteur's
  // MailMessage with the subject, the HTML and the text.
  test("the package's class sends Facteur's MailMessage", async ({ assert }) => {
    const app = await sendApp(sendConfig({ notification: undefined }))
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()

    await app.sendDue(THURSDAY_8)

    const [sent] = app.mail.sent
    assert.instanceOf(sent.message, MailMessage)
    const { message } = (sent.message as unknown as MailMessage).toObject()
    assert.equal(message.subject, 'You have 1 new notification')
    assert.include(String(message.html), 'Invoice INV-7 paid')
    assert.include(String(message.text), 'Invoice INV-7 paid')
  })
})

test.group('sendDue | the checks at send (decision 16)', (group) => {
  group.each.teardown(closeHoldApps)

  async function daily() {
    const app = await sendApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    return app
  }

  // Fails if a category switched off on the mail since the hold is still sent.
  test('a category switched off on the mail: left out, forgotten, nothing sent', async ({
    assert,
  }) => {
    const app = await daily()
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    await app.manager.savePreferences(me, { preferences: { billing: { mail: false } } })

    assert.deepEqual(await app.sendDue(THURSDAY_8), {
      owners: 1,
      sent: 0,
      left: 1,
      failed: 0,
      moved: 0,
    })
    assert.lengthOf(app.mail.sent, 0)
    assert.lengthOf(await app.items(), 0)
    assert.lengthOf(app.events, 0)
  })

  // Fails if the mail column's own switch turned off since is ignored.
  test('the mail switched off whole: left out', async ({ assert }) => {
    const app = await daily()
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    await app.manager.savePreferences(me, { channels: { mail: false } })

    assert.include(await app.sendDue(THURSDAY_8), { sent: 0, left: 1 })
    assert.lengthOf(app.mail.sent, 0)
  })

  // Fails if a retracted or deleted notification is still in the digest.
  test('a notification retracted or deleted since: left out', async ({ assert }) => {
    const app = await daily()
    await app.facteur.notification(Note).params({ key: 'k1', title: 'One' }).to(person('1')).send()
    await app.facteur.notification(Note).params({ title: 'Two' }).to(person('1')).send()
    await app.facteur.notification(Note).params({ title: 'Three' }).to(person('1')).send()
    await app.manager.retract(me, 'k1')
    const stored = await app.rows()
    const [two] = stored.filter((row: any) => row.unique_key === null)
    await app.manager.mark(me, [two.id], 'delete')

    assert.include(await app.sendDue(THURSDAY_8), { sent: 1, left: 2 })
    const [mail] = app.digests()
    assert.deepEqual(
      mail.digest.sections[0].items.map((item) => item.title),
      ['Three']
    )
    assert.lengthOf(await app.items(), 0)
  })

  // Fails if an item whose row was never stored is dropped as removed (Task 4 review I-1).
  test('an item whose row was never stored is sent with its held data', async ({ assert }) => {
    const app = await sendApp()
    const sendId = v7()
    await app.manager.hold(me, heldItem(sendId), null)

    assert.include(await app.sendDue(THURSDAY_8), { sent: 1, left: 0 })
    const [item] = app.digests()[0].digest.sections[0].items
    assert.equal(item.title, 'Held 1')
    assert.equal(item.id, sendId)
  })

  // Fails if a read item waiting with unlessRead is sent, or a read one without it is dropped.
  test('read: left out with unlessRead, kept without it', async ({ assert }) => {
    const app = await sendApp()
    const waiting = v7()
    const plain = v7()
    await app.manager.store(me, marked(waiting, 'Waiting'))
    await app.manager.store(me, marked(plain, 'Plain'))
    await app.manager.hold(me, heldItem(waiting, { unlessRead: true }), null)
    await app.manager.hold(me, heldItem(plain), null)
    await app.manager.mark(me, [waiting, plain], 'read')

    assert.include(await app.sendDue(THURSDAY_8), { sent: 1, left: 1 })
    assert.deepEqual(
      app.digests()[0].digest.sections[0].items.map((item) => item.title),
      ['Plain']
    )
  })

  // Fails if a thread muted after the hold is still in the digest.
  test('a thread muted since: left out', async ({ assert }) => {
    const app = await daily()
    await app.facteur.notification(Note).params({ group: 'thread-9' }).to(person('1')).send()
    await app.facteur.notification(Note).params({ title: 'Other' }).to(person('1')).send()
    await app.manager.mute(me, 'thread-9')

    assert.include(await app.sendDue(THURSDAY_8), { sent: 1, left: 1 })
    assert.deepEqual(
      app.digests()[0].digest.sections[0].items.map((item) => item.title),
      ['Other']
    )
  })

  // Task 6 review I-1. Fails if a mention, which passes a mute when it is
  // sent, is left out of the digest because its thread is muted, before
  // the hold or after it.
  test('a mention in a muted thread stays in the digest, muted before or after the hold', async ({
    assert,
  }) => {
    const app = await daily()
    await app.manager.mute(me, 'thread-1')
    await app.facteur
      .notification(Note)
      .params({ group: 'thread-1', mention: true, title: 'Muted before' })
      .to(person('1'))
      .send()
    await app.facteur
      .notification(Note)
      .params({ group: 'thread-2', mention: true, title: 'Muted after' })
      .to(person('1'))
      .send()
    await app.manager.mute(me, 'thread-2')
    assert.lengthOf(await app.items(), 2)

    assert.include(await app.sendDue(THURSDAY_8), { sent: 1, left: 0 })
    assert.sameMembers(
      app.digests()[0].digest.sections[0].items.map((item) => item.title),
      ['Muted before', 'Muted after']
    )
  })

  // Fails if items of one row show more than once, or not with the row's
  // current data and the actors line.
  test('items of one row show once, with its current data and actors', async ({ assert }) => {
    const app = await daily()
    for (const actor of ['Ana', 'Bia', 'Caio']) {
      await app.facteur
        .notification(Note)
        .params({ title: '{actors} commented', actor, group: 'issue:1', collapse: 10 })
        .to(person('1'))
        .send()
    }
    await app.facteur
      .notification(Note)
      .params({ key: 'export', title: 'Export started' })
      .to(person('1'))
      .send()
    await app.facteur
      .notification(Note)
      .params({ key: 'export', title: 'Export ready' })
      .to(person('1'))
      .send()
    assert.lengthOf(await app.items(), 5)

    assert.include(await app.sendDue(THURSDAY_8), { sent: 1, left: 0 })
    const [mail] = app.digests()
    assert.equal(mail.digest.count, 2)
    const items = mail.digest.sections[0].items
    assert.sameDeepMembers(
      items.map((item) => [item.title, item.actors, item.initials]),
      [
        ['Caio and 2 others commented', 'Caio and 2 others', 'C'],
        ['Export ready', null, null],
      ]
    )
    assert.lengthOf(await app.items(), 0)
  })
})

test.group('sendDue | failures', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if a mail that fails loses its items, or they wait claimed.
  test('a mail that fails keeps its items; the next call sends them', async ({ assert }) => {
    const app = await sendApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    const send = app.mail.send.bind(app.mail)
    app.mail.send = () => {
      throw Object.assign(new Error('SMTP 550 for 1@x.test: Invoice INV-7 paid'), {
        code: 'EENVELOPE',
      })
    }

    assert.deepEqual(await app.sendDue(THURSDAY_8), {
      owners: 1,
      sent: 0,
      left: 0,
      failed: 1,
      moved: 0,
    })
    const [claim] = await app.claims()
    assert.deepEqual(claim, {
      id: claim.id,
      claimedBy: null,
      claimedUntil: null,
      // Task 6 review I-2: one minute later, the first retry.
      sendAt: '2027-01-14T08:01:00.000Z',
    })
    const logs = JSON.stringify(app.logged)
    assert.include(logs, 'EENVELOPE')
    for (const secret of ['x.test', 'INV-7', 'Invoice', 'SMTP']) assert.notInclude(logs, secret)

    app.mail.send = send
    assert.include(await app.sendDue('2027-01-14T08:01:00Z'), { sent: 1, failed: 0 })
    assert.lengthOf(app.digests(), 1)
    assert.lengthOf(await app.items(), 0)
  })

  // Fails if one owner's failure stops the digests of the others.
  test("one owner's failing mail does not stop the next owner", async ({ assert }) => {
    const app = await sendApp()
    for (const id of ['1', '2']) {
      await app.manager.savePreferences(owner(id), { frequencies: { billing: 'daily' } })
      await app.facteur.notification(Note).params({}).to(person(id)).send()
    }
    const send = app.mail.send.bind(app.mail)
    app.mail.send = (params) => {
      if ((params.targets as { to: string }).to === '1@x.test') throw new Error('refused')
      return send(params)
    }

    assert.include(await app.sendDue(THURSDAY_8), { owners: 2, sent: 1, failed: 1 })
    assert.deepEqual(
      app.digests().map((mail) => mail.to),
      ['2@x.test']
    )
    assert.lengthOf(await app.items(), 1)
  })

  // Decision 21: fails if the items of an owner who is gone are kept.
  test('notifiableOf answering null forgets the owner items', async ({ assert }) => {
    const app = await sendApp(sendConfig({ notifiableOf: () => null }))
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily', team: 'weekly' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    // Not due yet (Monday), forgotten too: the owner is gone.
    await app.facteur.notification(Note).params({ category: 'team' }).to(person('1')).send()

    assert.include(await app.sendDue(THURSDAY_8), { owners: 1, sent: 0, left: 3 })
    assert.lengthOf(await app.items(), 0)
    assert.lengthOf(app.mail.sent, 0)
    // Final review I-1: a mass forget is seen, by identifiers only.
    const forgot = app.logged.find((entry) => /forgotten/.test(String(entry.args[1])))
    assert.equal(forgot?.level, 'warn')
    assert.include(String(forgot?.args[1]), '"notifiableOf"')
    assert.include(JSON.stringify(forgot?.args[0]), '"id":"1"')
    assert.notInclude(JSON.stringify(app.logged), 'x.test')
  })

  // Final review I-1. Fails if a notifiableOf that answers undefined (a
  // missing `return`) forgets the held mail as `null` does, or does it
  // quietly: only a strict null forgets.
  test('notifiableOf answering undefined keeps the items, logged, retried', async ({ assert }) => {
    let slip = true
    const app = await sendApp(
      sendConfig({
        notifiableOf: (who) => (slip ? (undefined as never) : person(who.id)),
      })
    )
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    app.logged.length = 0

    assert.deepEqual(await app.sendDue(THURSDAY_8), {
      owners: 1,
      sent: 0,
      left: 0,
      failed: 1,
      moved: 0,
    })
    const [claim] = await app.claims()
    assert.deepEqual(claim, {
      id: claim.id,
      claimedBy: null,
      claimedUntil: null,
      sendAt: '2027-01-14T08:01:00.000Z',
    })
    const [error] = app.logged
    assert.equal(error.level, 'error')
    assert.include(String(error.args[1]), '"notifiableOf"')
    assert.include(String(error.args[1]), 'undefined')

    slip = false
    assert.include(await app.sendDue('2027-01-14T08:01:00Z'), { sent: 1 })
    assert.lengthOf(await app.items(), 0)
  })

  // Final review I-1. Fails if an answer that is neither a notifiable nor
  // null (a number, say) is sent to, or forgets the items.
  test('notifiableOf answering a non-object keeps the items, logged', async ({ assert }) => {
    const app = await sendApp(sendConfig({ notifiableOf: () => 0 as never }))
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()

    assert.include(await app.sendDue(THURSDAY_8), { sent: 0, left: 0, failed: 1 })
    assert.lengthOf(await app.items(), 1)
    assert.lengthOf(app.mail.sent, 0)
  })

  // Fails if a throwing notifiableOf loses the items, keeps them claimed,
  // or is logged without naming the hook (or with more than identifiers).
  test('notifiableOf that throws lets the claim go, logged by name', async ({ assert }) => {
    let broken = true
    const app = await sendApp(
      sendConfig({
        notifiableOf: (who) => {
          if (broken) throw new Error('lookup failed for 1@x.test')
          return person(who.id)
        },
      })
    )
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()

    assert.include(await app.sendDue(THURSDAY_8), { owners: 1, sent: 0, failed: 1 })
    const [claim] = await app.claims()
    assert.isNull(claim.claimedBy)
    const logs = JSON.stringify(app.logged)
    assert.include(logs, '\\"notifiableOf\\"')
    assert.notInclude(logs, 'x.test')

    broken = false
    assert.include(await app.sendDue(THURSDAY_8), { owners: 0 })
    assert.include(await app.sendDue('2027-01-14T08:01:00Z'), { sent: 1 })
  })

  // Task 6 review m-5. Fails if a digest that ran no channel (here: no
  // mail target) is forgotten, or retried every minute, or the warning
  // does not name what to check.
  test('a digest that ran no channel is kept and tried again later, with a warning', async ({
    assert,
  }) => {
    const app = await sendApp(
      sendConfig({
        notifiableOf: (who) => ({
          id: Number(who.id),
          notificationTargets: () => ({ inbox: { notifiableId: who.id } }),
        }),
      })
    )
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    app.logged.length = 0

    assert.deepEqual(await app.sendDue(THURSDAY_8), {
      owners: 1,
      sent: 0,
      left: 0,
      failed: 1,
      moved: 0,
    })
    const [claim] = await app.claims()
    assert.deepEqual(claim, {
      id: claim.id,
      claimedBy: null,
      claimedUntil: null,
      sendAt: '2027-01-14T08:01:00.000Z',
    })
    const [warning] = app.logged
    assert.equal(warning.level, 'warn')
    assert.match(String(warning.args[1]), /no target/)
    assert.match(String(warning.args[1]), /deliverBy/)
    assert.match(String(warning.args[1]), /preferences/)
  })

  // Final review Minor 11. Fails if an owner who can never be mailed (no
  // address) logs a warning on every try, hourly for months: the first
  // try warns, then one warning a day of tries.
  test('a digest that keeps running no channel warns on its first try, then once a day', async ({
    assert,
  }) => {
    const app = await sendApp(
      sendConfig({
        notifiableOf: (who) => ({
          id: Number(who.id),
          notificationTargets: () => ({ inbox: { notifiableId: who.id } }),
        }),
      })
    )
    await app.manager.hold(me, heldItem(v7(), { inInbox: false }), null)
    const table = app.manager.config.digestTable
    const warnings = () => app.logged.filter((entry) => entry.level === 'warn').length
    app.logged.length = 0

    await app.sendDue(THURSDAY_8)
    assert.equal(warnings(), 1)
    // The second to the 28th try (under a day of waiting): quiet.
    for (const attempts of [1, 5, 27]) {
      await app.db
        .from(table)
        .update({ attempts, send_at: sqlDateTime(app.db.connection(), new Date(THURSDAY_8)) })
      await app.sendDue(THURSDAY_8)
    }
    assert.equal(warnings(), 1)
    // The try that ends the first day of waiting: warned again, with its count.
    await app.db
      .from(table)
      .update({ attempts: 28, send_at: sqlDateTime(app.db.connection(), new Date(THURSDAY_8)) })
    await app.sendDue(THURSDAY_8)
    assert.equal(warnings(), 2)
    assert.deepInclude(app.logged.at(-1)!.args[0] as object, { tries: 29 })
  })

  // Task 6 review m-6. Fails if an error on a later channel of one owner
  // puts back the items of a channel already sent (whose delete failed),
  // which the next run would send a second time before the lease ends.
  test("a later channel's error leaves the claim of a channel already sent", async ({ assert }) => {
    const app = await sendApp()
    await app.manager.hold(me, heldItem(v7(), { inInbox: false }), null)
    // Content the digest cannot be built from: the second channel throws.
    await app.manager.hold(me, heldItem(v7(), { channel: 'sms', data: null, inInbox: false }), null)
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    hooks.beforeForget(async () => {
      throw new Error('connection lost')
    })
    try {
      assert.include(await app.sendDue(THURSDAY_8), { sent: 1, failed: 1 })
    } finally {
      hooks.beforeForget(null)
    }
    const [mail, sms] = await app.claims()
    assert.isString(mail.claimedBy)
    assert.equal(mail.sendAt, THURSDAY_8)
    assert.isNull(sms.claimedBy)
    assert.equal(sms.sendAt, '2027-01-14T08:01:00.000Z')

    assert.include(await app.sendDue('2027-01-14T08:01:00Z'), { sent: 0 })
    assert.lengthOf(app.digests(), 1)
  })

  // Task 6 review m-8. Fails if, without the time math, the sender skips
  // the pause and hours check and sends, where holdPlan() fails.
  test('without the time math the owner fails and waits, as holdPlan does', async ({ assert }) => {
    const app = await sendApp()
    await app.manager.hold(me, heldItem(v7(), { inInbox: false }), null)
    const host = (app.manager.digests as unknown as { host: { zoneMath: () => unknown } }).host
    host.zoneMath = () => null

    assert.include(await app.sendDue(THURSDAY_8), { owners: 1, sent: 0, failed: 1 })
    assert.lengthOf(app.digests(), 0)
    const [claim] = await app.claims()
    assert.equal(claim.sendAt, '2027-01-14T08:01:00.000Z')
  })

  // Task 6 review I-2. Fails if owners that fail on every run take the
  // whole batch again and again, so the owner after them never gets its digest.
  test('100 owners that always fail do not stop the 101st', async ({ assert }) => {
    const app = await sendApp(
      sendConfig({
        notifiableOf: (who) => {
          if (who.id !== '101') throw new Error('gone')
          return person(who.id)
        },
      })
    )
    for (let id = 1; id <= 100; id++) {
      await app.manager.hold(
        owner(String(id)),
        heldItem(v7(), { sendAt: new Date('2027-01-14T07:59:00Z') }),
        null
      )
    }
    await app.manager.hold(owner('101'), heldItem(v7()), null)

    // The failing batch waits a minute; the next batch of the same call
    // (Task 6 review m-2) reaches the 101st.
    assert.include(await app.sendDue(THURSDAY_8), { owners: 101, failed: 100, sent: 1 })
    assert.include(await app.sendDue(THURSDAY_8), { owners: 0 })
    assert.deepEqual(
      app.digests().map((mail) => mail.to),
      ['101@x.test']
    )
    assert.lengthOf(await app.items(), 100)
  })

  // Task 6 review I-2. Fails if a failing owner is retried every minute
  // forever, or waits longer than an hour between tries, or loses its items.
  test('an owner that keeps failing is retried after 1, 2, 4… minutes, at most 60', async ({
    assert,
  }) => {
    const app = await sendApp(
      sendConfig({
        notifiableOf: () => {
          throw new Error('gone')
        },
      })
    )
    await app.manager.hold(me, heldItem(v7()), null)
    let at = THURSDAY_8
    for (const next of [
      '2027-01-14T08:01:00.000Z',
      '2027-01-14T08:03:00.000Z',
      '2027-01-14T08:07:00.000Z',
    ]) {
      assert.include(await app.sendDue(at), { failed: 1 })
      const [claim] = await app.claims()
      assert.equal(claim.sendAt, next)
      assert.isNull(claim.claimedBy)
      at = next
    }
    await app.db.from(app.manager.config.digestTable).update({ attempts: 20 })
    assert.include(await app.sendDue(at), { failed: 1 })
    const [claim] = await app.claims()
    assert.equal(claim.sendAt, '2027-01-14T09:07:00.000Z')
  })

  // Task 7 review m-3. Fails if a fresh item inherits the tries of a
  // failing item of the same owner (and is pruned with it), or if the
  // wait does not follow the item that failed most.
  test('each item counts its own tries; the wait follows the most tried', async ({ assert }) => {
    const app = await sendApp(
      sendConfig({
        notifiableOf: () => {
          throw new Error('gone')
        },
      })
    )
    const old = v7()
    await app.manager.hold(me, heldItem(old), null)
    await app.db.from(app.manager.config.digestTable).where('send_id', old).update({ attempts: 5 })
    await app.manager.hold(me, heldItem(v7()), null)

    assert.include(await app.sendDue(THURSDAY_8), { failed: 1 })
    const rows = await app.db
      .from(app.manager.config.digestTable)
      .orderBy('id')
      .select('attempts', 'send_id')
    assert.deepEqual(
      rows.map((row: any) => Number(row.attempts)),
      [6, 1]
    )
    const claims = await app.claims()
    // 2^(6-1) = 32 minutes, from the most tried.
    assert.deepEqual(
      claims.map((claim) => claim.sendAt),
      ['2027-01-14T08:32:00.000Z', '2027-01-14T08:32:00.000Z']
    )
  })

  // Task 7 review m-2. Fails if a failure late in a long call waits from
  // the call's start (its one-minute wait already past) instead of from now.
  test('the wait after a failure starts from the time it failed, not from the call start', async ({
    assert,
  }) => {
    const app = await sendApp(
      sendConfig({
        notifiableOf: () => {
          app.setNow('2027-01-14T08:10:00Z')
          throw new Error('gone')
        },
      })
    )
    await app.manager.hold(me, heldItem(v7()), null)
    app.setNow(THURSDAY_8)
    assert.include(await app.sendDue(THURSDAY_8), { failed: 1 })
    const [claim] = await app.claims()
    assert.equal(claim.sendAt, '2027-01-14T08:11:00.000Z')
  })

  // Task 7 review m-2. Fails if a later owner of a long call is judged
  // quiet by the call's start when its pause has ended since.
  test('a pause that ended during the call does not hold a later owner', async ({ assert }) => {
    const app = await sendApp()
    await app.manager.hold(me, heldItem(v7(), { sendAt: new Date('2027-01-14T07:59:00Z') }), null)
    await app.manager.hold(owner('2'), heldItem(v7()), null)
    await app.pauseUntil('2027-01-14T08:05:00Z', owner('2'))
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    hooks.beforeForget(async () => app.setNow('2027-01-14T08:06:00Z'))
    app.setNow(THURSDAY_8)
    try {
      assert.include(await app.sendDue(THURSDAY_8), { sent: 2, moved: 0 })
    } finally {
      hooks.beforeForget(null)
    }
  })

  // Task 7 review m-1. Fails if the sender moves the items to the end of
  // a pause the person ended after the run read their state (the resume's
  // reschedule skips claimed rows): they would wait for the old end.
  test('a resume after the run read the person: sent, not moved to the old pause end', async ({
    assert,
  }) => {
    const app = await sendApp()
    await app.manager.hold(me, heldItem(v7()), null)
    await app.pauseUntil('2027-01-20T12:00:00Z')
    app.setNow(THURSDAY_8)
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    hooks.beforeQuietMove(async () => {
      assert.isTrue(await app.manager.resume(me))
    })
    try {
      assert.include(await app.sendDue(THURSDAY_8), { sent: 1, moved: 0 })
    } finally {
      hooks.beforeQuietMove(null)
    }
    assert.lengthOf(await app.items(), 0)
  })

  // Task 8 review m-10. Fails if a deadlock while moving a quiet person's
  // items (under the person's row lock) is not run again: the items would
  // keep their claim until the lease ends.
  test('a deadlock in the quiet move runs it again', async ({ assert }) => {
    const app = await sendApp()
    await app.manager.hold(me, heldItem(v7()), null)
    await app.pauseUntil('2027-01-20T12:00:00Z')
    app.setNow(THURSDAY_8)
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    let calls = 0
    hooks.inQuietMove(async () => {
      if (++calls === 1) {
        throw Object.assign(new Error('Deadlock found'), { code: 'ER_LOCK_DEADLOCK', errno: 1213 })
      }
    })
    try {
      assert.include(await app.sendDue(THURSDAY_8), { sent: 0, moved: 1, failed: 0 })
    } finally {
      hooks.inQuietMove(null)
    }
    assert.equal(calls, 2)
    const [claim] = await app.claims()
    assert.deepEqual(
      { by: claim.claimedBy, at: claim.sendAt },
      { by: null, at: '2027-01-20T12:00:00.000Z' }
    )
  })

  // Fails if a throwing zone or locale hook stops the digest: they fail open, logged by name.
  test('timezoneOf and localeOf that throw: the default zone and locale, logged', async ({
    assert,
  }) => {
    const app = await sendApp({
      ...SEND,
      timezoneOf: () => {
        throw new Error('zone down')
      },
      localeOf: () => {
        throw new Error('locale down')
      },
    })
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    app.logged.length = 0

    assert.include(await app.sendDue(THURSDAY_8), { sent: 1 })
    const [mail] = app.digests()
    assert.equal(mail.digest.timezone, 'UTC')
    const logs = JSON.stringify(app.logged)
    assert.include(logs, '\\"timezoneOf\\"')
    assert.include(logs, '\\"localeOf\\"')
    assert.notInclude(logs, 'down')
  })

  // Review Focus 5: fails if a digest due during a pause goes out, or is not moved to its end.
  test('a pause running at send moves the items to its end', async ({ assert }) => {
    const app = await sendApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    await app.pauseUntil('2027-01-14T12:00:00Z')

    assert.include(await app.sendDue(THURSDAY_8), { owners: 1, sent: 0, moved: 1 })
    const [claim] = await app.claims()
    assert.deepEqual(claim, {
      id: claim.id,
      claimedBy: null,
      claimedUntil: null,
      sendAt: '2027-01-14T12:00:00.000Z',
    })
    assert.include(await app.sendDue('2027-01-14T11:59:00Z'), { owners: 0 })
    assert.include(await app.sendDue('2027-01-14T12:00:00Z'), { sent: 1 })
  })

  // Final review Minor 8. Fails if the quiet move counts items another
  // run took over before it (it moved and dropped none of them).
  test('a quiet move counts only the items it moved or dropped', async ({ assert }) => {
    const app = await sendApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    await app.manager.hold(me, {
      sendId: v7(),
      kind: 'push',
      channel: 'push',
      category: 'billing',
      data: {},
      key: null,
      group: null,
      unlessRead: false,
      inInbox: false,
      digestAt: null,
      sendAt: new Date(THURSDAY_8),
    })
    await app.pauseUntil('2027-01-14T12:00:00Z')
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    hooks.beforeQuietMove(async () => {
      await app.db.from(app.manager.config.digestTable).update({ claimed_by: v7() })
    })
    try {
      assert.include(await app.sendDue(THURSDAY_8), { owners: 1, moved: 0, left: 0 })
    } finally {
      hooks.beforeQuietMove(null)
    }
    assert.lengthOf(await app.claims(), 2)
  })

  // Fails if sendDue reads or writes while digests are off.
  test('digests off: nothing to do, no query', async ({ assert }) => {
    const app = await sendApp({ ...SEND, digests: false })
    const sql = await app.statements(() => app.manager.digests.sendDue())
    assert.deepEqual(sql, [])
    assert.equal(await app.manager.digests.forgetOwner(me), 0)
    assert.equal(await app.manager.digests.prune(1), 0)
  })
})

test.group('sendDue | what the Task 6 review found untested', (group) => {
  group.each.teardown(closeHoldApps)

  /** One held item of person 1, due Thursday 08:00, without an inbox row. */
  async function oneDue(config = SEND) {
    const app = await sendApp(config)
    await app.manager.hold(me, heldItem(v7(), { inInbox: false }), null)
    return app
  }

  // Fails if only a pause, not the hours, moves the items at send.
  test('outside the hours at send: the items move to their opening', async ({ assert }) => {
    const app = await oneDue()
    // Written raw: a save would move the item already (Task 7).
    await app.writeSettings({
      notification_hours: { enabled: true, days: { thursday: ['09:00-17:00'] } },
    })
    assert.include(await app.sendDue(THURSDAY_8), { owners: 1, sent: 0, moved: 1 })
    const [claim] = await app.claims()
    assert.equal(claim.sendAt, '2027-01-14T09:00:00.000Z')
    assert.isNull(claim.claimedBy)
  })

  // Fails if the owners due first are not the ones taken first.
  test('owners are taken oldest due first', async ({ assert }) => {
    const app = await sendApp()
    await app.manager.hold(
      owner('1'),
      heldItem(v7(), { inInbox: false, sendAt: new Date('2027-01-14T07:50:00Z') }),
      null
    )
    await app.manager.hold(
      owner('2'),
      heldItem(v7(), { inInbox: false, sendAt: new Date('2027-01-14T07:40:00Z') }),
      null
    )
    assert.include(await app.sendDue(THURSDAY_8, 1), { owners: 1, sent: 1 })
    assert.deepEqual(
      app.digests().map((mail) => mail.to),
      ['2@x.test']
    )
  })

  // Fails if a send() that throws (not a failed result) loses the items or keeps them claimed.
  test('a send() that throws puts the items back for their next try', async ({ assert }) => {
    const app = await oneDue()
    const chain: Record<string, unknown> = {}
    for (const name of ['params', 'to', 'tenant', 'retries', 'throwOnError']) {
      chain[name] = () => chain
    }
    chain.send = async () => {
      throw Object.assign(new Error('transport down for 1@x.test'), { code: 'ECONNREFUSED' })
    }
    app.manager.digests.useFacteur(() => ({ notification: () => chain }))

    assert.include(await app.sendDue(THURSDAY_8), { owners: 1, sent: 0, failed: 1 })
    const [claim] = await app.claims()
    assert.isNull(claim.claimedBy)
    assert.equal(claim.sendAt, '2027-01-14T08:01:00.000Z')
    const logs = JSON.stringify(app.logged)
    assert.include(logs, 'ECONNREFUSED')
    assert.notInclude(logs, 'x.test')
  })

  // Decision 16: fails if a snoozed or an archived row is left out of the digest.
  test('snoozed and archived rows stay in the digest', async ({ assert }) => {
    const app = await sendApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    for (const title of ['Snoozed', 'Archived']) {
      await app.facteur.notification(Note).params({ title }).to(person('1')).send()
    }
    const [snoozed, archived] = await app.rows()
    await app.manager.snooze(me, [snoozed.id], new Date('2027-01-20T08:00:00Z'))
    await app.db
      .from('inbox_notifications')
      .where('id', archived.id)
      .update({
        archived_at: sqlDateTime(app.db.connection(), new Date('2027-01-13T11:00:00Z')),
      })

    assert.include(await app.sendDue(THURSDAY_8), { sent: 1, left: 0 })
    assert.sameMembers(
      app.digests()[0].digest.sections[0].items.map((item) => item.title),
      ['Snoozed', 'Archived']
    )
  })

  // Fails if a listener of inbox:digest_sent that throws undoes the send or stops the run.
  test('an inbox:digest_sent listener that throws undoes nothing', async ({ assert }) => {
    const app = await oneDue()
    const emitter = await app.app.container.make('emitter')
    emitter.on('inbox:digest_sent', () => {
      throw new TypeError('listener broke for 1@x.test')
    })
    assert.include(await app.sendDue(THURSDAY_8), { sent: 1, failed: 0 })
    assert.lengthOf(await app.items(), 0)
    const logs = JSON.stringify(app.logged)
    assert.include(logs, 'TypeError')
    assert.notInclude(logs, 'x.test')
  })

  // Fails if a translator that throws stops the digest instead of sending it in English.
  test('a translator that throws: the digest goes in English, logged', async ({ assert }) => {
    const app = await oneDue()
    app.manager.digests.useTranslator(async () => {
      throw new RangeError('no locale')
    })
    assert.include(await app.sendDue(THURSDAY_8), { sent: 1 })
    assert.equal(app.digests()[0].subject, 'You have 1 new notification')
    const logs = JSON.stringify(app.logged)
    assert.include(logs, 'RangeError')
    assert.notInclude(logs, 'no locale')
  })

  // Fails if a run deletes, moves or puts back items another run took over.
  test('delete, move and put back touch only the run own claim', async ({ assert }) => {
    const other = v7()
    const takeOver = async (app: Awaited<ReturnType<typeof oneDue>>) => {
      await app.db.from(app.manager.config.digestTable).update({ claimed_by: other })
    }

    // Delete, after the send.
    const sent = await oneDue()
    const hooks = sent.manager.digests[DIGEST_TEST_HOOKS]()
    hooks.beforeForget(() => takeOver(sent))
    try {
      assert.include(await sent.sendDue(THURSDAY_8), { sent: 1 })
    } finally {
      hooks.beforeForget(null)
    }
    const [kept] = await sent.claims()
    assert.equal(kept.claimedBy, other)

    // Move, for a pause: the zone hook runs just before it.
    let moving: Awaited<ReturnType<typeof oneDue>> | null = null
    moving = await oneDue({
      ...SEND,
      timezoneOf: async () => {
        await takeOver(moving!)
        return 'UTC'
      },
    })
    await moving.pauseUntil('2027-01-14T12:00:00Z')
    await moving.sendDue(THURSDAY_8)
    const [moved] = await moving.claims()
    assert.equal(moved.claimedBy, other)
    assert.equal(moved.sendAt, THURSDAY_8)

    // Put back, after notifiableOf threw.
    let failing: Awaited<ReturnType<typeof oneDue>> | null = null
    failing = await oneDue(
      sendConfig({
        notifiableOf: async () => {
          await takeOver(failing!)
          throw new Error('gone')
        },
      })
    )
    assert.include(await failing.sendDue(THURSDAY_8), { failed: 1 })
    const [back] = await failing.claims()
    assert.equal(back.claimedBy, other)
    assert.equal(back.sendAt, THURSDAY_8)
  })

  // Fails if sendDue() takes a limit or a time it cannot use.
  test('sendDue() refuses a bad limit or now', async ({ assert }) => {
    const app = await sendApp()
    for (const limit of [0, -1, 1.5]) {
      await assert.rejects(() => app.manager.digests.sendDue({ limit }), /`limit`/)
    }
    await assert.rejects(
      () => app.manager.digests.sendDue({ now: new Date('nope') }),
      /`now` is not a valid date/
    )
  })

  // Fails if the lease is not the config's (a hard-coded 600 s).
  test('the lease is the config one', async ({ assert }) => {
    const app = await oneDue(sendConfig({ lease: 120 }))
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    hooks.beforeForget(async () => {
      throw new Error('connection lost')
    })
    try {
      await app.sendDue(THURSDAY_8)
    } finally {
      hooks.beforeForget(null)
    }
    const [claim] = await app.claims()
    assert.equal(claim.claimedUntil, '2027-01-14T08:02:00.000Z')
  })
})

// Final review Minor 1. Fails if a `now` from the past (a scheduler that
// replays a missed tick with its scheduled time) takes a lease that is
// already over by the manager's clock: a run beside it would claim the same
// owner at once, and both would send.
test.group('sendDue | a stale now', (group) => {
  group.each.teardown(closeHoldApps)

  test('the lease runs from the manager clock when now is behind it', async ({ assert }) => {
    const app = await sendApp()
    await app.manager.hold(me, heldItem(v7(), { inInbox: false }), null)
    app.setNow('2027-01-14T10:00:00Z')
    const hooks = app.manager.digests[DIGEST_TEST_HOOKS]()
    hooks.beforeForget(async () => {
      throw new Error('connection lost')
    })
    try {
      // Due by the stale now: sent, and its claim kept (the delete failed).
      assert.include(await app.sendDue(THURSDAY_8), { sent: 1 })
    } finally {
      hooks.beforeForget(null)
    }
    const [claim] = await app.claims()
    assert.equal(claim.claimedUntil, '2027-01-14T10:10:00.000Z')
    // A run with the current time sees the claim alive: not sent twice.
    assert.include(await app.sendDue('2027-01-14T10:01:00Z'), { owners: 0 })
    assert.lengthOf(app.digests(), 1)
  })
})

test.group('sendDue | the class at boot', () => {
  async function boot(inbox: InboxConfig) {
    const app = await initApp({ inbox })
    try {
      await app.boot()
    } finally {
      await app.terminate()
    }
  }

  const SMS: InboxConfig = {
    categories: { billing: { label: 'Billing', digest: true } },
    preferences: { channels: { inbox: { label: 'In the app' }, sms: { label: 'SMS' } } },
    digests: { channels: ['sms'], url: 'https://app.acme.test', notifiableOf: () => null },
  }

  // Fails if a digest channel the class cannot build is found only at the first send.
  test('a class without the builder of a digest channel stops the boot', async ({ assert }) => {
    await assert.rejects(() => boot(SMS), /asSmsMessage\(\)/)
  })

  // Final review Minor 3. Fails if a digest class that builds a digest
  // channel but has no `deliverBy` entry for it passes: every digest would
  // end as "went through no channel", retried hourly until pruned.
  test('a digest channel without a deliverBy entry is found', ({ assert }) => {
    const config = defineConfig(SMS)
    class WithSms extends InboxDigestNotification {
      asSmsMessage() {
        return { text: 'digest' }
      }
    }
    class Delivered extends WithSms {
      static options = {
        ...InboxDigestNotification.options,
        deliverBy: { ...InboxDigestNotification.options.deliverBy, sms: true },
      }
    }
    assert.deepEqual(missingDeliverBy(WithSms as any, config), ['sms'])
    assert.deepEqual(missingDeliverBy(Delivered as any, config), [])
    assert.deepEqual(
      missingDeliverBy(InboxDigestNotification as any, defineConfig(sendConfig())),
      []
    )
  })

  // Final review Minor 3, at boot. Fails if a digest class that builds a
  // digest channel but has no `deliverBy` entry for it boots: Facteur would
  // never run that channel. The package's own class (mail) still boots.
  test('a digest channel without a deliverBy entry stops the boot', async ({ assert }) => {
    class WithSms extends InboxDigestNotification {
      asSmsMessage() {
        return { text: 'digest' }
      }
    }
    await assert.rejects(
      () =>
        boot({
          ...SMS,
          digests: {
            ...(SMS.digests as InboxDigestsConfig),
            notification: async () => ({ default: WithSms }),
          },
        }),
      /WithSms has no deliverBy entry for sms/
    )
    await boot(sendConfig())
  })

  // Fails if a broken import of the app's class is found only at the first send.
  test('a digests.notification that fails to import stops the boot', async ({ assert }) => {
    await assert.rejects(
      () =>
        boot(
          sendConfig({
            notification: async () => {
              throw new Error('no such file')
            },
          })
        ),
      /"digests\.notification" could not be imported/
    )
  })
})

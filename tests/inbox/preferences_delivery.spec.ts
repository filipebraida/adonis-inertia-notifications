import { test } from '@japa/runner'
import { Facteur } from '@facteurjs/core'
import { Notification } from '@facteurjs/core/types'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

import { inboxChannel } from '../../src/inbox/inbox_channel.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import { withInboxRules } from '../../src/inbox/with_inbox_rules.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'
import {
  closeHoldApps,
  holdApp,
  InvoicePaid as HeldInvoice,
  member as holder,
} from '../digests/hold_app.js'

/**
 * What the per-channel preferences of `withInboxRules()` stand on: Facteur
 * builds each channel's message with `as<Channel>Message()` and skips that
 * channel alone when the builder answers with a falsy value, on every send
 * path (`NotificationSender#sendMessage` for a plain send and `.via()`,
 * `NotificationSender.prepareMessage` for `useDriverBatching()`).
 */

class TwoChannels extends Notification<any, { skip?: 'a' | 'b' }> {
  static options = {
    name: 'TwoChannels',
    deliverBy: { a: true, b: true } as Record<string, boolean>,
  }

  asAMessage() {
    return this.params.skip === 'a' ? null : { text: 'a' }
  }

  asBMessage() {
    return this.params.skip === 'b' ? undefined : { text: 'b' }
  }
}

function facteurWith(sent: string[], { batch }: { batch: boolean }) {
  const channel = (name: string) => ({
    name,
    send: async () => {
      sent.push(name)
    },
    ...(batch
      ? {
          batchConfig: { enabled: true },
          sendBatch: async (params: unknown[]) => {
            params.forEach(() => sent.push(`${name}:batch`))
            return { results: params.map((_, index) => ({ index, status: 'success' })) }
          },
        }
      : {}),
  })
  return new Facteur({
    channels: { a: channel('a'), b: channel('b') } as any,
    discoverer: { searchDirectory: new URL('../fixtures/notifications/', import.meta.url) },
  })
}

const user = { id: 1, notificationTargets: () => ({ a: { to: 'x' }, b: { to: 'y' } }) }

test.group('Facteur | a falsy builder skips its channel alone', () => {
  // Fails if Facteur stops skipping a channel whose builder answers null on a plain send.
  test('on a plain send', async ({ assert }) => {
    const sent: string[] = []
    await facteurWith(sent, { batch: false })
      .notification(TwoChannels)
      .params({ skip: 'a' })
      .to(user)
      .send()
    assert.deepEqual(sent, ['b'])
  })

  // Fails if `.via()` builds the message some other way that ignores a falsy answer.
  test('on a .via() send', async ({ assert }) => {
    const sent: string[] = []
    await facteurWith(sent, { batch: false })
      .notification(TwoChannels)
      .params({ skip: 'b' })
      .to(user)
      .via({ a: { to: 'x' }, b: { to: 'y' } } as any)
      .send()
    assert.deepEqual(sent, ['a'])
  })

  // Fails if the batching sender (`useDriverBatching()`) sends a channel whose
  // builder answered null, with and without the channel's batch API.
  test('on the batching path', async ({ assert }) => {
    for (const batch of [true, false]) {
      const sent: string[] = []
      const result = await facteurWith(sent, { batch })
        .notification(TwoChannels)
        .params({ skip: 'a' })
        .to([user, user])
        .useDriverBatching()
        .send()
      assert.deepEqual(sent, batch ? ['b:batch', 'b:batch'] : ['b', 'b'])
      assert.equal(result.failed, 0)
    }
  })
})

/**
 * Preferences on delivery, after the reference's
 * `REF/src/Listeners/ApplyNotificationPreferences.php` (one channel skipped,
 * the others sent) and `REF/tests/PreferencesTest.php`. The inbox channel
 * applies the `inbox` choice by itself (`store()`); `withInboxRules()`
 * reads every channel's verdict once in `shouldSend()` and turns each
 * switched-off builder into one that answers null.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const member = {
  id: 1,
  notificationTargets: () => ({ inbox: { notifiableId: '1' }, fake: { to: 'pascal' } }),
}

const PREFERENCES: InboxConfig = {
  categories: {
    billing: { label: 'Billing' },
    product: { label: 'Product updates', optIn: true },
    account: { label: 'Account', locked: true },
  },
  preferences: {
    channels: { inbox: { label: 'In the app' }, fake: { label: 'Fake' } },
  },
}

interface DeliveryParams {
  /** What `notificationCategory()` answers (Flexible only). */
  classCategory?: string | null
  /** The inbox message's own category (Flexible only). */
  messageCategory?: string
  /** Whether the inbox builder answers null (Flexible only). */
  noInbox?: boolean
  /** The transaction the inbox message runs in (Flexible only). */
  trx?: TransactionClientContract
}

/** How many times an inbox builder ran, over the whole test. */
let built = 0

/** `billing` through Facteur's options, which `from(this)` copies onto the message. */
class InvoicePaid extends withInboxRules(Notification<any, DeliveryParams>) {
  static options = {
    name: 'InvoicePaid',
    category: 'billing',
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    built++
    return InboxMessage.make('Invoice paid').from(this)
  }

  asFakeMessage() {
    return { text: 'invoice paid' }
  }
}

/** The same class without the mixin: only the inbox channel applies preferences. */
class InvoicePaidWithoutRules extends Notification<any, DeliveryParams> {
  static options = {
    name: 'InvoicePaidWithoutRules',
    category: 'billing',
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    built++
    return InboxMessage.make('Invoice paid').from(this)
  }

  asFakeMessage() {
    return { text: 'invoice paid' }
  }
}

class ProductNews extends withInboxRules(Notification<any, DeliveryParams>) {
  static options = {
    name: 'ProductNews',
    category: 'product',
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    built++
    return InboxMessage.make('New feature').from(this)
  }

  asFakeMessage() {
    return { text: 'new feature' }
  }
}

class PasswordChanged extends withInboxRules(Notification<any, DeliveryParams>) {
  static options = {
    name: 'PasswordChanged',
    category: 'account',
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    built++
    return InboxMessage.make('Password changed').from(this)
  }

  asFakeMessage() {
    return { text: 'password changed' }
  }
}

/** Facteur's `critical`, in a category the user switched off. */
class CardDeclined extends withInboxRules(Notification<any, DeliveryParams>) {
  static options = {
    name: 'CardDeclined',
    category: 'billing',
    critical: true,
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    built++
    return InboxMessage.make('Card declined').from(this)
  }

  asFakeMessage() {
    return { text: 'card declined' }
  }
}

/** A category outside the config, and none at all. */
class Unlisted extends withInboxRules(Notification<any, DeliveryParams>) {
  static options = {
    name: 'Unlisted',
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    built++
    const message = InboxMessage.make('Unlisted').type('unlisted')
    if (this.params.messageCategory) message.category(this.params.messageCategory)
    return message
  }

  asFakeMessage() {
    return { text: 'unlisted' }
  }
}

/** A class with no inbox at all: its category comes from `notificationCategory()`. */
class MailOnly extends withInboxRules(Notification<any, DeliveryParams>) {
  static options = {
    name: 'MailOnly',
    deliverBy: { fake: true } as Record<string, boolean>,
  }

  notificationCategory() {
    return 'billing'
  }

  asFakeMessage() {
    return { text: 'mail only' }
  }
}

/** Mail only, with a helper builder and builders of channels outside its usual send. */
class MailWithHelpers extends withInboxRules(Notification<any, DeliveryParams>) {
  static options = {
    name: 'MailWithHelpers',
    category: 'billing',
    deliverBy: { fake: true, sms: false, push: true } as Record<string, boolean>,
  }

  asFakeMessage() {
    return { text: this.asPlainMessage() }
  }

  asPlainMessage() {
    return 'mail with helpers'
  }

  asSmsMessage() {
    return { text: 'sms' }
  }

  /** Only through `.via()`: no preference channel covers it. */
  asExtraMessage() {
    return { text: 'extra' }
  }

  /** `push` is in deliverBy, but the notifiable has no push target. */
  asPushMessage() {
    return { text: 'push' }
  }
}

/** A daily reminder in `billing`, sent with `once()` (and `key()` when given). */
class TrialEnding extends withInboxRules(Notification<any, { once: string; key?: string }>) {
  static options = {
    name: 'TrialEnding',
    category: 'billing',
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    const message = InboxMessage.make('Your trial ends soon').from(this).once(this.params.once)
    if (this.params.key) message.key(this.params.key)
    return message
  }

  asFakeMessage() {
    return { text: 'trial ending' }
  }
}

/** TrialEnding with the inbox alone: no other channel depends on its `once()` key. */
class TrialEndingInboxOnly extends withInboxRules(Notification<any, { once: string }>) {
  static options = {
    name: 'TrialEndingInboxOnly',
    category: 'billing',
    deliverBy: { inbox: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    return InboxMessage.make('Your trial ends soon').from(this).once(this.params.once)
  }
}

/** TrialEnding without the mixin: no channel asks the inbox about its `once()` key. */
class TrialEndingNoRules extends Notification<any, { once: string }> {
  static options = {
    name: 'TrialEndingNoRules',
    category: 'billing',
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    return InboxMessage.make('Your trial ends soon').from(this).once(this.params.once)
  }

  asFakeMessage() {
    return { text: 'trial ending' }
  }
}

/** Mail only, naming its category asynchronously. */
class AsyncCategory extends withInboxRules(Notification<any, DeliveryParams>) {
  static options = {
    name: 'AsyncCategory',
    deliverBy: { fake: true } as Record<string, boolean>,
  }

  async notificationCategory() {
    return 'billing'
  }

  asFakeMessage() {
    return { text: 'async' }
  }
}

/** Decision 3: `notificationCategory()`, else the message's, else Facteur's options. */
class Flexible extends withInboxRules(Notification<any, DeliveryParams>) {
  static options = {
    name: 'Flexible',
    category: 'billing',
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  notificationCategory() {
    return this.params.classCategory ?? null
  }

  asInboxMessage() {
    built++
    if (this.params.noInbox) return null
    const message = InboxMessage.make('Flexible').type('flexible')
    if (this.params.trx) message.useTransaction(this.params.trx)
    if (this.params.messageCategory) message.category(this.params.messageCategory)
    return message
  }

  asFakeMessage() {
    return { text: 'flexible' }
  }
}

async function setup(inbox: InboxConfig = PREFERENCES) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const sent: string[] = []
  const inner = await inboxChannel().resolver(app)
  const facteur = new Facteur({
    channels: {
      inbox: {
        name: 'inbox',
        send: async (params: any) => {
          sent.push('inbox')
          return inner.send(params)
        },
      },
      fake: {
        name: 'fake',
        send: async () => {
          sent.push('fake')
        },
      },
      extra: {
        name: 'extra',
        send: async () => {
          sent.push('extra')
        },
      },
    } as any,
    discoverer: { searchDirectory: new URL('../fixtures/notifications/', import.meta.url) },
  })
  const manager = await app.container.make('inbox.manager')
  built = 0
  const rows = async () => {
    const found: Array<{ type: string }> = await db.from('inbox_notifications').select('type')
    return found.map((row) => row.type)
  }
  const logged: unknown[][] = []
  const logger = await app.container.make('logger')
  logger.error = ((...args: unknown[]) => {
    logged.push(args)
  }) as typeof logger.error

  /** The SQL of the queries `fn` runs on the default connection that read preferences. */
  async function preferenceReads(fn: () => Promise<unknown>) {
    const queries: string[] = []
    const listener = (query: { sql: string }) => queries.push(query.sql)
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    try {
      await fn()
    } finally {
      knex.off('query', listener)
    }
    return queries.filter((sql) => sql.includes('inbox_preferences'))
  }

  return { app, db, facteur, manager, sent, rows, logged, preferenceReads }
}

test.group('Preferences | delivery', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if a category switched off for the inbox is still stored, or if
  // the switch skips the other channel too.
  test('a category off in the inbox stores nothing and the other channel sends', async ({
    assert,
  }) => {
    const { facteur, manager, sent, rows } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { inbox: false } } })

    await facteur.notification(InvoicePaid).params({}).to(member).send()

    // The inbox channel is called and its store() skips: the mixin never
    // nulls the inbox builder (a `.via()` inbox may be someone else's).
    assert.sameMembers(sent, ['inbox', 'fake'])
    assert.deepEqual(await rows(), [])
    assert.equal(built, 1)
  })

  // Fails if the mixin does not skip the switched-off channel, or skips the inbox with it.
  test('a category off on the other channel is stored and that channel is not called', async ({
    assert,
  }) => {
    const { facteur, manager, sent, rows } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { fake: false } } })

    await facteur.notification(InvoicePaid).params({}).to(member).send()

    assert.deepEqual(sent, ['inbox'])
    assert.deepEqual(await rows(), ['InvoicePaid'])
    assert.equal(built, 1)
  })

  // Fails if a channel's own switch is not part of the verdict.
  test("a channel's switch turned off skips that channel for every category", async ({
    assert,
  }) => {
    const { facteur, manager, sent, rows } = await setup()
    await manager.setPreferences(me, { channels: { fake: false } })

    await facteur.notification(InvoicePaid).params({}).to(member).send()

    assert.deepEqual(sent, ['inbox'])
    assert.deepEqual(await rows(), ['InvoicePaid'])
  })

  // Fails if an opt-in category is sent before the user chose it, or once
  // chosen on one channel, on the other.
  test('an opt-in category is not sent until chosen, then only where chosen', async ({
    assert,
  }) => {
    const { facteur, manager, sent, rows } = await setup()

    await facteur.notification(ProductNews).params({}).to(member).send()
    assert.deepEqual(sent.splice(0), ['inbox'])
    assert.deepEqual(await rows(), [])

    await manager.setPreferences(me, { preferences: { product: { fake: true } } })
    await facteur.notification(ProductNews).params({}).to(member).send()
    assert.sameMembers(sent.splice(0), ['inbox', 'fake'])
    assert.deepEqual(await rows(), [])
  })

  // Fails if a class with an inbox builder answers false on preference
  // grounds: the inbox channel decides for its real target, which may be a
  // `.via()` inbox the mixin cannot see.
  test('with an inbox builder, shouldSend() leaves the inbox to decide', async ({ assert }) => {
    const { manager, sent, rows, facteur } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { inbox: false, fake: false } } })
    const notification = new InvoicePaid({ to: member, params: {}, tenantId: undefined } as any)

    assert.isTrue(await notification.shouldSend())
    await facteur.notification(InvoicePaid).params({}).to(member).send()
    assert.deepEqual(sent, ['inbox'])
    assert.deepEqual(await rows(), [])
  })

  // Fails if shouldSend() answers false on preference grounds: the mixin
  // cannot see `.via()`, so a channel outside `deliverBy` would be lost.
  test('a .via() channel outside deliverBy is sent with every deliverBy channel off', async ({
    assert,
  }) => {
    const { facteur, manager, sent } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { fake: false } } })

    await facteur
      .notification(MailWithHelpers)
      .params({})
      .to(member)
      .via({ extra: { to: 'x' } } as any)
      .send()

    assert.deepEqual(sent, ['extra'])
  })

  // Fails if a send with every channel off calls a channel: each switched-off
  // builder answers null, so nothing goes out (shouldSend() still answers
  // true, and Facteur still runs afterSend()).
  test('every channel off and no .via(): no channel is called, nothing stored', async ({
    assert,
  }) => {
    const { facteur, manager, sent, rows } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { fake: false } } })
    const notification = new MailOnly({ to: member, params: {}, tenantId: undefined } as any)

    assert.isTrue(await notification.shouldSend())
    await facteur.notification(MailOnly).params({}).to(member).send()
    await facteur.notification(MailWithHelpers).params({}).to(member).send()

    assert.deepEqual(sent, [])
    assert.deepEqual(await rows(), [])
  })

  // Fails if an async `notificationCategory()` is ignored instead of awaited.
  test('an async notificationCategory() is awaited', async ({ assert }) => {
    const { facteur, manager, sent } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { fake: false } } })

    await facteur.notification(AsyncCategory).params({}).to(member).send()

    assert.deepEqual(sent, [])
  })

  // Fails if a locked category or Facteur's `critical` follow the switches
  // (decision 5: they always send).
  test('a locked category and a critical class send with everything off', async ({ assert }) => {
    const { facteur, manager, sent, rows } = await setup()
    await manager.setPreferences(me, {
      preferences: { billing: { inbox: false, fake: false } },
      channels: { inbox: false, fake: false },
    })

    await facteur.notification(PasswordChanged).params({}).to(member).send()
    await facteur.notification(CardDeclined).params({}).to(member).send()

    assert.sameMembers(sent, ['inbox', 'fake', 'inbox', 'fake'])
    assert.sameMembers(await rows(), ['PasswordChanged', 'CardDeclined'])
  })

  // Fails if the checks reach beyond the configured categories (decision 5).
  test('a category outside the config, or none, sends with every channel off', async ({
    assert,
  }) => {
    const { facteur, manager, sent, rows } = await setup()
    await manager.setPreferences(me, { channels: { inbox: false, fake: false } })

    await facteur.notification(Unlisted).params({ messageCategory: 'other' }).to(member).send()
    await facteur.notification(Unlisted).params({}).to(member).send()

    assert.deepEqual(sent, ['inbox', 'fake', 'inbox', 'fake'])
    assert.deepEqual(await rows(), ['unlisted', 'unlisted'])
  })

  // Fails if a class with no inbox is not checked: its category comes from
  // `notificationCategory()` (decision 3).
  test('a class with no inbox follows the category of notificationCategory()', async ({
    assert,
  }) => {
    const { facteur, manager, sent } = await setup()

    await facteur.notification(MailOnly).params({}).to(member).send()
    assert.deepEqual(sent, ['fake'])

    await manager.setPreferences(me, { preferences: { billing: { fake: false } } })
    await facteur.notification(MailOnly).params({}).to(member).send()
    assert.deepEqual(sent, ['fake'])
  })

  // Fails if the category is not taken in decision 3's order:
  // `notificationCategory()`, else the message's, else Facteur's options.
  test("the category is the class's, else the message's, else Facteur's", async ({ assert }) => {
    const { facteur, manager, sent, rows } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { fake: false } } })
    const send = (params: DeliveryParams) =>
      facteur.notification(Flexible).params(params).to(member).send()

    // Facteur's options: billing, whose fake channel is off.
    await send({})
    assert.deepEqual(sent.splice(0), ['inbox'])
    // The message's: product, opt-in, so nothing but the inbox channel's
    // call, whose store() skips it.
    await send({ messageCategory: 'product' })
    assert.deepEqual(sent.splice(0), ['inbox'])
    // The class's wins over the message's: billing again, and the inbox
    // stores the product message under the class's verdict.
    await send({ classCategory: 'billing', messageCategory: 'product' })
    assert.deepEqual(sent.splice(0), ['inbox'])
    // No inbox message: Facteur's options.
    await send({ noInbox: true })
    assert.deepEqual(sent.splice(0), [])
    assert.deepEqual(await rows(), ['flexible', 'flexible'])
  })

  // Fails if the inbox channel relies on the mixin: a class without it must
  // still keep a switched-off category out of the inbox (decision 1).
  test('without the mixin the inbox follows the choice and the other channel sends', async ({
    assert,
  }) => {
    const { facteur, manager, sent, rows } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { inbox: false, fake: false } } })

    await facteur.notification(InvoicePaidWithoutRules).params({}).to(member).send()

    assert.sameMembers(sent, ['inbox', 'fake'])
    assert.deepEqual(await rows(), [])
  })

  // Fails if the inbox builder runs twice, or `store()` reads the
  // preferences again after the mixin decided (one read per send).
  test('asInboxMessage() runs once and the preferences are read once', async ({ assert }) => {
    const { facteur, manager, sent, preferenceReads } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { fake: false } } })

    const reads = await preferenceReads(() =>
      facteur.notification(InvoicePaid).params({}).to(member).send()
    )

    assert.deepEqual(sent, ['inbox'])
    assert.equal(built, 1)
    assert.lengthOf(reads, 1)
  })

  // Fails if a read that fails cancels the send instead of sending every
  // channel and logging (the stage's "fail open").
  test('a read that fails sends every channel and is logged', async ({ assert }) => {
    const { facteur, manager, sent, rows, logged } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { inbox: false, fake: false } } })
    manager.channelVerdicts = async () => {
      throw new Error('database down')
    }

    await facteur.notification(InvoicePaid).params({}).to(member).send()

    // The mixin switched nothing off; the inbox channel read on its own.
    assert.sameMembers(sent, ['inbox', 'fake'])
    assert.deepEqual(await rows(), [])
    assert.lengthOf(logged, 1)
  })

  // Fails if the inbox channel's own read throws instead of storing and logging.
  test("the inbox channel's own read that fails stores and logs", async ({ assert }) => {
    const { facteur, manager, sent, rows, logged } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { inbox: false } } })
    const table = manager.config.preferencesTable
    manager.config.preferencesTable = 'inbox_preferences_missing'
    try {
      await facteur.notification(InvoicePaidWithoutRules).params({}).to(member).send()
    } finally {
      manager.config.preferencesTable = table
    }

    assert.sameMembers(sent, ['inbox', 'fake'])
    assert.deepEqual(await rows(), ['InvoicePaidWithoutRules'])
    assert.lengthOf(logged, 1)
  })

  // Fails if the mixin cannot find the owner of a send whose inbox target
  // comes only from `.via()`: it falls back to `to.id` with the configured
  // type and the send's tenant.
  test('a send with no inbox target falls back to the id of the recipient', async ({ assert }) => {
    const { facteur, manager, sent, rows } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { fake: false } } })
    const viaOnly = { id: 1, notificationTargets: () => ({ fake: { to: 'pascal' } }) }

    await facteur
      .notification(InvoicePaid)
      .params({})
      .to(viaOnly)
      .via({ inbox: { notifiableId: '1' }, fake: { to: 'pascal' } } as any)
      .send()

    assert.deepEqual(sent, ['inbox'])
    assert.deepEqual(await rows(), ['InvoicePaid'])
  })

  // Fails if the mixin's wrappers do not hold on Facteur's batching path.
  test('useDriverBatching() skips the switched-off channel alone', async ({ assert }) => {
    const { facteur, manager, sent, rows } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { fake: false } } })

    await facteur
      .notification(InvoicePaid)
      .params({})
      .to([member, member])
      .useDriverBatching()
      .send()

    assert.deepEqual(sent, ['inbox', 'inbox'])
    assert.lengthOf(await rows(), 2)
    assert.equal(built, 2)
  })

  // Fails if `store()` trusts the mixin's verdict for another owner than its
  // own target: a `.via()` naming another inbox is checked by that inbox.
  test("a via naming another inbox follows that inbox's own choice", async ({ assert }) => {
    const { facteur, manager, sent, rows } = await setup()
    await manager.setPreferences({ ...me, id: '2' }, { preferences: { billing: { inbox: false } } })

    await facteur
      .notification(InvoicePaid)
      .params({})
      .to(member)
      .via({ inbox: { notifiableId: '2' }, fake: { to: 'pascal' } } as any)
      .send()

    assert.sameMembers(sent, ['inbox', 'fake'])
    assert.deepEqual(await rows(), [])
  })

  // Fails if the mixin or `store()` read the preferences outside the send's
  // transaction: they would miss a choice saved in it (or, on SQLite's one
  // connection, wait forever).
  test("a send in a transaction reads the transaction's choices", async ({ assert }) => {
    const { db, facteur, manager, sent } = await setup()
    const off = (trx: TransactionClientContract, category: string, channel: string) =>
      trx
        .insertQuery()
        .table('inbox_preferences')
        .insert({
          notifiable_type: 'users',
          notifiable_id: '1',
          tenant_id: '',
          category,
          channel,
          enabled: false,
          created_at: sqlDateTime(trx, new Date()),
          updated_at: sqlDateTime(trx, new Date()),
        })

    await db.transaction(async (trx) => {
      await off(trx, 'billing', 'fake')
      await facteur.notification(Flexible).params({ trx }).to(member).send()
    })
    assert.deepEqual(sent, ['inbox'])

    const stored = await db.transaction(async (trx) => {
      await off(trx, 'billing', 'inbox')
      return manager.store(
        me,
        InboxMessage.make('Direct').type('direct').category('billing').useTransaction(trx)
      )
    })
    assert.isNull(stored)
  })

  // Fails if the notifiable's own inbox choice decides for a `.via()` inbox
  // of another owner (the mixin must never null the inbox builder).
  test("a via inbox of another owner is stored by that owner's choice", async ({ assert }) => {
    const { facteur, manager, sent, rows, preferenceReads } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { inbox: false } } })

    const reads = await preferenceReads(() =>
      facteur
        .notification(InvoicePaid)
        .params({})
        .to(member)
        .via({ inbox: { notifiableId: '2' }, fake: { to: 'pascal' } } as any)
        .send()
    )

    assert.sameMembers(sent, ['inbox', 'fake'])
    assert.deepEqual(await rows(), ['InvoicePaid'])
    // The mixin read the notifiable's; the store read its own target's.
    assert.lengthOf(reads, 2)
  })

  // Fails if a switched-off inbox is read again by store() for the owner
  // the mixin already read it for.
  test('an inbox off is decided once, by the mixin, for its own owner', async ({ assert }) => {
    const { facteur, manager, rows, preferenceReads } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { inbox: false } } })

    const reads = await preferenceReads(() =>
      facteur.notification(InvoicePaid).params({}).to(member).send()
    )

    assert.deepEqual(await rows(), [])
    assert.lengthOf(reads, 1)
  })

  // Fails if the mixin ignores the send's tenant (decision 2: per tenant).
  test('a choice in one tenant does not hold in another', async ({ assert }) => {
    const { facteur, manager, sent } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { fake: false } } })

    await facteur.notification(InvoicePaid).params({}).to(member).tenant('org-9').send()

    assert.sameMembers(sent, ['inbox', 'fake'])
  })

  // Fails if a send reads preferences while they are off (off = no cost).
  test('with preferences off a send reads no preferences', async ({ assert }) => {
    const { facteur, sent, preferenceReads } = await setup({
      categories: PREFERENCES.categories,
    })

    const reads = await preferenceReads(async () => {
      await facteur.notification(InvoicePaid).params({}).to(member).send()
      await facteur.notification(InvoicePaidWithoutRules).params({}).to(member).send()
      await facteur.notification(MailOnly).params({}).to(member).send()
    })

    assert.deepEqual(reads, [])
    assert.lengthOf(sent, 5)
  })

  // Fails if a send whose category cannot be refused still reads (a locked,
  // critical, unlisted or uncategorized send needs no query).
  test('a send no preference can refuse reads nothing', async ({ assert }) => {
    const { facteur, preferenceReads } = await setup()

    const reads = await preferenceReads(async () => {
      await facteur.notification(PasswordChanged).params({}).to(member).send()
      await facteur.notification(CardDeclined).params({}).to(member).send()
      await facteur.notification(Unlisted).params({}).to(member).send()
    })

    assert.deepEqual(reads, [])
  })
})

test.group('Preferences | once() with the inbox off', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  async function onceSetup() {
    const ctx = await setup()
    const announced: string[] = []
    ctx.manager.setBroadcaster({
      arrived: (_t, payload) => {
        announced.push(`arrived:${payload.id}`)
      },
      changed: () => {
        announced.push('changed')
      },
    })
    await ctx.manager.setPreferences(me, { preferences: { billing: { inbox: false } } })
    const stored = async () => {
      const found = await ctx.db
        .from('inbox_notifications')
        .select('unique_key', 'read_at', 'seen_at', 'archived_at', 'quiet', 'collapsed')
      return found.map((row: any) => ({
        key: row.unique_key as string,
        hidden: row.read_at !== null && row.seen_at !== null && row.archived_at !== null,
        quiet: Boolean(row.quiet),
        collapsed: typeof row.collapsed === 'string' ? JSON.parse(row.collapsed) : row.collapsed,
      }))
    }
    const counts = async () => {
      const { unread, unseen, latest } = await ctx.manager.counts(me)
      return { unread, unseen, latest }
    }
    return { ...ctx, announced, stored, counts }
  }

  // Fails if a once() send with the inbox switched off leaves no row: the
  // key is never used up, so a daily job mails the same thing every day.
  test('a once() send holds its key in a hidden row; the same send again goes nowhere', async ({
    assert,
  }) => {
    const { facteur, sent, announced, stored, counts } = await onceSetup()
    const before = await counts()
    const send = () =>
      facteur.notification(TrialEnding).params({ once: 'trial-ending:42' }).to(member).send()

    await send()
    assert.sameMembers(sent.splice(0), ['inbox', 'fake'])
    const rows = await stored()
    assert.lengthOf(rows, 1)
    assert.deepInclude(rows[0], { key: 'trial-ending:42', hidden: true, quiet: true })
    assert.deepEqual(await counts(), before)
    assert.deepEqual(announced, [])

    await send()
    assert.deepEqual(sent, [])
    assert.lengthOf(await stored(), 1)
  })

  // Fails if `once()` with `key()` loses its dedup with the inbox off: the
  // key's row (new, hidden; or existing, untouched) must keep the once key.
  test('once() with key() holds the once key, hidden or on the visible keyed row', async ({
    assert,
  }) => {
    const { facteur, manager, sent, announced, stored } = await onceSetup()
    const send = (once: string) =>
      facteur.notification(TrialEnding).params({ once, key: 'trial:42' }).to(member).send()

    await send('day-1')
    await send('day-1')
    assert.sameMembers(sent.splice(0), ['inbox', 'fake'])
    let rows = await stored()
    assert.lengthOf(rows, 1)
    assert.isTrue(rows[0].hidden)
    assert.deepEqual(rows[0].collapsed.once, ['day-1'])

    // The inbox on again: the next key() send replaces the row, visible.
    await manager.setPreferences(me, { preferences: { billing: { inbox: true } } })
    await send('day-2')
    assert.sameMembers(sent.splice(0), ['inbox', 'fake'])
    rows = await stored()
    assert.isFalse(rows[0].hidden)
    announced.splice(0)

    // Off again: the visible row stays as it is and takes the once key.
    await manager.setPreferences(me, { preferences: { billing: { inbox: false } } })
    await send('day-3')
    await send('day-3')
    assert.sameMembers(sent.splice(0), ['inbox', 'fake'])
    rows = await stored()
    assert.lengthOf(rows, 1)
    assert.isFalse(rows[0].hidden)
    assert.deepEqual(rows[0].collapsed.once, ['day-1', 'day-2', 'day-3'])
    assert.deepEqual(announced, [])
  })

  // Fails if the hidden row also catches critical or locked sends, which
  // store as usual, or a send without once(), which stores nothing.
  test('critical and locked once() sends store as usual; without once() nothing', async ({
    assert,
  }) => {
    const { manager, stored } = await onceSetup()
    class Critical {
      static options = { name: 'Critical', category: 'billing', critical: true }
    }

    const critical = InboxMessage.make('Card').type('card').from(new Critical()).once('card:1')
    assert.isNotNull(await manager.store(me, critical))
    const locked = InboxMessage.make('Password').type('pw').category('account').once('pw:1')
    assert.isNotNull(await manager.store(me, locked))
    const plain = InboxMessage.make('Invoice').type('invoice').category('billing')
    assert.isNull(await manager.store(me, plain))

    const rows = await stored()
    assert.sameMembers(
      rows.map((row) => `${row.key}:${row.hidden}`),
      ['card:1:false', 'pw:1:false']
    )
  })

  // Fails if store() alone (no mixin) keeps a hidden row: no other channel
  // asks for the key, so the row would only clutter the Archived list.
  test('store() alone keeps nothing for a once() send with the inbox off', async ({ assert }) => {
    const { manager, stored, announced } = await onceSetup()
    const message = () =>
      InboxMessage.make('Invoice').type('invoice').category('billing').once('inv:1')

    assert.isNull(await manager.store(me, message()))
    assert.isNull(await manager.store(me, message()))
    assert.lengthOf(await stored(), 0)
    assert.deepEqual(announced, [])
  })

  // Fails if an inbox-only class with the mixin keeps a hidden row: an
  // opt-in broadcast with once() would put an archived item in the Archived
  // list of every user who never opted in.
  test('an inbox-only class with the mixin keeps nothing for once() with the inbox off', async ({
    assert,
  }) => {
    const { facteur, stored, announced } = await onceSetup()
    const send = () =>
      facteur.notification(TrialEndingInboxOnly).params({ once: 'trial:7' }).to(member).send()

    await send()
    await send()
    assert.lengthOf(await stored(), 0)
    assert.deepEqual(announced, [])
  })

  // Fails if a class without the mixin keeps a hidden row: its other
  // channels never ask the inbox, so the key protects nothing.
  test('a class without the mixin keeps nothing for once() with the inbox off', async ({
    assert,
  }) => {
    const { facteur, sent, stored, announced } = await onceSetup()
    const send = () =>
      facteur.notification(TrialEndingNoRules).params({ once: 'trial:8' }).to(member).send()

    await send()
    await send()
    assert.sameMembers(sent, ['inbox', 'fake', 'inbox', 'fake'])
    assert.lengthOf(await stored(), 0)
    assert.deepEqual(announced, [])
  })
})

test.group('Preferences | fail open in a transaction', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if store() opens a savepoint in the caller's transaction when no
  // preferences read runs (no category, one outside the table, locked).
  test('store() in a transaction opens a savepoint only for a read', async ({ assert }) => {
    const { db, manager } = await setup()
    const statements: string[] = []
    const listener = (query: { sql: string }) => statements.push(query.sql)
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    const savepoints = () => statements.filter((sql) => /savepoint/i.test(sql))
    try {
      await db.transaction(async (trx) => {
        const message = (category: string | null) => {
          const direct = InboxMessage.make('Direct').type('direct').useTransaction(trx)
          return category === null ? direct : direct.category(category)
        }
        await manager.store(me, message(null))
        await manager.store(me, message('other'))
        await manager.store(me, message('account'))
        assert.deepEqual(savepoints(), [])
        // A category of the table reads, in a savepoint.
        await manager.store(me, message('billing'))
        assert.isNotEmpty(savepoints())
      })
    } finally {
      knex.off('query', listener)
    }
  })

  // Fails if a preferences read that fails inside the caller's transaction
  // aborts it (Postgres): the store and the caller's own work would fail.
  test("a failed read leaves the caller's transaction usable and stores", async ({ assert }) => {
    const { db, facteur, manager, logged } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { inbox: false } } })
    const table = manager.config.preferencesTable
    manager.config.preferencesTable = 'inbox_preferences_missing'
    try {
      await db.transaction(async (trx) => {
        const row = await manager.store(
          me,
          InboxMessage.make('Direct').type('direct').category('billing').useTransaction(trx)
        )
        assert.isNotNull(row)
        // The mixin's read fails too, in the same transaction.
        await facteur
          .notification(Flexible)
          .params({ trx, messageCategory: 'billing' })
          .to(member)
          .send()
        const found = await trx.from('inbox_notifications').count('* as n').first()
        assert.equal(Number(found.n), 2)
      })
    } finally {
      manager.config.preferencesTable = table
    }

    const rows = await db.from('inbox_notifications').select('type')
    assert.sameMembers(
      rows.map((row: { type: string }) => row.type),
      ['direct', 'flexible']
    )
    // store() alone, then the mixin and the store of its send.
    assert.lengthOf(logged, 3)
  })
})

test.group('Preferences | delivery with digests', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if digests add a read of the preferences to a send: the choices,
  // the frequency, the pause and the hours come from one query, which
  // store() then reuses for the quiet arrival.
  test('one read of the preferences per send, held or not', async ({ assert }) => {
    const { facteur, manager, mail, items, statements, hoursOn, setNow } = await holdApp()
    await hoursOn()
    await manager.savePreferences(me, { frequencies: { billing: 'daily' } })

    const reads = async () => {
      const sql = await statements(() =>
        facteur.notification(HeldInvoice).params({}).to(holder).send()
      )
      return sql.filter((statement) => statement.includes('inbox_preferences'))
    }

    // Held for the digest, within the hours.
    assert.lengthOf(await reads(), 1)
    // Held, outside the hours: the arrival is quiet, from the same read.
    setNow('2027-01-13T23:30:00Z')
    assert.lengthOf(await reads(), 1)
    // Not held (instant, within the hours).
    setNow('2027-01-14T10:00:00Z')
    await manager.savePreferences(me, { frequencies: { billing: 'instant' } })
    assert.lengthOf(await reads(), 1)

    assert.lengthOf(await items(), 2)
    assert.lengthOf(mail.sent, 1)
  })
})

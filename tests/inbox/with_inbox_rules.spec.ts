import { test } from '@japa/runner'
import { Facteur } from '@facteurjs/core'
import { Notification } from '@facteurjs/core/types'

import { inboxChannel } from '../../src/inbox/inbox_channel.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { withInboxRules } from '../../src/inbox/with_inbox_rules.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * `withInboxRules()`: a muted thread skips every channel of a Facteur
 * notification, as the reference's `ApplyDeliveryRules` listener does for
 * Laravel's (`REF/tests/MuteTest.php`, "sends no channel of a later
 * notification in a muted thread").
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const user = {
  id: 1,
  notificationTargets: () => ({ inbox: { notifiableId: '1' }, fake: { to: 'pascal' } }),
}

interface ReplyParams {
  thread?: number
  mention?: boolean
  blocked?: boolean
  key?: string
  once?: string
}

/** How many times each instance built its inbox message, over the whole test. */
let built = 0

/** An app's base class with a rule of its own. */
abstract class AppNotification<P extends ReplyParams> extends Notification<any, P> {
  shouldSend() {
    return !this.params.blocked
  }
}

class ReplyPosted extends withInboxRules(AppNotification<ReplyParams>) {
  static options = {
    name: 'Reply posted',
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    built++
    const thread = this.params.thread ?? 7
    const message = InboxMessage.make(`Reply in #${thread}`).from(this).group(`thread:${thread}`)
    if (this.params.mention) message.mention()
    if (this.params.key) message.key(this.params.key)
    if (this.params.once) message.once(this.params.once)
    return message
  }

  asFakeMessage() {
    return { text: 'mail' }
  }
}

/** A class straight off Facteur's own base, with no rule of its own. */
class Plain extends withInboxRules(Notification<any, ReplyParams>) {
  static options = {
    name: 'Plain',
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    built++
    return InboxMessage.make('Plain').from(this).group('thread:7')
  }

  asFakeMessage() {
    return { text: 'plain' }
  }
}

/**
 * A `deliverBy` whose `if` is async (Task 13 (c)): Facteur calls it without
 * awaiting it, so the Promise counts as "send", and a rejection would be
 * left unhandled.
 */
class AsyncIfReply extends withInboxRules(Notification<any, ReplyParams>) {
  static options = {
    name: 'AsyncIfReply',
    deliverBy: {
      inbox: true,
      fake: {
        if: async ({ params }: { params: ReplyParams }) => {
          if (params.blocked) {
            throw Object.assign(new Error('preferences unreadable for alice@x.test'), {
              code: 'E_PREFS',
            })
          }
          return false
        },
      },
    },
  }

  asInboxMessage() {
    built++
    return InboxMessage.make('Async if').from(this).group('thread:7')
  }

  asFakeMessage() {
    return { text: 'async if' }
  }
}

/** Critical in Facteur's options, with a builder that never calls `.from(this)`. */
class Breach extends withInboxRules(Notification<any, ReplyParams>) {
  static options = {
    name: 'Breach',
    critical: true,
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    built++
    return InboxMessage.make('Breach').type('breach').group('thread:7')
  }

  asFakeMessage() {
    return { text: 'breach' }
  }
}

/** A locked category (in the app's config), in thread 7. */
class AccountNotice extends withInboxRules(Notification<any, ReplyParams>) {
  static options = {
    name: 'AccountNotice',
    category: 'account',
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    built++
    return InboxMessage.make('Account').from(this).group('thread:7')
  }

  asFakeMessage() {
    return { text: 'account' }
  }
}

/** Locked through Facteur's options, with a builder that never calls `.from(this)`. */
class AccountByOptions extends withInboxRules(Notification<any, ReplyParams>) {
  static options = {
    name: 'AccountByOptions',
    category: 'account',
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    built++
    return InboxMessage.make('Account').type('account').group('thread:7')
  }

  asFakeMessage() {
    return { text: 'account' }
  }
}

/** Locked through `notificationCategory()` alone. */
class AccountByMethod extends withInboxRules(Notification<any, ReplyParams>) {
  static options = {
    name: 'AccountByMethod',
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  notificationCategory() {
    return 'account'
  }

  asInboxMessage() {
    built++
    return InboxMessage.make('Account').type('account').group('thread:7')
  }

  asFakeMessage() {
    return { text: 'account' }
  }
}

/** How many times `notificationCategory()` was called, over the whole test. */
let categoryCalls = 0

/** A class whose `notificationCategory()` throws, in thread 7. */
class ThrowingCategory extends withInboxRules(Notification<any, ReplyParams>) {
  static options = {
    name: 'ThrowingCategory',
    category: 'billing',
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  notificationCategory(): string {
    categoryCalls++
    throw new Error('category lookup down')
  }

  asInboxMessage() {
    built++
    const message = InboxMessage.make('Throwing').from(this).group('thread:7')
    if (this.params.once) message.once(this.params.once)
    return message
  }

  asFakeMessage() {
    return { text: 'throwing' }
  }
}

/** Preferences on, with a locked category and one a user can switch. */
const WITH_PREFERENCES: InboxConfig = {
  categories: {
    account: { label: 'Account', locked: true },
    billing: { label: 'Billing' },
  },
  preferences: { channels: { inbox: { label: 'In the app' }, fake: { label: 'Fake' } } },
}

/** A critical class whose builder returns something that is not an InboxMessage. */
class NotAMessage extends withInboxRules(Notification<any, ReplyParams>) {
  static options = {
    name: 'NotAMessage',
    critical: true,
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  asInboxMessage(): InboxMessage {
    built++
    return { title: 'not a message' } as unknown as InboxMessage
  }

  asFakeMessage() {
    return { text: 'not a message' }
  }
}

/**
 * What a second copy of the package installed side by side builds: an
 * InboxMessage of another class, so `instanceof` is false. A proxy over a
 * real message stands in for it (its methods still reach their own
 * private fields).
 */
function lookAlike(message: InboxMessage): InboxMessage {
  return new Proxy(message, {
    getPrototypeOf: () => Object.prototype,
    get(target, key) {
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

/** A builder returning a look-alike message from "another copy" of the package. */
class FromAnotherCopy extends withInboxRules(Notification<any, ReplyParams>) {
  static options = {
    name: 'FromAnotherCopy',
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    built++
    return lookAlike(InboxMessage.make('Copy').group(`thread:${this.params.thread ?? 7}`))
  }

  asFakeMessage() {
    return { text: 'copy' }
  }
}

/** A builder that fails. */
class Broken extends withInboxRules(Notification<any, ReplyParams>) {
  static options = {
    name: 'Broken',
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  asInboxMessage(): InboxMessage {
    built++
    throw new Error('builder down')
  }

  asFakeMessage() {
    return { text: 'broken' }
  }
}

async function setup(inbox?: InboxConfig) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const sent: string[] = []
  const inboxSent: InboxMessage[] = []
  const inner = await inboxChannel().resolver(app)
  const facteur = new Facteur({
    channels: {
      inbox: {
        name: 'inbox',
        send: async (params: any) => {
          sent.push('inbox')
          inboxSent.push(params.message)
          return inner.send(params)
        },
      },
      fake: {
        name: 'fake',
        send: async () => {
          sent.push('fake')
        },
      },
    } as any,
    discoverer: { searchDirectory: new URL('../fixtures/notifications/', import.meta.url) },
  })
  const manager = await app.container.make('inbox.manager')
  built = 0
  const rows = () => db.from('inbox_notifications').select('group_key')
  return { app, db, facteur, manager, sent, inboxSent, rows }
}

test.group('withInboxRules', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if shouldSend() does not check the mute: the other channels would still send.
  test('a muted thread sends no channel at all', async ({ assert }) => {
    const { facteur, manager, sent, rows } = await setup()
    await manager.mute(me, 'thread:7')

    await facteur.notification(ReplyPosted).params({}).to(user).send()

    assert.deepEqual(sent, [])
    assert.lengthOf(await rows(), 0)
    assert.equal(built, 1)
  })

  // Fails if the rule skips more than the muted thread, or the channel builds the message again.
  test('another thread sends every channel, building the message once', async ({ assert }) => {
    const { facteur, manager, sent, inboxSent, rows } = await setup()
    await manager.mute(me, 'thread:7')

    await facteur.notification(ReplyPosted).params({ thread: 8 }).to(user).send()

    assert.sameMembers(sent, ['inbox', 'fake'])
    assert.lengthOf(await rows(), 1)
    assert.equal(built, 1)
    assert.equal(inboxSent[0].getGroup(), 'thread:8')
  })

  // Fails if a mention stops going through the mute in shouldSend().
  test('a mention in a muted thread reaches both channels', async ({ assert }) => {
    const { facteur, manager, sent } = await setup()
    await manager.mute(me, 'thread:7')

    await facteur.notification(ReplyPosted).params({ mention: true }).to(user).send()

    assert.sameMembers(sent, ['inbox', 'fake'])
    assert.equal(built, 1)
  })

  // Fails if the mixin replaces the base's own shouldSend() instead of calling it.
  test("the base's own shouldSend() still decides first", async ({ assert }) => {
    const { facteur, sent } = await setup()

    await facteur.notification(ReplyPosted).params({ blocked: true }).to(user).send()

    assert.deepEqual(sent, [])
    // Refused before the message was needed.
    assert.equal(built, 0)
  })

  // Fails if the mixin's target ignores the send's tenant (decision 4: per tenant).
  test('a mute in one tenant does not skip a send in another', async ({ assert }) => {
    const { facteur, manager, sent } = await setup()
    await manager.mute(me, 'thread:7')

    await facteur.notification(Plain).params({}).to(user).tenant('org-9').send()

    assert.sameMembers(sent, ['inbox', 'fake'])
  })

  // Fails if the rule ignores `actions.mute`.
  test('with muting off nothing is skipped', async ({ assert }) => {
    const { facteur, manager, sent } = await setup({ actions: { mute: false } })
    await manager.mute(me, 'thread:7')

    await facteur.notification(Plain).params({}).to(user).send()

    assert.sameMembers(sent, ['inbox', 'fake'])
  })

  // Fails if shouldSend() does not check the once() rules (wouldStore):
  // a replayed send, or a key() held by a once() row, would still mail.
  test('a once() key already sent, or a key() held by a once() row, sends no channel', async ({
    assert,
  }) => {
    const { facteur, sent, rows } = await setup()
    const send = (params: ReplyParams) =>
      facteur.notification(ReplyPosted).params(params).to(user).send()

    await send({ once: 'reply-1' })
    await send({ once: 'reply-1' })
    await send({ key: 'reply-1' })
    await send({ key: 'status', once: 'started' })
    await send({ key: 'status', once: 'started' })
    // Only the first send of each key reached the channels.
    assert.deepEqual([...sent].sort(), ['fake', 'fake', 'inbox', 'inbox'])
    assert.lengthOf(await rows(), 2)
  })

  // Fails if each send does not build its own message (a cache shared across instances).
  test('each send builds its own message', async ({ assert }) => {
    const { facteur, rows } = await setup()

    await facteur.notification(ReplyPosted).params({ thread: 8 }).to(user).send()
    await facteur.notification(ReplyPosted).params({ thread: 9 }).to(user).send()

    assert.equal(built, 2)
    const stored = await rows()
    assert.sameMembers(
      stored.map((r: { group_key: string }) => r.group_key),
      ['thread:8', 'thread:9']
    )
  })

  // Fails if a check that throws is not caught: the whole send would fail,
  // mail included (the ruling: the mixin fails open and logs).
  test('a check that throws is logged and every channel still sends', async ({ assert }) => {
    const { app, facteur, manager, sent, rows } = await setup()
    const logged: unknown[] = []
    const logger = await app.container.make('logger')
    logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof logger.error
    manager.wouldStore = async () => {
      throw Object.assign(new Error('database down, writing for alice@x.test'), {
        code: 'ECONNREFUSED',
      })
    }

    await facteur.notification(ReplyPosted).params({}).to(user).send()

    assert.sameMembers(sent, ['inbox', 'fake'])
    assert.lengthOf(await rows(), 1)
    assert.lengthOf(logged, 1)
    // Identifiers only (Task 5 review m-3): the error's name and code, never
    // its message, which may quote the send's params or the SQL's values.
    const [fields] = logged[0] as [Record<string, unknown>]
    assert.deepEqual(fields.err, { name: 'Error', code: 'ECONNREFUSED' })
    assert.equal(fields.notification, 'ReplyPosted')
    assert.notInclude(JSON.stringify(logged), 'alice@x.test')
  })

  // Task 13 (c): fails if an async deliverBy `if` that rejects leaves the
  // rejection unhandled (it would end the process), or is not logged.
  test('an async deliverBy if: its rejection is logged, never unhandled', async ({ assert }) => {
    const { app, facteur, sent } = await setup()
    const logger = await app.container.make('logger')
    const errors: unknown[][] = []
    const warnings: unknown[][] = []
    logger.error = ((...args: unknown[]) => {
      errors.push(args)
    }) as typeof logger.error
    logger.warn = ((...args: unknown[]) => {
      warnings.push(args)
    }) as typeof logger.warn
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    try {
      await facteur.notification(AsyncIfReply).params({ blocked: true }).to(user).send()
      await facteur.notification(AsyncIfReply).params({}).to(user).send()
      await new Promise((resolve) => setTimeout(resolve, 20))
      assert.deepEqual(unhandled, [])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
    // Facteur's own behaviour, unchanged: a Promise counts as "send".
    assert.deepEqual(sent, ['inbox', 'fake', 'inbox', 'fake'])
    assert.lengthOf(errors, 1)
    const [fields] = errors[0] as [Record<string, unknown>]
    assert.deepEqual(fields, {
      notification: 'AsyncIfReply',
      channel: 'fake',
      err: { name: 'Error', code: 'E_PREFS' },
    })
    assert.notInclude(JSON.stringify(errors), 'alice@x.test')
    // Said once per class and channel: the fix is the app's.
    assert.lengthOf(warnings, 1)
    assert.match(String(warnings[0][1]), /deliverBy\.fake\.if returned a Promise/)
  })

  // Fails if a throwing builder fails the check instead of letting the send
  // go on: the inbox channel then fails on its own, the others send.
  test('a builder that throws fails the inbox channel alone', async ({ assert }) => {
    const { app, facteur, sent } = await setup()
    const logger = await app.container.make('logger')
    let logged = 0
    logger.error = (() => {
      logged++
    }) as typeof logger.error

    const result = await facteur.notification(Broken).params({}).to(user).throwOnError(false).send()

    assert.deepEqual(sent, ['fake'])
    assert.equal(result.failed, 1)
    assert.equal(logged, 1)
  })

  // Fails if the critical bypass depends on the builder calling `.from(this)`:
  // the class's own `critical` must reach both the mixin and the inbox.
  test('a critical class goes through a muted thread without calling .from(this)', async ({
    assert,
  }) => {
    const { facteur, manager, sent, rows } = await setup()
    await manager.mute(me, 'thread:7')

    await facteur.notification(Breach).params({}).to(user).send()

    assert.sameMembers(sent, ['inbox', 'fake'])
    assert.lengthOf(await rows(), 1)
    assert.equal(built, 1)
  })

  // Fails if a locked category stops at a muted thread on the other
  // channels (decision 6 of Stage 4: it goes through, like a critical send).
  test('a locked category goes through a muted thread on every channel', async ({ assert }) => {
    const { facteur, manager, sent, rows } = await setup({
      categories: { account: { label: 'Account', locked: true } },
    })
    await manager.mute(me, 'thread:7')

    await facteur.notification(AccountNotice).params({}).to(user).send()

    assert.sameMembers(sent, ['inbox', 'fake'])
    assert.lengthOf(await rows(), 1)
    assert.equal(built, 1)
  })

  // Fails if the locked bypass needs the category on the message: the mixin
  // marks it locked from the category it resolved (decision 3), like critical.
  test('a class locked by its options or notificationCategory() goes through a mute', async ({
    assert,
  }) => {
    // Preferences on: with them off, `notificationCategory()` is never called.
    const { facteur, manager, sent, rows } = await setup(WITH_PREFERENCES)
    await manager.mute(me, 'thread:7')

    await facteur.notification(AccountByOptions).params({}).to(user).send()
    await facteur.notification(AccountByMethod).params({}).to(user).send()

    assert.sameMembers(sent, ['inbox', 'fake', 'inbox', 'fake'])
    assert.lengthOf(await rows(), 2)
    assert.equal(built, 2)
  })

  // Fails if the locked mark needs a `preferences` block: in a pause-only
  // app a locked category (from the options or `notificationCategory()`)
  // still goes through a mute and arrives with sound during a pause.
  test('without preferences a locked category still marks the message locked', async ({
    assert,
  }) => {
    const { facteur, manager, sent, db } = await setup({
      categories: { account: { label: 'Account', locked: true } },
      pause: {},
    })
    await manager.mute(me, 'thread:7')
    await manager.pause(me, new Date(Date.now() + 3_600_000))

    await facteur.notification(AccountByOptions).params({}).to(user).send()
    await facteur.notification(AccountByMethod).params({}).to(user).send()

    assert.sameMembers(sent, ['inbox', 'fake', 'inbox', 'fake'])
    const rows = await db.from('inbox_notifications').select('quiet')
    assert.lengthOf(rows, 2)
    for (const row of rows) assert.isFalse(Boolean(row.quiet))
  })

  // Fails if a `notificationCategory()` that throws cancels the mute: the
  // mute and once() verdict stands, only the preferences fail open.
  test('a throwing notificationCategory() does not undo a mute or a once() skip', async ({
    assert,
  }) => {
    const { app, facteur, manager, sent, rows } = await setup(WITH_PREFERENCES)
    const logged: unknown[][] = []
    const logger = await app.container.make('logger')
    logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof logger.error
    categoryCalls = 0

    await manager.mute(me, 'thread:7')
    await facteur.notification(ThrowingCategory).params({}).to(user).send()
    assert.deepEqual(sent.splice(0), [])
    assert.lengthOf(await rows(), 0)

    await manager.unmute(me, 'thread:7')
    await manager.store(me, InboxMessage.make('First').type('first').once('once-1'))
    await facteur.notification(ThrowingCategory).params({ once: 'once-1' }).to(user).send()
    assert.deepEqual(sent.splice(0), [])
    assert.lengthOf(await rows(), 1)

    // Not muted, not sent before: it goes out on every channel, logged.
    await facteur.notification(ThrowingCategory).params({}).to(user).send()
    assert.sameMembers(sent, ['inbox', 'fake'])
    assert.equal(categoryCalls, 3)
    assert.isAtLeast(logged.length, 1)
  })

  // Fails if the log of a throwing `notificationCategory()` talks of
  // preferences in an app that has none (a pause-only app with a locked
  // category), or if that app loses the locked rule: the category falls
  // back to the message's, then to the class options', and the send goes on.
  test('a throwing notificationCategory() without preferences logs the fallback', async ({
    assert,
  }) => {
    const { app, facteur, manager, sent, rows } = await setup({
      categories: { billing: { label: 'Billing', locked: true } },
      pause: {},
    })
    const logged: unknown[][] = []
    const logger = await app.container.make('logger')
    logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof logger.error

    // `billing` (the options' category) is locked: it passes the mute.
    await manager.mute(me, 'thread:7')
    await facteur.notification(ThrowingCategory).params({}).to(user).send()
    assert.sameMembers(sent, ['inbox', 'fake'])
    assert.lengthOf(await rows(), 1)

    const messages = logged.map((entry) => String(entry[1]))
    assert.lengthOf(messages, 1)
    assert.notMatch(messages[0], /preferences/)
    assert.match(messages[0], /notificationCategory\(\) failed/)
    assert.match(messages[0], /locked rule used the inbox message's or the class options' category/)
    assert.match(messages[0], /sending anyway/)
  })

  // Fails if the log of a throwing `notificationCategory()` with preferences
  // stops saying the preferences were not applied to that send.
  test('a throwing notificationCategory() with preferences logs that they were not applied', async ({
    assert,
  }) => {
    const { app, facteur } = await setup(WITH_PREFERENCES)
    const logged: unknown[][] = []
    const logger = await app.container.make('logger')
    logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof logger.error

    await facteur.notification(ThrowingCategory).params({}).to(user).send()
    const messages = logged.map((entry) => String(entry[1]))
    assert.lengthOf(messages, 1)
    assert.match(messages[0], /notificationCategory\(\) failed, preferences not applied/)
  })

  // Fails if `notificationCategory()` is called while preferences are off
  // (off = zero cost).
  test('with preferences off notificationCategory() is never called', async ({ assert }) => {
    const { facteur, manager, sent } = await setup()
    categoryCalls = 0
    await manager.mute(me, 'thread:7')

    await facteur.notification(ThrowingCategory).params({}).to(user).send()
    await facteur.notification(ThrowingCategory).params({}).to(user).tenant('org-9').send()

    assert.equal(categoryCalls, 0)
    assert.sameMembers(sent, ['inbox', 'fake'])
  })

  // Fails if the mixin stops checking the notifiable's own target (the one
  // the channel takes, through the shared `inboxTargetOf`) when the send
  // has a `.via()` naming that same inbox.
  test('a via send to the same muted inbox calls no channel', async ({ assert }) => {
    const { facteur, manager, sent, rows } = await setup()
    await manager.mute(me, 'thread:7')

    await facteur
      .notification(ReplyPosted)
      .params({})
      .to(user)
      .via({ inbox: { notifiableId: '1' }, fake: true } as any)
      .send()

    assert.deepEqual(sent, [])
    assert.lengthOf(await rows(), 0)
  })

  // The documented limit (Facteur calls `shouldSend()` before it resolves
  // `.via()`): a via target naming ANOTHER inbox is not seen by the mixin,
  // so every other channel sends and only the inbox channel skips. Fails if
  // the inbox channel stops applying the mute to its own target.
  test('a via target naming another muted inbox: only the inbox channel skips', async ({
    assert,
  }) => {
    const { facteur, manager, sent, rows } = await setup()
    await manager.mute({ type: 'users', id: '2', tenantId: null }, 'thread:7')

    await facteur
      .notification(ReplyPosted)
      .params({})
      .to(user)
      .via({ inbox: { notifiableId: '2' }, fake: true } as any)
      .send()

    // The inbox channel was called and stored nothing; the fake one sent.
    assert.sameMembers(sent, ['inbox', 'fake'])
    assert.lengthOf(await rows(), 0)
  })

  // Fails if a builder returning something else than an InboxMessage reaches
  // `[MARK_CRITICAL]()` (a TypeError fail-open would hide) instead of a clear log.
  test('a builder that returns no InboxMessage is logged clearly and sends', async ({ assert }) => {
    const { app, facteur, sent } = await setup()
    const logged: unknown[][] = []
    const logger = await app.container.make('logger')
    logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof logger.error

    await facteur.notification(NotAMessage).params({}).to(user).throwOnError(false).send()

    assert.include(sent, 'fake')
    assert.lengthOf(logged, 1)
    assert.match(String(logged[0][1]), /InboxMessage/)
    assert.notInstanceOf((logged[0][0] as { err?: unknown }).err, TypeError)
  })

  // Fails if the fail-open log does not say which notification and recipient it was.
  test('the fail-open log names the notification class and the target', async ({ assert }) => {
    const { app, facteur, manager } = await setup()
    const logged: unknown[][] = []
    const logger = await app.container.make('logger')
    logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof logger.error
    manager.wouldStore = async () => {
      throw new Error('database down')
    }

    await facteur.notification(ReplyPosted).params({}).to(user).tenant('org-9').send()

    const [fields] = logged[0] as [Record<string, unknown>]
    assert.equal(fields.notification, 'ReplyPosted')
    assert.deepEqual(fields.target, { type: 'users', id: '1', tenantId: 'org-9' })
  })

  // Fails if the mixin accepts only `instanceof InboxMessage`: with two
  // copies of the package installed, a muted thread would be logged as
  // "not an InboxMessage" and sent on every channel.
  test('a message from another copy of the package still follows the mute', async ({ assert }) => {
    const { app, facteur, manager, sent } = await setup()
    const logged: unknown[][] = []
    const logger = await app.container.make('logger')
    logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof logger.error
    await manager.mute(me, 'thread:7')

    await facteur.notification(FromAnotherCopy).params({}).to(user).send()

    assert.deepEqual(sent, [])
    assert.lengthOf(logged, 0)
  })

  // Fails if the error says "returned a object" instead of naming the type plainly.
  test('a builder that returns no InboxMessage says what it returned', async ({ assert }) => {
    const { app, facteur } = await setup()
    const logged: unknown[][] = []
    const logger = await app.container.make('logger')
    logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof logger.error

    await facteur.notification(NotAMessage).params({}).to(user).throwOnError(false).send()

    assert.match(String(logged[0][1]), /returned: object/)
  })
})

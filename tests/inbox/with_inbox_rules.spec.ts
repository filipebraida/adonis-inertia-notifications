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
})

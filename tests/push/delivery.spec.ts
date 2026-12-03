import { test } from '@japa/runner'
import { Facteur } from '@facteurjs/core'
import { Notification } from '@facteurjs/core/types'

import { inboxChannel } from '../../src/inbox/inbox_channel.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { INBOX_TEST_HOOKS, MARK_INBOX_VERDICT } from '../../src/inbox/internal.js'
import { withInboxRules } from '../../src/inbox/with_inbox_rules.js'
import { pushTagOf } from '../../src/push/tag.js'
import { serializeItem } from '../../src/inbox/serializer.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'
import { ORIGIN, pushApp, type PushApp } from './push_app.js'

/**
 * Which stored notifications are pushed, from the inbox's own delivery
 * path, after the reference's `REF/tests/PushNotificationTest.php:95-450`
 * (and the plan's Review Focus 2, 3 and 6): only a message that asked for
 * it, once the row is committed and its arrival is not quiet, when the
 * owner's preferences allow the push column, to the devices the owner has.
 */

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const sophie: NotifiableRef = { type: 'users', id: '2', tenantId: null }

const CATEGORIES: InboxConfig['categories'] = {
  billing: { label: 'Billing' },
  account: { label: 'Account', locked: true },
}
const WITH_PUSH_COLUMN: InboxConfig = {
  categories: CATEGORIES,
  preferences: {
    channels: { inbox: { label: 'In the app' }, push: { label: 'Push', via: ['push'] } },
  },
}

const opened: PushApp[] = []
const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
async function open(options: Parameters<typeof pushApp>[0] = {}) {
  const made = await pushApp(options)
  opened.push(made)
  return made
}

/** Whether `promise` is still pending after `ms`. */
async function pendingAfter(promise: Promise<unknown>, ms: number): Promise<boolean> {
  const late = Symbol('late')
  const first = await Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(late), ms)),
  ])
  return first === late
}

function invoice(title = 'Invoice {number} paid') {
  return InboxMessage.make(title, { number: 'INV-7' })
    .type('invoice.paid')
    .body('Paid by card.')
    .category('billing')
}

/** Every statement `run` makes on the default connection, its pushes settled. */
async function statements(
  made: { db: PushApp['db']; manager: PushApp['manager'] },
  run: () => Promise<unknown>
) {
  const seen: string[] = []
  const listener = (query: { sql: string }) => seen.push(query.sql)
  const knex = made.db.connection().getWriteClient()
  knex.on('query', listener)
  try {
    await run()
    await made.manager.push.settled()
  } finally {
    knex.off('query', listener)
  }
  return seen
}

test.group('web push | delivery', (group) => {
  group.each.teardown(async () => {
    for (const made of opened.splice(0)) await made.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('pushes the stored notification to each device of its owner, linking to its open route', async ({
    assert,
  }) => {
    const { manager, device, pushedTo } = await open()
    const laptop = await device(me)
    const phone = await device(me)
    const hers = await device(sophie)
    const row = await manager.store(me, invoice().push())
    await manager.push.settled()

    for (const mine of [laptop, phone]) {
      const [payload] = pushedTo(mine)
      assert.deepInclude(payload.notification, {
        title: 'Invoice INV-7 paid',
        body: 'Paid by card.',
        navigate: `${ORIGIN}/_notifications/${row!.id}/open`,
        tag: pushTagOf(row!),
        timestamp: row!.createdAt.toMillis(),
        data: { id: row!.id },
        // The app's default locale (@adonisjs/i18n): a stored row carries none.
        lang: 'en',
      })
    }
    assert.lengthOf(pushedTo(hers), 0)
  })

  test('pushes nothing for a message that did not ask, or asked not to', async ({ assert }) => {
    const { manager, device, service } = await open()
    await device(me)
    await manager.store(me, invoice())
    await manager.store(me, invoice().push(false))
    await manager.store(me, invoice().push().push(false))
    await manager.push.settled()
    assert.lengthOf(service.received, 0)
    const stored = await manager.query(me)
    assert.lengthOf(stored, 3)
  })

  // Decision 9: after the commit, not awaited by the send.
  test('the send does not wait for the push, and settled() does', async ({ assert }) => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const { manager, device, service } = await open({
      answer: async () => {
        await held
        return { status: 201 }
      },
    })
    await device(me)
    const row = await manager.store(me, invoice().push())
    assert.isNotNull(row)
    let settled = false
    const waiting = manager.push.settled().then(() => (settled = true))
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.isFalse(settled)
    release()
    await waiting
    assert.lengthOf(service.received, 1)
  })

  test('push.dispatch runs the sending, and the app decides when', async ({ assert }) => {
    const queued: Array<() => Promise<void>> = []
    const { manager, device, service } = await open({
      push: { dispatch: (send) => void queued.push(send) },
    })
    await device(me)
    await manager.store(me, invoice().push())
    await manager.push.settled()
    assert.lengthOf(service.received, 0)
    assert.lengthOf(queued, 1)
    await queued[0]()
    assert.lengthOf(service.received, 1)
  })

  test('a dispatch hook that throws is logged, and the notification is stored', async ({
    assert,
  }) => {
    const { manager, device, logged } = await open({
      push: {
        dispatch: () => {
          throw new Error('queue down')
        },
      },
    })
    await device(me)
    assert.isNotNull(await manager.store(me, invoice().push()))
    assert.isTrue(logged.some((entry) => entry.level === 'error'))
  })

  // Review Focus 2: what never pushes.
  test('a quiet arrival pushes nothing: quiet(), a pause, the throttle', async ({ assert }) => {
    const { manager, device, service } = await open({
      inbox: { categories: CATEGORIES, pause: {} },
    })
    await device(me)

    await manager.store(me, invoice().push().quiet())
    await manager.push.settled()
    assert.lengthOf(service.received, 0)

    let hits = 0
    manager.setThrottle({ hit: async () => ++hits > 1 })
    await manager.store(me, invoice().push())
    await manager.store(me, invoice().push())
    await manager.push.settled()
    assert.lengthOf(service.received, 1)
    manager.setThrottle(null)

    await manager.pause(me, new Date(Date.now() + 3_600_000))
    await manager.store(me, invoice().push())
    await manager.push.settled()
    assert.lengthOf(service.received, 1)
  })

  // Review Focus 2: what pushes even while paused.
  test('a locked category and a critical message push while paused', async ({ assert }) => {
    const { manager, device, service } = await open({
      inbox: { categories: CATEGORIES, pause: {} },
    })
    await device(me)
    await manager.pause(me, new Date(Date.now() + 3_600_000))

    await manager.store(
      me,
      InboxMessage.make('Password changed').type('pw').category('account').push()
    )
    class CardDeclined {
      static options = { critical: true }
    }
    await manager.store(me, invoice().from(new CardDeclined()).push())
    await manager.push.settled()
    assert.lengthOf(service.received, 2)
  })

  test('a muted thread stores nothing, so nothing is pushed', async ({ assert }) => {
    const { manager, device, service } = await open()
    await device(me)
    await manager.mute(me, 'invoice-7')
    assert.isNull(await manager.store(me, invoice().group('invoice-7').push()))
    await manager.push.settled()
    assert.lengthOf(service.received, 0)
  })

  test('a category switched off for the inbox, or for push, pushes nothing', async ({ assert }) => {
    const { manager, device, service } = await open({ inbox: WITH_PUSH_COLUMN })
    await device(me)

    await manager.setPreferences(me, { preferences: { billing: { inbox: false } } })
    assert.isNull(await manager.store(me, invoice().push()))
    await manager.push.settled()
    assert.lengthOf(service.received, 0)

    await manager.setPreferences(me, { preferences: { billing: { inbox: true, push: false } } })
    assert.isNotNull(await manager.store(me, invoice().push()))
    await manager.push.settled()
    assert.lengthOf(service.received, 0)

    // The push column's own switch, and a locked category, which always pushes.
    await manager.setPreferences(me, {
      preferences: { billing: { push: true } },
      channels: { push: false },
    })
    await manager.store(me, invoice().push())
    await manager.store(
      me,
      InboxMessage.make('Password changed').type('pw').category('account').push()
    )
    await manager.push.settled()
    assert.lengthOf(service.received, 1)

    await manager.setPreferences(me, { channels: { push: true } })
    await manager.store(me, invoice().push())
    await manager.push.settled()
    assert.lengthOf(service.received, 2)
  })

  // The hidden row that holds a `once()` key for a category switched off
  // for the inbox is read and archived: never pushed.
  test('the hidden row of a once() key is not pushed', async ({ assert }) => {
    const { manager, db, device, service } = await open({ inbox: WITH_PUSH_COLUMN })
    await device(me)
    await manager.setPreferences(me, { preferences: { billing: { inbox: false } } })
    const message = invoice().once('trial-ending').push()
    message[MARK_INBOX_VERDICT](me, false, true)
    assert.isNull(await manager.store(me, message))
    await manager.push.settled()
    const [{ total }] = await db.from('inbox_notifications').count('* as total')
    assert.equal(Number(total), 1)
    assert.lengthOf(service.received, 0)
  })

  test('a send rolled back pushes nothing; one committed pushes after the commit', async ({
    assert,
  }) => {
    const { manager, db, device, service } = await open()
    await device(me)

    await assert.rejects(() =>
      db.transaction(async (trx) => {
        await manager.store(me, invoice().push().useTransaction(trx))
        throw new Error('rolled back')
      })
    )
    await manager.push.settled()
    assert.lengthOf(service.received, 0)

    await db.transaction(async (trx) => {
      await manager.store(me, invoice().push().useTransaction(trx))
      // settled() waits for the commit (fix round m1): not awaited in here.
      await new Promise((resolve) => setTimeout(resolve, 50))
      assert.lengthOf(service.received, 0)
    })
    await manager.push.settled()
    assert.lengthOf(service.received, 1)
  })

  // A savepoint released inside a transaction that then rolls back: the
  // push waits for the outer transaction and finds the row gone.
  test('a send in a savepoint pushes only once the outer transaction commits', async ({
    assert,
  }) => {
    const { manager, db, device, service } = await open()
    await device(me)
    await assert.rejects(() =>
      db.transaction(async (outer) => {
        await outer.transaction(async (inner) => {
          await manager.store(me, invoice().push().useTransaction(inner))
        })
        throw new Error('rolled back')
      })
    )
    await manager.push.settled()
    assert.lengthOf(service.received, 0)

    await db.transaction(async (outer) => {
      await outer.transaction(async (inner) => {
        await manager.store(me, invoice().push().useTransaction(inner))
      })
    })
    await manager.push.settled()
    assert.lengthOf(service.received, 1)
  })

  // Review Focus 3, through the inbox: one dead device is removed, the other gets the push.
  test('two devices, one gone at its push service: removed, the other pushed', async ({
    assert,
  }) => {
    const { manager, db, device, pushedTo } = await open({
      answer: (path) => (path.includes('dead') ? { status: 410 } : { status: 201 }),
    })
    const dead = await device(me, { endpoint: 'https://fcm.push.invalid/send/dead' })
    const alive = await device(me)
    await manager.store(me, invoice().push())
    await manager.push.settled()
    assert.lengthOf(pushedTo(alive), 1)
    const left: Array<{ id: string }> = await db.from('inbox_push_subscriptions').select('id')
    assert.deepEqual(
      left.map((row) => row.id),
      [alive.id]
    )
    assert.notEqual(dead.id, alive.id)
  })

  test('a wake of a snoozed item never pushes', async ({ assert }) => {
    const { manager, device, service } = await open()
    await device(me)
    const row = await manager.store(me, invoice())
    await manager.snooze(me, [row!.id], new Date(Date.now() + 1_000))
    await new Promise((resolve) => setTimeout(resolve, 1_100))
    assert.equal(await manager.wakeAll(), 1)
    await manager.push.settled()
    assert.lengthOf(service.received, 0)
  })

  // Fail open: a read of the devices that fails is logged, the row is stored,
  // and nothing is left unhandled.
  test('a failing read of the devices is logged and never fails the send', async ({ assert }) => {
    const { manager, db, device, logged } = await open()
    await device(me)
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    try {
      await db.connection().schema.renameTable('inbox_push_subscriptions', 'push_away')
      const row = await manager.store(me, invoice().push())
      assert.isNotNull(row)
      await manager.push.settled()
      await new Promise((resolve) => setTimeout(resolve, 20))
      assert.isTrue(logged.some((entry) => entry.level === 'error'))
      assert.deepEqual(unhandled, [])
    } finally {
      process.off('unhandledRejection', onUnhandled)
      await db.connection().schema.renameTable('push_away', 'inbox_push_subscriptions')
    }
  })

  // Review Focus 6, Global Constraints: off is free.
  test('without push, or for a message that did not ask, a send makes no extra statement', async ({
    assert,
  }) => {
    const { app, db } = await setupApp({ inbox: { categories: CATEGORIES } })
    apps.push(app)
    const off = { db, manager: await app.container.make('inbox.manager') }
    // Measured before the next app boots: models follow the latest app's database.
    const plain = await statements(off, () => off.manager.store(me, invoice()))
    const asked = await statements(off, () => off.manager.store(me, invoice().push()))
    const on = await open({ inbox: { categories: CATEGORIES } })
    await on.device(me)
    const notAsked = await statements(on, () => on.manager.store(me, invoice()))
    assert.lengthOf(asked, plain.length)
    assert.lengthOf(notAsked, plain.length)
    assert.isFalse(asked.some((sql) => sql.includes('inbox_push_subscriptions')))
    assert.isFalse(notAsked.some((sql) => sql.includes('inbox_push_subscriptions')))
    // A push that is asked for reads the preferences, then the devices, last.
    const column = await open({ inbox: WITH_PUSH_COLUMN })
    await column.device(me)
    const pushed = await statements(column, () => column.manager.store(me, invoice().push()))
    const devicesAt = pushed.findIndex((sql) => sql.includes('inbox_push_subscriptions'))
    assert.isAbove(devicesAt, -1)
    assert.isTrue(pushed.slice(0, devicesAt).some((sql) => sql.includes('inbox_preferences')))
  })

  test('a quiet arrival or a refusing preference never reads the devices', async ({ assert }) => {
    const on = await open({ inbox: WITH_PUSH_COLUMN })
    await on.device(me)
    const plain = await statements(on, () => on.manager.store(me, invoice().quiet()))
    const quiet = await statements(on, () => on.manager.store(me, invoice().push().quiet()))
    assert.lengthOf(quiet, plain.length)
    assert.isFalse(quiet.some((sql) => sql.includes('inbox_push_subscriptions')))
    await on.manager.setPreferences(me, { preferences: { billing: { push: false } } })
    const refused = await statements(on, () => on.manager.store(me, invoice().push()))
    assert.isFalse(refused.some((sql) => sql.includes('inbox_push_subscriptions')))
  })
})

test.group('web push | delivery, fix round 1', (group) => {
  group.each.teardown(async () => {
    for (const made of opened.splice(0)) await made.close()
  })

  // Fail open, one rule for every channel: a preference that cannot be read
  // does not cost the push.
  test('a failing read of the push preference is logged, and the push is sent', async ({
    assert,
  }) => {
    const { manager, db, device, service, logged } = await open({ inbox: WITH_PUSH_COLUMN })
    await device(me)
    await db.connection().schema.renameTable('inbox_preferences', 'preferences_away')
    try {
      assert.isNotNull(await manager.store(me, invoice().push()))
      await manager.push.settled()
    } finally {
      await db.connection().schema.renameTable('preferences_away', 'inbox_preferences')
    }
    assert.lengthOf(service.received, 1)
    assert.isTrue(
      logged.some(
        (entry) => entry.level === 'error' && /push preference/.test(String(entry.args[1]))
      )
    )
  })

  // The check that the row survived the outer transaction stays closed: a
  // failure there must not push a send that may have been rolled back.
  test("a failing check of a savepoint send's row is logged, and nothing is pushed", async ({
    assert,
  }) => {
    const { manager, db, device, service, logged } = await open()
    await device(me)
    ;(manager as any)[INBOX_TEST_HOOKS]().beforePushRecheck(async () => {
      throw new Error('database down')
    })
    await db.transaction(async (outer) => {
      await outer.transaction(async (inner) => {
        await manager.store(me, invoice().push().useTransaction(inner))
      })
    })
    await manager.push.settled()
    assert.lengthOf(service.received, 0)
    assert.isTrue(logged.some((entry) => entry.level === 'error'))
  })

  // Review m1: settled() covers a push still waiting for its transaction.
  for (const nested of [false, true]) {
    const where = nested ? 'a savepoint' : 'a transaction'
    test(`settled() waits for ${where} to commit, then for its push`, async ({ assert }) => {
      const { manager, db, device, service } = await open()
      await device(me)
      const outer = await db.transaction()
      const trx = nested ? await outer.transaction() : outer
      await manager.store(me, invoice().push().useTransaction(trx))
      if (nested) await trx.commit()
      const waiting = manager.push.settled()
      try {
        assert.isTrue(await pendingAfter(waiting, 100))
      } finally {
        await outer.commit()
      }
      await waiting
      assert.lengthOf(service.received, 1)
    })

    test(`settled() is released by ${where} rolled back`, async ({ assert }) => {
      const { manager, db, device, service } = await open()
      await device(me)
      const outer = await db.transaction()
      const trx = nested ? await outer.transaction() : outer
      await manager.store(me, invoice().push().useTransaction(trx))
      if (nested) await trx.commit()
      const waiting = manager.push.settled()
      await outer.rollback()
      assert.isFalse(await pendingAfter(waiting, 2_000))
      assert.lengthOf(service.received, 0)
    })

    test(`settled() stays pending while ${where} never ends`, async ({ assert }) => {
      const { manager, db, device, service } = await open()
      await device(me)
      const outer = await db.transaction()
      const trx = nested ? await outer.transaction() : outer
      await manager.store(me, invoice().push().useTransaction(trx))
      if (nested) await trx.commit()
      try {
        assert.isTrue(await pendingAfter(manager.push.settled(), 300))
        assert.lengthOf(service.received, 0)
      } finally {
        await outer.rollback()
      }
    })
  }

  // Review m2: nothing of the push may fail the send or go unhandled.
  test('a push that throws before its dispatch is logged, never thrown nor unhandled', async ({
    assert,
  }) => {
    const { manager, db, device, logged } = await open()
    await device(me)
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    const odd = () => {
      const message = invoice().push()
      message.isCritical = () => {
        throw new Error('odd message')
      }
      return message
    }
    try {
      assert.isNotNull(await manager.store(me, odd()))
      await db.transaction(async (outer) => {
        await outer.transaction(async (inner) => {
          await manager.store(me, odd().useTransaction(inner))
        })
      })
      await manager.push.settled()
      await new Promise((resolve) => setTimeout(resolve, 20))
      assert.deepEqual(unhandled, [])
      assert.lengthOf(
        logged.filter((entry) => entry.level === 'error'),
        2
      )
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  // Review m6, decision 12: a new arrival of a thread pushes again, with the thread's tag.
  test('a key() replacement and a collapse push each arrival under one stable tag', async ({
    assert,
  }) => {
    const { manager, device, pushedTo } = await open()
    const phone = await device(me)
    const first = await manager.store(me, invoice().key('invoice:7').push())
    const second = await manager.store(me, invoice().key('invoice:7').push())
    await manager.push.settled()
    let pushed = pushedTo(phone)
    assert.lengthOf(pushed, 2)
    assert.notEqual(first!.id, second!.id)
    assert.match(pushed[0].notification.tag, /^k:/)
    assert.equal(pushed[0].notification.tag, pushed[1].notification.tag)
    assert.equal(pushed[1].notification.data.id, second!.id)
    // The item read back from the database carries the same tag (the wire's).
    const stored = await manager.find(me, second!.id)
    assert.equal(serializeItem(stored!, null).tag, pushed[1].notification.tag)

    const comment = () => invoice('{actors} commented').group('issue-42').collapse(60).push()
    await manager.store(me, comment().actor({ name: 'Sophie' }))
    const joined = await manager.store(me, comment().actor({ name: 'Maria' }))
    await manager.push.settled()
    pushed = pushedTo(phone).slice(2)
    assert.lengthOf(pushed, 2)
    assert.match(pushed[0].notification.tag, /^g:/)
    assert.equal(pushed[0].notification.tag, pushed[1].notification.tag)
    assert.equal(pushed[1].notification.data.id, joined!.id)
    assert.equal(pushed[1].notification.title, 'Maria and Sophie commented')
  })

  // Review m7: the default dispatcher keeps at most `push.concurrency`
  // sends running; the rest wait in order, and settled() waits for them.
  test('the default dispatcher caps the sends running at once', async ({ assert }) => {
    const { manager, device, service } = await open({
      push: { concurrency: 7 },
      answer: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10))
        return { status: 201 }
      },
    })
    const people = Array.from({ length: 120 }, (_, index) => ({
      type: 'users',
      id: String(index + 1),
      tenantId: null,
    }))
    for (const person of people) await device(person)
    for (const person of people) await manager.store(person, invoice().push())
    await manager.push.settled()
    assert.lengthOf(service.received, 120)
    assert.isAtMost(service.peak.max, 7)
    assert.isAbove(service.peak.max, 1)
  })

  test('a custom push.dispatch is not capped', async ({ assert }) => {
    const { manager, device, service } = await open({
      push: { concurrency: 2, dispatch: (send) => void send() },
      answer: async () => {
        await new Promise((resolve) => setTimeout(resolve, 50))
        return { status: 201 }
      },
    })
    const people = Array.from({ length: 6 }, (_, index) => ({
      type: 'users',
      id: String(index + 1),
      tenantId: null,
    }))
    for (const person of people) await device(person)
    for (const person of people) await manager.store(person, invoice().push())
    await manager.push.settled()
    assert.lengthOf(service.received, 6)
    assert.isAbove(service.peak.max, 2)
  })

  // Review m8: the link is built by the router for the package's `open`
  // route, under whatever prefix the app gave it; the base gives the origin.
  test("links through the router to the open route, under the app's prefixes", async ({
    assert,
  }) => {
    const { app, manager, device, pushedTo } = await open({
      inbox: { routePrefix: '/alerts' },
      push: { url: 'https://app.acme.test/ignored/path' },
    })
    const router = await app.container.make('router')
    router.group(() => router.notifications()).prefix('/admin')
    const phone = await device(me)
    const row = await manager.store(me, invoice().push())
    await manager.push.settled()
    assert.equal(
      pushedTo(phone)[0].notification.navigate,
      `https://app.acme.test/admin/alerts/${row!.id}/open`
    )
  })
})

/** A notifiable of the Facteur sends: user 1's inbox. */
const member = { id: 1, notificationTargets: () => ({ inbox: { notifiableId: '1' } }) }

/** How the class names its category: given, or failing. */
let classCategory: () => string = () => 'billing'

class InvoicePaid extends withInboxRules(Notification<any, any>) {
  static options = {
    name: 'InvoicePaid',
    deliverBy: { inbox: true, fake: true } as Record<string, boolean>,
  }

  notificationCategory(): string {
    return classCategory()
  }

  asInboxMessage() {
    return invoice().push()
  }

  asFakeMessage() {
    return { text: 'invoice paid' }
  }
}

async function facteurFor(made: PushApp) {
  const channel = await inboxChannel().resolver(made.app)
  return new Facteur({
    channels: {
      inbox: { name: 'inbox', send: (params: any) => channel.send(params) },
      fake: { name: 'fake', send: async () => {} },
    } as any,
    discoverer: { searchDirectory: new URL('../fixtures/notifications/', import.meta.url) },
  })
}

test.group('web push | delivery with withInboxRules()', (group) => {
  group.each.teardown(async () => {
    classCategory = () => 'billing'
    for (const made of opened.splice(0)) await made.close()
  })

  // One decision per send: the mixin read the push column with the class's
  // category, and the inbox reuses that verdict without reading again.
  test("the push follows the mixin's verdict for the class's category", async ({ assert }) => {
    const made = await open({ inbox: WITH_PUSH_COLUMN })
    const facteur = await facteurFor(made)
    await made.device(me)
    await made.manager.setPreferences(me, { preferences: { billing: { push: false } } })

    const reads = await statements(made, () =>
      facteur.notification(InvoicePaid).params({}).to(member).send()
    )
    assert.lengthOf(made.service.received, 0)
    // One preferences read (the mixin's), none for the push.
    assert.lengthOf(
      reads.filter((sql) => sql.includes('inbox_preferences')),
      1
    )

    await made.manager.setPreferences(me, { preferences: { billing: { push: true } } })
    await facteur.notification(InvoicePaid).params({}).to(member).send()
    await made.manager.push.settled()
    assert.lengthOf(made.service.received, 1)
  })

  // The inherited item of Stage 4: a `notificationCategory()` that throws
  // leaves the send without the mixin's verdict, and the inbox stores by
  // the message's own category. The push follows the inbox: its column is
  // read for the category the row was stored with.
  test('when notificationCategory() throws, the push follows the category the row was stored with', async ({
    assert,
  }) => {
    const made = await open({ inbox: WITH_PUSH_COLUMN })
    const facteur = await facteurFor(made)
    await made.device(me)
    classCategory = () => {
      throw new Error('no category')
    }

    await made.manager.setPreferences(me, { preferences: { billing: { push: false } } })
    await facteur.notification(InvoicePaid).params({}).to(member).send()
    await made.manager.push.settled()
    const stored = await made.manager.query(me)
    assert.lengthOf(stored, 1)
    assert.lengthOf(made.service.received, 0)

    await made.manager.setPreferences(me, { preferences: { billing: { push: true } } })
    await facteur.notification(InvoicePaid).params({}).to(member).send()
    await made.manager.push.settled()
    assert.lengthOf(made.service.received, 1)
  })
})

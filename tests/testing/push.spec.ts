import { createECDH } from 'node:crypto'

import { test } from '@japa/runner'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import {
  assertNothingPushed,
  assertNotPushed,
  assertPushed,
  createPushSubscription,
  fakePush,
  type PushFake,
} from '../../src/testing/main.js'
import type { Translator } from '../../src/i18n.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'
import { pushApp, type PushApp } from '../push/push_app.js'
import { decryptPush } from '../push/web_push.js'

/**
 * The push helpers of `./testing`, after the reference's
 * `REF/src/Testing/PushFake.php` and `InteractsWithNotificationCenter.php`
 * (`fakePush`, `createPushSubscription`, `assertPushed`, `assertNotPushed`,
 * `assertNothingPushed`). The fake replaces the sending of each push with a
 * record of it, once the push is dispatched (its transaction committed),
 * after the same rules the real sender applies to each device. Each failing
 * case checks the message, so a helper that only passes is caught.
 */

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const sophie: NotifiableRef = { type: 'users', id: '2', tenantId: null }

const opened: PushApp[] = []
const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const fakes: PushFake[] = []

async function open(options: Parameters<typeof pushApp>[0] = {}) {
  const made = await pushApp(options)
  opened.push(made)
  return made
}

async function plainApp(inbox: InboxConfig) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  return { app, db, manager: await app.container.make('inbox.manager') }
}

/** `fakePush`, restored after the test. */
function faked(inbox: Parameters<typeof fakePush>[0]) {
  const fake = fakePush(inbox)
  fakes.push(fake)
  return fake
}

function invoice(title = 'Invoice {number} paid') {
  return InboxMessage.make(title, { number: 'INV-7' })
    .type('invoice.paid')
    .body('Paid by card.')
    .category('billing')
}

/** Fails like @japa/assert does, so a failing helper can be observed. */
const failing = () => {
  const messages: string[] = []
  return {
    messages,
    assert: {
      fail(message: string) {
        messages.push(message)
        throw new Error(message)
      },
    },
  }
}

/** The message a helper failed with, or null when it passed. */
async function failure(run: (assert: ReturnType<typeof failing>['assert']) => Promise<void>) {
  const { assert, messages } = failing()
  try {
    await run(assert)
  } catch (error) {
    return messages[0] ?? (error as Error).message
  }
  return null
}

const teardown = async () => {
  for (const fake of fakes.splice(0)) await fake.restore()
  for (const made of opened.splice(0)) await made.close()
  for (const app of apps.splice(0)) await teardownApp(app)
}

test.group('testing: fakePush', (group) => {
  group.each.teardown(teardown)

  test('records each push with its owner, device and payload, and sends nothing', async ({
    assert,
  }) => {
    const { manager, fetched } = await open()
    const fake = faked(manager)
    const laptop = await createPushSubscription(manager, me)
    const phone = await createPushSubscription(manager, me)
    await createPushSubscription(manager, sophie)

    const row = await manager.store(me, invoice().push())
    await manager.push.settled()

    const recorded = fake.recorded()
    assert.sameMembers(
      recorded.map((push) => push.subscription),
      [laptop.id, phone.id]
    )
    for (const push of recorded) {
      assert.deepEqual(push.owner, { type: 'users', id: '1' })
      assert.deepInclude(push.payload.notification, {
        title: 'Invoice INV-7 paid',
        body: 'Paid by card.',
        navigate: `http://localhost/_notifications/${row!.id}/open`,
        data: { id: row!.id },
      })
    }
    assert.lengthOf(fetched, 0)
  })

  test('applies the rules of the real sender to each device', async ({ assert }) => {
    const { manager, device } = await open()
    const fake = faked(manager)
    const current = await createPushSubscription(manager, me)
    // Subscribed with another VAPID key: the real sender skips it.
    await device(me, { vapidPublicKey: 'BOld' })
    await manager.store(me, invoice().push())
    await manager.push.settled()
    assert.deepEqual(
      fake.recorded().map((push) => push.subscription),
      [current.id]
    )
  })

  test('records nothing for what does not push', async ({ assert }) => {
    const { manager } = await open({ inbox: { pause: {} } })
    const fake = faked(manager)
    await createPushSubscription(manager, me)
    await manager.store(me, invoice())
    await manager.store(me, invoice().push().quiet())
    await manager.pause(me, new Date(Date.now() + 3_600_000))
    await manager.store(me, invoice().push())
    await manager.push.settled()
    assert.deepEqual(fake.recorded(), [])
  })

  test('runs the push at once, whatever push.dispatch does, until restored', async ({ assert }) => {
    const queued: Array<() => Promise<void>> = []
    const { manager, service } = await open({
      push: { dispatch: (send) => void queued.push(send) },
    })
    const fake = fakePush(manager)
    await createPushSubscription(manager, me, { endpoint: 'https://fcm.push.invalid/send/mine' })
    await manager.store(me, invoice().push())
    await manager.push.settled()
    assert.lengthOf(fake.recorded(), 1)
    assert.lengthOf(queued, 0)

    await fake.restore()
    await manager.store(me, invoice().push())
    await manager.push.settled()
    // The app's dispatch is back, and so is the real sending.
    assert.lengthOf(queued, 1)
    await queued[0]()
    assert.lengthOf(service.received, 1)
    assert.lengthOf(fake.recorded(), 1)
  })

  test('restore waits for the pushes in flight, which stay recorded', async ({ assert }) => {
    const { manager, fetched } = await open()
    const fake = fakePush(manager)
    await createPushSubscription(manager, me)
    await manager.store(me, invoice().push())
    // Not awaited: restore() itself waits for the push.
    await fake.restore()
    assert.lengthOf(fake.recorded(), 1)
    assert.lengthOf(fetched, 0)
  })

  test("with no keys configured, turns push on with a generated pair and the block's options", async ({
    assert,
  }) => {
    const { manager } = await plainApp({
      push: {
        publicKey: undefined,
        privateKey: undefined,
        subject: undefined,
        preview: 'generic',
      },
    })
    assert.isNull(manager.config.push)
    const fake = fakePush(manager)
    assert.isNotNull(manager.config.push)
    assert.equal(manager.config.push!.preview, 'generic')
    assert.match(manager.config.push!.publicKey, /^[A-Za-z0-9_-]{87}$/)

    await createPushSubscription(manager, me)
    const row = await manager.store(me, invoice().push())
    await manager.push.settled()
    const [push] = fake.recorded()
    // preview: 'generic' keeps the title and the body off the lock screen.
    assert.equal(push.payload.notification.title, 'New notification')
    assert.isUndefined(push.payload.notification.body)
    assert.equal(push.payload.notification.data.id, row!.id)
    // Translated in the app's default locale, as with keys at boot.
    assert.equal(push.payload.notification.lang, 'en')

    await fake.restore()
    assert.isNull(manager.config.push)
  })

  test('refuses an app without a push block, naming it', async ({ assert }) => {
    const { manager } = await plainApp({})
    assert.throws(() => fakePush(manager), /"push" is not configured/)
  })

  // A test suite's global transaction (Lucid's withGlobalTransaction(),
  // rolled back after each test): the fake records a push when it is
  // dispatched, which for a send made in a transaction of its own is after
  // the outermost transaction commits, so never during such a test.
  test('under an open outer transaction: a send of its own is recorded, one in a transaction of its own is not', async ({
    assert,
  }) => {
    const { manager, db } = await open()
    const fake = faked(manager)
    await db.beginGlobalTransaction()
    try {
      await createPushSubscription(manager, me)
      // No transaction of its own: dispatched at once, recorded.
      await manager.store(me, invoice('Without a transaction').push())
      await assertPushed(assert, fake, me, 'Without a transaction')

      // In a transaction of its own: a savepoint of the global one, whose
      // push waits for the outermost transaction to commit.
      await db.transaction(async (trx) => {
        await manager.store(me, invoice('In a transaction').push().useTransaction(trx))
      })
      await manager.push.settled()
      assert.deepEqual(
        fake.recorded().map((push) => push.payload.notification.title),
        ['Without a transaction']
      )
      // So a negative assertion passes for it whatever the rules say, and
      // a positive one fails saying why.
      await assertNotPushed(assert, fake, me, 'In a transaction')
      const message = await failure((failed) => assertPushed(failed, fake, me, 'In a transaction'))
      assert.equal(
        message,
        'Expected a push "In a transaction" to users:1, but it was not pushed (a global transaction is open: a send made in a transaction of its own is pushed only once the outermost transaction commits). Pushed to users:1: "Without a transaction"'
      )
    } finally {
      await db.rollbackGlobalTransaction()
    }
    // The rollback drops the waiting push.
    await assertNotPushed(assert, fake, me, 'In a transaction')
    // Without a global transaction, the same failure says nothing of it.
    const message = await failure((failed) => assertPushed(failed, fake, me, 'In a transaction'))
    assert.notInclude(message, 'global transaction')
  })

  // Fix wave A, B1: a global transaction that commits (a seeder, a script,
  // a suite that commits on purpose) pushes the savepoint send then.
  test('a global transaction that commits: the send in a transaction of its own is recorded then', async ({
    assert,
  }) => {
    const { manager, db } = await open()
    const fake = faked(manager)
    await createPushSubscription(manager, me)
    await db.beginGlobalTransaction()
    await db.transaction(async (trx) => {
      await manager.store(me, invoice('In a transaction').push().useTransaction(trx))
    })
    await assertNotPushed(assert, fake, me, 'In a transaction')
    await db.commitGlobalTransaction()
    await assertPushed(assert, fake, me, 'In a transaction')
  })
})

test.group('testing: assertPushed, assertNotPushed, assertNothingPushed', (group) => {
  group.each.teardown(teardown)

  test('assertPushed passes by title or predicate, for that owner only', async ({ assert }) => {
    const { manager } = await open()
    const fake = faked(manager)
    const device = await createPushSubscription(manager, me)
    await createPushSubscription(manager, sophie)
    await manager.store(me, invoice().push())

    // Not awaited: the helper waits for the pushes itself.
    await assertPushed(assert, fake, me, 'Invoice INV-7 paid')
    await assertPushed(
      assert,
      fake,
      me,
      (notification, push) =>
        notification.body === 'Paid by card.' && push.subscription === device.id
    )
    const message = await failure((failed) =>
      assertPushed(failed, fake, sophie, 'Invoice INV-7 paid')
    )
    assert.equal(
      message,
      'Expected a push "Invoice INV-7 paid" to users:2, but nothing was pushed to users:2. Pushed: "Invoice {number} paid" sent as "Invoice INV-7 paid" to users:1'
    )
  })

  test('assertPushed fails naming what was pushed instead', async ({ assert }) => {
    const { manager } = await open()
    const fake = faked(manager)
    await createPushSubscription(manager, me)
    await manager.store(me, invoice().push())
    await manager.store(me, InboxMessage.make('Deploy finished').type('deploy').push())

    assert.equal(
      await failure((failed) => assertPushed(failed, fake, me, 'Invoice paid')),
      'Expected a push "Invoice paid" to users:1, but it was not pushed. Pushed to users:1: "Invoice {number} paid" sent as "Invoice INV-7 paid", "Deploy finished"'
    )
    assert.equal(
      await failure((failed) => assertPushed(failed, fake, me, (n) => n.tag === 'nope')),
      'Expected a push matching the predicate to users:1, but it was not pushed. Pushed to users:1: "Invoice {number} paid" sent as "Invoice INV-7 paid", "Deploy finished"'
    )
  })

  test('assertPushed says when the owner has no device', async ({ assert }) => {
    const { manager } = await open()
    const fake = faked(manager)
    await manager.store(me, invoice().push())
    assert.equal(
      await failure((failed) => assertPushed(failed, fake, me, 'Invoice INV-7 paid')),
      'Expected a push "Invoice INV-7 paid" to users:1, but users:1 has no device that receives pushes (store one with createPushSubscription()). Pushed: nothing'
    )
  })

  test('assertNotPushed passes when absent and fails naming the push', async ({ assert }) => {
    const { manager } = await open()
    const fake = faked(manager)
    await createPushSubscription(manager, me)
    await manager.store(me, invoice().push())

    await assertNotPushed(assert, fake, me, 'Deploy finished')
    await assertNotPushed(assert, fake, sophie, 'Invoice INV-7 paid')
    assert.equal(
      await failure((failed) => assertNotPushed(failed, fake, me, 'Invoice INV-7 paid')),
      'Expected no push "Invoice INV-7 paid" to users:1, but it was pushed: "Invoice {number} paid" sent as "Invoice INV-7 paid" to 1 device'
    )
    assert.equal(
      await failure((failed) =>
        assertNotPushed(failed, fake, me, (notification) => notification.body === 'Paid by card.')
      ),
      'Expected no push matching the predicate to users:1, but it was pushed: "Invoice {number} paid" sent as "Invoice INV-7 paid" to 1 device'
    )
  })

  test('assertNothingPushed passes with no push and fails listing them', async ({ assert }) => {
    const { manager } = await open()
    const fake = faked(manager)
    await createPushSubscription(manager, me)
    await createPushSubscription(manager, sophie)
    await assertNothingPushed(assert, fake)

    await manager.store(me, invoice().push())
    await manager.store(sophie, InboxMessage.make('Deploy finished').type('deploy').push())
    // Not awaited: the helper waits for the pushes itself, or it would pass.
    assert.equal(
      await failure((failed) => assertNothingPushed(failed, fake)),
      'Expected nothing to be pushed, but 2 pushes were: "Invoice {number} paid" sent as "Invoice INV-7 paid" to users:1, "Deploy finished" to users:2'
    )
  })
})

test.group('testing: createPushSubscription', (group) => {
  group.each.teardown(teardown)

  test('stores a device on an allowed host, listed for its owner', async ({ assert }) => {
    const { manager } = await open()
    const device = await createPushSubscription(manager, me, { userAgent: 'Firefox/120 (Linux)' })
    // The first exact host of push.hosts (here the tests' own).
    assert.match(device.endpoint, /^https:\/\/fcm\.push\.invalid\//)
    assert.match(device.keys.p256dh, /^[A-Za-z0-9_-]{87}$/)
    assert.match(device.keys.auth, /^[A-Za-z0-9_-]{22}$/)
    assert.match(device.privateKey, /^[A-Za-z0-9_-]{43}$/)
    const devices = await manager.push.devices(me)
    assert.deepEqual(
      devices.map((one) => [one.id, one.browser]),
      [[device.id, 'Firefox']]
    )
    assert.deepEqual(await manager.push.devices(sophie), [])
  })

  test('picks fcm.googleapis.com when allowed, else a host the wildcards allow', async ({
    assert,
  }) => {
    const { manager } = await plainApp({
      push: { ...(await keys()), subject: 'mailto:ops@acme.test' },
    })
    const device = await createPushSubscription(manager, me)
    assert.match(device.endpoint, /^https:\/\/fcm\.googleapis\.com\/fcm\/send\//)

    const other = await plainApp({
      push: { ...(await keys()), subject: 'mailto:ops@acme.test', hosts: ['*.push.apple.com'] },
    })
    const apple = await createPushSubscription(other.manager, me)
    assert.match(apple.endpoint, /^https:\/\/web\.push\.apple\.com\//)
  })

  test('returns the keys a test decrypts a real push with', async ({ assert }) => {
    const { manager, service } = await open()
    const device = await createPushSubscription(manager, me)
    const row = await manager.store(me, invoice().push())
    await manager.push.settled()

    const [request] = service.received
    const receiver = createECDH('prime256v1')
    receiver.setPrivateKey(Buffer.from(device.privateKey, 'base64url'))
    assert.equal(receiver.getPublicKey().toString('base64url'), device.keys.p256dh)
    const { plaintext } = decryptPush(
      request.body,
      receiver,
      Buffer.from(device.keys.auth, 'base64url')
    )
    const payload = JSON.parse(plaintext.subarray(0, -1).toString('utf8'))
    assert.equal(payload.notification.data.id, row!.id)
  })

  test('throws while push is not configured', async ({ assert }) => {
    const { manager } = await plainApp({})
    await assert.rejects(() => createPushSubscription(manager, me), /"push" is not configured/)
  })
})

/** A translator of a few keys, in the app's default locale, as `@adonisjs/i18n` gives one. */
function translatorOf(messages: Record<string, string>): NonNullable<Translator> {
  const format = (message: string, values: object = {}) =>
    message.replace(/\{(\w+)\}/g, (_, name) =>
      String((values as Record<string, unknown>)[name] ?? '')
    )
  return {
    hasMessage: (key) => key in messages,
    formatMessage: (key, values) => format(messages[key] ?? key, values),
    formatRawMessage: (message, values) => format(message, values),
  }
}

// Review of Task 7, I-1: a string is matched against what the push was
// built FROM (the message's title as it gave it, and that title with its
// values, untranslated) as well as the title sent, so a negative assertion
// cannot pass for a push sent under a generic or translated title.
test.group('testing: what a push was built from', (group) => {
  group.each.teardown(teardown)

  test('records the row, its type, category and untranslated title next to the payload', async ({
    assert,
  }) => {
    const { manager } = await open()
    const fake = faked(manager)
    await createPushSubscription(manager, me)
    const row = await manager.store(me, invoice().push())
    await manager.push.settled()
    const [push] = fake.recorded()
    assert.deepEqual(push.source, {
      id: row!.id,
      type: 'invoice.paid',
      category: 'billing',
      title: 'Invoice {number} paid',
      titleValues: { number: 'INV-7' },
      untranslatedTitle: 'Invoice INV-7 paid',
    })
    // A push the inbox did not build (inbox.push.send) has none.
    await manager.push.send(me, push.payload)
    await manager.push.settled()
    assert.isNull(fake.recorded()[1].source)
    // A predicate receives the whole record.
    await assertPushed(assert, fake, me, (_, record) => record.source?.type === 'invoice.paid')
  })

  test("preview 'generic': assertNotPushed by the message's title fails, naming both titles", async ({
    assert,
  }) => {
    const { manager } = await open({ push: { preview: 'generic' } })
    const fake = faked(manager)
    await createPushSubscription(manager, me)
    await manager.store(me, invoice().push())

    for (const title of ['Invoice {number} paid', 'Invoice INV-7 paid', 'New notification']) {
      assert.equal(
        await failure((failed) => assertNotPushed(failed, fake, me, title)),
        `Expected no push "${title}" to users:1, but it was pushed: "Invoice {number} paid" sent as "New notification" to 1 device`
      )
      await assertPushed(assert, fake, me, title)
    }
    assert.equal(
      await failure((failed) => assertPushed(failed, fake, me, 'Deploy finished')),
      'Expected a push "Deploy finished" to users:1, but it was not pushed. Pushed to users:1: "Invoice {number} paid" sent as "New notification"'
    )
  })

  test('a translated title: assertNotPushed by the key fails, naming both titles', async ({
    assert,
  }) => {
    const { manager } = await open()
    manager.push.useTranslator(async () => ({
      translator: translatorOf({ 'invoices.paid': 'Fatura {number} paga' }),
      lang: 'pt',
    }))
    const fake = faked(manager)
    await createPushSubscription(manager, me)
    await manager.store(
      me,
      InboxMessage.make('invoices.paid', { number: 'INV-7' }).type('invoice.paid').push()
    )

    assert.equal(
      await failure((failed) => assertNotPushed(failed, fake, me, 'invoices.paid')),
      'Expected no push "invoices.paid" to users:1, but it was pushed: "invoices.paid" sent as "Fatura INV-7 paga" to 1 device'
    )
    assert.equal(
      await failure((failed) => assertNotPushed(failed, fake, me, 'Fatura INV-7 paga')),
      'Expected no push "Fatura INV-7 paga" to users:1, but it was pushed: "invoices.paid" sent as "Fatura INV-7 paga" to 1 device'
    )
    await assertPushed(assert, fake, me, 'invoices.paid')
    assert.equal(
      await failure((failed) => assertNothingPushed(failed, fake)),
      'Expected nothing to be pushed, but 1 push was: "invoices.paid" sent as "Fatura INV-7 paga" to users:1'
    )
  })
})

// Review of Task 7, m-4: one generated pair per process, one fake at a time.
test.group('testing: fakePush without keys, and one fake at a time', (group) => {
  group.each.teardown(teardown)

  const keyless = { publicKey: undefined, privateKey: undefined, subject: undefined }

  test('every keyless fake of the process runs with the same generated pair', async ({
    assert,
  }) => {
    const { manager } = await plainApp({ push: keyless })
    const first = fakePush(manager)
    const key = manager.config.push!.publicKey
    // A device stored under an earlier fake (a group's setup, an earlier test).
    await createPushSubscription(manager, me)
    await first.restore()
    assert.isNull(manager.config.push)

    const second = faked(manager)
    assert.equal(manager.config.push!.publicKey, key)
    await manager.store(me, invoice().push())
    await assertPushed(assert, second, me, 'Invoice INV-7 paid')

    // Another app of the same process: the same pair too.
    const other = await plainApp({ push: keyless })
    faked(other.manager)
    assert.equal(other.manager.config.push!.publicKey, key)
  })

  test('a second fake while one is installed throws; restore() makes the next one valid', async ({
    assert,
  }) => {
    const { manager } = await open()
    const first = fakePush(manager)
    assert.throws(
      () => fakePush(manager),
      'fakePush(): a fake is already installed on this inbox; await its restore() before installing another'
    )
    // The first is still the one installed, and records.
    await createPushSubscription(manager, me)
    await manager.store(me, invoice().push())
    await assertPushed(assert, first, me, 'Invoice INV-7 paid')

    await first.restore()
    const second = faked(manager)
    // A restore() called again (a teardown after the test's own) leaves the new fake alone.
    await first.restore()
    await manager.store(me, invoice('Deploy finished').push())
    await assertPushed(assert, second, me, 'Deploy finished')
    assert.lengthOf(first.recorded(), 1)
  })
})

// Review of Task 7, m-3: the documentation's "Testing push" example, run on the
// config of "Turn it on" step 3 exactly (no pause), with step 5's message
// (stored here directly: the package's suite has no Facteur notification).
test.group('testing: the documentation example on the "Turn it on" config', (group) => {
  group.each.teardown(teardown)

  test('pushed, then not pushed once the push column is off for invoices', async ({ assert }) => {
    const { manager } = await open({
      inbox: {
        categories: {
          invoices: { label: 'Invoices' },
          account: { label: 'Account and security', locked: true },
        },
        preferences: {
          channels: {
            inbox: { label: 'In the app' },
            push: { label: 'Push', via: ['push'] },
          },
        },
      },
    })
    const fake = faked(manager)
    const target = { type: 'users', id: '1', tenantId: null }
    await createPushSubscription(manager, target)
    const paid = (bill: { id: number; number: string }) =>
      InboxMessage.make('Invoice {number} paid', { number: bill.number })
        .type('InvoicePaid')
        .category('invoices')
        .url(`/invoices/${bill.id}`)
        .push()

    await manager.store(target, paid({ id: 7, number: 'INV-7' }))
    await assertPushed(assert, fake, target, 'Invoice INV-7 paid')
    await assertPushed(assert, fake, target, (notification) =>
      notification.navigate.endsWith('/open')
    )

    await manager.setPreferences(target, { preferences: { invoices: { push: false } } })
    await manager.store(target, paid({ id: 8, number: 'INV-8' }))
    await assertNotPushed(assert, fake, target, 'Invoice INV-8 paid')
  })
})

async function keys() {
  const { generateVapidKeys } = await import('../../src/push/keys.js')
  return generateVapidKeys()
}

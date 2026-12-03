import { readdir, rm } from 'node:fs/promises'

import { test } from '@japa/runner'
import { Kernel } from '@adonisjs/core/ace'
import { IgnitorFactory } from '@adonisjs/core/factories'
import type { ApplicationService } from '@adonisjs/core/types'

import PushCheck from '../../commands/push_check.ts'
import PushTest from '../../commands/push_test.ts'
import PushVapid from '../../commands/push_vapid.ts'
import { getCommand, getMetaData } from '../../commands/main.ts'
import { sqlDateTime } from '../../src/inbox/inbox_query.ts'
import { generateVapidKeys, vapidKeyProblem } from '../../src/push/keys.ts'
import { buildTestPayload, PUSH_TEST_TEXTS } from '../../src/push/payload.ts'
import type { InboxConfig, NotifiableRef } from '../../src/types.ts'
import { initApp, scratchDir, setupApp, teardownApp } from '../helpers.ts'
import { ORIGIN, pushApp, type PushApp } from '../push/push_app.ts'

/**
 * The push commands, after the reference's `REF/src/Console/VapidCommand.php`,
 * `CheckPushCommand.php` and `TestPushCommand.php` and their tests
 * (`REF/tests/CheckPushCommandTest.php`, `TestPushCommandTest.php`). Unlike
 * the reference, `inbox:push:vapid` prints the keys and writes no file
 * (decision 17 of Stage 5), and `inbox:push:test` takes the owner's id of
 * the configured `notifiableType`.
 */

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const sophie: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const CHROME_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const FIREFOX_LINUX = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'

/** Runs a command on a bare kernel (as the other commands' tests), in raw mode. */
async function run(app: ApplicationService, command: any, args: string[] = []) {
  const ace = new Kernel(app)
  ace.ui.switchMode('raw')
  const instance = await ace.create(command, args)
  await instance.exec()
  const output = ace.ui.logger
    .getLogs()
    .map((log) => log.message)
    .join('\n')
  return { exitCode: instance.exitCode ?? 0, output, error: instance.error }
}

/** The push block of a machine whose environment has none of the three (env.get gives undefined). */
const NO_KEYS = { publicKey: undefined, privateKey: undefined, subject: undefined }

const apps: ApplicationService[] = []
const pushApps: PushApp[] = []

test.group('commands | push index', () => {
  test('the three push commands are in the commands index', async ({ assert }) => {
    const meta = await getMetaData()
    for (const [name, command] of [
      ['inbox:push:vapid', PushVapid],
      ['inbox:push:check', PushCheck],
      ['inbox:push:test', PushTest],
    ] as const) {
      const entry = meta.find((item) => item.commandName === name)
      assert.isDefined(entry, name)
      assert.strictEqual(await getCommand(entry!), command)
    }
  })
})

test.group('commands | inbox:push:vapid', (group) => {
  let root: URL
  group.each.setup(async () => {
    root = await scratchDir('vapid-app')
  })
  group.each.teardown(async () => {
    await rm(root, { recursive: true, force: true })
  })

  /** An app that is only initiated: the command needs no boot and no database. */
  async function bareApp() {
    const app = new IgnitorFactory()
      .withCoreConfig()
      .withCoreProviders()
      .create(root)
      .createApp('console')
    await app.init()
    return app
  }

  test('prints one new pair, the env lines, the config and start/env.ts snippets', async ({
    assert,
  }) => {
    const app = await bareApp()
    const { exitCode, output } = await run(app, PushVapid)
    assert.equal(exitCode, 0)

    const publicKey = output.match(/^VAPID_PUBLIC_KEY=([A-Za-z0-9_-]+)$/m)?.[1]
    const privateKey = output.match(/^VAPID_PRIVATE_KEY=([A-Za-z0-9_-]+)$/m)?.[1]
    assert.isDefined(publicKey)
    assert.isDefined(privateKey)
    // An uncompressed P-256 point and a 32-byte scalar, unpadded base64url.
    assert.lengthOf(publicKey!, 87)
    assert.lengthOf(privateKey!, 43)
    assert.isNull(vapidKeyProblem(publicKey!, privateKey!), 'one P-256 pair')
    assert.match(output, /^VAPID_SUBJECT=mailto:you@example\.com$/m)
    // What a valid subject is, once.
    assert.include(output, 'mailto:')
    assert.include(output, 'https://')

    // The optional-env pattern of the config stub.
    assert.include(output, 'VAPID_PUBLIC_KEY: Env.schema.string.optional(),')
    assert.include(output, 'VAPID_PRIVATE_KEY: Env.schema.string.optional(),')
    assert.include(output, 'VAPID_SUBJECT: Env.schema.string.optional(),')
    assert.include(output, "publicKey: env.get('VAPID_PUBLIC_KEY'),")
    assert.include(output, "privateKey: env.get('VAPID_PRIVATE_KEY'),")
    assert.include(output, "subject: env.get('VAPID_SUBJECT'),")

    // Said once: the private key is a secret, and rotating means subscribing again.
    assert.lengthOf(output.match(/secret/g) ?? [], 1)
    assert.lengthOf(output.match(/subscribe again/g) ?? [], 1)
    // The private key appears on its env line only.
    assert.lengthOf(output.split(privateKey!), 2)

    // Nothing is written: no .env, no file at all.
    assert.deepEqual(await readdir(root), [])
    await app.terminate()
  })

  test('prints another pair at each run', async ({ assert }) => {
    const app = await bareApp()
    const first = await run(app, PushVapid)
    const second = await run(app, PushVapid)
    const key = (output: string) => output.match(/^VAPID_PRIVATE_KEY=(\S+)$/m)?.[1]
    assert.notEqual(key(first.output), key(second.output))
    await app.terminate()
  })

  test('takes no --force: it never overwrites anything', async ({ assert }) => {
    assert.notInclude(
      PushVapid.flags.map((flag) => flag.name),
      'force'
    )
    assert.isFalse(PushVapid.options.startApp ?? false)
  })
})

test.group('commands | inbox:push:check', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  const CATEGORIES = { billing: { label: 'Billing' } }
  const PREFERENCES = {
    channels: { inbox: { label: 'In the app' }, push: { label: 'Push', via: ['push'] } },
  }

  /** A complete setup unless the test changes a part of it. */
  async function setup(
    options: {
      push?: Partial<NonNullable<InboxConfig['push']>>
      inbox?: InboxConfig
      routes?: boolean
    } = {}
  ) {
    const keys = generateVapidKeys()
    const inbox: InboxConfig = options.inbox ?? {
      categories: CATEGORIES,
      preferences: PREFERENCES,
      push: {
        ...keys,
        subject: 'mailto:ops@acme.test',
        url: 'https://app.acme.test',
        ...options.push,
      },
    }
    const { app, db } = await setupApp({ inbox })
    apps.push(app)
    if (options.routes !== false) {
      const router = await app.container.make('router')
      router.notifications()
    }
    const manager = await app.container.make('inbox.manager')
    return { app, db, manager, keys }
  }

  test('passes every check of a complete setup, printing no private key', async ({ assert }) => {
    const { app, keys } = await setup()
    const { exitCode, output } = await run(app, PushCheck)
    assert.equal(exitCode, 0, output)
    for (const label of [
      'Push configured',
      'VAPID keys',
      'VAPID subject',
      'Subscriptions table',
      'Service worker route',
      'Push preference column',
      'Links',
    ]) {
      assert.include(output, label)
    }
    assert.include(output, `${keys.publicKey.slice(0, 8)}…${keys.publicKey.slice(-4)}`)
    assert.include(output, 'mailto:ops@acme.test')
    assert.include(output, '/_notifications/push/worker.js')
    assert.include(output, 'Push preference column: push')
    assert.include(output, 'Web push is ready')
    assert.notInclude(output, keys.privateKey)
    assert.notMatch(output, /warn|fail/i)
  })

  test('says plainly that push is off when no key is set', async ({ assert }) => {
    const { app } = await setup({ inbox: { push: NO_KEYS } })
    const { exitCode, output } = await run(app, PushCheck)
    assert.equal(exitCode, 1)
    assert.include(output, 'push is off because no key is set')
    assert.include(output, 'inbox:push:vapid')
  })

  test('fails an app without a push block, with the fix', async ({ assert }) => {
    const { app } = await setup({ inbox: {} })
    const { exitCode, output } = await run(app, PushCheck)
    assert.equal(exitCode, 1)
    assert.include(output, 'push is not configured')
    assert.include(output, 'config/inbox.ts')
  })

  test('fails keys that are not one pair, with the fix, without a key in the output', async ({
    assert,
  }) => {
    const one = generateVapidKeys()
    const other = generateVapidKeys()
    // The app cannot boot with these keys (decision 18): the command boots it itself.
    const app = await initApp({
      inbox: {
        push: {
          publicKey: one.publicKey,
          privateKey: other.privateKey,
          subject: 'mailto:o@acme.test',
        },
      },
    })
    const { exitCode, output } = await run(app, PushCheck)
    assert.equal(exitCode, 1)
    assert.include(output, 'VAPID')
    assert.include(output, 'inbox:push:vapid')
    for (const secret of [one.privateKey, other.privateKey]) assert.notInclude(output, secret)
    await app.terminate().catch(() => {})
  })

  // Fix round 1, M-4: a boot that fails for another reason is said as it is.
  test('reports a boot failure unrelated to push as what it is', async ({ assert }) => {
    // A throttle without @adonisjs/limiter stops the boot.
    const throttled = await initApp({
      inbox: { throttle: { comments: { limit: 3, seconds: 60 } } },
    })
    const first = await run(throttled, PushCheck)
    assert.equal(first.exitCode, 1)
    assert.include(first.output, 'the app could not boot')
    assert.include(first.output, '"throttle" needs @adonisjs/limiter')
    assert.notInclude(first.output, 'VAPID')
    await throttled.terminate().catch(() => {})

    // Any other error of the boot, too.
    const broken = class {
      async boot() {
        throw new Error('the cache provider is broken')
      }
    }
    const other = await initApp({
      providers: [() => Promise.resolve({ default: broken as any })],
    })
    const second = await run(other, PushCheck)
    assert.equal(second.exitCode, 1)
    assert.include(second.output, 'the app could not boot')
    assert.include(second.output, 'the cache provider is broken')
    assert.notInclude(second.output, 'VAPID')
    await other.terminate().catch(() => {})
  })

  for (const subject of [
    'mailto:ops@localhost',
    'https://example.com',
    'mailto:me@mail.example.org',
    'https://push.localhost',
  ]) {
    test(`warns about the subject ${subject}, without failing`, async ({ assert }) => {
      const { app } = await setup({ push: { subject } })
      const { exitCode, output } = await run(app, PushCheck)
      assert.equal(exitCode, 0, output)
      assert.include(output, 'VAPID subject')
      assert.include(output, 'Apple')
      assert.include(output, 'VAPID_SUBJECT')
    })
  }

  test('fails a missing table, with the migration to run', async ({ assert }) => {
    const { app, db } = await setup()
    await db.connection().schema.dropTable('inbox_push_subscriptions')
    const { exitCode, output } = await run(app, PushCheck)
    assert.equal(exitCode, 1)
    assert.include(output, 'inbox_push_subscriptions')
    assert.include(output, 'node ace migration:run')
  })

  test('fails when the routes are not registered', async ({ assert }) => {
    const { app } = await setup({ routes: false })
    const { exitCode, output } = await run(app, PushCheck)
    assert.equal(exitCode, 1)
    assert.include(output, 'router.notifications()')
  })

  test('fails a worker route that does not serve the file of the build', async ({ assert }) => {
    const { app, manager } = await setup()
    manager.push.useWorker('// an old worker')
    const { exitCode, output } = await run(app, PushCheck)
    assert.equal(exitCode, 1)
    assert.include(output, 'Service worker route')
    assert.include(output, 'restart')
  })

  test('warns when no preference channel covers push, without failing', async ({ assert }) => {
    const { app } = await setup({
      inbox: {
        categories: CATEGORIES,
        preferences: { channels: { inbox: { label: 'In the app' } } },
        push: { ...generateVapidKeys(), subject: 'mailto:ops@acme.test', url: 'https://a.test' },
      },
    })
    const { exitCode, output } = await run(app, PushCheck)
    assert.equal(exitCode, 0, output)
    assert.include(output, 'Push preference column')
    assert.include(output, 'in-app choice alone')
  })

  // Final re-review N-3: a fresh deploy has no device yet. Without push.url
  // the links use each device's origin, which is right for most apps, so
  // nothing tells it to set push.url (only for a proxy's sub-path).
  test('without push.url nor a device yet, says the links will use each device origin; passes with an origin', async ({
    assert,
  }) => {
    const { app, db } = await setup({ push: { url: undefined } })
    const before = await run(app, PushCheck)
    assert.equal(before.exitCode, 0, before.output)
    assert.match(before.output, /Links: .*each device's origin.*until a device subscribes/)
    assert.notMatch(before.output, /warn/i)
    assert.notInclude(before.output, 'set push.url')

    const now = sqlDateTime(db.connection(), new Date())
    await db.table('inbox_push_subscriptions').insert({
      id: '0190a000-0000-7000-8000-000000000001',
      notifiable_type: 'users',
      notifiable_id: '1',
      endpoint: 'https://fcm.googleapis.com/fcm/send/x',
      endpoint_hash: 'a'.repeat(64),
      p256dh: 'p',
      auth: 'a',
      origin: 'https://app.acme.test',
      user_agent: null,
      expires_at: null,
      vapid_public_key: 'k',
      created_at: now,
      updated_at: now,
    })
    const after = await run(app, PushCheck)
    assert.equal(after.exitCode, 0, after.output)
    assert.include(after.output, 'https://app.acme.test')
    assert.include(after.output, 'a proxy adds')
    assert.notInclude(after.output, 'fcm.googleapis.com/fcm/send')
  })

  test('warns about a notifiable resolver without push.ownerOf, as the boot does', async ({
    assert,
  }) => {
    const { app, manager } = await setup()
    manager.resolveNotifiableUsing(() => null)
    const warned = await run(app, PushCheck)
    assert.equal(warned.exitCode, 0, warned.output)
    assert.include(warned.output, 'push.ownerOf')

    const hooked = await setup({ push: { ownerOf: () => null } })
    hooked.manager.resolveNotifiableUsing(() => null)
    const quiet = await run(hooked.app, PushCheck)
    assert.notInclude(quiet.output, 'push.ownerOf')
  })
})

test.group('commands | inbox:push:test', (group) => {
  group.each.teardown(async () => {
    for (const made of pushApps.splice(0)) await made.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  async function open(options: Parameters<typeof pushApp>[0] = {}) {
    const made = await pushApp(options)
    pushApps.push(made)
    return made
  }

  test('pushes to every device of the owner through the sender, storing no inbox row', async ({
    assert,
  }) => {
    const { app, db, device, pushedTo, receivedBy } = await open()
    const phone = await device(me, { userAgent: CHROME_MAC })
    const laptop = await device(me, { userAgent: FIREFOX_LINUX })
    const hers = await device(sophie, { userAgent: CHROME_MAC })

    const { exitCode, output } = await run(app, PushTest, ['1'])
    assert.equal(exitCode, 0, output)

    for (const one of [phone, laptop]) {
      const [payload] = pushedTo(one)
      assert.equal(payload.notification.title, PUSH_TEST_TEXTS.title.fallback)
      assert.equal(payload.notification.body, PUSH_TEST_TEXTS.body.fallback)
      // The app's root on the device's origin (no push.url here).
      assert.equal(payload.notification.navigate, `${ORIGIN}/`)
      // No inbox item behind it: nothing the page could take for an item id.
      assert.deepEqual(payload.notification.data, {})
    }
    assert.lengthOf(receivedBy(hers), 0)
    // One line per device: browser and platform, the host, the status.
    assert.match(output, /Chrome on macOS.*fcm\.push\.invalid.*201/)
    assert.match(output, /Firefox on Linux.*fcm\.push\.invalid.*201/)
    // Never the endpoint: it is a capability.
    for (const one of [phone, laptop]) assert.notInclude(output, new URL(one.endpoint).pathname)
    const [{ total }] = await db.from('inbox_notifications').count('* as total')
    assert.equal(Number(total), 0)
  })

  test('links to the root of push.url, keeping its path', async ({ assert }) => {
    const { app, device, pushedTo } = await open({ push: { url: 'https://app.acme.test/sub/' } })
    const phone = await device(me)
    const { exitCode } = await run(app, PushTest, ['1'])
    assert.equal(exitCode, 0)
    assert.equal(pushedTo(phone)[0].notification.navigate, 'https://app.acme.test/sub/')
  })

  test('reports a removed device and a refusal with its reason; fails when every send failed', async ({
    assert,
  }) => {
    const { app, device, db, hooks } = await open({
      answer: (path) =>
        path.includes('gone')
          ? { status: 410, body: 'push subscription has unsubscribed or expired' }
          : path.includes('slow')
            ? 'hang'
            : { status: 400, body: JSON.stringify({ reason: 'BadJwtToken' }) },
    })
    hooks.useTimeout(200)
    const gone = await device(me, {
      endpoint: 'https://fcm.push.invalid/send/gone-0001',
      userAgent: CHROME_MAC,
    })
    await device(me, {
      endpoint: 'https://fcm.push.invalid/send/bad-0001',
      userAgent: FIREFOX_LINUX,
    })
    // Made with a key the app no longer has: the sender skips it, no request.
    await device(me, {
      endpoint: 'https://fcm.push.invalid/send/old-0001',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/131.0.0.0',
      vapidPublicKey: generateVapidKeys().publicKey,
    })
    // A push service that never answers: the request fails, nothing refused it.
    await device(me, {
      endpoint: 'https://fcm.push.invalid/send/slow-0001',
      userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0.0.0 Mobile',
    })

    const { exitCode, output } = await run(app, PushTest, ['1'])
    assert.equal(exitCode, 1)
    assert.match(output, /Chrome on macOS.*410.*removed: push subscription/)
    assert.match(output, /Firefox on Linux.*400.*refused: BadJwtToken/)
    assert.match(output, /Edge on Windows.*skipped: .*another VAPID public key/)
    assert.match(output, /Chrome on Android.*failed: .*200 ms/)
    assert.notMatch(output, /skipped.*(410|400)|refused.*(another VAPID|200 ms)/)
    const left: Array<{ id: string }> = await db.from('inbox_push_subscriptions').select('id')
    assert.notInclude(
      left.map((row) => row.id),
      gone.id
    )
  })

  test('succeeds when at least one device accepted the push', async ({ assert }) => {
    const { app, device } = await open({
      answer: (path) => (path.includes('bad') ? { status: 500 } : { status: 201 }),
    })
    await device(me, { endpoint: 'https://fcm.push.invalid/send/ok-0001' })
    await device(me, { endpoint: 'https://fcm.push.invalid/send/bad-0001' })
    const { exitCode, output } = await run(app, PushTest, ['1'])
    assert.equal(exitCode, 0, output)
    assert.include(output, '500')
  })

  test('fails for an owner without a device, saying how to turn push on', async ({ assert }) => {
    const { app, device } = await open()
    await device(sophie)
    const { exitCode, output } = await run(app, PushTest, ['1'])
    assert.equal(exitCode, 1)
    assert.include(output, 'no device')
  })

  test('fails while push is off', async ({ assert }) => {
    const { app } = await setupApp({ inbox: { push: NO_KEYS } })
    apps.push(app)
    const { exitCode, output } = await run(app, PushTest, ['1'])
    assert.equal(exitCode, 1)
    assert.include(output, 'push is off because no key is set')
  })
})

test.group('commands | the test push', () => {
  test('is translated when the app has the keys, in English otherwise', ({ assert }) => {
    const english = buildTestPayload('https://app.acme.test', {})
    assert.equal(english.notification.title, PUSH_TEST_TEXTS.title.fallback)
    assert.equal(english.notification.body, PUSH_TEST_TEXTS.body.fallback)
    assert.equal(english.notification.navigate, 'https://app.acme.test/')
    assert.equal(english.web_push, 8030)
    assert.deepEqual(english.notification.data, {})

    const messages: Record<string, string> = {
      [PUSH_TEST_TEXTS.title.key]: 'Push de teste',
      [PUSH_TEST_TEXTS.body.key]: 'Os pushes chegam a este aparelho.',
    }
    const translator = {
      hasMessage: (key: string) => key in messages,
      formatMessage: (key: string) => messages[key],
      formatRawMessage: (message: string) => message,
    }
    const portuguese = buildTestPayload('https://app.acme.test/x', { translator, lang: 'pt-BR' })
    assert.equal(portuguese.notification.title, 'Push de teste')
    assert.equal(portuguese.notification.body, 'Os pushes chegam a este aparelho.')
    assert.equal(portuguese.notification.lang, 'pt-BR')
    assert.equal(portuguese.notification.navigate, 'https://app.acme.test/x/')
  })
})

import { test } from '@japa/runner'

import { generateVapidKeys } from '../../src/push/keys.js'
import { pushTopic } from '../../src/push/payload.js'
import type { NotifiableRef, PushPayload } from '../../src/types.js'
import { HOSTS, ORIGIN, pushApp, SUBJECT, type PushApp } from './push_app.js'
import { verifiedVapid } from './web_push.js'

/**
 * Sending a push to a person's devices, after the reference's
 * `REF/tests/PushSenderTest.php:52-268`, against a fake push service on
 * 127.0.0.1 that checks the VAPID header with the public key and decrypts
 * the body with each device's keys, so the bytes on the wire are proved.
 */

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const sophie: NotifiableRef = { type: 'users', id: '2', tenantId: null }

const PAYLOAD: PushPayload = {
  web_push: 8030,
  notification: {
    title: 'Invoice INV-7 paid',
    body: 'Paid by card.',
    navigate: 'https://app.acme.test/_notifications/x/open',
    tag: 'k:0123456789abcdef',
    silent: false,
    dir: 'auto',
    timestamp: 1794996000000,
    data: { id: 'x' },
  },
  mutable: true,
}

const opened: PushApp[] = []
async function open(options: Parameters<typeof pushApp>[0] = {}) {
  const made = await pushApp(options)
  opened.push(made)
  return made
}

async function rowsOf(db: PushApp['db']) {
  const rows: Array<{ id: string }> = await db.from('inbox_push_subscriptions').select('id')
  return rows.map((row) => row.id).sort()
}

test.group('web push | sender', (group) => {
  group.each.teardown(async () => {
    for (const made of opened.splice(0)) await made.close()
  })

  test('sends the push encrypted for the browser, with the headers push services require', async ({
    assert,
  }) => {
    const { manager, keys, device, receivedBy, pushedTo, fetched } = await open()
    const phone = await device(me)
    const results = await manager.push.send(me, PAYLOAD)

    assert.deepEqual(results, [
      {
        subscription: phone.id,
        status: 201,
        delivered: true,
        removed: false,
        skipped: false,
        reason: null,
      },
    ])
    const [request] = receivedBy(phone)
    assert.equal(request.method, 'POST')
    assert.equal(request.headers['content-encoding'], 'aes128gcm')
    assert.equal(request.headers['content-type'], 'application/octet-stream')
    assert.equal(request.headers.ttl, '86400')
    assert.equal(request.headers.urgency, 'normal')
    assert.equal(request.headers.topic, pushTopic(PAYLOAD.notification.tag, manager.config.push!))
    assert.match(request.headers.topic as string, /^[A-Za-z0-9_-]{1,32}$/)
    const { claims } = verifiedVapid(request.headers.authorization, keys.publicKey)
    assert.equal(claims.aud, 'https://fcm.push.invalid')
    assert.equal(claims.sub, SUBJECT)
    assert.isAtMost(claims.exp - Date.now() / 1000, 24 * 3600)
    assert.deepEqual(pushedTo(phone), [PAYLOAD])
    // The stored endpoint itself, redirects not followed, a deadline set.
    assert.equal(fetched[0].url, phone.endpoint)
    assert.oneOf(fetched[0].init.redirect, ['manual', 'error'])
    assert.instanceOf(fetched[0].init.signal, AbortSignal)
  })

  test('follows the ttl and the urgency of the config', async ({ assert }) => {
    const { manager, device, receivedBy } = await open({ push: { ttl: 60, urgency: 'high' } })
    const phone = await device(me)
    await manager.push.send(me, PAYLOAD)
    assert.equal(receivedBy(phone)[0].headers.ttl, '60')
    assert.equal(receivedBy(phone)[0].headers.urgency, 'high')
  })

  // Fails if the devices are sent one after the other: the service answers
  // the first only once the second arrived.
  test('sends to every device of the person at once, each encrypted for its own browser', async ({
    assert,
  }) => {
    let release!: () => void
    const both = new Promise<void>((resolve) => (release = resolve))
    let seen = 0
    const { manager, device, pushedTo, service } = await open({
      answer: async () => {
        if (++seen === 2) release()
        await both
        return { status: 201 }
      },
    })
    const laptop = await device(me)
    const phone = await device(me)
    const hers = await device(sophie)
    const results = await manager.push.send(me, PAYLOAD)
    assert.sameMembers(
      results.map((result) => result.subscription),
      [laptop.id, phone.id]
    )
    assert.isTrue(results.every((result) => result.delivered))
    assert.deepEqual(pushedTo(laptop), [PAYLOAD])
    assert.deepEqual(pushedTo(phone), [PAYLOAD])
    assert.deepEqual(pushedTo(hers), [])
    assert.lengthOf(service.received, 2)
  })

  test('builds the payload of each device on its own base', async ({ assert }) => {
    const { manager, device, pushedTo } = await open()
    const here = await device(me)
    const there = await device(me, { origin: 'https://other.acme.test' })
    await manager.push.send(me, (base) => ({
      ...PAYLOAD,
      notification: { ...PAYLOAD.notification, navigate: `${base}/open` },
    }))
    assert.equal(pushedTo(here)[0].notification.navigate, `${ORIGIN}/open`)
    assert.equal(pushedTo(there)[0].notification.navigate, 'https://other.acme.test/open')
  })

  // Task 2 review M5: push.url wins over the origin a request stored.
  test('prefers push.url to the stored origin, and skips a device with neither', async ({
    assert,
  }) => {
    const withUrl = await open({ push: { url: 'https://app.acme.test' } })
    const odd = await withUrl.device(me, { origin: 'https://evil.test' })
    const none = await withUrl.device(me, { origin: null })
    await withUrl.manager.push.send(me, (base) => ({
      ...PAYLOAD,
      notification: { ...PAYLOAD.notification, navigate: `${base}/open` },
    }))
    assert.equal(withUrl.pushedTo(odd)[0].notification.navigate, 'https://app.acme.test/open')
    assert.equal(withUrl.pushedTo(none)[0].notification.navigate, 'https://app.acme.test/open')

    const without = await open()
    const orphan = await without.device(me, { origin: null })
    const results = await without.manager.push.send(me, (base) => ({
      ...PAYLOAD,
      notification: { ...PAYLOAD.notification, navigate: `${base}/open` },
    }))
    assert.lengthOf(without.receivedBy(orphan), 0)
    assert.isFalse(results[0].delivered)
    assert.isFalse(results[0].removed)
    assert.isTrue(results[0].skipped)
    assert.match(results[0].reason!, /push\.url/)
    assert.deepEqual(await rowsOf(without.db), [orphan.id])
  })

  for (const status of [404, 410]) {
    test(`removes the subscription its push service answers ${status} for`, async ({ assert }) => {
      const { manager, db, device } = await open({
        answer: (path) =>
          path.includes('gone')
            ? { status, body: 'push subscription has unsubscribed or expired.' }
            : { status: 201 },
      })
      const gone = await device(me, { endpoint: 'https://fcm.push.invalid/send/gone' })
      const kept = await device(me)
      const results = await manager.push.send(me, PAYLOAD)
      assert.deepEqual(await rowsOf(db), [kept.id])
      const result = results.find((one) => one.subscription === gone.id)!
      assert.deepInclude(result, { status, removed: true, delivered: false })
      assert.equal(result.reason, 'push subscription has unsubscribed or expired.')
      assert.isTrue(results.find((one) => one.subscription === kept.id)!.delivered)
    })
  }

  test('keeps the subscription and logs any other refusal, without the endpoint or a key', async ({
    assert,
  }) => {
    const answers = [
      { status: 400, body: '{"reason":"BadRequest"}' },
      { status: 401, body: 'UnauthorizedRegistration' },
      { status: 403, body: '{"reason":"BadJwtToken"}' },
      { status: 413, body: '{"message":"Payload too large"}' },
      { status: 429, body: '{"error":{"message":"Too many"}}' },
      { status: 500, body: '' },
    ]
    for (const answer of answers) {
      const { manager, db, device, logged, logText, keys } = await open({ answer: () => answer })
      const phone = await device(me)
      const [result] = await manager.push.send(me, PAYLOAD)
      assert.deepInclude(result, { status: answer.status, delivered: false, removed: false })
      assert.deepEqual(await rowsOf(db), [phone.id])
      const warning = logged.find((entry) => entry.level === 'warn')!
      assert.deepInclude(warning.args[0] as object, {
        subscription: phone.id,
        status: answer.status,
      })
      for (const secret of [
        phone.endpoint,
        new URL(phone.endpoint).pathname,
        phone.browser.p256dh,
        phone.browser.authText,
        keys.privateKey,
      ]) {
        assert.notInclude(logText(), secret)
      }
    }
    const reasons = []
    for (const body of ['{"reason":"BadJwtToken"}', '{"message":"m"}', 'plain text']) {
      const { manager, device } = await open({ answer: () => ({ status: 403, body }) })
      await device(me)
      const [result] = await manager.push.send(me, PAYLOAD)
      reasons.push(result.reason)
    }
    assert.deepEqual(reasons, ['BadJwtToken', 'm', 'plain text'])
  })

  // The review of Task 2: never follow a push service's redirect, which
  // would reach a host outside the list.
  test('does not follow a redirect', async ({ assert }) => {
    const { manager, db, device, service } = await open({
      answer: (path) =>
        path.startsWith('/send/')
          ? { status: 307, headers: { location: '/elsewhere' } }
          : { status: 201 },
    })
    const phone = await device(me)
    const [result] = await manager.push.send(me, PAYLOAD)
    assert.lengthOf(service.received, 1)
    assert.deepInclude(result, { delivered: false, removed: false })
    assert.deepEqual(await rowsOf(db), [phone.id])
  })

  test('logs a push service that cannot be reached or does not answer, and keeps it', async ({
    assert,
  }) => {
    const down = await open()
    const phone = await down.device(me)
    down.hooks.useFetch(async () => {
      throw new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED') })
    })
    const [refused] = await down.manager.push.send(me, PAYLOAD)
    assert.deepInclude(refused, { status: null, delivered: false, removed: false, skipped: false })
    assert.match(refused.reason!, /fetch failed/)
    assert.deepEqual(await rowsOf(down.db), [phone.id])
    assert.isTrue(down.logged.some((entry) => entry.level === 'warn'))

    const slow = await open({ answer: () => 'hang' })
    const tablet = await slow.device(me)
    slow.hooks.useTimeout(200)
    const [late] = await slow.manager.push.send(me, PAYLOAD)
    assert.deepInclude(late, { status: null, delivered: false, removed: false, skipped: false })
    assert.match(late.reason!, /200 ms/)
    assert.deepEqual(await rowsOf(slow.db), [tablet.id])
  })

  // Review I1: a refusal's body is read up to a small cap, then cancelled:
  // a huge or never-ending body costs nothing beyond it.
  test('reads at most a few kilobytes of a refusal, however long the body', async ({ assert }) => {
    const chunk = 'x'.repeat(64 * 1024)
    const bodies: Record<string, (res: import('node:http').ServerResponse) => void> = {
      huge: (res) => {
        // 64 MB, written as fast as the socket takes it.
        let left = 1024
        const write = () => {
          while (left > 0) {
            left--
            if (!res.write(chunk)) return void res.once('drain', write)
          }
          res.end()
        }
        res.on('error', () => {})
        write()
      },
      endless: (res) => {
        const timer = setInterval(() => res.write(chunk), 5)
        res.on('close', () => clearInterval(timer))
        res.on('error', () => {})
      },
    }
    for (const [name, stream] of Object.entries(bodies)) {
      const { manager, device } = await open({ answer: () => ({ status: 500, stream }) })
      await device(me)
      const started = Date.now()
      const [result] = await manager.push.send(me, PAYLOAD)
      assert.isBelow(Date.now() - started, 3_000, name)
      assert.deepInclude(result, { status: 500, delivered: false, removed: false }, name)
      assert.match(result.reason!, /^x{200}$/, name)
    }
    // No body at all is a reason of its own.
    const empty = await open({ answer: () => ({ status: 502 }) })
    await empty.device(me)
    const [none] = await empty.manager.push.send(me, PAYLOAD)
    assert.equal(none.status, 502)
  })

  // Review m4: a push service quoting the token alone, not the whole URL.
  test('keeps the token of an endpoint out of the logs, even quoted on its own', async ({
    assert,
  }) => {
    const token = 'dXJ1OkFQQTkxYkhfMTIzNDU2Nzg5MGFiY2RlZg'
    const { manager, device, logText } = await open({
      answer: () => ({ status: 400, body: `{"reason":"invalid registration ${token} rejected"}` }),
    })
    await device(me, { endpoint: `https://fcm.push.invalid/fcm/send/${token}` })
    await device(me, { endpoint: `https://wns.push.invalid/w/?token=${token}` })
    const results = await manager.push.send(me, PAYLOAD)
    for (const result of results) {
      assert.notInclude(result.reason!, token)
      assert.include(result.reason!, 'invalid registration')
    }
    assert.notInclude(logText(), token)
  })

  test('removes an expired subscription without sending to it', async ({ assert }) => {
    const { manager, db, device, service } = await open()
    const old = await device(me, { expiresAt: new Date(Date.now() - 60_000) })
    const later = await device(me, { expiresAt: new Date(Date.now() + 3_600_000) })
    const results = await manager.push.send(me, PAYLOAD)
    assert.deepEqual(await rowsOf(db), [later.id])
    assert.deepInclude(
      results.find((one) => one.subscription === old.id)!,
      {
        removed: true,
        delivered: false,
        status: null,
      }
    )
    assert.lengthOf(service.received, 1)
  })

  test('skips and keeps a subscription made with another VAPID key', async ({ assert }) => {
    const { manager, db, device, service } = await open()
    const rotated = await device(me, { vapidPublicKey: generateVapidKeys().publicKey })
    const [result] = await manager.push.send(me, PAYLOAD)
    assert.lengthOf(service.received, 0)
    assert.deepInclude(result, { delivered: false, removed: false, skipped: true })
    assert.match(result.reason!, /another VAPID public key/)
    assert.deepEqual(await rowsOf(db), [rotated.id])
  })

  // Review m3: a key rotation must not stop pushes silently. One line per
  // send, naming the devices; no key in it.
  test('logs the devices made with another VAPID key once per send, with no key', async ({
    assert,
  }) => {
    const { manager, device, logged, logText, keys } = await open()
    const other = generateVapidKeys()
    const first = await device(me, { vapidPublicKey: other.publicKey })
    const second = await device(me, { vapidPublicKey: other.publicKey })
    await device(me)
    await manager.push.send(me, PAYLOAD)
    const lines = logged.filter((entry) => JSON.stringify(entry.args).includes('VAPID'))
    assert.lengthOf(lines, 1)
    assert.equal(lines[0].level, 'warn')
    assert.sameMembers((lines[0].args[0] as any).subscriptions, [first.id, second.id])
    assert.match(String(lines[0].args[1]), /subscribe again/)
    for (const secret of [other.publicKey, keys.publicKey, keys.privateKey]) {
      assert.notInclude(logText(), secret)
    }
  })

  // The stored endpoint is checked again with the subscribe route's own
  // function: a host no longer listed, or a row stored before a rule existed
  // (a port, a fragment), is never called, and kept for when it is back.
  test('skips and keeps a subscription whose endpoint the hosts no longer allow', async ({
    assert,
  }) => {
    const { manager, db, device, service, fetched } = await open({
      push: { hosts: ['fcm.push.invalid'] },
    })
    const listed = await device(me)
    const unlisted = await device(me, { endpoint: 'https://web.push.invalid/x' })
    const ported = await device(me, { endpoint: 'https://fcm.push.invalid:8443/x' })
    const fragment = await device(me, { endpoint: 'https://fcm.push.invalid/y#z' })
    const results = await manager.push.send(me, PAYLOAD)
    assert.lengthOf(service.received, 1)
    assert.deepEqual(
      fetched.map((one) => one.url),
      [listed.endpoint]
    )
    for (const skipped of [unlisted, ported, fragment]) {
      const result = results.find((one) => one.subscription === skipped.id)!
      assert.deepInclude(result, { delivered: false, removed: false, skipped: true, status: null })
      assert.isString(result.reason)
    }
    assert.sameMembers(await rowsOf(db), [listed.id, unlisted.id, ported.id, fragment.id])
    assert.notInclude(HOSTS, 'web.push.invalid')
  })

  test('one device failing never stops the others', async ({ assert }) => {
    const { manager, device, pushedTo } = await open({
      answer: (path) => (path.includes('bad') ? { status: 500 } : { status: 201 }),
    })
    const broken = await device(me, { p256dh: 'not-a-key' })
    const bad = await device(me, { endpoint: 'https://fcm.push.invalid/send/bad' })
    const good = await device(me)
    const results = await manager.push.send(me, PAYLOAD)
    assert.lengthOf(results, 3)
    assert.isFalse(results.find((one) => one.subscription === broken.id)!.delivered)
    assert.isFalse(results.find((one) => one.subscription === bad.id)!.delivered)
    assert.deepEqual(pushedTo(good), [PAYLOAD])
  })

  test('sends nothing, and answers no result, while push is off or the person has no device', async ({
    assert,
  }) => {
    const { manager, service } = await open()
    assert.deepEqual(await manager.push.send(me, PAYLOAD), [])
    assert.lengthOf(service.received, 0)
  })
})

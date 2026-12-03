import { test } from '@japa/runner'

import { defineConfig } from '../../src/define_config.js'
import { generateVapidKeys } from '../../src/push/keys.js'
import { vapidHeader } from '../../src/push/vapid.js'
import { verifiedVapid } from './web_push.js'

/**
 * VAPID (RFC 8292), after the reference's
 * `REF/tests/WebPushEncryptionTest.php:92-126`: an ES256 JWT whose `aud` is
 * the endpoint's origin, `exp` at most 24 hours ahead and `sub` the
 * configured subject, verified here with the public key alone.
 */

function pushConfig() {
  const keys = generateVapidKeys()
  const config = defineConfig({ push: { ...keys, subject: 'mailto:ops@acme.test' } })
  return { keys, push: config.push! }
}

test.group('web push | VAPID (RFC 8292)', () => {
  test('signs a token for the origin of the endpoint, which verifies with the public key', ({
    assert,
  }) => {
    const { keys, push } = pushConfig()
    const now = new Date('2026-11-18T10:00:00Z')
    const header = vapidHeader(
      'https://updates.push.services.mozilla.com/wpush/v2/gAAAAA?x=1',
      push,
      now
    )
    const { header: jose, claims, signatureLength } = verifiedVapid(header, keys.publicKey)
    assert.deepEqual(jose, { typ: 'JWT', alg: 'ES256' })
    assert.deepEqual(claims, {
      aud: 'https://updates.push.services.mozilla.com',
      exp: Math.floor(now.getTime() / 1000) + 12 * 3600,
      sub: 'mailto:ops@acme.test',
    })
    assert.isAtMost(claims.exp - now.getTime() / 1000, 24 * 3600)
    assert.equal(signatureLength, 64)
  })

  // Fails if the private key is read in a way that drops it (a spread of
  // the resolved config, where it is not enumerable): the token would not
  // verify, or signing would throw.
  test('signs with the resolved config, whose private key is not enumerable', ({ assert }) => {
    const { keys, push } = pushConfig()
    assert.notInclude(Object.keys(push), 'privateKey')
    for (const endpoint of [
      'https://fcm.googleapis.com/fcm/send/dXJ1:APA91bH',
      'https://web.push.apple.com/QGcd1sn8',
    ]) {
      const { claims } = verifiedVapid(vapidHeader(endpoint, push, new Date()), keys.publicKey)
      assert.equal(claims.aud, new URL(endpoint).origin)
    }
  })

  test('a token of another key pair does not verify', ({ assert }) => {
    const { push } = pushConfig()
    const header = vapidHeader('https://web.push.apple.com/x', push, new Date())
    const other = generateVapidKeys().publicKey
    const forged = header.replace(/k=.*$/, `k=${other}`)
    assert.throws(() => verifiedVapid(forged, other), /does not verify/)
  })

  test('refuses an endpoint that is not https, never quoting a key', ({ assert }) => {
    const { keys, push } = pushConfig()
    for (const endpoint of ['http://push.acme.test/1', 'not a url']) {
      try {
        vapidHeader(endpoint, push, new Date())
        assert.fail(`accepted ${endpoint}`)
      } catch (error: any) {
        assert.match(error.message, /https/)
        assert.notInclude(error.message, keys.privateKey)
      }
    }
  })
})

import { createECDH, sign, verify } from 'node:crypto'
import { test } from '@japa/runner'

import {
  decodeBase64Url,
  generateVapidKeys,
  isP256Point,
  vapidKeyProblem,
  vapidPrivateKey,
} from '../../src/push/keys.js'

/** A fresh pair, generated at run time: no key is ever committed. */
function pair() {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  // Node drops the scalar's leading zero bytes; a VAPID key is always 32.
  const scalar = ecdh.getPrivateKey()
  return {
    publicKey: ecdh.getPublicKey().toString('base64url'),
    privateKey: Buffer.concat([Buffer.alloc(32 - scalar.length), scalar]).toString('base64url'),
  }
}

test.group('push keys', () => {
  test('decodes URL-safe base64, also padded, spaced or in the standard alphabet', ({ assert }) => {
    const bytes = Buffer.from([0xfb, 0xff, 0xfe, 0x00, 0x01])
    const url = bytes.toString('base64url')
    assert.deepEqual(decodeBase64Url(url), bytes)
    assert.deepEqual(decodeBase64Url(`${url.slice(0, 3)} \n${url.slice(3)}==`), bytes)
    assert.deepEqual(decodeBase64Url(bytes.toString('base64')), bytes)
    for (const bad of ['not base64!', 'a', '****', '']) assert.isNull(decodeBase64Url(bad), bad)
  })

  test('tells a P-256 point of 65 bytes from anything else', ({ assert }) => {
    const point = Buffer.from(pair().publicKey, 'base64url')
    assert.isTrue(isP256Point(point))
    assert.isFalse(isP256Point(point.subarray(0, 64)))
    assert.isFalse(isP256Point(Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)])))
    const compressed = Buffer.from(point)
    compressed[0] = 2
    assert.isFalse(isP256Point(compressed))
  })

  test('accepts one pair and builds a key that signs ES256 for its public key', ({ assert }) => {
    const keys = pair()
    assert.isNull(vapidKeyProblem(keys.publicKey, keys.privateKey))
    const key = vapidPrivateKey(keys.publicKey, keys.privateKey)
    const signature = sign('sha256', Buffer.from('data'), { key, dsaEncoding: 'ieee-p1363' })
    assert.lengthOf(signature, 64)
    assert.isTrue(
      verify('sha256', Buffer.from('data'), { key, dsaEncoding: 'ieee-p1363' }, signature)
    )
  })

  // Fails if a generated scalar with a leading zero byte (1 in 256) comes out short.
  test('generates pairs it accepts, the private key always 32 bytes', ({ assert }) => {
    for (let i = 0; i < 2000; i++) {
      const keys = generateVapidKeys()
      assert.lengthOf(Buffer.from(keys.publicKey, 'base64url'), 65)
      assert.lengthOf(Buffer.from(keys.privateKey, 'base64url'), 32)
    }
    const keys = generateVapidKeys()
    assert.isNull(vapidKeyProblem(keys.publicKey, keys.privateKey))
  })

  // Fails if a broken pair gets past boot, or if a message quotes a key.
  test('names what is wrong with a pair, with the fix, never the keys', ({ assert }) => {
    const keys = pair()
    const other = pair()
    const cases: Array<[unknown, unknown, RegExp]> = [
      [undefined, keys.privateKey, /VAPID_PUBLIC_KEY/],
      [keys.publicKey, '', /VAPID_PRIVATE_KEY/],
      [keys.publicKey, 'not a key!', /VAPID_PRIVATE_KEY/],
      [keys.publicKey.slice(0, 40), keys.privateKey, /VAPID_PUBLIC_KEY/],
      [keys.publicKey, Buffer.alloc(31, 1).toString('base64url'), /VAPID_PRIVATE_KEY/],
      [keys.publicKey, Buffer.alloc(32, 0).toString('base64url'), /VAPID_PRIVATE_KEY/],
      [keys.publicKey, Buffer.alloc(32, 0xff).toString('base64url'), /VAPID_PRIVATE_KEY/],
      [
        Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url'),
        keys.privateKey,
        /not one P-256 pair/,
      ],
      [keys.publicKey, other.privateKey, /not one P-256 pair/],
    ]
    for (const [publicKey, privateKey, expected] of cases) {
      const problem = vapidKeyProblem(publicKey, privateKey)
      assert.isString(problem)
      assert.match(problem!, expected)
      assert.include(problem!, 'node ace inbox:push:vapid')
      for (const secret of [keys.publicKey, keys.privateKey, other.privateKey]) {
        assert.notInclude(problem!, secret)
      }
    }
    assert.throws(() => vapidPrivateKey(keys.publicKey, other.privateKey), /not one P-256 pair/)
  })
})

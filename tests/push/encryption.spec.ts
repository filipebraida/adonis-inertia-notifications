import { randomBytes } from 'node:crypto'
import { test } from '@japa/runner'

import { encrypt, encryptWith, MAX_PAYLOAD_LENGTH } from '../../src/push/encryption.js'
import { decryptPush, newBrowser } from './web_push.js'

/**
 * The payload encryption of web push (RFC 8291, `aes128gcm` of RFC 8188),
 * after the reference's `REF/tests/WebPushEncryptionTest.php:10-90`. The
 * first test is the example of RFC 8291 (its section 5 and appendix A):
 * with the example's salt and the application server's key pair, the
 * bytes must be the example's exactly. Those keys are the RFC's public
 * test data.
 */

const b64 = (text: string) => Buffer.from(text, 'base64url')

test.group('web push | encryption (RFC 8291)', () => {
  // Fails if any step of the key derivation, the nonce, the padding
  // delimiter or the header differs from the RFC.
  test('encrypts the example of RFC 8291 to the same message', ({ assert }) => {
    const message = encryptWith(
      Buffer.from('When I grow up, I want to be a watermelon'),
      {
        p256dh:
          'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
        auth: 'BTBZMqHH6r4Tts7J_aSIgg',
      },
      {
        privateKey: b64('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'),
        salt: b64('DGv6ra1nlYgDCS1FRnbzlw'),
      }
    )
    assert.equal(
      message.toString('base64url'),
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_' +
        'yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'
    )
  })

  test('encrypts a message that the browser decrypts with its own key pair', ({ assert }) => {
    const browser = newBrowser()
    const message = encrypt(Buffer.from('{"title":"Invoice paid"}'), {
      p256dh: browser.p256dh,
      auth: browser.authText,
    })
    const { plaintext, recordSize, keyLength } = decryptPush(message, browser.ecdh, browser.auth)
    assert.equal(recordSize, 4096)
    assert.equal(keyLength, 65)
    assert.equal(plaintext.toString('utf8'), '{"title":"Invoice paid"}\x02')
  })

  test('takes the keys as stored or as bytes', ({ assert }) => {
    const browser = newBrowser()
    const message = encrypt(Buffer.from('Hello'), {
      p256dh: browser.ecdh.getPublicKey(),
      auth: browser.auth,
    })
    assert.equal(decryptPush(message, browser.ecdh, browser.auth).plaintext.toString(), 'Hello\x02')
  })

  test('gives each message its own key pair and salt', ({ assert }) => {
    const browser = newBrowser()
    const keys = { p256dh: browser.p256dh, auth: browser.authText }
    const first = encrypt(Buffer.from('Hello'), keys)
    const second = encrypt(Buffer.from('Hello'), keys)
    assert.notDeepEqual(first.subarray(0, 16), second.subarray(0, 16))
    assert.notDeepEqual(first.subarray(21, 86), second.subarray(21, 86))
  })

  test('accepts a payload of exactly 3993 bytes, which fills one record of 4096', ({ assert }) => {
    const browser = newBrowser()
    const message = encrypt(Buffer.alloc(MAX_PAYLOAD_LENGTH, 'a'), {
      p256dh: browser.p256dh,
      auth: browser.authText,
    })
    assert.equal(MAX_PAYLOAD_LENGTH, 3993)
    assert.equal(message.length, 86 + 3993 + 1 + 16)
    assert.isAtMost(message.length - 86, 4096)
    assert.equal(decryptPush(message, browser.ecdh, browser.auth).plaintext.length, 3994)
  })

  // Fails if a payload no push service accepts, or keys no browser has, are
  // encrypted rather than refused. No message quotes a key or the secret.
  test("refuses a payload over 3993 bytes, and keys and secrets that are not a browser's", ({
    assert,
  }) => {
    const browser = newBrowser()
    const keys = { p256dh: browser.p256dh, auth: browser.authText }
    const offCurve = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)])
    const cases: Array<[() => unknown, RegExp]> = [
      [() => encrypt(Buffer.alloc(3994, 'a'), keys), /at most 3993 bytes, 3994 given/],
      [() => encrypt(Buffer.from('x'), { ...keys, auth: randomBytes(15) }), /16 bytes/],
      [
        () => encrypt(Buffer.from('x'), { ...keys, p256dh: randomBytes(33) }),
        /uncompressed P-256 point/,
      ],
      [() => encrypt(Buffer.from('x'), { ...keys, p256dh: offCurve }), /P-256 point/],
      [() => encrypt(Buffer.from('x'), { ...keys, p256dh: '' }), /P-256 point/],
    ]
    for (const [run, expected] of cases) {
      try {
        run()
        assert.fail(`accepted ${expected}`)
      } catch (error: any) {
        assert.match(error.message, expected)
        assert.notInclude(error.message, browser.p256dh)
        assert.notInclude(error.message, browser.authText)
      }
    }
  })
})

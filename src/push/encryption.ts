// Adapted from inertiaui/notifications, MIT, © Protone Media B.V.
// (`src/WebPush/PayloadEncrypter.php`), on `node:crypto` alone.
import { createCipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto'

import { decodeBase64Url, isP256Point } from './keys.js'

/** The record size the header announces: a push is one record of at most 4096 bytes. */
const RECORD_SIZE = 4096

/**
 * The longest payload every push service accepts: 4096 bytes less the
 * header (86), the padding delimiter (1) and the authentication tag (16).
 */
export const MAX_PAYLOAD_LENGTH = 3993

/** A browser's keys, as stored (URL-safe base64) or as bytes. */
export type PushKeys = { p256dh: string | Buffer; auth: string | Buffer }

/** The application server's side of one message: its private key and salt. */
export type SenderSecrets = { privateKey: Buffer; salt: Buffer }

/**
 * Encrypts a push for one browser with the `aes128gcm` content coding of
 * RFC 8291 (one record of RFC 8188), as every push service requires: a
 * new key pair and salt for each message. Throws for a payload over
 * {@link MAX_PAYLOAD_LENGTH} bytes, or keys that are not a P-256 point and
 * a 16-byte secret; no message quotes a key.
 */
export function encrypt(payload: Buffer, keys: PushKeys): Buffer {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  return encryptWith(payload, keys, { privateKey: ecdh.getPrivateKey(), salt: randomBytes(16) })
}

/**
 * {@link encrypt} with a given key pair and salt: the RFC's example is
 * checked with its own. Never reuse either for two messages.
 *
 * @internal
 */
export function encryptWith(payload: Buffer, keys: PushKeys, sender: SenderSecrets): Buffer {
  if (payload.length > MAX_PAYLOAD_LENGTH) {
    throw new RangeError(
      `The push payload must be at most ${MAX_PAYLOAD_LENGTH} bytes, ${payload.length} given`
    )
  }
  const receiver = bytesOf(keys.p256dh)
  if (receiver === null || !isP256Point(receiver)) {
    throw new TypeError("The browser's p256dh key must be an uncompressed P-256 point of 65 bytes")
  }
  const auth = bytesOf(keys.auth)
  if (auth === null || auth.length !== 16) {
    throw new TypeError("The browser's auth secret must be 16 bytes")
  }
  if (sender.salt.length !== 16) throw new TypeError('The salt must be 16 bytes')

  const ecdh = createECDH('prime256v1')
  ecdh.setPrivateKey(sender.privateKey)
  const senderKey = ecdh.getPublicKey()
  // RFC 8291 section 3.3: the shared secret and the auth secret give the
  // input keying material, with both public keys in the info.
  const shared = ecdh.computeSecret(receiver)
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), receiver, senderKey])
  const ikm = Buffer.from(hkdfSync('sha256', shared, auth, info, 32))
  // RFC 8188 section 2.2 and 2.3: the content key and the nonce, from the salt.
  const key = Buffer.from(hkdfSync('sha256', ikm, sender.salt, 'Content-Encoding: aes128gcm\0', 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, sender.salt, 'Content-Encoding: nonce\0', 12))

  // One record, the last: its padding delimiter is 0x02 and the first
  // record's sequence number is zero, so the nonce is used as derived.
  const cipher = createCipheriv('aes-128-gcm', key, nonce)
  const ciphertext = Buffer.concat([
    cipher.update(payload),
    cipher.update(Buffer.from([2])),
    cipher.final(),
  ])
  const header = Buffer.alloc(21)
  sender.salt.copy(header, 0)
  header.writeUInt32BE(RECORD_SIZE, 16)
  header[20] = senderKey.length
  return Buffer.concat([header, senderKey, ciphertext, cipher.getAuthTag()])
}

function bytesOf(value: string | Buffer): Buffer | null {
  if (Buffer.isBuffer(value)) return value
  return typeof value === 'string' ? decodeBase64Url(value) : null
}

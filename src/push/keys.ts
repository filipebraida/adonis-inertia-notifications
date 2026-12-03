// The checks follow inertiaui/notifications, MIT, © Protone Media B.V.
// (`src/WebPush/KeyPair.php`, `src/WebPush/Base64Url.php`), on `node:crypto` alone.
import { createECDH, createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto'

/** The curve of VAPID and of the browsers' `p256dh` keys (RFC 8291, RFC 8292). */
const CURVE = 'prime256v1'

/** How the problems of a pair end: the fix, never the keys. */
const FIX = 'generate a new pair with "node ace inbox:push:vapid"'

/**
 * Bytes from URL-safe base64, read loosely as browsers and `.env` files
 * write it: whitespace and `=` padding are dropped, and the standard
 * alphabet (`+`, `/`) is read too. `null` for anything else, including an
 * empty value or a length no base64 has.
 */
export function decodeBase64Url(value: string): Buffer | null {
  const text = value
    .replace(/\s+/g, '')
    .replace(/=+$/, '')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
  if (text === '' || !/^[A-Za-z0-9_-]+$/.test(text) || text.length % 4 === 1) return null
  return Buffer.from(text, 'base64url')
}

/** The x and y of an uncompressed point, as a JWK holds them. */
function jwkOf(point: Buffer) {
  return {
    kty: 'EC',
    crv: 'P-256',
    x: point.subarray(1, 33).toString('base64url'),
    y: point.subarray(33, 65).toString('base64url'),
  }
}

/** Whether the bytes are an uncompressed point of 65 bytes on P-256. */
export function isP256Point(point: Buffer): boolean {
  if (point.length !== 65 || point[0] !== 0x04) return false
  try {
    // Node refuses a point that is not on the curve.
    createPublicKey({ key: jwkOf(point), format: 'jwk' })
    return true
  } catch {
    return false
  }
}

/**
 * What is wrong with a VAPID pair, with the fix, or `null` when the keys
 * are one P-256 pair: a public point of 65 bytes and a private scalar of
 * 32 bytes whose public point it is, both as URL-safe base64. The message
 * names the environment variables, never the keys.
 */
export function vapidKeyProblem(publicKey: unknown, privateKey: unknown): string | null {
  const pub = typeof publicKey === 'string' ? decodeBase64Url(publicKey) : null
  if (pub === null || pub.length !== 65 || pub[0] !== 0x04) {
    return `Web push needs VAPID_PUBLIC_KEY ("push.publicKey"): a P-256 public key of 65 bytes as URL-safe base64; ${FIX}`
  }
  const priv = typeof privateKey === 'string' ? decodeBase64Url(privateKey) : null
  if (priv === null || priv.length !== 32) {
    return `Web push needs VAPID_PRIVATE_KEY ("push.privateKey"): a P-256 private key of 32 bytes as URL-safe base64; ${FIX}`
  }
  const ecdh = createECDH(CURVE)
  try {
    // Refuses zero and any scalar not below the order of the curve.
    ecdh.setPrivateKey(priv)
  } catch {
    return `VAPID_PRIVATE_KEY ("push.privateKey") is not a valid P-256 private key; ${FIX}`
  }
  if (!ecdh.getPublicKey().equals(pub)) {
    return `VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not one P-256 pair; ${FIX}`
  }
  return null
}

/**
 * The private key that signs the VAPID tokens (ES256), from a pair
 * `vapidKeyProblem` accepts; throws its message otherwise.
 */
export function vapidPrivateKey(publicKey: string, privateKey: string): KeyObject {
  const problem = vapidKeyProblem(publicKey, privateKey)
  if (problem !== null) throw new Error(problem)
  const pub = decodeBase64Url(publicKey)!
  const priv = decodeBase64Url(privateKey)!
  return createPrivateKey({
    key: { ...jwkOf(pub), d: priv.toString('base64url') },
    format: 'jwk',
  })
}

/** A new VAPID pair, as URL-safe base64 without padding. */
export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  const ecdh = createECDH(CURVE)
  ecdh.generateKeys()
  // Node drops the leading zero bytes of the scalar (1 in 256 keys): padded back to 32.
  const scalar = ecdh.getPrivateKey()
  const privateKey = Buffer.concat([Buffer.alloc(32 - scalar.length), scalar])
  return {
    publicKey: ecdh.getPublicKey().toString('base64url'),
    privateKey: privateKey.toString('base64url'),
  }
}

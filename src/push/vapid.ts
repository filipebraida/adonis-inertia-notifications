// Adapted from inertiaui/notifications, MIT, © Protone Media B.V.
// (`src/WebPush/Vapid.php`), on `node:crypto` alone.
import { createSign, type KeyObject } from 'node:crypto'

import type { ResolvedInboxPush } from '../types.js'
import { decodeBase64Url, vapidPrivateKey } from './keys.js'

/** How long a token is valid: RFC 8292 allows at most 24 hours. */
const LIFETIME_SECONDS = 12 * 60 * 60

/** The signing key of each resolved push config, imported once. */
const signingKeys = new WeakMap<ResolvedInboxPush, KeyObject>()

/**
 * The `Authorization` header of a push to `endpoint` (RFC 8292):
 * `vapid t=<JWT>, k=<public key>`. The token is an ES256 JWT (its
 * signature in the IEEE P1363 form, 64 bytes) whose `aud` is the
 * endpoint's origin, `exp` 12 hours after `now` and `sub` the configured
 * subject. The private key is read from `push` itself (not enumerable:
 * never from a copy). Throws for an endpoint that is not an `https` URL;
 * no message quotes a key.
 */
export function vapidHeader(endpoint: string, push: ResolvedInboxPush, now: Date): string {
  const url = URL.canParse(endpoint) ? new URL(endpoint) : null
  if (url === null || url.protocol !== 'https:') {
    throw new TypeError('A push endpoint must be an https:// URL')
  }
  const head = base64Json({ typ: 'JWT', alg: 'ES256' })
  const claims = base64Json({
    aud: url.origin,
    exp: Math.floor(now.getTime() / 1000) + LIFETIME_SECONDS,
    sub: push.subject,
  })
  const input = `${head}.${claims}`
  const signature = createSign('SHA256')
    .update(input)
    .sign({ key: signingKey(push), dsaEncoding: 'ieee-p1363' })
  // The key as URL-safe base64 without padding, however the config wrote it.
  const publicKey = decodeBase64Url(push.publicKey)!.toString('base64url')
  return `vapid t=${input}.${signature.toString('base64url')}, k=${publicKey}`
}

function signingKey(push: ResolvedInboxPush): KeyObject {
  let key = signingKeys.get(push)
  if (!key) {
    key = vapidPrivateKey(push.publicKey, push.privateKey)
    signingKeys.set(push, key)
  }
  return key
}

function base64Json(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

import type { InboxDigest } from '../types.js'

/**
 * Where a digest's message carries its digest: what
 * `InboxDigestNotification` (and an app's subclass) builds for a channel
 * holds it under this registered symbol, not enumerable, so the testing
 * helpers of `./testing` tell a digest (and its owner) among the sends a
 * `TestChannel` recorded. A mail channel never reads it.
 *
 * @internal
 */
export const DIGEST_OF: unique symbol = Symbol.for('adonis-inertia-notifications.digest')

/** `message` with its digest attached, when it is an object (a primitive is left as is). */
export function markDigest<T>(message: T, digest: InboxDigest): T {
  if ((typeof message === 'object' && message !== null) || typeof message === 'function') {
    try {
      Object.defineProperty(message, DIGEST_OF, { value: digest, configurable: true })
    } catch {
      // A frozen message stays unmarked: only the testing helpers miss it.
    }
  }
  return message
}

/** The digest a message carries, or `undefined`. */
export function digestOf(message: unknown): InboxDigest | undefined {
  if ((typeof message !== 'object' || message === null) && typeof message !== 'function') {
    return undefined
  }
  return (message as Record<symbol, InboxDigest | undefined>)[DIGEST_OF]
}

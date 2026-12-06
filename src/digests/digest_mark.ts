import type { InboxDigest } from '../types.js'

/** Where a digest's message carries its digest, under a registered symbol, not enumerable. The testing helpers read it. @internal */
export const DIGEST_OF: unique symbol = Symbol.for('adonis-inertia-notifications.digest')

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

export function digestOf(message: unknown): InboxDigest | undefined {
  if ((typeof message !== 'object' || message === null) && typeof message !== 'function') {
    return undefined
  }
  return (message as Record<symbol, InboxDigest | undefined>)[DIGEST_OF]
}

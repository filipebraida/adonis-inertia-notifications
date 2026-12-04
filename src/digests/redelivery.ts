// Adapted from inertiaui/notifications (src/InboxMessage.php `unlessReadWithin`,
// src/Listeners/ApplyDeliveryRules.php), MIT, © Protone Media B.V.
import { AsyncLocalStorage } from 'node:async_hooks'
import { isDeepStrictEqual } from 'node:util'

/**
 * The send of a class again once its `unlessReadWithin()` wait ended
 * (Task 8 of Stage 6): inside it, `withInboxRules()` applies no rule and
 * holds nothing for the first instance of `notification` (the class sent
 * again), so it goes out through the one channel the sender names, as it
 * was decided when it was first sent. Any other send made inside it (by
 * that class's builder, or a listener) keeps its rules (Task 8 review m-5).
 */
export const redeliveryScope = new AsyncLocalStorage<{
  sendId: string
  notification: unknown
  used?: boolean
  /** The class's own `shouldSend()` refused the send again (Task 8 review m-7). */
  refused?: boolean
  /**
   * Facteur went past `shouldSend()` (the mixin's `afterSend()` ran, final
   * review Minor 2): a send again that ran no channel was not refused.
   */
  reached?: boolean
}>()

/** What a `redeliver` item keeps: the class's name, its params and the send's tenant. */
export type RedeliveryData = { notification: string; params: unknown; tenantId: unknown }

/**
 * Whether `params` come back the same from JSON (the item stores them as
 * JSON): a `Date`, a `Map`, a class instance, `undefined` inside an
 * object or a `BigInt` do not. `undefined` itself counts as no params.
 */
export function survivesJson(params: unknown): boolean {
  if (params === undefined) return true
  try {
    const text = JSON.stringify(params)
    if (text === undefined) return false
    return isDeepStrictEqual(params, JSON.parse(text))
  } catch {
    return false
  }
}

/**
 * Why the class of a send cannot wait for `unlessReadWithin()` on a
 * Facteur channel, as the logger says it (identifiers only: the class's
 * name, never its params), or `null` when it can: its `options.name` must
 * be a key of `digests.redeliver`, and its params must survive JSON.
 */
export function redeliveryProblem(
  name: unknown,
  params: unknown,
  registry: Record<string, unknown>
): string | null {
  if (typeof name !== 'string' || name === '') {
    return 'the class has no "options.name" to find it again by; give it one and list it in "digests.redeliver"'
  }
  if (!Object.hasOwn(registry, name)) {
    return `add it to "digests.redeliver" under its name: { "${name}": () => import(...) }`
  }
  if (!survivesJson(params)) {
    return 'its params do not survive JSON (a Date, a Map, a class instance, undefined in an object): pass plain JSON values'
  }
  return null
}

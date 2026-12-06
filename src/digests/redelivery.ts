// Adapted from inertiaui/notifications (src/InboxMessage.php `unlessReadWithin`,
// src/Listeners/ApplyDeliveryRules.php), MIT, © Protone Media B.V.
import { AsyncLocalStorage } from 'node:async_hooks'
import { isDeepStrictEqual } from 'node:util'

/** Set while a class is sent again after its `unlessReadWithin()` wait: `withInboxRules()` applies no rule and holds nothing for the first instance of `notification`, so it goes out through the one channel the sender names. Other sends made inside keep their rules. */
export const redeliveryScope = new AsyncLocalStorage<{
  sendId: string
  notification: unknown
  used?: boolean
  refused?: boolean
  /** Facteur went past `shouldSend()`, so a send that ran no channel was not refused. */
  reached?: boolean
}>()

export type RedeliveryData = { notification: string; params: unknown; tenantId: unknown }

/** Whether `params` come back the same from JSON: a `Date`, a `Map`, a class instance, `undefined` inside an object or a `BigInt` do not. */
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

/** Why the class of a send cannot wait for `unlessReadWithin()`, or `null` when it can: its `options.name` must be a key of `digests.redeliver`, and its params must survive JSON. Names identifiers only, never params. */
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

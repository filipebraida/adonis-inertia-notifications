/*
 * The per-category throttle, after the reference's `countAgainstThrottle`
 * (`src/Concerns/RecordsNotifications.php` of inertiaui/notifications),
 * counted with `@adonisjs/limiter` instead of Laravel's `RateLimiter`.
 *
 * Nothing here imports `@adonisjs/limiter`: it is an optional peer, which
 * the provider resolves from the container only when `throttle` is
 * configured. The types below are the part of its API the throttle uses.
 */
import { createHash } from 'node:crypto'

import type { NotifiableRef, ResolvedInboxConfig } from '../types.js'

/** What the throttle reads of `@adonisjs/limiter`'s `LimiterResponse`. */
export type LimiterResponseLike = { consumed: number }

/** The options `LimiterManager.use()` takes: `requests` every `duration` seconds. */
export type LimiterOptionsLike = { requests: number; duration: number }

/**
 * The part of `@adonisjs/limiter`'s `LimiterManager` (the `limiter.manager`
 * binding) the throttle uses. `increment` counts one more request and,
 * unlike `consume`, never throws over the limit.
 */
export type LimiterManagerLike = {
  use(
    storeOrOptions: string | LimiterOptionsLike,
    options?: LimiterOptionsLike
  ): { increment(key: string): Promise<LimiterResponseLike> }
  config?: { stores?: Record<string, unknown> }
}

export type InboxThrottle = {
  /**
   * Counts one stored delivery of `category` for the target and tells
   * whether it is over the category's limit. A category without a rule (or
   * no category) is not counted: `false` without asking the limiter.
   */
  hit(target: NotifiableRef, category: string | null): Promise<boolean>
}

/**
 * Up to this length the key is the readable one. The limiter's database
 * store keeps keys in a `VARCHAR(255)` with its own prefix, and the owner
 * and category columns alone can reach 555 characters.
 */
const MAX_READABLE_KEY = 200

/**
 * The limiter key of an owner's category: `inbox:<type>:<id>:<tenant>:<category>`
 * (the tenant is empty without one). A key longer than
 * {@link MAX_READABLE_KEY}, or with a part that holds a colon, is
 * `inbox:h:<sha256>` instead, of the parts length-prefixed: a colon would
 * let two owners join to the same key ("a:b" + "c" and "a" + "b:c"), and a
 * readable key always has four parts after `inbox`, a hashed one two, so
 * the two forms never meet.
 */
export function throttleKey(target: NotifiableRef, category: string): string {
  const parts = [target.type, target.id, target.tenantId ?? '', category]
  const readable = `inbox:${parts.join(':')}`
  if (readable.length <= MAX_READABLE_KEY && parts.every((part) => !part.includes(':'))) {
    return readable
  }
  const input = parts.map((part) => `${part.length}:${part}`).join('|')
  return `inbox:h:${createHash('sha256').update(input).digest('hex')}`
}

/**
 * The throttle of the configured categories, counted in `limiter`: one
 * limiter per rule (`{ requests: limit, duration: seconds }`, cached by the
 * limiter manager), in `throttleStore` or the limiter's default store. A
 * delivery is over the limit when it is past the `limit`th of its window.
 */
export function createThrottle(
  limiter: LimiterManagerLike,
  config: Pick<ResolvedInboxConfig, 'throttle' | 'throttleStore'>
): InboxThrottle {
  return {
    async hit(target, category) {
      if (category === null || !Object.hasOwn(config.throttle, category)) return false
      const rule = config.throttle[category]
      const options = { requests: rule.limit, duration: rule.seconds }
      const store = config.throttleStore
      const counter = store ? limiter.use(store, options) : limiter.use(options)
      const { consumed } = await counter.increment(throttleKey(target, category))
      return consumed > rule.limit
    },
  }
}

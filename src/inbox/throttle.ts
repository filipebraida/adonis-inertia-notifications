/*
 * The per-category throttle, counted with `@adonisjs/limiter`. That package
 * is an optional peer and is not imported here; the types below are the
 * part of its API the throttle uses.
 */
import { createHash } from 'node:crypto'

import type { NotifiableRef, ResolvedInboxConfig } from '../types.js'

/** What the throttle reads of `@adonisjs/limiter`'s `LimiterResponse`. */
export type LimiterResponseLike = { consumed: number }

/** The options `LimiterManager.use()` takes: `requests` every `duration` seconds. */
export type LimiterOptionsLike = { requests: number; duration: number }

/**
 * The part of `@adonisjs/limiter`'s `LimiterManager` the throttle uses.
 * `increment` never throws over the limit, unlike `consume`.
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
   * whether it is over the limit. A category without a rule is not counted.
   */
  hit(target: NotifiableRef, category: string | null): Promise<boolean>
}

/** Longest readable key: the limiter's database store keeps keys in a `VARCHAR(255)` with its own prefix. */
const MAX_READABLE_KEY = 200

/**
 * The limiter key of an owner's category: `inbox:<type>:<id>:<tenant>:<category>`.
 * A key longer than {@link MAX_READABLE_KEY}, or with a part that holds a
 * colon, becomes `inbox:h:<sha256>` of the length-prefixed parts, so two
 * owners can never join to the same key ("a:b" + "c" and "a" + "b:c").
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
 * The throttle of the configured categories, counted in `limiter` (in
 * `throttleStore` or the default store). A delivery is over the limit when
 * it is past the `limit`th of its window.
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

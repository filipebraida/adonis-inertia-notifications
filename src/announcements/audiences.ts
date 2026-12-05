// Adapted from inertiaui/notifications (src/Announcement.php, `audience`, `includes` and the
// guards of an audience; src/Models/InboxAnnouncement.php, `audiencesOf`), MIT, © Protone Media B.V.
import type { Logger } from '@adonisjs/core/logger'

import { E_INBOX_INVALID_MESSAGE, E_INBOX_UNKNOWN_AUDIENCE } from '../errors.js'
import type { InboxAudience, NotifiableRef } from '../types.js'

/** The width of the `audience` column in the migration stub. */
export const MAX_AUDIENCE_LENGTH = 255

/**
 * Who an announcement is for: a name of `announcements.audiences`, alone
 * or with its parameters (`['role', 'admin', 'owner']`); `null` (or
 * absent) for everyone. A string is always a name: `'role:admin'` names
 * no audience.
 */
export type AnnouncementAudience = string | readonly [name: string, ...params: string[]] | null

/**
 * The stored form of an audience, `name` or `name:p1,p2`, after checking
 * it as `REF/src/Announcement.php:263-281,351-382` does: an unknown name
 * throws `E_INBOX_UNKNOWN_AUDIENCE` (looked up with `Object.hasOwn`, so
 * `constructor` is unknown too), a parameter that is not a string or has
 * a `,`, or a result longer than the column, `E_INBOX_INVALID_MESSAGE`.
 * Names come from the config, which already refuses `:` and `,` in them.
 * `null` for everyone. `known` is the config's audiences; without it only
 * the format is checked.
 */
export function formatAudience(
  audience: AnnouncementAudience | undefined,
  known?: Record<string, InboxAudience>
): string | null {
  if (audience === null || audience === undefined) return null
  const [name, ...params] = (typeof audience === 'string' ? [audience] : audience) as unknown[]
  if (typeof name !== 'string') {
    throw new E_INBOX_INVALID_MESSAGE(['announcement audience: the name must be a string'])
  }
  if (known !== undefined && !Object.hasOwn(known, name)) {
    throw new E_INBOX_UNKNOWN_AUDIENCE([name])
  }
  for (const param of params) {
    if (typeof param !== 'string') {
      throw new E_INBOX_INVALID_MESSAGE([
        `announcement audience "${name}": each parameter must be a string`,
      ])
    }
    if (param.includes(',')) {
      throw new E_INBOX_INVALID_MESSAGE([
        `announcement audience "${name}": a parameter must not contain ","`,
      ])
    }
  }
  const stored = params.length === 0 ? name : `${name}:${params.join(',')}`
  if ([...stored].length > MAX_AUDIENCE_LENGTH) {
    throw new E_INBOX_INVALID_MESSAGE([
      `announcement audience "${name}": with its parameters it is ${[...stored].length} characters; the column stores at most ${MAX_AUDIENCE_LENGTH}`,
    ])
  }
  return stored
}

/** A stored audience read back: `role:admin,owner` is `role` with `['admin', 'owner']`. */
export function parseAudience(stored: string): { name: string; params: string[] } {
  const colon = stored.indexOf(':')
  if (colon === -1) return { name: stored, params: [] }
  return { name: stored.slice(0, colon), params: stored.slice(colon + 1).split(',') }
}

type WarnLogger = Pick<Logger, 'warn'>

/** How many (audience, failure) pairs a manager remembers having logged. */
export const AUDIENCE_WARNINGS_KEPT = 1000

/** How long (ms, by the manager's clock) a logged key stays quiet: one hour. */
export const ONCE_LOG_TTL = 60 * 60_000

/**
 * What was logged already, so a broken audience, which fails again on every
 * read of every person (and on every realtime count), is logged once an
 * hour for each way it fails rather than once per read: a key is forgotten
 * `ONCE_LOG_TTL` after it was logged, by `now` (the manager's clock), so a
 * predicate broken for good keeps showing in the logs. Bounded: once
 * `limit` keys are kept, the next new one clears them (a long-lived
 * process never grows it; the worst is one more line per key then).
 */
export class OnceLog {
  #seen = new Map<string, number>()

  constructor(
    readonly limit: number = AUDIENCE_WARNINGS_KEPT,
    readonly now: () => number = Date.now
  ) {}

  /** How many keys are kept now. */
  get size(): number {
    return this.#seen.size
  }

  /** Whether `key` is new, or was logged an hour ago or more (then it is kept, and the caller logs it). */
  first(key: string): boolean {
    const at = this.now()
    const logged = this.#seen.get(key)
    if (logged !== undefined && at - logged < ONCE_LOG_TTL) return false
    if (logged === undefined && this.#seen.size >= this.limit) this.#seen.clear()
    this.#seen.set(key, at)
    return true
  }
}

/** How an audience failed, part of what the once-log keys it by. */
type AudienceFailure = 'missing' | 'threw' | 'timedOut' | 'answered'

/**
 * How many predicates one read runs at the same time: the distinct
 * audiences are unbounded (`['team', id]`), and each call may be a query
 * of the app (Final review A, I-1).
 */
export const AUDIENCE_CONCURRENCY = 8

/** The default of `announcements.audienceTimeout`, in ms. */
export const DEFAULT_AUDIENCE_TIMEOUT = 1000

const TIMED_OUT = Symbol('timed out')

/**
 * Logs with identifiers only (never the parameters), once per name and
 * failure when given a once-log; a logger that throws is swallowed.
 */
function warn(
  logger: WarnLogger | undefined,
  once: OnceLog | undefined,
  failure: AudienceFailure,
  fields: { audience: string; owner: object },
  text: string
) {
  if (once && !once.first(`${failure}\u0000${fields.audience}`)) return
  try {
    logger?.warn(fields, text)
  } catch {
    // The read goes on: the audience stays hidden.
  }
}

/**
 * The stored audiences (each once) that include `owner`, by calling each
 * one's predicate of the config once, `AUDIENCE_CONCURRENCY` at a time,
 * all of them within `timeout` ms together (Final re-review m-1): once it
 * passed, a call still running is no longer waited for and no call is
 * started, so a hanging predicate never has more than
 * `AUDIENCE_CONCURRENCY` calls running and a read never waits longer.
 * Fails closed (decision 2): an audience whose name is no longer in the
 * config, whose predicate throws, has not answered (or not started) when
 * `timeout` passed (a late answer is dropped), or answers anything but
 * `true` or `false` (`'true'`, `1`, `undefined`) does not include the
 * owner, and is logged as a `warn` with the audience's name and the owner
 * only, never its parameters: once an hour per name and way of failing
 * with `once` (the manager's), else on every call. The audiences that
 * threw or did not answer in time go to `failed` when given: not a "no",
 * only no answer (Final re-review m-5).
 */
export async function evaluateAudiences(
  stored: string[],
  audiences: Record<string, InboxAudience>,
  owner: NotifiableRef,
  logger?: WarnLogger,
  once?: OnceLog,
  options: { timeout?: number; failed?: string[] } = {}
): Promise<string[]> {
  const timeout = options.timeout ?? DEFAULT_AUDIENCE_TIMEOUT
  const who = { type: owner.type, id: owner.id, tenantId: owner.tenantId ?? null }
  // One bound for every call of this evaluation.
  let expired = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const bound = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => {
      expired = true
      resolve(TIMED_OUT)
    }, timeout)
  })
  const check = async (audience: string): Promise<string | null> => {
    const { name, params } = parseAudience(audience)
    if (!Object.hasOwn(audiences, name) || typeof audiences[name] !== 'function') {
      warn(
        logger,
        once,
        'missing',
        { audience: name, owner: who },
        'adonis-inertia-notifications: an announcement audience is not in "announcements.audiences" any more; its announcements are hidden'
      )
      return null
    }
    let included: unknown = TIMED_OUT
    try {
      // Called inside the promise, so a predicate that throws at once
      // rejects it like one that rejects; not called once the bound passed.
      if (!expired) {
        included = await Promise.race([
          new Promise<unknown>((resolve) => resolve(audiences[name](who, ...params))),
          bound,
        ])
      }
    } catch {
      options.failed?.push(audience)
      warn(
        logger,
        once,
        'threw',
        { audience: name, owner: who },
        'adonis-inertia-notifications: an announcement audience threw; its announcements are hidden from this owner'
      )
      return null
    }
    if (included === TIMED_OUT) {
      options.failed?.push(audience)
      warn(
        logger,
        once,
        'timedOut',
        { audience: name, owner: who },
        `adonis-inertia-notifications: an announcement audience did not answer within "announcements.audienceTimeout" (${timeout} ms); its announcements are hidden from this owner`
      )
      return null
    }
    if (included === true) return audience
    if (included !== false) {
      warn(
        logger,
        once,
        'answered',
        { audience: name, owner: who },
        'adonis-inertia-notifications: an announcement audience answered something else than a boolean; its announcements are hidden from this owner'
      )
    }
    return null
  }
  // By name, whatever order the database listed them in: past the read's
  // budget the same tail is hidden on every read (Final re-review 2, m-3).
  const queue = [...new Set(stored)].sort()
  const results: Array<string | null> = new Array(queue.length).fill(null)
  let next = 0
  const worker = async () => {
    while (next < queue.length) {
      const index = next++
      results[index] = await check(queue[index])
    }
  }
  try {
    await Promise.all(
      Array.from({ length: Math.min(AUDIENCE_CONCURRENCY, queue.length) }, () => worker())
    )
  } finally {
    clearTimeout(timer)
  }
  return results.filter((audience): audience is string => audience !== null)
}

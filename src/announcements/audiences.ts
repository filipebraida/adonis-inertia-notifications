// Adapted from inertiaui/notifications (src/Announcement.php, `audience`, `includes` and the
// guards of an audience; src/Models/InboxAnnouncement.php, `audiencesOf`), MIT, © Protone Media
// B.V.
import type { Logger } from '@adonisjs/core/logger'

import { E_INBOX_INVALID_MESSAGE, E_INBOX_UNKNOWN_AUDIENCE } from '../errors.js'
import type { InboxAudience, NotifiableRef } from '../types.js'

export const MAX_AUDIENCE_LENGTH = 255

/** Who an announcement is for: a name of `announcements.audiences`, alone or with parameters (`['role', 'admin', 'owner']`); `null` or absent for everyone. A string is always a name: `'role:admin'` names no audience. */
export type AnnouncementAudience = string | readonly [name: string, ...params: string[]] | null

/** The stored form of an audience, `name` or `name:p1,p2`, after checking it. An unknown name throws `E_INBOX_UNKNOWN_AUDIENCE`; a parameter that is not a string or has a `,`, or a result longer than the column, `E_INBOX_INVALID_MESSAGE`. `null` for everyone. Without `known` only the format is checked. */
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

export function parseAudience(stored: string): { name: string; params: string[] } {
  const colon = stored.indexOf(':')
  if (colon === -1) return { name: stored, params: [] }
  return { name: stored.slice(0, colon), params: stored.slice(colon + 1).split(',') }
}

type WarnLogger = Pick<Logger, 'warn'>

export const AUDIENCE_WARNINGS_KEPT = 1000

export const ONCE_LOG_TTL = 60 * 60_000

/** What was logged already, so a broken audience, which fails on every read of every person, is logged once an hour per way of failing. Bounded: past `limit` keys the next new one clears them. */
export class OnceLog {
  #seen = new Map<string, number>()

  constructor(
    readonly limit: number = AUDIENCE_WARNINGS_KEPT,
    readonly now: () => number = Date.now
  ) {}

  get size(): number {
    return this.#seen.size
  }

  first(key: string): boolean {
    const at = this.now()
    const logged = this.#seen.get(key)
    if (logged !== undefined && at - logged < ONCE_LOG_TTL) return false
    if (logged === undefined && this.#seen.size >= this.limit) this.#seen.clear()
    this.#seen.set(key, at)
    return true
  }
}

type AudienceFailure = 'missing' | 'threw' | 'timedOut' | 'answered'

/** How many predicates one read runs at once: audiences are unbounded (`['team', id]`) and each call may be a query. */
export const AUDIENCE_CONCURRENCY = 8

export const DEFAULT_AUDIENCE_TIMEOUT = 1000

const TIMED_OUT = Symbol('timed out')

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
 * The stored audiences that include `owner`, calling each predicate once, `AUDIENCE_CONCURRENCY` at
 * a time, all within `timeout` ms: after that no call is started or waited for.
 *
 * Fails closed: an audience that is no longer in the config, throws, answers late, or answers
 * anything but `true` or `false` does not include the owner, and is logged as a `warn` with names
 * only, never parameters. Those that threw or timed out go to `failed` when given: not a "no", only
 * no answer.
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
      // Called inside the promise, so a predicate that throws at once rejects like one that
      // rejects.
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
  // Sorted by name: past the read's budget the same tail is hidden on every read.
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

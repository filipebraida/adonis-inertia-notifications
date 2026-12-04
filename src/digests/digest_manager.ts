// Adapted from inertiaui/notifications (src/Digest.php, src/Console/SendDigestsCommand.php), MIT,
// © Protone Media B.V.: the sender, its checks and its grouping cite `Digest.php` in their comments.
import type { Logger } from '@adonisjs/core/logger'
import type { EmitterService } from '@adonisjs/core/types'
import type { Database } from '@adonisjs/lucid/database'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import { v7 } from 'uuid'

import type { Translator } from '../i18n.js'
import { sanitizeUrl } from '../http/safe_url.js'
import type { HeldLink } from '../inbox/inbox_manager.js'
import { builderOf, RULES_CLASS } from '../inbox/internal.js'
import { PUSH_CHANNEL } from '../define_config.js'
import {
  isDeadlock,
  ownerScope,
  parseSqlDateTime,
  pruneCutoff,
  sqlDateTime,
} from '../inbox/inbox_query.js'
import type { InboxNotification } from '../inbox/models/inbox_notification.js'
import {
  preferenceCategory,
  undecided,
  verdict,
  type StoredPreferences,
} from '../inbox/preferences.js'
import type {
  InboxDigestLink,
  InboxDigestNotificationClass,
  InboxDigestRun,
  InboxDigestSent,
  InboxHeldItem,
  NotifiableRef,
  PushJob,
  ResolvedInboxConfig,
  ResolvedInboxDigests,
} from '../types.js'
import type { InboxData } from '../wire.js'
import {
  digestAtOf,
  errorIds,
  heldFrequency,
  sendAtOf,
  silencedAt,
  whoOf,
  type QuietNow,
} from './hold.js'
import { InboxDigestNotification, markingDigestClass } from './inbox_digest_notification.js'
import { redeliveryScope, type RedeliveryData } from './redelivery.js'
import { buildDigest, type DigestSource } from './render.js'
import type { ZoneMath } from './zone_math.js'

/** For the package's tests: the seams of one `sendDue()` run. */
export const DIGEST_TEST_HOOKS: unique symbol = Symbol('digestTestHooks')

/** How many times the claim (or a reschedule) runs again after a deadlock (MySQL's range update). */
const CLAIM_ATTEMPTS = 5

/**
 * How many batches of `digests.batch` owners one `sendDue()` call sends at
 * most, while due owners remain (Task 6 review m-2): 1000 owners a call
 * by default, so a sender run every minute drains up to 60 000 owners an
 * hour, and each sender run alongside adds as much (a run that lost the
 * owners it read takes the next ones). An explicit `limit` caps the
 * owners of the call instead.
 */
export const BATCHES_PER_CALL = 10

/** The longest wait between two tries of a digest that failed, in minutes. */
const RETRY_CAP_MINUTES = 60

/**
 * The wait before the `attempt`th try after a failure (1, 2, 4… minutes,
 * at most an hour): an owner that keeps failing is not claimed first on
 * every run, so it never takes the whole batch from the others (Task 6
 * review I-2).
 */
export function retryDelayMs(attempt: number): number {
  const minutes = Math.min(2 ** Math.max(0, attempt - 1), RETRY_CAP_MINUTES)
  return minutes * 60_000
}

/**
 * Whether try number `tries` (the first is 1) is one to warn about when a
 * send keeps running no channel (final review Minor 11): the first, then
 * the one that ends each day of waiting, so an owner who can never be
 * mailed warns once a day, not hourly until `prune()`.
 */
export function warnsOnTry(tries: number): boolean {
  if (tries <= 1) return true
  const day = 24 * 60 * 60_000
  let waited = 0
  for (let attempt = 1; attempt < tries; attempt++) waited += retryDelayMs(attempt)
  return Math.floor((waited + retryDelayMs(tries)) / day) > Math.floor(waited / day)
}

/** How many failed tries add up to `days` of waiting: `prune()` forgets an item past them. */
export function attemptsWithin(days: number): number {
  const total = days * 24 * 60 * 60_000
  let waited = 0
  let attempts = 0
  while (waited < total) waited += retryDelayMs(++attempts)
  return Math.max(1, attempts)
}

/** Ids per `UPDATE … WHERE id IN (…)` of a reschedule. */
const MOVE_CHUNK = 500

/**
 * What changed that held items depend on (`reschedule()`): the
 * categories whose frequency changed in the target's tenant, the person's
 * zone, and their pause or hours. @internal
 */
export type HeldChange = { categories: string[]; timezone: boolean; quiet: boolean }

/** What the sender needs of the inbox manager: its reads, its clock and its hooks. @internal */
export type DigestHost = {
  now(): number
  zoneMath(): ZoneMath | null
  /** The settings of the person's `('*', '*')` row of tenant `''`, read locked when `lock` (outside SQLite). */
  personSettings(
    client: QueryClientContract,
    owner: NotifiableRef,
    lock?: boolean
  ): Promise<Record<string, unknown>>
  /** Inserts the person's `('*', '*')` row of tenant `''` when missing (no choice, no settings). */
  ensurePersonRow(client: QueryClientContract, owner: NotifiableRef): Promise<void>
  /** The pause running at `now` and the hours the person turned on. */
  quietOf(settings: Record<string, unknown>, now: number): QuietNow
  /** The person's zone (the app's hook, logged when it throws, else saved, else the default). */
  zoneOf(owner: NotifiableRef, settings: Record<string, unknown>): Promise<string>
  /** The owner's preference rows in its tenant, with the person's row. */
  storedPreferences(client: QueryClientContract, owner: NotifiableRef): Promise<StoredPreferences>
  linkHeld(
    owner: NotifiableRef,
    links: Array<{ sendId: string; key: string | null; group: string | null }>,
    client: QueryClientContract
  ): Promise<Map<string, HeldLink>>
  mutedGroups(
    client: QueryClientContract,
    owner: NotifiableRef,
    groups: string[]
  ): Promise<Set<string>>
  /** The person's locale (the config's hook, logged when it throws), `undefined` for the default. */
  localeOf(owner: { type: string; id: string }): Promise<string | undefined>
  /**
   * Sends a held push as `inbox.push.deliver(job)` does (the row read
   * again: read, archived or removed pushes nothing), but throws when that
   * fails, so the item is tried again later. Nothing while push is off.
   * `held`: the row's quiet flags are skipped (Task 12 review M-3): they
   * tell of the row's newest arrival, and this push's own was not quiet.
   */
  deliverPush(job: PushJob, held?: boolean): Promise<void>
}

/** The part of Facteur the sender uses. */
type FacteurLike = {
  notification(notification: unknown): {
    params(params: unknown): any
  }
}

/** One send's result, as Facteur answers it. */
type SendResult = {
  success?: number
  failed?: number
  results?: Array<{ channel: string; status: string; error?: unknown }>
}

/** A translator in a locale, and that locale's tag. */
type Translation = { translator: Translator; lang: string | null }

/** One held item as the sender reads it back. */
type HeldItem = {
  id: number
  owner: NotifiableRef
  sendId: string
  kind: string
  channel: string
  category: string | null
  key: string | null
  group: string | null
  data: InboxData
  unlessRead: boolean
  inInbox: boolean
  rowStored: boolean
  mention: boolean
  attempts: number
  at: Date
}

/** What one run knows of a person: read once, whatever their tenants. */
/** The person's settings are read once per run; the pause and hours are judged when used. */
type PersonState = {
  settings: Record<string, unknown>
  zone: string
  locale: string | undefined
}

/**
 * The later send of its key or group that took over the row of a send
 * (Task 8 review I-1), `null` for none: the row's newest send, when newer.
 * A row that changed id without a send (a wake) is still the send's.
 */
function laterSendOf(link: HeldLink, sendId: string, channel: string): string | null {
  if (link.state !== 'row' || link.current) return null
  // A push: any later store of the row. Another channel: only a later send
  // meant to run that channel (Task 9 review m-4). Only a gate: the held
  // rows then say whether that send still waits (Task 12 review M-1, M-3).
  const newest =
    channel === PUSH_CHANNEL
      ? link.row.collapsed?.send
      : link.row.collapsed?.sends?.[builderOf(channel)]
  return typeof newest === 'string' && newest > sendId ? newest : null
}

/** A held item as evidence that a later send of a row waits on a channel. */
type HeldSend = { sendId: string; channel: string; key: string | null }

/**
 * Whether `other`, held, is a later send of the row `item` was linked to,
 * on the same channel (Task 12 review M-1): the same key, or a send id the
 * row took (its id, or one of its earlier ids: a key replacement or a
 * collapse). Not the group alone: two rows of one thread share it.
 */
function takesOver(other: HeldSend, item: HeldItem, row: InboxNotification): boolean {
  if (other.channel !== item.channel || other.sendId <= item.sendId) return false
  if (item.key !== null && other.key === item.key) return true
  return other.sendId === row.id || (row.collapsed?.ids ?? []).includes(other.sendId)
}

function affected(result: unknown): number {
  return Number(Array.isArray(result) ? result[0] : result) || 0
}

function json(value: unknown): unknown {
  return typeof value === 'string' ? JSON.parse(value) : value
}

/**
 * Digests (Stage 6): `inbox.digests`. `sendDue()` sends what is due, every
 * minute from the app's scheduler; `forgetOwner()` and `prune()` keep the
 * table of held items tidy. Every method answers without a query while
 * digests are off.
 */
export class DigestManager {
  #facteur: (() => unknown) | null = null
  #translator: ((locale?: string) => Promise<Translation>) | null = null
  #notification: InboxDigestNotificationClass | null = null
  #afterOwnersRead: (() => Promise<void>) | null = null
  #beforeClaim: ((attempt: number) => Promise<void>) | null = null
  #beforeForget: (() => Promise<void>) | null = null
  #beforeMove: ((trx: TransactionClientContract) => Promise<void>) | null = null
  #beforeQuietMove: (() => Promise<void>) | null = null
  #inQuietMove: (() => Promise<void>) | null = null
  #beforeRenew: (() => Promise<void>) | null = null
  #afterRenewCount: (() => Promise<void>) | null = null

  constructor(
    protected config: ResolvedInboxConfig,
    protected db: Database,
    protected emitter: EmitterService,
    protected logger: Logger | undefined,
    protected host: DigestHost
  ) {}

  /**
   * Where Facteur comes from: the provider points it at the container's
   * `notifications.manager` (`@facteurjs/adonisjs`); a test or an app
   * without that provider hands its own instance.
   */
  useFacteur(resolver: (() => unknown) | null): void {
    this.#facteur = resolver
  }

  /**
   * How a digest is translated in its person's locale (the provider wires
   * `@adonisjs/i18n` when the app has it). Without it, the texts are the
   * English fallbacks and the messages as written.
   *
   * @internal
   */
  useTranslator(resolver: ((locale?: string) => Promise<Translation>) | null): void {
    this.#translator = resolver
  }

  /**
   * The class that sends a digest: `digests.notification`'s, else the
   * package's `InboxDigestNotification`. Loaded once (the provider loads
   * it at boot, to check it).
   */
  async notificationClass(): Promise<InboxDigestNotificationClass> {
    if (this.#notification !== null) return this.#notification
    const load = this.config.digests?.notification ?? null
    const module = load === null ? null : await load()
    const loaded = module === null ? InboxDigestNotification : module.default
    this.#notification = markingDigestClass(loaded)
    return this.#notification
  }

  [DIGEST_TEST_HOOKS]() {
    return {
      afterOwnersRead: (hook: (() => Promise<void>) | null) => {
        this.#afterOwnersRead = hook
      },
      beforeClaim: (hook: ((attempt: number) => Promise<void>) | null) => {
        this.#beforeClaim = hook
      },
      beforeForget: (hook: (() => Promise<void>) | null) => {
        this.#beforeForget = hook
      },
      beforeMove: (hook: ((trx: TransactionClientContract) => Promise<void>) | null) => {
        this.#beforeMove = hook
      },
      beforeQuietMove: (hook: (() => Promise<void>) | null) => {
        this.#beforeQuietMove = hook
      },
      inQuietMove: (hook: (() => Promise<void>) | null) => {
        this.#inQuietMove = hook
      },
      beforeRenew: (hook: (() => Promise<void>) | null) => {
        this.#beforeRenew = hook
      },
      afterRenewCount: (hook: (() => Promise<void>) | null) => {
        this.#afterRenewCount = hook
      },
    }
  }

  /**
   * Sends the digests that are due (REF `Digest::sendDue`), for at most
   * `limit` owners (an owner in a tenant; by default ten batches of
   * `digests.batch`, see {@link BATCHES_PER_CALL}), those whose items came
   * due first, batch after batch while due owners remain. `now` is the
   * clock of the run (the manager's by default); a lease runs from the
   * manager's clock when `now` is behind it, so a missed tick replayed
   * with its scheduled time never takes a lease already over.
   *
   * 1. **Claim**, portable on the three databases: one `UPDATE` sets a
   *    token of this batch and a lease (`digests.lease`) on the due items
   *    of those owners that no live claim holds, then the items are read
   *    back by the token (write connection). Two runs at once never claim
   *    the same item, and one that lost the owners it read takes the next
   *    ones; a deadlock runs the claim again. No row lock is held past
   *    that statement, so nothing is locked while a mail goes out.
   * 2. Per owner, the lease is renewed first: an owner another run took
   *    over (this run outlived its lease) is left to it. Still paused or
   *    outside the hours → the items move to when that ends (`moved`).
   * 3. `digests.notifiableOf(owner)`: `null` (strictly) forgets the
   *    owner's items, logged at warn; one that throws, or answers
   *    `undefined` or anything but an object, puts them back for their
   *    next try (logged, with the hook's name).
   * 4. Checks again (decision 16), with one read of the preferences, one
   *    of the mutes and `linkHeld()`: a category or channel switched off
   *    since, an item whose inbox row was removed (its row gone after it
   *    was stored; a row never stored is sent from the held data), an
   *    `unlessRead` item read since, a thread muted since (not for a
   *    mention). Items of one row show once, with the row's current data.
   * 5. Per channel, the lease renewed again, then one digest through Facteur (`retries(3)`, never
   *    throwing): sent → its items are forgotten and `inbox:digest_sent`
   *    is emitted; failed, or no channel ran → the items wait for their
   *    next try, 1, 2, 4… minutes later (at most 60; `prune()` bounds the
   *    tries); every item left out → forgotten, nothing sent. A crash (or
   *    a failed delete) after the send leaves the claim until the lease
   *    ends: the digest goes again then (at least once, decision 12).
   *
   * What waits for `unlessReadWithin()` (Task 8) is claimed the same way:
   * a `push` item goes to the runner of `inbox.push.deliver(job)` (dropped
   * while the person is paused or outside their hours, decision 25); a
   * `redeliver` item, checked as a digest item is (and left out when its
   * row moved on to a later send of its key), sends the app's class again
   * through its channel (`#redeliver`). Errors of one owner never stop the
   * others.
   */
  async sendDue(options: { now?: Date; limit?: number } = {}): Promise<InboxDigestRun> {
    const run: InboxDigestRun = { owners: 0, sent: 0, left: 0, failed: 0, moved: 0 }
    const digests = this.config.digests
    if (digests === null) return run
    const limit = options.limit ?? digests.batch * BATCHES_PER_CALL
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new RangeError('inbox.digests.sendDue(): `limit` must be a positive integer')
    }
    const now = options.now ?? new Date(this.host.now())
    if (Number.isNaN(now.getTime())) {
      throw new RangeError('inbox.digests.sendDue(): `now` is not a valid date')
    }
    const facteur = await this.#resolveFacteur()
    const notification = await this.notificationClass()
    const client = this.db.connection(undefined, { mode: 'write' })
    const startedAt = this.host.now()
    const context: RunContext = {
      client,
      token: '',
      now,
      digests,
      facteur,
      notification,
      people: new Map(),
      translations: new Map(),
      classes: new Map(),
      handled: new Set(),
      startedAt,
      leasedFrom: startedAt,
      renewed: new Map(),
      run,
    }
    let remaining = limit
    while (remaining > 0) {
      // A token per batch: a later batch never reads back an earlier one's
      // claim (one kept after its delete failed, say).
      context.token = v7()
      const size = Math.min(digests.batch, remaining)
      context.leasedFrom = this.#leaseNow(context)
      await this.#claim(client, context.token, now, new Date(context.leasedFrom), size, digests)
      const claimed = await this.#readClaimed(client, context.token)
      const byOwner = new Map<string, HeldItem[]>()
      for (const item of claimed) {
        const key = JSON.stringify([item.owner.type, item.owner.id, item.owner.tenantId ?? ''])
        byOwner.set(key, [...(byOwner.get(key) ?? []), item])
      }
      run.owners += byOwner.size
      remaining -= byOwner.size
      for (const items of byOwner.values()) await this.#runOwner(context, items)
      // A batch not full: no due owner is left.
      if (byOwner.size < size) break
    }
    return run
  }

  /** One owner of a batch: its lease renewed, then sent; a failure puts back what no channel handled. */
  async #runOwner(context: RunContext, items: HeldItem[]) {
    const { run } = context
    const owner = items[0].owner
    let renewed: boolean
    try {
      renewed = await this.#renew(context, items)
    } catch (error) {
      // A database error is no failed send (Task 7 review m-5): the items
      // are let go as they were, without a try counted; the lease ends
      // the claim if this fails too.
      run.failed++
      this.#log(
        'error',
        { owner: whoOf(owner), items: items.map((item) => item.id), err: errorIds(error) },
        'adonis-inertia-notifications: renewing the claim of a digest failed; it is let go for the next run'
      )
      try {
        await this.#mine(context, items).update({ claimed_by: null, claimed_until: null })
      } catch {
        // The lease ends it.
      }
      return
    }
    try {
      // The lease again, before each owner (Task 6 review m-1): a run
      // slower than its lease leaves an owner another run took over.
      if (!renewed) {
        this.#log(
          'warn',
          { owner: whoOf(owner), items: items.map((item) => item.id) },
          'adonis-inertia-notifications: the claim of a digest ended before its turn and another run has it; left to that run'
        )
        return
      }
      await this.#sendOwner(context, owner, items)
    } catch (error) {
      run.failed++
      this.#log(
        'error',
        { owner: whoOf(owner), items: items.map((item) => item.id), err: errorIds(error) },
        'adonis-inertia-notifications: sending a digest failed; its items wait for their next try'
      )
      // Only what no channel handled yet: a channel already sent keeps
      // its claim, so it is not sent again before the lease ends (Task 6
      // review m-6).
      await this.#retryLater(
        context,
        items.filter((item) => !context.handled.has(item.id))
      )
    }
  }

  /** The run's clock now: its `now` plus what the manager's clock says went by. */
  #current(context: RunContext): Date {
    return new Date(context.now.getTime() + Math.max(0, this.host.now() - context.startedAt))
  }

  /**
   * The clock a lease runs from and is judged by: the run's, or the
   * manager's when the run's is behind it (final review Minor 1). A `now`
   * from the past (a missed tick replayed with its scheduled time) judges
   * what is due, never a lease already over for the runs beside it.
   */
  #leaseNow(context: RunContext): number {
    return Math.max(this.#current(context).getTime(), this.host.now())
  }

  /**
   * Moves the `send_at` of the target's held items after a change they
   * depend on (REF `Digest::reschedule`), and answers how many moved. The
   * package calls it once a preferences save, a pause or a resume is
   * committed; an app calls it with `timezoneChanged` when its
   * `timezoneOf` hook starts answering another zone (decision 5).
   *
   * - `{ category }`: that category's items in the target's tenant move to
   *   the next digest of its frequency now (`instant`: out with the next
   *   `sendDue()`), past a pause and into the hours.
   * - `{ timezoneChanged: true }`: every item of the person, in every
   *   tenant, moves to the next digest of its frequency in the zone now.
   * - neither (a pause, a resume, a change of the hours): every item of
   *   the person keeps its digest and goes at that digest, or now when it
   *   came due already, past the pause and into the hours as they are now.
   *
   * Only `digest` items move, and the mails waiting for `unlessReadWithin()`
   * (`redeliver`, Task 8), which keep the end of their wait and move with
   * the pause and the hours only; never a held push (decision 25), and never a row a sender claimed
   * (`claimed_until` not past): its send is already decided. One `UPDATE`
   * per new time, computed in JS, whose `WHERE` checks the claim again, so
   * a claim made after the items were read wins over the move. Runs in a
   * transaction that holds the person's settings row locked (outside
   * SQLite), so two reschedules of one person, and a save of their pause,
   * hours or zone, run one after the other, each from the state then
   * saved. 0 without a query while digests are off.
   */
  async reschedule(
    target: NotifiableRef,
    options: { category?: string; timezoneChanged?: boolean } = {}
  ): Promise<number> {
    const timezone = options.timezoneChanged === true
    return this.rescheduleChanges(target, {
      categories: options.category === undefined ? [] : [options.category],
      timezone,
      quiet: options.category === undefined && !timezone,
    })
  }

  /**
   * `reschedule()` for several changes at once (a save may change
   * frequencies and the hours together). @internal
   */
  async rescheduleChanges(target: NotifiableRef, change: HeldChange): Promise<number> {
    const { digests, preferences } = this.config
    if (digests === null || preferences === null) return 0
    if (change.categories.length === 0 && !change.timezone && !change.quiet) return 0
    const math = this.#zoneMath()
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.db.transaction((trx) =>
          this.#reschedule(trx, target, change, { digests, preferences, math })
        )
      } catch (error) {
        if (!isDeadlock(error) || attempt >= CLAIM_ATTEMPTS) throw error
      }
    }
  }

  async #reschedule(
    trx: TransactionClientContract,
    target: NotifiableRef,
    change: HeldChange,
    rules: {
      digests: ResolvedInboxDigests
      preferences: NonNullable<ResolvedInboxConfig['preferences']>
      math: ZoneMath
    }
  ): Promise<number> {
    const { digests, preferences, math } = rules
    const table = this.config.digestTable
    const now = new Date(this.host.now())
    const stamp = sqlDateTime(trx, now)
    const tenant = target.tenantId ?? ''
    // The lock first: a save of this person's pause, hours or zone waits.
    // The row is made when missing (Task 7 review m-4): a lock on a row
    // that is not there locks nothing on Postgres, and MySQL's gap locks do
    // not exclude each other, so two reschedules could interleave. A second
    // insert of the same row waits for the first one's transaction.
    await this.host.ensurePersonRow(trx, target)
    const settings = await this.host.personSettings(trx, target, true)
    // Free of a live claim, as the sender's claim reads it.
    const free = <Q extends { where(...args: any[]): Q }>(query: Q): Q =>
      query.where((q: any) => q.whereNull('claimed_until').orWhere('claimed_until', '<', stamp))
    const read = free(
      trx
        .from(table)
        .where({ notifiable_type: target.type, notifiable_id: target.id })
        // A push never waits past a pause or into the hours (decision 25).
        .whereIn('kind', ['digest', 'redeliver'])
    )
    if (!change.timezone && !change.quiet) {
      read.where('tenant_id', tenant).whereIn('category', change.categories)
    }
    const rows: Array<Record<string, unknown>> = await read
      .orderBy('id')
      .select(
        'id',
        'tenant_id',
        'kind',
        'category',
        'channel',
        'digest_at',
        'wait_until',
        'send_at'
      )
    if (rows.length === 0) return 0

    const quiet = this.host.quietOf(settings, now.getTime())
    let zone: Promise<string> | null = null
    const zoneOf = () => (zone ??= this.host.zoneOf(target, settings))
    const stored = new Map<string, Promise<StoredPreferences>>()
    const storedOf = (tenantId: string) => {
      let found = stored.get(tenantId)
      if (found === undefined) {
        const owner = {
          type: target.type,
          id: target.id,
          tenantId: tenantId === '' ? null : tenantId,
        }
        found = this.host.storedPreferences(trx, owner)
        stored.set(tenantId, found)
      }
      return found
    }

    const groups = new Map<string, { digestAt: string | null; sendAt: string; ids: number[] }>()
    for (const row of rows) {
      const category = (row.category as string | null) ?? null
      // A mail waiting to be sent again keeps the end of its wait
      // (`digest_at`): only the pause and the hours move it.
      const toNextDigest =
        row.kind !== 'redeliver' &&
        (change.timezone ||
          (row.tenant_id === tenant && category !== null && change.categories.includes(category)))
      let digestAt: Date | null
      if (toNextDigest) {
        const frequency = heldFrequency(
          preferences,
          digests,
          await storedOf(String(row.tenant_id)),
          category,
          String(row.channel)
        )
        digestAt =
          frequency === null || frequency === 'instant'
            ? null
            : digestAtOf(frequency, digests, await zoneOf(), math, now)
      } else {
        digestAt = parseSqlDateTime(trx, row.digest_at)
      }
      // Never before the end of an unlessReadWithin() wait (Task 8 review
      // m-2): a new frequency may give an earlier digest, or none.
      const waitUntil = parseSqlDateTime(trx, row.wait_until)
      const due =
        waitUntil !== null && waitUntil.getTime() > (digestAt ?? now).getTime()
          ? waitUntil
          : digestAt
      // The zone matters to the hours only.
      const sendAt = sendAtOf(quiet, quiet.hours === null ? 'UTC' : await zoneOf(), math, due, now)
      const next = {
        digestAt: digestAt === null ? null : sqlDateTime(trx, digestAt),
        sendAt: sqlDateTime(trx, sendAt),
      }
      const was = parseSqlDateTime(trx, row.digest_at)
      const before = {
        digestAt: was === null ? null : sqlDateTime(trx, was),
        sendAt: sqlDateTime(trx, parseSqlDateTime(trx, row.send_at)!),
      }
      if (next.digestAt === before.digestAt && next.sendAt === before.sendAt) continue
      const key = JSON.stringify([next.digestAt, next.sendAt])
      const group = groups.get(key) ?? { ...next, ids: [] }
      group.ids.push(Number(row.id))
      groups.set(key, group)
    }
    if (groups.size === 0) return 0

    await this.#beforeMove?.(trx)
    let moved = 0
    for (const group of groups.values()) {
      for (let start = 0; start < group.ids.length; start += MOVE_CHUNK) {
        const ids = group.ids.slice(start, start + MOVE_CHUNK)
        // The claim checked again here: one made since the read is left alone.
        const updated = await free(trx.from(table).whereIn('id', ids)).update({
          digest_at: group.digestAt,
          send_at: group.sendAt,
          updated_at: stamp,
        })
        moved += affected(updated)
      }
    }
    return moved
  }

  /**
   * What waits in the held table for the target, in its tenant, oldest
   * first: mails kept for a digest, a pause or the hours, and sends
   * waiting for `unlessReadWithin()`. Read on the write connection (a
   * read right after a send must see it). `[]` without a query while
   * digests are off.
   */
  async held(target: NotifiableRef): Promise<InboxHeldItem[]> {
    if (this.config.digests === null) return []
    const client = this.db.connection(undefined, { mode: 'write' })
    const rows = await client
      .from(this.config.digestTable)
      .where(ownerScope(target))
      .orderBy('id')
      .select('*')
    return rows.map((row: Record<string, unknown>) => ({
      id: Number(row.id),
      sendId: String(row.send_id),
      kind: String(row.kind) as InboxHeldItem['kind'],
      channel: String(row.channel),
      category: (row.category as string | null) ?? null,
      key: (row.item_key as string | null) ?? null,
      group: (row.item_group as string | null) ?? null,
      data: json(row.data),
      unlessRead: Boolean(row.unless_read),
      mention: Boolean(row.mention),
      digestAt: parseSqlDateTime(client, row.digest_at),
      sendAt: parseSqlDateTime(client, row.send_at)!,
      waitUntil: parseSqlDateTime(client, row.wait_until),
      attempts: Number(row.attempts) || 0,
      createdAt: parseSqlDateTime(client, row.created_at)!,
    }))
  }

  /**
   * Forgets every held item of the person, in every tenant, and answers how
   * many: what an app calls when it deletes an account. 0 without a query
   * while digests are off.
   */
  async forgetOwner(target: NotifiableRef): Promise<number> {
    if (this.config.digests === null) return 0
    const deleted = await this.db
      .connection()
      .from(this.config.digestTable)
      .where({ notifiable_type: target.type, notifiable_id: target.id })
      .delete()
    return affected(deleted)
  }

  /**
   * Forgets the person's held items in the target's tenant only (none:
   * the items held without a tenant), and answers how many: what an app
   * calls when it removes a person from a team, so that team's digest does
   * not reach them (final review Minor 5). 0 without a query while digests
   * are off.
   */
  async forgetOwnerIn(target: NotifiableRef): Promise<number> {
    if (this.config.digests === null) return 0
    const deleted = await this.db
      .connection()
      .from(this.config.digestTable)
      .where(ownerScope(target))
      .delete()
    return affected(deleted)
  }

  /**
   * Forgets the held items whose send time is more than `days` ago (by
   * default `pruneAfterDays`), a sender that never ran, and those whose
   * failed tries add up to that many days (`attemptsWithin`), an owner
   * whose digest kept failing. 0 without a query while digests are off.
   */
  async prune(days: number = this.config.pruneAfterDays): Promise<number> {
    const before = pruneCutoff(this.host.now(), days)
    if (this.config.digests === null) return 0
    const client = this.db.connection()
    const cutoff = sqlDateTime(client, before)
    // A digest that kept failing moves its send time ahead on every try:
    // forgotten once its tries add up to that many days.
    const deleted = await client
      .from(this.config.digestTable)
      .where('send_at', '<', cutoff)
      .orWhere('attempts', '>=', attemptsWithin(days))
      .delete()
    return affected(deleted)
  }

  async #resolveFacteur(): Promise<FacteurLike> {
    const facteur = this.#facteur === null ? null : await this.#facteur()
    if (facteur === null || facteur === undefined) {
      throw new Error(
        'inbox.digests.sendDue() needs Facteur: register @facteurjs/adonisjs (its provider binds "notifications.manager")'
      )
    }
    return facteur as FacteurLike
  }

  /** The due items of the first `limit` owners, claimed with `token` until the lease ends. */
  async #claim(
    client: QueryClientContract,
    token: string,
    now: Date,
    current: Date,
    limit: number,
    digests: ResolvedInboxDigests
  ) {
    const table = this.config.digestTable
    const stamp = sqlDateTime(client, now)
    const live = sqlDateTime(client, current)
    const until = sqlDateTime(client, new Date(current.getTime() + digests.lease * 1000))
    // Every kind: digests, and what waits for `unlessReadWithin()` (Task
    // 8): a mail to send again (`redeliver`) and a push (`push`).
    const due = <Q extends { where(...args: any[]): Q }>(query: Q): Q =>
      query
        .where('send_at', '<=', stamp)
        .where((free: any) => free.whereNull('claimed_until').orWhere('claimed_until', '<', live))
    let raced = 0
    for (let attempt = 1; ; attempt++) {
      try {
        const owners: Array<Record<string, string>> = await due(client.from(table))
          // Not an owner another run is sending now (final review Minor 9):
          // an item that came due meanwhile waits for the next run rather
          // than go in a second digest the same minute.
          .whereNotExists((busy) =>
            busy
              .from(`${table} as busy`)
              .select('busy.id')
              .whereColumn('busy.notifiable_type', `${table}.notifiable_type`)
              .whereColumn('busy.notifiable_id', `${table}.notifiable_id`)
              .whereColumn('busy.tenant_id', `${table}.tenant_id`)
              .whereNotNull('busy.claimed_by')
              .where('busy.claimed_until', '>=', live)
          )
          .select('notifiable_type', 'notifiable_id', 'tenant_id')
          .min('send_at as first_due')
          .groupBy('notifiable_type', 'notifiable_id', 'tenant_id')
          .orderBy('first_due')
          .limit(limit)
        if (owners.length === 0) return
        await this.#afterOwnersRead?.()
        await this.#beforeClaim?.(attempt)
        const claimed = await due(client.from(table))
          .where((anyOf) => {
            for (const owner of owners) {
              anyOf.orWhere({
                notifiable_type: owner.notifiable_type,
                notifiable_id: owner.notifiable_id,
                tenant_id: owner.tenant_id,
              })
            }
          })
          .update({ claimed_by: token, claimed_until: until })
        // Another run claimed every owner read: read the next ones rather
        // than give up, so senders at once add up (Task 6 review m-2).
        if (affected(claimed) > 0 || ++raced >= CLAIM_ATTEMPTS) return
      } catch (error) {
        if (!isDeadlock(error) || attempt >= CLAIM_ATTEMPTS) throw error
      }
    }
  }

  async #readClaimed(client: QueryClientContract, token: string): Promise<HeldItem[]> {
    const rows = await client
      .from(this.config.digestTable)
      .where('claimed_by', token)
      .orderBy('id')
      .select(
        'id',
        'notifiable_type',
        'notifiable_id',
        'tenant_id',
        'send_id',
        'kind',
        'channel',
        'category',
        'item_key',
        'item_group',
        'data',
        'unless_read',
        'in_inbox',
        'row_stored',
        'mention',
        'attempts',
        'created_at'
      )
    return rows.map((row: Record<string, unknown>) => ({
      id: Number(row.id),
      owner: {
        type: String(row.notifiable_type),
        id: String(row.notifiable_id),
        tenantId: row.tenant_id === '' ? null : String(row.tenant_id),
      },
      sendId: String(row.send_id),
      kind: String(row.kind),
      channel: String(row.channel),
      category: (row.category as string | null) ?? null,
      key: (row.item_key as string | null) ?? null,
      group: (row.item_group as string | null) ?? null,
      data: json(row.data) as InboxData,
      unlessRead: Boolean(row.unless_read),
      inInbox: Boolean(row.in_inbox),
      rowStored: Boolean(row.row_stored),
      mention: Boolean(row.mention),
      attempts: Number(row.attempts) || 0,
      at: parseSqlDateTime(client, row.created_at) ?? new Date(this.host.now()),
    }))
  }

  async #sendOwner(context: RunContext, owner: NotifiableRef, items: HeldItem[]) {
    const { run, digests } = context
    const person = await this.#person(context, owner)
    const math = this.#zoneMath()
    const pushes = items.filter((item) => item.kind === 'push')
    const held = items.filter((item) => item.kind !== 'push')
    // Judged now, not at the call's start (Task 7 review m-2): a call may
    // run for minutes, and a pause may end or the hours open meanwhile.
    const now = this.#current(context)
    const quiet = this.host.quietOf(person.settings, now.getTime())
    if (silencedAt(quiet, person.zone, math, now)) {
      await this.#beforeQuietMove?.()
      // Checked again under the person's row lock, from the row as it is
      // (Task 7 review m-1): a resume or an hours change since the run
      // read it would otherwise park the items at the old end, and its
      // reschedule skips claimed rows. The reschedule locks the same row.
      const fresh = await this.#moveIfQuiet(context, owner, pushes, held, now, math)
      if (fresh === null) return
      context.people.set(JSON.stringify([owner.type, owner.id]), Promise.resolve(fresh))
    }
    // Read once, before any of them goes: a later send's push that goes
    // first in this run is still evidence for an earlier one.
    const evidence = pushes.length === 0 ? [] : await this.#laterHeld(context.client, owner, pushes)
    for (const item of pushes) {
      if (await this.#stillMine(context, owner, item)) {
        await this.#sendPush(context, owner, item, evidence)
      }
    }
    if (held.length === 0) return

    let notifiable: unknown
    try {
      notifiable = await digests.notifiableOf(whoOf(owner))
    } catch (error) {
      run.failed++
      this.#log(
        'error',
        { owner: whoOf(owner), items: held.map((item) => item.id), err: errorIds(error) },
        'adonis-inertia-notifications: the "notifiableOf" hook threw or rejected; the digest waits for its next try'
      )
      await this.#retryLater(context, held)
      return
    }
    if (notifiable === null) {
      // No one to send to any more (decision 21): the owner's items go,
      // said at warn so a mass forget is seen (final review I-1).
      const deleted = await context.client
        .from(this.config.digestTable)
        .where(ownerScope(owner))
        .delete()
      run.left += affected(deleted)
      this.#log(
        'warn',
        { owner: whoOf(owner), forgotten: affected(deleted) },
        'adonis-inertia-notifications: the "notifiableOf" hook answered null; the held items of that owner in that tenant are forgotten'
      )
      return
    }
    if (typeof notifiable !== 'object' && typeof notifiable !== 'function') {
      // Only a strict null forgets (final review I-1): undefined is what a
      // missing `return` gives, so it is a hook failure, tried again.
      run.failed++
      this.#log(
        'error',
        { owner: whoOf(owner), items: held.map((item) => item.id) },
        `adonis-inertia-notifications: the "notifiableOf" hook answered ${notifiable === undefined ? 'undefined' : `a ${typeof notifiable}`}, neither a notifiable nor null; the digest waits for its next try. Answer null to forget the owner's held items`
      )
      await this.#retryLater(context, held)
      return
    }

    const kept = await this.#recheck(context, owner, held)
    for (const item of held.filter((one) => one.kind === 'redeliver')) {
      if (kept.has(item.id)) {
        if (await this.#stillMine(context, owner, item)) {
          await this.#redeliver(context, owner, notifiable, item)
        }
        continue
      }
      context.handled.add(item.id)
      await this.#forget(context, [item])
      run.left++
    }
    const inDigest = held.filter((item) => item.kind === 'digest')
    for (const channel of [...new Set(inDigest.map((item) => item.channel))]) {
      const all = inDigest.filter((item) => item.channel === channel)
      const sending = all.filter((item) => kept.has(item.id))
      if (sending.length === 0) {
        for (const item of all) context.handled.add(item.id)
        await this.#forget(context, all)
        run.left += all.length
        continue
      }
      // The lease again right before the send (final review I-2): the
      // owner's sends before this one can outlive it, and another run that
      // took these items over sends the digest itself.
      if (!(await this.#renew(context, all))) {
        for (const item of all) context.handled.add(item.id)
        this.#log(
          'warn',
          { owner: whoOf(owner), channel, items: all.map((item) => item.id) },
          'adonis-inertia-notifications: the claim of a digest ended before its send and another run has it; left to that run'
        )
        continue
      }
      await this.#sendChannel(context, owner, notifiable, channel, all, sending, kept, person)
    }
  }

  /**
   * The person is quiet at `now` by the run's read of them: reads their
   * row again, locked (outside SQLite), in a short transaction, and if
   * they are still quiet drops the due pushes (decision 25) and moves the
   * other items to when that ends, answering `null`. Otherwise answers the
   * person as they are now, to send with. A deadlock runs it again.
   */
  async #moveIfQuiet(
    context: RunContext,
    owner: NotifiableRef,
    pushes: HeldItem[],
    held: HeldItem[],
    now: Date,
    math: ZoneMath
  ): Promise<PersonState | null> {
    const { run } = context
    const person = await this.#person(context, owner)
    for (let attempt = 1; ; attempt++) {
      try {
        const outcome = await this.db.transaction(async (trx) => {
          const settings = await this.host.personSettings(trx, owner, true)
          await this.#inQuietMove?.()
          // The zone as the run read it: the app's hook is not run while
          // the row is locked (it may query on another connection).
          const zone = person.zone
          const quiet = this.host.quietOf(settings, now.getTime())
          if (!silencedAt(quiet, zone, math, now)) return { quietEnded: true as const, settings }
          const mine = (items: HeldItem[]) =>
            trx
              .from(this.config.digestTable)
              .where('claimed_by', context.token)
              .whereIn(
                'id',
                items.map((item) => item.id)
              )
          // Counted from the rows touched (final review Minor 8): an item
          // another run took over is neither dropped nor moved by this one.
          const dropped = pushes.length > 0 ? affected(await mine(pushes).delete()) : 0
          const moved =
            held.length > 0
              ? affected(
                  await mine(held).update({
                    send_at: sqlDateTime(trx, math.quietEndsAt(quiet, zone, now)),
                    claimed_by: null,
                    claimed_until: null,
                  })
                )
              : 0
          return { quietEnded: false as const, dropped, moved }
        })
        if (outcome.quietEnded) return { ...person, settings: outcome.settings }
        for (const item of [...pushes, ...held]) context.handled.add(item.id)
        run.left += outcome.dropped
        run.moved += outcome.moved
        return null
      } catch (error) {
        if (!isDeadlock(error) || attempt >= CLAIM_ATTEMPTS) throw error
      }
    }
  }

  /**
   * A push that waited for `unlessReadWithin()` (Task 8): handed to the
   * runner of `inbox.push.deliver(job)`, which reads the row again and
   * pushes nothing for a row read, archived, removed (or replaced by its
   * key) or quiet, or whose push preference is off now; then forgotten.
   * One whose sending throws (a read that failed) waits for its next
   * try. A device's own failure is the push sender's, logged there and
   * not tried again, as for a push sent at once.
   */
  async #sendPush(context: RunContext, owner: NotifiableRef, item: HeldItem, evidence: HeldSend[]) {
    const { run } = context
    context.handled.add(item.id)
    let job: PushJob | null
    try {
      job = await this.#heldPushJob(context, owner, item, evidence)
      if (job !== null) await this.host.deliverPush(job, true)
    } catch (error) {
      run.failed++
      this.#log(
        'error',
        { owner: whoOf(owner), channel: item.channel, items: [item.id], err: errorIds(error) },
        'adonis-inertia-notifications: a push that waited to be read failed; it waits for its next try'
      )
      await this.#retryLater(context, [item])
      return
    }
    if (job === null) {
      run.left++
      await this.#forgetSent(context, owner, [item], item.channel)
      return
    }
    run.sent++
    await this.#forgetSent(context, owner, [item], item.channel)
  }

  /**
   * Renews the lease of one item before its own send (Task 8 review m-8):
   * each send again is a full Facteur send with its retries, and each push
   * a network call per device, so an owner's turn can outlive the lease.
   * `false` (logged) when another run took it over: left to that run.
   */
  async #stillMine(context: RunContext, owner: NotifiableRef, item: HeldItem): Promise<boolean> {
    if (await this.#renew(context, [item])) return true
    context.handled.add(item.id)
    this.#log(
      'warn',
      { owner: whoOf(owner), channel: item.channel, items: [item.id] },
      'adonis-inertia-notifications: the claim of a held item ended before its turn and another run has it; left to that run'
    )
    return false
  }

  /**
   * The job of a held push as it goes now, or `null` when it must not go
   * (Task 8 review I-1 and m-1): its row found again by the send (a wake
   * from snooze gave it a new id, which the job then takes), and nothing
   * when the row is gone, a later send of its row took it over (its own
   * push waits too), it is still snoozed, or its thread was muted
   * (unless a mention). The runner checks the rest (read, archived, quiet,
   * the push preference).
   */
  async #heldPushJob(
    context: RunContext,
    owner: NotifiableRef,
    item: HeldItem,
    evidence: HeldSend[]
  ): Promise<PushJob | null> {
    const job = item.data as unknown as PushJob
    const links = await this.host.linkHeld(
      owner,
      [{ sendId: item.sendId, key: null, group: null }],
      context.client
    )
    const link = links.get(item.sendId)
    if (link === undefined || link.state === 'gone') return null
    const row = link.row
    // A later send of the row takes the push over only when its own push
    // waits too (Task 12 review M-3, the mail's rule): a later store that
    // pushed nothing (quiet) leaves this one to go.
    if (
      laterSendOf(link, item.sendId, PUSH_CHANNEL) !== null &&
      evidence.some((other) => takesOver(other, item, row))
    ) {
      return null
    }
    const until = row.snoozedUntil?.toMillis()
    if (until !== undefined && until > this.#current(context).getTime()) return null
    if (row.groupKey !== null && !item.mention && this.config.actions.mute) {
      const muted = await this.host.mutedGroups(context.client, owner, [row.groupKey])
      if (muted.has(row.groupKey)) return null
    }
    return { ...job, id: row.id }
  }

  /**
   * A mail that waited for `unlessReadWithin()` and is still unread (Task
   * 8, decision 8): the app's own class, found again in
   * `digests.redeliver` by its name, is sent again with its params to the
   * owner's notifiable, in its tenant, through that one channel
   * (`.via({ [channel]: true })`: the inbox is not stored again), inside
   * `redeliveryScope`, where `withInboxRules()` applies no rule and holds
   * nothing. Sent → forgotten; failed, ran no channel, or the class could
   * not be loaded → tried again later, as a digest is.
   */
  async #redeliver(context: RunContext, owner: NotifiableRef, notifiable: unknown, item: HeldItem) {
    const { run } = context
    context.handled.add(item.id)
    const again = item.data as unknown as RedeliveryData
    let status: 'sent' | 'failed' | 'none'
    let failure: unknown = null
    const scope: {
      sendId: string
      notification: unknown
      used?: boolean
      refused?: boolean
      reached?: boolean
    } = {
      sendId: item.sendId,
      notification: null,
    }
    try {
      const notification = await this.#redeliveryClass(context, again.notification)
      scope.notification = notification
      const result: SendResult = await redeliveryScope.run(scope, () =>
        context.facteur
          .notification(notification)
          .params(again.params ?? undefined)
          .to(notifiable)
          .tenant(again.tenantId ?? undefined)
          .via({ [item.channel]: true })
          .retries(3)
          .throwOnError(false)
          .send()
      )
      ;({ status, failure } = statusOf(result, item.channel))
    } catch (error) {
      status = 'failed'
      failure = error
    }
    // The class's own shouldSend() said no, in its base (the mixin saw it)
    // or in an override above the mixin, before or after `super` (Facteur
    // never went past shouldSend(), so the mixin's afterSend() never ran):
    // the app's decision, forgotten quietly (Task 8 review m-7, re-review
    // Minor 3). The cost: a subclass that overrides afterSend() without
    // `super` and runs no channel is taken for a refusal too.
    const rules = (scope.notification as Record<symbol, unknown> | null)?.[RULES_CLASS] === true
    const refused = scope.refused === true || (status === 'none' && rules && scope.reached !== true)
    if (refused) {
      run.left++
      await this.#forgetSent(context, owner, [item], item.channel)
      return
    }
    if (status === 'none' && !rules) {
      // No mixin to tell a refusal from a slip (final review Minor 2): the
      // class lost withInboxRules() since the hold. Forgotten, said once.
      run.left++
      this.#log(
        'warn',
        {
          owner: whoOf(owner),
          channel: item.channel,
          items: [item.id],
          notification: again.notification,
        },
        `adonis-inertia-notifications: a notification sent again after its unlessReadWithin() wait ran no channel, and its class "${again.notification}" is not a withInboxRules() class, so its own refusal cannot be told from a missing target; it is forgotten`
      )
      await this.#forgetSent(context, owner, [item], item.channel)
      return
    }
    if ((failure as { code?: unknown } | null)?.code === 'E_INBOX_REDELIVER_UNKNOWN') {
      // The name no longer resolves (renamed or removed since): no later try
      // can send it (Task 8 review m-7). Forgotten, said once.
      run.left++
      this.#log(
        'error',
        {
          owner: whoOf(owner),
          channel: item.channel,
          items: [item.id],
          notification: again.notification,
        },
        `adonis-inertia-notifications: a notification waiting for unlessReadWithin() cannot be sent again: "digests.redeliver" has no class under "${again.notification}" any more; it is forgotten. Keep a waiting class listed there under its name until its waits ended`
      )
      await this.#forgetSent(context, owner, [item], item.channel)
      return
    }
    if (status !== 'sent') {
      run.failed++
      // Ran no channel: said on the first try, then once a day (final
      // review Minor 11). A failure is said each time.
      const tries = item.attempts + 1
      if (status === 'failed' || warnsOnTry(tries)) {
        this.#log(
          status === 'failed' ? 'error' : 'warn',
          {
            owner: whoOf(owner),
            channel: item.channel,
            items: [item.id],
            notification: again.notification,
            tries,
            err: errorIds(failure),
          },
          status === 'failed'
            ? 'adonis-inertia-notifications: sending a notification again after its unlessReadWithin() wait failed; it waits for its next try'
            : `adonis-inertia-notifications: a notification sent again after its unlessReadWithin() wait went through no channel; it waits for its next try. Check that the notifiable has a target for "${item.channel}"`
        )
      }
      await this.#retryLater(context, [item])
      return
    }
    run.sent++
    await this.#forgetSent(context, owner, [item], item.channel)
  }

  /** The class `digests.redeliver[name]` loads, once per run; throws when it cannot. */
  #redeliveryClass(context: RunContext, name: string): Promise<unknown> {
    let found = context.classes.get(name)
    if (found === undefined) {
      found = (async () => {
        const registry = context.digests.redeliver
        if (typeof name !== 'string' || !Object.hasOwn(registry, name)) {
          throw Object.assign(new Error('the class is not listed in "digests.redeliver"'), {
            code: 'E_INBOX_REDELIVER_UNKNOWN',
          })
        }
        const loaded = await registry[name]()
        if (typeof loaded?.default !== 'function') {
          throw Object.assign(new Error('the "digests.redeliver" entry has no default export'), {
            code: 'E_INBOX_REDELIVER_UNKNOWN',
          })
        }
        return loaded.default
      })()
      // A failed load is tried again by the next run, not this one.
      context.classes.set(name, found)
    }
    return found
  }

  /**
   * Forgets the items of something sent; a delete that fails leaves the
   * claim until the lease ends, and it is sent again then (at least once,
   * decision 12).
   */
  async #forgetSent(context: RunContext, owner: NotifiableRef, items: HeldItem[], channel: string) {
    try {
      // A deadlock (a reschedule's lock, say) runs the delete again (Task 7
      // review m-7): kept, the claim would send it again after the lease.
      for (let attempt = 1; ; attempt++) {
        try {
          await this.#beforeForget?.()
          await this.#forget(context, items)
          break
        } catch (error) {
          if (!isDeadlock(error) || attempt >= CLAIM_ATTEMPTS) throw error
        }
      }
    } catch (error) {
      this.#log(
        'error',
        { owner: whoOf(owner), channel, items: items.map((item) => item.id), err: errorIds(error) },
        'adonis-inertia-notifications: forgetting the items of a sent digest failed; they are sent again once the claim ends'
      )
    }
  }

  /**
   * The checks at send (decision 16, REF `Digest::shouldSend`), each item
   * answered with the row it shows (`null`: its own held data).
   */
  async #recheck(
    context: RunContext,
    owner: NotifiableRef,
    held: HeldItem[]
  ): Promise<Map<number, InboxNotification | null>> {
    const { client } = context
    const preferences = this.config.preferences
    const stored = await this.host.storedPreferences(client, owner)
    const inbox = held.filter((item) => item.inInbox)
    const links =
      inbox.length === 0
        ? new Map<string, HeldLink>()
        : await this.host.linkHeld(
            owner,
            inbox.map((item) => ({ sendId: item.sendId, key: item.key, group: item.group })),
            client
          )
    const rowOf = (item: HeldItem): InboxNotification | null | 'gone' => {
      if (!item.inInbox) return null
      const link = links.get(item.sendId)
      if (link === undefined || link.state === 'gone') return 'gone'
      return link.row
    }
    // A waiting mail that a later send of its key or group took over (REF
    // `supersedes`): only a later send (Task 8 review I-1), and only on
    // evidence (Task 11 review I-1): a later send of the same row has its
    // own mail held on the same channel, so it goes at its own time. The
    // evidence is the held rows themselves (Task 12 review M-1): a still
    // later send that mailed nothing does not hide it. Without it (the
    // later sends left the mail out through `.via()` or Facteur's own
    // preferences, mailed at once, or their held mail already went), the
    // waiting mail goes: two mails rather than none.
    const later = held.filter((item) => {
      const link = item.kind === 'redeliver' && item.inInbox ? links.get(item.sendId) : undefined
      return link !== undefined && laterSendOf(link, item.sendId, item.channel) !== null
    })
    const evidence = later.length === 0 ? [] : await this.#laterHeld(client, owner, later)
    const superseded = (item: HeldItem) => {
      if (!later.includes(item)) return false
      const row = (links.get(item.sendId) as { row: InboxNotification }).row
      return evidence.some((other) => takesOver(other, item, row))
    }
    const groups = held.flatMap((item) => {
      if (item.mention) return []
      const row = rowOf(item)
      const group = row !== null && row !== 'gone' ? row.groupKey : item.group
      return group === null ? [] : [group]
    })
    const muted =
      this.config.actions.mute && groups.length > 0
        ? await this.host.mutedGroups(client, owner, groups)
        : new Set<string>()

    const kept = new Map<number, InboxNotification | null>()
    for (const item of held) {
      if (preferences !== null) {
        const entry = preferenceCategory(preferences, item.category)
        const decides = undecided(preferences, entry, item.channel)
        if (decides !== true && !verdict(stored, entry!, decides)) continue
      }
      const row = rowOf(item)
      // Removed after it was stored: left out. Never stored: sent from the held data.
      if (row === 'gone' && item.rowStored) continue
      const shown = row === 'gone' ? null : row
      if (item.unlessRead && shown !== null && shown.readAt !== null) continue
      if (item.kind === 'redeliver' && superseded(item)) continue
      const group = shown !== null ? shown.groupKey : item.group
      // A mention passed the mute when it was sent (REF `threadIsMuted`):
      // a mute, before the hold or since, leaves it in.
      if (group !== null && !item.mention && muted.has(group)) continue
      kept.set(item.id, shown)
    }
    return kept
  }

  /** The owner's held items, on the channels of `items`, sent after the oldest of them. */
  async #laterHeld(
    client: QueryClientContract,
    owner: NotifiableRef,
    items: HeldItem[]
  ): Promise<HeldSend[]> {
    const oldest = items.reduce(
      (min, item) => (item.sendId < min ? item.sendId : min),
      items[0].sendId
    )
    const rows = await client
      .from(this.config.digestTable)
      .where(ownerScope(owner))
      .whereIn('channel', [...new Set(items.map((item) => item.channel))])
      .where('send_id', '>', oldest)
      .select('send_id', 'channel', 'item_key')
    return rows.map((row: { send_id: string; channel: string; item_key: string | null }) => ({
      sendId: row.send_id,
      channel: row.channel,
      key: row.item_key ?? null,
    }))
  }

  async #sendChannel(
    context: RunContext,
    owner: NotifiableRef,
    notifiable: unknown,
    channel: string,
    all: HeldItem[],
    sending: HeldItem[],
    kept: Map<number, InboxNotification | null>,
    person: PersonState
  ) {
    const { run, digests, now } = context
    // Items of one row show once, as the newest of them, with the row's
    // current data (REF `Digest::newestOfEachRow`). Items are oldest first.
    const byRow = new Map<string, DigestSource>()
    for (const item of sending) {
      const row = kept.get(item.id) ?? null
      const key = row === null ? `send:${item.sendId}` : `row:${row.id}`
      byRow.delete(key)
      byRow.set(key, {
        id: row?.id ?? item.sendId,
        category: row?.category ?? item.category,
        data: item.data,
        row,
        group: item.group,
        at: item.at,
      })
    }
    const translation = await this.#translation(context, person.locale)
    const digest = buildDigest({
      owner: whoOf(owner),
      channel,
      entries: [...byRow.values()],
      categories: this.config.categories,
      links: {
        url: digests.url,
        inboxUrl: await this.#link('inboxUrl', digests.inboxUrl, owner),
        preferencesUrl: await this.#link('preferencesUrl', digests.preferencesUrl, owner),
      },
      translator: translation.translator,
      locale: translation.lang ?? person.locale ?? null,
      zone: person.zone,
      now,
    })

    let status: 'sent' | 'failed' | 'none'
    let failure: unknown = null
    try {
      const result: SendResult = await context.facteur
        .notification(context.notification)
        .params(digest)
        .to(notifiable)
        .tenant(owner.tenantId ?? undefined)
        .retries(3)
        .throwOnError(false)
        .send()
      ;({ status, failure } = statusOf(result, channel))
    } catch (error) {
      status = 'failed'
      failure = error
    }
    const ids = all.map((item) => item.id)
    for (const id of ids) context.handled.add(id)
    if (status === 'failed') {
      run.failed++
      this.#log(
        'error',
        { owner: whoOf(owner), channel, items: ids, err: errorIds(failure) },
        'adonis-inertia-notifications: a digest failed to send; its items wait for their next try'
      )
      await this.#retryLater(context, all)
      return
    }
    if (status === 'none') {
      // A configuration mistake must never delete a mail (Task 6 review
      // m-5): kept, and tried again later as a failure is. Said on the
      // first try, then once a day (final review Minor 11).
      run.failed++
      const tries = Math.max(0, ...all.map((item) => item.attempts)) + 1
      if (warnsOnTry(tries)) {
        this.#log(
          'warn',
          { owner: whoOf(owner), channel, items: ids, tries },
          `adonis-inertia-notifications: a digest went through no channel; its items wait for their next try (said on the first try, then once a day). Check that the notifiable has a target for "${channel}" (no target), that the digest class has a deliverBy entry for it, and that Facteur's preferences do not turn it off`
        )
      }
      await this.#retryLater(context, all)
      return
    }
    // The claim stays until the lease ends if this fails: the digest goes again then.
    await this.#forgetSent(context, owner, all, channel)
    run.left += all.length - sending.length
    run.sent++
    const event: InboxDigestSent = { target: owner, count: digest.count, channels: [channel] }
    try {
      await this.emitter.emit('inbox:digest_sent', event)
    } catch (error) {
      this.#log(
        'error',
        { owner: whoOf(owner), channel, err: errorIds(error) },
        'adonis-inertia-notifications: an "inbox:digest_sent" listener failed'
      )
    }
  }

  /**
   * A link of the digest for `owner`: the config's, or what its function
   * answers (Task 6 review m-4). A function that throws, or answers
   * anything but a non-empty string, leaves the link out (logged by name
   * when it throws).
   */
  async #link(
    name: 'inboxUrl' | 'preferencesUrl',
    link: InboxDigestLink,
    owner: NotifiableRef
  ): Promise<string | null> {
    if (typeof link !== 'function') return link
    try {
      const value: unknown = await link(whoOf(owner))
      if (value === null || value === undefined || value === '') return null
      // Through the rule every item's url takes (Task 7 review m-6): a
      // `javascript:` answer never reaches the digest's href.
      const safe = typeof value === 'string' ? sanitizeUrl(value.trim()) : null
      if (safe === null) {
        this.#log(
          'warn',
          { owner: whoOf(owner) },
          `adonis-inertia-notifications: the "${name}" hook answered ${typeof value === 'string' ? 'an unsafe url' : `a ${typeof value}, not a string`}; the digest goes without that link`
        )
      }
      return safe
    } catch (error) {
      this.#log(
        'error',
        { owner: whoOf(owner), err: errorIds(error) },
        `adonis-inertia-notifications: the "${name}" hook threw or rejected; the digest goes without that link`
      )
      return null
    }
  }

  /** The person's pause, hours, zone and locale: asked once per run, whatever their tenants. */
  #person(context: RunContext, owner: NotifiableRef): Promise<PersonState> {
    const key = JSON.stringify([owner.type, owner.id])
    let state = context.people.get(key)
    if (state === undefined) {
      state = (async () => {
        const settings = await this.host.personSettings(context.client, owner)
        return {
          settings,
          zone: await this.host.zoneOf(owner, settings),
          locale: await this.host.localeOf({ type: owner.type, id: owner.id }),
        }
      })()
      context.people.set(key, state)
    }
    return state
  }

  /** A translator in `locale`, once per locale and run; none when it fails (logged). */
  #translation(context: RunContext, locale: string | undefined): Promise<Translation> {
    const key = locale ?? ''
    let translation = context.translations.get(key)
    if (translation === undefined) {
      translation = (async (): Promise<Translation> => {
        if (this.#translator === null || this.config.translate === false) {
          return { translator: null, lang: null }
        }
        try {
          return await this.#translator(locale)
        } catch (error) {
          this.#log(
            'error',
            { err: errorIds(error) },
            'adonis-inertia-notifications: the digest translator failed; sending in English'
          )
          return { translator: null, lang: null }
        }
      })()
      context.translations.set(key, translation)
    }
    return translation
  }

  /**
   * Renews this run's lease on `items` from the run's clock (its `now`
   * plus the time the manager's clock says went by); `false` when another
   * run holds any of them now (this run's lease ended and was taken over).
   */
  async #renew(context: RunContext, items: HeldItem[]): Promise<boolean> {
    const current = this.#leaseNow(context)
    const lease = context.digests.lease * 1000
    // Within the first half of an item's lease (from the batch's claim, or
    // its last renewal) nobody can have taken it over: no statement (Task 7
    // review m-5). Past it, the new end differs from the stored one by half
    // a lease at least, so MySQL's affected rows count every row of ours.
    const due = items.filter(
      (item) => current - (context.renewed.get(item.id) ?? context.leasedFrom) >= lease / 2
    )
    if (due.length === 0) return true
    await this.#beforeRenew?.()
    // Counted first, so a takeover seen then extends none of this run's rows.
    const mine = await this.#mine(context, due).count('* as total')
    if (Number(mine[0]?.total) !== due.length) return false
    await this.#afterRenewCount?.()
    const until = new Date(current + lease)
    // Decided from the UPDATE too (Task 8 review m-4): a takeover between
    // the count and here leaves a row out.
    const updated = await this.#mine(context, due).update({
      claimed_until: sqlDateTime(context.client, until),
    })
    if (affected(updated) !== due.length) return false
    for (const item of due) context.renewed.set(item.id, current)
    return true
  }

  /** The given items of this run's claim. */
  #mine(context: RunContext, items: HeldItem[]) {
    return context.client
      .from(this.config.digestTable)
      .where('claimed_by', context.token)
      .whereIn(
        'id',
        items.map((item) => item.id)
      )
  }

  async #forget(context: RunContext, items: HeldItem[]) {
    await this.#mine(context, items).delete()
  }

  /**
   * Lets the claim of failed `items` go and moves them to their next try
   * (`retryDelayMs`, from the most attempts among them), counting the
   * attempt: never forgotten, `prune()` bounds how long they are tried. A
   * write that fails is logged, and the lease ends the claim.
   */
  async #retryLater(context: RunContext, items: HeldItem[]) {
    if (items.length === 0) return
    // Each item counts its own tries (Task 7 review m-3): a fresh item does
    // not take on a failing one's, and is not pruned with it. The wait
    // follows the most tried, so the owner's items go out together.
    const attempts = Math.max(0, ...items.map((item) => item.attempts)) + 1
    // From the time it failed (Task 7 review m-2): late in a long call, a
    // wait from the call's start would already be over.
    const next = new Date(this.#current(context).getTime() + retryDelayMs(attempts))
    try {
      await this.#mine(context, items).update({
        send_at: sqlDateTime(context.client, next),
        attempts: context.client.raw('?? + 1', ['attempts']),
        claimed_by: null,
        claimed_until: null,
      })
    } catch (error) {
      this.#log(
        'error',
        { items: items.map((item) => item.id), err: errorIds(error) },
        'adonis-inertia-notifications: putting a failed digest back failed; it ends with its lease'
      )
    }
  }

  /**
   * The time math, which the provider loads whenever digests are on.
   * Without it (a hand-built manager) this fails as `holdPlan()` does
   * (Task 6 review m-8): the sender puts the owner back, a reschedule
   * leaves the items where they are.
   */
  #zoneMath(): ZoneMath {
    const math = this.host.zoneMath()
    if (math === null) throw new Error('the time math is not loaded')
    return math
  }

  #log(level: 'error' | 'warn', fields: object, text: string) {
    try {
      this.logger?.[level](fields, text)
    } catch {
      // A logger that throws must not stop the other digests.
    }
  }
}

type RunContext = {
  client: QueryClientContract
  token: string
  now: Date
  digests: ResolvedInboxDigests
  facteur: FacteurLike
  notification: InboxDigestNotificationClass
  people: Map<string, Promise<PersonState>>
  translations: Map<string, Promise<Translation>>
  /** The classes of `digests.redeliver`, loaded once per run. */
  classes: Map<string, Promise<unknown>>
  /** Items a channel already sent, put back or forgot: an owner's later error leaves them. */
  handled: Set<number>
  /** The manager's clock when the run started: the run's `now` plus what went by since renews a lease. */
  startedAt: number
  /** The run's clock when this batch was claimed: its lease runs from then. */
  leasedFrom: number
  /** When an item's lease was last renewed (run clock), when after the claim. */
  renewed: Map<number, number>
  run: InboxDigestRun
}

/** How one channel of a send went, from Facteur's result. */
function statusOf(
  result: SendResult | undefined,
  channel: string
): { status: 'sent' | 'failed' | 'none'; failure: unknown } {
  const entry = result?.results?.find((one) => one.channel === channel)
  if (entry) {
    return entry.status === 'success'
      ? { status: 'sent', failure: null }
      : { status: 'failed', failure: entry.error ?? null }
  }
  if ((result?.failed ?? 0) > 0) return { status: 'failed', failure: null }
  // Facteur's `fake()` records the send without running a channel.
  if ((result?.success ?? 0) > 0) return { status: 'sent', failure: null }
  return { status: 'none', failure: null }
}

/**
 * The Facteur channels of `digests.channels` the class has no
 * `as<Channel>Message()` for: the provider refuses to boot with any.
 */
export function missingBuilders(
  notification: InboxDigestNotificationClass,
  config: ResolvedInboxConfig
): string[] {
  const { preferences, digests } = config
  if (preferences === null || digests === null) return []
  const channels = digests.channels.flatMap(
    (key) => preferences.channels.find((channel) => channel.key === key)?.via ?? []
  )
  const prototype = (notification as unknown as { prototype?: Record<string, unknown> }).prototype
  return [...new Set(channels)].filter((channel) => {
    const name = `as${channel.charAt(0).toUpperCase()}${channel.slice(1)}Message`
    return typeof prototype?.[name] !== 'function'
  })
}

/**
 * The Facteur channels of `digests.channels` the class builds but has no
 * `deliverBy` entry for (final review Minor 3): Facteur would never run
 * them, and every digest would end as "went through no channel". The
 * provider refuses to boot with any.
 */
export function missingDeliverBy(
  notification: InboxDigestNotificationClass,
  config: ResolvedInboxConfig
): string[] {
  const { preferences, digests } = config
  if (preferences === null || digests === null) return []
  const channels = digests.channels.flatMap(
    (key) => preferences.channels.find((channel) => channel.key === key)?.via ?? []
  )
  const deliverBy = (notification as unknown as { options?: { deliverBy?: unknown } }).options
    ?.deliverBy
  const entries =
    typeof deliverBy === 'object' && deliverBy !== null
      ? (deliverBy as Record<string, unknown>)
      : {}
  return [...new Set(channels)].filter((channel) => {
    const entry = entries[channel]
    return entry === undefined || entry === null || entry === false
  })
}

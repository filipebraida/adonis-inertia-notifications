// Adapted from inertiaui/notifications (src/Digest.php, src/Console/SendDigestsCommand.php), MIT,
// © Protone Media B.V.: the sender, its checks and its grouping cite `Digest.php` in their comments.
import type { Logger } from '@adonisjs/core/logger'
import type { EmitterService } from '@adonisjs/core/types'
import type { Database } from '@adonisjs/lucid/database'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { v7 } from 'uuid'

import type { Translator } from '../i18n.js'
import type { HeldLink } from '../inbox/inbox_manager.js'
import { isDeadlock, ownerScope, parseSqlDateTime, sqlDateTime } from '../inbox/inbox_query.js'
import type { InboxNotification } from '../inbox/models/inbox_notification.js'
import {
  preferenceCategory,
  undecided,
  verdict,
  type StoredPreferences,
} from '../inbox/preferences.js'
import type {
  InboxDigestNotificationClass,
  InboxDigestRun,
  InboxDigestSent,
  NotifiableRef,
  ResolvedInboxConfig,
  ResolvedInboxDigests,
} from '../types.js'
import type { InboxData } from '../wire.js'
import { errorIds, silencedAt, whoOf, type QuietNow } from './hold.js'
import { InboxDigestNotification } from './inbox_digest_notification.js'
import { buildDigest, type DigestSource } from './render.js'
import type { ZoneMath } from './zone_math.js'

/** For the package's tests: the seams of one `sendDue()` run. */
export const DIGEST_TEST_HOOKS: unique symbol = Symbol('digestTestHooks')

/** How many times the claim runs again after a deadlock (MySQL's range update). */
const CLAIM_ATTEMPTS = 5

/** What the sender needs of the inbox manager: its reads, its clock and its hooks. @internal */
export type DigestHost = {
  now(): number
  zoneMath(): ZoneMath | null
  /** The settings of the person's `('*', '*')` row of tenant `''`. */
  personSettings(
    client: QueryClientContract,
    owner: NotifiableRef
  ): Promise<Record<string, unknown>>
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
  at: Date
}

/** What one run knows of a person: read once, whatever their tenants. */
type PersonState = { quiet: QuietNow; zone: string; locale: string | undefined }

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
    if (load === null) {
      this.#notification = InboxDigestNotification
    } else {
      const loaded = await load()
      this.#notification = loaded.default
    }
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
    }
  }

  /**
   * Sends the digests that are due (REF `Digest::sendDue`), for at most
   * `limit` owners (an owner in a tenant; `digests.batch` by default),
   * those whose items came due first. `now` is the clock of the run (the
   * manager's by default).
   *
   * 1. **Claim**, portable on the three databases: one `UPDATE` sets a
   *    token of this run and a lease (`digests.lease`) on the due items of
   *    those owners that no live claim holds, then the items are read back
   *    by the token (write connection). Two runs at once never claim the
   *    same item; a deadlock runs the claim again. No row lock is held
   *    past that statement, so nothing is locked while a mail goes out.
   * 2. Per owner: still paused or outside the hours → the items move to
   *    when that ends (`moved`) and the claim is let go.
   * 3. `digests.notifiableOf(owner)`: `null` forgets the owner's items;
   *    one that throws lets the claim go (logged, with the hook's name):
   *    the next run tries again.
   * 4. Checks again (decision 16), with one read of the preferences, one
   *    of the mutes and `linkHeld()`: a category or channel switched off
   *    since, an item whose inbox row was removed (its row gone after it
   *    was stored; a row never stored is sent from the held data), an
   *    `unlessRead` item read since, a thread muted since. Items of one
   *    row show once, with the row's current data.
   * 5. Per channel, one digest through Facteur (`retries(3)`, never
   *    throwing): sent → its items are forgotten and `inbox:digest_sent`
   *    is emitted; failed → the claim is let go, `send_at` kept, and the
   *    next run sends it; every item left out → forgotten, nothing sent.
   *    A crash (or a failed delete) after the send leaves the claim until
   *    the lease ends: the digest goes again then (at least once, decision
   *    12).
   *
   * Items waiting for `unlessReadWithin()` or a push (Task 8) are let go as
   * claimed. Errors of one owner never stop the others.
   */
  async sendDue(options: { now?: Date; limit?: number } = {}): Promise<InboxDigestRun> {
    const run: InboxDigestRun = { owners: 0, sent: 0, left: 0, failed: 0, moved: 0 }
    const digests = this.config.digests
    if (digests === null) return run
    const limit = options.limit ?? digests.batch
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
    const token = v7()

    await this.#claim(client, token, now, limit, digests)
    const claimed = await this.#readClaimed(client, token)
    const byOwner = new Map<string, HeldItem[]>()
    for (const item of claimed) {
      const key = JSON.stringify([item.owner.type, item.owner.id, item.owner.tenantId ?? ''])
      byOwner.set(key, [...(byOwner.get(key) ?? []), item])
    }
    run.owners = byOwner.size

    const context: RunContext = {
      client,
      token,
      now,
      digests,
      facteur,
      notification,
      people: new Map(),
      translations: new Map(),
      run,
    }
    for (const items of byOwner.values()) {
      const owner = items[0].owner
      try {
        await this.#sendOwner(context, owner, items)
      } catch (error) {
        run.failed++
        this.#log(
          'error',
          { owner: whoOf(owner), items: items.map((item) => item.id), err: errorIds(error) },
          'adonis-inertia-notifications: sending a digest failed; its items wait for the next run'
        )
        await this.#release(context, items)
      }
    }
    return run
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
   * Forgets the held items whose send time is more than `days` ago (by
   * default `pruneAfterDays`): a sender that never ran, or an owner whose
   * digest kept failing. 0 without a query while digests are off.
   */
  async prune(days: number = this.config.pruneAfterDays): Promise<number> {
    if (this.config.digests === null) return 0
    const client = this.db.connection()
    const cutoff = sqlDateTime(client, new Date(this.host.now() - days * 24 * 60 * 60 * 1000))
    const deleted = await client
      .from(this.config.digestTable)
      .where('send_at', '<', cutoff)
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
    limit: number,
    digests: ResolvedInboxDigests
  ) {
    const table = this.config.digestTable
    const stamp = sqlDateTime(client, now)
    const until = sqlDateTime(client, new Date(now.getTime() + digests.lease * 1000))
    const due = <Q extends { where(...args: any[]): Q }>(query: Q): Q =>
      query
        .where('send_at', '<=', stamp)
        .where((free: any) => free.whereNull('claimed_until').orWhere('claimed_until', '<', stamp))
    for (let attempt = 1; ; attempt++) {
      try {
        const owners: Array<Record<string, string>> = await due(client.from(table))
          .select('notifiable_type', 'notifiable_id', 'tenant_id')
          .min('send_at as first_due')
          .groupBy('notifiable_type', 'notifiable_id', 'tenant_id')
          .orderBy('first_due')
          .limit(limit)
        if (owners.length === 0) return
        await this.#afterOwnersRead?.()
        await this.#beforeClaim?.(attempt)
        await due(client.from(table))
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
        return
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
      at: parseSqlDateTime(client, row.created_at) ?? new Date(this.host.now()),
    }))
  }

  async #sendOwner(context: RunContext, owner: NotifiableRef, items: HeldItem[]) {
    const { run, digests, now } = context
    // Task 8 sends these; until then they stay held, unclaimed.
    const later = items.filter((item) => item.kind !== 'digest')
    if (later.length > 0) await this.#release(context, later)
    const held = items.filter((item) => item.kind === 'digest')
    if (held.length === 0) return

    const person = await this.#person(context, owner)
    const math = this.host.zoneMath()
    if (math !== null && silencedAt(person.quiet, person.zone, math, now)) {
      const until = math.quietEndsAt(person.quiet, person.zone, now)
      await this.#mine(context, held).update({
        send_at: sqlDateTime(context.client, until),
        claimed_by: null,
        claimed_until: null,
      })
      run.moved += held.length
      return
    }

    let notifiable: unknown
    try {
      notifiable = await digests.notifiableOf(whoOf(owner))
    } catch (error) {
      run.failed++
      this.#log(
        'error',
        { owner: whoOf(owner), items: held.map((item) => item.id), err: errorIds(error) },
        'adonis-inertia-notifications: the "notifiableOf" hook threw or rejected; the digest waits for the next run'
      )
      await this.#release(context, held)
      return
    }
    if (notifiable === null || notifiable === undefined) {
      // No one to send to any more (decision 21): the owner's items go.
      const deleted = await context.client
        .from(this.config.digestTable)
        .where(ownerScope(owner))
        .delete()
      run.left += affected(deleted)
      return
    }

    const kept = await this.#recheck(context, owner, held)
    for (const channel of [...new Set(held.map((item) => item.channel))]) {
      const all = held.filter((item) => item.channel === channel)
      const sending = all.filter((item) => kept.has(item.id))
      if (sending.length === 0) {
        await this.#forget(context, all)
        run.left += all.length
        continue
      }
      await this.#sendChannel(context, owner, notifiable, channel, all, sending, kept, person)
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
    const groups = held.flatMap((item) => {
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
      const group = shown !== null ? shown.groupKey : item.group
      if (group !== null && muted.has(group)) continue
      kept.set(item.id, shown)
    }
    return kept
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
        inboxUrl: digests.inboxUrl,
        preferencesUrl: digests.preferencesUrl,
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
    if (status === 'failed') {
      run.failed++
      this.#log(
        'error',
        { owner: whoOf(owner), channel, items: ids, err: errorIds(failure) },
        'adonis-inertia-notifications: a digest failed to send; its items wait for the next run'
      )
      await this.#release(context, all)
      return
    }
    try {
      await this.#beforeForget?.()
      await this.#forget(context, all)
    } catch (error) {
      // The claim stays until the lease ends: the digest goes again then.
      this.#log(
        'error',
        { owner: whoOf(owner), channel, items: ids, err: errorIds(error) },
        'adonis-inertia-notifications: forgetting the items of a sent digest failed; they are sent again once the claim ends'
      )
    }
    run.left += all.length - sending.length
    if (status === 'none') {
      run.left += sending.length
      this.#log(
        'warn',
        { owner: whoOf(owner), channel, items: ids },
        'adonis-inertia-notifications: a digest went through no channel (no target, or the class skipped it); its items are forgotten'
      )
      return
    }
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

  /** The person's pause, hours, zone and locale: asked once per run, whatever their tenants. */
  #person(context: RunContext, owner: NotifiableRef): Promise<PersonState> {
    const key = JSON.stringify([owner.type, owner.id])
    let state = context.people.get(key)
    if (state === undefined) {
      state = (async () => {
        const settings = await this.host.personSettings(context.client, owner)
        return {
          quiet: this.host.quietOf(settings, context.now.getTime()),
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

  /** Lets the claim of `items` go; one that fails is logged and ends with the lease. */
  async #release(context: RunContext, items: HeldItem[]) {
    try {
      await this.#mine(context, items).update({ claimed_by: null, claimed_until: null })
    } catch (error) {
      this.#log(
        'error',
        { items: items.map((item) => item.id), err: errorIds(error) },
        'adonis-inertia-notifications: letting a digest claim go failed; it ends with its lease'
      )
    }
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

// Adapted from inertiaui/notifications (src/Announcement.php: publishing, its guards and the
// audiences; src/Models/InboxAnnouncement.php: `audiencesOf`, `scopeVisibleTo`), MIT,
// © Protone Media B.V. Editing and withdrawing are ours.
import type { Logger } from '@adonisjs/core/logger'
import type { Database } from '@adonisjs/lucid/database'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import { v7 } from 'uuid'

import {
  E_INBOX_ANNOUNCEMENT_KEY_BUSY,
  E_INBOX_ANNOUNCEMENTS_OFF,
  E_INBOX_FIELD_TOO_LONG,
  E_INBOX_INVALID_MESSAGE,
} from '../errors.js'
import type { InboxMessage } from '../inbox/inbox_message.js'
import { INBOX_TEST_HOOKS } from '../inbox/internal.js'
import { afterOutermostCommit, isNested } from '../inbox/transactions.js'
import {
  checkFieldLengths,
  MAX_OWNER_LENGTH,
  ownerScope,
  isSqlite,
  pruneCutoff,
  sqlDateTime,
} from '../inbox/inbox_query.js'
import {
  INBOX_CHANNEL,
  isLockedCategory,
  preferenceCategory,
  undecided,
  verdict,
  type StoredPreferences,
} from '../inbox/preferences.js'
import type { NotifiableRef, ResolvedInboxAnnouncements, ResolvedInboxConfig } from '../types.js'
import type { AnnouncementMessage } from '../wire.js'
import {
  evaluateAudiences,
  formatAudience,
  AUDIENCE_WARNINGS_KEPT,
  OnceLog,
  type AnnouncementAudience,
} from './audiences.js'
import {
  scopeFits,
  scopeTenant,
  toAnnouncementRow,
  visibleAnnouncements,
  whereLive,
  type AnnouncementQuery,
  type AnnouncementRow,
  type AnnouncementScope,
} from './visibility.js'
import { InboxAnnouncement } from './models/inbox_announcement.js'

export type AnnouncementOptions = {
  /** `null` (or absent) for everyone; a name of `announcements.audiences`, alone or with parameters. */
  audience?: AnnouncementAudience
  /** The tenant it shows in; `null` (or absent) for every tenant. */
  tenantId?: string | number | null
  /** It stops showing at this instant, strictly after now; `null` (or absent) without an end. */
  expiresAt?: Date | null
  /** Makes publishing idempotent: a second publish with the key answers the first. */
  key?: string | null
}

/** Tells the open pages about a publication, an edit or a withdrawal, once committed, with the tenant it shows in (`null` for every tenant). */
export type AnnouncementAnnouncer = (
  message: AnnouncementMessage,
  tenantId: string | null
) => void | Promise<void>

export type AnnouncementHost = {
  now(): number
  storedPreferences(client: QueryClientContract, owner: NotifiableRef): Promise<StoredPreferences>
}

const CHUNK = 500

/** States prune deletes per transaction, so row locks are never held through all of an announcement's states. */
const STATE_BATCH = 1000

const ANNOUNCEMENT_TYPE = 'announcement'

/** The type of an announcement being withdrawn or pruned: ended already, its states still going. */
const WITHDRAWN_TYPE = 'withdrawn'

/** The first builder method of `message` that an announcement refuses, or `null`. Per-recipient or per-delivery builders (key, once, group, collapse, push, toast, quiet, mention, action results, actor, type) make no sense for one shared row. */
function refusedBuilder(message: InboxMessage): string | null {
  const data = message.toData()
  if (message.getKey() !== null) return 'key()'
  if (message.getOnce() !== null) return 'once()'
  if (message.getCollapseMinutes() !== null) return 'collapse()'
  if (message.getGroup() !== null) return 'group()'
  if (message.getWaitingChannels().length > 0) return 'unlessReadWithin()'
  if (message.wantsPush()) return 'push()'
  if (data.toast !== null) return 'toast()'
  if (message.isQuiet()) return 'quiet()'
  if (message.isMention()) return 'mention()'
  if (data.actions.some((action) => action.result !== null)) return 'an action with result()'
  if (data.actor !== null) return 'actor()'
  if (message.getType() !== null || message.isCritical()) return 'type() or from()'
  return null
}

/** Publishing, editing and withdrawing announcements, as `inbox.announcements`. While `announcements` is not in the config, `publish()`, `update()` and `withdraw()` throw `E_INBOX_ANNOUNCEMENTS_OFF`; `prune()` and `forgetOwner()` answer 0 and reads answer nothing, without a query. */
export class AnnouncementManager {
  #announcer: AnnouncementAnnouncer | null = null
  #warned: OnceLog
  #afterPruneChoice: (() => Promise<void>) | null = null
  #stateBatch = STATE_BATCH
  #afterStateBatch: (() => Promise<void>) | null = null

  constructor(
    protected config: ResolvedInboxConfig,
    protected db: Database,
    protected host: AnnouncementHost,
    protected logger?: Logger
  ) {
    this.#warned = new OnceLog(AUDIENCE_WARNINGS_KEPT, () => host.now())
  }

  useAnnouncer(announcer: AnnouncementAnnouncer | null): void {
    this.#announcer = announcer
  }

  [INBOX_TEST_HOOKS]() {
    return {
      setAfterPruneChoice: (hook: (() => Promise<void>) | null) => {
        this.#afterPruneChoice = hook
      },
      setStateBatch: (size: number) => {
        this.#stateBatch = size
      },
      setAfterStateBatch: (hook: (() => Promise<void>) | null) => {
        this.#afterStateBatch = hook
      },
    }
  }

  now(): Date {
    return new Date(this.host.now())
  }

  get enabled(): boolean {
    return this.config.announcements !== null
  }

  /**
   * Stores an announcement for everyone, a tenant (`tenantId`) or an audience of the config
   * (`audience: ['role', 'admin']`), and tells the open pages once it is committed.
   *
   * The message takes `body`, `icon`, `image`, `url`, `toRoute`, actions without a result,
   * `category` and `with`; any other builder throws `E_INBOX_INVALID_MESSAGE`, as does an invalid
   * `expiresAt` (it must be after now and within the year 9999) or audience parameter. An audience
   * not in `announcements.audiences` throws `E_INBOX_UNKNOWN_AUDIENCE`; a field over its column
   * width, `E_INBOX_FIELD_TOO_LONG`.
   *
   * `key` makes it idempotent: publishing a key again answers the stored announcement. A key is
   * global across tenants: reusing one of another tenant's announcement throws
   * `E_INBOX_INVALID_MESSAGE`, so name keys per tenant. A key held by an announcement this publish
   * cannot read yet (committed after the app's transaction snapshot) throws
   * `E_INBOX_ANNOUNCEMENT_KEY_BUSY`, having written nothing: publish again in a new transaction.
   */
  async publish(
    message: InboxMessage,
    options: AnnouncementOptions = {}
  ): Promise<InboxAnnouncement> {
    const settings = this.#settings()
    checkOptions('publish', options, PUBLISH_OPTIONS)
    this.#checkMessage('publish', message)
    const audience = formatAudience(options.audience, settings.audiences)
    const tenantId = tenantOf(options.tenantId)
    const key = options.key ?? null
    if (key !== null && (typeof key !== 'string' || key.trim() === '')) {
      throw new E_INBOX_INVALID_MESSAGE([
        'announcement key: must be a non-blank string (leave it out to publish without one)',
      ])
    }
    checkFieldLengths({ key, category: message.getCategory() })
    const now = new Date(this.host.now())
    const expiresAt = expiryOf(options.expiresAt, now)

    const trx = message.getTransaction()
    const client = trx ?? this.db.connection(undefined, { mode: 'write' })
    const id = v7({ msecs: now.getTime() })
    const stamp = sqlDateTime(client, now)
    const row = {
      id,
      unique_key: key,
      audience,
      tenant_id: tenantId,
      type: ANNOUNCEMENT_TYPE,
      category: message.getCategory(),
      data: JSON.stringify(message.toData()),
      expires_at: expiresAt === null ? null : expiresAt.getTime(),
      created_at: stamp,
      updated_at: stamp,
    }
    const table = this.config.announcementsTable
    let stored: InboxAnnouncement
    if (key === null) {
      await client.table(table).insert(row)
      stored = await this.#query(client).where('id', id).firstOrFail()
    } else {
      // Two publishes of one key racing settle on the unique index: the loser reads the winner's
      // row. In the app's transaction the read locks it, since a plain read sees a snapshot that
      // may predate the winner's commit.
      await client.knexQuery().table(table).insert(row).onConflict(['unique_key']).ignore()
      const byKey = this.#query(client).where('unique_key', key)
      if (trx !== null && !isSqlite(client)) byKey.forShare()
      const found = await byKey.first()
      if (found === null) {
        throw new E_INBOX_ANNOUNCEMENT_KEY_BUSY([key])
      }
      if (found.id !== id) {
        if (found.tenantId !== tenantId) {
          throw new E_INBOX_INVALID_MESSAGE([
            `announcements.publish: the key "${key}" is used by an announcement of another tenant (keys are global across tenants)`,
          ])
        }
        return found
      }
      stored = found
    }
    await this.#announceAfter(trx, { event: 'announcement', id, action: 'published' }, [tenantId])
    return stored
  }

  /** Edits an announcement, found by its id or key: with a message, its content and category. Each option given replaces the announcement's (`null` clears one); an option left out or `undefined` keeps it. The id and each person's state are kept. Checked as `publish()` checks. `null` when none is found. The open pages are told once committed. */
  async update(
    idOrKey: string,
    message: InboxMessage | null,
    options: Omit<AnnouncementOptions, 'key'> = {}
  ): Promise<InboxAnnouncement | null> {
    const settings = this.#settings()
    checkOptions('update', options, UPDATE_OPTIONS)
    const patch: Record<string, unknown> = {}
    if (message !== null) {
      this.#checkMessage('update', message)
      checkFieldLengths({ category: message.getCategory() })
    }
    // `undefined` keeps the stored value: an optional form field passed through must never clear
    // the audience, tenant or end. Only `null` clears one.
    if (options.audience !== undefined) {
      patch.audience = formatAudience(options.audience, settings.audiences)
    }
    if (options.tenantId !== undefined) patch.tenant_id = tenantOf(options.tenantId)
    const now = new Date(this.host.now())
    const expiresAt = options.expiresAt !== undefined ? expiryOf(options.expiresAt, now) : undefined

    const trx = message?.getTransaction() ?? null
    const client = trx ?? this.db.connection(undefined, { mode: 'write' })
    const found = await this.#lookup(client, idOrKey)
    if (found === null) return null
    if (message !== null) {
      patch.category = message.getCategory()
      patch.data = JSON.stringify(message.toData())
    }
    if (expiresAt !== undefined) {
      patch.expires_at = expiresAt === null ? null : expiresAt.getTime()
    }
    patch.updated_at = sqlDateTime(client, now)
    await client
      .from(this.config.announcementsTable)
      .where('id', found.id)
      .where('type', ANNOUNCEMENT_TYPE)
      .update(patch)
    const stored = await this.#query(client)
      .where('id', found.id)
      .where('type', ANNOUNCEMENT_TYPE)
      .first()
    if (stored === null) return null
    await this.#announceAfter(trx, { event: 'announcement', id: found.id, action: 'updated' }, [
      found.tenantId,
      stored.tenantId,
    ])
    return stored
  }

  /**
   * Withdraws an announcement, found by its id or key, from everyone: each person's state, then the
   * announcement. `false` when none is found.
   *
   * The first transaction locks the row and ends it (`#end`), and the open pages are told once that
   * commits: from then on no read shows it and its key publishes anew. The states then go in
   * transactions of at most `STATE_BATCH`, so no lock is held through one unbounded delete. A
   * withdrawal that stops midway is finished by the next `prune()`.
   */
  async withdraw(idOrKey: string): Promise<boolean> {
    this.#settings()
    const write = this.db.connection(undefined, { mode: 'write' })
    // Found first without a lock, then locked by id in each transaction: on MySQL a locking read
    // that finds nothing locks the gap and would hold every publish up.
    const seen = await this.#lookup(write, idOrKey)
    if (seen === null) return false
    const batch = this.#stateBatch
    let ended = false
    for (;;) {
      const step = await write.transaction(async (trx) => {
        // Locked before anything is deleted: a person's action holding the row is waited for, and
        // one that comes later finds it ended.
        const found = isSqlite(trx)
          ? await this.#query(trx).where('id', seen.id).first()
          : await this.#query(trx).where('id', seen.id).forUpdate().first()
        if (found === null) return { done: true, ended: false, tenantId: null }
        const ends = found.type !== WITHDRAWN_TYPE
        if (ends) await this.#end(trx, [found.id])
        const keys = trx
          .from(this.config.announcementStatesTable)
          .where('announcement_id', found.id)
          .select('announcement_id', 'notifiable_type', 'notifiable_id')
          .orderBy(['notifiable_type', 'notifiable_id'])
          .limit(batch)
        if (!isSqlite(trx)) keys.forUpdate()
        const rows = (await keys) as Array<Record<string, unknown>>
        await deleteStates(trx, this.config.announcementStatesTable, rows)
        if (rows.length === batch) return { done: false, ended: ends, tenantId: found.tenantId }
        await trx.from(this.config.announcementsTable).where('id', found.id).delete()
        return { done: true, ended: ends, tenantId: found.tenantId }
      })
      if (step.ended) {
        ended = true
        await this.#announce({ event: 'announcement', id: seen.id, action: 'withdrawn' }, [
          step.tenantId,
        ])
      }
      if (step.done) break
      await this.#afterStateBatch?.()
    }
    return ended
  }

  /** Ends the announcements `ids` (locked by the caller) before their states go, so no read shows one from this commit on: an end that is now unless it ended already, the key freed, and the type `withdrawn`, which `find()`, `update()` and `withdraw()` pass over. */
  async #end(trx: QueryClientContract, ids: string[]): Promise<void> {
    const now = this.host.now()
    const table = this.config.announcementsTable
    await trx.from(table).whereIn('id', ids).update({ type: WITHDRAWN_TYPE, unique_key: null })
    await trx
      .from(table)
      .whereIn('id', ids)
      .where((q) => q.whereNull('expires_at').orWhere('expires_at', '>', now))
      .update({ expires_at: now })
  }

  /**
   * Deletes the announcements that ended and those published more than `days` ago (default
   * `pruneAfterDays`), each with every person's state, and answers how many went. `inbox:prune`
   * calls it.
   *
   * The rows are chosen without a lock; each transaction then locks those still there by id (on
   * MySQL a locking read of a missing id would lock the gap), checks them again, and deletes at
   * most `STATE_BATCH` states, the rows only once none is left. The first transaction ends the
   * chosen rows (`#end`), so one still live shows to nobody meanwhile and a prune that stops midway
   * leaves them ended. One edited back to life meanwhile is kept. On SQLite, states whose
   * announcement is gone go too. 0 without a query while announcements are off.
   */
  async prune(days: number = this.config.pruneAfterDays): Promise<number> {
    const now = this.host.now()
    const before = pruneCutoff(now, days)
    if (this.config.announcements === null) return 0
    const write = this.db.connection(undefined, { mode: 'write' })
    const cutoff = sqlDateTime(write, before)
    const table = this.config.announcementsTable
    const states = this.config.announcementStatesTable
    const due = <Q extends AnnouncementQuery>(query: Q): Q =>
      query.where((q) =>
        q
          .where((e) => e.whereNotNull('expires_at').where('expires_at', '<=', now))
          .orWhere('created_at', '<', cutoff)
      ) as Q
    const idsOf = (rows: Array<Record<string, unknown>>, column = 'id') =>
      rows.map((row) => String(row[column]))
    const chosen = idsOf(await due(write.from(table).select('id') as AnnouncementQuery))
    await this.#afterPruneChoice?.()

    const batch = this.#stateBatch
    let removed = 0
    for (let i = 0; i < chosen.length; i += CHUNK) {
      let pending = chosen.slice(i, i + CHUNK)
      let ended = false
      while (pending.length > 0) {
        const step = await write.transaction(async (trx) => {
          const sqlite = isSqlite(trx)
          const there = sqlite
            ? pending
            : idsOf(await trx.from(table).whereIn('id', pending).select('id'))
          if (there.length === 0) return { left: [], gone: 0 }
          const lock = due(trx.from(table).whereIn('id', there).select('id') as AnnouncementQuery)
          if (!sqlite) lock.orderBy('id').forUpdate()
          const locked = idsOf(await lock)
          if (locked.length === 0) return { left: [], gone: 0 }
          // Ended before any state goes: a live over-age one would otherwise show again, unread, to
          // people whose state went.
          if (!ended) await this.#end(trx, locked)
          // At most `batch` states in key order, read with a lock on MySQL and Postgres so it sees
          // a state an action committed while prune waited. Under REPEATABLE READ the scan takes
          // next-key locks, short and only after the announcement rows are held. The delete names
          // each key.
          const keys = trx
            .from(states)
            .whereIn('announcement_id', locked)
            .select('announcement_id', 'notifiable_type', 'notifiable_id')
            .orderBy(['announcement_id', 'notifiable_type', 'notifiable_id'])
            .limit(batch)
          if (!sqlite) keys.forUpdate()
          const found = (await keys) as Array<Record<string, unknown>>
          await deleteStates(trx, states, found)
          if (found.length === batch) return { left: locked, gone: 0 }
          await trx.from(table).whereIn('id', locked).delete()
          return { left: [], gone: locked.length }
        })
        removed += step.gone
        pending = step.left
        ended = true
        if (pending.length > 0) await this.#afterStateBatch?.()
      }
    }

    // States whose announcement is gone (SQLite, no cascade). Postgres and MySQL keep the foreign
    // key: no scan there.
    if (!isSqlite(write)) return removed
    const orphans = idsOf(
      await write
        .from(states)
        .distinct(`${states}.announcement_id`)
        .leftJoin(table, `${table}.id`, `${states}.announcement_id`)
        .whereNull(`${table}.id`),
      'announcement_id'
    )
    for (let i = 0; i < orphans.length; i += CHUNK) {
      await write
        .from(states)
        .whereIn('announcement_id', orphans.slice(i, i + CHUNK))
        .delete()
    }
    return removed
  }

  /** Forgets the person's state of every announcement, in every tenant, and answers how many rows went. For account deletion. The announcements stay. */
  async forgetOwner(target: NotifiableRef): Promise<number> {
    if (this.config.announcements === null) return 0
    const deleted: unknown = await this.db
      .connection(undefined, { mode: 'write' })
      .from(this.config.announcementStatesTable)
      .where({ notifiable_type: target.type, notifiable_id: target.id })
      .delete()
    return Number(Array.isArray(deleted) ? deleted[0] : deleted)
  }

  /** An announcement by its id, else by its key; `null` when there is none or it is being withdrawn. */
  async find(idOrKey: string): Promise<InboxAnnouncement | null> {
    if (this.config.announcements === null) return null
    return this.#lookup(this.db.connection(), idOrKey)
  }

  /** What one read of `target` needs to tell which announcements it sees, built once per read and passed on to the list, counts and revision. `null` when no live announcement is in the tenant read. Each distinct audience's predicate is called once (`evaluateAudiences`, which fails closed); preferences are read once when a live announcement has a category the person could switch off (a failed read is logged and hides nothing). `null` while announcements are off. */
  async scopeFor(
    target: NotifiableRef,
    client?: QueryClientContract
  ): Promise<AnnouncementScope | null> {
    const settings = this.config.announcements
    if (settings === null) return null
    ownerScope(target)
    const reader = client ?? this.db.connection()
    const now = new Date(this.host.now())
    const tenantId = scopeTenant(target)
    const table = this.config.announcementsTable
    const live = (await whereLive(
      reader.from(table).distinct(`${table}.audience`, `${table}.category`) as AnnouncementQuery,
      table,
      now,
      tenantId
    )) as Array<{ audience: string | null; category: string | null }>
    if (live.length === 0) return null

    const stored = [
      ...new Set(live.flatMap((row) => (row.audience === null ? [] : [row.audience]))),
    ]
    const failed: string[] = []
    const audiences =
      stored.length === 0
        ? []
        : await evaluateAudiences(stored, settings.audiences, target, this.logger, this.#warned, {
            timeout: settings.audienceTimeout,
            failed,
          })
    const categories = [
      ...new Set(live.flatMap((row) => (row.category === null ? [] : [row.category]))),
    ]
    const switchedOff = await this.#switchedOff(reader, target, categories)
    return {
      owner: { type: target.type, id: target.id },
      now,
      tenantId,
      audiences,
      switchedOff,
      ...(failed.length > 0 ? { unsure: failed } : {}),
    }
  }

  /** `scopeFor()` for an action that then writes: read on the primary, so an announcement published a moment ago is not a 404 behind a lagging replica. A read that fails is logged once an hour and answers `null`: the action goes on for notifications, and an announcement id is not found (fail closed). */
  async scopeForAction(target: NotifiableRef): Promise<AnnouncementScope | null> {
    const { scope } = await this.actionScope(target)
    return scope
  }

  /**
   * `scopeForAction()`, with whether its read failed: an id that is not a notification is then not
   * known to be gone.
   *
   * @internal
   */
  async actionScope(
    target: NotifiableRef
  ): Promise<{ scope: AnnouncementScope | null; failed: boolean }> {
    if (this.config.announcements === null) return { scope: null, failed: false }
    try {
      return { scope: await this.scopeFor(target, this.writeClient()), failed: false }
    } catch (error) {
      const code = (error as { code?: unknown })?.code
      if (this.#warned.first(`scope\u0000${String(code)}`)) {
        try {
          this.logger?.error(
            {
              owner: { type: target.type, id: target.id, tenantId: target.tenantId ?? null },
              code,
            },
            'adonis-inertia-notifications: reading the announcement scope of an action failed; the action goes on without announcements'
          )
        } catch {
          // A logger that throws: nothing more to do.
        }
      }
      return { scope: null, failed: true }
    }
  }

  /**
   * Whether `id` is an announcement of the scope's tenant whose audience failed to answer in that
   * read: hidden, but not known to be for someone else, so an action on it is not a 404. Other
   * filters still apply.
   *
   * @internal
   */
  async undecided(id: string, scope: AnnouncementScope | null): Promise<boolean> {
    if (scope === null || !scope.unsure || scope.unsure.length === 0) return false
    const a = this.config.announcementsTable
    const owner = { ...scope.owner, tenantId: scope.tenantId }
    const row = await visibleAnnouncements(this.writeClient(), this.#tables(), owner, {
      ...scope,
      audiences: scope.unsure,
    })
      .where(`${a}.id`, id)
      .whereIn(`${a}.audience`, scope.unsure)
      .first()
    return row !== null && row !== undefined
  }

  /** @internal */
  writeClient(): QueryClientContract {
    return this.db.connection(undefined, { mode: 'write' })
  }

  /** The announcement `id` as `target` sees it, with its state, or `null`. No query when `scope` is `null`. */
  async findVisible(
    target: NotifiableRef,
    id: string,
    scope: AnnouncementScope | null,
    client?: QueryClientContract
  ): Promise<AnnouncementRow | null> {
    if (scope === null || this.config.announcements === null) return null
    if (!scopeFits(scope, target)) return null
    const reader = client ?? this.db.connection()
    const row = await visibleAnnouncements(reader, this.#tables(), target, scope)
      .where(`${this.config.announcementsTable}.id`, id)
      .first()
    return row ? toAnnouncementRow(reader, row) : null
  }

  /** Every announcement `target` sees now, newest first. What the testing helpers read. */
  async visibleTo(target: NotifiableRef): Promise<AnnouncementRow[]> {
    const scope = await this.scopeFor(target)
    if (scope === null) return []
    const reader = this.db.connection()
    const rows = await visibleAnnouncements(reader, this.#tables(), target, scope).orderBy(
      `${this.config.announcementsTable}.id`,
      'desc'
    )
    return rows.map((row: Record<string, unknown>) => toAnnouncementRow(reader, row))
  }

  #tables() {
    return {
      announcements: this.config.announcementsTable,
      states: this.config.announcementStatesTable,
    }
  }

  /** The categories among `categories` that `target` switched off for the inbox: none without preferences, or for a locked category. */
  async #switchedOff(
    client: QueryClientContract,
    target: NotifiableRef,
    categories: string[]
  ): Promise<string[]> {
    const { preferences } = this.config
    if (!preferences || categories.length === 0) return []
    const decided = categories.flatMap((category) => {
      if (isLockedCategory(this.config.categories, category)) return []
      const entry = preferenceCategory(preferences, category)
      const channel = undecided(preferences, entry, INBOX_CHANNEL)
      return channel === true ? [] : [{ category, entry: entry!, channel }]
    })
    if (decided.length === 0) return []
    let stored: StoredPreferences
    try {
      stored = await this.host.storedPreferences(client, target)
    } catch (error) {
      try {
        this.logger?.error(
          {
            owner: { type: target.type, id: target.id, tenantId: target.tenantId ?? null },
            code: (error as { code?: unknown })?.code,
          },
          'adonis-inertia-notifications: reading preferences for the announcements failed, hiding none'
        )
      } catch {
        // A logger that throws: nothing more to do.
      }
      return []
    }
    return decided
      .filter(({ entry, channel }) => !verdict(stored, entry, channel))
      .map(({ category }) => category)
  }

  #settings(): ResolvedInboxAnnouncements {
    if (this.config.announcements === null) throw new E_INBOX_ANNOUNCEMENTS_OFF()
    return this.config.announcements
  }

  #checkMessage(method: 'publish' | 'update', message: InboxMessage): void {
    const refused = refusedBuilder(message)
    if (refused !== null) {
      throw new E_INBOX_INVALID_MESSAGE([
        `announcements.${method}: an announcement cannot use ${refused}`,
      ])
    }
  }

  #query(client: QueryClientContract) {
    return InboxAnnouncement.query({ client })
  }

  async #lookup(client: QueryClientContract, idOrKey: string): Promise<InboxAnnouncement | null> {
    const query = (column: string) =>
      this.#query(client).where(column, idOrKey).where('type', ANNOUNCEMENT_TYPE).first()
    return (await query('id')) ?? query('unique_key')
  }

  async #announceAfter(
    trx: TransactionClientContract | null,
    message: AnnouncementMessage,
    tenants: Array<string | null>
  ): Promise<void> {
    if (trx === null) return this.#announce(message, tenants)
    // A savepoint's release is no commit: pages would fetch it before the outer transaction
    // commits, get a 404 and drop it. Told once the outermost one committed.
    trx.after('commit', () => {
      if (!isNested(trx)) return this.#announce(message, tenants)
      afterOutermostCommit(trx, () => void this.#announce(message, tenants))
    })
  }

  /** Calls the announcer once per distinct tenant. A failing announcer is logged (identifiers only) and never fails the write. */
  async #announce(message: AnnouncementMessage, tenants: Array<string | null>): Promise<void> {
    const announcer = this.#announcer
    if (announcer === null) return
    for (const tenantId of new Set(tenants)) {
      try {
        await announcer(message, tenantId)
      } catch (error) {
        try {
          this.logger?.error(
            {
              announcement: message.id,
              action: message.action,
              code: (error as { code?: unknown })?.code,
            },
            'adonis-inertia-notifications: telling the open pages about an announcement failed'
          )
        } catch {
          // A logger that throws: nothing more to do.
        }
      }
    }
  }
}

const PUBLISH_OPTIONS = ['audience', 'tenantId', 'expiresAt', 'key']
const UPDATE_OPTIONS = ['audience', 'tenantId', 'expiresAt']

/** Refuses an option `method` does not know: a leftover `tenant:` spread from a form was ignored, which published to every tenant. */
function checkOptions(method: 'publish' | 'update', options: object, known: string[]): void {
  const unknown = Object.keys(options ?? {}).find((name) => !known.includes(name))
  if (unknown === undefined) return
  const hint = unknown === 'tenant' ? ' (use tenantId)' : ''
  throw new E_INBOX_INVALID_MESSAGE([
    `announcements.${method}: unknown option "${unknown}"${hint}; it takes ${known.join(', ')}`,
  ])
}

function tenantOf(tenant: AnnouncementOptions['tenantId']): string | null {
  if (tenant === null || tenant === undefined) return null
  if (typeof tenant === 'number' && !Number.isFinite(tenant)) {
    throw new E_INBOX_INVALID_MESSAGE(['announcement tenantId: a number must be finite'])
  }
  if (typeof tenant !== 'string' && typeof tenant !== 'number') {
    throw new E_INBOX_INVALID_MESSAGE(['announcement tenantId: must be a string, a number or null'])
  }
  const value = String(tenant)
  if (value === '') {
    throw new E_INBOX_INVALID_MESSAGE([
      'announcement tenantId: must not be empty (null shows it in every tenant)',
    ])
  }
  if (value.length > MAX_OWNER_LENGTH) {
    throw new E_INBOX_FIELD_TOO_LONG(['tenantId', value.length, MAX_OWNER_LENGTH])
  }
  return value
}

function expiryOf(expiresAt: Date | null | undefined, now: Date): Date | null {
  if (expiresAt === null || expiresAt === undefined) return null
  if (!(expiresAt instanceof Date) || Number.isNaN(expiresAt.getTime())) {
    throw new E_INBOX_INVALID_MESSAGE(['announcement expiresAt: must be a valid Date'])
  }
  if (expiresAt.getTime() <= now.getTime()) {
    throw new E_INBOX_INVALID_MESSAGE([
      'announcement expiresAt: must be after now (an end that is now is already gone)',
    ])
  }
  // `expires_at` is a BIGINT, which holds later instants, but the year 9999 stays the latest end,
  // as documented.
  if (expiresAt.getFullYear() > 9999 || expiresAt.getUTCFullYear() > 9999) {
    throw new E_INBOX_INVALID_MESSAGE([
      'announcement expiresAt: must be within the year 9999 (no end at all: leave it out)',
    ])
  }
  return expiresAt
}

async function deleteStates(
  trx: QueryClientContract,
  table: string,
  found: Array<Record<string, unknown>>
): Promise<void> {
  const groups = new Map<string, { announcement: string; type: string; ids: string[] }>()
  for (const row of found) {
    const announcement = String(row.announcement_id)
    const type = String(row.notifiable_type)
    const name = `${announcement}\u0000${type}`
    const group = groups.get(name) ?? { announcement, type, ids: [] }
    group.ids.push(String(row.notifiable_id))
    groups.set(name, group)
  }
  for (const group of groups.values()) {
    await trx
      .from(table)
      .where({ announcement_id: group.announcement, notifiable_type: group.type })
      .whereIn('notifiable_id', group.ids)
      .delete()
  }
}

// Adapted from inertiaui/notifications (src/Announcement.php: publishing, its guards and the
// audiences; src/Models/InboxAnnouncement.php: `audiencesOf`, `scopeVisibleTo`), MIT,
// © Protone Media B.V. Editing and withdrawing are ours (decision 9 of Stage 7).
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

/** How `publish()` reaches people: who, where and until when; and its idempotency key. */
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

/**
 * Tells the open pages about a publication, an edit or a withdrawal, once
 * committed, with the tenant the announcement shows in (`null` for every
 * tenant). Plugged in by the realtime part (Task 4); nothing until then.
 */
export type AnnouncementAnnouncer = (
  message: AnnouncementMessage,
  tenantId: string | null
) => void | Promise<void>

/** What the announcements need of the inbox manager that holds them. */
export type AnnouncementHost = {
  /** The manager's clock (`testing.setClock`). */
  now(): number
  /**
   * The owner's preference rows in its tenant, read in a savepoint of
   * `client` when it is a transaction (the inbox manager's one read).
   */
  storedPreferences(client: QueryClientContract, owner: NotifiableRef): Promise<StoredPreferences>
}

/** Ids per `IN (...)` list of the upkeep. */
const CHUNK = 500

/**
 * States prune deletes per transaction: the row locks of an announcement
 * are held through one bounded delete, never through all its states.
 */
const STATE_BATCH = 1000

/** The type every announcement is stored with: it has no type of its own (decision 12). */
const ANNOUNCEMENT_TYPE = 'announcement'

/**
 * The type of an announcement being withdrawn or pruned, ended already,
 * whose states are still going (Final re-review I-1).
 */
const WITHDRAWN_TYPE = 'withdrawn'

/**
 * The first builder method of `message` that an announcement refuses
 * (decision 12), by its name; `null` when there is none. A key, once key,
 * group or collapse is per recipient; a push, toast, quiet or mention is
 * about one delivery; an action's result is stored per person; and an
 * announcement has no actor and the fixed type `announcement`.
 */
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

/**
 * Publishing, editing and withdrawing announcements (Stage 7), reached as
 * `inbox.announcements`. While `announcements` is not in the config,
 * `publish()`, `update()` and `withdraw()` throw
 * `E_INBOX_ANNOUNCEMENTS_OFF`; `prune()` and `forgetOwner()` answer 0 and
 * every read answers nothing, without a query.
 */
export class AnnouncementManager {
  #announcer: AnnouncementAnnouncer | null = null
  /** The broken audiences already logged, by name and failure (bounded; forgotten after an hour). */
  #warned: OnceLog
  /** Test hook: runs between prune's choice of the rows and their lock. */
  #afterPruneChoice: (() => Promise<void>) | null = null
  /** States deleted per transaction of prune (a test hook makes it small). */
  #stateBatch = STATE_BATCH
  /** Test hook: runs after each committed batch of states that left more to delete. */
  #afterStateBatch: (() => Promise<void>) | null = null

  constructor(
    protected config: ResolvedInboxConfig,
    protected db: Database,
    protected host: AnnouncementHost,
    protected logger?: Logger
  ) {
    this.#warned = new OnceLog(AUDIENCE_WARNINGS_KEPT, () => host.now())
  }

  /**
   * Plugs in what tells the open pages (`null` takes it out).
   *
   * @internal
   */
  useAnnouncer(announcer: AnnouncementAnnouncer | null): void {
    this.#announcer = announcer
  }

  /** @internal */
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

  /**
   * The manager's clock (`testing.setClock`), for `inbox:announce --expires 7d`.
   *
   * @internal
   */
  now(): Date {
    return new Date(this.host.now())
  }

  /** Whether announcements are on (`announcements` in the config). */
  get enabled(): boolean {
    return this.config.announcements !== null
  }

  /**
   * Stores an announcement for everyone, a tenant (`tenantId`) or an audience
   * of the config (`audience: ['role', 'admin']`), and tells the open pages
   * once it is committed (in the message's `useTransaction()`, if any).
   *
   * The message takes `body`, `icon`, `image`, `url`, `toRoute`, actions
   * without a result, `category` and `with`; any other builder throws
   * `E_INBOX_INVALID_MESSAGE` naming it. So does an `expiresAt` that is not
   * a valid `Date` strictly after now (the manager's clock) and within the
   * year 9999, an audience parameter with a `,` or an audience longer
   * than 255 characters; an
   * audience that is not in `announcements.audiences` throws
   * `E_INBOX_UNKNOWN_AUDIENCE`; a key or category over 255 characters or a
   * tenant over 100, `E_INBOX_FIELD_TOO_LONG`.
   *
   * `key` makes it idempotent: publishing a key again answers the stored
   * announcement, written and announced once. A key is global, across
   * tenants: publishing one already used by an announcement of another
   * tenant (or of every tenant, or the other way round) throws
   * `E_INBOX_INVALID_MESSAGE` instead of answering that other tenant's
   * announcement. Name keys per tenant (`tos-2027:${tenant}`) to publish
   * one per tenant. A key held by an announcement this publish cannot read
   * yet (another publish of the key committed after the snapshot of the
   * app's transaction) throws `E_INBOX_ANNOUNCEMENT_KEY_BUSY`, having
   * written nothing: publish again, in a new transaction.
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
    // An empty key (an optional form field posted as '') would make every
    // later publish with it answer the first one (Final review A, m-4).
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
      // Two publishes of one key racing settle on the unique index: the
      // loser inserts nothing and reads the winner's row. In the app's
      // transaction the read locks it: a plain read there sees the
      // transaction's snapshot (MySQL's REPEATABLE READ takes it at its
      // first read), which may predate the winner's commit.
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
      // The row just written: no need to read it again.
      stored = found
    }
    await this.#announceAfter(trx, { event: 'announcement', id, action: 'published' }, [tenantId])
    return stored
  }

  /**
   * Edits an announcement, found by its id or its key: with a message, its
   * content and category; each option given replaces the announcement's
   * (`audience`, `tenantId`, `expiresAt`; `null` clears one), and an option
   * left out or `undefined` keeps it. The id and each person's state are
   * kept (an edit does not come back unread, decision 9); `updated_at`
   * moves. Checked as `publish()` checks. `null` when no announcement has
   * that id or key.
   * The open pages are told once committed, in the tenant it showed in and
   * the one it shows in now.
   */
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
    // `undefined` keeps the stored value, as a key left out does: an
    // optional form field passed through must never clear the audience,
    // tenant or end, which would show the announcement to more people or
    // for longer. Only `null` clears one.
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
    // Withdrawn meanwhile (even halfway, Final re-review I-1): nothing is edited.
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
   * Withdraws an announcement, found by its id or its key, from everyone:
   * each person's state, then the announcement (no reliance on the
   * foreign key's cascade, which SQLite applies only with its pragma).
   * `false` when no announcement has that id or key.
   *
   * The first transaction locks the row and ends it before any state goes
   * (`#end`: its end is now, by the manager's clock, its key is freed and
   * it is marked withdrawn), and the open pages are told once that
   * commits: from then on no read shows it, `find()` and `update()` do not
   * find it and its key publishes anew (Final re-review I-1). Then the
   * states go in transactions of at most `STATE_BATCH`, each locking the
   * row first, and the row in the last one (Final review A, m-5): no lock
   * is held through one unbounded delete, and a person whose state already
   * went does not see it come back unread. A withdrawal that stops midway
   * is finished by the next `prune()`, which deletes ended announcements.
   * An announcement withdrawn by someone else meanwhile ends gone all the
   * same; this call then answers `false`.
   */
  async withdraw(idOrKey: string): Promise<boolean> {
    this.#settings()
    const write = this.db.connection(undefined, { mode: 'write' })
    // Found first without a lock, then locked by its id in each
    // transaction: on MySQL a locking read that finds nothing (an id that
    // is a key, a key that is not there) locks the gap, which would hold
    // every publish up meanwhile.
    const seen = await this.#lookup(write, idOrKey)
    if (seen === null) return false
    const batch = this.#stateBatch
    let ended = false
    for (;;) {
      const step = await write.transaction(async (trx) => {
        // Locked before anything is deleted: a person's action holding the
        // row (shared) is waited for, and its state removed below; one that
        // comes later waits, then finds it ended and writes nothing.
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
        // A full batch: more may be left, for the next transaction.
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

  /**
   * Ends the announcements `ids` (locked by the caller) before their states
   * go, so that no read shows one from this commit on (Final re-review
   * I-1): an end that is now (by the manager's clock) unless it ended
   * already, the key freed, and the type `withdrawn`, which `find()`,
   * `update()` and `withdraw()` pass over.
   */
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
   * Deletes the announcements that ended (`expiresAt` reached) and those
   * published more than `days` ago (by default `pruneAfterDays`; a
   * positive number, else a `RangeError`), read or not, each with every
   * person's state (decision 5), and answers how many announcements went.
   * `inbox:prune` calls it. The states go first, by the announcement's id,
   * never through the foreign key's cascade (SQLite applies it only with
   * its pragma). The rows are chosen without a lock; then each transaction
   * reads which of them are still there, locks those by their id
   * (`FOR UPDATE`; on MySQL a locking read of a missing id would lock the
   * gap) and checks them again before it deletes, as `withdraw()` does: a
   * person's action holding one is waited for (on MySQL, deleting its
   * states first would deadlock with it), and one edited back to life
   * meanwhile is kept. Each transaction deletes at most `STATE_BATCH`
   * states, and the rows only once none is left, so no lock is held
   * through one unbounded delete; the first ends the chosen rows (`#end`)
   * before any state goes, so one still live shows to nobody meanwhile and
   * a prune that stops midway leaves them ended for the next. An announcement edited back to life
   * between two batches of its own states keeps the states not deleted
   * yet. On SQLite, states whose announcement is already gone go too
   * (left without the pragma by a delete made by hand); elsewhere the
   * foreign key makes them impossible, and nothing looks for them. 0
   * without a query while announcements are off.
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
    // A plain read takes no lock: the scan of a small table holds nothing up.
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
          // Those still there, then locked by their id alone (m-2).
          const there = sqlite
            ? pending
            : idsOf(await trx.from(table).whereIn('id', pending).select('id'))
          if (there.length === 0) return { left: [], gone: 0 }
          const lock = due(trx.from(table).whereIn('id', there).select('id') as AnnouncementQuery)
          if (!sqlite) lock.orderBy('id').forUpdate()
          const locked = idsOf(await lock)
          if (locked.length === 0) return { left: [], gone: 0 }
          // Ended before any state goes: an over-age one still live would
          // otherwise show again, unread, to each person whose state went
          // (Final re-review I-1).
          if (!ended) await this.#end(trx, locked)
          // At most `batch` states, in the order of their key; a locking
          // read on MySQL and Postgres, which sees the state an action
          // committed while prune waited for its lock. Under MySQL's
          // REPEATABLE READ this read scans a range of the key and takes
          // next-key locks, the record after the range included (Final
          // review A, m-6): short, and only after the announcement rows are
          // held, so an action on them is already waiting. The delete that
          // follows names each key.
          const keys = trx
            .from(states)
            .whereIn('announcement_id', locked)
            .select('announcement_id', 'notifiable_type', 'notifiable_id')
            .orderBy(['announcement_id', 'notifiable_type', 'notifiable_id'])
            .limit(batch)
          if (!sqlite) keys.forUpdate()
          const found = (await keys) as Array<Record<string, unknown>>
          await deleteStates(trx, states, found)
          // A full batch: more may be left, for the next transaction.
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

    // States whose announcement is gone: left on SQLite without the
    // cascade by a delete made by hand or by an older release. Postgres
    // and MySQL keep the foreign key: no scan of every state there (m-3).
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

  /**
   * Forgets the person's state of every announcement (read, archived,
   * removed...), in every tenant, since the state is per person (decision
   * 3), and answers how many rows went: what an app calls when it deletes
   * an account. The announcements stay. 0 without a query while
   * announcements are off.
   */
  async forgetOwner(target: NotifiableRef): Promise<number> {
    if (this.config.announcements === null) return 0
    const deleted: unknown = await this.db
      .connection(undefined, { mode: 'write' })
      .from(this.config.announcementStatesTable)
      .where({ notifiable_type: target.type, notifiable_id: target.id })
      .delete()
    return Number(Array.isArray(deleted) ? deleted[0] : deleted)
  }

  /**
   * An announcement by its id, else by its key; `null` when there is none
   * or it is being withdrawn (`#end`), and while announcements are off
   * (without a query).
   */
  async find(idOrKey: string): Promise<InboxAnnouncement | null> {
    if (this.config.announcements === null) return null
    return this.#lookup(this.db.connection(), idOrKey)
  }

  /**
   * What one read of `target` needs to tell which announcements it sees
   * (decision 19), built once per read entry point and passed on to the
   * list, the counts and the revision of that read. One query: the
   * distinct audiences and categories of the live announcements of the
   * tenant read (`whereLive`). None: `null`, and no announcement branch in
   * the reads that follow. Otherwise each distinct audience's predicate is
   * called once (`evaluateAudiences`, which fails closed), and the
   * preferences are read once when a live announcement has a category the
   * person could switch off for the inbox (a read that fails is logged and
   * hides nothing, as preferences fail open). `null` without a query while
   * announcements are off. `client` is the read's (a transaction, say).
   */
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

  /**
   * `scopeFor()` for an action that then writes (the routes, `mark`,
   * `markAll`): read on the primary, so an announcement published a moment
   * ago is not a 404 behind a replica that has not caught up (Task 3
   * review m-9). A read that fails (the tables not migrated, an outage) is
   * logged, once an hour, with the owner and the error code, and answers
   * `null`: the action goes on for the notifications, and an announcement
   * id is then not found (fail closed), never a failed action on a
   * notification (m-8). `null` without a query while announcements are off.
   */
  async scopeForAction(target: NotifiableRef): Promise<AnnouncementScope | null> {
    const { scope } = await this.actionScope(target)
    return scope
  }

  /**
   * `scopeForAction()`, with whether its read failed: an id that is not a
   * notification is then not known to be gone (Final re-review m-5).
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
   * Whether `id` is an announcement of the scope's tenant whose audience
   * failed to answer in that read (`scope.unsure`): hidden, but not known
   * to be for someone else, so an action on it is not a 404 (Final
   * re-review m-5). The other filters of what the person sees still apply
   * (live, not removed by them, no category switched off): an ended,
   * withdrawn or removed one is a definite "no" (Final re-review 2, m-2).
   * `false` without a query when every audience answered.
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

  /**
   * The primary's client, for the lookups of an action.
   *
   * @internal
   */
  writeClient(): QueryClientContract {
    return this.db.connection(undefined, { mode: 'write' })
  }

  /**
   * The announcement `id` as `target` sees it, with its state; `null` when
   * it does not see it (not there, expired, another tenant, outside its
   * audience, a category switched off, removed for it), and without a
   * query when `scope` is `null` (nothing live, or announcements off).
   */
  async findVisible(
    target: NotifiableRef,
    id: string,
    scope: AnnouncementScope | null,
    client?: QueryClientContract
  ): Promise<AnnouncementRow | null> {
    if (scope === null || this.config.announcements === null) return null
    // A scope built for someone else sees nothing (fail closed).
    if (!scopeFits(scope, target)) return null
    const reader = client ?? this.db.connection()
    const row = await visibleAnnouncements(reader, this.#tables(), target, scope)
      .where(`${this.config.announcementsTable}.id`, id)
      .first()
    return row ? toAnnouncementRow(reader, row) : null
  }

  /**
   * Every announcement `target` sees now, newest first, with its state:
   * what the testing helpers read. Empty while announcements are off.
   */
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

  /**
   * The categories among `categories` that `target` switched off for the
   * inbox in its tenant (decision 7): none without preferences, or for a
   * category that is locked, not in the table or does not offer the
   * inbox; one read of the preferences otherwise.
   */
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

  /** The config's block, or `E_INBOX_ANNOUNCEMENTS_OFF` while announcements are off. */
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

  /** `#announce`, once `trx` (if any) and its outermost transaction committed; nothing on a rollback. */
  async #announceAfter(
    trx: TransactionClientContract | null,
    message: AnnouncementMessage,
    tenants: Array<string | null>
  ): Promise<void> {
    if (trx === null) return this.#announce(message, tenants)
    // A savepoint's release is no commit: the pages would fetch it before
    // the outer transaction commits, get a 404 and drop it for good. Told
    // once the outermost one committed; nothing on any rollback.
    trx.after('commit', () => {
      if (!isNested(trx)) return this.#announce(message, tenants)
      afterOutermostCommit(trx, () => void this.#announce(message, tenants))
    })
  }

  /**
   * Calls the announcer once for each distinct tenant. A failing announcer
   * is logged (identifiers only) and never fails the write, which is
   * committed already.
   */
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

/** The options `publish()` takes; `update()` takes the same but `key`. */
const PUBLISH_OPTIONS = ['audience', 'tenantId', 'expiresAt', 'key']
const UPDATE_OPTIONS = ['audience', 'tenantId', 'expiresAt']

/**
 * Refuses an option `method` does not know, naming it (Final re-review
 * m-4): a leftover `tenant:` spread from a form or written in JavaScript
 * was ignored, which published to every tenant.
 */
function checkOptions(method: 'publish' | 'update', options: object, known: string[]): void {
  const unknown = Object.keys(options ?? {}).find((name) => !known.includes(name))
  if (unknown === undefined) return
  const hint = unknown === 'tenant' ? ' (use tenantId)' : ''
  throw new E_INBOX_INVALID_MESSAGE([
    `announcements.${method}: unknown option "${unknown}"${hint}; it takes ${known.join(', ')}`,
  ])
}

/** The stored tenant: `null` for every tenant; refuses `''`, a bad type and over 100 characters. */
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

/** The end of an announcement: a valid `Date` strictly after `now`; `null` without one. */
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
  // A documented rule kept from when the column was a DATETIME (m-10):
  // `expires_at` is now a BIGINT of epoch ms, which holds far later
  // instants, but the year 9999 stays the latest end, in local and UTC
  // time, so that the documentation's rule and every release agree.
  if (expiresAt.getFullYear() > 9999 || expiresAt.getUTCFullYear() > 9999) {
    throw new E_INBOX_INVALID_MESSAGE([
      'announcement expiresAt: must be within the year 9999 (no end at all: leave it out)',
    ])
  }
  return expiresAt
}

/**
 * Deletes the states `found` (announcement id, notifiable type and id), by
 * their key: one statement per announcement and type.
 */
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

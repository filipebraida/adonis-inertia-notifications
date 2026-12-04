// Adapted from inertiaui/notifications (src/Announcement.php: publishing, its guards and the
// audiences; src/Models/InboxAnnouncement.php: `audiencesOf`, `scopeVisibleTo`), MIT,
// © Protone Media B.V. Editing and withdrawing are ours (decision 9 of Stage 7).
import type { Logger } from '@adonisjs/core/logger'
import type { Database } from '@adonisjs/lucid/database'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import { v7 } from 'uuid'

import {
  E_INBOX_ANNOUNCEMENTS_OFF,
  E_INBOX_FIELD_TOO_LONG,
  E_INBOX_INVALID_MESSAGE,
} from '../errors.js'
import type { InboxMessage } from '../inbox/inbox_message.js'
import { checkFieldLengths, MAX_OWNER_LENGTH, sqlDateTime } from '../inbox/inbox_query.js'
import type { ResolvedInboxAnnouncements, ResolvedInboxConfig } from '../types.js'
import type { AnnouncementMessage } from '../wire.js'
import { formatAudience, type AnnouncementAudience } from './audiences.js'
import { InboxAnnouncement } from './models/inbox_announcement.js'

/** How `publish()` reaches people: who, where and until when; and its idempotency key. */
export type AnnouncementOptions = {
  /** `null` (or absent) for everyone; a name of `announcements.audiences`, alone or with parameters. */
  audience?: AnnouncementAudience
  /** The tenant it shows in; `null` (or absent) for every tenant. */
  tenant?: string | number | null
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
}

/** The type every announcement is stored with: it has no type of its own (decision 12). */
const ANNOUNCEMENT_TYPE = 'announcement'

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
 * `inbox.announcements`. Every write throws `E_INBOX_ANNOUNCEMENTS_OFF`
 * while `announcements` is not in the config; every read answers nothing
 * then, without a query.
 */
export class AnnouncementManager {
  #announcer: AnnouncementAnnouncer | null = null

  constructor(
    protected config: ResolvedInboxConfig,
    protected db: Database,
    protected host: AnnouncementHost,
    protected logger?: Logger
  ) {}

  /**
   * Plugs in what tells the open pages (`null` takes it out).
   *
   * @internal
   */
  useAnnouncer(announcer: AnnouncementAnnouncer | null): void {
    this.#announcer = announcer
  }

  /** Whether announcements are on (`announcements` in the config). */
  get enabled(): boolean {
    return this.config.announcements !== null
  }

  /**
   * Stores an announcement for everyone, a tenant (`tenant`) or an audience
   * of the config (`audience: ['role', 'admin']`), and tells the open pages
   * once it is committed (in the message's `useTransaction()`, if any).
   *
   * The message takes `body`, `icon`, `image`, `url`, `toRoute`, actions
   * without a result, `category` and `with`; any other builder throws
   * `E_INBOX_INVALID_MESSAGE` naming it. So does an `expiresAt` that is not
   * a valid `Date` strictly after now (the manager's clock), an audience
   * parameter with a `,` or an audience longer than 255 characters; an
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
   * one per tenant.
   */
  async publish(
    message: InboxMessage,
    options: AnnouncementOptions = {}
  ): Promise<InboxAnnouncement> {
    const settings = this.#settings()
    this.#checkMessage('publish', message)
    const audience = formatAudience(options.audience, settings.audiences)
    const tenantId = tenantOf(options.tenant)
    const key = options.key ?? null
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
      expires_at: expiresAt === null ? null : sqlDateTime(client, expiresAt),
      created_at: stamp,
      updated_at: stamp,
    }
    const table = this.config.announcementsTable
    if (key === null) {
      await client.table(table).insert(row)
    } else {
      // Two publishes of one key racing settle on the unique index: the
      // loser inserts nothing and reads the winner's row.
      await client.knexQuery().table(table).insert(row).onConflict(['unique_key']).ignore()
      const stored = await this.#query(client).where('unique_key', key).first()
      if (stored !== null && stored.id !== id) {
        if (stored.tenantId !== tenantId) {
          throw new E_INBOX_INVALID_MESSAGE([
            `announcements.publish: the key "${key}" is used by an announcement of another tenant (keys are global across tenants)`,
          ])
        }
        return stored
      }
    }
    const stored = await this.#query(client).where('id', id).firstOrFail()
    await this.#announceAfter(trx, { event: 'announcement', id, action: 'published' }, [tenantId])
    return stored
  }

  /**
   * Edits an announcement, found by its id or its key: with a message, its
   * content and category; each option given replaces the announcement's
   * (`audience`, `tenant`, `expiresAt`; `null` clears one), and an option
   * left out keeps it. The id and each person's state are kept (an edit
   * does not come back unread, decision 9); `updated_at` moves. Checked as
   * `publish()` checks. `null` when no announcement has that id or key.
   * The open pages are told once committed, in the tenant it showed in and
   * the one it shows in now.
   */
  async update(
    idOrKey: string,
    message: InboxMessage | null,
    options: Omit<AnnouncementOptions, 'key'> = {}
  ): Promise<InboxAnnouncement | null> {
    const settings = this.#settings()
    const patch: Record<string, unknown> = {}
    if (message !== null) {
      this.#checkMessage('update', message)
      checkFieldLengths({ category: message.getCategory() })
    }
    if (Object.hasOwn(options, 'audience')) {
      patch.audience = formatAudience(options.audience, settings.audiences)
    }
    if (Object.hasOwn(options, 'tenant')) patch.tenant_id = tenantOf(options.tenant)
    const now = new Date(this.host.now())
    const expiresAt = Object.hasOwn(options, 'expiresAt')
      ? expiryOf(options.expiresAt, now)
      : undefined

    const trx = message?.getTransaction() ?? null
    const client = trx ?? this.db.connection(undefined, { mode: 'write' })
    const found = await this.#lookup(client, idOrKey)
    if (found === null) return null
    if (message !== null) {
      patch.category = message.getCategory()
      patch.data = JSON.stringify(message.toData())
    }
    if (expiresAt !== undefined) {
      patch.expires_at = expiresAt === null ? null : sqlDateTime(client, expiresAt)
    }
    patch.updated_at = sqlDateTime(client, now)
    await client.from(this.config.announcementsTable).where('id', found.id).update(patch)
    // Withdrawn meanwhile: nothing was edited.
    const stored = await this.#query(client).where('id', found.id).first()
    if (stored === null) return null
    await this.#announceAfter(trx, { event: 'announcement', id: found.id, action: 'updated' }, [
      found.tenantId,
      stored.tenantId,
    ])
    return stored
  }

  /**
   * Withdraws an announcement, found by its id or its key, from everyone:
   * each person's state, then the announcement, in one transaction (no
   * reliance on the foreign key's cascade, which SQLite applies only with
   * its pragma). `false` when no announcement has that id or key.
   */
  async withdraw(idOrKey: string): Promise<boolean> {
    this.#settings()
    const write = this.db.connection(undefined, { mode: 'write' })
    const removed = await write.transaction(async (trx) => {
      const found = await this.#lookup(trx, idOrKey)
      if (found === null) return null
      await trx
        .from(this.config.announcementStatesTable)
        .where('announcement_id', found.id)
        .delete()
      await trx.from(this.config.announcementsTable).where('id', found.id).delete()
      return found
    })
    if (removed === null) return false
    await this.#announce({ event: 'announcement', id: removed.id, action: 'withdrawn' }, [
      removed.tenantId,
    ])
    return true
  }

  /**
   * An announcement by its id, else by its key; `null` when there is none,
   * and while announcements are off (without a query).
   */
  async find(idOrKey: string): Promise<InboxAnnouncement | null> {
    if (this.config.announcements === null) return null
    return this.#lookup(this.db.connection(), idOrKey)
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
    const byId = await this.#query(client).where('id', idOrKey).first()
    if (byId !== null) return byId
    return this.#query(client).where('unique_key', idOrKey).first()
  }

  /** `#announce`, once `trx` (if any) committed; nothing on a rollback. */
  async #announceAfter(
    trx: TransactionClientContract | null,
    message: AnnouncementMessage,
    tenants: Array<string | null>
  ): Promise<void> {
    if (trx === null) return this.#announce(message, tenants)
    trx.after('commit', () => this.#announce(message, tenants))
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

/** The stored tenant: `null` for every tenant; refuses `''`, a bad type and over 100 characters. */
function tenantOf(tenant: AnnouncementOptions['tenant']): string | null {
  if (tenant === null || tenant === undefined) return null
  if (typeof tenant === 'number' && !Number.isFinite(tenant)) {
    throw new E_INBOX_INVALID_MESSAGE(['announcement tenant: a number must be finite'])
  }
  if (typeof tenant !== 'string' && typeof tenant !== 'number') {
    throw new E_INBOX_INVALID_MESSAGE(['announcement tenant: must be a string, a number or null'])
  }
  const value = String(tenant)
  if (value === '') {
    throw new E_INBOX_INVALID_MESSAGE([
      'announcement tenant: must not be empty (null shows it in every tenant)',
    ])
  }
  if (value.length > MAX_OWNER_LENGTH) {
    throw new E_INBOX_FIELD_TOO_LONG(['tenant', value.length, MAX_OWNER_LENGTH])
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
  return expiresAt
}

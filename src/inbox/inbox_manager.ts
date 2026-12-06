// Parts adapted from inertiaui/notifications, MIT, © Protone Media B.V. (the
// wake of a snooze, the mute rule, the key/once replacement, collapsing, the
// throttle count, the import, the by-key actions and the reads merged with the
// announcements).
import { loggableError } from '../error_log.js'
import type { HttpContext } from '@adonisjs/core/http'
import type { Logger } from '@adonisjs/core/logger'
import type { Inertia } from '@adonisjs/inertia'
import type { ScrollProp } from '@adonisjs/inertia/types'
import type { EmitterService, EventsList } from '@adonisjs/core/types'
import type { Database } from '@adonisjs/lucid/database'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import { createHash, createHmac } from 'node:crypto'
import { v7 } from 'uuid'

import {
  E_INBOX_IMPORT_ID_TAKEN,
  E_INBOX_INVALID_MESSAGE,
  E_INBOX_INVALID_PAUSE,
  E_INBOX_INVALID_PREFERENCES,
  E_INBOX_MISSING_TYPE,
  E_INBOX_PREFERENCES_BUSY,
  E_INBOX_UNAUTHENTICATED,
  E_INBOX_UNKNOWN_CATEGORY,
  E_INBOX_UNKNOWN_TAB,
} from '../errors.js'
import {
  listValidator,
  MAX_PAUSE_DAYS,
  MAX_SNOOZE_DAYS,
  SNOOZE_CLOCK_SKEW_MS,
} from '../http/validators.js'
import { resolveScope } from '../inbox_scope.js'
import type {
  InboxBroadcaster,
  InboxChange,
  InboxCounts,
  InboxData,
  InboxItem,
  InboxMuteEntry,
  InboxPreferencesChanged,
  InboxPreferencesSaved,
  InboxQuietState,
  InboxResult,
  NotifiableRef,
  PreferencesResponse,
  PreferencesUpdate,
  PushJob,
  ResolvedInboxConfig,
  ResolvedInboxPreferences,
  ResolvedPreferenceChannel,
} from '../types.js'
import type { InboxMessage } from './inbox_message.js'
import type { InboxNotificationHours } from '../wire.js'
import {
  checkFieldLengths,
  isDeadlock,
  isFieldTooLong,
  type InboxQuery,
  inboxQuery,
  isSqlite,
  notSnoozedCondition,
  ownerScope,
  parseSqlDateTime,
  pruneCutoff,
  sqlDateTime,
  type SqlCondition,
  tabCondition,
  whereActive,
  whereDue,
  whereSnoozed,
  wholeSeconds,
} from './inbox_query.js'
import {
  endsTransaction,
  INBOX_TEST_HOOKS,
  INBOX_VERDICT,
  IS_MARKED_LOCKED,
  IS_MARKED_NO_HOLD,
  InboxRowGoneError,
  SEND_BUILDERS,
  type InboxVerdict,
} from './internal.js'
import {
  type CollapsedState,
  InboxNotification,
  type StoredActor,
} from './models/inbox_notification.js'
import {
  ANY,
  canonicalTimeZone,
  hoursDayProblem,
  PUSH_CHANNEL,
  WEEKDAYS,
} from '../define_config.js'
import {
  errorIds,
  heldFrequency,
  holdDecision,
  silencedAt,
  waitDecision,
  whoOf,
  type HeldItemInput,
  type HoldDecision,
  type QuietNow,
} from '../digests/hold.js'
import { normalizeDays } from '../digests/hours.js'
import { translatorOf, type Translator } from '../i18n.js'
import {
  activePause,
  cellWritesOf,
  changesOf,
  coveredChannels,
  coveringChannel,
  frequencyChangesOf,
  frequencyWritesOf,
  type PreferenceFeatures,
  INBOX_CHANNEL,
  isLockedCategory,
  preferenceCategory,
  pauseOwner,
  offeredPreferences,
  preferencesResponse,
  readSettings,
  readsSettings,
  sameZone,
  savedHours,
  savedZone,
  StoredPreferences,
  undecided,
  verdict,
} from './preferences.js'
import { serializeItem } from './serializer.js'
import { PushManager } from '../push/push_manager.js'
import { DigestManager, type HeldChange } from '../digests/digest_manager.js'
import { AnnouncementManager } from '../announcements/announcement_manager.js'
import { serializeAnnouncement } from '../announcements/serializer.js'
import { isNested, rootTransaction } from './transactions.js'
import {
  applyAnnouncementState,
  instantOf,
  pendingAnnouncements,
  scopeFits,
  toAnnouncementRow,
  visibleAnnouncements,
  type AnnouncementQuery,
  type AnnouncementRow,
  type AnnouncementScope,
} from '../announcements/visibility.js'
import type { InboxThrottle } from './throttle.js'
import type { ZoneMath } from '../digests/zone_math.js'

export type MarkAction = 'read' | 'unread' | 'seen' | 'archive' | 'unarchive' | 'delete'

/** Every state change `#apply` writes; snooze carries its time apart. */
type ChangeAction = MarkAction | 'snooze' | 'unsnooze'

export type ListOptions = {
  /**
   * `all`, `unread` and the tabs list the inbox (not archived, not
   * snoozed); `snoozed` the items snoozed until a time still to come, or
   * like `all` while snoozing is turned off (`actions.snooze`).
   */
  filter?: InboxFilter
  /** The key of a configured tab; it narrows the filter. */
  tab?: string
  category?: string
  cursor?: string
  perPage?: number
}

export type InboxFilter = 'all' | 'unread' | 'snoozed' | 'archived'

/** One item of the notification center: a notification or an announcement the person sees. */
export type InboxEntry =
  { kind: 'notification'; row: InboxNotification } | { kind: 'announcement'; row: AnnouncementRow }

export type InboxPageProps = {
  filter: InboxFilter
  /** The tab the list was loaded with, or `null`. */
  tab: string | null
  /** The category the list was loaded with, or `null`. */
  category: string | null
  notifications: ScrollProp<InboxItem>
  /** The cursor of the page after this one (`null` at the end), as `scrollProps` reports it too. */
  nextCursor: string | null
  /** The inbox's revision when the page was read. */
  revision: string | null
  /** The inbox's `latest` mark and `visible` count, read before the rows. */
  latest: string | null
  visible: number
}

export type TenantResolver = (
  ctx: HttpContext
) => string | number | null | undefined | Promise<string | number | null | undefined>

/**
 * Finds the notifiable behind a request when it is not the default auth user
 * (another guard, an impersonated account). `null` means nobody: the routes
 * answer 401.
 */
export type NotifiableResolver = (
  ctx: HttpContext
) =>
  | { type: string; id: string | number }
  | null
  | undefined
  | Promise<{ type: string; id: string | number } | null | undefined>

const CHUNK = 500

/** How many of the ids a row had before it moved to the top it keeps (`collapsed.ids`). */
const PREVIOUS_IDS = 20

/** How many of an owner's most recent rows `findByAnyId` reads for a previous id. */
const PREVIOUS_ID_SCAN = 200

/**
 * What `#bump` writes besides the new id: column names with their values as the
 * UPDATE takes them. `collapsed` is the row's new state; any `ids` of its own
 * are ignored.
 */
export type BumpPatch = { [column: string]: unknown; collapsed?: CollapsedState }

/**
 * The row a held item belongs to (`linkHeld()`): `current` when it still has
 * the item's send id, `false` when it moved on under a newer one, `gone` when
 * no row of the owner holds the send.
 */
export type HeldLink =
  { state: 'row'; row: InboxNotification; current: boolean } | { state: 'gone' }

/** What `#announce` adds to an arrival. */
type AnnounceOptions = {
  replaces?: string
  quiet?: true
  /** The announcement scope to count with (a sweep's), instead of one built for this arrival. */
  scope?: () => Promise<AnnouncementScope | null>
}

/** A delivery written but not yet counted nor announced. */
type Written = { row: InboxNotification; replaces?: string }

/** How long a delivery waits for the limiter before it goes through unthrottled. */
const THROTTLE_TIMEOUT_MS = 2000

/** How long a limiter that failed (or timed out) is left alone: those sends are not throttled. */
const THROTTLE_COOL_DOWN_MS = 30_000

/** How many mutes `mutes()` lists at most. */
const MUTES_LISTED = 500

/** How many due snoozes `wakeAll` reads at a time. */
const WAKE_BATCH = 200

/** How many due snoozes one read brings back at most; the rest come back on later reads. */
const WAKE_PER_READ = 20

/** How many ids of rows that failed to wake the manager remembers, to log each once. */
const WAKE_FAILURES_KEPT = 1000

/** A row as the wake read it: its id and the snooze time it was due by. */
type DueRow = Pick<InboxNotification, 'id' | 'snoozedUntil'>

/** The state of a row stored with `once()` alone: not null and not keyed. */
const ONCE_STATE: CollapsedState = { v: 1 }

/** The state of a row a `key()` send stores first: keyed, with its `once()` key if any. */
function keyedState(message: InboxMessage): CollapsedState {
  const once = message.getOnce()
  return { v: 1, keyed: true, once: once === null ? [] : [once] }
}

/**
 * Whether a `key()` send must leave the row with its key alone: a row stored
 * with `once()` alone holds its key, and a `once()` key that already replaced
 * the row is not sent again. A row with no state (`collapsed` null) counts as
 * keyed, since rows from the first release have none.
 */
function refusesReplacement(
  row: Pick<InboxNotification, 'collapsed'>,
  once: string | null
): boolean {
  const state = row.collapsed
  if (state !== null && state.keyed !== true) return true
  return once !== null && (state?.once ?? []).includes(once)
}

/**
 * A UUID v7 of `sentAt` whose random part is a hash of recipient, tenant and
 * source id: an import lands where its date puts it, and a re-import hits the
 * primary key.
 */
export function importId(target: NotifiableRef, sourceId: string, sentAt: Date): string {
  const owner = [target.type, target.id, target.tenantId ?? '', sourceId]
  const random = createHash('sha256').update(JSON.stringify(owner)).digest().subarray(0, 16)
  return v7({ msecs: sentAt.getTime(), random })
}

/** Where an imported notification comes from, and when it was sent and read. */
export type InboxImportSource = {
  /**
   * The notification's id within a source for that recipient (say, its row id
   * in Facteur's `notifications` table). Prefix it (`facteur:`) when importing
   * from more than one source.
   */
  sourceId: string
  /** When it was sent: its date in the list. Not in the future. */
  sentAt: Date
  /** When it was read; unread without one. */
  readAt?: Date | null
}

/** One notification for `importMany()`: its message and its source. */
export type InboxImportRow = InboxImportSource & { message: InboxMessage }

/** A checked import, as `#importChunk` inserts it: columns, plus the two dates. */
type ImportRecord = {
  id: string
  notifiable_type: string
  notifiable_id: string
  tenant_id: string
  unique_key: string | null
  type: string
  category: string | null
  group_key: string | null
  data: string
  quiet: boolean
  collapsed: string | null
  sentAt: Date
  readAt: Date | null
}

/** How many rows `importMany` writes per insert. */
const IMPORT_CHUNK = 200

/** The earliest date an import takes: one second after 1970, where MySQL's `TIMESTAMP` begins. */
const IMPORT_EARLIEST = Date.UTC(1970, 0, 1, 0, 0, 1)

/**
 * Refuses an import date the id or the columns cannot hold: MySQL's
 * `INSERT IGNORE` would store zeros for one out of range. A date in the future
 * is refused too, since it would sit on top of the list.
 */
function checkImportDate(name: 'sentAt' | 'readAt', date: unknown): void {
  const time = date instanceof Date ? date.getTime() : Number.NaN
  if (Number.isNaN(time)) throw new RangeError(`import: \`${name}\` is not a valid date`)
  if (time < IMPORT_EARLIEST) throw new RangeError(`import: \`${name}\` is before 1970`)
  if (time > Date.now()) throw new RangeError(`import: \`${name}\` is in the future`)
}

/** How many rows the by-key actions for every owner (`updateAll`...) read and write at a time. */
const BY_KEY_BATCH = 200

/** How many times an action looks its row up again after it moved to the top. */
const RELOOKUP_ATTEMPTS = 5

/** What a write on a locked row returns when it changed nothing: the row moved or went. */
const MOVED: unique symbol = Symbol('moved')

/** Whether a query client is a transaction that already ended (committed or rolled back). */
function finished(client: QueryClientContract): boolean {
  return client.isTransaction && (client as TransactionClientContract).isCompleted === true
}

/** The rows of a target's owner in every tenant: never wider than type and id. */
function personQuery(target: NotifiableRef): InboxQuery {
  const scope = ownerScope(target)
  return InboxNotification.query()
    .where('notifiable_type', scope.notifiable_type)
    .where('notifiable_id', scope.notifiable_id)
}

/** The owner of a row, as a target (no tenant is stored as ''). */
function ownerOf(row: Pick<InboxNotification, 'notifiableType' | 'notifiableId' | 'tenantId'>) {
  return {
    type: row.notifiableType,
    id: row.notifiableId,
    tenantId: row.tenantId === '' ? null : row.tenantId,
  } satisfies NotifiableRef
}

/** Whether two targets name the same owner in the same tenant (no tenant = ''). */
function sameOwner(a: NotifiableRef, b: NotifiableRef): boolean {
  return a.type === b.type && a.id === b.id && (a.tenantId ?? '') === (b.tenantId ?? '')
}

/**
 * Whether a switched-off `once()` send keeps its key in a hidden row: only when
 * `withInboxRules()` decided it for this same owner and the class has another
 * channel.
 */
function holdsOnceFor(target: NotifiableRef, message: InboxMessage): boolean {
  // A message of an older copy of the package has no mark.
  const decided: InboxVerdict | null =
    typeof message[INBOX_VERDICT] === 'function' ? message[INBOX_VERDICT]() : null
  return decided !== null && decided.holdsOnce === true && sameOwner(decided.target, target)
}

/**
 * The send id `store()` writes for `target`, or `null` for an id of its own:
 * only when `withInboxRules()` minted one and decided the inbox for this same
 * owner. Never for another target of the same message, so one id is never
 * written for two rows.
 */
function sendIdFor(target: NotifiableRef, message: InboxMessage): string | null {
  const id = typeof message.getSendId === 'function' ? message.getSendId() : null
  if (typeof id !== 'string' || id === '') return null
  const decided: InboxVerdict | null =
    typeof message[INBOX_VERDICT] === 'function' ? message[INBOX_VERDICT]() : null
  return decided !== null && decided.allowed && sameOwner(decided.target, target) ? id : null
}

/** The builders of the other channels that `withInboxRules()` said this send runs for `target`. */
function sendBuildersFor(target: NotifiableRef, message: InboxMessage): readonly string[] {
  const marked = typeof message[SEND_BUILDERS] === 'function' ? message[SEND_BUILDERS]() : null
  return marked !== null && sameOwner(marked.target, target) ? marked.builders : []
}

/** `sends` with `id` as the newest send of each builder (the newer of the two). */
function withSends(
  sends: Record<string, string> | undefined,
  builders: readonly string[],
  id: string
): Record<string, string> | undefined {
  if (builders.length === 0) return sends
  const next = { ...sends }
  for (const name of builders) {
    const old = next[name]
    next[name] = old !== undefined && old > id ? old : id
  }
  return next
}

const sendsOf = (sends: Record<string, string> | undefined) => (sends ? { sends } : {})

/** Whether `row` holds the send `id`, as its id or a previous one. */
function holdsSend(row: Pick<InboxNotification, 'id' | 'collapsed'>, id: string | null): boolean {
  return id !== null && (row.id === id || (row.collapsed?.ids ?? []).includes(id))
}

/**
 * The live row of the link's key (or collapse group) that holds the send, or
 * that more moves than it keeps ({@link PREVIOUS_IDS}) pushed it out of. Of a
 * group's windows (`candidates` oldest first), the oldest that fits.
 */
function heldFallback(
  link: { sendId: string; key: string | null; group: string | null },
  candidates: InboxNotification[]
): InboxNotification | null {
  const own = candidates.filter((row) =>
    link.key !== null
      ? row.uniqueKey === link.key
      : row.groupKey === link.group && row.collapsesUntil !== null
  )
  const listing = own.find((row) => (row.collapsed?.ids ?? []).includes(link.sendId))
  if (listing) return listing
  return (
    own.find((row) => {
      const ids = row.collapsed?.ids ?? []
      return ids.length >= PREVIOUS_IDS && ids[ids.length - 1] > link.sendId
    }) ?? null
  )
}

/**
 * How many rows a raw INSERT wrote, by driver. An answer of another shape
 * counts as written: with such drivers a send run twice at once is counted and
 * announced twice, though it stores one row.
 */
function insertedCount(result: unknown): number {
  const pg = (result as { rowCount?: unknown } | null)?.rowCount
  if (typeof pg === 'number') return pg
  const mysql = Array.isArray(result)
    ? (result[0] as { affectedRows?: unknown })?.affectedRows
    : undefined
  if (typeof mysql === 'number') return mysql
  const sqlite = (result as { changes?: unknown } | null)?.changes
  if (typeof sqlite === 'number') return sqlite
  return 1
}

/** Postgres refused to commit a serializable transaction that raced another (run it again). */
function isSerializationFailure(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === '40001'
}

/** `#collapseInto` met its send id already in the row (the same send run again). */
const ALREADY_STORED: unique symbol = Symbol('alreadyStored')

/** How many rows an UPDATE or DELETE reports, whatever shape the driver gives. */
function affectedRows(result: unknown): number {
  return Number(Array.isArray(result) ? result[0] : result)
}

/** Refuses a message whose type, category or group is wider than its column (`update`). */
function checkMessageFields(message: InboxMessage): void {
  checkFieldLengths({
    type: message.getType(),
    category: message.getCategory(),
    group: message.getGroup(),
  })
}

/** The result `complete()` stores: the action's index, a message, and when. */
function completedResult(
  result: { action?: number | null; message?: string | null },
  now: Date
): InboxResult {
  return {
    action: result.action ?? null,
    message: result.message ?? null,
    completedAt: now.toISOString(),
  }
}

/** How many actors a collapsed row keeps by name (newest first). */
const MAX_ACTORS = 5

/** How many actor keys a collapsed row keeps (the newest), so its JSON stays bounded. */
const MAX_ACTOR_KEYS = 200

/** How many `once()` keys a keyed row keeps; an older key is forgotten. */
const MAX_ONCE_KEYS = 200

/** How many times a collapsing send looks again, without waiting, for a moved window. */
const COLLAPSE_ATTEMPTS = 5

/** How many attempts in all, waits included, before a delivery opens a window of its own. */
const COLLAPSE_ATTEMPTS_MAX = 100

/**
 * How many times a save of preferences runs on a deadlock or serialization
 * failure, each after a jittered wait ({@link SAVE_BACKOFF_MS} times the
 * attempt); past that the caller gets `E_INBOX_PREFERENCES_BUSY`.
 */
export const SAVE_ATTEMPTS = 20

/** The longest wait before the second attempt of a save, in ms (it grows with each). */
const SAVE_BACKOFF_MS = 10

/** An actor key as a collapsed row keeps it: 16 hex characters of its SHA-1. */
function actorHash(key: string): string {
  return createHash('sha1').update(key).digest('hex').slice(0, 16)
}

/**
 * The state of a collapsing row after one more delivery: the actor goes to the
 * front, `actors` and `actorKeys` keep the newest {@link MAX_ACTORS} and
 * {@link MAX_ACTOR_KEYS}, `total` counts the deliveries. A delivery without an
 * actor only counts.
 */
function collapsedState(state: CollapsedState, message: InboxMessage): CollapsedState {
  const actors: StoredActor[] = state?.actors ?? []
  const keys = state?.actorKeys ?? []
  // A row from before `actorTotal` kept every key: their number is the count.
  const actorTotal = state?.actorTotal ?? keys.length
  const next = {
    ...state,
    v: 1 as const,
    actors,
    actorKeys: keys,
    actorTotal,
    total: (state?.total ?? 0) + 1,
  }
  const actor = message.toData().actor
  const key = message.getActorKey()
  if (actor === null || key === null) return next
  const hash = actorHash(key)
  const others = actors.filter((stored) => stored.key !== hash)
  next.actors = [{ key: hash, name: actor.name, avatar: actor.avatar ?? null }, ...others].slice(
    0,
    MAX_ACTORS
  )
  // The newest last: an actor seen again moves to the end, the oldest go first.
  next.actorKeys = [...keys.filter((stored) => stored !== hash), hash].slice(-MAX_ACTOR_KEYS)
  if (!keys.includes(hash)) next.actorTotal = actorTotal + 1
  return next
}

/**
 * Why a message cannot be stored, or `null`: `collapse()` needs a group and
 * excludes `key()` and `once()`.
 */
function invalidMessage(message: InboxMessage): string | null {
  if (message.getCollapseMinutes() === null) return null
  const title = message.toData().title
  if (message.getGroup() === null) return `"${title}" needs a group() to collapse`
  if (message.getKey() !== null) return `"${title}" cannot collapse and use key()`
  if (message.getOnce() !== null) return `"${title}" cannot collapse and use once()`
  return null
}

export class InboxManager {
  #broadcaster: InboxBroadcaster | null = null
  #tenantResolver: TenantResolver | null = null
  #notifiableResolver: NotifiableResolver | null = null
  #pageValidator: ReturnType<typeof listValidator> | null = null
  #identitySecret: string | null = null
  /** Rows whose wake failed and was logged: a row failing on every read is logged once. */
  #wakeFailures = new Set<string>()
  #throttle: InboxThrottle | null = null
  #zoneMath: ZoneMath | null = null
  /** Whether the limiter's last failure was logged: logged once until it counts again. */
  #throttleFailing = false
  /** How long the limiter may take to count, in ms ({@link THROTTLE_TIMEOUT_MS}; tests shorten it). */
  #throttleTimeout = THROTTLE_TIMEOUT_MS
  /** When the limiter last failed, on `#now`'s clock. */
  #throttleFailedAt = 0
  /**
   * The clock of the limiter, holding, quiet hours and sender; read at each
   * call so tests can fake time.
   */
  #now: () => number = () => Date.now()
  /** Whether the person was quiet, as `holdPlan()` read it, so `store()` does not read it again. */
  #silenced = new WeakMap<InboxMessage, { owner: NotifiableRef; silenced: boolean }>()
  /**
   * The last write `store()` or `hold()` queued on a caller's transaction. They
   * take turns: on Postgres a failed statement aborts the transaction until its
   * savepoint is rolled back.
   */
  #turns = new WeakMap<object, Promise<unknown>>()
  /** Whether a collapsing delivery that ran out of attempts was logged: once per process (one manager). */
  #collapseExhaustedWarned = false
  /** Test hook: runs after a by-id or by-key action read its row, before it writes. */
  #afterLookup: ((ids: string[]) => Promise<void>) | null = null
  /** Test hook: runs in a `*All` batch's transaction each time `#lockByKey` locked a row. */
  #afterLock: ((id: string) => Promise<void>) | null = null
  /** For the package's tests: runs in a save of preferences once the person's settings are written. */
  #afterSettingsSaved: (() => Promise<void>) | null = null
  /** Test hook: runs before a savepoint send's push checks its row is still there. */
  #beforePushRecheck: (() => Promise<void>) | null = null
  #beforeMark: (() => Promise<void>) | null = null
  /** Test hook: runs in `#hold` between its read of the stored row and its insert. */
  #afterHoldCheck: (() => Promise<void>) | null = null
  /** Runs once an action holds the announcements it writes (tests of a withdrawal racing it). */
  #afterAnnouncementLock: (() => Promise<void>) | null = null

  /** Web push: the devices of each person (subscribe, list, remove). */
  readonly push: PushManager

  /** Digests: `sendDue()` and the upkeep of held items. No query while digests are off. */
  readonly digests: DigestManager

  /**
   * Announcements: `publish()`, `update()`, `withdraw()`, `find()`,
   * `scopeFor()`. Writes throw `E_INBOX_ANNOUNCEMENTS_OFF` and reads answer
   * nothing while announcements are off.
   */
  readonly announcements: AnnouncementManager

  constructor(
    readonly config: ResolvedInboxConfig,
    protected db: Database,
    protected emitter: EmitterService,
    protected logger?: Logger
  ) {
    this.push = new PushManager(config, db, logger)
    this.push.usePersonKey((target) => this.personKeyOf(target))
    this.push.useJobRunner((job) => this.#deliverJob(job))
    this.push.useLocaleOf((owner) => this.localeOf(owner))
    this.announcements = new AnnouncementManager(
      config,
      db,
      {
        now: () => this.#now(),
        storedPreferences: (client, owner) =>
          this.#inSavepoint(client, (c) => this.#storedPreferences(c, owner)),
      },
      logger
    )
    this.digests = new DigestManager(config, db, emitter, logger, {
      now: () => this.#now(),
      zoneMath: () => this.#zoneMath,
      personSettings: (client, owner, lock) => this.#personSettings(client, owner, lock),
      ensurePersonRow: async (client, owner) => {
        const where = { ...ownerScope(pauseOwner(owner)), category: ANY, channel: ANY }
        // Read first: MySQL's INSERT IGNORE on an existing row takes a shared
        // lock that the FOR UPDATE then upgrades, a deadlock against another
        // reschedule.
        const found = await client
          .from(this.config.preferencesTable)
          .where(where)
          .select('category')
          .first()
        if (found) return
        const stamp = sqlDateTime(client, new Date(this.#now()))
        await client
          .knexQuery()
          .table(this.config.preferencesTable)
          .insert({ ...where, enabled: null, settings: null, created_at: stamp, updated_at: stamp })
          .onConflict(['notifiable_type', 'notifiable_id', 'tenant_id', 'category', 'channel'])
          .ignore()
      },
      quietOf: (settings, now) => this.#quietOf(settings, now),
      zoneOf: (owner, settings) => this.#zoneOf(owner, settings),
      storedPreferences: (client, owner) =>
        this.#storedPreferences(client, owner, this.#features()),
      linkHeld: (owner, links, client) => this.linkHeld(owner, links, client),
      mutedGroups: async (client, owner, groups) => {
        const unique = [...new Set(groups)].filter((group) => !isFieldTooLong(group))
        if (unique.length === 0) return new Set<string>()
        const rows: Array<{ group_key: string }> = await this.#mutes(client, owner)
          .whereIn('group_key', unique)
          .select('group_key')
        return new Set(rows.map((row) => row.group_key))
      },
      localeOf: (owner) => this.localeOf(owner),
      // `inbox.push.deliver(job)`'s runner, without its catch: a failure
      // (the row's read, say) reaches the sender, which tries again later.
      deliverPush: async (job, held) => {
        if (this.push.enabled) await this.#deliverJob(job, held === true)
      },
    })
  }

  /** The transport is optional, so storing works with or without realtime. */
  setBroadcaster(broadcaster: InboxBroadcaster | null): void {
    this.#broadcaster = broadcaster
    // Announcements are told, once committed, only while
    // `announcements.broadcast` is on and the broadcaster can.
    const announced = broadcaster?.announced
    this.announcements.useAnnouncer(
      this.config.announcements?.broadcast && announced
        ? (message, tenantId) =>
            announced.call(broadcaster, { id: message.id, action: message.action, tenantId })
        : null
    )
  }

  /** The announcement channels of a person for the shared prop; `[]` while broadcast is off. */
  announcementChannelsFor(target: NotifiableRef): string[] {
    const broadcaster = this.#broadcaster
    if (!this.config.announcements?.broadcast || !broadcaster?.announced) return []
    return broadcaster.announcementChannelsFor?.(target) ?? []
  }

  /**
   * The per-category throttle, counted in `@adonisjs/limiter`; set at boot when
   * `throttle` is configured.
   *
   * @internal
   */
  setThrottle(throttle: InboxThrottle | null): void {
    this.#throttle = throttle
  }

  /**
   * The `client` of the connection the inbox uses, read from its config without
   * opening it.
   *
   * @internal
   */
  connectionClient(): string | undefined {
    const client = this.db.getRawConnection(this.db.primaryConnectionName)?.config.client
    return typeof client === 'string' ? client : undefined
  }

  /**
   * The manager's clock (`Date.now` unless tests set one).
   *
   * @internal
   */
  clockNow(): Date {
    return new Date(this.#now())
  }

  /**
   * The time math of digests and notification hours; `null` while neither is
   * on.
   *
   * @internal
   */
  get zoneMath(): ZoneMath | null {
    return this.#zoneMath
  }

  /**
   * Set by the provider at boot, after it loaded luxon.
   *
   * @internal
   */
  setZoneMath(math: ZoneMath | null): void {
    this.#zoneMath = math
  }

  /** The realtime channel of a notifiable, when the broadcaster names one. */
  channelFor(target: NotifiableRef): string | null {
    return this.#broadcaster?.channelFor?.(target) ?? null
  }

  /**
   * The secret `identityOf` keys its hash with (the app key). `null` leaves it
   * unkeyed.
   *
   * @internal
   */
  setIdentitySecret(secret: string | null): void {
    this.#identitySecret = secret
  }

  /**
   * Whose inbox a target is, as the opaque key the shared prop carries
   * (`identity`): the browser compares it to tell one inbox from another. An
   * HMAC-SHA256 of type, id and tenant keyed with the app key, cut to 128 bits,
   * so it cannot be recomputed from guessable ids; a plain SHA-256 without an
   * app key.
   */
  identityOf(target: NotifiableRef): string {
    return this.#opaqueKey('inbox-identity', [target.type, target.id, target.tenantId ?? ''])
  }

  /**
   * Who a target is as a person, as the opaque key of the shared prop's
   * `push.owner`: type and id, never the tenant. Made like `identityOf`, under
   * its own label.
   */
  personKeyOf(target: NotifiableRef): string {
    return this.#opaqueKey('inbox-person', [target.type, target.id])
  }

  /**
   * The person's language, as the config's `localeOf` (or `push.localeOf`)
   * answers it: a locale, or `undefined` for the app's default (no hook, an
   * empty answer, or a hook that throws, which is logged without the message).
   */
  async localeOf(owner: { type: string; id: string }): Promise<string | undefined> {
    const hook = this.config.localeOf
    if (hook === null) return undefined
    try {
      const locale = await hook({ type: owner.type, id: owner.id })
      return typeof locale === 'string' && locale !== '' ? locale : undefined
    } catch (error) {
      try {
        this.logger?.error(
          { owner: { type: owner.type, id: owner.id }, err: { name: (error as Error)?.name } },
          'adonis-inertia-notifications: the "localeOf" hook threw or rejected; using the default locale'
        )
      } catch {
        // A logger that throws must not cost the person their text.
      }
      return undefined
    }
  }

  #opaqueKey(label: string, parts: string[]): string {
    // Length-prefixed, so ("1", "23") and ("12", "3") never read the same.
    const input = parts.map((part) => `${part.length}:${part}`).join('|')
    const hash =
      this.#identitySecret === null
        ? createHash('sha256')
        : createHmac('sha256', this.#identitySecret)
    return hash.update(`${label}|${input}`).digest().subarray(0, 16).toString('base64url')
  }

  /**
   * Persists a message for the target and announces it. Returns `null` when
   * nothing was stored: a muted group, a category switched off for the `inbox`
   * channel (never for a critical message or a locked category), a `once()` key
   * already sent, or a `key()` held by a row stored with `once()` alone.
   *
   * - No key: a new row.
   * - `once()` alone: a new row, unless the target has a row with that key.
   * - `key()`: the first send inserts the row; a later one replaces it,
   *   bringing it back on top as new under a new id (announced with
   *   `replaces`). The `once()` keys of the sends that replaced it are kept on
   *   the row.
   * - `collapse()`: joins the target's open window of the group, or opens one.
   *
   * The row is counted against its category's `throttle` and announced quietly
   * when over the limit, `quiet()`, or while the target is paused or outside
   * their notification hours. A message with a send id from `withInboxRules()`
   * takes it as its row id.
   *
   * Throws `E_INBOX_INVALID_MESSAGE` for a `collapse()` without a group or with
   * `key()` or `once()`, and `E_INBOX_FIELD_TOO_LONG` for a key, type, category
   * or group over 255 characters.
   */
  async store(target: NotifiableRef, message: InboxMessage): Promise<InboxNotification | null> {
    // A held channel writes in the same transaction while this runs, so the two
    // take turns (`#inTurn`).
    const trx = message.getTransaction()
    if (trx !== null && this.config.digests !== null) {
      return this.#inTurn(trx, () => this.#storeAndMark(target, message))
    }
    return this.#storeAndMark(target, message)
  }

  /**
   * `#store()`, then marks the send's held items `row_stored` when it stored
   * the send under its send id. A failed mark is logged and leaves them
   * unmarked: the sender then sends rather than drops them.
   */
  async #storeAndMark(
    target: NotifiableRef,
    message: InboxMessage
  ): Promise<InboxNotification | null> {
    const row = await this.#store(target, message)
    if (row === null || this.config.digests === null) return row
    const sendId = sendIdFor(target, message)
    if (sendId === null) return row
    const trx = message.getTransaction()
    try {
      await this.#inSavepoint(trx ?? this.db.connection(), async (client) => {
        await this.#beforeMark?.()
        return client
          .knexQuery()
          .table(this.config.digestTable)
          .where(ownerScope(target))
          .where('send_id', sendId)
          .update({ row_stored: true })
      })
    } catch (error) {
      // The app's transaction is gone (a MySQL deadlock): its caller must hear
      // it, not go on in autocommit.
      if (trx !== null && endsTransaction(error)) throw error
      this.#logIds(
        'error',
        { owner: whoOf(target), item: sendId, err: errorIds(error) },
        'adonis-inertia-notifications: marking the held items of a stored send failed; they will be sent as never stored'
      )
    }
    return row
  }

  async #store(target: NotifiableRef, message: InboxMessage): Promise<InboxNotification | null> {
    const type = message.getType()
    if (!type) throw new E_INBOX_MISSING_TYPE()
    const invalid = invalidMessage(message)
    if (invalid !== null) throw new E_INBOX_INVALID_MESSAGE([invalid])
    checkFieldLengths({
      key: message.getKey(),
      once: message.getOnce(),
      type,
      category: message.getCategory(),
      group: message.getGroup(),
    })

    // Through the caller's transaction when there is one: a query outside it
    // could miss uncommitted rows, or wait forever on SQLite's single
    // connection.
    const trx = message.getTransaction()
    const scope = ownerScope(target)

    // A muted thread takes nothing new, whatever path the send would take
    // (plain, keyed, once): skipped like a repeated `once()`.
    if (await this.#skipsAsMuted(trx ?? this.db.connection(), target, message)) return null
    // A category switched off for the inbox: with `withInboxRules()` and
    // another channel, the `once()` key is still used up in a hidden row, so
    // the other channels do not repeat it.
    if (await this.#skipsAsSwitchedOff(trx ?? this.db.connection(), target, message)) {
      if (message.getOnce() !== null && holdsOnceFor(target, message)) {
        await this.#holdOnce(target, message, type, trx)
      }
      return null
    }

    // Stored and counted quietly while paused or outside the notification
    // hours.
    const quiet =
      message.isQuiet() ||
      // On the write connection: a pause just begun must not arrive with sound
      // because a replica has not seen it.
      (await this.#quietedByDnd(
        trx ?? this.db.connection(undefined, { mode: 'write' }),
        target,
        message
      ))

    // The same send run again (a Facteur retry): its id is a row already. Read
    // on the write connection, as the row may have just been committed.
    const sendId = sendIdFor(target, message)
    if (sendId !== null) {
      const client = trx ?? this.db.connection(undefined, { mode: 'write' })
      if (await inboxQuery(target, client).where('id', sendId).select('id').first()) return null
    }

    const minutes = message.getCollapseMinutes()
    if (minutes !== null) return this.#storeCollapsing(target, message, type, minutes, quiet, trx)

    const key = message.getKey()
    if (key !== null) return this.#storeKeyed(target, message, type, key, quiet, trx)
    const once = message.getOnce()
    if (once !== null) {
      // Any row with the key holds it, keyed or not: a once() send never
      // replaces anything.
      const existing = await InboxNotification.query(trx ? { client: trx } : undefined)
        .where(scope)
        .where('unique_key', once)
        .first()
      if (existing) return null
      return this.#insertOnce(target, message, type, once, quiet, trx)
    }

    if (sendId !== null) {
      // Ignores a clash on the send id (two runs of one send at once) without
      // aborting a caller's Postgres transaction.
      const client = trx ?? this.db.connection(undefined, { mode: 'write' })
      const stamp = sqlDateTime(client, new Date(this.#now()))
      const inserted = await this.#insertCounting(client, {
        id: sendId,
        ...scope,
        unique_key: null,
        type,
        category: message.getCategory(),
        group_key: message.getGroup(),
        data: JSON.stringify(message.toData()),
        quiet,
        throttled: false,
        created_at: stamp,
        updated_at: stamp,
      })
      if (inserted === 0) return null
      const stored = await inboxQuery(target, client).where('id', sendId).firstOrFail()
      return this.#deliver(target, message, { row: stored }, quiet, trx)
    }

    const row = new InboxNotification()
    row.id = v7()
    row.notifiableType = scope.notifiable_type
    row.notifiableId = scope.notifiable_id
    row.tenantId = scope.tenant_id
    row.uniqueKey = null
    row.type = type
    row.category = message.getCategory()
    row.groupKey = message.getGroup()
    row.data = message.toData()
    row.quiet = quiet
    row.throttled = false
    if (trx) row.useTransaction(trx)
    await row.save()

    return this.#deliver(target, message, { row }, quiet, trx)
  }

  /**
   * Counts a stored delivery against its category's throttle, flags the row
   * when over, and announces it, quietly when throttled or `quiet`. Called once
   * per `store()`, only by the send that wrote, never for a wake or an import.
   * The limiter is never asked while a row lock is held, so it runs after the
   * manager's own transaction commits, or in a caller's transaction once it
   * commits (a rolled-back delivery never counts; the flag is then written on
   * the manager's connection). A limiter that fails is logged once and the
   * delivery goes through unthrottled.
   */
  async #deliver(
    target: NotifiableRef,
    message: InboxMessage,
    { row, replaces }: Written,
    quiet: boolean,
    trx: TransactionClientContract | null
  ): Promise<InboxNotification> {
    const opts: AnnounceOptions = {}
    if (replaces !== undefined) opts.replaces = replaces
    // A push waiting for its transaction is not in flight: `settled()` must not
    // wait for a transaction (it would deadlock inside one). Registered when
    // the commit hook starts.
    if (trx && !isNested(trx)) {
      const pushes = this.#mayPush(message)
      trx.after('commit', () => {
        const work = (async () => {
          let throttled = false
          try {
            throttled = await this.#countAndFlag(this.db.connection(), target, message, row)
          } catch (error) {
            // The send committed: a failed flag write must not cost its arrival.
            throttled = true
            this.#report(error)
          }
          if (throttled || quiet) opts.quiet = true
          await this.#announce(target, row.id, null, opts)
          this.#pushAfter(target, message, row, opts.quiet === true, false)
        })()
        if (pushes) this.push.track(work.catch(() => {}))
        return work
      })
      return row
    }
    const throttled = await this.#countAndFlag(trx ?? this.db.connection(), target, message, row)
    if (throttled || quiet) opts.quiet = true
    await this.#announce(target, row.id, trx, opts)
    if (!trx) {
      this.#pushAfter(target, message, row, opts.quiet === true, false)
    } else if (this.#mayPush(message)) {
      // A savepoint's release is no commit: wait for the outermost transaction,
      // then send if the row is there.
      void rootTransaction(trx)
        .executionPromise.then(
          () => this.#pushAfter(target, message, row, opts.quiet === true, true),
          () => {}
        )
        .catch((error) => this.#reportPush(error))
    }
    return row
  }

  /** Whether a delivery of this message may push: push is on and it asked. Never throws. */
  #mayPush(message: InboxMessage): boolean {
    if (this.config.push === null) return false
    try {
      // A message of an older copy of the package cannot ask.
      return typeof message.wantsPush === 'function' && message.wantsPush()
    } catch (error) {
      this.#reportPush(error)
      return false
    }
  }

  #reportPush(error: unknown) {
    this.logger?.error(
      { err: error },
      'adonis-inertia-notifications: a push failed before it was sent; the notification was stored'
    )
  }

  /**
   * Pushes a delivery to its owner's devices, once committed and not awaited,
   * when push is on and asked for, the arrival is not quiet, the preferences
   * allow it (never for a critical message or a locked category), the row
   * survived a savepoint, and the owner has a device. Whatever fails is logged;
   * the row stays stored.
   */
  #pushAfter(
    target: NotifiableRef,
    message: InboxMessage,
    row: InboxNotification,
    quiet: boolean,
    verify: boolean
  ): void {
    if (quiet || !this.#mayPush(message)) return
    // Nothing of the push may fail the send, nor go unhandled.
    try {
      const exempt = message.isCritical() || this.#isLocked(message)
      const decided: InboxVerdict | null =
        typeof message[INBOX_VERDICT] === 'function' ? message[INBOX_VERDICT]() : null
      const pushVerdict =
        decided !== null && sameOwner(decided.target, target) ? decided.push : undefined
      // The same push as plain JSON, for a queue that stores its jobs.
      const job: PushJob = {
        kind: 'adonis-inertia-notifications:push',
        owner: { type: target.type, id: target.id },
        tenantId: target.tenantId ?? null,
        id: row.id,
        // Only what no row stores travels: a locked category is read again from
        // the row when the job runs.
        critical:
          message.isCritical() ||
          (exempt && !isLockedCategory(this.config.categories, row.category)),
      }
      const dispatch = () =>
        this.push.dispatch(async () => {
          const client = await this.#connectionAfterCommit()
          // Read again before sending: a push that waited in the queue skips a
          // row read, archived or deleted meanwhile. Fails closed for a
          // savepoint send, open otherwise.
          if (!(await this.#stillUnread(client, target, row, verify))) return
          if (!exempt && !(await this.#pushAllowed(client, target, row, pushVerdict))) return
          await this.push.deliverRow(target, row)
        }, job)
      const wait = this.#pushWait(target, message, row, exempt)
      if (wait === null) return dispatch()
      // The owner's push column is off (the mixin's verdict): nothing to hold.
      if (pushVerdict === false) return
      // Written after the commit, by this same hook: `settled()` waits for it.
      this.push.track(
        this.#holdPush(
          target,
          row,
          job,
          wait,
          dispatch,
          message.isMention(),
          sendIdFor(target, message)
        )
      )
    } catch (error) {
      this.#reportPush(error)
    }
  }

  /**
   * The minutes the push of `message` waits for its row to be read, or `null`
   * to push now: the message does not wait, is critical or locked (never held),
   * or the config has no `digests`.
   */
  #pushWait(
    target: NotifiableRef,
    message: InboxMessage,
    row: InboxNotification,
    exempt: boolean
  ): number | null {
    // A message of an older copy of the package cannot wait.
    const minutes =
      typeof message.getReadDelay === 'function' ? message.getReadDelay(PUSH_CHANNEL) : null
    if (minutes === null) return null
    const noHold = typeof message[IS_MARKED_NO_HOLD] === 'function' && message[IS_MARKED_NO_HOLD]()
    const fix = exempt
      ? 'a critical message or a locked category never waits'
      : noHold
        ? 'the class is never held (withInboxRules(Base, { hold: false }))'
        : this.config.digests === null
          ? 'waiting needs "digests" in the inbox config and its sender (inbox.digests.sendDue())'
          : null
    if (fix === null) return minutes
    this.#logIds(
      'warn',
      { owner: whoOf(target), item: row.id, type: message.getType(), channel: PUSH_CHANNEL },
      `adonis-inertia-notifications: unlessReadWithin() on "push": ${fix}; pushing now`
    )
    return null
  }

  /**
   * Holds the push of a stored row until its wait ends: a `push` item due
   * `minutes` from now, which `inbox.digests.sendDue()` hands to
   * `inbox.push.deliver(job)`. Not held for a person without a device; a write
   * that fails pushes now. Never rejects.
   */
  async #holdPush(
    target: NotifiableRef,
    row: InboxNotification,
    job: PushJob,
    minutes: number,
    dispatch: () => void,
    mention: boolean,
    sendId: string | null
  ): Promise<void> {
    try {
      if (!(await this.push.hasDevices(target))) return
      await this.#hold(
        target,
        {
          // One push per send, linked by the send id: of two sends of one key
          // stored out of order, the earlier is superseded and the row pushes
          // once.
          sendId: sendId ?? row.id,
          kind: 'push',
          channel: PUSH_CHANNEL,
          category: row.category,
          data: job,
          key: null,
          group: null,
          unlessRead: true,
          inInbox: false,
          // A mention passes a mute set during the wait.
          mention,
          digestAt: null,
          sendAt: new Date(this.#now() + minutes * 60_000),
        },
        null
      )
    } catch (error) {
      this.#logIds(
        'error',
        { owner: whoOf(target), item: row.id, channel: PUSH_CHANNEL, err: errorIds(error) },
        'adonis-inertia-notifications: holding a push until it is read failed, pushing it now'
      )
      try {
        dispatch()
      } catch (dispatchError) {
        this.#reportPush(dispatchError)
      }
    }
  }

  /**
   * The connection a push reads on once its transaction ended. A savepoint
   * send's push runs when knex settles the outermost transaction, before Lucid
   * drops a global transaction from its registry, so `db.connection()` may
   * still give the finished one. The push waits a few event-loop turns for
   * that, then reads on whatever it gives; a failed read fails closed (logged,
   * no push).
   *
   * On the write connection, since a replica that has not applied the commit
   * would answer "no such row".
   */
  async #connectionAfterCommit(): Promise<QueryClientContract> {
    const primary = () => this.db.connection(undefined, { mode: 'write' })
    let client = primary()
    for (let turn = 0; turn < 3 && finished(client); turn++) {
      await new Promise<void>((resolve) => setImmediate(resolve))
      client = primary()
    }
    return client
  }

  /**
   * `inbox.push.deliver(job)`: the row is read again by owner, tenant and id.
   * Nothing is pushed for a row that is gone, read or archived, that arrived
   * quietly, or whose owner's push preference is off now (unless its category
   * is locked or the job was `critical`). A push held for `unlessReadWithin()`
   * skips the quiet flags.
   */
  async #deliverJob(job: PushJob, held = false): Promise<void> {
    const target: NotifiableRef = { type: job.owner.type, id: job.owner.id, tenantId: job.tenantId }
    const client = await this.#connectionAfterCommit()
    const row = await InboxNotification.query({ client })
      .where(ownerScope(target))
      .where('id', job.id)
      .first()
    if (!row || row.readAt !== null || row.archivedAt !== null) return
    // A held push: the flags tell of the row's newest arrival, a later quiet
    // store of its key, not of this push's own.
    if (!held && (row.quiet || row.throttled)) return
    const exempt = job.critical || isLockedCategory(this.config.categories, row.category)
    if (!exempt && !(await this.#pushAllowed(client, target, row, undefined))) return
    await this.push.deliverRow(target, row)
  }

  /**
   * Whether the row of a push is still there, unread and not archived. A failed
   * read is logged and answers `!failClosed`: a savepoint send's row may have
   * been rolled back, any other row was committed.
   */
  async #stillUnread(
    client: QueryClientContract,
    target: NotifiableRef,
    row: InboxNotification,
    failClosed: boolean
  ) {
    try {
      await this.#beforePushRecheck?.()
      const there = await client
        .from(this.config.table)
        .where('id', row.id)
        .where(ownerScope(target))
        .whereNull('read_at')
        .whereNull('archived_at')
        .select('id')
        .first()
      return Boolean(there)
    } catch (error) {
      this.logger?.error(
        { err: error, target },
        failClosed
          ? 'adonis-inertia-notifications: checking that the row of a push was committed failed; not pushing'
          : 'adonis-inertia-notifications: reading the row of a push again failed; pushing it'
      )
      return !failClosed
    }
  }

  /**
   * Whether the owner's preferences allow the push: the mixin's verdict for
   * this owner, else the `push` column of the row's category. Fails open: a
   * read that fails is logged and the push is sent.
   */
  async #pushAllowed(
    client: QueryClientContract,
    target: NotifiableRef,
    row: InboxNotification,
    marked: boolean | undefined
  ): Promise<boolean> {
    if (marked !== undefined) return marked
    try {
      return await this.#allowsOn(client, target, row.category, PUSH_CHANNEL)
    } catch (error) {
      this.logger?.error(
        { err: error, target },
        'adonis-inertia-notifications: reading the push preference failed, pushing anyway'
      )
      return true
    }
  }

  /**
   * Counts a delivery against its category's throttle; flags its row when over.
   * Whether it was over.
   */
  async #countAndFlag(
    client: QueryClientContract,
    target: NotifiableRef,
    message: InboxMessage,
    row: InboxNotification
  ): Promise<boolean> {
    const throttled = await this.#throttled(target, message.getCategory())
    if (!throttled) return false
    // The row count is not checked on purpose: a row that moved to the top
    // meanwhile is not flagged, and the new row was counted itself.
    await client
      .from(this.config.table)
      .where('id', row.id)
      .where(ownerScope(target))
      .update({ throttled: true })
    row.throttled = true
    row.$hydrateOriginals()
    return true
  }

  /**
   * Whether a delivery of `category` is over its throttle; `false` without one
   * or on a failure. After a failure the limiter is left alone for
   * {@link THROTTLE_COOL_DOWN_MS}, or every send would wait for the timeout
   * again; the next try stamps the cool-down before asking, so concurrent sends
   * do not probe it too.
   */
  async #throttled(target: NotifiableRef, category: string | null): Promise<boolean> {
    if (!this.#throttle) return false
    if (this.#throttleFailing) {
      if (this.#now() - this.#throttleFailedAt < THROTTLE_COOL_DOWN_MS) return false
      this.#throttleFailedAt = this.#now()
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const hit = this.#throttle.hit(target, category)
      // The call is abandoned on a timeout: its late answer, or failure,
      // must not surface as an unhandled rejection.
      hit.catch(() => {})
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`the limiter did not answer in ${this.#throttleTimeout} ms`)),
          this.#throttleTimeout
        )
      })
      const over = await Promise.race([hit, timeout])
      this.#throttleFailing = false
      return over
    } catch (error) {
      // A limiter store that is down would fail every send: each is stored as
      // if not throttled, and the failure is logged once.
      this.#throttleFailedAt = this.#now()
      if (!this.#throttleFailing) {
        this.#throttleFailing = true
        this.logger?.error(
          { err: error },
          'adonis-inertia-notifications: the throttle failed to count; storing unthrottled'
        )
      }
      return false
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Moves a row to the top of its owner's list. The list is ordered by id (UUID
   * v7), so that means a new id, written in the same UPDATE as `patch` with a
   * fresh `created_at`; the old id goes to the front of `collapsed.ids` (the
   * newest {@link PREVIOUS_IDS}) so links to it still resolve. The caller
   * passes its transaction with the row read (and locked) in it, and announces
   * the new id with `replaces`; `row` is stale afterwards.
   *
   * The UPDATE is keyed by owner and tenant as well as id. `sendId` is the send
   * that moves the row: `null` for a send without one, `undefined` for a wake.
   * `builders` are the channels that send runs besides the inbox.
   */
  async #bump(
    trx: TransactionClientContract,
    row: InboxNotification,
    patch: BumpPatch = {},
    sendId?: string | null,
    builders: readonly string[] = []
  ): Promise<{ id: string; replaces: string }> {
    let id = sendId ?? v7()
    const stamp = sqlDateTime(trx, new Date(this.#now()))
    const { collapsed, ...columns } = patch
    // The previous ids are the row's own, whatever state the patch brings.
    const state = collapsed === undefined ? row.collapsed : collapsed
    let ids = [row.id, ...(row.collapsed?.ids ?? []).filter((old) => old !== row.id)]
    // A send id older than the row (stored out of order): the row never moves
    // down. It takes a fresh id and the send's id joins the previous ones
    // (`linkHeld()` relies on the order).
    if (typeof sendId === 'string' && sendId <= row.id) {
      ids = [...new Set([...ids, sendId])].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
      id = v7()
    }
    const next: CollapsedState = { ...(state ?? { v: 1 }), ids: ids.slice(0, PREVIOUS_IDS) }
    // The newest send that took the row: a send moves it to the newer of the
    // two ids; a wake (`sendId` undefined) keeps it.
    const sent = [row.collapsed?.send, sendId === undefined ? undefined : (sendId ?? id)].filter(
      (one): one is string => typeof one === 'string'
    )
    if (sent.length > 0) next.send = sent.sort().at(-1)
    else delete next.send
    // The newest send of each channel it runs.
    const sends =
      sendId === undefined
        ? row.collapsed?.sends
        : withSends(row.collapsed?.sends, builders, sendId ?? id)
    if (sends !== undefined) next.sends = sends
    else delete next.sends

    const updated: unknown = await trx
      .from(this.config.table)
      .where('id', row.id)
      .where('notifiable_type', row.notifiableType)
      .where('notifiable_id', row.notifiableId)
      .where('tenant_id', row.tenantId)
      .update({
        ...columns,
        id,
        collapsed: JSON.stringify(next),
        created_at: stamp,
        updated_at: stamp,
      })
    const count = Number(Array.isArray(updated) ? updated[0] : updated)
    // Typed so the callers can tell "the row went away meanwhile" from a failure.
    if (count !== 1) throw new InboxRowGoneError(row.id)
    return { id, replaces: row.id }
  }

  /**
   * The manager's internals for the package's own tests.
   *
   * @internal
   */
  [INBOX_TEST_HOOKS]() {
    return {
      bump: (
        trx: TransactionClientContract,
        row: InboxNotification,
        patch?: BumpPatch,
        sendId?: string | null,
        builders?: readonly string[]
      ) => this.#bump(trx, row, patch, sendId, builders),
      announce: (
        target: NotifiableRef,
        id: string,
        trx: TransactionClientContract | null,
        opts?: AnnounceOptions
      ) => this.#announce(target, id, trx, opts),
      wakeRow: (
        target: NotifiableRef,
        row: DueRow,
        pause?: (trx: TransactionClientContract) => Promise<void>
      ) => this.#wakeRow(target, row, pause),
      setThrottleTimeout: (ms: number) => {
        this.#throttleTimeout = ms
      },
      beforePushRecheck: (hook: (() => Promise<void>) | null) => {
        this.#beforePushRecheck = hook
      },
      beforeMark: (hook: (() => Promise<void>) | null) => {
        this.#beforeMark = hook
      },
      setAfterHoldCheck: (hook: (() => Promise<void>) | null) => {
        this.#afterHoldCheck = hook
      },
      setClock: (now: () => number) => {
        this.#now = now
      },
      setAfterLookup: (hook: ((ids: string[]) => Promise<void>) | null) => {
        this.#afterLookup = hook
      },
      setAfterLock: (hook: ((id: string) => Promise<void>) | null) => {
        this.#afterLock = hook
      },
      setAfterAnnouncementLock: (hook: (() => Promise<void>) | null) => {
        this.#afterAnnouncementLock = hook
      },
      setAfterSettingsSaved: (hook: (() => Promise<void>) | null) => {
        this.#afterSettingsSaved = hook
      },
    }
  }

  /**
   * A `key()` send: stores the first row with the key, or replaces it.
   *
   * Outside a caller's transaction the insert comes first, on its own: two
   * first sends racing settle on the unique index, and the loser and every
   * later send go through `#replaceKeyed` in a transaction of their own. The
   * insert stays out of it because on MySQL a skipped insert keeps a shared
   * lock until commit, and two re-sends each holding one while asking for the
   * row lock would deadlock. In the caller's transaction everything runs in it,
   * and racing sends can still deadlock on MySQL.
   */
  async #storeKeyed(
    target: NotifiableRef,
    message: InboxMessage,
    type: string,
    key: string,
    quiet: boolean,
    trx: TransactionClientContract | null
  ): Promise<InboxNotification | null> {
    if (trx) {
      // Read without a lock first: a locking read that finds no row takes a gap
      // lock on MySQL, and two first sends would deadlock on each other's
      // insert.
      const seen = await inboxQuery(target, trx).where('unique_key', key).select('id').first()
      const inserted = seen
        ? undefined
        : await this.#insertIgnore(trx, target, message, type, key, keyedState(message), {
            quiet,
          })
      const written = await this.#replaceKeyed(trx, target, message, type, key, quiet, inserted)
      return written && this.#deliver(target, message, written, quiet, trx)
    }

    const client = this.db.connection()
    const id = await this.#insertIgnore(client, target, message, type, key, keyedState(message), {
      quiet,
    })
    const row = await inboxQuery(target, client).where('unique_key', key).first()
    if (row?.id === id) return this.#deliver(target, message, { row }, quiet, null)
    const written = await this.#replaceKeyedOwn(target, message, type, key, quiet)
    return written && this.#deliver(target, message, written, quiet, null)
  }

  /**
   * `#replaceKeyed` in a transaction of its own, run again on a deadlock (up to
   * {@link COLLAPSE_ATTEMPTS_MAX} times): on MySQL it locks the key's index
   * then the primary key, a wake the reverse, and a re-send must not fail for
   * it.
   */
  async #replaceKeyedOwn(
    target: NotifiableRef,
    message: InboxMessage,
    type: string,
    key: string,
    quiet: boolean
  ): Promise<Written | null> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.db.transaction((t) =>
          this.#replaceKeyed(t, target, message, type, key, quiet)
        )
      } catch (error) {
        if (!isDeadlock(error) || attempt >= COLLAPSE_ATTEMPTS_MAX) throw error
      }
    }
  }

  /**
   * The replace path of a `key()` send: the row is read locked (outside SQLite)
   * and the decision is taken in JS from its `collapsed` state. A row gone
   * meanwhile is stored anew. `null` when the row refuses the send.
   */
  async #replaceKeyed(
    trx: TransactionClientContract,
    target: NotifiableRef,
    message: InboxMessage,
    type: string,
    key: string,
    quiet: boolean,
    inserted?: string | null
  ): Promise<Written | null> {
    const locked = () => {
      const query = inboxQuery(target, trx).where('unique_key', key)
      if (!isSqlite(trx)) query.forUpdate()
      return query.first()
    }

    let row = await locked()
    // The caller's insert stored it: a first send, nothing to replace.
    if (inserted !== undefined && row?.id === inserted) return { row }
    if (!row) {
      const id = await this.#insertIgnore(trx, target, message, type, key, keyedState(message), {
        quiet,
      })
      row = await locked()
      // The insert either stored the row or met one: either way it is there.
      if (!row)
        throw new Error(`adonis-inertia-notifications: no row with key "${key}" after insert`)
      if (row.id === id) return { row }
    }

    const once = message.getOnce()
    if (refusesReplacement(row, once)) return null
    // The same send run again after the row moved on: stored already.
    const sendId = sendIdFor(target, message)
    if (holdsSend(row, sendId)) return null

    const state = row.collapsed
    const sent = state?.once ?? []
    const moved = await this.#bump(
      trx,
      row,
      {
        type,
        category: message.getCategory(),
        group_key: message.getGroup(),
        data: JSON.stringify(message.toData()),
        quiet,
        throttled: false,
        read_at: null,
        seen_at: null,
        archived_at: null,
        snoozed_until: null,
        result: null,
        collapsed: {
          ...(state ?? { v: 1 }),
          keyed: true,
          // The newest MAX_ONCE_KEYS: an older key is forgotten, and replaces again.
          once: once === null ? sent : [...sent, once].slice(-MAX_ONCE_KEYS),
        },
      },
      sendId,
      sendBuildersFor(target, message)
    )
    const replaced = await inboxQuery(target, trx).where('id', moved.id).firstOrFail()
    return { row: replaced, replaces: moved.replaces }
  }

  /**
   * A `collapse()` send: the delivery joins the target's open window of its
   * group (same owner and tenant, `collapses_until` ahead, not archived or
   * snoozed), the newest first. That row comes back on top under a new id,
   * unread, with the new message and one more delivery, announced with
   * `replaces`. Without an open window the send stores a row that opens one for
   * `minutes`; later deliveries do not extend it.
   *
   * The window is looked up without a lock, then locked by id and checked
   * again, because a locking read that finds nothing takes gap locks on MySQL
   * and two first deliveries would deadlock. A delivery that lost the window
   * meanwhile looks again; after {@link COLLAPSE_ATTEMPTS} attempts it waits
   * for the newest window (`#collapseIntoNewest`), and past
   * {@link COLLAPSE_ATTEMPTS_MAX} deadlocks it opens a window of its own
   * (logged once). In the caller's transaction it never waits, since a deadlock
   * would roll back the app's work: it opens a window of its own instead.
   *
   * Two first deliveries can still both open a window: accepted; a later
   * delivery joins the newest.
   */
  async #storeCollapsing(
    target: NotifiableRef,
    message: InboxMessage,
    type: string,
    minutes: number,
    quiet: boolean,
    trx: TransactionClientContract | null
  ): Promise<InboxNotification | null> {
    const group = message.getGroup() as string
    if (trx) {
      for (let attempt = 0; attempt < COLLAPSE_ATTEMPTS; attempt++) {
        const open = await this.#openWindow(trx, target, group, false)
        if (!open) break
        const joined = await this.#collapseInto(trx, target, message, type, quiet, open.id)
        if (joined === ALREADY_STORED) return null
        if (joined) return this.#deliver(target, message, joined, quiet, trx)
      }
      const written = await this.#openNewWindow(trx, target, message, type, quiet, minutes)
      return written && this.#deliver(target, message, written, quiet, trx)
    }
    // Delivered (counted) once, whichever attempt wrote it.
    const client = this.db.connection()
    let exhausted = true
    for (let attempt = 0; attempt < COLLAPSE_ATTEMPTS_MAX; attempt++) {
      const open = await this.#openWindow(client, target, group, false)
      if (!open) {
        exhausted = false
        break
      }
      const wait = attempt >= COLLAPSE_ATTEMPTS
      let joined: Written | typeof ALREADY_STORED | null
      try {
        joined = await this.db.transaction((t) =>
          wait
            ? this.#collapseIntoNewest(t, target, message, type, quiet)
            : this.#collapseInto(t, target, message, type, quiet, open.id)
        )
      } catch (error) {
        if (!isDeadlock(error)) throw error
        continue
      }
      if (joined === ALREADY_STORED) return null
      if (joined) return this.#deliver(target, message, joined, quiet, null)
    }
    // Every attempt lost (the loop did not break on "no window").
    if (exhausted) this.#warnCollapseExhausted(group)
    const written = await this.#openNewWindow(client, target, message, type, quiet, minutes)
    return written && this.#deliver(target, message, written, quiet, null)
  }

  /**
   * A delivery lost every attempt and opens a second window: logged once, as it
   * signals heavy contention.
   */
  #warnCollapseExhausted(group: string) {
    if (this.#collapseExhaustedWarned) return
    this.#collapseExhaustedWarned = true
    this.logger?.warn(
      { group, attempts: COLLAPSE_ATTEMPTS_MAX },
      'adonis-inertia-notifications: a collapse delivery ran out of attempts and opened a second item for its group (logged once)'
    )
  }

  /** Waits for the newest open window of the group (a locking lookup) and collapses into it. */
  async #collapseIntoNewest(
    trx: TransactionClientContract,
    target: NotifiableRef,
    message: InboxMessage,
    type: string,
    quiet: boolean
  ): Promise<Written | typeof ALREADY_STORED | null> {
    const open = await this.#openWindow(trx, target, message.getGroup() as string, true)
    return open ? this.#collapseInto(trx, target, message, type, quiet, open.id) : null
  }

  /** The newest open window of the target's group: its row's id, or null. */
  #openWindow(client: QueryClientContract, target: NotifiableRef, group: string, lock: boolean) {
    const now = new Date(this.#now())
    const query = whereActive(
      inboxQuery(target, client)
        .where('group_key', group)
        .where('collapses_until', '>', sqlDateTime(client, now)),
      now
    )
      .orderBy('collapses_until', 'desc')
      .orderBy('id', 'desc')
      .select('id')
    if (lock && !isSqlite(client)) query.forUpdate()
    return query.first()
  }

  /**
   * Collapses the delivery into the row `id`, read locked and still an open
   * window of the group; `null` when it is not any more. {@link ALREADY_STORED}
   * when the row holds the send id already.
   */
  async #collapseInto(
    trx: TransactionClientContract,
    target: NotifiableRef,
    message: InboxMessage,
    type: string,
    quiet: boolean,
    id: string
  ): Promise<Written | typeof ALREADY_STORED | null> {
    const now = new Date(this.#now())
    const query = whereActive(
      inboxQuery(target, trx)
        .where('id', id)
        .where('group_key', message.getGroup() as string)
        .where('collapses_until', '>', sqlDateTime(trx, now)),
      now
    )
    if (!isSqlite(trx)) query.forUpdate()
    const row = await query.first()
    if (!row) return null
    const sendId = sendIdFor(target, message)
    if (holdsSend(row, sendId)) return ALREADY_STORED

    const moved = await this.#bump(
      trx,
      row,
      {
        type,
        category: message.getCategory(),
        data: JSON.stringify(message.toData()),
        quiet,
        throttled: false,
        read_at: null,
        seen_at: null,
        result: null,
        // Active means not snoozed or snoozed until a time gone by: a snooze
        // that ended and was not woken yet ends here.
        snoozed_until: null,
        collapsed: collapsedState(row.collapsed, message),
      },
      sendId,
      sendBuildersFor(target, message)
    )
    const joined = await inboxQuery(target, trx).where('id', moved.id).firstOrFail()
    return { row: joined, replaces: moved.replaces }
  }

  /** Stores the first delivery of a window, which stays open for `minutes`. */
  async #openNewWindow(
    client: QueryClientContract,
    target: NotifiableRef,
    message: InboxMessage,
    type: string,
    quiet: boolean,
    minutes: number
  ): Promise<Written | null> {
    const sendId = sendIdFor(target, message)
    const id = sendId ?? v7()
    const now = new Date(this.#now())
    const stamp = sqlDateTime(client, now)
    const record = {
      id,
      ...ownerScope(target),
      unique_key: null,
      type,
      category: message.getCategory(),
      group_key: message.getGroup(),
      data: JSON.stringify(message.toData()),
      quiet,
      collapsed: JSON.stringify({
        ...collapsedState(null, message),
        send: id,
        ...sendsOf(withSends(undefined, sendBuildersFor(target, message), id)),
      }),
      collapses_until: sqlDateTime(client, new Date(now.getTime() + minutes * 60_000)),
      created_at: stamp,
      updated_at: stamp,
    }
    if (sendId === null) {
      await client.knexQuery().table(this.config.table).insert(record)
    } else if ((await this.#insertCounting(client, record)) === 0) {
      // The same send run at once elsewhere stored it.
      return null
    }
    return { row: await inboxQuery(target, client).where('id', id).firstOrFail() }
  }

  /**
   * Inserts a row under `key` unless the target already has one: a skipped
   * insert, unlike a failed one, does not abort the caller's Postgres
   * transaction. Returns the id it tried; the caller reads the row back by key
   * to see whether it won.
   */
  /**
   * Inserts one inbox row, ignoring a clash on any unique key, and answers how
   * many rows it wrote (0 or 1). Raw, as the query builder does not say it on
   * MySQL or SQLite.
   */
  async #insertCounting(client: QueryClientContract, record: Record<string, unknown>) {
    const { sql, bindings } = client
      .knexQuery()
      .table(this.config.table)
      .insert(record)
      .onConflict()
      .ignore()
      .toSQL()
    return insertedCount(await client.rawQuery(sql, bindings as any[]))
  }

  async #insertIgnore(
    client: QueryClientContract,
    target: NotifiableRef,
    message: InboxMessage,
    type: string,
    key: string,
    collapsed: CollapsedState,
    { hidden = false, quiet = message.isQuiet() }: { hidden?: boolean; quiet?: boolean } = {}
  ): Promise<string | null> {
    // Never the send id for a hidden row: `#holdOnce` runs for a
    // switched-off inbox, whose verdict `sendIdFor` refuses anyway.
    const sendId = hidden ? null : sendIdFor(target, message)
    const id = sendId ?? v7()
    const stamp = sqlDateTime(client, new Date(this.#now()))
    const record = {
      id,
      ...ownerScope(target),
      unique_key: key,
      type,
      category: message.getCategory(),
      group_key: message.getGroup(),
      data: JSON.stringify(message.toData()),
      quiet: hidden || quiet,
      // The send that stored the row; a hidden row is none.
      collapsed: JSON.stringify(
        !hidden && collapsed !== null
          ? {
              ...collapsed,
              send: id,
              ...sendsOf(withSends(undefined, sendBuildersFor(target, message), id)),
            }
          : collapsed
      ),
      // A row that only holds a `once()` key: read, seen and archived.
      ...(hidden ? { read_at: stamp, seen_at: stamp, archived_at: stamp } : {}),
      created_at: stamp,
      updated_at: stamp,
    }
    if (sendId !== null) {
      // A clash on the send id too: `null` when nothing was written, so the
      // caller goes on as for a key held by another send.
      return (await this.#insertCounting(client, record)) === 0 ? null : id
    }
    await client
      .knexQuery()
      .table(this.config.table)
      .insert(record)
      .onConflict(['notifiable_type', 'notifiable_id', 'tenant_id', 'unique_key'])
      .ignore()
    return id
  }

  /**
   * The first send of a `once()` key. Two concurrent sends can both miss the
   * lookup in `store()`, so the insert settles who wins: the row is read back
   * by key, and if its id is not ours the send is "already sent".
   */
  async #insertOnce(
    target: NotifiableRef,
    message: InboxMessage,
    type: string,
    key: string,
    quiet: boolean,
    trx: TransactionClientContract | null
  ): Promise<InboxNotification | null> {
    const client = trx ?? this.db.connection()
    const id = await this.#insertIgnore(client, target, message, type, key, ONCE_STATE, { quiet })
    const row = await inboxQuery(target, client).where('unique_key', key).first()
    if (!row || row.id !== id) return null
    return this.#deliver(target, message, { row }, quiet, trx)
  }

  /**
   * Stores a past notification as it happened, for moving an app's old
   * notifications (say, Facteur's `notifications` table) into the inbox.
   *
   * - Its id is {@link importId}`(target, sourceId, sentAt)`, so it sorts by
   *   `sentAt` and importing the same source again is skipped by the primary
   *   key.
   * - `created_at` and `seen_at` are `sentAt`, `read_at` is `readAt` (unread
   *   without one).
   * - Nothing is announced, throttled or muted, and nothing collapses.
   * - A `key()` or `once()` message keeps its key; when the target already has
   *   a row with it, the import is skipped.
   *
   * Returns the row when this call stored it, `null` when it was skipped.
   * Throws `E_INBOX_IMPORT_ID_TAKEN` when the id is held by another owner's
   * row, and, before writing, `E_INBOX_MISSING_TYPE`, `E_INBOX_FIELD_TOO_LONG`,
   * a `TypeError` for an empty `sourceId` and a `RangeError` for a `sentAt` or
   * `readAt` that is not a date, is in the future or before 1970.
   */
  async import(
    target: NotifiableRef,
    message: InboxMessage,
    source: InboxImportSource
  ): Promise<InboxNotification | null> {
    const record = this.#importRecord(target, { message, ...source })
    const client = message.getTransaction() ?? this.db.connection()
    const [id] = await this.#importChunk(client, target, [record])
    return id === undefined ? null : inboxQuery(target, client).where('id', id).first()
  }

  /**
   * `import()` for many past notifications of one target, {@link IMPORT_CHUNK}
   * at a time. Every row is checked before the first is written. The messages
   * share one transaction, or none (a `TypeError` otherwise). Returns how many
   * rows were stored, so a re-run returns 0. `E_INBOX_IMPORT_ID_TAKEN` stops it
   * at the chunk that met it; earlier chunks stay stored.
   */
  async importMany(target: NotifiableRef, rows: InboxImportRow[]): Promise<number> {
    const records = rows.map((row) => this.#importRecord(target, row))
    const trxs = new Set(rows.map((row) => row.message.getTransaction()))
    if (trxs.size > 1) {
      throw new TypeError('importMany: the messages must share one transaction, or have none')
    }
    const [trx] = trxs
    const client = trx ?? this.db.connection()
    let inserted = 0
    for (let start = 0; start < records.length; start += IMPORT_CHUNK) {
      const chunk = records.slice(start, start + IMPORT_CHUNK)
      const stored = await this.#importChunk(client, target, chunk)
      inserted += stored.length
    }
    return inserted
  }

  /** Checks one import and turns it into the row to insert (columns as the insert takes them). */
  #importRecord(target: NotifiableRef, row: InboxImportRow): ImportRecord {
    const { message, sourceId, sentAt, readAt = null } = row
    const type = message.getType()
    if (!type) throw new E_INBOX_MISSING_TYPE()
    if (typeof sourceId !== 'string' || sourceId === '') {
      throw new TypeError('import: `sourceId` must be a non-empty string')
    }
    checkImportDate('sentAt', sentAt)
    if (readAt !== null) checkImportDate('readAt', readAt)
    const key = message.getKey()
    const once = message.getOnce()
    checkFieldLengths({
      key,
      once,
      type,
      category: message.getCategory(),
      group: message.getGroup(),
    })
    // The state a send would store: a keyed row stays replaceable by a later
    // key(), a once-only row holds its key.
    const collapsed = key !== null ? keyedState(message) : once !== null ? ONCE_STATE : null
    return {
      id: importId(target, sourceId, sentAt),
      ...ownerScope(target),
      unique_key: key ?? once,
      type,
      category: message.getCategory(),
      group_key: message.getGroup(),
      data: JSON.stringify(message.toData()),
      quiet: message.isQuiet(),
      collapsed: collapsed === null ? null : JSON.stringify(collapsed),
      sentAt,
      readAt,
    }
  }

  /**
   * Inserts the records, skipping any whose id or key is taken, in one `INSERT`
   * ignoring every unique conflict, so nothing aborts the caller's Postgres
   * transaction. MySQL's `IGNORE` would turn an out-of-range value into a
   * warning, so lengths and dates are checked before. Returns the ids this
   * insert stored.
   */
  async #importChunk(
    client: QueryClientContract,
    target: NotifiableRef,
    records: ImportRecord[]
  ): Promise<string[]> {
    if (records.length === 0) return []
    const ids = records.map((record) => record.id)
    // Only the target's rows: an id held by another owner is not "imported
    // before" (see below).
    const before = await inboxQuery(target, client).whereIn('id', ids).select('id')
    const taken = new Set(before.map((row) => row.id))
    // A source repeated in the chunk is inserted once: the first wins.
    const fresh: ImportRecord[] = []
    for (const record of records) {
      if (taken.has(record.id)) continue
      taken.add(record.id)
      fresh.push(record)
    }
    if (fresh.length === 0) return []
    await client
      .knexQuery()
      .table(this.config.table)
      .insert(
        fresh.map(({ sentAt, readAt, ...columns }) => ({
          ...columns,
          throttled: false,
          read_at: readAt === null ? null : sqlDateTime(client, readAt),
          seen_at: sqlDateTime(client, sentAt),
          created_at: sqlDateTime(client, sentAt),
          updated_at: sqlDateTime(client, readAt ?? sentAt),
        }))
      )
      .onConflict()
      .ignore()
    const after = await inboxQuery(target, client)
      .whereIn(
        'id',
        fresh.map((record) => record.id)
      )
      .select('id')
    const stored = new Set(after.map((row) => row.id))
    const skipped = fresh.map((record) => record.id).filter((id) => !stored.has(id))
    // A skipped row met the target's key (fine), or an id another owner holds
    // (a hash collision): never dropped in silence.
    if (skipped.length > 0) {
      const held = await client.from(this.config.table).whereIn('id', skipped).select('id').first()
      if (held) throw new E_INBOX_IMPORT_ID_TAKEN([held.id])
    }
    return fresh.map((record) => record.id).filter((id) => stored.has(id))
  }

  /**
   * The items of a notifiable, scoped by type, id and tenant. An `orWhere` must
   * go inside a grouped callback.
   */
  query(target: NotifiableRef): InboxQuery {
    return inboxQuery(target)
  }

  /**
   * Unread and unseen totals for a notifiable, plus the unread items of each
   * configured category and tab, `latest` (the newest id), `visible` (how many
   * rows the inbox list holds) and `wakeAt` (when the next snooze ends).
   * Archived and snoozed items never count.
   *
   * This is a read entry point: snoozes that already ended are brought back
   * first, on the manager's own connection, so never call it inside a
   * transaction. `client` reads on another connection (the primary, after a
   * lookup there). `{ wake: false }` reads the counts as they are, for the
   * response of a write: waking there would undo it.
   */
  async counts(
    target: NotifiableRef,
    opts: { wake?: boolean; scope?: AnnouncementScope | null; client?: QueryClientContract } = {}
  ): Promise<InboxCounts> {
    return this.#read(target, opts.wake !== false, true, opts.scope, opts.client)
  }

  /**
   * `counts()`, with the pause read only when `pause` is on: `page()` sends the
   * marks alone, so it never pays for it. `scope` is the read's announcement
   * scope, built here when not given.
   */
  async #read(
    target: NotifiableRef,
    wake: boolean,
    pause: boolean,
    scope?: AnnouncementScope | null,
    reader?: QueryClientContract
  ): Promise<InboxCounts> {
    const client = reader ?? this.db.connection()
    const read = await this.#scopeOf(target, scope, client)
    const { counts, due } = await this.#summary(client, target, pause, read)
    if (due === 0 || !wake) return counts
    // The arrivals of these wakes count with this read's scope, not one each.
    await this.#wake(target, read)
    const after = await this.#summary(client, target, pause, read)
    return after.counts
  }

  /**
   * Brings back the target's snoozes that already ended, each as a new
   * notification: on top under a new id, unread and unseen, announced with
   * `replaces`. Archived rows stay archived. Returns how many came back.
   *
   * There is no scheduler: the reads call it (`counts()`, `page()`, the routes
   * and the shared prop), so an item comes back on the user's next request,
   * which an open tab makes at `counts.wakeAt`. `wakeAll()` (the
   * `inbox:unsnooze` command) does it for every owner. At most
   * {@link WAKE_PER_READ} rows per call, each in a transaction of its own.
   */
  async wake(target: NotifiableRef): Promise<number> {
    return this.#wake(target)
  }

  /** `wake()`, the arrivals counted with `scope` (a read's) when given. */
  #wake(target: NotifiableRef, scope?: AnnouncementScope | null): Promise<number> {
    return this.#sweep(
      () => whereDue(inboxQuery(target), new Date(this.#now())),
      () => target,
      WAKE_PER_READ,
      false,
      scope === undefined ? undefined : { target, scope }
    )
  }

  /** `wake()` for every owner and tenant, by batches of {@link WAKE_BATCH}. */
  async wakeAll(): Promise<number> {
    return this.#sweep(
      () => whereDue(InboxNotification.query(), new Date(this.#now())),
      ownerOf,
      WAKE_BATCH,
      true
    )
  }

  /**
   * Reads due rows a batch at a time, the earliest snooze first (so the latest
   * to end lands on top), and wakes them one by one. A batch where nothing
   * could be woken ends the sweep, or it would loop.
   */
  async #sweep(
    due: () => InboxQuery,
    targetOf: (row: InboxNotification) => NotifiableRef,
    batch: number,
    repeat: boolean,
    known?: { target: NotifiableRef; scope: AnnouncementScope | null }
  ): Promise<number> {
    // The pause of each person, read once per sweep (not per row), and only
    // while pausing is on: what a wake during a pause arrives as.
    const pauses = new Map<string, Promise<boolean>>()
    const pausedOf = (target: NotifiableRef) => {
      const key = JSON.stringify([target.type, target.id])
      let paused = pauses.get(key)
      if (!paused) pauses.set(key, (paused = this.#pausedForWake(target)))
      return paused
    }
    // Announcement scope of each person and tenant, built once per sweep. Its
    // clock moves to each use.
    const scopes = new Map<string, Promise<AnnouncementScope | null>>()
    const keyOf = (target: NotifiableRef) =>
      JSON.stringify([target.type, target.id, target.tenantId ?? null])
    if (known) scopes.set(keyOf(known.target), Promise.resolve(known.scope))
    const scopeOf = (target: NotifiableRef) => {
      const key = keyOf(target)
      let scope = scopes.get(key)
      if (!scope) {
        scope = this.announcements.scopeFor(target)
        // A failed read is not kept: the next arrival tries again.
        scope.catch(() => scopes.delete(key))
        scopes.set(key, scope)
      }
      return scope
    }
    let woken = 0
    for (;;) {
      const rows = await due()
        .select('id', 'notifiable_type', 'notifiable_id', 'tenant_id', 'snoozed_until')
        .orderBy('snoozed_until', 'asc')
        .orderBy('id', 'asc')
        .limit(batch)
      let moved = 0
      for (const row of rows) {
        if (await this.#wakeRow(targetOf(row), row, undefined, pausedOf, scopeOf)) moved++
      }
      woken += moved
      if (!repeat || rows.length < batch || moved === 0) return woken
    }
  }

  /**
   * Brings one due row back: it is read again in a transaction (locked outside
   * SQLite) and only moves if it is still due with the same `snoozed_until`, so
   * a concurrent wake or a snooze again leaves it alone and it comes back, and
   * is announced, once. A failure is logged, never thrown. A row that is gone,
   * or a wake rolled back as a deadlock, is skipped silently; the next read
   * brings it back.
   *
   * While the owner is paused the row comes back quietly, except a row of a
   * locked category; otherwise its `quiet` mark is cleared. A row does not keep
   * whether its message was critical, so a woken critical item is quiet too.
   * `pause` is for the package's tests: it runs while the row is held.
   */
  async #wakeRow(
    target: NotifiableRef,
    seen: DueRow,
    pause?: (trx: TransactionClientContract) => Promise<void>,
    pausedOf: (target: NotifiableRef) => Promise<boolean> = (t) => this.#pausedForWake(t),
    scopeOf?: (target: NotifiableRef) => Promise<AnnouncementScope | null>
  ): Promise<{ id: string; replaces: string } | null> {
    const until = seen.snoozedUntil?.toMillis()
    if (until === undefined) return null
    const paused = await pausedOf(target)
    try {
      return await this.db.transaction(async (trx) => {
        const query = whereDue(inboxQuery(target, trx).where('id', seen.id), new Date(this.#now()))
        if (!isSqlite(trx)) query.forUpdate()
        const row = await query.first()
        // Compared as read through the same driver, so a precision the
        // binding would lose (microseconds on Postgres) cannot tell them apart.
        if (!row || row.snoozedUntil?.toMillis() !== until) return null
        await pause?.(trx)
        const quiet = paused && !isLockedCategory(this.config.categories, row.category)
        const moved = await this.#bump(trx, row, {
          snoozed_until: null,
          read_at: null,
          seen_at: null,
          // Written either way, as a key() replacement or a collapse does:
          // a row stored quietly (a pause, quiet()) wakes with sound.
          quiet,
          // The flag is the one of the row's latest delivery, and a wake is
          // one that is never counted against the throttle.
          throttled: false,
        })
        await this.#announce(target, moved.id, trx, {
          replaces: moved.replaces,
          ...(quiet ? { quiet: true as const } : {}),
          ...(scopeOf ? { scope: () => scopeOf(target) } : {}),
        })
        return moved
      })
    } catch (error) {
      if (error instanceof InboxRowGoneError) return null
      // A MySQL deadlock against a `key()` re-send of the same row (see
      // `#replaceKeyedOwn`) rolls the wake back: not a failure, the next read
      // wakes it.
      if (isDeadlock(error)) return null
      // Every read retries the row; logging it each time would flood the
      // log with one failure. Bounded, so a long-lived process cannot grow it.
      if (!this.#wakeFailures.has(seen.id)) {
        if (this.#wakeFailures.size >= WAKE_FAILURES_KEPT) this.#wakeFailures.clear()
        this.#wakeFailures.add(seen.id)
        this.logger?.error(
          { err: error },
          'adonis-inertia-notifications: failed to bring a snoozed item back'
        )
      }
      return null
    }
  }

  /** Whether a wake comes back quietly (paused, with pausing on). Fails open. */
  async #pausedForWake(target: NotifiableRef): Promise<boolean> {
    if (!this.config.pause) return false
    try {
      return (await this.#readPause(this.db.connection(), target, this.#now())) !== null
    } catch (error) {
      this.logger?.error(
        { err: error, target },
        'adonis-inertia-notifications: reading the pause failed, waking with sound'
      )
      return false
    }
  }

  /**
   * Whether the send goes through on every channel: `false` for a muted thread
   * (not a mention, critical or locked message), a `once()` key already sent,
   * or a `key()` held by a row stored with `once()` alone. `withInboxRules()`
   * asks it from `shouldSend()`. Reads in the message's transaction when it has
   * one.
   *
   * Preferences are not part of it, so `true` does not promise a row. It is a
   * check before the write: two racing sends can both pass it while `store()`
   * keeps one.
   */
  async wouldStore(target: NotifiableRef, message: InboxMessage): Promise<boolean> {
    // A message `store()` refuses is left for it to throw, where the send fails.
    if (invalidMessage(message) !== null) return true
    const client = message.getTransaction() ?? this.db.connection()
    if (await this.#skipsAsMuted(client, target, message)) return false
    const key = message.getKey()
    const unique = key ?? message.getOnce()
    if (unique === null) return true
    const row = await inboxQuery(target, client)
      .where('unique_key', unique)
      .select('id', 'collapsed')
      .first()
    if (!row) return true
    // `once()` alone: any row with the key holds it.
    if (key === null) return false
    return !refusesReplacement(row, message.getOnce())
  }

  /**
   * Muted: a message with a group, muting on, not a mention, critical or
   * locked, whose group the target muted.
   */
  async #skipsAsMuted(
    client: QueryClientContract,
    target: NotifiableRef,
    message: InboxMessage
  ): Promise<boolean> {
    const group = message.getGroup()
    if (group === null || !this.config.actions.mute) return false
    if (message.isMention() || message.isCritical()) return false
    if (this.#isLocked(message)) return false
    return this.#isMuted(client, target, group)
  }

  /**
   * Whether the message is of a locked category: its own, or the one
   * `withInboxRules()` resolved.
   */
  #isLocked(message: InboxMessage): boolean {
    // A message of an older copy of the package has no mark.
    if (typeof message[IS_MARKED_LOCKED] === 'function' && message[IS_MARKED_LOCKED]()) return true
    return isLockedCategory(this.config.categories, message.getCategory())
  }

  /**
   * Runs a read in a savepoint, so a failed read does not abort the caller's
   * Postgres transaction.
   */
  async #inSavepoint<R>(
    client: QueryClientContract,
    read: (client: QueryClientContract) => Promise<R>
  ): Promise<R> {
    if (!client.isTransaction) return read(client)
    return (client as TransactionClientContract).transaction((savepoint) => read(savepoint))
  }

  /**
   * Whether `store()` skips the message because the target switched its
   * category off for the `inbox` channel. Never for a critical or locked
   * message. No query while preferences are off, or when `withInboxRules()`
   * already decided for this target. Read in a savepoint; fails open (stores
   * anyway, logged).
   */
  async #skipsAsSwitchedOff(
    client: QueryClientContract,
    target: NotifiableRef,
    message: InboxMessage
  ): Promise<boolean> {
    if (!this.config.preferences || message.isCritical() || this.#isLocked(message)) return false
    // A message of an older copy of the package has no mark.
    const decided: InboxVerdict | null =
      typeof message[INBOX_VERDICT] === 'function' ? message[INBOX_VERDICT]() : null
    if (decided !== null && sameOwner(decided.target, target)) return !decided.allowed
    try {
      return !(await this.#allowsOn(client, target, message.getCategory(), INBOX_CHANNEL))
    } catch (error) {
      this.logger?.error(
        { err: error, target },
        'adonis-inertia-notifications: reading preferences failed, storing anyway'
      )
      return false
    }
  }

  /**
   * Whether `store()` stores the message quietly because its owner is paused or
   * outside their notification hours, in their zone. Not for a critical message
   * or a locked category. No query when both are off or the message is quiet
   * anyway, or when `holdPlan()` already read it for this send. Fails open: a
   * read that fails delivers with sound and is logged.
   */
  async #quietedByDnd(
    client: QueryClientContract,
    target: NotifiableRef,
    message: InboxMessage
  ): Promise<boolean> {
    if ((!this.config.pause && !this.config.notificationHours) || message.isQuiet()) return false
    if (message.isCritical() || this.#isLocked(message)) return false
    const known = this.#silenced.get(message)
    if (known && known.owner.type === target.type && known.owner.id === target.id) {
      return known.silenced
    }
    try {
      const settings = await this.#inSavepoint(client, (c) => this.#personSettings(c, target))
      return await this.#silencedNow(target, settings)
    } catch (error) {
      this.#logIds(
        'error',
        { owner: whoOf(target), err: errorIds(error) },
        'adonis-inertia-notifications: reading the pause or the notification hours failed, delivering with sound'
      )
      return false
    }
  }

  /** The pause running now and the hours the person turned on, from their settings. */
  #quietOf(settings: Record<string, unknown>, now: number = this.#now()): QuietNow {
    const hours = this.config.notificationHours
      ? savedHours(settings, this.config.notificationHours.days)
      : null
    return {
      pausedUntil: this.config.pause ? activePause(settings, now) : null,
      hours: hours?.enabled ? hours.days : null,
    }
  }

  /** The person's zone, from the app's hook or their settings: asked once per caller. */
  async #zoneOf(owner: NotifiableRef, settings: Record<string, unknown>): Promise<string> {
    return (await this.#hookZone(owner)) ?? savedZone(settings) ?? this.#defaultZone()
  }

  /** Whether the person is paused or outside their hours now (hours do not quiet without luxon). */
  async #silencedNow(owner: NotifiableRef, settings: Record<string, unknown>) {
    const quiet = this.#quietOf(settings)
    if (quiet.pausedUntil !== null) return true
    if (quiet.hours === null || this.#zoneMath === null) return false
    const zone = await this.#zoneOf(owner, settings)
    return silencedAt(quiet, zone, this.#zoneMath, new Date(this.#now()))
  }

  /**
   * Moves the held items after a committed change. Fails open: an error is
   * logged and never fails the save that is already done; the sender checks the
   * pause and hours again when the items come due.
   */
  async #rescheduleAfter(target: NotifiableRef, change: HeldChange) {
    if (this.config.digests === null) return
    try {
      await this.digests.rescheduleChanges(target, change)
    } catch (error) {
      this.#logIds(
        'error',
        { owner: whoOf(target), err: errorIds(error) },
        'adonis-inertia-notifications: moving the held digest items failed; they keep their send time'
      )
    }
  }

  /** Logs through the app's logger, if any; a logger that throws is swallowed. */
  #logIds(level: 'error' | 'warn', fields: object, text: string) {
    try {
      this.logger?.[level](fields, text)
    } catch {
      // Nothing more to do: the send goes on.
    }
  }

  /**
   * Uses up the `once()` key of a send whose category the target switched off
   * for the inbox, without showing anything (see `store()`): an insert that
   * ignores a conflict, then the keyed row read with a lock, run again on a
   * deadlock.
   */
  async #holdOnce(
    target: NotifiableRef,
    message: InboxMessage,
    type: string,
    trx: TransactionClientContract | null
  ): Promise<void> {
    const once = message.getOnce() as string
    const key = message.getKey()
    if (key === null) {
      // Any row with the key already holds it; the insert then does nothing.
      await this.#insertIgnore(
        trx ?? this.db.connection(),
        target,
        message,
        type,
        once,
        ONCE_STATE,
        {
          hidden: true,
        }
      )
      return
    }
    const hold = async (client: TransactionClientContract) => {
      // As `#storeKeyed`: no locking read that could find nothing (MySQL gap locks).
      const seen = await inboxQuery(target, client).where('unique_key', key).select('id').first()
      const inserted = seen
        ? undefined
        : await this.#insertIgnore(client, target, message, type, key, keyedState(message), {
            hidden: true,
          })
      const query = inboxQuery(target, client).where('unique_key', key)
      if (!isSqlite(client)) query.forUpdate()
      const row = await query.first()
      if (!row || row.id === inserted || refusesReplacement(row, once)) return
      const state = row.collapsed
      const sent = state?.once ?? []
      await client
        .knexQuery()
        .table(this.config.table)
        .where('id', row.id)
        .update({
          collapsed: JSON.stringify({
            ...(state ?? { v: 1 }),
            keyed: true,
            once: [...sent, once].slice(-MAX_ONCE_KEYS),
          }),
        })
    }
    if (trx) return hold(trx)
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.db.transaction(hold)
      } catch (error) {
        if (!isDeadlock(error) || attempt >= COLLAPSE_ATTEMPTS_MAX) throw error
      }
    }
  }

  /**
   * Mutes a group (a thread) for the target, in its tenant: new notifications
   * of the group are no longer stored for it, except mentions and critical
   * ones. What the target already has stays. Muting twice is muting once.
   */
  async mute(target: NotifiableRef, group: string, exceptUid?: string): Promise<void> {
    // MySQL's INSERT IGNORE would store a longer one cut short, a mute
    // nothing ever matches: refused as store() refuses it.
    checkFieldLengths({ group })
    const client = this.db.connection()
    await client
      .knexQuery()
      .table(this.config.mutesTable)
      .insert({
        ...ownerScope(target),
        group_key: group,
        created_at: sqlDateTime(client, new Date(this.#now())),
      })
      .onConflict(['notifiable_type', 'notifiable_id', 'tenant_id', 'group_key'])
      .ignore()
    await this.#changed(target, { action: 'mute', ids: [], group }, exceptUid)
  }

  /** Ends the target's mute of a group, in its tenant. Refuses a group `mute()` refuses. */
  async unmute(target: NotifiableRef, group: string, exceptUid?: string): Promise<void> {
    checkFieldLengths({ group })
    await this.#mutes(this.db.connection(), target).where('group_key', group).delete()
    await this.#changed(target, { action: 'unmute', ids: [], group }, exceptUid)
  }

  /**
   * The groups the target muted in its tenant, newest first, at most
   * {@link MUTES_LISTED}: for a screen of muted threads, which needs no item of
   * the group. As stored, like `isMuted`.
   */
  async mutes(target: NotifiableRef): Promise<InboxMuteEntry[]> {
    const client = this.db.connection()
    const rows: Array<{ group_key: string; created_at: unknown }> = await this.#mutes(
      client,
      target
    )
      .select('group_key', 'created_at')
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(MUTES_LISTED)
    return rows.map((row) => ({
      group: row.group_key,
      // Read by the convention the dates were written with (`sqlDateTime`).
      mutedAt: (parseSqlDateTime(client, row.created_at) ?? new Date(0)).toISOString(),
    }))
  }

  /** Whether the target muted the group in its tenant, as stored: `actions.mute` is ignored. */
  isMuted(target: NotifiableRef, group: string): Promise<boolean> {
    return this.#isMuted(this.db.connection(), target, group)
  }

  async #isMuted(client: QueryClientContract, target: NotifiableRef, group: string) {
    // A group longer than the column can never have been muted: answered
    // without a query (a read never throws, `store()` asks with any group).
    if (isFieldTooLong(group)) return false
    const row = await this.#mutes(client, target).where('group_key', group).select('id').first()
    return Boolean(row)
  }

  /** Which of `groups` the target muted in its tenant, in one query. */
  async mutedGroups(target: NotifiableRef, groups: string[]): Promise<Set<string>> {
    const unique = [...new Set(groups)].filter((group) => !isFieldTooLong(group))
    if (unique.length === 0) return new Set()
    const rows: Array<{ group_key: string }> = await this.#mutes(this.db.connection(), target)
      .whereIn('group_key', unique)
      .select('group_key')
    return new Set(rows.map((row) => row.group_key))
  }

  /**
   * The groups among `rows` the reader sees as muted: none while muting is off
   * (`actions.mute`).
   *
   * @internal
   */
  async mutedFor(
    target: NotifiableRef,
    rows: Array<Pick<InboxNotification, 'groupKey'>>
  ): Promise<Set<string>> {
    if (!this.config.actions.mute) return new Set()
    const groups = rows.map((row) => row.groupKey).filter((g): g is string => g !== null)
    return this.mutedGroups(target, groups)
  }

  /** The target's mutes, scoped like every inbox read (owner, tenant, column widths). */
  #mutes(client: QueryClientContract, target: NotifiableRef) {
    return client.from(this.config.mutesTable).where(ownerScope(target))
  }

  /**
   * The preferences table of the target in its tenant: every channel and
   * category of the config with the target's choices and translated labels.
   * Empty lists, without a query, while preferences are off.
   */
  async preferencesFor(
    target: NotifiableRef,
    translator: Translator = null
  ): Promise<PreferencesResponse> {
    const preferences = this.#offeredPreferences()
    if (!preferences) return preferencesResponse(null, new StoredPreferences(), translator)
    const features = this.#features()
    const stored = await this.#storedPreferences(this.db.connection(), target, features)
    return preferencesResponse(
      preferences,
      stored,
      translator,
      features,
      await this.#listedZone(target, features)
    )
  }

  /** The app's `timezoneOf` answer for the listing: it outranks the saved zone. */
  async #listedZone(target: NotifiableRef, features: PreferenceFeatures): Promise<string | null> {
    return readsSettings(features) ? await this.#hookZone(target, { log: false }) : null
  }

  /** Digests and notification hours, as the config has them (`null` each while off). */
  #features(): PreferenceFeatures {
    return { digests: this.config.digests, hours: this.config.notificationHours }
  }

  /** The table as offered to users: without a push-only column while push is off. */
  #offeredPreferences(): ResolvedInboxPreferences | null {
    const { preferences } = this.config
    return preferences ? offeredPreferences(preferences, this.config.push !== null) : null
  }

  /**
   * Saves the target's choices in its tenant and answers the table as it then
   * is. Locked or unknown categories, channels a category does not offer and
   * channels without a switch are ignored, not refused. What differs from the
   * stored value is written, and so is a value with no row yet. Everything is
   * decided and written in one transaction from a locked read on the write
   * connection; the last of concurrent saves wins.
   *
   * When something changed, `inbox:preferences_changed` carries just that, once
   * saved. Two identical saves at once can both emit it, so listeners must be
   * idempotent. A listener that throws is logged and never fails the save.
   */
  async setPreferences(
    target: NotifiableRef,
    update: PreferencesUpdate,
    translator: Translator = null
  ): Promise<PreferencesResponse> {
    const preferences = this.#offeredPreferences()
    if (!preferences) return preferencesResponse(null, new StoredPreferences(), translator)
    const { stored, saved } = await this.#savePreferences(preferences, target, update)
    const features = this.#features()
    const zone = await this.#listedZone(target, features)
    if (!saved) return preferencesResponse(preferences, stored, translator, features, zone)
    // Read again: a save running alongside may have changed other cells.
    // On the write connection: a replica may not have applied this save yet.
    const write = this.db.connection(undefined, { mode: 'write' })
    const now = await this.#storedPreferences(write, target, features)
    return preferencesResponse(preferences, now, translator, features, zone)
  }

  /**
   * Saves as `setPreferences` does, and answers what changed that a held digest
   * depends on.
   *
   * @internal
   */
  async savePreferences(
    target: NotifiableRef,
    update: PreferencesUpdate
  ): Promise<InboxPreferencesSaved> {
    const preferences = this.#offeredPreferences()
    if (!preferences) return { changed: { frequencies: [], hours: false, timezone: false } }
    const { changed } = await this.#savePreferences(preferences, target, update)
    return { changed }
  }

  async #savePreferences(
    preferences: ResolvedInboxPreferences,
    target: NotifiableRef,
    update: PreferencesUpdate
  ) {
    const features = this.#features()
    // Checked before anything is written, so a refused save writes nothing.
    const zone = this.#zoneOfUpdate(update, features)
    const hoursChange = this.#hoursOfUpdate(update, features)
    // One transaction for settings, cells and frequencies: all or nothing, the
    // event only once committed. Decided from a locked read on the write
    // connection; a deadlock runs it again.
    const write = async (trx: TransactionClientContract) => {
      const stored = await this.#storedPreferences(trx, target, features, true)
      const changes = changesOf(preferences, stored, update)
      const cellWrites = cellWritesOf(preferences, stored, update)
      const frequencies = frequencyChangesOf(preferences, stored, update, features.digests)
      const writes = frequencyWritesOf(preferences, stored, update, features.digests)
      const cells: Array<[string, string, boolean]> = [
        ...Object.entries(cellWrites.channels).map(
          ([channel, enabled]): [string, string, boolean] => [ANY, channel, enabled]
        ),
        ...Object.entries(cellWrites.categories).flatMap(([category, byChannel]) =>
          Object.entries(byChannel).map(([channel, enabled]): [string, string, boolean] => [
            category,
            channel,
            enabled,
          ])
        ),
      ]

      // The person's settings first: the week check needs the locked row,
      // and a refusal there rolls the rest back.
      let hours: InboxNotificationHours | null = null
      let zoneNow: string | null = null
      if (zone !== null || hoursChange !== null) {
        ;({ hours, zone: zoneNow } = await this.#saveSettings(
          trx,
          target,
          stored,
          zone,
          hoursChange,
          features
        ))
      }
      await this.#afterSettingsSaved?.()
      if (cells.length > 0) await this.#upsertPreferences(trx, target, cells)
      if (Object.keys(writes).length > 0) {
        await this.#upsertFrequencies(trx, target, writes, stored)
      }
      return { stored, changes, frequencies, hours, zoneNow }
    }
    // On Postgres a locking read finds no row to lock, so two first saves could
    // write a mix neither asked for. Serializable isolation makes one fail
    // (40001) and run again; MySQL deadlocks instead and one runs again.
    const isolation =
      this.db.connection().dialect.name === 'postgres'
        ? { isolationLevel: 'serializable' as const }
        : undefined
    let outcome: Awaited<ReturnType<typeof write>>
    for (let attempt = 1; ; attempt++) {
      try {
        outcome = await this.db.transaction(write, isolation)
        break
      } catch (error) {
        const retried = isDeadlock(error) || isSerializationFailure(error)
        if (!retried) throw error
        if (attempt >= SAVE_ATTEMPTS) throw new E_INBOX_PREFERENCES_BUSY([], { cause: error })
        // Jittered: two saves that collided do not collide again in step.
        const wait = Math.ceil(Math.random() * SAVE_BACKOFF_MS * attempt)
        await new Promise((resolve) => setTimeout(resolve, wait))
      }
    }
    const { stored, changes, frequencies, hours, zoneNow: savedZoneNow } = outcome
    const frequencyKeys = Object.keys(frequencies)
    const cellCount =
      Object.keys(changes.channels).length +
      Object.values(changes.categories).reduce(
        (n, byChannel) => n + Object.keys(byChannel).length,
        0
      )

    const changed = {
      frequencies: frequencyKeys,
      hours: hours !== null,
      // A zone the app's hook answers outranks the one saved.
      timezone: savedZoneNow !== null && (await this.#hookZone(target, { log: false })) === null,
    }
    // Committed: the held items follow, before the event, so its listeners see
    // them moved. A failure is logged and never fails the save.
    await this.#rescheduleAfter(target, {
      categories: changed.frequencies,
      timezone: changed.timezone,
      quiet: changed.hours,
    })
    const saved = cellCount > 0 || changed.frequencies.length > 0 || hours !== null
    if (!saved && savedZoneNow === null) return { stored, saved: false, changed }

    const event: InboxPreferencesChanged = {
      target,
      ...changes,
      ...(frequencyKeys.length > 0 ? { frequencies } : {}),
      ...(hours !== null ? { notificationHours: hours } : {}),
      ...(savedZoneNow !== null ? { timezone: savedZoneNow } : {}),
    }
    try {
      await this.emitter.emit('inbox:preferences_changed', event)
    } catch (error) {
      // The choices are saved: a listener that fails must not report them as not.
      this.logger?.error(
        { err: error },
        'adonis-inertia-notifications: an inbox:preferences_changed listener failed'
      )
    }
    return { stored, saved: true, changed }
  }

  /**
   * The zone a save carries, while digests or hours are on; a non-zone or fixed
   * offset is refused.
   */
  #zoneOfUpdate(update: PreferencesUpdate, features: PreferenceFeatures): string | null {
    if (!readsSettings(features) || update.timezone === undefined || update.timezone === null) {
      return null
    }
    const zone = canonicalTimeZone(update.timezone)
    if (zone === null) {
      throw invalidPreferences(
        'timezone',
        'timezone must be an IANA time zone such as "Europe/Paris" (not an offset)'
      )
    }
    return zone
  }

  /**
   * The hours a save carries, while they are on: each day checked alone, the
   * week once the row is locked.
   */
  #hoursOfUpdate(
    update: PreferencesUpdate,
    features: PreferenceFeatures
  ): { enabled?: boolean; days: Partial<Record<InboxWeekdayName, string[]>> } | null {
    const given = update.notificationHours
    if (!features.hours || given === undefined || given === null) return null
    if (typeof given !== 'object') {
      throw invalidPreferences('notificationHours', 'notificationHours must be { enabled?, days? }')
    }
    if (given.enabled !== undefined && typeof given.enabled !== 'boolean') {
      throw invalidPreferences(
        'notificationHours.enabled',
        'notificationHours.enabled must be a boolean'
      )
    }
    const days: Partial<Record<InboxWeekdayName, string[]>> = {}
    const asked = (given.days ?? {}) as Record<string, unknown>
    for (const day of WEEKDAYS) {
      if (asked[day] === undefined) continue
      // Named by the request's field.
      const problem = hoursDayProblem(`notificationHours.days.${day}`, asked[day])
      if (problem !== null) {
        throw invalidPreferences(`notificationHours.days.${day}`, problem.replaceAll('"', ''))
      }
      days[day] = asked[day] as string[]
    }
    return { ...(given.enabled === undefined ? {} : { enabled: given.enabled }), days }
  }

  /**
   * Writes the zone and the hours on the person's row, in the save's
   * transaction (`trx`), with the locked read the pause uses: the days change
   * on the hours as stored once the row is locked, so a save of Monday keeps a
   * save of Tuesday made at the same time. Answers the hours and the zone when
   * they changed. A change that changes nothing writes nothing, and a week
   * without a range is refused.
   */
  async #saveSettings(
    trx: TransactionClientContract,
    target: NotifiableRef,
    stored: StoredPreferences,
    zone: string | null,
    hoursChange: { enabled?: boolean; days: Partial<Record<InboxWeekdayName, string[]>> } | null,
    features: PreferenceFeatures
  ): Promise<{ hours: InboxNotificationHours | null; zone: string | null }> {
    let hours: InboxNotificationHours | null = null
    let zoneChanged: string | null = null
    const change = (settings: Record<string, unknown>) => {
      hours = null
      zoneChanged = null
      const next = { ...settings }
      if (zone !== null && !sameZone(savedZone(settings), zone)) {
        next.timezone = zone
        zoneChanged = zone
      }
      if (hoursChange !== null && features.hours) {
        const current = savedHours(settings, features.hours.days)
        const wanted: InboxNotificationHours = {
          enabled: hoursChange.enabled ?? current.enabled,
          days: normalizeDays(hoursChange.days, current.days),
        }
        if (wanted.enabled && WEEKDAYS.every((day) => wanted.days[day].length === 0)) {
          throw invalidPreferences(
            'notificationHours.days',
            'notificationHours.days must have at least one range in the week while the hours are on'
          )
        }
        if (JSON.stringify(wanted) !== JSON.stringify(current)) {
          next.notification_hours = wanted
          hours = wanted
        }
      }
      return hours === null && zoneChanged === null ? null : next
    }
    if (change(stored.personSettings) === null) return { hours: null, zone: null }
    await this.#rewriteSettingsIn(trx, target, true, change)
    return { hours, zone: zoneChanged }
  }

  /**
   * Whether the target receives `category` through the Facteur channel
   * `channel`, in its tenant. `true` without a query when preferences are off,
   * the category is null, not in the table or locked, or no preference channel
   * or category column covers the channel. Otherwise off when the channel's
   * switch is off, else the stored choice (default on, off for opt-in).
   */
  async allows(target: NotifiableRef, category: string | null, channel: string): Promise<boolean> {
    return this.#allowsOn(this.db.connection(), target, category, channel)
  }

  async #allowsOn(
    client: QueryClientContract,
    target: NotifiableRef,
    category: string | null,
    channel: string
  ): Promise<boolean> {
    const { preferences } = this.config
    if (!preferences) return true
    const entry = preferenceCategory(preferences, category)
    const decides = undecided(preferences, entry, channel)
    if (decides === true) return true
    // The savepoint only around the read: none when nothing is read.
    const stored = await this.#inSavepoint(client, (c) => this.#storedPreferences(c, target))
    return verdict(stored, entry!, decides)
  }

  /**
   * `allows` for every Facteur channel the preferences cover, by channel name,
   * with at most one query. Empty while preferences are off. Reads in a
   * savepoint of `trx` when given: on SQLite a read outside the send's
   * transaction would wait forever, and on Postgres a failed read would abort
   * it.
   */
  async channelVerdicts(
    target: NotifiableRef,
    category: string | null,
    trx: TransactionClientContract | null = null
  ): Promise<Record<string, boolean>> {
    const { preferences } = this.config
    if (!preferences) return {}
    const entry = preferenceCategory(preferences, category)
    const verdicts: Record<string, boolean> = {}
    const pending: Array<[string, ResolvedPreferenceChannel]> = []
    for (const channel of coveredChannels(preferences)) {
      const decides = undecided(preferences, entry, channel)
      if (decides === true) verdicts[channel] = true
      else pending.push([channel, decides])
    }
    if (pending.length === 0) return verdicts
    const stored = await this.#inSavepoint(trx ?? this.db.connection(), (client) =>
      this.#storedPreferences(client, target)
    )
    for (const [channel, decides] of pending) verdicts[channel] = verdict(stored, entry!, decides)
    return verdicts
  }

  /**
   * `channelVerdicts()`, and which channels of the send to hold, from the same
   * read of the owner's rows and the person's `('*', '*')` row of tenant `''`.
   * `withInboxRules()` calls it instead of `channelVerdicts()` while digests
   * are on.
   *
   * A Facteur channel is held when it is on, `digests.channels` covers it, the
   * message is neither locked nor `critical`, there is an inbox message, and
   * the person gets the category in a digest or is paused or outside their
   * hours now. `digestAt` is the next digest (`null` for `instant`), `sendAt`
   * it, or now, moved past the pause and into the hours.
   *
   * Reads in a savepoint of `trx` when given. A read that fails throws (the
   * mixin then sends every channel); a time that cannot be computed holds
   * nothing and is logged. It also keeps whether the person is quiet for
   * `message`, which `store()` reuses.
   */
  async holdPlan(
    owner: NotifiableRef,
    category: string | null,
    message: InboxMessage | null,
    trx: TransactionClientContract | null = null
  ): Promise<{ verdicts: Record<string, boolean>; hold: Record<string, HoldDecision> }> {
    const { preferences, digests } = this.config
    if (!preferences || !digests) {
      return { verdicts: await this.channelVerdicts(owner, category, trx), hold: {} }
    }
    const entry = preferenceCategory(preferences, category)
    const exempt = message === null || message.isCritical() || this.#isLocked(message)
    const verdicts: Record<string, boolean> = {}
    const pending: Array<[string, ResolvedPreferenceChannel]> = []
    // A pause and the hours hold every category but a locked one, including no
    // category or one outside the table; those wait as `instant` ones do.
    const holdable = new Set<string>()
    for (const channel of coveredChannels(preferences)) {
      const decides = undecided(preferences, entry, channel)
      const column = coveringChannel(preferences, channel)
      if (!exempt && column !== undefined && digests.channels.includes(column.key)) {
        holdable.add(channel)
      }
      if (decides === true) verdicts[channel] = true
      else pending.push([channel, decides])
    }
    // Channels that wait for `unlessReadWithin()`: never for an exempt message,
    // never the inbox or the push (the inbox holds the push itself).
    const waits = exempt ? new Map<string, number>() : readDelays(message)
    const quietens = this.config.pause !== null || this.config.notificationHours !== null
    if (pending.length === 0 && (holdable.size === 0 || !quietens) && waits.size === 0) {
      return { verdicts, hold: {} }
    }
    // On the write connection: a replica behind a frequency save, a pause or an
    // hours change would mail at once.
    const stored = await this.#inSavepoint(
      trx ?? this.db.connection(undefined, { mode: 'write' }),
      (client) => this.#storedPreferences(client, owner, this.#features())
    )
    for (const [channel, decides] of pending) verdicts[channel] = verdict(stored, entry!, decides)

    const hold: Record<string, HoldDecision> = {}
    const held = [...holdable.keys()].filter((channel) => verdicts[channel] && !waits.has(channel))
    // A channel switched off is not sent at all: it does not wait either.
    const waiting = [...waits.keys()].filter((channel) => verdicts[channel] !== false)
    if (held.length === 0 && waiting.length === 0 && (exempt || !quietens)) {
      return { verdicts, hold }
    }
    try {
      const settings = stored.personSettings
      const quiet = this.#quietOf(settings)
      const math = this.#zoneMath
      if (math === null) throw new Error('the time math is not loaded')
      const frequencies = new Map(
        [...held, ...waiting].map((channel) => [
          channel,
          // Only a digest channel waits in a digest; any other waits alone.
          holdable.has(channel)
            ? heldFrequency(preferences, digests, stored, category, channel)
            : null,
        ])
      )
      // The zone only when something depends on it: the app's hook runs once,
      // and not at all when no channel is held.
      const zone =
        quiet.hours !== null ||
        [...frequencies.values()].some((frequency) => frequency !== null && frequency !== 'instant')
          ? await this.#zoneOf(owner, settings)
          : this.#defaultZone()
      const now = new Date(this.#now())
      if (message !== null && !exempt) {
        this.#silenced.set(message, { owner, silenced: silencedAt(quiet, zone, math, now) })
      }
      for (const channel of held) {
        const decision = holdDecision({
          frequency: frequencies.get(channel) ?? null,
          quiet,
          zone,
          schedule: digests,
          math,
          now,
        })
        if (decision !== null) hold[channel] = decision
      }
      for (const channel of waiting) {
        hold[channel] = waitDecision({
          frequency: frequencies.get(channel) ?? null,
          minutes: waits.get(channel)!,
          quiet,
          zone,
          schedule: digests,
          math,
          now,
        })
      }
    } catch (error) {
      // Fail open: the channel goes out now.
      this.#logIds(
        'error',
        { owner: whoOf(owner), err: errorIds(error) },
        'adonis-inertia-notifications: deciding whether to hold the send failed, sending it now'
      )
    }
    return { verdicts, hold }
  }

  /**
   * Holds one channel of a send: writes the item in the digest table, in a
   * savepoint of `trx` when given, else on the manager's connection. The same
   * send and channel held again keeps the first item. Throws when the write
   * fails: `withInboxRules()` then sends the channel at once.
   */
  async hold(
    target: NotifiableRef,
    item: HeldItemInput,
    trx: TransactionClientContract | null = null
  ): Promise<void> {
    if (trx !== null) return this.#inTurn(trx, () => this.#hold(target, item, trx))
    return this.#hold(target, item, null)
  }

  /** Runs `fn` once the writes queued before it on `trx` settled, whether they succeeded or not. */
  // Never call `store()` or the public `hold()` from inside a turn on the same
  // transaction: it would wait for itself. Call `#hold` directly.
  #inTurn<T>(trx: TransactionClientContract, fn: () => Promise<T>): Promise<T> {
    const previous = this.#turns.get(trx) ?? Promise.resolve()
    const run = previous.then(fn, fn)
    this.#turns.set(
      trx,
      run.catch(() => {})
    )
    return run
  }

  async #hold(
    target: NotifiableRef,
    item: HeldItemInput,
    trx: TransactionClientContract | null
  ): Promise<void> {
    const rowStored = await this.#inSavepoint(trx ?? this.db.connection(), async (client) => {
      // The inbox may have stored the row first (Facteur sends the channels
      // at once): then the item is born marked. Otherwise `store()` marks it.
      const stored =
        item.inInbox && (await this.#holdsStoredRow(target, item, trx === null ? null : client))
      await this.#afterHoldCheck?.()
      const stamp = sqlDateTime(client, new Date(this.#now()))
      await client
        .knexQuery()
        .table(this.config.digestTable)
        .insert({
          ...ownerScope(target),
          send_id: item.sendId,
          kind: item.kind,
          channel: item.channel,
          category: item.category,
          item_key: item.key,
          item_group: item.group,
          data: JSON.stringify(item.data ?? null),
          unless_read: item.unlessRead,
          in_inbox: item.inInbox,
          row_stored: stored,
          mention: item.mention === true,
          digest_at: item.digestAt === null ? null : sqlDateTime(client, item.digestAt),
          wait_until: item.waitUntil ? sqlDateTime(client, item.waitUntil) : null,
          send_at: sqlDateTime(client, item.sendAt),
          claimed_by: null,
          claimed_until: null,
          created_at: stamp,
          updated_at: stamp,
        })
        .onConflict(['notifiable_type', 'notifiable_id', 'tenant_id', 'send_id', 'channel'])
        .ignore()
      return stored
    })
    // The inbox may store the row and run its mark between the read above and
    // the insert, leaving the item unmarked. Read again once the insert is
    // committed. A row stored and removed within milliseconds can still be
    // mailed. A failure is logged, never thrown (a throw would send the channel
    // at once).
    if (trx !== null || !item.inInbox || rowStored) return
    try {
      if (!(await this.#holdsStoredRow(target, item, null))) return
      await this.db
        .connection()
        .knexQuery()
        .table(this.config.digestTable)
        .where(ownerScope(target))
        .where('send_id', item.sendId)
        .where('channel', item.channel)
        .update({ row_stored: true })
    } catch (error) {
      this.#logIds(
        'error',
        { owner: whoOf(target), item: item.sendId, err: errorIds(error) },
        'adonis-inertia-notifications: marking a held item whose row was stored meanwhile failed; it will be sent as never stored'
      )
    }
  }

  /**
   * Whether the send of a held item has its inbox row already: a row under the
   * send id, or, for a `key()` or collapse send, a row of that key or group
   * listing it among its previous ids. In the caller's transaction when there
   * is one, else on the write connection.
   */
  async #holdsStoredRow(
    target: NotifiableRef,
    item: HeldItemInput,
    trx: QueryClientContract | null
  ): Promise<boolean> {
    const read = async (client: QueryClientContract) => {
      const own = await inboxQuery(target, client).where('id', item.sendId).select('id').first()
      if (own !== null) return true
      if (item.key === null && item.group === null) return false
      const rows = await inboxQuery(target, client)
        .where((query) => {
          if (item.key !== null) query.where('unique_key', item.key)
          if (item.group !== null) query.orWhere('group_key', item.group)
        })
        .select('id', 'collapsed')
      return rows.some((row) => holdsSend(row, item.sendId))
    }
    return read(trx ?? this.db.connection(undefined, { mode: 'write' }))
  }

  /**
   * The target's preference rows in its tenant: the one query of every read.
   * While digests or hours are on, it also reads the settings and the person's
   * row of tenant `''`.
   */
  async #storedPreferences(
    client: QueryClientContract,
    target: NotifiableRef,
    features: PreferenceFeatures | null = null,
    lock = false
  ) {
    const owner = ownerScope(target)
    // A save reads its rows locked (outside SQLite): a save running
    // alongside waits, and the read sees what it wrote.
    const locked = <Q extends { forUpdate(): unknown }>(query: Q) => {
      if (lock && !isSqlite(client)) query.forUpdate()
      return query
    }
    if (features === null || !readsSettings(features)) {
      const rows = await locked(
        client
          .from(this.config.preferencesTable)
          .where(owner)
          .select('category', 'channel', 'enabled')
      )
      return new StoredPreferences(rows)
    }
    const person = { ...ownerScope(pauseOwner(target)), category: ANY, channel: ANY }
    const query = client.from(this.config.preferencesTable)
    if (owner.tenant_id === '') query.where(owner)
    else query.where((q) => q.where(owner).orWhere((p) => p.where(person)))
    const rows = await locked(
      query.select('category', 'channel', 'enabled', 'settings', 'tenant_id')
    )
    return new StoredPreferences(rows)
  }

  /**
   * Writes the frequencies on the categories' `(category, '*')` rows in one
   * upsert (sorted, run again on a deadlock outside a transaction), merged into
   * the settings the row has (`stored`, read locked in the same transaction).
   */
  async #upsertFrequencies(
    client: QueryClientContract,
    target: NotifiableRef,
    frequencies: Record<string, string>,
    stored: StoredPreferences
  ) {
    const owner = ownerScope(target)
    const sorted = Object.entries(frequencies).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    for (let attempt = 0; ; attempt++) {
      const now = sqlDateTime(client, new Date(this.#now()))
      try {
        await client
          .knexQuery()
          .table(this.config.preferencesTable)
          .insert(
            sorted.map(([category, frequency]) => ({
              ...owner,
              category,
              channel: ANY,
              enabled: null,
              settings: JSON.stringify({ ...stored.categorySettings(category), frequency }),
              created_at: now,
              updated_at: now,
            }))
          )
          .onConflict(['notifiable_type', 'notifiable_id', 'tenant_id', 'category', 'channel'])
          .merge(['settings', 'updated_at'])
        return
      } catch (error) {
        // In a transaction the database rolled it back: its caller runs it again.
        if (!isDeadlock(error) || client.isTransaction || attempt >= RELOOKUP_ATTEMPTS - 1) {
          throw error
        }
      }
    }
  }

  /**
   * The person's zone: what the app's `timezoneOf` answers, else the zone they
   * saved, else `digests.timezone`, else `'UTC'`. A hook that throws or answers
   * something that is not a zone is logged and the next source is used. Read on
   * the write connection, since it decides a send time right after a save.
   */
  async timezoneOf(owner: NotifiableRef): Promise<string> {
    const hooked = await this.#hookZone(owner)
    if (hooked !== null) return hooked
    const settings = await this.#personSettings(
      this.db.connection(undefined, { mode: 'write' }),
      owner
    )
    return savedZone(settings) ?? this.#defaultZone()
  }

  /**
   * What quiets the person now, from one read of their settings row: the end of
   * a running pause, their hours while turned on, and their zone. On `client`
   * when given, else on the write connection.
   */
  async quietState(owner: NotifiableRef, client?: QueryClientContract): Promise<InboxQuietState> {
    const settings = await this.#personSettings(
      client ?? this.db.connection(undefined, { mode: 'write' }),
      owner
    )
    return { ...this.#quietOf(settings), timezone: await this.#zoneOf(owner, settings) }
  }

  /**
   * Whether the person is paused or outside their notification hours now (what
   * quiets an announcement fetched for its arrival). No query while neither
   * feature is on. Fails open: a read that fails is logged and answers `false`.
   */
  async quietNow(owner: NotifiableRef): Promise<boolean> {
    if (!this.config.pause && !this.config.notificationHours) return false
    try {
      const settings = await this.#personSettings(this.db.connection(), owner)
      return await this.#silencedNow(owner, settings)
    } catch (error) {
      this.#logIds(
        'error',
        { owner: whoOf(owner), err: errorIds(error) },
        'adonis-inertia-notifications: reading the pause or the notification hours failed, the announcement plays its alerts'
      )
      return false
    }
  }

  /** The settings of the person's `('*', '*')` row of tenant `''`; `{}` without it. */
  async #personSettings(client: QueryClientContract, owner: NotifiableRef, lock = false) {
    const query = client
      .from(this.config.preferencesTable)
      .where({ ...ownerScope(pauseOwner(owner)), category: ANY, channel: ANY })
      .select('settings')
    if (lock && !isSqlite(client)) query.forUpdate()
    const row = await query.first()
    return row ? readSettings(row.settings) : {}
  }

  #defaultZone(): string {
    return this.config.digests?.timezone ?? 'UTC'
  }

  /**
   * The zone the app's `timezoneOf` answers, in its spelling; `null` without a
   * hook, for an empty answer, or for a hook that throws or answers something
   * that is not a zone (logged unless `log` is off).
   */
  async #hookZone(owner: NotifiableRef, options: { log?: boolean } = {}): Promise<string | null> {
    const hook = this.config.timezoneOf
    if (hook === null) return null
    const who = { type: owner.type, id: owner.id, tenantId: owner.tenantId ?? null }
    const log = (level: 'error' | 'warn', fields: object, message: string) => {
      if (options.log === false) return
      try {
        this.logger?.[level](fields, message)
      } catch {
        // A logger that throws must not cost the person their zone.
      }
    }
    let answer: unknown
    try {
      answer = await hook({ type: owner.type, id: owner.id })
    } catch (error) {
      log(
        'error',
        { owner: who, err: { name: (error as Error)?.name } },
        'adonis-inertia-notifications: the "timezoneOf" hook threw or rejected; using the next zone'
      )
      return null
    }
    if (answer === null || answer === undefined || answer === '') return null
    const zone = canonicalTimeZone(answer)
    if (zone === null) {
      log(
        'warn',
        { owner: who },
        'adonis-inertia-notifications: the "timezoneOf" hook answered something that is not an IANA time zone; using the next zone'
      )
    }
    return zone
  }

  /**
   * Writes the cells in one upsert, in a fixed order so two saves never take
   * their row locks crosswise. MySQL may still roll one back as a deadlock: the
   * statement runs again, up to {@link RELOOKUP_ATTEMPTS} times.
   */
  async #upsertPreferences(
    client: QueryClientContract,
    target: NotifiableRef,
    cells: Array<[string, string, boolean]>
  ) {
    const owner = ownerScope(target)
    const sorted = [...cells].sort(([a, b], [c, d]) =>
      a === c ? (b < d ? -1 : b > d ? 1 : 0) : a < c ? -1 : 1
    )
    for (let attempt = 0; ; attempt++) {
      const now = sqlDateTime(client, new Date(this.#now()))
      try {
        await client
          .knexQuery()
          .table(this.config.preferencesTable)
          .insert(
            sorted.map(([category, channel, enabled]) => ({
              ...owner,
              category,
              channel,
              enabled,
              created_at: now,
              updated_at: now,
            }))
          )
          .onConflict(['notifiable_type', 'notifiable_id', 'tenant_id', 'category', 'channel'])
          .merge(['enabled', 'updated_at'])
        return
      } catch (error) {
        // In a transaction the database rolled it back: its caller runs it again.
        if (!isDeadlock(error) || client.isTransaction || attempt >= RELOOKUP_ATTEMPTS - 1) {
          throw error
        }
      }
    }
  }

  /**
   * Pauses notifications for the person `target` names until `until`: new inbox
   * arrivals are still stored and counted, but arrive quietly (no toast, sound
   * or desktop alert), except critical messages and locked categories. The
   * pause holds in every tenant of the owner. Other channels (mail) still go
   * out, unless digests hold them. Saved even while `pause` is off in the
   * config, and ignored until it is on.
   *
   * Pausing again moves the end. When it changed, `inbox:paused` is emitted
   * once committed (a listener that throws is logged), and the owner's other
   * tabs are told with `changed { action: 'pause' }`.
   *
   * Throws `E_INBOX_INVALID_PAUSE`, saving nothing, for an end that is not a
   * date, not in the future, or more than {@link MAX_PAUSE_DAYS} days ahead.
   *
   * @param exceptUid @internal The realtime id of the tab that asked. Not part
   *   of the API.
   */
  async pause(target: NotifiableRef, until: Date, exceptUid?: string): Promise<void> {
    const time = until instanceof Date ? until.getTime() : Number.NaN
    if (Number.isNaN(time)) throw new E_INBOX_INVALID_PAUSE(['the end is not a valid date'])
    const now = this.#now()
    const end = new Date(time).toISOString()
    if (time <= now) throw new E_INBOX_INVALID_PAUSE([`the end ${end} must be in the future`])
    if (time > now + MAX_PAUSE_DAYS * 24 * 60 * 60 * 1000) {
      throw new E_INBOX_INVALID_PAUSE([
        `the end ${end} must be at most ${MAX_PAUSE_DAYS} days ahead`,
      ])
    }
    const previous = await this.#rewriteSettings(target, true, (settings) => ({
      ...settings,
      paused_until: end,
    }))
    if (previous !== null && activePause(previous, now)?.getTime() === time) return
    if (this.config.pause)
      await this.#rescheduleAfter(target, { categories: [], timezone: false, quiet: true })
    await this.#emit('inbox:paused', { target, until: new Date(time) })
    if (this.config.pause) await this.#changed(target, { action: 'pause', ids: [] }, exceptUid)
  }

  /**
   * Ends the pause of the person `target` names, in every tenant. `true` when a
   * pause was running; then `inbox:resumed` is emitted and the other tabs are
   * told, as for `pause()`. Saved even while `pause` is off.
   *
   * @param exceptUid @internal As for `pause()`. Not part of the API.
   */
  async resume(target: NotifiableRef, exceptUid?: string): Promise<boolean> {
    const now = this.#now()
    const previous = await this.#rewriteSettings(target, false, (settings) =>
      settings.paused_until === null || settings.paused_until === undefined
        ? null
        : { ...settings, paused_until: null }
    )
    // Any end that was saved: the held items wait for no pause now.
    if (this.config.pause && typeof previous?.paused_until === 'string') {
      await this.#rescheduleAfter(target, { categories: [], timezone: false, quiet: true })
    }
    if (previous === null || activePause(previous, now) === null) return false
    await this.#emit('inbox:resumed', { target })
    if (this.config.pause) await this.#changed(target, { action: 'resume', ids: [] }, exceptUid)
    return true
  }

  /**
   * When the pause of the person `target` names ends, or `null` (not paused,
   * ended, or `pause` off).
   */
  async pausedUntil(target: NotifiableRef): Promise<Date | null> {
    if (!this.config.pause) return null
    return this.#readPause(this.db.connection(), target, this.#now())
  }

  /** The end of the owner's pause running at `now`, or `null`: one small query. */
  async #readPause(client: QueryClientContract, target: NotifiableRef, now: number) {
    const row = await client
      .from(this.config.preferencesTable)
      .where({ ...ownerScope(pauseOwner(target)), category: ANY, channel: ANY })
      .select('settings')
      .first()
    return row ? activePause(readSettings(row.settings), now) : null
  }

  /**
   * Rewrites the settings of the owner's `('*', '*')` row (tenant `''`) with
   * `change`, which gets the stored settings and answers the new ones, or
   * `null` to leave them. The row is read locked (outside SQLite) and the JSON
   * merged in JS. Without the row it is first inserted when `create` (an insert
   * that ignores a conflict, so two first writes keep one row). It is looked
   * for without a lock first, since a locking read that finds nothing takes a
   * gap lock on MySQL and two first writes would deadlock. Answers the settings
   * as they were, or `null` when there was no row and none was made.
   */
  async #rewriteSettings(
    target: NotifiableRef,
    create: boolean,
    change: (settings: Record<string, unknown>) => Record<string, unknown> | null
  ): Promise<Record<string, unknown> | null> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.db.transaction((trx) =>
          this.#rewriteSettingsIn(trx, target, create, change)
        )
      } catch (error) {
        if (!isDeadlock(error) || attempt >= COLLAPSE_ATTEMPTS_MAX) throw error
      }
    }
  }

  /** `#rewriteSettings` in a transaction of the caller, which runs it again on a deadlock. */
  async #rewriteSettingsIn(
    trx: TransactionClientContract,
    target: NotifiableRef,
    create: boolean,
    change: (settings: Record<string, unknown>) => Record<string, unknown> | null
  ): Promise<Record<string, unknown> | null> {
    const where = { ...ownerScope(pauseOwner(target)), category: ANY, channel: ANY }
    const table = this.config.preferencesTable
    const seen = await trx.from(table).where(where).select('id').first()
    if (!seen) {
      if (!create) return null
      const stamp = sqlDateTime(trx, new Date(this.#now()))
      await trx
        .knexQuery()
        .table(table)
        .insert({ ...where, enabled: null, settings: null, created_at: stamp, updated_at: stamp })
        .onConflict(['notifiable_type', 'notifiable_id', 'tenant_id', 'category', 'channel'])
        .ignore()
    }
    const query = trx.from(table).where(where).select('id', 'settings')
    if (!isSqlite(trx)) query.forUpdate()
    const row = await query.first()
    if (!row) throw new Error('adonis-inertia-notifications: no settings row after insert')
    const previous = readSettings(row.settings)
    const next = change(previous)
    if (next !== null) {
      await trx
        .from(table)
        .where('id', row.id)
        .update({
          settings: JSON.stringify(next),
          updated_at: sqlDateTime(trx, new Date(this.#now())),
        })
    }
    return previous
  }

  /**
   * Emits an event once its write is committed; a listener that throws is
   * logged, never fails the write.
   */
  async #emit<Name extends 'inbox:paused' | 'inbox:resumed'>(name: Name, event: EventsList[Name]) {
    try {
      await this.emitter.emit(name, event)
    } catch (error) {
      this.logger?.error({ err: error }, `adonis-inertia-notifications: an ${name} listener failed`)
    }
  }

  /**
   * One page of items, newest first. Ids are UUID v7, so the last id of a page
   * is a stable cursor: items arriving while the user scrolls never shift the
   * next page.
   */
  async list(
    target: NotifiableRef,
    opts: ListOptions = {}
  ): Promise<{ rows: InboxNotification[]; nextCursor: string | null }> {
    const { perPage, filter } = this.#listParams(opts)
    const rows = await this.#listRows(target, opts, filter, perPage)
    const hasMore = rows.length > perPage
    if (hasMore) rows.pop()
    return { rows, nextCursor: hasMore ? rows[rows.length - 1].id : null }
  }

  /**
   * One page of the notification center: `list()` merged with the announcements
   * `target` sees, newest first, both read after the same cursor with the same
   * filter and merged by id (an announcement's id is a v7 minted when it was
   * published, so one cursor serves both). Forward only.
   *
   * `scope` is the read's (`inbox.announcements.scopeFor()`), built here when
   * not given; with `null` it is `list()`, query for query.
   */
  async listEntries(
    target: NotifiableRef,
    opts: ListOptions = {},
    scope?: AnnouncementScope | null
  ): Promise<{ entries: InboxEntry[]; nextCursor: string | null }> {
    const read = await this.#scopeOf(target, scope)
    const { perPage, filter } = this.#listParams(opts)
    const rows = await this.#listRows(target, opts, filter, perPage)
    const entries: InboxEntry[] = rows.map((row) => ({ kind: 'notification', row }))
    if (read !== null) {
      const query = this.#visibleAnnouncements(target, read)
      this.#filterAnnouncements(query, read, filter, opts)
      const client = query.client
      const found = await query
        .orderBy(`${this.config.announcementsTable}.id`, 'desc')
        .limit(perPage + 1)
      for (const row of found) {
        entries.push({ kind: 'announcement', row: toAnnouncementRow(client, row) })
      }
      entries.sort(newestEntryFirst)
      entries.length = Math.min(entries.length, perPage + 1)
    }
    const hasMore = entries.length > perPage
    if (hasMore) entries.pop()
    return { entries, nextCursor: hasMore ? entries[entries.length - 1].row.id : null }
  }

  /** The page size (capped) and the filter of a list, by the list's rules. */
  #listParams(opts: ListOptions): { perPage: number; filter: InboxFilter | undefined } {
    // A NaN (from a sloppy parse) would slip past min/max and break the limit.
    const requested = Number.isFinite(opts.perPage)
      ? Math.trunc(opts.perPage as number)
      : this.config.perPage
    const perPage = Math.max(1, Math.min(requested, this.config.maxPerPage))
    // Without snoozing there is no Snoozed list: fall back to all.
    const filter = opts.filter === 'snoozed' && !this.config.actions.snooze ? 'all' : opts.filter
    return { perPage, filter }
  }

  /** The notifications of a page, `perPage + 1` of them at most (the extra one tells there are more). */
  async #listRows(
    target: NotifiableRef,
    opts: ListOptions,
    filter: InboxFilter | undefined,
    perPage: number
  ): Promise<InboxNotification[]> {
    const query = inboxQuery(target)
    if (filter === 'archived') {
      query.whereNotNull('archived_at')
    } else if (filter === 'snoozed') {
      whereSnoozed(query, new Date(this.#now()))
    } else {
      whereActive(query, new Date(this.#now()))
      if (filter === 'unread') query.whereNull('read_at')
    }
    if (opts.tab !== undefined) this.#whereTab(query, opts.tab)
    if (opts.category) query.where('category', opts.category)
    if (opts.cursor) query.where('id', '<', opts.cursor)

    // One extra row tells whether a next page exists without a count query.
    return query.orderBy('id', 'desc').limit(perPage + 1)
  }

  /** The announcements `target` sees in `scope`, on the manager's read connection. */
  #visibleAnnouncements(
    target: NotifiableRef,
    scope: AnnouncementScope,
    client: QueryClientContract = this.db.connection()
  ): AnnouncementQuery {
    return visibleAnnouncements(
      client,
      {
        announcements: this.config.announcementsTable,
        states: this.config.announcementStatesTable,
      },
      target,
      scope
    )
  }

  /**
   * The list's filter on the announcements: the state columns have no namesake
   * there, so the same fragments serve.
   */
  #filterAnnouncements(
    query: AnnouncementQuery,
    scope: AnnouncementScope,
    filter: InboxFilter | undefined,
    opts: ListOptions
  ) {
    const table = this.config.announcementsTable
    const stamp = sqlDateTime(query.client, scope.now)
    if (filter === 'archived') {
      query.whereNotNull('archived_at')
    } else if (filter === 'snoozed') {
      query.whereNull('archived_at').where('snoozed_until', '>', stamp)
    } else {
      const { sql, bindings } = notSnoozedCondition(stamp)
      query.whereNull('archived_at').whereRaw(sql, bindings as any[])
      if (filter === 'unread') query.whereNull('read_at')
    }
    if (opts.tab !== undefined) {
      const tab = this.config.tabs.find((candidate) => candidate.key === opts.tab)
      if (!tab) throw new E_INBOX_UNKNOWN_TAB([opts.tab])
      const { sql, bindings } = tabCondition(query.client, tab)
      query.whereRaw(`(${sql})`, bindings as any[])
    }
    if (opts.category) query.where(`${table}.category`, opts.category)
    if (opts.cursor) query.where(`${table}.id`, '<', opts.cursor)
  }

  /** The ids on top of the center, newest first: what the shared prop sends as `latestIds`. */
  async latestIds(
    target: NotifiableRef,
    limit: number,
    scope?: AnnouncementScope | null
  ): Promise<string[]> {
    const read = await this.#scopeOf(target, scope)
    const rows = await whereActive(inboxQuery(target), new Date(this.#now()))
      .select('id')
      .orderBy('id', 'desc')
      .limit(limit)
    const ids = rows.map((row) => row.id)
    if (read === null) return ids
    const table = this.config.announcementsTable
    const query = this.#visibleAnnouncements(target, read)
    this.#filterAnnouncements(query, read, 'all', {})
    const found = await query
      .clearSelect()
      .select(`${table}.id`)
      .orderBy(`${table}.id`, 'desc')
      .limit(limit)
    ids.push(...found.map((row: Record<string, unknown>) => String(row.id)))
    return ids.sort(newestIdFirst).slice(0, limit)
  }

  /**
   * The item `id` of the center as `target` sees it: its notification
   * (`findByAnyId`, by a previous id too), else an announcement it sees. `null`
   * for anything else, including an announcement outside its audience or
   * tenant.
   */
  async findEntry(
    target: NotifiableRef,
    id: string,
    scope?: AnnouncementScope | null
  ): Promise<InboxEntry | null> {
    // Exact id, then an announcement, then previous ids (a scan): an
    // announcement id is never a previous id, so the scan is not paid for it.
    const current = await this.find(target, id)
    if (current) return { kind: 'notification', row: current }
    const read = await this.#scopeOf(target, scope)
    const announcement = await this.announcements.findVisible(target, id, read)
    if (announcement) return { kind: 'announcement', row: announcement }
    const row = await this.#findByPreviousId(target, id)
    return row ? { kind: 'notification', row } : null
  }

  find(target: NotifiableRef, id: string): Promise<InboxNotification | null> {
    return inboxQuery(target).where('id', id).first()
  }

  /**
   * Like `find`, but also by an id the row had before it moved to the top under
   * a new one (a link in an email, a push, an old tab). Previous ids live in
   * the `collapsed` JSON column, read in JS over the owner's
   * {@link PREVIOUS_ID_SCAN} most recent rows, since JSON SQL differs per
   * database. `anyTenant` looks in every tenant of the owner (the `open`
   * route): the row carries its own `tenantId`, and writes about it go through
   * that tenant.
   */
  async findByAnyId(
    target: NotifiableRef,
    id: string,
    opts: { anyTenant?: boolean } = {}
  ): Promise<InboxNotification | null> {
    const owned = () => (opts.anyTenant ? personQuery(target) : inboxQuery(target))
    const current = await owned().where('id', id).first()
    if (current) return current
    return this.#findByPreviousId(target, id, opts)
  }

  /** `findByAnyId` past the exact id: a previous id among the owner's newest rows. */
  async #findByPreviousId(
    target: NotifiableRef,
    id: string,
    opts: { anyTenant?: boolean } = {}
  ): Promise<InboxNotification | null> {
    const owned = () => (opts.anyTenant ? personQuery(target) : inboxQuery(target))
    // Only the two columns the scan needs: `data` can be large, and only
    // the one row that matches is read whole.
    const recent = await owned()
      .select('id', 'collapsed')
      .orderBy('id', 'desc')
      .limit(PREVIOUS_ID_SCAN)
    const match = recent.find((row) => row.collapsed?.ids?.includes(id))
    return match ? owned().where('id', match.id).first() : null
  }

  /**
   * The entries of a list as the wire's items, in the reader's locale. The
   * mutes of the notifications' threads are read at once, and each item says
   * whether it is an announcement.
   */
  async serializeEntries(
    target: NotifiableRef,
    entries: InboxEntry[],
    translator: Translator
  ): Promise<InboxItem[]> {
    const rows = entries.flatMap((entry) => (entry.kind === 'notification' ? [entry.row] : []))
    const muted = await this.mutedFor(target, rows)
    const announcements = this.config.announcements !== null
    const now = new Date(this.#now())
    return entries.map((entry) =>
      entry.kind === 'announcement'
        ? serializeAnnouncement(entry.row, translator, this.config.tabs, now)
        : serializeItem(entry.row, translator, this.config.tabs, {
            muted: entry.row.groupKey !== null && muted.has(entry.row.groupKey),
            announcements,
          })
    )
  }

  /**
   * Finds the row each held item belongs to, by the send id the item kept with
   * its `key()` and collapse `group` (`null` unless the message collapsed).
   * Every link gets an answer, in up to three steps:
   *
   * 1. one query for the send ids that are a row's current id (`current`);
   * 2. for those left, the owner's {@link PREVIOUS_ID_SCAN} newest rows read
   *    for their previous ids;
   * 3. for those left with a key or group, the live rows of those keys and
   *    groups newer than the send: a row answers when it lists the send among
   *    its previous ids, or lists {@link PREVIOUS_IDS} of them, all newer (more
   *    moves than it keeps pushed it out). A row with fewer ids that does not
   *    list it is another send's.
   *
   * Everything else is `gone`. Scoped to the owner and tenant of `target`, read
   * through `client` (the sender's transaction) or else the write connection.
   */
  async linkHeld(
    target: NotifiableRef,
    links: Array<{ sendId: string; key: string | null; group: string | null }>,
    client?: QueryClientContract
  ): Promise<Map<string, HeldLink>> {
    const answers = new Map<string, HeldLink>()
    if (links.length === 0) return answers
    const db = client ?? this.db.connection(undefined, { mode: 'write' })
    const wanted = new Map(links.map((link) => [link.sendId, link]))
    const left = () => [...wanted.keys()].filter((id) => !answers.has(id))

    for (const row of await inboxQuery(target, db).whereIn('id', [...wanted.keys()])) {
      answers.set(row.id, { state: 'row', row, current: true })
    }
    if (left().length > 0) {
      const recent = await inboxQuery(target, db)
        .select('id', 'collapsed')
        .orderBy('id', 'desc')
        .limit(PREVIOUS_ID_SCAN)
      const matched = new Map<string, string>()
      for (const id of left()) {
        const match = recent.find((row) => row.collapsed?.ids?.includes(id))
        if (match) matched.set(id, match.id)
      }
      if (matched.size > 0) {
        const rows = await inboxQuery(target, db).whereIn('id', [...new Set(matched.values())])
        for (const [id, rowId] of matched) {
          const row = rows.find((candidate) => candidate.id === rowId)
          if (row) answers.set(id, { state: 'row', row, current: false })
        }
      }
    }

    const rest = left()
      .map((id) => wanted.get(id)!)
      .filter((link) => link.key !== null || link.group !== null)
    if (rest.length > 0) {
      const keys = rest.flatMap((link) => (link.key === null ? [] : [link.key]))
      const groups = rest.flatMap((link) =>
        link.key === null && link.group !== null ? [link.group] : []
      )
      const oldest = rest.map((link) => link.sendId).sort()[0]
      const candidates = await inboxQuery(target, db)
        .where('id', '>', oldest)
        .where((query) => {
          if (keys.length > 0) query.whereIn('unique_key', keys)
          if (groups.length > 0) {
            query.orWhere((byGroup) =>
              byGroup.whereIn('group_key', groups).whereNotNull('collapses_until')
            )
          }
        })
        .orderBy('id', 'asc')
      for (const link of rest) {
        const row = heldFallback(link, candidates)
        if (row) answers.set(link.sendId, { state: 'row', row, current: false })
      }
    }

    for (const id of wanted.keys()) if (!answers.has(id)) answers.set(id, { state: 'gone' })
    return answers
  }

  /**
   * Applies a state change to the given items. Ids of other notifiables are
   * left out, and so are items already in the requested state: the returned ids
   * are the ones that changed.
   *
   * An announcement the person sees changes their own state of it (`delete`
   * removes it from their center only); one they do not see is left out.
   * `scope` is the read's (`inbox.announcements.scopeFor()`), built here when
   * not given.
   */
  async mark(
    target: NotifiableRef,
    ids: string[],
    action: MarkAction,
    exceptUid?: string,
    scope?: AnnouncementScope | null
  ): Promise<string[]> {
    return this.#mark(target, ids, action, undefined, exceptUid, scope)
  }

  /**
   * Snoozes the given items until `until` (cut to the second): they leave the
   * inbox and its counts, and come back as new once the time has come. Archived
   * items are left out; a snoozed one gets the new time. Returns the ids that
   * changed. A time more than {@link MAX_SNOOZE_DAYS} days ahead throws a
   * `RangeError`.
   */
  async snooze(
    target: NotifiableRef,
    ids: string[],
    until: Date,
    exceptUid?: string,
    scope?: AnnouncementScope | null
  ): Promise<string[]> {
    if (Number.isNaN(until.getTime())) throw new TypeError('snooze: `until` is not a valid date')
    // The route's rule: a time gone by is refused, within the clock skew it
    // allows. The manager's clock (`testing.setClock`), as the pause's.
    const now = this.#now()
    if (until.getTime() < now - SNOOZE_CLOCK_SKEW_MS) {
      throw new RangeError('snooze: `until` is in the past')
    }
    if (until.getTime() > now + MAX_SNOOZE_DAYS * 24 * 60 * 60 * 1000) {
      throw new RangeError(`snooze: \`until\` must be at most ${MAX_SNOOZE_DAYS} days ahead`)
    }
    return this.#mark(target, ids, 'snooze', wholeSeconds(until), exceptUid, scope)
  }

  /**
   * Ends the snooze of the given items now: they are back in the inbox in their
   * place (read stays read). Returns the ids that changed. An announcement's
   * snooze that already ended is not ended again.
   */
  unsnooze(
    target: NotifiableRef,
    ids: string[],
    exceptUid?: string,
    scope?: AnnouncementScope | null
  ): Promise<string[]> {
    return this.#mark(target, ids, 'unsnooze', undefined, exceptUid, scope)
  }

  async #mark(
    target: NotifiableRef,
    ids: string[],
    action: ChangeAction,
    until: Date | undefined,
    exceptUid: string | undefined,
    scope: AnnouncementScope | null | undefined
  ): Promise<string[]> {
    if (ids.length === 0) return []
    // Read before the transaction: the audiences are the app's code, which
    // may query on a connection of its own.
    const read = await this.#scopeOf(target, scope, undefined, true)

    const affected = await this.db.transaction(async (trx) => {
      const query = this.#pending(inboxQuery(target, trx).whereIn('id', ids), action)
      const changed = await this.#apply(trx, query, action, until)
      const announcements = await this.#applyAnnouncements(
        trx,
        target,
        read,
        action,
        (q) => q.whereIn(`${this.config.announcementsTable}.id`, ids),
        until
      )
      return announcements.length === 0 ? changed : [...changed, ...announcements].sort()
    })

    const change: InboxChange = { action, ids: affected }
    if (until) change.until = until.toISOString()
    await this.#changed(target, change, exceptUid)
    return affected
  }

  /** Narrows a query to a configured tab. A stale key from a direct call is a bug in the caller. */
  #whereTab(query: InboxQuery, key: string) {
    const tab = this.config.tabs.find((candidate) => candidate.key === key)
    if (!tab) throw new E_INBOX_UNKNOWN_TAB([key])
    const { sql, bindings } = tabCondition(query.client, tab)
    query.whereRaw(`(${sql})`, bindings as any[])
  }

  /**
   * "Mark all" for the visible (not archived) list. `before` is the newest id
   * the client had loaded, so later arrivals are left alone. `tab` and
   * `category` narrow it like the list; `onlyRead` (archive only) leaves unread
   * items where they are. Returns the ids that changed.
   */
  async markAll(
    target: NotifiableRef,
    action: 'read' | 'seen' | 'archive',
    opts: { before?: string; category?: string; tab?: string; onlyRead?: boolean } = {},
    exceptUid?: string,
    scope?: AnnouncementScope | null
  ): Promise<string[]> {
    const read = await this.#scopeOf(target, scope, undefined, true)
    const affected = await this.db.transaction(async (trx) => {
      // The inbox on screen: snoozed items are out of it, and stay as they are.
      const query = this.#pending(
        whereActive(inboxQuery(target, trx), new Date(this.#now())),
        action
      )
      if (opts.before) query.where('id', '<=', opts.before)
      // "Archive read": what the user already dealt with goes, the unread stay
      // in the way.
      if (opts.onlyRead && action === 'archive') query.whereNotNull('read_at')
      if (opts.tab !== undefined) this.#whereTab(query, opts.tab)
      if (opts.category) query.where('category', opts.category)
      const changed = await this.#apply(trx, query, action)
      // The announcements of the same list: in the inbox (not archived, not
      // snoozed past now), the same tab, category and `before`.
      const table = this.config.announcementsTable
      const announcements = await this.#applyAnnouncements(trx, target, read, action, (q) => {
        this.#filterAnnouncements(q, read!, 'all', { tab: opts.tab, category: opts.category })
        if (opts.before) q.where(`${table}.id`, '<=', opts.before)
        if (opts.onlyRead && action === 'archive') q.whereNotNull('read_at')
      })
      return announcements.length === 0 ? changed : [...changed, ...announcements].sort()
    })

    await this.#changed(target, { action, ids: affected }, exceptUid)
    return affected
  }

  /**
   * Records the outcome of an actionable item. A completed item is also read.
   * The row is written locked, under the id it has at that moment: by key, an
   * item that moved to the top meanwhile is completed under its new id, which
   * is the one announced; by id, an id the item no longer has is not found
   * (`false`).
   */
  async complete(
    target: NotifiableRef,
    ref: { id: string } | { key: string },
    result: { action?: number | null; message?: string | null },
    exceptUid?: string
  ): Promise<boolean> {
    const id = await this.#onLockedRow(target, ref, null, async (trx, row) => {
      const now = new Date(this.#now())
      const stamp = sqlDateTime(trx, now)
      const stored = completedResult(result, now)
      const updated = await this.#ownRow(trx, target, row.id).update({
        result: JSON.stringify(stored),
        read_at: trx.raw('COALESCE(read_at, ?)', [stamp]),
        seen_at: trx.raw('COALESCE(seen_at, ?)', [stamp]),
        updated_at: stamp,
      })
      return affectedRows(updated) === 1 ? row.id : MOVED
    })

    if (id === null) return false
    await this.#changed(target, { action: 'complete', ids: [id] }, exceptUid)
    return true
  }

  /**
   * Rewrites the content of a keyed item in place, for things like progress or
   * a changed status. Read, seen and archived are kept: an edit is not a new
   * notification (use `key()` on a new send for that). The row is read and
   * written locked, so a function sees the data it replaces; an item that moved
   * to the top meanwhile is edited under its new id, and the function may be
   * called again.
   */
  async update(
    target: NotifiableRef,
    key: string,
    message: InboxMessage | ((data: InboxData) => InboxData)
  ): Promise<boolean> {
    // Refused as store() refuses it, before anything is read or written.
    if (typeof message !== 'function') checkMessageFields(message)
    const id = await this.#onLockedRow(target, { key }, null, async (trx, row) => {
      const columns =
        typeof message === 'function'
          ? { data: JSON.stringify(message(row.data)) }
          : {
              data: JSON.stringify(message.toData()),
              type: message.getType() ?? row.type,
              category: message.getCategory() ?? row.category,
              group_key: message.getGroup() ?? row.groupKey,
            }
      const updated = await this.#ownRow(trx, target, row.id).update({
        ...columns,
        updated_at: sqlDateTime(trx, new Date(this.#now())),
      })
      return affectedRows(updated) === 1 ? row.id : MOVED
    })
    if (id === null) return false

    await this.#changed(target, { action: 'update', ids: [id] })
    return true
  }

  /**
   * Removes a keyed item that stopped being true (a revoked invite). Under the
   * id it has when deleted, which is the one announced.
   */
  async retract(target: NotifiableRef, key: string): Promise<boolean> {
    const id = await this.#onLockedRow(target, { key }, null, async (trx, row) => {
      const deleted = await this.#ownRow(trx, target, row.id).delete()
      return affectedRows(deleted) === 1 ? row.id : MOVED
    })
    if (id === null) return false
    await this.#changed(target, { action: 'retract', ids: [id] })
    return true
  }

  /** Removes the result of an item so it shows its actions again. Announced as an `update`. */
  async revertResult(
    target: NotifiableRef,
    ref: { id: string } | { key: string },
    exceptUid?: string
  ): Promise<boolean> {
    const withResult = (query: InboxQuery) => query.whereNotNull('result')
    const id = await this.#onLockedRow(target, ref, withResult, async (trx, row) => {
      const reverted = await this.#ownRow(trx, target, row.id)
        .whereNotNull('result')
        .update({ result: null, updated_at: sqlDateTime(trx, new Date(this.#now())) })
      return affectedRows(reverted) === 1 ? row.id : MOVED
    })
    if (id === null) return false
    await this.#changed(target, { action: 'update', ids: [id] }, exceptUid)
    return true
  }

  /**
   * Runs `write` on the target's row named by `ref` (narrowed by `narrow`), in
   * a transaction of its own with the row locked (outside SQLite), and returns
   * what it returned; `null` when there is no such row.
   *
   * The row is looked up without a lock, then locked by primary key, the order
   * a wake and `#bump` take their locks in, so on MySQL they never wait on each
   * other crosswise. A row that moved under a new id in between is not found by
   * id; by key it is looked up again, up to {@link RELOOKUP_ATTEMPTS} times.
   * `write` returns {@link MOVED} when its write hit no row, which counts as a
   * lost attempt too. A deadlock runs the attempt again; one on the last
   * attempt is thrown.
   */
  async #onLockedRow<T>(
    target: NotifiableRef,
    ref: { id: string } | { key: string },
    narrow: ((query: InboxQuery) => InboxQuery) | null,
    write: (trx: TransactionClientContract, row: InboxNotification) => Promise<T | typeof MOVED>
  ): Promise<T | null> {
    const named = (client: QueryClientContract) => {
      const query = inboxQuery(target, client)
      if ('id' in ref) query.where('id', ref.id)
      else query.where('unique_key', ref.key)
      return narrow ? narrow(query) : query
    }
    for (let attempt = 0; attempt < RELOOKUP_ATTEMPTS; attempt++) {
      const seen = await named(this.db.connection()).select('id').first()
      if (!seen) return null
      await this.#afterLookup?.([seen.id])
      let outcome: T | typeof MOVED
      try {
        outcome = await this.db.transaction(async (trx) => {
          const query = named(trx).where('id', seen.id)
          if (!isSqlite(trx)) query.forUpdate()
          const row = await query.first()
          return row ? write(trx, row) : MOVED
        })
      } catch (error) {
        // The last attempt's deadlock is the caller's to see: falling out
        // of the loop would report it as "no such item".
        if (!isDeadlock(error) || attempt === RELOOKUP_ATTEMPTS - 1) throw error
        continue
      }
      if (outcome !== MOVED) return outcome
      // By id: the item moved on to another id, which this call was not asked about.
      if ('id' in ref) return null
    }
    return null
  }

  /** The target's row `id`, to write: by id and owner, so a row of someone else is never touched. */
  #ownRow(trx: TransactionClientContract, target: NotifiableRef, id: string) {
    return trx.from(this.config.table).where('id', id).where(ownerScope(target))
  }

  /**
   * `update()` for **every owner and tenant**: "All" is every recipient of the
   * key, unlike `markAll`, which is one owner's whole list.
   *
   * Rewrites in place every row whose `unique_key` is `key`, whoever it belongs
   * to, such as the build status each member of a team got. Like `update()` it
   * keeps read, seen, archived, the id and the position. A function builds the
   * message for each row (its owner is `row.notifiableType`,
   * `row.notifiableId`, `row.tenantId`).
   *
   * Cross-owner on purpose, so call it only with a key that means the same
   * thing for everyone who has it. Runs {@link BY_KEY_BATCH} rows at a time,
   * each batch in a transaction of its own, and announces an `update` to each
   * owner. Throws `E_INBOX_FIELD_TOO_LONG` for a type, category or group over
   * 255 characters (for a function, when it returns one: its batch is rolled
   * back). Returns how many rows changed.
   */
  async updateAll(
    key: string,
    message: InboxMessage | ((row: InboxNotification) => InboxMessage)
  ): Promise<number> {
    if (typeof message !== 'function') checkMessageFields(message)
    return this.#forEveryOwner(key, 'update', async (trx, rows) => {
      const stamp = sqlDateTime(trx, new Date(this.#now()))
      const done: InboxNotification[] = []
      for (const seen of rows) {
        const row = await this.#lockByKey(trx, seen, key)
        if (!row) continue
        const next = typeof message === 'function' ? message(row) : message
        if (typeof message === 'function') checkMessageFields(next)
        const updated = await this.#byKeyRow(trx, row, key).update({
          data: JSON.stringify(next.toData()),
          type: next.getType() ?? row.type,
          category: next.getCategory() ?? row.category,
          group_key: next.getGroup() ?? row.groupKey,
          updated_at: stamp,
        })
        if (affectedRows(updated) === 1) done.push(row)
      }
      return done
    })
  }

  /** `retract()` for **every owner and tenant** (see `updateAll`). Returns how many rows went. */
  async retractAll(key: string): Promise<number> {
    return this.#forEveryOwner(key, 'retract', async (trx, rows) => {
      const done: InboxNotification[] = []
      for (const seen of rows) {
        const row = await this.#lockByKey(trx, seen, key)
        if (row && affectedRows(await this.#byKeyRow(trx, row, key).delete()) === 1) done.push(row)
      }
      return done
    })
  }

  /**
   * `complete({ key })` for **every owner and tenant** (see `updateAll`).
   * Returns how many rows changed.
   */
  async completeAll(
    key: string,
    result: { action?: number | null; message?: string | null }
  ): Promise<number> {
    return this.#forEveryOwner(key, 'complete', async (trx, rows) => {
      const now = new Date(this.#now())
      const stamp = sqlDateTime(trx, now)
      const stored = JSON.stringify(completedResult(result, now))
      const done: InboxNotification[] = []
      for (const seen of rows) {
        const row = await this.#lockByKey(trx, seen, key)
        if (!row) continue
        const updated = await this.#byKeyRow(trx, row, key).update({
          result: stored,
          read_at: trx.raw('COALESCE(read_at, ?)', [stamp]),
          seen_at: trx.raw('COALESCE(seen_at, ?)', [stamp]),
          updated_at: stamp,
        })
        if (affectedRows(updated) === 1) done.push(row)
      }
      return done
    })
  }

  /**
   * `revertResult({ key })` for **every owner and tenant** (see `updateAll`).
   * Returns how many rows changed.
   */
  async revertResultAll(key: string): Promise<number> {
    return this.#forEveryOwner(key, 'update', async (trx, rows) => {
      const stamp = sqlDateTime(trx, new Date(this.#now()))
      const done: InboxNotification[] = []
      for (const seen of rows) {
        const row = await this.#lockByKey(trx, seen, key)
        if (!row) continue
        const updated = await this.#byKeyRow(trx, row, key)
          .whereNotNull('result')
          .update({ result: null, updated_at: stamp })
        if (affectedRows(updated) === 1) done.push(row)
      }
      return done
    })
  }

  /**
   * The one cross-owner read by key, for the four `*All` methods: the rows of
   * every owner and tenant with `unique_key = key`, by {@link BY_KEY_BATCH} in
   * id order (a keyset walk of the key index, so rows are never skipped as
   * others are deleted). `act` writes a batch in a transaction and returns the
   * rows it changed; each is then announced to its own owner after the commit.
   *
   * A row that moved to the top during the walk has a new id that sorts after
   * every id read so far, so the walk would meet it again. Its owner is
   * remembered once written and a row of an owner already written is left out,
   * so nothing is written twice. A deadlock (MySQL) rolls back the batch, which
   * runs again.
   *
   * The owners written are held in a `Set` for the whole walk (about 100 bytes
   * each): fine for a team, but a key held by millions of rows wants its own
   * job that walks them in slices.
   */
  async #forEveryOwner(
    key: string,
    action: 'update' | 'retract' | 'complete',
    act: (trx: TransactionClientContract, rows: InboxNotification[]) => Promise<InboxNotification[]>
  ): Promise<number> {
    // Every id sorts after '': the first batch has the same shape as the others.
    let after = ''
    let total = 0
    const written = new Set<string>()
    const ownerKey = (row: InboxNotification) =>
      JSON.stringify([row.notifiableType, row.notifiableId, row.tenantId])
    for (;;) {
      const rows = await InboxNotification.query()
        .where('unique_key', key)
        .where('id', '>', after)
        .orderBy('id', 'asc')
        .limit(BY_KEY_BATCH)
      if (rows.length === 0) return total
      after = rows[rows.length - 1].id
      await this.#afterLookup?.(rows.map((row) => row.id))
      const pending = rows.filter((row) => !written.has(ownerKey(row)))
      let done: InboxNotification[] = []
      for (let attempt = 0; attempt < RELOOKUP_ATTEMPTS; attempt++) {
        try {
          done = await this.db.transaction((trx) => act(trx, pending))
          break
        } catch (error) {
          if (!isDeadlock(error) || attempt === RELOOKUP_ATTEMPTS - 1) throw error
        }
      }
      total += done.length
      for (const row of done) {
        written.add(ownerKey(row))
        await this.#changed(ownerOf(row), { action, ids: [row.id] })
      }
      if (rows.length < BY_KEY_BATCH) return total
    }
  }

  /**
   * A row read by `#forEveryOwner`, locked (outside SQLite) in its batch's
   * transaction: by the id it was read with, or, when it moved since, by its
   * owner and key again (as `#onLockedRow` does). `null` when the owner no
   * longer has the key, or the row moved again.
   */
  async #lockByKey(
    trx: TransactionClientContract,
    seen: InboxNotification,
    key: string
  ): Promise<InboxNotification | null> {
    const owner = ownerOf(seen)
    const locked = (id: string) => {
      const query = inboxQuery(owner, trx).where('id', id).where('unique_key', key)
      if (!isSqlite(trx)) query.forUpdate()
      return query.first()
    }
    let row = await locked(seen.id)
    if (!row) {
      // On a connection of its own, as `#onLockedRow` does: inside the batch's
      // transaction MySQL (REPEATABLE READ) keeps its first snapshot, where a
      // moved row has its old id and locks nothing. SQLite has one connection.
      const reader = isSqlite(trx) ? trx : this.db.connection()
      const moved = await inboxQuery(owner, reader).where('unique_key', key).select('id').first()
      row = moved ? await locked(moved.id) : null
    }
    if (row) await this.#afterLock?.(row.id)
    return row
  }

  /**
   * A row locked by `#lockByKey`, to write in its batch: by its id and owner,
   * and only while it still has the key.
   */
  #byKeyRow(trx: TransactionClientContract, row: InboxNotification, key: string) {
    return trx
      .from(this.config.table)
      .where('id', row.id)
      .where('notifiable_type', row.notifiableType)
      .where('notifiable_id', row.notifiableId)
      .where('tenant_id', row.tenantId)
      .where('unique_key', key)
  }

  /** Plugs in how the tenant of a request is found. Without a resolver every item is tenantless. */
  resolveContextUsing(resolver: TenantResolver): void {
    this.#tenantResolver = resolver
  }

  /**
   * Plugs in how the notifiable of a request is found. Without it, the reading
   * side (routes, shared prop, `page()`) uses the default auth user with the
   * configured `notifiableType`.
   */
  resolveNotifiableUsing(resolver: NotifiableResolver | null): void {
    this.#notifiableResolver = resolver
  }

  /**
   * Whether a custom resolver decides the notifiable.
   *
   * @internal
   */
  hasNotifiableResolver(): boolean {
    return this.#notifiableResolver !== null
  }

  /** The notifiable behind a request, or `null` when nobody is logged in. */
  async targetFor(ctx: HttpContext): Promise<NotifiableRef | null> {
    const notifiable = await this.#notifiableFor(ctx)
    if (!notifiable) return null

    const tenant = this.#tenantResolver ? await this.#tenantResolver(ctx) : null
    return {
      type: notifiable.type,
      id: String(notifiable.id),
      tenantId: tenant === null || tenant === undefined ? null : String(tenant),
    }
  }

  async #notifiableFor(ctx: HttpContext): Promise<{ type: string; id: string | number } | null> {
    if (this.#notifiableResolver) return (await this.#notifiableResolver(ctx)) ?? null

    // Read loosely: the package does not depend on @adonisjs/auth.
    const user = (ctx as { auth?: { user?: { id: string | number } | null } }).auth?.user
    return user ? { type: this.config.notifiableType, id: user.id } : null
  }

  /**
   * Props for a full notifications page, for `inertia.render()`. The list is an
   * infinite-scroll prop fed by the same cursor as the JSON route: the client
   * asks for the next page with `?cursor=<last id>`, and `per_page` works too.
   *
   * `filter`, `tab` and `category` come from `?filter=`, `?tab=` and
   * `?category=` unless given as options, which win. The `perPage` option sets
   * the size of the first page (`?per_page=` still wins, `maxPerPage` still
   * caps). The props also carry `nextCursor` and the inbox's `revision`, so
   * `<NotificationList initial={props}>` takes them as they are. A bad query
   * field (a stale link) is ignored without dropping the others. A `tab` option
   * that is not a configured tab throws `E_INBOX_UNKNOWN_TAB`, and a `category`
   * option outside the configured categories throws `E_INBOX_UNKNOWN_CATEGORY`.
   */
  async page(
    ctx: HttpContext,
    opts: { filter?: InboxFilter; tab?: string; category?: string; perPage?: number } = {}
  ): Promise<InboxPageProps> {
    const target = await this.targetFor(ctx)
    if (!target) throw new E_INBOX_UNAUTHENTICATED()
    const inertia = (ctx as unknown as { inertia?: Inertia<any> }).inertia
    if (!inertia) throw new Error('inbox.page() needs the Inertia middleware to run first')

    if (opts.tab !== undefined && !this.config.tabs.some((t) => t.key === opts.tab)) {
      throw new E_INBOX_UNKNOWN_TAB([opts.tab])
    }
    const categories = Object.keys(this.config.categories)
    if (
      opts.category !== undefined &&
      categories.length > 0 &&
      !categories.includes(opts.category)
    ) {
      throw new E_INBOX_UNKNOWN_CATEGORY([opts.category])
    }

    const qs = ctx.request.qs()
    const query = await this.#pageQuery(qs)
    const cursor = query.cursor
    // The request's own `?per_page=` wins (the next pages are asked with
    // it), then the option, then the config; `list()` caps it either way.
    const perPage = query.per_page ?? opts.perPage
    // The url's scope by the browser's own rule (`resolveScope`), so a tab,
    // archive or category the app does not offer falls back as the list page
    // does.
    const fromUrl = resolveScope(
      {
        tabs: this.config.tabs.map((t) => t.key),
        categories,
        archive: this.config.actions.archive,
        snooze: this.config.actions.snooze,
      },
      qs
    )
    // Options win over the query string.
    const tab = opts.tab ?? fromUrl.tab ?? undefined
    const category = opts.category ?? fromUrl.category ?? undefined
    const filter = opts.filter ?? fromUrl.filter
    // A read entry point: one counts read, which also wakes ended snoozes, so
    // the rows below already have them back on top. The arrival marks come
    // before the rows: an arrival between the reads is newer than the rows'
    // marks, so the client reloads for it. The announcements' scope is built
    // once for the whole page.
    const scope = await this.announcements.scopeFor(target)
    const { latest, visible } = await this.#read(target, true, false, scope)
    // The revision before the rows too: a change made elsewhere in between
    // leaves the page with the older revision, so the client reloads once.
    const revision = await this.revision(target, scope)
    const { entries, nextCursor } = await this.listEntries(
      target,
      { filter, tab, category, cursor, perPage },
      scope
    )
    const translator = translatorOf(ctx)
    const items = await this.serializeEntries(target, entries, translator)

    // `scroll()` derives the cursor only from a transformer paginator with
    // offset metadata, which a cursor page is not: the value is a plain
    // `{ data }` and the provider reports our cursor under the list route's
    // query name.
    const notifications = inertia.scroll<InboxItem>(
      {
        data: items,
      },
      () => ({
        pageName: 'cursor',
        currentPage: cursor ?? null,
        nextPage: nextCursor,
        previousPage: null,
      })
    )
    return {
      filter,
      tab: tab ?? null,
      category: category ?? null,
      notifications,
      nextCursor,
      revision,
      latest: latest ?? null,
      visible: visible ?? 0,
    }
  }

  /**
   * The inbox's revision, opaque to clients, who only compare it with the one
   * they hold. The newest `updated_at` moves on inserts and updates, the row
   * count on deletes, and the counts of read, archived and snoozed rows on
   * changes made in the same second as the newest write (timestamps have second
   * precision on SQLite and MySQL). One statement with no clock in it, so two
   * reads of an unchanged inbox agree.
   */
  async revision(target: NotifiableRef, scope?: AnnouncementScope | null): Promise<string | null> {
    const client = this.db.connection()
    const read = await this.#scopeOf(target, scope, client)
    const query = client
      .from(this.config.table)
      .where(ownerScope(target))
      .select(
        client.raw('MAX(updated_at) AS newest'),
        client.raw('COUNT(*) AS total'),
        client.raw('COUNT(read_at) AS n_read'),
        client.raw('COUNT(archived_at) AS n_archived'),
        client.raw('COUNT(snoozed_until) AS n_snoozed'),
        // With announcements in the read only: which row is which, and the
        // newest state change (a typed NULL for the notifications).
        ...(read === null
          ? []
          : [
              client.raw('0 AS side'),
              client.raw('MAX(CASE WHEN 1 = 0 THEN updated_at ELSE NULL END) AS changed'),
              client.raw('MIN(CASE WHEN 1 = 0 THEN id ELSE NULL END) AS lowest'),
              client.raw('MAX(CASE WHEN 1 = 0 THEN id ELSE NULL END) AS highest'),
            ])
      )
    if (read === null) {
      const row = await query.first()
      return revisionOf(client, row, null)
    }
    // The announcements the person sees (archived and snoozed included): an
    // edit moves `updated_at`, the person's state `state_changed_at`, and a
    // publication, withdrawal, end or audience change moves the count. One
    // statement with the notifications', for one snapshot.
    const rows: Array<Record<string, any>> = await query.unionAll(
      this.#visibleAnnouncements(target, read, client)
        .clearSelect()
        .select(
          client.raw('MAX(??) AS newest', [`${this.config.announcementsTable}.updated_at`]),
          client.raw('COUNT(*) AS total'),
          client.raw('COUNT(read_at) AS n_read'),
          client.raw('COUNT(archived_at) AS n_archived'),
          client.raw('COUNT(snoozed_until) AS n_snoozed'),
          client.raw('1 AS side'),
          client.raw('MAX(state_changed_at) AS changed'),
          // The two ends: an announcement ending while an older one comes into
          // the audience leaves the counts and stamps as they were.
          client.raw('MIN(??) AS lowest', [`${this.config.announcementsTable}.id`]),
          client.raw('MAX(??) AS highest', [`${this.config.announcementsTable}.id`])
        )
    )
    const own = rows.find((row) => Number(row.side) === 0)
    const theirs = rows.find((row) => Number(row.side) === 1)
    return revisionOf(client, own, theirs ?? null)
  }

  /**
   * The cursor and page size by the list route's rules, but a bad field (a
   * stale or hand-edited link) is dropped instead of failing the page, since a
   * validation error on a GET page would only redirect back to itself.
   */
  async #pageQuery(qs: Record<string, unknown>) {
    this.#pageValidator ??= listValidator(this.config)
    const valid: {
      cursor?: string
      per_page?: number
    } = {}
    for (const field of ['cursor', 'per_page'] as const) {
      if (qs[field] === undefined) continue
      const [error, value] = await this.#pageValidator.tryValidate({ [field]: qs[field] })
      if (!error) Object.assign(valid, { [field]: value[field] })
    }
    return valid
  }

  /**
   * Deletes items read or archived more than `days` ago, for every
   * notifiable. Unread items are kept no matter how old.
   */
  async prune(days: number = this.config.pruneAfterDays): Promise<number> {
    const before = pruneCutoff(this.#now(), days)
    const client = this.db.connection()
    const cutoff = sqlDateTime(client, before)
    const deleted: unknown = await client
      .from(this.config.table)
      .where((query) => query.where('read_at', '<', cutoff).orWhere('archived_at', '<', cutoff))
      .delete()
    return Number(Array.isArray(deleted) ? deleted[0] : deleted)
  }

  /**
   * Narrows a query to the items the action would actually change, so only real
   * changes are announced.
   */
  #pending(query: InboxQuery, action: ChangeAction): InboxQuery {
    switch (action) {
      case 'read':
        return query.where((q) => q.whereNull('read_at').orWhereNull('seen_at'))
      case 'unread':
        return query.whereNotNull('read_at')
      case 'seen':
        return query.whereNull('seen_at')
      case 'archive':
        return query.whereNull('archived_at')
      case 'unarchive':
        return query.whereNotNull('archived_at')
      case 'delete':
        return query
      // An archived item is out of the way already; a snoozed one moves.
      case 'snooze':
        return query.whereNull('archived_at')
      // Like snooze: an archived row is left as it is, and never announced.
      case 'unsnooze':
        return query.whereNull('archived_at').whereNotNull('snoozed_until')
    }
  }

  /**
   * Selects the ids first and then writes by id, in the same transaction, and
   * reports the ids selected. The SELECT takes no lock (a lock through the
   * list's indexes could deadlock against a wake on MySQL), so a row that moves
   * to the top meanwhile is not written and is reported under its old id; its
   * own arrival, with `replaces`, tells the client where it went.
   */
  async #apply(
    trx: TransactionClientContract,
    query: InboxQuery,
    action: ChangeAction,
    until?: Date
  ): Promise<string[]> {
    const rows = await query.select('id').orderBy('id', 'asc')
    const ids = rows.map((row) => row.id)
    const stamp = sqlDateTime(trx, new Date(this.#now()))

    const changes: Record<ChangeAction, Record<string, unknown> | null> = {
      read: {
        read_at: trx.raw('COALESCE(read_at, ?)', [stamp]),
        seen_at: trx.raw('COALESCE(seen_at, ?)', [stamp]),
      },
      unread: { read_at: null },
      seen: { seen_at: stamp },
      archive: { archived_at: stamp },
      unarchive: { archived_at: null },
      delete: null,
      snooze: { snoozed_until: until ? sqlDateTime(trx, until) : null },
      unsnooze: { snoozed_until: null },
    }
    const change = changes[action]

    // Chunked to stay under the bound parameter limit of some databases.
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = trx.from(this.config.table).whereIn('id', ids.slice(i, i + CHUNK))
      if (change) await chunk.update({ ...change, updated_at: stamp })
      else await chunk.delete()
    }
    return ids
  }

  /**
   * The announcement half of an action: the announcements of `scope` that
   * `narrow` keeps and `action` would change, written into the person's state.
   * Nothing without a scope.
   *
   * The ids are read again from the announcements table, locked, so one
   * withdrawn meanwhile is left out (never a foreign key error or a state row
   * without its announcement) and a withdrawal that comes now waits for this
   * write.
   */
  async #applyAnnouncements(
    trx: TransactionClientContract,
    target: NotifiableRef,
    scope: AnnouncementScope | null,
    action: ChangeAction,
    narrow: (query: AnnouncementQuery) => void,
    until?: Date
  ): Promise<string[]> {
    if (scope === null) return []
    const table = this.config.announcementsTable
    const stamp = sqlDateTime(trx, new Date(this.#now()))
    const query = this.#visibleAnnouncements(target, scope, trx)
    narrow(query)
    pendingAnnouncements(query, action, stamp)
    const rows = await query.clearSelect().select(`${table}.id`).orderBy(`${table}.id`, 'asc')
    const found = rows.map((row: Record<string, unknown>) => String(row.id))
    if (found.length === 0) return []
    await this.#afterLookup?.(found)

    const held: string[] = []
    for (let i = 0; i < found.length; i += CHUNK) {
      // By id, the order prune and withdraw lock in.
      const lock = trx
        .from(table)
        .whereIn('id', found.slice(i, i + CHUNK))
        .select('id')
        .orderBy('id', 'asc')
      // Postgres: FOR KEY SHARE, the foreign key's own lock, holds off a
      // withdrawal's DELETE but not an `update()`. MySQL has no such lock:
      // shared there.
      if (trx.dialect.name === 'postgres') lock.knexQuery.forKeyShare()
      else if (!isSqlite(trx)) lock.forShare()
      const locked = await lock
      held.push(...locked.map((row: Record<string, unknown>) => String(row.id)))
    }
    await this.#afterAnnouncementLock?.()
    held.sort()
    return applyAnnouncementState(
      trx,
      { announcements: table, states: this.config.announcementStatesTable },
      target,
      held,
      action,
      stamp,
      until ? sqlDateTime(trx, until) : undefined
    )
  }

  /**
   * The announcement scope of a read: built here when not given (for an
   * `action`, as `scopeForAction()` builds it). A scope built for someone else
   * or another tenant reads as `null`: no announcement visible (fail closed).
   */
  async #scopeOf(
    target: NotifiableRef,
    scope: AnnouncementScope | null | undefined,
    client?: QueryClientContract,
    action = false
  ): Promise<AnnouncementScope | null> {
    // An action reads it as `scopeForAction()` does: on the primary, and a
    // read that fails is no announcement (logged), never a failed action.
    if (scope === undefined && action) return this.announcements.scopeForAction(target)
    if (scope === undefined) return this.announcements.scopeFor(target, client)
    if (scope === null || !scopeFits(scope, target)) return null
    return scope
  }

  /** The counts of a write or an arrival: no wake, and the announcement scope read on `client`. */
  async #counts(
    client: QueryClientContract,
    target: NotifiableRef,
    given?: () => Promise<AnnouncementScope | null>
  ): Promise<InboxCounts> {
    // In a caller's transaction the scope reads in a savepoint, so a failed
    // read (table not migrated) does not abort it on Postgres.
    const known = this.config.announcements === null || !given ? undefined : await given()
    const scope =
      this.config.announcements === null
        ? null
        : known !== undefined
          ? known && { ...known, now: new Date(this.#now()) }
          : await this.#inSavepoint(client, (c) => this.announcements.scopeFor(target, c))
    const { counts } = await this.#summary(client, target, true, scope)
    return counts
  }

  /**
   * The counts, and how many snoozes already ended (`due`, which only the
   * manager reads and never reaches the wire). `pause: false` leaves the pause
   * out even while pausing is on.
   */
  async #summary(
    client: QueryClientContract,
    target: NotifiableRef,
    pause = true,
    scope: AnnouncementScope | null = null
  ): Promise<{ counts: InboxCounts; due: number }> {
    // Taken before the queries, so the counts are never older than their stamp.
    const at = this.#now()
    const stamp = sqlDateTime(client, new Date(at))
    const { categories, tabs } = this.config
    const categoryKeys = Object.keys(categories)

    // One statement, so every number comes from one snapshot: per-category and
    // per-tab counts are extra sums with positional aliases (c0, t0...), so no
    // config key reaches the SQL. Snoozed rows only count in `due` and
    // `wake_at`, so each sum repeats the "active" condition.
    const sums = (active: SqlCondition) => {
      const activeWhere = (condition: string, bindings: unknown[], alias: string) =>
        client.raw(
          `SUM(CASE WHEN ${active.sql} AND (${condition}) THEN 1 ELSE 0 END) AS ${alias}`,
          [...active.bindings, ...bindings] as any[]
        )
      const unreadWhere = (condition: string, bindings: unknown[], alias: string) =>
        activeWhere(`read_at IS NULL AND (${condition})`, bindings, alias)
      return {
        head: [
          activeWhere('read_at IS NULL', [], 'unread'),
          activeWhere('seen_at IS NULL', [], 'unseen'),
          // The newest id the list shows (ids sort by time): what tells a
          // client without realtime that something new is on top.
          client.raw(`MAX(CASE WHEN ${active.sql} THEN id ELSE NULL END) AS latest`, [
            ...active.bindings,
          ] as any[]),
          // How many rows the list shows: an item that comes back under its
          // old id (unarchived, unsnoozed by hand) moves this, not `latest`.
          client.raw(`SUM(CASE WHEN ${active.sql} THEN 1 ELSE 0 END) AS visible`, [
            ...active.bindings,
          ] as any[]),
        ],
        tail: [
          ...categoryKeys.map((key, i) => unreadWhere('category = ?', [key], `c${i}`)),
          ...tabs.map((tab, i) => {
            const { sql, bindings } = tabCondition(client, tab)
            return unreadWhere(sql, bindings, `t${i}`)
          }),
        ],
      }
    }
    const notifications = sums(notSnoozedCondition(stamp))
    const query = client
      .from(this.config.table)
      .where(ownerScope(target))
      .whereNull('archived_at')
      .select(
        ...notifications.head,
        client.raw('SUM(CASE WHEN snoozed_until <= ? THEN 1 ELSE 0 END) AS due', [stamp]),
        client.raw('MIN(snoozed_until) AS wake_at'),
        // Only with announcements: their earliest end (epoch ms), which a
        // notification never has (a typed NULL, so the union types match).
        ...(scope === null
          ? []
          : [client.raw('MIN(CASE WHEN 1 = 0 THEN 0 ELSE NULL END) AS next_expiry')]),
        ...notifications.tail
      )
    if (scope !== null) query.unionAll(this.#announcementSums(client, target, scope, sums))
    const rows: Array<Record<string, any>> = await query
    // The notifications' row and, with announcements, theirs: added up in
    // JS, so the order the database returns them in does not matter.
    const row = rows.length === 1 ? rows[0] : sumSummaryRows(client, rows)
    // SUM is null without rows, and Postgres returns it as a string.
    const num = (value: unknown) => Number(value ?? 0)
    const counts: InboxCounts = {
      unread: num(row?.unread),
      unseen: num(row?.unseen),
      at,
      latest: typeof row?.latest === 'string' ? row.latest : null,
      visible: num(row?.visible),
    }
    // Only when a snooze is running: the client sets one timer for it. It is
    // the earliest snooze, due or not: while ended snoozes wait to be woken it
    // is in the past, so the client reads again; one that stays the same makes
    // it back off, which a changing "now" would not.
    const due = num(row?.due)
    const wakeAt = parseSqlDateTime(client, row?.wake_at)
    if (wakeAt) counts.wakeAt = wakeAt.toISOString()
    // Only while a visible announcement has an end: one client timer, as for
    // `wakeAt`, at the instant the expiry condition compares with.
    const nextExpiry = instantOf(row?.next_expiry)
    if (nextExpiry) counts.nextExpiry = nextExpiry.toISOString()
    // Left out when not configured, so an app without them sends the same
    // counts.
    if (categoryKeys.length > 0) {
      counts.categories = Object.fromEntries(
        categoryKeys.map((key, i) => [key, num(row?.[`c${i}`])])
      )
    }
    if (tabs.length > 0) {
      counts.tabs = Object.fromEntries(tabs.map((tab, i) => [tab.key, num(row?.[`t${i}`])]))
    }
    // Only while pausing is on: one more small query on the settings row, after
    // the stamp, so a pause orders like any change. In a caller's transaction
    // it runs in a savepoint.
    if (this.config.pause && pause) {
      const until = await this.#inSavepoint(client, (c) => this.#readPause(c, target, at))
      counts.pausedUntil = until ? until.toISOString() : null
    }
    return { counts, due }
  }

  /**
   * The announcements' row of the counts: the same columns as the
   * notifications', in the same order (a `UNION ALL` takes them by position),
   * over the announcements `target` sees. Archived ones stay in the rows so
   * `next_expiry` sees every end. `due` is always 0, since an announcement's
   * snooze ends in place; `wake_at` is the next end still to come.
   */
  #announcementSums(
    client: QueryClientContract,
    target: NotifiableRef,
    scope: AnnouncementScope,
    sums: (active: SqlCondition) => { head: unknown[]; tail: unknown[] }
  ) {
    // The scope's time, as the list of the same read and the expiry: one clock
    // for the announcements' side of the statement.
    const stamp = sqlDateTime(client, scope.now)
    const snoozed = notSnoozedCondition(stamp)
    const active = {
      sql: `archived_at IS NULL AND ${snoozed.sql}`,
      bindings: snoozed.bindings,
    }
    const { head, tail } = sums(active)
    return this.#visibleAnnouncements(target, scope, client)
      .clearSelect()
      .select(
        ...(head as any[]),
        client.raw('SUM(CASE WHEN 1 = 0 THEN 1 ELSE 0 END) AS due'),
        client.raw(
          'MIN(CASE WHEN archived_at IS NULL AND snoozed_until > ? THEN snoozed_until ELSE NULL END) AS wake_at',
          [stamp]
        ),
        client.raw('MIN(expires_at) AS next_expiry'),
        ...(tail as any[])
      )
  }

  /**
   * The event only leaves after commit: a rolled back notification must never
   * reach the browser. Its counts are read after the commit too, since counts
   * read inside the transaction would carry a stamp from before it and miss
   * what others committed meanwhile. A nested transaction is the exception: its
   * hook runs on release, with only that transaction seeing the row, so its
   * counts are read inside it.
   */
  async #announce(
    target: NotifiableRef,
    id: string,
    trx: TransactionClientContract | null,
    opts: AnnounceOptions = {}
  ) {
    if (!this.#broadcaster) return
    // Only the fields that apply: an ordinary arrival reads as it always did.
    const extra: { replaces?: string; quiet?: true } = {}
    if (opts.replaces !== undefined) extra.replaces = opts.replaces
    if (opts.quiet) extra.quiet = true

    const send = async (client: QueryClientContract) => {
      let counts: InboxCounts
      try {
        counts = await this.#counts(client, target, opts.scope)
      } catch (error) {
        return this.#report(error)
      }
      await this.#publish((b) => b.arrived(target, { id, counts, ...extra }))
    }

    if (!trx) return send(this.db.connection())

    if (!isNested(trx)) {
      trx.after('commit', () => send(this.db.connection()))
      return
    }
    let counts: InboxCounts
    try {
      counts = await this.#counts(trx, target, opts.scope)
    } catch (error) {
      return this.#report(error)
    }
    trx.after('commit', () => this.#publish((b) => b.arrived(target, { id, counts, ...extra })))
  }

  /**
   * Tells the other tabs about a change, with fresh counts. Runs after the
   * write was committed and only when something changed.
   */
  async #changed(target: NotifiableRef, change: InboxChange, exceptUid?: string) {
    // A change of a group (mute, unmute) or of the user (pause, resume)
    // names no items, and still happened.
    const ofTheUser = change.action === 'pause' || change.action === 'resume'
    if (!this.#broadcaster || (change.ids.length === 0 && change.group === undefined && !ofTheUser))
      return

    let counts: InboxCounts
    try {
      // Not `counts()`: a write is not a read entry point, and a wake from
      // here would bring items back on any change the app makes.
      counts = await this.#counts(this.db.connection(), target)
    } catch (error) {
      return this.#report(error)
    }
    await this.#publish((b) => b.changed(target, { change, counts }, exceptUid))
  }

  /**
   * Realtime is best effort: the data is already saved, so a transport that is
   * down is logged and never fails the operation.
   */
  async #publish(send: (broadcaster: InboxBroadcaster) => unknown) {
    const broadcaster = this.#broadcaster
    if (!broadcaster) return
    try {
      await send(broadcaster)
    } catch (error) {
      this.#report(error)
    }
  }

  #report(error: unknown) {
    // With announcements on, a database error loses its statement and bindings,
    // the stored audiences among them; any other error is logged whole.
    this.logger?.error(
      { err: loggableError(error, this.config.announcements !== null) },
      'adonis-inertia-notifications: failed to broadcast'
    )
  }
}

/**
 * The two rows of the counts with announcements, as one: the sums added, the
 * newest `latest`, the earliest `wake_at` and `next_expiry`.
 */
function sumSummaryRows(
  client: QueryClientContract,
  rows: Array<Record<string, any>>
): Record<string, unknown> {
  const merged: Record<string, unknown> = {}
  const earliest = (a: unknown, b: unknown) => {
    const left = parseSqlDateTime(client, a)
    const right = parseSqlDateTime(client, b)
    if (!left) return right
    if (!right) return left
    return left.getTime() <= right.getTime() ? left : right
  }
  for (const row of rows) {
    for (const [key, value] of Object.entries(row)) {
      const before = merged[key]
      if (key === 'latest') {
        merged[key] =
          typeof value !== 'string'
            ? (before ?? null)
            : typeof before === 'string' && before > value
              ? before
              : value
      } else if (key === 'wake_at') {
        merged[key] = earliest(before ?? null, value)
      } else if (key === 'next_expiry') {
        // Epoch milliseconds (pg: a string); the notifications' row has none.
        const left = instantOf(before)
        const right = instantOf(value)
        merged[key] = !left ? right : !right ? left : left <= right ? left : right
      } else {
        merged[key] = Number(before ?? 0) + Number(value ?? 0)
      }
    }
  }
  return merged
}

/**
 * The revision from its aggregates: the newest stamp, the row count and the
 * counts of read, archived and snoozed rows; with announcements, their own
 * counts after a `~` (kept apart, so a change on one side never cancels one on
 * the other).
 */
function revisionOf(
  client: QueryClientContract,
  own: Record<string, any> | undefined,
  theirs: Record<string, any> | null
): string | null {
  const marks = (row: Record<string, any> | undefined) =>
    [row?.total, row?.n_read, row?.n_archived, row?.n_snoozed].map((v) => Number(v ?? 0))
  const stamps = [own?.newest, theirs?.newest, theirs?.changed]
    .map((value) => parseSqlDateTime(client, value))
    .filter((date): date is Date => date !== null)
  const count = Number(own?.total ?? 0) + Number(theirs?.total ?? 0)
  if (stamps.length === 0 || count === 0) return null
  const newest = new Date(Math.max(...stamps.map((date) => date.getTime())))
  const [total, ...rest] = marks(own)
  const head = `${newest.toISOString()}#${total}.${rest.join('.')}`
  // None seen: the plain string, whether or not announcements for others are
  // live (they must not move it, nor tell that they exist).
  if (theirs === null || Number(theirs.total ?? 0) === 0) return head
  return `${head}~${marks(theirs).join('.')}.${theirs.lowest}.${theirs.highest}`
}

/** Ids are v7, so their string order is their time order, as SQL sorts them. */
function newestIdFirst(a: string, b: string): number {
  return a < b ? 1 : a > b ? -1 : 0
}

function newestEntryFirst(a: InboxEntry, b: InboxEntry): number {
  return newestIdFirst(a.row.id, b.row.id)
}

/** A day of the week, as `notificationHours.days` names it. */
type InboxWeekdayName = (typeof WEEKDAYS)[number]

/** `E_INBOX_INVALID_PREFERENCES`, with the input it is about (`field`) for the route's 422. */
function invalidPreferences(field: string, message: string) {
  return Object.assign(new E_INBOX_INVALID_PREFERENCES([message]), { field })
}

/**
 * The Facteur channels of `message` that wait for `unlessReadWithin()` and
 * their minutes: neither the inbox nor the push, which waits on its own
 * (`#pushWait`).
 */
function readDelays(message: InboxMessage | null): Map<string, number> {
  const waits = new Map<string, number>()
  if (message === null || typeof message.getWaitingChannels !== 'function') return waits
  for (const channel of message.getWaitingChannels()) {
    const minutes = message.getReadDelay(channel)
    if (channel !== PUSH_CHANNEL && channel !== 'inbox' && minutes !== null) {
      waits.set(channel, minutes)
    }
  }
  return waits
}

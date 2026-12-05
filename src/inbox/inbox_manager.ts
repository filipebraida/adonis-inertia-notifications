// Parts adapted from inertiaui/notifications, MIT, © Protone Media B.V. (the wake of a snooze,
// the mute rule, the key/once replacement, collapsing, the throttle count, the import, the
// by-key actions and the reads merged with the announcements): each function cites its source
// file in its doc comment.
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

/**
 * One item of the notification center (Stage 7): a notification of the
 * person, or an announcement they see, with their own state of it.
 */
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
  /**
   * The inbox's revision when the page was read, as the shared prop carries
   * it: the client reloads the rows in the background when its store has
   * a newer one (a page restored from the history, say).
   */
  revision: string | null
  /**
   * The inbox's `latest` mark and `visible` count (see `InboxCounts`), read
   * before the rows: an arrival during the request is then later than the
   * rows' mark, so the client reloads them for it (at worst once for
   * nothing), never credits them with it.
   */
  latest: string | null
  visible: number
}

export type TenantResolver = (
  ctx: HttpContext
) => string | number | null | undefined | Promise<string | number | null | undefined>

/**
 * Finds the notifiable behind a request when it is not simply the default
 * auth user (another guard, an admin area, an impersonated account).
 * `null` (or `undefined`) means nobody: the routes answer 401 and the
 * shared prop is `null`.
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
 * What `#bump` writes besides the new id: database column names with their
 * values as the UPDATE takes them (dates already through `sqlDateTime`).
 * `collapsed` is the row's new state, written with the row's previous ids
 * (any `ids` of its own are ignored).
 */
export type BumpPatch = { [column: string]: unknown; collapsed?: CollapsedState }

/**
 * The row a held item belongs to (`linkHeld()`): `current` when it still
 * has the item's send id, `false` when it moved on under a newer one (a
 * `key()` replacement, a collapse, a wake), so it shows the row's current
 * data. `gone` when no row of the owner holds the send any more (deleted,
 * retracted, or never stored).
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

/**
 * A delivery written and not yet counted nor announced (`#deliver`): the
 * row as stored, and the id it replaces when it moved to the top.
 */
type Written = { row: InboxNotification; replaces?: string }

/**
 * How long a delivery waits for the limiter to count it. A limiter store
 * that hangs (a Redis or database store unreachable without an error) must
 * not hold every send: past this the count is a failure, and the delivery
 * goes through unthrottled.
 */
const THROTTLE_TIMEOUT_MS = 2000

/** How long a limiter that failed (or timed out) is left alone: those sends are not throttled. */
const THROTTLE_COOL_DOWN_MS = 30_000

/** How many mutes `mutes()` lists at most. */
const MUTES_LISTED = 500

/** How many due snoozes `wakeAll` reads at a time. */
const WAKE_BATCH = 200

/**
 * How many due snoozes one read brings back at most: the rest come back on
 * the next reads, so a request never pays for hundreds of transactions.
 */
const WAKE_PER_READ = 20

/** How many ids of rows that failed to wake the manager remembers, to log each once. */
const WAKE_FAILURES_KEPT = 1000

/** A row as the wake read it: its id and the snooze time it was due by. */
type DueRow = Pick<InboxNotification, 'id' | 'snoozedUntil'>

/**
 * The state of a row stored with `once()` alone: not null and not keyed,
 * which is how the replace path tells it from a keyed row (see
 * {@link refusesReplacement}).
 */
const ONCE_STATE: CollapsedState = { v: 1 }

/** The state of a row a `key()` send stores first: keyed, with its `once()` key if any. */
function keyedState(message: InboxMessage): CollapsedState {
  const once = message.getOnce()
  return { v: 1, keyed: true, once: once === null ? [] : [once] }
}

/**
 * Whether a `key()` send must leave the row with its key alone, after the
 * reference's `acceptsReplacement` (`src/Models/InboxNotification.php` of
 * inertiaui/notifications):
 *
 * - a row stored with `once()` alone holds its key: a non-null state that
 *   is not keyed;
 * - a `once()` key that already replaced the row is not sent again.
 *
 * A row with no state at all (`collapsed` null) counts as keyed. Rows
 * stored before this rule, by the first release, have none: its `key()`
 * rows must stay replaceable, and its `once()` rows had no way to be told
 * apart from them. Such a `once()` row can be taken over by a `key()` of
 * the same string; a `once()` send is still skipped by it.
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
 * The id of an imported notification: a UUID v7 of `sentAt`, with the
 * first 16 bytes of `sha256(JSON.stringify([type, id, tenant, sourceId]))`
 * of its recipient as its random part. The list is ordered by id, so an
 * import lands where its original date puts it. The same recipient,
 * tenant and source always give the same id, so a re-import is skipped by
 * the primary key; another recipient (or tenant) gets another id, so a
 * broadcast copied to each user may share one source id. `uuid`'s `v7()`
 * with `msecs` and `random` keeps no state (its sequence comes from
 * `random`), so the id is stable.
 */
export function importId(target: NotifiableRef, sourceId: string, sentAt: Date): string {
  const owner = [target.type, target.id, target.tenantId ?? '', sourceId]
  const random = createHash('sha256').update(JSON.stringify(owner)).digest().subarray(0, 16)
  return v7({ msecs: sentAt.getTime(), random })
}

/** Where an imported notification comes from, and when it was sent and read. */
export type InboxImportSource = {
  /**
   * The notification's id within a source for that recipient (say, the
   * row's id in Facteur's `notifications` table). The imported id is
   * derived from the recipient, its tenant, `sourceId` and `sentAt`, so a
   * broadcast copied to each user may share one `sourceId`. Prefix it
   * (`facteur:`) when importing from more than one source.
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

/**
 * The earliest date an import takes: a UUID v7 counts from 1970 (one
 * second after it, where MySQL's `TIMESTAMP` began, for a table made by an
 * older copy of the create migration).
 */
const IMPORT_EARLIEST = Date.UTC(1970, 0, 1, 0, 0, 1)

/**
 * Refuses an import date the id or the columns cannot hold, before writing:
 * MySQL's `INSERT IGNORE` would store zeros for one out of range. A date in
 * the future is refused too, since the id is the list's order and an
 * import would sit on top of everything to come.
 */
function checkImportDate(name: 'sentAt' | 'readAt', date: unknown): void {
  const time = date instanceof Date ? date.getTime() : Number.NaN
  if (Number.isNaN(time)) throw new RangeError(`import: \`${name}\` is not a valid date`)
  if (time < IMPORT_EARLIEST) throw new RangeError(`import: \`${name}\` is before 1970`)
  if (time > Date.now()) throw new RangeError(`import: \`${name}\` is in the future`)
}

/** How many rows the by-key actions for every owner (`updateAll`...) read and write at a time. */
const BY_KEY_BATCH = 200

/**
 * How many times a by-id or by-key action (`complete`, `update`...) looks
 * its row up again when the row moved to the top under a new id (a wake, a
 * `key()` replacement) between the lookup and the lock. Each lost attempt
 * means another write got through; past that the action reports nothing done.
 */
const RELOOKUP_ATTEMPTS = 5

/** What a write on a locked row returns when it changed nothing: the row moved or went. */
const MOVED: unique symbol = Symbol('moved')

/** Whether a query client is a transaction that already ended (committed or rolled back). */
function finished(client: QueryClientContract): boolean {
  return client.isTransaction && (client as TransactionClientContract).isCompleted === true
}

/**
 * The rows of a target's owner in every tenant: by type and id only, never
 * wider (no tenant filter must never mean no owner filter).
 */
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
 * Whether a switched-off `once()` send keeps its key in a hidden row: only
 * when `withInboxRules()` decided it for this same owner and the class has
 * a channel other than the inbox, whose repeat the key prevents.
 */
function holdsOnceFor(target: NotifiableRef, message: InboxMessage): boolean {
  // A message of an older copy of the package has no mark.
  const decided: InboxVerdict | null =
    typeof message[INBOX_VERDICT] === 'function' ? message[INBOX_VERDICT]() : null
  return decided !== null && decided.holdsOnce === true && sameOwner(decided.target, target)
}

/**
 * The send id `store()` writes for `target` (decision 4 of Stage 6), or
 * `null` for an id of its own: only when `withInboxRules()` minted one and
 * decided the inbox for this same owner, and allowed it. Another target
 * of the same message (a `.via()` inbox) never takes it, so one id is
 * never written for two rows, and neither does the hidden row that keeps
 * a `once()` key of a switched-off inbox (`#holdOnce`). A message of an
 * older copy of the package has no send id.
 */
function sendIdFor(target: NotifiableRef, message: InboxMessage): string | null {
  const id = typeof message.getSendId === 'function' ? message.getSendId() : null
  if (typeof id !== 'string' || id === '') return null
  const decided: InboxVerdict | null =
    typeof message[INBOX_VERDICT] === 'function' ? message[INBOX_VERDICT]() : null
  return decided !== null && decided.allowed && sameOwner(decided.target, target) ? id : null
}

/**
 * The builders of the channels other than the inbox that `withInboxRules()`
 * said this send runs for `target` (Task 9 review m-4); none for a direct
 * `store()`, a class without the mixin, or another target.
 */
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
 * Step 3 of `linkHeld()`: the live row of the link's key (or else its
 * collapse group) that holds the send, or that more moves than it keeps
 * ({@link PREVIOUS_IDS}, all newer than the send) pushed it out of. Of a
 * group's windows (`candidates` oldest first), the oldest that fits: a
 * later window's previous ids are newer than every id of an earlier one.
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
 * How many rows a raw INSERT wrote, by driver: pg's `rowCount`, mysql2's
 * `affectedRows`, better-sqlite3's `changes`: the drivers the package
 * supports. An answer of another shape counts as written, the behaviour
 * before conflicts were ignored: with another driver (node `sqlite3`,
 * libsql, whose raw insert answers `[]`), a send run twice at once is
 * counted and announced twice, though it still stores one row (Task 5
 * review m-10).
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

/**
 * How many actor keys a collapsed row keeps (`actorKeys`, the newest by
 * last delivery), so its JSON stays bounded (`findByAnyId` reads it for
 * 200 rows). `actorTotal` keeps the count exact; an actor whose key fell
 * out of the newest 200 is counted again when it comes back.
 */
const MAX_ACTOR_KEYS = 200

/**
 * How many `once()` keys a keyed row keeps (`collapsed.once`, the newest):
 * a key older than that is forgotten and replaces the row again.
 */
const MAX_ONCE_KEYS = 200

/**
 * How many times a collapsing send looks for the open window again, without
 * waiting, when the row it found moved meanwhile (another delivery
 * collapsed into it first). Past that it waits for the newest window (in
 * the caller's transaction: opens one of its own).
 */
const COLLAPSE_ATTEMPTS = 5

/** How many attempts in all, waits included, before a delivery opens a window of its own. */
const COLLAPSE_ATTEMPTS_MAX = 100

/**
 * How many times a save of preferences runs, in all, on a deadlock or a
 * serialization failure (Task 5 review m-6), each after a short jittered
 * wait ({@link SAVE_BACKOFF_MS} times the attempt, at most); past that the
 * caller gets `E_INBOX_PREFERENCES_BUSY`.
 */
export const SAVE_ATTEMPTS = 20

/** The longest wait before the second attempt of a save, in ms (it grows with each). */
const SAVE_BACKOFF_MS = 10

/**
 * An actor key as a collapsed row keeps it: 16 hex characters of its
 * SHA-1, so `actorKeys` stays small whatever the app's keys look like.
 */
function actorHash(key: string): string {
  return createHash('sha1').update(key).digest('hex').slice(0, 16)
}

/**
 * The state of a collapsing row after one more delivery, after the
 * reference's `fillCollapsed` (`src/Models/InboxNotification.php` of
 * inertiaui/notifications): the delivery's actor goes to the front (an
 * actor already there moves, with its newest name and avatar), `actors`
 * keeps the newest {@link MAX_ACTORS}, `actorKeys` the newest
 * {@link MAX_ACTOR_KEYS} distinct actors, `actorTotal` how many distinct
 * actors were counted and `total` counts the deliveries. A delivery without an actor only counts.
 * `null` is the state before the first delivery.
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
 * Why a message cannot be stored as it is, or `null`: `collapse()` needs a
 * group, and cannot be combined with `key()` or `once()` (after the
 * reference's `guardCollapse`).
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
   * The clock of the limiter's cool-down, of holding, of the quiet hours and
   * of the sender (tests set their own). `Date.now` read at each call, not
   * kept: an app test that fakes the time drives its own scheduler with it.
   */
  #now: () => number = () => Date.now()
  /**
   * Whether the person was paused or outside their hours, as `holdPlan()`
   * read it for a send's message: `store()` reuses it for that same person
   * instead of reading the settings and asking the zone again.
   */
  #silenced = new WeakMap<InboxMessage, { owner: NotifiableRef; silenced: boolean }>()
  /**
   * The last write `store()` or `hold()` queued on a caller's transaction.
   * They take turns there: on Postgres a statement that fails aborts the
   * connection's transaction until its savepoint is rolled back, so a
   * failing hold must not run alongside the inbox's own statements.
   */
  #turns = new WeakMap<object, Promise<unknown>>()
  /** Whether a collapsing delivery that ran out of attempts was logged: once per process (one manager). */
  #collapseExhaustedWarned = false
  /**
   * For the package's tests: runs after a by-id or by-key action read the
   * row it will write, before it writes it (`complete`, `update`,
   * `retract`, `revertResult` and the `*All` walk), so a test can move the
   * row to the top in between.
   */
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

  /**
   * Web push: the devices of each person (subscribe, list, remove). Its
   * methods that only read or remove work whether or not push is on.
   */
  readonly push: PushManager

  /**
   * Digests (Stage 6): `sendDue()`, which the app runs every minute, and
   * the upkeep of held items (`forgetOwner()`, `prune()`). Each answers
   * without a query while digests are off.
   */
  readonly digests: DigestManager

  /**
   * Announcements (Stage 7): `publish()`, `update()`, `withdraw()`,
   * `find()`, and who sees what (`scopeFor()`). Writes throw
   * `E_INBOX_ANNOUNCEMENTS_OFF` and reads answer nothing, without a query,
   * while announcements are off.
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
        // Read first (Task 8 review m-3): MySQL's INSERT IGNORE on a row
        // that is there takes a shared lock, which the FOR UPDATE after it
        // upgrades, a deadlock against another reschedule.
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

  /**
   * The transport is optional and plugged in from outside, so storing works
   * the same with or without realtime.
   */
  setBroadcaster(broadcaster: InboxBroadcaster | null): void {
    this.#broadcaster = broadcaster
    // Announcements are told (Stage 7, decision 10) only while
    // `announcements.broadcast` is on and the broadcaster can: then, once
    // committed, with the id, the action and the tenant only.
    const announced = broadcaster?.announced
    this.announcements.useAnnouncer(
      this.config.announcements?.broadcast && announced
        ? (message, tenantId) =>
            announced.call(broadcaster, { id: message.id, action: message.action, tenantId })
        : null
    )
  }

  /**
   * The announcement channels of a person, for the shared prop: `[]` while
   * `announcements.broadcast` is off, or without a broadcaster that tells
   * and names them.
   */
  announcementChannelsFor(target: NotifiableRef): string[] {
    const broadcaster = this.#broadcaster
    if (!this.config.announcements?.broadcast || !broadcaster?.announced) return []
    return broadcaster.announcementChannelsFor?.(target) ?? []
  }

  /**
   * The per-category throttle, counted in `@adonisjs/limiter`; the provider
   * sets it at boot when `throttle` is configured. Without it nothing is
   * throttled.
   *
   * @internal
   */
  setThrottle(throttle: InboxThrottle | null): void {
    this.#throttle = throttle
  }

  /**
   * The `client` of the connection the inbox uses (the default one), read
   * from its config without opening it. The provider checks it at boot.
   *
   * @internal
   */
  connectionClient(): string | undefined {
    const client = this.db.getRawConnection(this.db.primaryConnectionName)?.config.client
    return typeof client === 'string' ? client : undefined
  }

  /**
   * The manager's clock now (`Date.now` unless the package's tests set
   * one): the shared prop's latest ids judge a snooze by it, as the counts
   * do.
   *
   * @internal
   */
  clockNow(): Date {
    return new Date(this.#now())
  }

  /**
   * The time math of digests and notification hours (Stage 6), made at
   * boot from luxon while either is on; `null` otherwise.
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

  /**
   * The realtime channel of a notifiable, when the broadcaster names one.
   * The client reads it from the shared prop to know what to subscribe to.
   */
  channelFor(target: NotifiableRef): string | null {
    return this.#broadcaster?.channelFor?.(target) ?? null
  }

  /**
   * The secret `identityOf` keys its hash with: the app key, which the
   * provider passes at boot. `null` leaves the hash unkeyed.
   *
   * @internal
   */
  setIdentitySecret(secret: string | null): void {
    this.#identitySecret = secret
  }

  /**
   * Whose inbox a target is, as the opaque key the shared prop carries
   * (`identity`): the browser compares it to tell one inbox from another
   * when neither the url nor the realtime channel does (no realtime, an
   * impersonation, a tenant switch).
   *
   * An HMAC-SHA256 of type, id and tenant keyed with the app key, cut to
   * 128 bits: stable across requests and processes, and not recomputable
   * from the ids, which are few and guessable (a plain hash of "users/1"
   * can be found by trying every id). Without an app key it falls back to
   * a plain SHA-256: still opaque to a glance, no longer to an attacker;
   * it only names the reader's own inbox to the reader.
   */
  identityOf(target: NotifiableRef): string {
    return this.#opaqueKey('inbox-identity', [target.type, target.id, target.tenantId ?? ''])
  }

  /**
   * Who a target is as a person, as the opaque key the shared prop's
   * `push.owner` carries: its type and id, never its tenant, since devices
   * and pushes are the person's (decision 10 of Stage 5). The browser
   * compares it to tell a tenant switch of the same person (which changes
   * nothing for push) from another person (whose pushes on screen close).
   * Made as `identityOf` is (keyed with the app key, cut to 128 bits), under
   * its own label, so it never equals an identity.
   */
  personKeyOf(target: NotifiableRef): string {
    return this.#opaqueKey('inbox-person', [target.type, target.id])
  }

  /**
   * The person's language, as the config's `localeOf` (or its alias
   * `push.localeOf`) answers it for the owner: a locale, or `undefined`
   * for the app's default locale (no hook, an empty answer, or a hook that
   * throws or rejects, which is logged with the owner and the error's
   * name, never its message).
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
   * nothing was stored: a group the target muted, a category the target
   * switched off for the `inbox` channel (see `allows`; never a critical
   * message or a locked category), a `once()` key already sent, or a
   * `key()` held by a row stored with `once()` alone (see `wouldStore`).
   *
   * A `once()` send of a category switched off for the inbox still uses up
   * its key, so that a repeat is skipped on every channel: without
   * `key()`, a row stored read, seen, archived and quiet; with `key()`, a
   * new keyed row stored so, or the `once()` key added to the existing
   * keyed row, left as it is. Nothing is announced or counted against the
   * throttle, and `null` is returned.
   *
   * - No key: a new row.
   * - `once()` alone: a new row, unless any row of the target has that key.
   * - `key()` (with or without `once()`): the first send inserts the row;
   *   a later one replaces it, which brings it back on top as new (a new
   *   id, unread, unseen, unarchived, unsnoozed, no result), announced as
   *   an arrival that `replaces` the old id. The `once()` keys of the sends
   *   that replaced it are kept on the row (`collapsed.once`), so a send
   *   with one of them again is skipped.
   * - `collapse()`: joins the target's open window of the same group (see
   *   `#storeCollapsing`), or opens one.
   *
   * Whatever was stored is counted against its category's `throttle` and
   * announced (`#deliver`): quietly when over the limit (then flagged
   * `throttled`), `quiet()`, or while the target paused notifications
   * (see `pause()`) or is outside the notification hours they turned on
   * (never a critical message or a locked category), then stored `quiet`
   * as well.
   *
   * With a send id (`withInboxRules()` minted one and decided the inbox
   * for this owner, decision 4 of Stage 6), a new row takes it as its id
   * and a `key()` replacement or a collapse moves the row to it, the id
   * before it kept in `collapsed.ids`; the same send id met again (as the
   * row's id or a previous one) stores nothing and answers `null`. Without
   * one, ids are minted here as before, and nothing more is read.
   *
   * Throws `E_INBOX_INVALID_MESSAGE` for a `collapse()` without a group,
   * or with `key()` or `once()`, and `E_INBOX_FIELD_TOO_LONG` for a key,
   * once key, type, category or group over 255 characters, before anything
   * is read or written.
   */
  async store(target: NotifiableRef, message: InboxMessage): Promise<InboxNotification | null> {
    // A held channel writes in the same transaction while this runs
    // (Facteur sends the channels at once): the two take turns, see
    // `#inTurn`. Only while digests are on.
    const trx = message.getTransaction()
    if (trx !== null && this.config.digests !== null) {
      return this.#inTurn(trx, () => this.#storeAndMark(target, message))
    }
    return this.#storeAndMark(target, message)
  }

  /**
   * `#store()`, then, when it stored this send under its send id (digests
   * on, a channel held), marks the send's held items `row_stored` (Task 4
   * review I-1): in the caller's transaction, else once the manager's own
   * committed. A mark that fails is logged and leaves them unmarked, the
   * safe side (the sender then sends rather than drops them).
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
      // The app's transaction is gone (a MySQL deadlock, final review I-3):
      // its caller must hear it, not go on in autocommit.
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

    // Every read and write goes through the caller's transaction when there
    // is one: a query outside it could miss uncommitted rows, or wait forever
    // on a single-connection pool such as SQLite's.
    const trx = message.getTransaction()
    const scope = ownerScope(target)

    // A muted thread takes nothing new, whatever path the send would take
    // (plain, keyed, once): skipped like a repeated `once()`.
    if (await this.#skipsAsMuted(trx ?? this.db.connection(), target, message)) return null
    // Neither does a category the owner switched off for the inbox. When
    // `withInboxRules()` decided this send for this owner and the class has
    // another channel, a `once()` key is still used up, in a row the owner
    // never sees, so the other channels are not sent the same thing again.
    // Otherwise (no mixin, an inbox-only class, another owner) nothing
    // depends on the key and nothing is stored.
    if (await this.#skipsAsSwitchedOff(trx ?? this.db.connection(), target, message)) {
      if (message.getOnce() !== null && holdsOnceFor(target, message)) {
        await this.#holdOnce(target, message, type, trx)
      }
      return null
    }

    // A pause, or an arrival outside the person's notification hours,
    // stores and counts the arrival, quietly (decision 9 of Stage 4,
    // decision 11 of Stage 6). The mail and the other channels are held by
    // `withInboxRules()` (`holdPlan()`) while digests are on; without them
    // they go out as usual (decision 3).
    const quiet =
      message.isQuiet() ||
      // On the write connection (final review Minor 4): a pause just begun
      // must not arrive with sound because a replica has not seen it.
      (await this.#quietedByDnd(
        trx ?? this.db.connection(undefined, { mode: 'write' }),
        target,
        message
      ))

    // The same send run again (Facteur retrying the channel with the same
    // message): its id is a row already, and nothing is stored twice. Read
    // on the write connection, as the row may have been committed a moment
    // ago. Only with a send id: without one nothing more is read.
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
      // An insert that ignores a clash on the send id (two runs of one send
      // at once, Task 4 review M-5): the later stores nothing, fails
      // nothing, and leaves a caller's Postgres transaction usable.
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
   * Counts a delivery that was stored (a new row, a `key()` replacement, a
   * collapsed delivery) against its category's throttle, flags the row when
   * it is over, and announces it: quietly when throttled or `quiet` (the
   * message's `quiet()`, or a pause of the owner, read once by `store()`)
   * (counted and listed by the client, with no toast and no `onArrival`).
   *
   * Called once per `store()`, after the write and only by the send that
   * wrote: never for a skipped send (muted, `once()` repeated, the loser of
   * a race) nor for anything but `store()` (wake, import). The limiter is
   * never asked while a row lock is held, and on SQLite's one-connection
   * pool its database store could not be:
   *
   * - without a caller's transaction, after the manager's own one committed;
   * - in a caller's transaction, once it commits (its `after('commit')`
   *   hook, which `commit()` awaits): a delivery rolled back never counts,
   *   so it cannot make later real sends arrive quietly. The flag is then
   *   written on the manager's connection, and the row `store()` returned
   *   reads `throttled: false` until then;
   * - in a nested transaction (a savepoint) as before, in it: its commit
   *   hook runs when the savepoint is released, with the outer transaction
   *   still open (on SQLite holding the one connection), so a rollback of
   *   the outer transaction after that still counts.
   *
   * The flag is written only when over the limit (the rare case): the row
   * was stored with `throttled = false`, and every bump resets it (a
   * `key()` replacement, a collapse, a wake, which is not counted), so a
   * row keeps the flag of its latest delivery, as in the reference. A limiter
   * that fails is logged once and the delivery goes through unthrottled.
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
    // A push waiting for its transaction is not in flight: `settled()`
    // never waits for a transaction (one called inside it would deadlock).
    // It is registered, synchronously, when the commit hook starts; a
    // rollback registers nothing. Another hook that throws before this one
    // stops Lucid's hook runner: this send is then not pushed, and nothing
    // was registered that could keep `settled()` waiting.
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
      // A savepoint: its release is no commit. The push waits for the
      // outermost transaction to end (not counted by `settled()` meanwhile),
      // then sends only if the row is there. Its handler runs as soon as
      // knex settles the transaction, before Lucid's `commit()` returns, so
      // a `settled()` after the transaction sees the push.
      void rootTransaction(trx)
        .executionPromise.then(
          () => this.#pushAfter(target, message, row, opts.quiet === true, true),
          () => {}
        )
        .catch((error) => this.#reportPush(error))
    }
    return row
  }

  /**
   * Whether a delivery of this message may push: push is on and it asked.
   * No query; never throws (a `wantsPush()` that does is logged: no push).
   */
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
   * After the reference's `Push::dispatchFor` and `Push::shouldPush`
   * (`src/Push.php` of inertiaui/notifications).
   *
   * Pushes a delivery to its owner's devices (decision 8 of Stage 5), once
   * committed and not awaited (`push.dispatch`, decision 9). Only when
   * every one holds, the cheap ones first, so a send that does not push
   * reads nothing:
   *
   * - push is configured, the message asked (`push()`) and the arrival is
   *   not quiet (`quiet()`, a pause, over the throttle: decided by now);
   * - the owner's preferences allow the `push` column for the row's
   *   category: the verdict `withInboxRules()` read for this same owner
   *   (one query for every channel), else one read here; never for a
   *   critical message or a locked category;
   * - after a savepoint (`verify`), the row is still there (the outer
   *   transaction committed);
   * - the owner has a device (read last, by `inbox.push`).
   *
   * Never for a skipped send (muted, switched off, a repeated `once()`,
   * the hidden row that holds a `once()` key) nor for a wake: only `store()`
   * delivers. Whatever fails is logged; the row stays stored.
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
        // Only what no row stores travels: a locked category is read again
        // from the row when the job runs (a notification whose own category
        // locks it, though the row has none, counts as critical here).
        critical:
          message.isCritical() ||
          (exempt && !isLockedCategory(this.config.categories, row.category)),
      }
      const dispatch = () =>
        this.push.dispatch(async () => {
          const client = await this.#connectionAfterCommit()
          // Read again right before sending, as `deliver(job)` does: a push
          // that waited in the dispatcher's queue skips a row read, archived
          // or deleted meanwhile. Fail closed for a savepoint send, whose
          // check is what tells a rolled-back one; open otherwise.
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
   * The minutes the push of `message` waits for its row to be read
   * (`unlessReadWithin(..., ['push'])`, Task 8 of Stage 6), or `null` to
   * push now: a message that does not wait (no query, nothing new), a
   * critical message or a locked category (never held), and a config
   * without `digests` (the wait needs the held items and their sender),
   * the last two logged with identifiers only.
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
   * Holds the push of a stored row until its wait ends (Task 8 of Stage
   * 6): a `push` item whose data is the job, due `minutes` from now on the
   * manager's clock, which `inbox.digests.sendDue()` hands to the job
   * runner of `inbox.push.deliver(job)` (it reads the row again: a row
   * read, archived, removed or replaced meanwhile pushes nothing). Not
   * held for a person without a device. A write that fails pushes now
   * (logged with identifiers only). Never rejects.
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
          // One push per send, linked by the send's id when it has one (the
          // row holds it, as its id or a previous one): of two sends of one
          // key stored in the other order, the earlier one is then seen as
          // superseded, and the row pushes once (Task 9 review m-5).
          // Without one, the row's id: a later send is another row.
          sendId: sendId ?? row.id,
          kind: 'push',
          channel: PUSH_CHANNEL,
          category: row.category,
          data: job,
          key: null,
          group: null,
          unlessRead: true,
          inInbox: false,
          // A mention passes a mute set during the wait (Task 8 review m-1).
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
   * send's push runs as soon as knex settles the outermost transaction,
   * before Lucid's `commit` (or `rollback`) event removes a global
   * transaction (`db.beginGlobalTransaction()`) from its registry: until
   * then `db.connection()` still gives that finished transaction, whose
   * queries all fail ("Transaction query already complete"). Lucid emits
   * the event in the continuation of the same commit, so it has run by the
   * next turn of the event loop: the push waits for it, a few turns at
   * most, then reads on whatever `db.connection()` gives. A finished
   * transaction still given after that fails the read, which fails closed
   * (logged, no push).
   *
   * On the write connection: the row was committed a moment ago, and a
   * read replica that has not applied it yet would answer "no such row",
   * which drops the push without a word. A global transaction is still
   * given first (Lucid checks it before the mode).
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
   * `inbox.push.deliver(job)`, after the reference's queued job
   * (`src/Jobs/SendPushNotification.php` of inertiaui/notifications): the
   * row is read again by its owner, tenant and id. One that is gone, read
   * or archived pushes nothing, nor one that arrived quietly (`quiet`, a
   * pause, over the throttle: the flags it was stored with), nor one whose
   * owner's push preference is off now (unless the row's category is
   * locked, read here, or the job says the send was `critical`). A push
   * held for `unlessReadWithin()` skips the quiet flags (`held`).
   */
  async #deliverJob(job: PushJob, held = false): Promise<void> {
    const target: NotifiableRef = { type: job.owner.type, id: job.owner.id, tenantId: job.tenantId }
    const client = await this.#connectionAfterCommit()
    const row = await InboxNotification.query({ client })
      .where(ownerScope(target))
      .where('id', job.id)
      .first()
    if (!row || row.readAt !== null || row.archivedAt !== null) return
    // A held push (Task 12 review M-3): the flags tell of the row's newest
    // arrival, a later quiet store of its key, not of this push's own.
    if (!held && (row.quiet || row.throttled)) return
    const exempt = job.critical || isLockedCategory(this.config.categories, row.category)
    if (!exempt && !(await this.#pushAllowed(client, target, row, undefined))) return
    await this.push.deliverRow(target, row)
  }

  /**
   * Whether the row of a push is still there, unread and not archived,
   * right before its sending. A read that fails is logged and answers
   * `!failClosed`: a savepoint send's row may have been rolled back, so it
   * is not pushed; any other row was committed, so it is.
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
   * this owner, else the `push` column for the category the row was stored
   * with (a `notificationCategory()` that threw leaves no verdict: the push
   * then follows the inbox). Fail open, as every channel: a read that
   * fails is logged and the push is sent.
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
   * Counts a delivery against its category's throttle and, when it is
   * over, flags its row (on `client`, by id and owner). Whether it was over.
   */
  async #countAndFlag(
    client: QueryClientContract,
    target: NotifiableRef,
    message: InboxMessage,
    row: InboxNotification
  ): Promise<boolean> {
    const throttled = await this.#throttled(target, message.getCategory())
    if (!throttled) return false
    // The count of rows written is not checked, on purpose: a row that
    // moved to the top under a new id between the send and this write (a
    // re-send of its key, a collapse, after the caller's commit) is not
    // flagged. The flag only marks the delivery in the list; the new row
    // was itself counted, and flagged if it was over. Accepted, and in the
    // documentation's throttle section.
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
   * Whether a delivery of `category` is over its throttle; `false` without
   * one, or on a failure. After a failure the limiter is left alone for
   * {@link THROTTLE_COOL_DOWN_MS}: every send would otherwise wait for its
   * timeout again. The next try after that either counts (and ends the
   * failure) or starts another cool-down. That try stamps the cool-down
   * before it asks, so the sends that start while it waits do not probe
   * the failing limiter too (each would pay the timeout).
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
      // A limiter store that is down would fail every send: each one is
      // stored and announced as if not throttled, and the failure is logged
      // once until the limiter counts again.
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
   * Moves a row to the top of its owner's list. The list is ordered by id
   * (UUID v7), so going back to the top means a new id: it is written in
   * the same UPDATE as `patch`, with a fresh `created_at`, and the old id
   * goes to the front of `collapsed.ids` (the newest {@link PREVIOUS_IDS}),
   * so a link to it can still be resolved (`findByAnyId`). No other table
   * points to the id. The caller passes its transaction, with the row read
   * (and locked, outside SQLite) in it, and announces the new id with
   * `replaces` once it is done; `row` is stale afterwards.
   *
   * The UPDATE is keyed by the row's owner and tenant as well as its id, so
   * a row of someone else is never moved, whatever the caller hands in.
   *
   * `sendId` is the send that moves the row: its send id, `null` for a
   * send without one, `undefined` for no send (a wake). `builders` are the
   * channels that send runs besides the inbox (`sendBuildersFor`).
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
    // A send id older than the row (two sends of one key or group, stored
    // in the other order than minted, Task 4 review M-1): the row never
    // moves down. It takes a fresh id, and the send's joins the previous
    // ones, kept newest first (linkHeld() relies on that order).
    if (typeof sendId === 'string' && sendId <= row.id) {
      ids = [...new Set([...ids, sendId])].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
      id = v7()
    }
    const next: CollapsedState = { ...(state ?? { v: 1 }), ids: ids.slice(0, PREVIOUS_IDS) }
    // The newest send that took the row (Task 8 review I-1): a send (its
    // send id, or the id it gave the row without one) moves it to the newer
    // of the two; a wake (`sendId` undefined) keeps it.
    const sent = [row.collapsed?.send, sendId === undefined ? undefined : (sendId ?? id)].filter(
      (one): one is string => typeof one === 'string'
    )
    if (sent.length > 0) next.send = sent.sort().at(-1)
    else delete next.send
    // The newest send of each channel it runs (Task 9 review m-4).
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
   * The manager's internals for the package's own tests (`#bump` and
   * `#announce`), behind a symbol no entry of the package exports.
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
   * Outside a transaction of the caller, the insert comes first, on its own
   * (`#insertIgnore`): two first sends racing settle on the unique index,
   * and the row read back says which one won. The loser, and every later
   * send, then goes through `#replaceKeyed` in a transaction of its own.
   * The insert is not part of that transaction on purpose: on MySQL a
   * skipped insert keeps a shared lock on the row until commit, and two
   * re-sends each holding one while asking for the row lock would deadlock.
   *
   * In the caller's transaction everything runs in it: an unlocked read,
   * the insert when there was no row, then the row lock. Two sends of the
   * same key racing in apps' transactions can still deadlock on MySQL (the
   * skipped insert's shared lock, as above), and so can such a send and a
   * wake of its row; different keys and recipients never do. Outside one,
   * a deadlock of the replace transaction runs it again (`#replaceKeyedOwn`).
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
      // Read without a lock first: a locking read that finds no row would
      // take a gap lock on MySQL, and two first sends in apps'
      // transactions (any recipients whose keys sit side by side in the
      // index) would each block the other's insert: a deadlock that rolls
      // back the app's transaction. Without a row, the insert comes first,
      // and the locked read that follows always matches one.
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
   * `#replaceKeyed` in a transaction of the manager's own, run again when
   * the database kills it as a deadlock (up to {@link COLLAPSE_ATTEMPTS_MAX}
   * times, as a collapsing send does). On MySQL it locks the row through
   * the key's index and then the primary key, while a wake locks the
   * primary key and then rewrites the index entries as the id changes: the
   * two crossing on one row can deadlock, and the database rolls one back.
   * A re-send outside the app's transaction must not fail for it.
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
   * The replace path of a `key()` send, after the reference's
   * `ReplacesNotifications` (`src/Concerns/ReplacesNotifications.php` of
   * inertiaui/notifications): the row is read locked (outside SQLite), which
   * on MySQL also reads past an older snapshot of the transaction, and the
   * decision is taken in JS from its `collapsed` state (no JSON SQL). A row
   * gone meanwhile is stored anew, as a first send. `null` when the row
   * refuses the send; the caller delivers what was written (`#deliver`).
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
   * A `collapse()` send, after the reference's `CollapsesNotifications`
   * (`src/Concerns/CollapsesNotifications.php` of inertiaui/notifications):
   * the delivery joins the target's open window of its group (same owner
   * and tenant, `collapses_until` still ahead, in the inbox: not archived,
   * not snoozed), the newest one first. That row comes back on top under a
   * new id, unread and unseen, with the new message and one more delivery
   * (`collapsedState`), announced as an arrival that `replaces` the old id.
   * Without an open window the send stores a row that opens one for
   * `minutes`; later deliveries do not extend it.
   *
   * The window is looked up without a lock, then locked by id and checked
   * again: a delivery that collapsed into it meanwhile gave it a new id, so
   * the lookup runs again. A locking read that finds nothing would take gap
   * locks on MySQL, and two first deliveries (any recipients and groups
   * side by side in the index) each holding one while inserting would
   * deadlock. So "no window" is always found unlocked, and opens one.
   *
   * Outside a transaction of the caller each attempt has a transaction of
   * its own. After {@link COLLAPSE_ATTEMPTS} lost attempts the delivery
   * waits for the newest window (`#collapseIntoNewest`) instead of looking
   * again. A deadlock in one of these transactions (MySQL's range lock of
   * the wait against a delivery moving the row) only rolls back that
   * attempt, which is run again. Each lost attempt means another delivery
   * got through, so a delivery is not split off under contention; past
   * {@link COLLAPSE_ATTEMPTS_MAX} it opens a window of its own (logged once) rather than
   * fail.
   *
   * In the caller's transaction a deadlock would roll back the app's own
   * work, so there is no wait: after {@link COLLAPSE_ATTEMPTS} lost
   * attempts (on MySQL the transaction's snapshot shows the moved row again
   * and again), the delivery opens a window of its own. That split needs
   * deliveries to the same recipient and group racing in apps'
   * transactions.
   *
   * Two first deliveries can still both open a window (two rows):
   * accepted, as in the reference; a later delivery joins the newest.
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
   * A delivery lost every attempt and is about to open a second window of
   * the group: said once, as it means contention far above what the
   * attempts were sized for (or a database failing every transaction).
   */
  #warnCollapseExhausted(group: string) {
    if (this.#collapseExhaustedWarned) return
    this.#collapseExhaustedWarned = true
    this.logger?.warn(
      { group, attempts: COLLAPSE_ATTEMPTS_MAX },
      'adonis-inertia-notifications: a collapse delivery ran out of attempts and opened a second item for its group (logged once)'
    )
  }

  /**
   * Waits for the newest open window of the group (a locking lookup, which
   * reads the latest version on MySQL) and collapses into it; `null` when
   * there is none any more.
   */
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
   * Collapses the delivery into the row `id`, read locked (outside SQLite)
   * and still an open window of the group. `null` when it is not any more
   * (moved under a new id, archived, snoozed, its window over). The state
   * is merged in JS (no JSON SQL), and `collapses_until` is left as it is.
   * {@link ALREADY_STORED} when the row holds the send id already (the same
   * send run again): nothing is written.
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
      // The same send run at once elsewhere stored it (Task 4 review M-5).
      return null
    }
    return { row: await inboxQuery(target, client).where('id', id).firstOrFail() }
  }

  /**
   * Inserts a row under `key` unless the target already has one (`ON
   * CONFLICT DO NOTHING`, or `INSERT IGNORE` on MySQL): a failed insert
   * would abort the caller's Postgres transaction, a skipped one does not.
   * Returns the id it tried; the caller reads the row back by key to know
   * whether it was this one.
   */
  /**
   * Inserts one inbox row, ignoring a clash on any unique key or the
   * primary key (`ON CONFLICT DO NOTHING`, MySQL's `INSERT IGNORE`), and
   * answers how many rows it wrote (0 or 1). A raw statement, as the
   * query builder's answer to an insert does not say it on MySQL or SQLite.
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
      // The send that stored the row (Task 8 review I-1); a hidden row is none.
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
      // A clash on the send id too (the same send run at once elsewhere,
      // Task 4 review M-5): `null` when nothing was written, which no row
      // matches, so the caller goes on as for a key held by another send.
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
   * lookup in `store()`, so the insert itself settles who wins
   * (`#insertIgnore`). The row is read back by key: if its id is not ours,
   * another send got there first, and this one is "already sent" like any
   * other repeated `once()`.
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
   * Stores a past notification as it happened, after the reference's
   * `Inbox::import` (`src/Concerns/RecordsNotifications.php` of
   * inertiaui/notifications): for moving an app's old notifications (say,
   * Facteur's `notifications` table) into the inbox.
   *
   * - Its id is {@link importId}`(target, sourceId, sentAt)`: it sorts by
   *   `sentAt`, and importing the same source again for the same target is
   *   skipped by the primary key, leaving the row as the user left it
   *   (read, archived...).
   * - `created_at` and `seen_at` are `sentAt`, `read_at` is `readAt`
   *   (unread without one), `updated_at` is `readAt ?? sentAt`.
   * - Nothing is announced, the throttle is not counted, mutes are not
   *   applied and nothing collapses: a `collapse()` message is imported as
   *   a plain row. The revision moves (one more row), so open tabs reload
   *   in the background on their next read of the shared prop.
   * - A `key()` or `once()` message keeps its key, with the state a send
   *   would give it (a later `key()` send replaces a keyed import; a
   *   `once()` import holds its key). When the target already has a row
   *   with the key, the import is skipped and that row is left alone.
   * - The tenant is the target's.
   * - The message's transaction (`useTransaction`) is used when it has one.
   *
   * Returns the row when this call stored it, `null` when it was skipped
   * (the id or the key was there). Throws `E_INBOX_IMPORT_ID_TAKEN` when
   * the id is held by another owner's row (never taken for "imported
   * before"), and, before anything is written, `E_INBOX_MISSING_TYPE`,
   * `E_INBOX_FIELD_TOO_LONG`, a `TypeError` for an empty `sourceId` and a
   * `RangeError` for a `sentAt` or `readAt` that is not a date, is in the
   * future or before 1970, before anything is written.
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
   * `import()` for many past notifications of one target, written
   * {@link IMPORT_CHUNK} at a time (one insert each). Every row is checked
   * before the first is written. The messages share one transaction, or
   * none (a `TypeError` otherwise). Returns how many rows were stored: the
   * ones skipped (imported before, or a key the target has, or a key or
   * source repeated in `rows`, where the first wins) are not counted, so a
   * re-run returns 0. `E_INBOX_IMPORT_ID_TAKEN` stops it at the chunk that
   * met it; the chunks before stay stored (a re-run skips them).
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
    // The state a send would store (Task 5's table): a keyed row stays
    // replaceable by a later key(), a once-only row holds its key.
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
   * Inserts the records, skipping any whose id or key is taken: one
   * `INSERT` ignoring every unique conflict (`ON CONFLICT DO NOTHING` on
   * Postgres and SQLite, `INSERT IGNORE` on MySQL), so a conflict never
   * raises, and never aborts the caller's Postgres transaction. MySQL's
   * `IGNORE` would also turn a too-long or out-of-range value into a
   * warning: the lengths and dates were checked before. Returns the ids
   * this insert stored: the ids that were not there before it and are
   * there, under the target, after it.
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
    // A skipped row met the target's key (fine), or an id another owner
    // holds: a hash collision or a row written by other means. That one is
    // no "already imported", and is never dropped in silence.
    if (skipped.length > 0) {
      const held = await client.from(this.config.table).whereIn('id', skipped).select('id').first()
      if (held) throw new E_INBOX_IMPORT_ID_TAKEN([held.id])
    }
    return fresh.map((record) => record.id).filter((id) => stored.has(id))
  }

  /**
   * The items of a notifiable, already scoped by type, id and tenant. Extra
   * `where` calls only narrow it; an `orWhere` has to go inside a grouped
   * callback, or it would reach rows of other notifiables.
   */
  query(target: NotifiableRef): InboxQuery {
    return inboxQuery(target)
  }

  /**
   * Unread and unseen totals for a notifiable, plus the unread items of each
   * configured category and tab, `latest`, the newest id on top of the
   * inbox, `visible`, how many rows the inbox list holds, and `wakeAt`,
   * when the next snooze ends.
   * Archived and snoozed items never count, since they are out of the
   * user's way.
   *
   * This is a read entry point: snoozes that already ended are brought
   * back first (`wake`), so the numbers describe the inbox the user will
   * see. The same statement tells whether any is due, so when none is (the
   * common case) it costs no other query. Never called inside a
   * transaction: it reads and wakes on the manager's own connection.
   *
   * `client` reads them on another connection than the default one (the
   * primary, after a lookup there: `GET /:id` of an announcement).
   *
   * `{ wake: false }` reads the counts as they are, for the response of a
   * write: a write is not a read entry point, and waking there would undo
   * it (a "mark all read" that marked a due row read would bring it back
   * unread in its own response).
   */
  async counts(
    target: NotifiableRef,
    opts: { wake?: boolean; scope?: AnnouncementScope | null; client?: QueryClientContract } = {}
  ): Promise<InboxCounts> {
    return this.#read(target, opts.wake !== false, true, opts.scope, opts.client)
  }

  /**
   * `counts()`, with the pause read only when `pause` (and pausing is on):
   * `page()` sends the marks alone, so it never pays for the pause.
   * `scope` is the read's announcement scope, built here when not given
   * (no query while announcements are off).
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
    // The arrivals of these wakes count with this read's scope, not one
    // each (Final review A, m-9).
    await this.#wake(target, read)
    const after = await this.#summary(client, target, pause, read)
    return after.counts
  }

  /**
   * Brings back the target's snoozes that already ended, each as a new
   * notification: on top of the list under a new id, unread and unseen,
   * announced as an arrival that `replaces` the old id. Archived rows stay
   * archived. Returns how many came back.
   *
   * There is no scheduler: the reads call it (`counts()`, `page()`, the
   * routes and the shared prop), so an item comes back on the user's next
   * request, which an open tab makes at `counts.wakeAt`. `wakeAll()` (the
   * `inbox:unsnooze` command) does it for every owner, for apps that want
   * it on a schedule. Each row goes in a transaction of its own, never the
   * caller's. At most {@link WAKE_PER_READ} rows per call: the others come
   * back on the next reads.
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
   * Reads due rows a batch at a time, the earliest snooze first (so the
   * latest to end lands on top), and wakes them one by one. A batch where
   * nothing could be woken ends the sweep: those rows changed since they
   * were read, and reading them again would loop. `repeat: false` stops
   * after the first batch.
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
    // The announcement scope of each person and tenant, built once per
    // sweep (and only when an arrival is counted), or the read's own:
    // without it every woken row ran the predicates again (Final review A,
    // m-9). Its clock moves to each use: an end that passes mid-sweep is
    // an end.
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
   * Brings one due row back, as the reference's `unsnoozeAsNew`
   * (`src/Models/InboxNotification.php` of inertiaui/notifications): the row is
   * read again in a transaction, locked outside SQLite, and only moves if
   * it is still due with the same `snoozed_until` it was read with. A row
   * snoozed again, archived, or brought back by a concurrent wake (two page
   * loads, say) meanwhile is left alone, so it comes back, and is
   * announced, once. A failure is logged, never thrown: a read must not
   * fail because a wake did.
   *
   * A row that is gone by the time it is moved is skipped like one that
   * changed: nothing is announced and nothing is logged. So is a wake the
   * database rolled back as a deadlock: the next read brings the row back.
   *
   * While the owner is paused the row comes back quietly (stored `quiet`,
   * announced `quiet`), by the rule of a new arrival (decision 9 of Stage
   * 4), except a row of a locked category. Otherwise the row's `quiet`
   * mark is cleared, whatever it was stored with. A row does not keep whether its
   * message was critical, so a woken critical item is quiet too. The pause
   * is read before the row's transaction, on the manager's connection
   * (`pausedOf`, once per owner for a sweep).
   *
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
      // Crossing a key() re-send of the same row (see `#replaceKeyedOwn`),
      // MySQL may roll the wake back: nothing was written, and the next
      // read wakes the row. Not a failure, so not logged as one.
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

  /**
   * Whether a wake for `target` comes back quietly: the person is paused
   * and pausing is on. No query while it is off. A read that fails wakes
   * with sound and is logged (fail open, as for a new arrival).
   */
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
   * Whether the send is skipped whole, on every channel: `false` for a
   * muted thread (not a mention, critical or locked message), a `once()`
   * key already sent (a row with that key, or in the list of the keyed row
   * of the message's `key()`), and a `key()` held by a row stored with
   * `once()` alone. `withInboxRules()` asks it from a notification's
   * `shouldSend()`, so the other channels are skipped with the inbox.
   * Reads in the message's transaction when it has one.
   *
   * Preferences are not part of it: a category switched off is a choice
   * per channel, not a skip of the send. So `true` does not promise a row:
   * `store()` may still keep nothing visible for a category the target
   * switched off for the inbox (see `allows`).
   *
   * A check before the write: two sends racing can both pass it while
   * `store()` keeps only one, so the other channels may still send twice.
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
   * The reference's `threadIsMuted` (`src/Listeners/ApplyDeliveryRules.php`
   * of inertiaui/notifications): a message is skipped when it has a group,
   * muting is on, it is neither a mention, critical nor of a locked
   * category, and the target muted the group in this tenant. Only the last
   * needs a query.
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
   * `withInboxRules()` resolved for its send (its mark).
   */
  #isLocked(message: InboxMessage): boolean {
    // A message of an older copy of the package has no mark.
    if (typeof message[IS_MARKED_LOCKED] === 'function' && message[IS_MARKED_LOCKED]()) return true
    return isLockedCategory(this.config.categories, message.getCategory())
  }

  /**
   * Runs a read in a savepoint when `client` is a transaction, so a read
   * that fails (a missing table, say) does not abort the caller's
   * transaction on Postgres: the failure is then the read's alone.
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
   * category off for the `inbox` channel (`allows`). Never a critical or
   * locked message. No query while preferences are off, or when
   * `withInboxRules()` already decided for this same target (its mark on
   * the message); for any other target (a `.via()` inbox) the target's own
   * choice is read. The read runs in a savepoint of the message's
   * transaction; one that fails stores anyway and is logged (the stage's
   * "fail open": a preference must not cost a notification to an outage).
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
   * Whether `store()` stores the message quietly because its owner is not
   * to be disturbed: paused (decision 9 of Stage 4), or outside the
   * notification hours they turned on, in their zone (decision 11 of Stage
   * 6). Everything but a critical message or a locked category, mentions
   * included, with or without preferences. No query while both pausing and
   * hours are off, or for a message that is quiet, critical or locked
   * anyway; otherwise one read of the person's settings row (the zone is
   * asked only while their hours are on), or none when `holdPlan()` read it
   * for this send and person. The read runs in a savepoint of the
   * message's transaction; one that fails delivers with sound and is
   * logged (fail open: a pause must not cost a notification to an outage).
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

  /**
   * Whether the person is paused or outside their hours now. The zone is
   * asked only while their hours are on; without the time math (luxon not
   * loaded), hours do not quiet.
   */
  async #silencedNow(owner: NotifiableRef, settings: Record<string, unknown>) {
    const quiet = this.#quietOf(settings)
    if (quiet.pausedUntil !== null) return true
    if (quiet.hours === null || this.#zoneMath === null) return false
    const zone = await this.#zoneOf(owner, settings)
    return silencedAt(quiet, zone, this.#zoneMath, new Date(this.#now()))
  }

  /**
   * Moves the held items after a committed change (Task 7 of Stage 6).
   * Fails open: an error is logged with identifiers only and never fails
   * the save, pause or resume that is already saved; the items keep their
   * time, and the sender checks the pause and the hours again when they
   * come due. Without digests, nothing at all (no query).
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
   * Uses up the `once()` key of a send whose category the target switched
   * off for the inbox, without showing anything (see `store()`). The rows
   * are written as the other paths write them: an insert that ignores a
   * conflict, then the keyed row read with a lock (outside SQLite), in the
   * caller's transaction or in one of the manager's own, run again on a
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
   * Mutes a group (a thread) for the target, in its tenant: new
   * notifications of the group are no longer stored for it, except
   * mentions and critical ones. What the target already has stays.
   * Muting twice is muting once: the insert ignores the unique conflict,
   * so concurrent mutes never fail (and never abort a Postgres
   * transaction). Announced as a change of the group, with no ids.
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
   * {@link MUTES_LISTED}: for a screen of muted threads, which needs no
   * item of the group (the items may be gone, deleted or pruned). As
   * stored, like `isMuted`. Two mutes of the same second keep the order
   * they were made in.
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

  /**
   * Whether the target muted the group in its tenant, as stored: it does
   * not look at `actions.mute` (turning muting off keeps the mutes).
   */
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

  /**
   * Which of `groups` the target muted in its tenant, with one query (none
   * for an empty list), as stored like `isMuted`.
   */
  async mutedGroups(target: NotifiableRef, groups: string[]): Promise<Set<string>> {
    const unique = [...new Set(groups)].filter((group) => !isFieldTooLong(group))
    if (unique.length === 0) return new Set()
    const rows: Array<{ group_key: string }> = await this.#mutes(this.db.connection(), target)
      .whereIn('group_key', unique)
      .select('group_key')
    return new Set(rows.map((row) => row.group_key))
  }

  /**
   * The groups among `rows` the reader sees as muted, for serializing a
   * page: none while muting is off (`actions.mute`), so the mutes are kept
   * but nothing shows as muted.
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
   * category of the config with the target's choices, labels and
   * descriptions translated by `translator` (as written without one). Empty
   * lists while preferences are off, without a query.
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

  /**
   * The app's `timezoneOf` answer for the listing (final review B, I-1): it
   * outranks the zone saved, so the editor names the zone the hours run
   * in. `null` while neither digests nor hours read the settings.
   */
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
   * Saves the target's choices in its tenant and answers the table as it
   * then is. Locked or unknown categories, channels a category does not
   * offer and channels without a switch are ignored, not refused. What
   * differs from the stored value is written, and so is a value with no row
   * yet, even the default (a frequency likewise: what differs from the one
   * stored on its row),
   * upserted on the unique key, so concurrent saves of one cell keep one
   * row (the last write wins). Everything is decided and written in one
   * transaction, from a locked read on the write connection. When something changed,
   * `inbox:preferences_changed` carries just that, once it is saved. Two
   * identical saves at the same moment can both see the change and both
   * emit it, so listeners must be idempotent. The event is awaited (its
   * listeners run before the answer), but one that throws is logged
   * through the app's logger and never fails the save. While preferences
   * are off: empty lists, without a query.
   *
   * After the reference's `NotificationPreferences::update`
   * (`src/Concerns/UpdatesPreferences.php` of inertiaui/notifications).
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
   * Saves as `setPreferences` does, and answers what changed that a held
   * digest depends on (Task 7 reschedules from it). Nothing changes while
   * preferences are off.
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
    // One transaction for the person's settings, the cells and the
    // frequencies (Task 3 review m-6): all or nothing, the event only once
    // it is committed. What changed is decided from a read in it, locked
    // outside SQLite (m-1, m-2): on the write connection, after any save
    // running alongside, never a lagging replica. A deadlock (MySQL's
    // upserts and their gap locks) runs the whole transaction again.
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
    // On Postgres a locking read finds no row to lock, so two first saves
    // could each decide from the other's missing cell and write a mix that
    // neither asked for (Task 4 review M-6). Serializable isolation makes
    // one of them fail instead (40001), and it runs again on what the other
    // wrote. MySQL's locking read takes gap locks (the two deadlock and one
    // runs again), and SQLite runs one save at a time.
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
      // A zone the app's hook answers outranks the one saved (decision 5).
      timezone: savedZoneNow !== null && (await this.#hookZone(target, { log: false })) === null,
    }
    // Committed: the held items follow (Task 7), before the event, so its
    // listeners see them moved. A failure is logged and never fails the save.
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
   * The zone a save carries, in its spelling, while digests or hours are
   * on (`null` without one, or while both are off: ignored). A value that
   * is not a zone, or is a fixed offset, is refused.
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
   * The change of the hours a save carries, while they are on (`null`
   * without one, or while off: ignored): each day given checked on its
   * own; the whole week is checked once the row is locked.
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
      // Named by the request's field (Task 2 review M-5).
      const problem = hoursDayProblem(`notificationHours.days.${day}`, asked[day])
      if (problem !== null) {
        throw invalidPreferences(`notificationHours.days.${day}`, problem.replaceAll('"', ''))
      }
      days[day] = asked[day] as string[]
    }
    return { ...(given.enabled === undefined ? {} : { enabled: given.enabled }), days }
  }

  /**
   * Writes the zone and the hours on the person's row with the locked
   * read the pause uses (decision 18): the days change on the hours as
   * stored once the row is locked, so a save of Monday keeps a save of
   * Tuesday made at the same time. Answers the hours when they changed and
   * the zone when it changed (an alias of the saved zone is no change).
   * In the save's transaction (`trx`). The change is first tried on the
   * settings the save read (`stored`, locked in the same transaction): one
   * that changes nothing writes nothing, not even the person's empty row
   * (Task 3 review m-4), and a week without a range is refused there.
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
   * `channel` (mapped to its preference channel by `via`), in its tenant.
   * `true` without a query when preferences are off, the category is null,
   * not in the table or locked, no preference channel covers the channel,
   * or the category does not offer it. Otherwise off when the channel's
   * switch is off, else the choice (stored, else on, off for opt-in).
   *
   * After the reference's `enabled` and `allows`
   * (`src/Concerns/ChecksPreferences.php` of inertiaui/notifications).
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
   * `allows` for every Facteur channel the preferences cover, by channel
   * name, with at most one query. Empty while preferences are off. Reads
   * in a savepoint of `trx` when given (a send's transaction: on SQLite's
   * one-connection pool a read outside it would wait forever, and the
   * savepoint keeps a failed read from aborting it on Postgres).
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
   * `channelVerdicts()`, and which channels of the send to hold (Task 5 of
   * Stage 6), from the same one read: the owner's rows in its tenant and
   * the person's `('*', '*')` row of tenant `''` together. `withInboxRules()`
   * calls it instead of `channelVerdicts()` while digests are on; while
   * they are off it is `channelVerdicts()` and holds nothing.
   *
   * A Facteur channel is held (REF `HoldForDigest`) when it is on, a
   * channel of `digests.channels` covers it, the message is neither locked
   * nor `critical`, there is an inbox message (decision 9: `message` is
   * `null` for a class without one), and the person gets the category in a
   * digest (a frequency other than `instant`, for a category of the table
   * that offers the column) or is paused or outside their hours now. The
   * last holds every category, none or one outside the table included
   * (decision 11; Task 5 review I-1): those wait as `instant` ones do. The
   * zone is asked only when the hours are on or a held channel's digest
   * needs it. `digestAt` is the next digest (`null` for `instant`), `sendAt` it,
   * or now, moved past the pause and into the hours, in the person's zone.
   *
   * Reads in a savepoint of `trx` when given. A read that fails throws (the
   * mixin then sends every channel, as for `channelVerdicts()`); a time that
   * cannot be computed holds nothing and is logged with identifiers only.
   * For `message`, it also keeps whether the person is paused or outside
   * their hours, which `store()` then reuses for that person.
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
    // Held channels: a pause and the hours hold every category but a locked
    // one (decision 11), with no category, one outside the table or one
    // that does not offer the column too; those wait as `instant` ones do
    // (`heldFrequency()` says which frequency each follows).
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
    // The Facteur channels that wait for `unlessReadWithin()` (Task 8):
    // never for an exempt message, never the inbox or the push (the inbox
    // holds the push itself).
    const waits = exempt ? new Map<string, number>() : readDelays(message)
    const quietens = this.config.pause !== null || this.config.notificationHours !== null
    if (pending.length === 0 && (holdable.size === 0 || !quietens) && waits.size === 0) {
      return { verdicts, hold: {} }
    }
    // On the write connection (final review Minor 4): a replica behind a
    // frequency save, a pause or an hours change would mail at once.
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
      // The zone only when something depends on it: the app's hook runs
      // once, and not at all when no channel is held (Task 5 review m-8).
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
   * Holds one channel of a send (Task 5 of Stage 6): writes the item in
   * the digest table, for the owner and tenant, in a savepoint of `trx`
   * when given (the send's transaction: a rollback takes the item with
   * it, and a write that fails does not abort it on Postgres), else on the
   * manager's connection. The same send and channel held again keeps the
   * first item (an insert that ignores the unique key). Throws when the
   * write fails: `withInboxRules()` then sends the channel at once.
   */
  async hold(
    target: NotifiableRef,
    item: HeldItemInput,
    trx: TransactionClientContract | null = null
  ): Promise<void> {
    if (trx !== null) return this.#inTurn(trx, () => this.#hold(target, item, trx))
    return this.#hold(target, item, null)
  }

  /**
   * Runs `fn` once the writes queued before it on `trx` settled, whether
   * they succeeded or not (`store()` and `hold()` of one send).
   */
  // Never call `store()` or the public `hold()` from inside a turn on the
  // same transaction (a held push written from `store()`, say): it would
  // wait for its own turn forever. Call `#hold` directly there (Task 5
  // review m-7).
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
    // Outside a transaction the inbox runs alongside (no turns): it may have
    // stored the row and run its mark between the read above and the insert
    // (zero rows then), so the item would be born unmarked and a row removed
    // afterwards mailed (Stage 7 Task 4). Read again once the insert is
    // committed: a row stored later is marked by `store()` itself, since its
    // mark runs after its row and so after this insert. Accepted residue: a
    // row stored and removed (or retracted) within the milliseconds before
    // this second read is not seen by it, and its mail can still go.
    // The item is held by now: a failure here is logged, never thrown (a
    // throw would also send the channel at once), and leaves it unmarked.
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
   * Whether the send of a held item has its inbox row already (Task 5
   * review m-2): a row under the send id, or, for a `key()` or collapse
   * send, a row of that key or group listing the send among its previous
   * ids (a send older than the row it moved gave the row a fresh id). In
   * the caller's transaction when there is one (a savepoint of it), else on
   * the write connection: it decides right after `store()` wrote.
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
   * The target's preference rows in its tenant: the one query of every
   * read. While digests or hours are on (`features`), the same query also
   * reads the settings (the frequencies) and the person's row of tenant
   * `''` (the hours and the zone); off, it is the query of Stage 5.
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
   * Writes the frequencies on the categories' `(category, '*')` rows in
   * one upsert, as `#upsertPreferences` writes the choices (sorted, run
   * again on a deadlock outside a transaction). The frequency is merged
   * into the settings the row has (`stored`, read locked in the same
   * transaction), so other keys there are kept (Task 3 review m-7).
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
   * The person's zone (decision 5): what the app's `timezoneOf` answers,
   * else the zone they saved (with a frequency or their hours), else
   * `digests.timezone`, else `'UTC'`. A hook that throws, or answers
   * something that is not a zone, is logged (the owner and the error's
   * name only) and the next source is used. Read on the write connection:
   * it decides a send time, right after a save may have changed it.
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
   * What quiets the person now, from one read of their settings row: the
   * end of a running pause (`null` while pausing is off), their hours
   * while they turned them on (`null` otherwise, or while the feature is
   * off), and their zone as `timezoneOf` answers it. On `client` when
   * given (a send's transaction), else on the write connection.
   */
  async quietState(owner: NotifiableRef, client?: QueryClientContract): Promise<InboxQuietState> {
    const settings = await this.#personSettings(
      client ?? this.db.connection(undefined, { mode: 'write' }),
      owner
    )
    return { ...this.#quietOf(settings), timezone: await this.#zoneOf(owner, settings) }
  }

  /**
   * Whether the person is paused or outside their notification hours now
   * (decision 6: what quiets an announcement fetched for its arrival). No
   * query while neither feature is on. Fails open: a read that fails is
   * logged with identifiers only and answers `false`, so the alert plays.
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
   * The zone the app's `timezoneOf` answers, in its spelling; `null`
   * without a hook, for an empty answer, or (logged unless `log` is off)
   * for a hook that throws or answers something that is not a zone.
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
   * Writes the cells in one upsert on the unique key, in a fixed order so
   * two saves never take their row locks crosswise. MySQL may still roll
   * one back as a deadlock (its insert takes gap locks on the unique
   * index): the statement runs again, up to {@link RELOOKUP_ATTEMPTS} times.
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
   * Pauses notifications for the person `target` names until `until`: new
   * inbox arrivals are still stored and counted, but arrive quietly (no
   * toast, sound or desktop alert), except critical messages and locked
   * categories. The pause holds in every tenant of the owner (it is saved
   * on its `('*', '*')` row of tenant `''`, in `settings.paused_until`, ISO
   * in UTC; the other settings are kept). Other channels (mail) still go
   * out until Stage 6. Saved even while `pause` is off in the config, and
   * ignored until it is on.
   *
   * Pausing again moves the end. When the end changed, `inbox:paused`
   * carries it once the write is committed (awaited; a listener that
   * throws is logged and never fails the pause), and the other tabs of the
   * owner in `target`'s tenant are told with `changed { action: 'pause' }`,
   * whose counts carry `pausedUntil`. Tabs in another tenant see it on
   * their next read.
   *
   * Throws `E_INBOX_INVALID_PAUSE`, saving nothing, for an end that is not
   * a date, not in the future, or more than {@link MAX_PAUSE_DAYS} days
   * ahead. After the reference's `NotificationPreferences::pause`
   * (`src/Concerns/PausesNotifications.php` of inertiaui/notifications).
   *
   * @param exceptUid @internal The realtime id of the tab that asked (the
   *   route's header), left out of the announcement. Not part of the API.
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
   * Ends the pause of the person `target` names, in every tenant. `true`
   * when a pause was running; then `inbox:resumed` is emitted once the
   * write is committed and the other tabs are told, as for `pause()`. A
   * resume without a running pause (none, or one whose end has come)
   * emits and announces nothing. Saved even while `pause` is off.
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
   * When the pause of the person `target` names ends; `null` when not
   * paused, when the end has come (no job ends a pause), and while `pause`
   * is off in the config (without a query).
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
   * Rewrites the settings of the owner's `('*', '*')` row (tenant `''`)
   * with `change`, which gets the stored settings and answers the new ones,
   * or `null` to leave them. The row is read locked (outside SQLite) and
   * the JSON is merged in JS, never with a JSON function of the database.
   * Without the row, it is first inserted when `create` (an insert that
   * ignores a conflict, so two first writes keep one row); otherwise
   * nothing is written. Looked for without a lock first: a locking read
   * that finds nothing takes a gap lock on MySQL, and two first writes
   * would deadlock on their inserts. A deadlock still rolls back one
   * transaction now and then (MySQL), which is run again. Answers the
   * settings as they were, or `null` when there was no row and none was
   * made.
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
   * Emits an event of the package once its write is committed. Awaited,
   * but a listener that throws is logged through the app's logger and
   * never fails the write that is already saved.
   */
  async #emit<Name extends 'inbox:paused' | 'inbox:resumed'>(name: Name, event: EventsList[Name]) {
    try {
      await this.emitter.emit(name, event)
    } catch (error) {
      this.logger?.error({ err: error }, `adonis-inertia-notifications: an ${name} listener failed`)
    }
  }

  /**
   * One page of items, newest first. Ids are UUID v7 and so ordered by time,
   * which makes the last id of a page a stable cursor: items that arrive
   * while the user scrolls never shift the next page.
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
   * One page of the notification center (Stage 7): `list()`, merged with
   * the announcements `target` sees, newest first. Both are read the same
   * way, after the same cursor and with the same filter, `perPage + 1` of
   * each, and merged by id: an announcement's id is a v7 minted from the
   * clock when it was published, so one cursor (the last id of the page)
   * serves both tables. Adapted from the reference's
   * `IncludesAnnouncements::withAnnouncements`, forward only.
   *
   * `scope` is the read's (`inbox.announcements.scopeFor()`), built here
   * when not given; with `null` (announcements off, or none live for the
   * tenant) it is `list()`, query for query.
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
    // Without snoozing there is no Snoozed list; the reference falls back too.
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
   * The list's filter on the announcements, as `#listRows` writes it on
   * the notifications: the state columns have no namesake in the
   * announcements table, so the same unqualified fragments serve (the
   * snooze condition, a tab's). The time is the scope's, the read's.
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

  /**
   * The ids on top of the center, newest first, at most `limit`: the
   * notifications and the announcements in the inbox (not archived, not
   * snoozed past now). What the shared prop sends as `latestIds`.
   */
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
   * (`findByAnyId`, by a previous id too), else an announcement it sees
   * (`inbox.announcements.findVisible`). `null` for anything else, an
   * announcement outside its audience or tenant, expired or removed by it
   * included (decision 20: not told apart from one that does not exist).
   */
  async findEntry(
    target: NotifiableRef,
    id: string,
    scope?: AnnouncementScope | null
  ): Promise<InboxEntry | null> {
    // The exact id, then an announcement, then the previous ids (a scan
    // of the newest rows): an announcement id is never a previous id, so
    // "a notification first" holds without paying the scan for it.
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
   * Like `find`, but also by an id the row had before it moved to the top
   * under a new one (a link in an email, a push, an old tab). Previous ids
   * live in the `collapsed` JSON column, which is read in JS over the
   * owner's {@link PREVIOUS_ID_SCAN} most recent rows: JSON SQL differs per
   * database, and a row that moved to the top is among the newest anyway.
   *
   * `anyTenant` looks in every tenant of the owner (by type and id only;
   * the `open` route, decision 10 of Stage 5): the row answered carries its
   * own `tenantId`, and writes about it go through that tenant.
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
   * The entries of a list as the wire's items, in the reader's locale:
   * the mutes of the notifications' threads read at once (one query, only
   * with a thread among them), and each item saying whether it is an
   * announcement while announcements are on.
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
   * Finds the row each held item belongs to (decision 4 of Stage 6), by
   * the send id the item kept with its `key()` and its collapse `group`
   * (`null` unless the message collapsed). Every link gets an answer:
   *
   * 1. one query for the send ids that are a row's current id (`current`);
   * 2. only if some are left, the owner's {@link PREVIOUS_ID_SCAN} newest
   *    rows read for their previous ids (`collapsed.ids`), then the rows
   *    that match;
   * 3. only if some are still left with a key or group, one query for the
   *    live rows of those keys and collapse groups newer than the send. A
   *    row there answers when it lists the send among its previous ids
   *    (past the scan), or when it lists {@link PREVIOUS_IDS} of them, all
   *    newer than the send: more moves than it keeps pushed the send out.
   *    Of a group's windows, the oldest that fits. A row with fewer ids
   *    that does not list it is another send's (the item's row was deleted
   *    or retracted and the key or group used again): gone.
   *
   * Everything else is `gone`. Scoped to the owner and tenant of `target`.
   * Reads through `client` (the sender's transaction) or else the write
   * connection, as it decides right after writes. A held item whose inbox
   * was switched off (`in_inbox = false`) has no row and is never asked.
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
   * silently left out, and so are items already in the requested state: the
   * returned ids are the ones that actually changed.
   *
   * An id of an announcement the person sees changes their own state of
   * it (decision 8; `delete` removes it from their center only); one they
   * do not see (another audience or tenant, expired, a category switched
   * off, withdrawn) is left out like another person's notification.
   * `scope` is the read's (`inbox.announcements.scopeFor()`), built here
   * when not given.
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
   * Snoozes the given items until `until` (cut to the second, the precision
   * every database keeps): they leave the inbox and its counts, and come
   * back as new once the time has come (`wake`). Archived items are left
   * out; a snoozed one gets the new time. Returns the ids that changed.
   * A time more than {@link MAX_SNOOZE_DAYS} days ahead throws a
   * `RangeError`, as the route refuses it.
   */
  async snooze(
    target: NotifiableRef,
    ids: string[],
    until: Date,
    exceptUid?: string,
    scope?: AnnouncementScope | null
  ): Promise<string[]> {
    if (Number.isNaN(until.getTime())) throw new TypeError('snooze: `until` is not a valid date')
    // The route's rule: a time gone by is refused, within the clock skew it allows.
    // The manager's clock (`testing.setClock`), as the pause's (Task 7 review I-1).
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
   * Ends the snooze of the given items now: they are back in the inbox in
   * their place, as they were (read stays read). Returns the ids that changed.
   * An announcement's snooze that already ended is not ended again.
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

  /**
   * Narrows a query (already scoped to the notifiable and tenant) to a
   * configured tab. The routes validate the key first; a direct call with a
   * stale key is a bug in the caller, not an empty tab.
   */
  #whereTab(query: InboxQuery, key: string) {
    const tab = this.config.tabs.find((candidate) => candidate.key === key)
    if (!tab) throw new E_INBOX_UNKNOWN_TAB([key])
    const { sql, bindings } = tabCondition(query.client, tab)
    query.whereRaw(`(${sql})`, bindings as any[])
  }

  /**
   * "Mark all" for the visible (not archived) list. `before` is the newest id
   * the client had loaded, so items that arrived after it are left alone.
   * `tab` and `category` narrow it like the list; `onlyRead` (archive only)
   * leaves the unread items where they are.
   * Returns the ids that changed, like `mark()`, so the HTTP response can
   * carry the same change the other tabs receive.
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
      // "Archive read" (the reference's `archiveAll({ onlyRead })`): what
      // the user already dealt with goes, the unread stay in the way.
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
   * Records the outcome of an actionable item. A completed item is also
   * read, since the user clearly dealt with it.
   *
   * The row is written locked, under the id it has at that moment: by key,
   * an item that moved to the top meanwhile (a snooze that woke, a `key()`
   * replacement) is completed under its new id, which is the one announced.
   * By id, an id the item no longer has is not found: `false`.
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
   * Rewrites the content of a keyed item in place, for things like progress
   * or a changed status. Read, seen and archived are kept: an edit is not a
   * new notification (use `key()` on a new send for that).
   *
   * The row is read and written locked, so a function sees the data it
   * replaces. An item that moved to the top meanwhile (a snooze that woke)
   * is edited under its new id, which is the one announced; a function may
   * then be called again, with that row's data.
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
   * Removes a keyed item, for notifications that stopped being true (an
   * invite that was revoked, a task someone else already did). Under the id
   * it has when it is deleted, which is the one announced (see `complete`).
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

  /**
   * Removes the result of an item, after the reference's `revertResult`
   * (`src/Concerns/ChangesNotifications.php` of inertiaui/notifications):
   * it shows its actions again. Read and seen stay as they are. Announced
   * as an `update` (its content changed, so other tabs fetch it again).
   * `false` when the target has no such item, or it has no result. Written
   * locked, under the id the row has then (see `complete`).
   */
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
   * Runs `write` on the target's row named by `ref` (and narrowed by
   * `narrow`), in a transaction of its own with the row locked (outside
   * SQLite), and returns what it returned; `null` when there is no such row.
   *
   * The row is looked up without a lock, then locked by its primary key:
   * the order a wake and `#bump` take their locks in, so the two never wait
   * on each other crosswise (on MySQL a lock taken through the key's index
   * first could deadlock against a wake that moves the row). A row that
   * moved to the top under a new id between the lookup and the lock is not
   * found by id: by key it is looked up again (each attempt sees the latest
   * committed state, the lookup running outside the transaction), up to
   * {@link RELOOKUP_ATTEMPTS} times; by id the item no longer has that id,
   * and `null` says nothing was done. `write` returns {@link MOVED} when its
   * write hit no row, which counts as a lost attempt too. A deadlock rolls
   * back the attempt and runs it again; one on the last attempt is thrown.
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
   * `update()` for **every owner and tenant**: "All" is every recipient of
   * the key, unlike `markAll`, which is one owner's whole list.
   *
   * Rewrites in place every row whose `unique_key` is `key` (stored with
   * `key()` or `once()`), whoever it belongs to, such as the build status
   * each member of a team got.
   * Like `update()` it keeps read, seen, archived, the id and the position;
   * the message's type, category and group replace the row's when it has
   * them. A function builds the message for each row (its owner is
   * `row.notifiableType`, `row.notifiableId`, `row.tenantId`).
   *
   * Cross-owner on purpose: it never looks at a request's notifiable or
   * tenant, so call it only with a key that means the same thing for
   * everyone who has it. Runs {@link BY_KEY_BATCH} rows at a time, each
   * batch in a transaction of its own, and announces an `update` to each
   * owner with that owner's counts. Throws `E_INBOX_FIELD_TOO_LONG` for a
   * type, category or group over 255 characters: for a message before
   * anything is written; for a function, when it returns one (its batch is
   * rolled back). Returns how many rows changed.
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

  /**
   * `retract()` for **every owner and tenant**: "All" is every recipient of
   * the key, unlike `markAll`, which is one owner's whole list.
   *
   * Deletes every row whose `unique_key` is `key`, whoever it belongs to
   * (an invite revoked for all, a task someone already did). Cross-owner on purpose, by batches,
   * announced per owner, like `updateAll`. Returns how many rows went.
   */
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
   * `complete({ key })` for **every owner and tenant**: "All" is every
   * recipient of the key, unlike `markAll`, which is one owner's whole list.
   *
   * Records the same result on every row whose `unique_key` is `key` (the
   * request each admin got, approved by one of them), and marks it read
   * and seen.
   * Cross-owner on purpose, by batches, announced per owner, like
   * `updateAll`. Returns how many rows changed.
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
   * `revertResult({ key })` for **every owner and tenant**: "All" is every
   * recipient of the key, unlike `markAll`, which is one owner's whole list.
   *
   * Removes the result of every row whose `unique_key` is `key` and has
   * one. Read and seen stay. Cross-owner on purpose, by batches, announced per owner as
   * an `update`, like `updateAll`. Returns how many rows changed.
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
   * The one cross-owner read by key, for the four `*All` methods above and
   * nothing else: the rows of every owner and tenant with
   * `unique_key = key`, by {@link BY_KEY_BATCH} in id order, as
   * `unique_key = ? AND id > ? ORDER BY id`, which walks the
   * `inbox_notifications_key` index (`unique_key, id`) instead of the whole
   * table (a keyset, so rows are never skipped as others are deleted).
   * `act` writes a batch in a transaction and returns the rows it changed,
   * as locked and written (`#lockByKey`: under the id each has then); each
   * is then announced to its own owner, after the commit, with that owner's
   * counts. A key is held by one row per owner and tenant (the unique
   * index), so one announcement per owner.
   *
   * A row that moved to the top during the walk has a new id, which sorts
   * after every id read so far: the walk would meet it again. Its owner is
   * remembered once written, and a row of an owner already written is
   * left out, so no row is written or counted twice. A deadlock (MySQL)
   * rolls back the batch, which runs again.
   *
   * Memory: the owners written are held in a `Set` for the whole walk, one
   * short string per recipient, about 100 bytes each on V8 (measured: some
   * 100 MB for a million recipients). Fine for a team or a tenant's
   * members; a key held by millions of rows wants its own job that walks
   * them in slices.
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
   * transaction, as it is now: by the id it was read with, or, when it
   * moved to the top under a new id since, by its owner and key again (an
   * unlocked lookup, then the lock by primary key, as `#onLockedRow` does).
   * `null` when the owner no longer has the key, or the row moved again.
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
      // On a connection of its own, as `#onLockedRow` does: inside the
      // batch's transaction a plain read on MySQL (REPEATABLE READ) sees the
      // snapshot of the batch's first one, where a row that moved since is
      // still under its old id, which would lock nothing. SQLite runs the
      // app on one connection, held by this transaction, and every write
      // there is serialized: the transaction itself sees the latest state.
      const reader = isSqlite(trx) ? trx : this.db.connection()
      const moved = await inboxQuery(owner, reader).where('unique_key', key).select('id').first()
      row = moved ? await locked(moved.id) : null
    }
    if (row) await this.#afterLock?.(row.id)
    return row
  }

  /**
   * A row locked by `#lockByKey`, to write in its batch: by its id and
   * owner, and only while it still has the key.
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

  /**
   * Plugs in how the tenant of a request is found. The package does not know
   * the app's tenancy model, so without a resolver every item is tenantless.
   */
  resolveContextUsing(resolver: TenantResolver): void {
    this.#tenantResolver = resolver
  }

  /**
   * Plugs in how the notifiable of a request is found. Without it, the
   * reading side (routes, shared prop, `page()`) uses the default auth user
   * with the configured `notifiableType`, which only fits apps whose inbox
   * routes sit behind a guard for that kind of notifiable.
   */
  resolveNotifiableUsing(resolver: NotifiableResolver | null): void {
    this.#notifiableResolver = resolver
  }

  /**
   * Whether a custom resolver decides the notifiable. The shared prop uses
   * it to skip any work for guests only when the default (auth.user) rule
   * applies.
   *
   * @internal
   */
  hasNotifiableResolver(): boolean {
    return this.#notifiableResolver !== null
  }

  /**
   * The notifiable behind a request, or `null` when nobody is logged in
   * (an error page rendered before auth ran, for example).
   */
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
   * Props for a full notifications page, for `inertia.render()`. The list is
   * an infinite-scroll prop fed by the same cursor as the JSON route: the
   * client asks for the next page with `?cursor=<last id>`, and `per_page`
   * works the same way too.
   *
   * `filter`, `tab` and `category` come from `?filter=`, `?tab=` and
   * `?category=` (the links of the page's tabs and chips) unless given as
   * options, which win; `?filter=archived` without archiving lists every
   * item. The `perPage` option sets the size of the first page in place of
   * the config's (`?per_page=` still wins, `maxPerPage` still caps). Besides the scroll prop, the props echo the scope and carry
   * `nextCursor` and the inbox's `revision`, so `<NotificationList
   * initial={props}>` takes them as they are. Each
   * query field is checked on its own: a bad one (a stale link) is ignored
   * without dropping the others. A `tab` option that is not a configured
   * tab throws `E_INBOX_UNKNOWN_TAB`, and a `category` option outside the
   * configured categories (when any are) throws `E_INBOX_UNKNOWN_CATEGORY`:
   * those come from the app's code, not from the user.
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
    // The scope of the url by the browser's own rule (`resolveScope`): a
    // tab, archive or category the app does not offer falls back exactly as
    // the list page does, so the rows rendered here are the ones it shows.
    const fromUrl = resolveScope(
      {
        tabs: this.config.tabs.map((t) => t.key),
        categories,
        archive: this.config.actions.archive,
        snooze: this.config.actions.snooze,
      },
      qs
    )
    // Options win over the query string, as the reference's page does.
    const tab = opts.tab ?? fromUrl.tab ?? undefined
    const category = opts.category ?? fromUrl.category ?? undefined
    const filter = opts.filter ?? fromUrl.filter
    // A read entry point: one counts read, which also tells whether any
    // snooze already ended (then it is woken and the counts read again), so
    // the rows below already have it back on top. Without the pause, which
    // the page does not send. The arrival marks come before the rows: what
    // arrives between the two reads is newer than the marks the rows are
    // credited with, so the client reloads for it instead of missing it (the
    // shared prop is read later).
    //
    // The announcements' scope first, once for the whole page (decision
    // 19): the marks, the revision and the rows read the same audiences.
    const scope = await this.announcements.scopeFor(target)
    const { latest, visible } = await this.#read(target, true, false, scope)
    // The revision before the rows too, for the same reason: a read or an
    // archive made elsewhere in between leaves the page with the older
    // revision, so the client reloads its rows once instead of keeping rows
    // that lack the change (the shared prop, read later, carries the newer).
    const revision = await this.revision(target, scope)
    const { entries, nextCursor } = await this.listEntries(
      target,
      { filter, tab, category, cursor, perPage },
      scope
    )
    const translator = translatorOf(ctx)
    const items = await this.serializeEntries(target, entries, translator)

    // `scroll()` derives the cursor on its own only from a transformer
    // paginator with offset metadata, which a cursor page is not. So the value is a plain `{ data }`
    // and the provider reports our cursor, under the same query string name
    // the list route reads.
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
   * The inbox's revision, opaque to clients, who only compare it with the
   * one they hold. The newest `updated_at` moves on inserts and updates
   * (archived rows count: archiving changes the list a client holds), the
   * row count on deletes, which leave no `updated_at` behind, and the counts
   * of read, archived and snoozed rows on a read, an archive or a snooze
   * (and their undoing) made in the same second as the newest write:
   * timestamps have second precision on SQLite and MySQL. One statement,
   * with no clock in it, so two reads of an inbox nobody changed agree.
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
    // The announcements the person sees (archived and snoozed included, as
    // the notifications' rows): an edit moves `updated_at`, the person's
    // state `state_changed_at`, and a publication, a withdrawal, an end, an
    // audience joined or left move the count. One statement with the
    // notifications', so both come from one snapshot.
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
          // The two ends: an announcement ending while an older one comes
          // into the audience leaves the counts and stamps as they were.
          // The configured table name is quoted by knex (`??`), as in every
          // other statement (Final review A, m-7).
          client.raw('MIN(??) AS lowest', [`${this.config.announcementsTable}.id`]),
          client.raw('MAX(??) AS highest', [`${this.config.announcementsTable}.id`])
        )
    )
    const own = rows.find((row) => Number(row.side) === 0)
    const theirs = rows.find((row) => Number(row.side) === 1)
    return revisionOf(client, own, theirs ?? null)
  }

  /**
   * The cursor and the page size, by the list route's rules, but a bad field (a stale or hand-edited
   * link) is dropped instead of failing the page: a validation error on a
   * GET page would only redirect back to itself. Each field is validated
   * alone, so a bad `per_page` never costs the page its `tab`.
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
   * Narrows a query to the items the action would actually change, so the
   * caller (and the other tabs) only hear about real changes.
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
   * Selects the ids first and then writes by id, inside the same
   * transaction, and reports the ids selected. The SELECT takes no lock (a
   * lock taken through the list's indexes could deadlock against a wake on
   * MySQL), so a row that moves to the top under a new id between the two
   * (a wake, a `key()` replacement, a collapse) is not written and is still
   * reported, under its old id. Its own arrival, which `replaces` that id,
   * tells the client where the row went and what state it is in.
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
   * `narrow` keeps and `action` would change, written into the person's
   * state (`applyAnnouncementState`). Nothing without a scope.
   *
   * The ids are then read again from the announcements table, locked
   * (key share on Postgres, shared on MySQL): one withdrawn meanwhile is left out
   * (never a foreign key error, never a state row without its
   * announcement), and a withdrawal that comes now (which locks the row
   * first) waits for this write, then removes its state with the rest.
   * SQLite runs one writer at a time.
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
      // By id, the order prune and withdraw lock in (Final review A, m-6).
      const lock = trx
        .from(table)
        .whereIn('id', found.slice(i, i + CHUNK))
        .select('id')
        .orderBy('id', 'asc')
      // Postgres: FOR KEY SHARE, the foreign key's own lock: it holds off a
      // withdrawal's DELETE, not an `update()` (Task 3 review m-3). MySQL
      // has no such lock: a shared one there.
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
   * The announcement scope of a read: built here when not given (on
   * `client` when given; for an `action`, as `scopeForAction()` builds
   * it), `null` stays `null`, and a scope built for
   * someone else or another tenant reads as `null`: no announcement
   * visible (Task 2 review m-7, fail closed).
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
    // In a caller's transaction (the counts of an arrival in a nested one)
    // the scope reads in a savepoint, as the pause does: a read that fails
    // (the announcements table not migrated yet) must not abort the app's
    // transaction on Postgres. Off, nothing is read and no savepoint taken.
    // A scope `given` (a sweep's) is used with the clock of now.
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
   * manager reads: it drives the wake and never reaches the wire).
   * `pause: false` leaves the pause out (and unread) even while pausing is on.
   */
  async #summary(
    client: QueryClientContract,
    target: NotifiableRef,
    pause = true,
    scope: AnnouncementScope | null = null
  ): Promise<{ counts: InboxCounts; due: number }> {
    // Taken before the queries: the counts then describe the inbox at that
    // moment or later, never earlier, which is what lets the client order
    // them by this stamp.
    const at = this.#now()
    const stamp = sqlDateTime(client, new Date(at))
    const { categories, tabs } = this.config
    const categoryKeys = Object.keys(categories)

    // One statement, so every number comes from the same snapshot: the
    // per-category and per-tab counts are extra sums over the same rows,
    // never a query each, and so are the snooze ones. Their aliases are
    // positional (c0, t0...), so no config key is ever written into the
    // SQL. Archived rows are out (WHERE); snoozed ones only count in `due`
    // and `wake_at`, so each sum repeats the "active" condition.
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
        // Only with announcements in the read: the column of their earliest
        // end (epoch milliseconds), which a notification never has (a typed
        // NULL, a number as theirs, not a bare one).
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
    // Only when a snooze is running: the client sets one timer for it and
    // refreshes, which brings the item back (the wake runs on that read).
    // It is the earliest snooze, due or not: while snoozes that already
    // ended wait to be brought back (a read wakes at most WAKE_PER_READ
    // rows; a write never wakes), it is a past instant, so the client reads
    // again; one that stays the same (a row that cannot be woken) makes it
    // back off, which a changing "now" would not.
    const due = num(row?.due)
    const wakeAt = parseSqlDateTime(client, row?.wake_at)
    if (wakeAt) counts.wakeAt = wakeAt.toISOString()
    // Only while a visible announcement has an end: the client sets one
    // timer for it, as for `wakeAt`. The exact instant the expiry condition
    // compares with (epoch milliseconds on every database).
    const nextExpiry = instantOf(row?.next_expiry)
    if (nextExpiry) counts.nextExpiry = nextExpiry.toISOString()
    // Left out when not configured, so an app without them sends the same
    // counts as before.
    if (categoryKeys.length > 0) {
      counts.categories = Object.fromEntries(
        categoryKeys.map((key, i) => [key, num(row?.[`c${i}`])])
      )
    }
    if (tabs.length > 0) {
      counts.tabs = Object.fromEntries(tabs.map((tab, i) => [tab.key, num(row?.[`t${i}`])]))
    }
    // Only while pausing is on: one small query more, on the settings row,
    // after the stamp, so "the newest `at` wins" orders a pause like any
    // change. Without it the field is left out, and nothing is read.
    // In a caller's transaction (the counts of an arrival in a nested one)
    // it runs in a savepoint: a read that fails (a missing table) must not
    // abort the app's transaction on Postgres. Without one, no savepoint.
    if (this.config.pause && pause) {
      const until = await this.#inSavepoint(client, (c) => this.#readPause(c, target, at))
      counts.pausedUntil = until ? until.toISOString() : null
    }
    return { counts, due }
  }

  /**
   * The announcements' row of the counts (Stage 7): the same columns as the
   * notifications', in the same order (a `UNION ALL` takes them by
   * position), over the announcements `target` sees. Archived ones stay in
   * the rows (each sum leaves them out) so `next_expiry` sees every end,
   * the Archived list's too (decision 4). `due` is always 0: an
   * announcement's snooze ends in place, with nothing to wake; `wake_at`
   * is the next end still to come, so an ended one never holds the
   * client's timer in the past. Adapted from the reference's
   * `SummarizesInbox::summaryRows` and
   * `IncludesAnnouncements::announcementSummaryQueries`.
   */
  #announcementSums(
    client: QueryClientContract,
    target: NotifiableRef,
    scope: AnnouncementScope,
    sums: (active: SqlCondition) => { head: unknown[]; tail: unknown[] }
  ) {
    // The scope's time, as the list of the same read and the expiry (Task 2
    // review m-6): one clock for the announcements' side of the statement.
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
   * The event only leaves after commit: a rolled back notification must
   * never reach the browser. Its counts are read after the commit too.
   * Read inside the transaction, they would carry a stamp from before it
   * committed and miss what others committed meanwhile; the browser trusts
   * the later stamp, so any reading taken in between would hide the arrival.
   *
   * A nested transaction is the exception: its hook runs when the savepoint
   * is released, with the outer transaction still open, and only that
   * transaction sees the row. Its counts are read inside it.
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
   * write was committed and only when something changed: some ids, or a
   * group.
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
   * Realtime is best effort: the data is already saved, so a transport that
   * is down is logged and must never fail the send or the operation.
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
    // With announcements on, a database error loses its statement and
    // bindings, the stored audiences among them (Final review A, m-13);
    // any other error is logged whole (Final re-review I-3).
    this.logger?.error(
      { err: loggableError(error, this.config.announcements !== null) },
      'adonis-inertia-notifications: failed to broadcast'
    )
  }
}

/**
 * The two rows of the counts with announcements, as one: the sums added,
 * the newest `latest`, the earliest `wake_at` and `next_expiry` (as
 * `Date`s, which `parseSqlDateTime` takes as they are).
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
 * counts after a `~` (kept apart, so a change on one side never cancels
 * one on the other). `null` only when neither has a row.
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
  // None seen: the Stage 6 string, whether or not announcements for others
  // are live (they must not move it, nor tell that they exist).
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
 * The Facteur channels of `message` that wait for `unlessReadWithin()`
 * and their minutes: neither the inbox nor the push, which waits on its
 * own (`#pushWait`). None for `null`, or a message of an older copy of
 * the package.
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

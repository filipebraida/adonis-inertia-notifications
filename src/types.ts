import type { RouteGroup } from '@adonisjs/core/http'

import type { InboxRoutesOptions } from './http/routes.js'
import type { InboxDigestNotification } from './digests/inbox_digest_notification.js'
import type { InboxManager } from './inbox/inbox_manager.js'
import type { ToastQueue } from './toast/toast_queue.js'
import type {
  AnnouncementMessage,
  InboxChange,
  InboxCounts,
  InboxDigestFrequency,
  InboxNotificationHours,
  InboxWeekday,
} from './wire.js'

/**
 * The wire types live in their own augmentation-free module so the browser
 * can import them alone; they are re-exported here for server code.
 */
export type * from './wire.js'

/** A scalar a tab compares a `meta` value with, by type and value. */
export type InboxMetaValue = string | number | boolean

export interface InboxCategoryConfig {
  /** Shown on the chip and in the panel; a translation key or a literal. */
  label: string
  /** Shown under the label on the preferences screen; a translation key or a literal. */
  description?: string
  /**
   * The preference channels (keys of `preferences.channels`) a user can
   * turn this category on or off for. Defaults to every configured one.
   */
  channels?: string[]
  /** The group (a key of `preferences.groups`) the category is listed under. */
  group?: string
  /** Always sent and never shown as a choice: account and security notices. */
  locked?: boolean
  /**
   * Off until the user turns it on. A locked category is never opt-in.
   * Ignored, like `description`, while the config has no `preferences`.
   */
  optIn?: boolean
  /**
   * Its messages on a digest channel (`digests.channels`) can wait for a
   * digest: the user picks how often. Needs `digests`, a category that is
   * not locked and offers a digest channel; ignored without `digests`.
   */
  digest?: boolean
}

/** A column of switches on the preferences screen. */
export interface InboxPreferenceChannelConfig {
  /** A translation key or a literal; defaults to the channel's key. */
  label?: string
  /**
   * The Facteur channels this switch covers; defaults to `[key]`. While
   * `push` is configured, `'push'` names web push here too.
   */
  via?: string[]
  /** Whether the user can turn the whole channel off at once. Defaults to true. */
  globalSwitch?: boolean
}

/** A heading the preferences screen lists categories under. */
export interface InboxPreferenceGroupConfig {
  /** A translation key or a literal. */
  label: string
  description?: string
}

/**
 * Lets users choose, per category, which channels reach them. The
 * categories themselves (and their `channels`, `group`, `locked`, `optIn`)
 * are the entries of `categories`.
 */
export interface InboxPreferencesConfig {
  /** The columns of the table, by key, in display order. */
  channels: Record<string, InboxPreferenceChannelConfig>
  /** The headings, by key, in display order. */
  groups?: Record<string, InboxPreferenceGroupConfig>
}

/** A pause preset: minutes from now, or 8:00 tomorrow in the browser's time. */
export type InboxPausePreset = number | 'tomorrow'

export interface InboxPauseConfig {
  /**
   * The choices of the pause menu, in order: whole minutes (at most 366
   * days) or `'tomorrow'`. Defaults to `[30, 60, 120, 'tomorrow']`.
   */
  presets?: InboxPausePreset[]
}

/**
 * A chip of the category filter: a category by its key, optionally with a
 * label of its own (a translation key or a literal) in place of the
 * configured category's.
 */
export interface InboxCategoryFilterEntry {
  key: string
  label?: string
}

export interface InboxTabConfig {
  /** Sent back as `?tab=<key>`; letters first, then letters, digits, `-` and `_`. */
  key: string
  /** A translation key or a literal. */
  label: string
  /** Items of this category, or of any of these. */
  category?: string | string[]
  /**
   * Items whose `.with()` meta has each of these values. Keys are letters,
   * digits and `_`; values must match in type too (`3` is not `'3'`).
   */
  meta?: Record<string, InboxMetaValue>
}

export interface InboxConfig {
  /**
   * The table of notifications. Defaults to `inbox_notifications`. The
   * published migrations create that name: for another one, edit them
   * (the create and the lifecycle one) before running them.
   */
  table?: string
  notifiableType?: string
  routePrefix?: string
  sharedProp?: string
  flashKey?: string
  perPage?: number
  maxPerPage?: number
  pruneAfterDays?: number
  actions?: {
    unread?: boolean
    archive?: boolean
    delete?: boolean
    complete?: boolean
    /**
     * Snoozing and the Snoozed tab. Turned off, snoozes already made still
     * end on time. Defaults to true.
     */
    snooze?: boolean
    /**
     * Muting a group (a thread). Turned off, the stored mutes stay but are
     * neither applied nor shown. Defaults to true.
     */
    mute?: boolean
  }
  /**
   * `'auto'` plugs in the Transmit broadcaster when @adonisjs/transmit is
   * installed and registered; `false` keeps the inbox offline even then.
   */
  realtime?: 'auto' | false
  /**
   * Toast titles, descriptions and action texts (and the inbox's) go through
   * `ctx.i18n` when the app has it, so a translation key can stand for the
   * text. `false` sends them as written, only filling the `{placeholders}`:
   * for apps whose literal texts could clash with a key. Defaults to true.
   */
  translate?: boolean
  /**
   * The categories the inbox knows, by the key given to `.category()`, in
   * display order. Each gets an unread count in the counts and the shared
   * prop, and `?category=` only accepts these keys once any is set.
   */
  categories?: Record<string, InboxCategoryConfig>
  /**
   * The category chips of the panel and the list page: `true` for every
   * configured category, or a chosen subset in display order, each a key
   * or `{ key, label? }` (without a label, the configured category's; a key
   * that is not a configured category needs one, and is only allowed while
   * no categories are configured). Defaults to false: no chips.
   */
  categoryFilter?: boolean | Array<string | InboxCategoryFilterEntry>
  /**
   * Extra tabs after the built-in filters: the items of a category, with
   * given meta values, or both. Archived items are left out, like "all".
   */
  tabs?: InboxTabConfig[]
  /** Let users select items to change them together (`/batch`). Defaults to true. */
  selectable?: boolean
  /**
   * The table of muted groups. Defaults to `inbox_mutes`. The published
   * migrations create that name: for another one, edit them before
   * running them.
   */
  mutesTable?: string
  /**
   * The table of the preferences and the pause. Defaults to
   * `inbox_preferences`. The published migrations create that name: for
   * another one, edit them before running them.
   */
  preferencesTable?: string
  /**
   * At most `limit` notifications of a category reach a notifiable every
   * `seconds`; the rest are stored as throttled and arrive quietly (counted
   * and listed, no toast). Keys are category keys (configured ones, once
   * any is configured). Needs `@adonisjs/limiter`.
   */
  throttle?: Record<string, InboxThrottleConfig>
  /**
   * The `@adonisjs/limiter` store the throttle counts in; its default store
   * when left out or `null`.
   */
  throttleStore?: string | null
  /**
   * Per category and channel choices for each user. Off (no reads, no
   * routes answering) until at least one channel is configured and a
   * category offers one.
   */
  preferences?: InboxPreferencesConfig
  /**
   * Lets users pause notifications for a while: new items arrive quietly.
   * Off by default; `{}` turns it on with the default presets.
   */
  pause?: false | InboxPauseConfig
  /**
   * Web push: a notification on the user's devices with the app closed.
   * Off (no table read, routes answering 404, no `push` in the shared
   * prop) until configured.
   */
  push?: InboxPushConfig
  /**
   * The language a person's texts are written in: a locale (`'pt'`,
   * `'pt-BR'`) or `undefined` (or `null`) for the app's default locale.
   * Asked once per pushed notification, only when the person has a device
   * (with push off, never), on the direct path and on `deliver(job)`. A
   * hook that throws or rejects is logged with the owner and the default
   * locale is used. With `@adonisjs/i18n`, a locale the app does not
   * support falls back as `i18n.getSupportedLocaleFor()` says. Without it,
   * the default locale. `push.localeOf` is an alias of it.
   */
  localeOf?: (owner: {
    type: string
    id: string
  }) => string | null | undefined | Promise<string | null | undefined>
  /**
   * Who `node ace inbox:send` sends to, from what was typed: an id, an
   * email, whatever the app looks people up by. Answers the notifiable
   * (the user model Facteur sends to), or `null` when there is none.
   * Only that command uses it.
   */
  findNotifiable?: (search: string) => unknown | null | Promise<unknown | null>
  /**
   * The table of the push subscriptions (a person's devices). Defaults to
   * `inbox_push_subscriptions`. The published migrations create that name:
   * for another one, edit them before running them.
   */
  pushTable?: string
  /**
   * The table of the messages held for a digest or a later send. Defaults
   * to `inbox_digest_items`. The published migrations create that name:
   * for another one, edit them before running them.
   */
  digestTable?: string
  /**
   * A person's time zone (an IANA name such as `'America/Sao_Paulo'`), or
   * `null`/`undefined` to use the one their browser saved, else
   * `digests.timezone`. When its answer changes, call
   * `inbox.digests.reschedule(target, { timezoneChanged: true })`.
   */
  timezoneOf?: (owner: {
    type: string
    id: string
  }) => string | null | undefined | Promise<string | null | undefined>
  /**
   * Notification hours: each person may choose the hours they accept
   * notifications in (off for each person until they turn them on);
   * outside them arrivals are quiet and held mail waits. `{}` turns them on
   * with `07:00-22:00` every day as the starting ranges. Needs `luxon`.
   */
  notificationHours?: false | InboxNotificationHoursConfig
  /**
   * Digests: a category with `digest: true` can send its mail (or another
   * digest channel) every hour, day or week in one message, as each user
   * picks. Needs `preferences` and `luxon`, and an app that runs
   * `inbox.digests.sendDue()` every minute. `false` (or leaving it out)
   * turns them off.
   */
  digests?: false | InboxDigestsConfig
  /**
   * Announcements: a message published once to everyone, a tenant or a
   * named audience, which each person sees in the notification center with
   * their own state (read, archived...). `{}` turns them on; `false` (or
   * leaving it out) keeps them off, with no query and no key of theirs in
   * the shared prop, the counts or the items.
   */
  announcements?: false | InboxAnnouncementsConfig
  /**
   * The table of the announcements. Defaults to `inbox_announcements`. The
   * published migrations create that name: for another one, edit them
   * before running them.
   */
  announcementsTable?: string
  /**
   * The table of each person's state of an announcement (read, seen,
   * archived, snoozed, removed). Defaults to `inbox_announcement_states`.
   * The published migrations create that name: for another one, edit them
   * before running them.
   */
  announcementStatesTable?: string
}

/**
 * Whether an owner belongs to a named audience of announcements, given the
 * parameters the announcement was published with (`team:42` gives `'42'`).
 * Asked on every read that may show an announcement of that audience,
 * jobs included: it loads what it needs itself. Anything but `true` (an
 * exception included) hides the announcement.
 */
export type InboxAudience = (
  owner: NotifiableRef,
  ...params: string[]
) => boolean | Promise<boolean>

export interface InboxAnnouncementsConfig {
  /**
   * The audiences an announcement can be published to, by name (at most
   * 100 characters, without `:` or `,`). Without one, an announcement goes
   * to everyone (or everyone in a tenant).
   */
  audiences?: Record<string, InboxAudience>
  /**
   * Tell the open tabs at once (a realtime message on a channel every
   * signed-in tab listens to). Off by default: an announcement then shows
   * on the next page or counts read.
   */
  broadcast?: boolean
  /**
   * With `broadcast`, each tab waits a random time up to this many
   * milliseconds (0 to 60000) before it fetches the announcement, so a
   * crowd of tabs does not ask at once. Defaults to 1000.
   */
  spread?: number
  /**
   * How long the audience calls of one read may take, all of them
   * together, in milliseconds (1 to 60000). A call that has not answered
   * (or not started) by then hides its announcements from that owner for
   * that read, as one that throws, and is logged; its late answer is
   * dropped. Defaults to 1000.
   */
  audienceTimeout?: number
}

/** `announcements` with its defaults filled in. */
export interface ResolvedInboxAnnouncements {
  audiences: Record<string, InboxAudience>
  broadcast: boolean
  spread: number
  audienceTimeout: number
}

export interface InboxNotificationHoursConfig {
  /**
   * The starting ranges of each day, `'HH:MM-HH:MM'` (24 h), at most 4 a
   * day; a day left out keeps `07:00-22:00`, an empty list is a day
   * without hours. At least one range in the week.
   */
  days?: Partial<Record<InboxWeekday, string[]>>
}

/**
 * The class that sends a digest: `InboxDigestNotification` or a subclass
 * of the app's.
 */
export type InboxDigestNotificationClass = typeof InboxDigestNotification

/**
 * One notification of a digest, as the mail shows it: translated in the
 * owner's locale, its links absolute (from `digests.url`), its time in
 * the owner's zone. Plain JSON.
 */
export type InboxDigestEntry = {
  /** The inbox row's id (the send's id when the row was never stored). */
  id: string
  title: string
  /**
   * The title as the notification gave it, before the translation: its
   * key (or literal) and values, and the two formatted together, untranslated
   * (what `assertDigestSent` of `./testing` matches besides `title`).
   */
  source: { title: string; titleValues: Record<string, unknown>; untranslatedTitle: string }
  body: string | null
  url: string | null
  /** Who is behind it ("Sophie and 2 others"); `null` without an actor. */
  actors: string | null
  /** The newest actor's avatar, an absolute `http(s)` URL, or `null`. */
  avatar: string | null
  /** The newest actor's initials, for a mail without the avatar. */
  initials: string | null
  /** When it was sent, ISO 8601 in UTC. */
  at: string
  /** That time as the mail shows it, in the owner's zone and locale. */
  time: string
}

/** The notifications of one category in a digest, newest first. */
export type InboxDigestSection = {
  /** `null` for notifications without a category (listed last). */
  category: string | null
  label: string
  items: InboxDigestEntry[]
}

/**
 * What `InboxDigestNotification` (or the app's subclass) receives as its
 * params: one digest of one owner in one tenant, through one channel,
 * already translated. Plain JSON, so an app may queue it.
 */
export type InboxDigest = {
  owner: InboxDigestOwner
  /** The language of the texts (a BCP 47 tag), `null` for the app's default. */
  locale: string | null
  /** The owner's zone, the one the times are written in. */
  timezone: string
  /** The Facteur channels this digest goes through (one per digest). */
  channels: string[]
  /** How many notifications it lists. */
  count: number
  subject: string
  /** "3 in Comments and 2 in Billing", with more than one section; else `null`. */
  lead: string | null
  /** In the order of the config's categories, without a category last. */
  sections: InboxDigestSection[]
  /** `digests.inboxUrl`, absolute; `null` hides the button. */
  inboxUrl: string | null
  /** `digests.preferencesUrl`, absolute; `null` hides the link. */
  preferencesUrl: string | null
  texts: { viewAll: string; manage: string; footer: string }
}

/**
 * `inbox:digest_sent`: a digest went out through `channels` for `target`
 * with `count` notifications. Emitted once the send succeeded, awaited; a
 * listener that throws is logged and changes nothing.
 */
export interface InboxDigestSent {
  target: NotifiableRef
  count: number
  channels: string[]
}

/** What one `inbox.digests.sendDue()` did. */
export type InboxDigestRun = {
  /** Owners (an owner in a tenant) whose due items this call claimed. */
  owners: number
  /**
   * Digests sent (one per owner, tenant and channel), plus what waited for
   * `unlessReadWithin()`: each notification sent again, and each push
   * handed to `inbox.push.deliver(job)`'s runner (which still pushes
   * nothing for a row read, archived or gone).
   */
  sent: number
  /** Held items left out by the checks at send, forgotten unsent. */
  left: number
  /**
   * Digests (or owners) whose send failed, or ran no channel: their items
   * wait for their next try (1, 2, 4… minutes after, at most 60).
   */
  failed: number
  /** Held items moved to the end of a pause or into the hours. */
  moved: number
}

/**
 * One held item, as `inbox.digests.held(target)` reads it: a mail (or
 * another digest channel) kept for a digest, a pause or the notification
 * hours (`digest`), or a send waiting for `unlessReadWithin()`
 * (`redeliver`, `push`).
 */
export type InboxHeldItem = {
  id: number
  /** The send it was held from (the id the send gave its inbox row). */
  sendId: string
  kind: 'digest' | 'redeliver' | 'push'
  /** The Facteur channel it waits on (`push` for a web push). */
  channel: string
  category: string | null
  key: string | null
  group: string | null
  /**
   * What it is sent from: the inbox message's data (`InboxData`) for a
   * `digest` item; the notification's name, params and tenant for a
   * `redeliver` item; the push job for a `push` item.
   */
  data: unknown
  /** Left out (or not sent again) once the person read its inbox row. */
  unlessRead: boolean
  /** A mention: it stays in a digest of a thread muted since. */
  mention: boolean
  /** The digest it belongs to, `null` for a mail that waits only for a pause or the hours. */
  digestAt: Date | null
  /** When the sender takes it: the digest, moved past a pause and into the hours. */
  sendAt: Date
  /** The end of an `unlessReadWithin()` wait, `null` for an item that does not wait. */
  waitUntil: Date | null
  /** Failed tries so far (each one waits 1, 2, 4… minutes, at most 60). */
  attempts: number
  createdAt: Date
}

/** The owner of held messages: a notifiable in a tenant (`null` without one). */
export type InboxDigestOwner = { type: string; id: string; tenantId: string | null }

/** A link of the digest: a URL or path, `null` to leave it out, or one per owner. */
export type InboxDigestLink =
  string | null | ((owner: InboxDigestOwner) => string | null | Promise<string | null>)

export interface InboxDigestsConfig {
  /**
   * The preference channels (keys of `preferences.channels`) whose messages
   * can wait for a digest. Never one covering the inbox or web push.
   * Defaults to `['mail']`.
   */
  channels?: string[]
  /** The frequencies offered besides `'instant'`. Defaults to all three. */
  frequencies?: Array<Exclude<InboxDigestFrequency, 'instant'>>
  /** When the daily and weekly digests go out, `'HH:MM'` in the person's zone. Defaults to `'08:00'`. */
  time?: string
  /** The day of the weekly digest. Defaults to `'monday'`. */
  weekday?: InboxWeekday
  /** The zone of a person without one (an IANA name, not an offset). Defaults to `'UTC'`. */
  timezone?: string
  /** The absolute `http(s)` base of the links in a digest (`https://app.acme.com`). */
  url: string
  /**
   * The inbox page the digest links to, absolute or from `url`; `null` (the
   * default) hides the button. A function of the owner gives each tenant
   * its own page (decision 1); one that throws hides the button (logged).
   */
  inboxUrl?: InboxDigestLink
  /** The preferences page the digest links to, as `inboxUrl`; `null` (the default) hides the link. */
  preferencesUrl?: InboxDigestLink
  /** The class that sends the digest, to send it with the app's own layout. */
  notification?: () => Promise<{ default: InboxDigestNotificationClass }>
  /**
   * The notifiable Facteur sends an owner's digest to (the user model),
   * or `null` (strictly) when there is none any more: its held messages
   * are then forgotten, logged at warn. `undefined` (a missing `return`)
   * or any other value that is not an object (a string, a number) is
   * taken as a failure: the items wait for their next try, logged with
   * the hook's name.
   */
  notifiableOf: (owner: InboxDigestOwner) => unknown | null | Promise<unknown | null>
  /**
   * The notification classes `unlessReadWithin()` may send again later,
   * keyed by the notification's name (its `options.name`, which the held
   * item records), not by the class name: `{ invite: () => import(...) }`.
   */
  redeliver?: Record<string, () => Promise<{ default: unknown }>>
  /** Seconds a sender holds the messages it claimed. At least 60; defaults to 600. */
  lease?: number
  /** Owners claimed at once; a `sendDue()` call sends up to ten such batches. Defaults to 100. */
  batch?: number
}

/** The digests config with its defaults filled in. */
export interface ResolvedInboxDigests {
  channels: string[]
  /** In the order hourly, daily, weekly. */
  frequencies: Array<Exclude<InboxDigestFrequency, 'instant'>>
  time: string
  weekday: InboxWeekday
  timezone: string
  url: string
  inboxUrl: InboxDigestLink
  preferencesUrl: InboxDigestLink
  /** `null` for the package's `InboxDigestNotification`. */
  notification: (() => Promise<{ default: InboxDigestNotificationClass }>) | null
  notifiableOf: (owner: InboxDigestOwner) => unknown | null | Promise<unknown | null>
  redeliver: Record<string, () => Promise<{ default: unknown }>>
  lease: number
  batch: number
}

/** The notification hours with every day filled in. */
export interface ResolvedInboxNotificationHours {
  days: Record<InboxWeekday, string[]>
}

/** How urgently a push service should deliver a push (RFC 8030 `Urgency`). */
export type InboxPushUrgency = 'very-low' | 'low' | 'normal' | 'high'

/**
 * Web push. The keys and the subject usually come from the environment
 * (`env.get('VAPID_PUBLIC_KEY')`), which may not define them on every
 * machine: with all three unset (or empty) push is off and the boot logs it
 * once; with only some of them set the boot fails, naming what is missing.
 */
export interface InboxPushConfig {
  /** The VAPID public key: a P-256 point of 65 bytes, as URL-safe base64. */
  publicKey: string | undefined
  /** The VAPID private key: a P-256 scalar of 32 bytes, as URL-safe base64. */
  privateKey: string | undefined
  /**
   * Where a push service may reach the app's owner: a `mailto:` address or
   * an `https:` URL (Apple refuses `localhost` and example domains).
   */
  subject: string | undefined
  /** How long a push service keeps an undelivered push, in seconds. Defaults to 86400. */
  ttl?: number
  /** Defaults to `'normal'`. */
  urgency?: InboxPushUrgency
  /**
   * The icon of a push whose actor has no `https` avatar: an absolute
   * `https://` URL without a user name (checked at boot).
   */
  icon?: string | null
  /**
   * The absolute base of the links a push opens (`https://app.acme.com`,
   * or with a path for an app behind a proxy that adds a sub-path the
   * router does not know: `https://acme.com/app`); the open route's path
   * follows it. Defaults to the origin the browser subscribed from. An app
   * that prefixes its own routes must not set it: the router already puts
   * that prefix in each link.
   */
  url?: string | null
  /**
   * The push services the server may call, by host: an exact host, or
   * `*.` followed by a domain for any subdomain of it. Defaults to the
   * services of Chrome, Firefox, Safari and Edge.
   */
  hosts?: string[]
  /**
   * `'generic'` leaves the title and the body out of the push, so a lock
   * screen shows nothing of the notification. Defaults to `'full'`.
   */
  preview?: 'full' | 'generic'
  /**
   * Runs the sending of a push once the inbox row is committed. Defaults to
   * running it right away, not awaited, at most `concurrency` at once.
   *
   * `send` sends it in this process (it never rejects, and `settled()`
   * counts it once it starts): call it later to pace the sends. `job` is
   * the same push as plain JSON (`PushJob`: the owner, the row's tenant and
   * id, nothing secret, no text), for a queue that stores its jobs (Redis,
   * a database): store it, and have the worker process call
   * `inbox.push.deliver(job)`, which reads the row again. Use one or the
   * other for each push, never both.
   *
   * Return the queue's promise (`(_send, job) => queue.add(name, job)`):
   * a hook that throws, or whose returned promise rejects, is logged and
   * that push is not sent. A promise the hook discards itself (`void
   * queue.add(...)`) is out of reach: its rejection is unhandled.
   */
  dispatch?: (send: () => Promise<void>, job: PushJob) => void | PromiseLike<unknown>
  /**
   * How many sends the default dispatcher runs at once; each send is one
   * notification to all of a person's devices (up to 20 requests). The
   * others wait in memory, in order, logged once the queue passes 10 ×
   * this. Defaults to 50. Not applied to a `dispatch` of the app's own.
   */
  concurrency?: number
  /**
   * Who a user signing in is, as the inbox names its owner (`{ type, id }`),
   * or `null` when it cannot say. On a sign-in, the device this browser's
   * cookie points to is kept only when it is this owner's, and removed
   * otherwise. Defaults to the user's `inboxTarget()` (`withInbox()`), else
   * `notifiableType` and the user's `id`. Set it when the app names its
   * owners another way (`inbox.resolveNotifiableUsing(...)`): it must give
   * the owner that resolver gives for this user.
   *
   * The second argument names the session guard that signed the user in
   * (`guardName`, as `config/auth.ts` names it; `''` when the event gave
   * none), so an app with, say, an `admin` guard and a `web` guard tells
   * admin 1 from user 1.
   *
   * The `type` must be the stored notifiable type, written the same way:
   * it is not guessed. It is compared exactly, case and accents included,
   * on every database (on MySQL the package's tables are binary; a table
   * created before that compares without regard to case, so there two
   * notifiable types must never differ by case alone). The `id` is
   * compared as a string (`String(id)`, as the inbox stores it), so a
   * number or a bigint names the same owner as its digits.
   */
  ownerOf?: (
    user: unknown,
    context: PushOwnerContext
  ) => PushOwner | null | Promise<PushOwner | null>
  /**
   * An alias of the top-level {@link InboxConfig.localeOf}, kept for apps
   * that set it here; setting both fails at boot.
   */
  localeOf?: (owner: {
    type: string
    id: string
  }) => string | null | undefined | Promise<string | null | undefined>
}

/**
 * An owner of push devices: a notifiable, in no tenant. `type` exactly as
 * stored; `id` compared as `String(id)`.
 */
export type PushOwner = { type: string; id: string | number | bigint }

/** What a sign-in tells `push.ownerOf` besides the user. */
export type PushOwnerContext = {
  /** The session guard that signed the user in; `''` when the event named none. */
  guardName: string
}

/** The push config with its defaults filled in. */
export interface ResolvedInboxPush {
  publicKey: string
  /** Not enumerable: kept out of a printed or serialized config. */
  privateKey: string
  subject: string
  ttl: number
  urgency: InboxPushUrgency
  icon: string | null
  url: string | null
  /** Lowercase. */
  hosts: string[]
  preview: 'full' | 'generic'
  /** `null` when the config gives none. */
  dispatch: ((send: () => Promise<void>, job: PushJob) => void | PromiseLike<unknown>) | null
  /** A positive integer. */
  concurrency: number
  /** `null` when the config gives none (the default rule applies). */
  ownerOf:
    | ((user: unknown, context: PushOwnerContext) => PushOwner | null | Promise<PushOwner | null>)
    | null
}

/**
 * One push of a stored notification, as `push.dispatch` gets it besides
 * `send`: plain JSON (it survives `JSON.stringify` and `JSON.parse`), with
 * nothing secret and no text of the notification. A queue that stores its
 * jobs keeps it, and its worker calls `inbox.push.deliver(job)`.
 */
export type PushJob = {
  /** What it is, so `inbox.push.deliver()` refuses anything else. */
  kind: 'adonis-inertia-notifications:push'
  /** The person the row belongs to: its notifiable type and id. */
  owner: { type: string; id: string }
  /** The row's tenant, `null` without one. */
  tenantId: string | null
  /** The row's id. */
  id: string
  /**
   * The send was critical (which no row stores): the owner's push
   * preference does not apply to it, as for a direct send. Whether the
   * row's category is locked is read again when the job runs, not taken
   * from it. Trusted: a job must come from the app's own queue.
   */
  critical: boolean
}

/** The throttle of one category: at most `limit` notifications every `seconds`. */
export interface InboxThrottleConfig {
  /** A positive integer. */
  limit: number
  /** The window, a positive integer of seconds. */
  seconds: number
}

/** A preference channel with its defaults filled in. */
export interface ResolvedPreferenceChannel {
  key: string
  label: string
  via: string[]
  globalSwitch: boolean
}

export interface ResolvedPreferenceGroup {
  key: string
  label: string
  description: string | null
}

/** A category of the preferences table: one that offers at least one channel. */
export interface ResolvedPreferenceCategory {
  key: string
  label: string
  description: string | null
  group: string | null
  /** The channels it offers, in the order of `preferences.channels`. */
  channels: string[]
  locked: boolean
  /** Always false when `locked`. */
  optIn: boolean
  /** It offers a digest frequency: `digest: true` with digests on; never when `locked`. */
  digest: boolean
}

export interface ResolvedInboxPreferences {
  channels: ResolvedPreferenceChannel[]
  groups: ResolvedPreferenceGroup[]
  categories: ResolvedPreferenceCategory[]
}

export interface ResolvedInboxPause {
  presets: InboxPausePreset[]
}

export type ResolvedInboxConfig = Required<
  Omit<
    InboxConfig,
    | 'actions'
    | 'categoryFilter'
    | 'preferences'
    | 'pause'
    | 'push'
    | 'localeOf'
    | 'timezoneOf'
    | 'findNotifiable'
    | 'notificationHours'
    | 'digests'
    | 'announcements'
  >
> & {
  actions: Required<NonNullable<InboxConfig['actions']>>
  /** The chips, in order, each with its label; empty when there are none. */
  categoryFilter: Array<Required<InboxCategoryFilterEntry>>
  /** `null` while preferences are off: no channel, or no category offers one. */
  preferences: ResolvedInboxPreferences | null
  /** `null` while pausing is off. */
  pause: ResolvedInboxPause | null
  /** `null` while push is off. */
  push: ResolvedInboxPush | null
  /** `null` when the config gives none (the default locale); `push.localeOf` lands here. */
  localeOf:
    | ((owner: {
        type: string
        id: string
      }) => string | null | undefined | Promise<string | null | undefined>)
    | null
  /** `null` when the config gives none. */
  timezoneOf:
    | ((owner: {
        type: string
        id: string
      }) => string | null | undefined | Promise<string | null | undefined>)
    | null
  /** `null` when the config gives none: `inbox:send` then says to add it. */
  findNotifiable: ((search: string) => unknown | null | Promise<unknown | null>) | null
  /** `null` while notification hours are off. */
  notificationHours: ResolvedInboxNotificationHours | null
  /** `null` while digests are off. */
  digests: ResolvedInboxDigests | null
  /** `null` while announcements are off. */
  announcements: ResolvedInboxAnnouncements | null
}

export interface NotifiableRef {
  type: string
  id: string
  tenantId: string | null
}

/**
 * `inbox:preferences_changed`: what a save changed, and only that, by
 * category then channel and by channel switch (either may be empty, never
 * both). Emitted on the app's emitter once the save is committed.
 *
 * Listeners must be idempotent: two identical saves at the same moment can
 * both emit it (the final state is the same). They run inside the request
 * that saved, awaited; one that throws is logged and the save still
 * succeeds, so queue heavy work rather than doing it in the listener.
 */
export interface InboxPreferencesChanged {
  target: NotifiableRef
  categories: Record<string, Record<string, boolean>>
  channels: Record<string, boolean>
  /** The frequencies that changed, by category; only when one did (digests on). */
  frequencies?: Record<string, InboxDigestFrequency>
  /** The person's notification hours as now saved; only when they changed. */
  notificationHours?: InboxNotificationHours
  /** The person's zone as now saved; only when it changed (an alias of it is no change). */
  timezone?: string
}

/**
 * What a save changed that a held digest depends on, for rescheduling: the
 * categories whose frequency changed, whether the hours changed, and
 * whether the zone that applies changed (a zone saved while the app's
 * `timezoneOf` answers one is not). @internal
 */
export type InboxPreferencesSaved = {
  changed: { frequencies: string[]; hours: boolean; timezone: boolean }
}

/**
 * What quiets a person now, from one read of their settings: the end of a
 * running pause (`null` while not paused or pausing is off), their hours
 * while on (`null` while off, or the feature is), and their zone.
 */
export type InboxQuietState = {
  pausedUntil: Date | null
  hours: Record<InboxWeekday, string[]> | null
  timezone: string
}

/**
 * `inbox:paused`: the owner paused notifications, or moved the end of a
 * running pause, until `until`. Emitted once the pause is saved, like
 * {@link InboxPreferencesChanged} (awaited; a listener that throws is
 * logged and the pause is still saved). The pause is the person's, in
 * every tenant; `target` is the one the pause was asked for.
 */
export interface InboxPaused {
  target: NotifiableRef
  until: Date
}

/**
 * `inbox:resumed`: the owner ended a running pause. Not emitted for a
 * resume without one (none, or one whose end already came).
 */
export interface InboxResumed {
  target: NotifiableRef
}

declare module '@adonisjs/core/types' {
  export interface ContainerBindings {
    'inbox.manager': InboxManager
  }

  export interface EventsList {
    'inbox:preferences_changed': InboxPreferencesChanged
    'inbox:paused': InboxPaused
    'inbox:resumed': InboxResumed
    'inbox:digest_sent': InboxDigestSent
  }
}

declare module '@adonisjs/core/http' {
  export interface Router {
    /**
     * Registers the inbox routes (`inbox.*`, or `opts.as`) under the configured
     * prefix. Pass the app's auth middleware so the user is loaded.
     */
    notifications(opts?: InboxRoutesOptions): RouteGroup
  }

  export interface HttpContext {
    /** Toasts queued during this request, delivered by the toast middleware. */
    toast: ToastQueue
  }
}

/**
 * Pushes inbox events to the browser. The manager only knows this interface,
 * so the transport (Transmit, in the next plan) is plugged in from outside.
 * Methods may be async: the manager awaits them, and a rejection is logged,
 * never thrown at the caller.
 */
export interface InboxBroadcaster {
  /**
   * A new item, or one that moved to the top under a new `id` (a `key()`
   * replacement, a collapsed send, a snooze that ended): then `replaces`
   * names the id it had before, which the client drops as it puts `id` on
   * top. `quiet` marks an arrival that counts without a toast (a throttled
   * or `quiet()` delivery). Both are left out when they do not apply.
   */
  arrived(
    target: NotifiableRef,
    payload: { id: string; counts: InboxCounts; replaces?: string; quiet?: true }
  ): void | Promise<void>
  changed(
    target: NotifiableRef,
    payload: { change: InboxChange; counts: InboxCounts },
    exceptUid?: string
  ): void | Promise<void>
  /**
   * The channel a notifiable's browser subscribes to. When present, the
   * shared prop's `channel` carries it; without it (or when it returns
   * `null`, for a notifiable it cannot name safely) the prop says `null`.
   */
  channelFor?(target: NotifiableRef): string | null
  /**
   * An announcement was published, edited or withdrawn (Stage 7), once
   * committed, with the tenant it shows in (`null` for every tenant; an
   * edit that moved it is told in both). Only while
   * `announcements.broadcast` is on. The message carries the id and the
   * action only, never the content, audience or counts: each tab fetches
   * the item (`GET /:id`), and a 404 means it is not for that person.
   * Optional: a broadcaster without it tells nothing, and the
   * announcements show on the next read.
   */
  announced?(payload: {
    id: string
    action: AnnouncementMessage['action']
    tenantId: string | null
  }): void | Promise<void>
  /**
   * The announcement channels a person's browser listens to (everyone's,
   * and their tenant's): the shared prop's `announcements.channels`.
   */
  announcementChannelsFor?(target: NotifiableRef): string[]
}

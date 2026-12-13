/**
 * The JSON contract between the server and the browser: every shape the
 * routes answer, the shared prop and the toasts carry, plus the two header
 * names both sides use. It imports nothing and augments nothing, so a browser
 * tsconfig can import it through `adonis-inertia-notifications/wire` without
 * pulling in the AdonisJS module augmentations.
 */

/**
 * Request header carrying the realtime connection id of the tab that made a
 * change. The server leaves that tab out of the broadcast.
 */
export const TRANSMIT_UID_HEADER = 'x-transmit-uid'

/** Response header with the toasts of a JSON response, base64 of a `ToastData[]`. */
export const TOASTS_HEADER = 'X-Notifications-Toasts'

/**
 * The cookie the browser client writes with its time zone, so the server
 * renders the times and day headings as the browser will.
 */
export const TIME_ZONE_COOKIE = 'inbox_tz'

/**
 * The built-in types, plus any other the app renders itself, such as
 * `'deployment'` (lowercase letters, digits and dashes, a letter first).
 */
export type ToastType =
  'default' | 'info' | 'success' | 'warning' | 'error' | 'loading' | (string & {})

/** Where a toast shows, overriding the Toaster's own position. */
export type ToastPosition =
  'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right'

/**
 * Anything JSON can carry. Used for the free-form fields of shapes that
 * reach a page as props, which only accept values provably JSON.
 */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

/** A JSON object: an item's `meta`, an action's `data` and `payload`. */
export type JsonObject = { [key: string]: JsonValue }

/**
 * A button or link attached to an item or a toast. `url` is `null` for
 * client-side actions (`event`) and for urls refused as unsafe.
 *
 * A type alias, like every shape nested in a page prop: only aliases are
 * accepted by Inertia's prop types.
 */
export type ActionData = {
  label: string
  url: string | null
  method: 'get' | 'post' | 'put' | 'patch' | 'delete'
  data: JsonObject | null
  external: boolean
  newTab: boolean
  event: string | null
  payload: JsonObject | null
  /**
   * Options for the Inertia visit. `null` means not set, so the client
   * applies its own default for the method; `false` is an explicit override.
   */
  preserveScroll: boolean | null
  preserveState: boolean | null
  /** Partial reload: only these props are fetched again. */
  only: string[] | null
  /** The toast stays open after the action ran. */
  keepOpen: boolean
  /**
   * Tells screen reader users where else to do the same, such as "Undo from
   * the Trash page", since the toast may close before they reach it.
   */
  altText: string | null
  /** What a notification shows in place of its actions once this one succeeds. */
  result: string | null
}

/**
 * An action as stored in the `data` column: texts untranslated, with the
 * placeholder values of each, resolved at read time and never sent to the
 * client. Rows written before the values existed lack them.
 */
export type StoredActionData = ActionData & {
  values?: {
    label: Record<string, unknown>
    altText: Record<string, unknown>
    result: Record<string, unknown>
  }
}

/**
 * What is stored in the `data` column: titles and bodies untranslated, with
 * their placeholder values.
 */
export interface InboxData {
  title: string
  titleValues: Record<string, unknown>
  body: string | null
  bodyValues: Record<string, unknown>
  icon: string | null
  image: string | null
  url: string | null
  actions: StoredActionData[]
  actor: { name: string; avatar: string | null } | null
  toast: ToastType | null
  meta: Record<string, unknown>
}

/** An alias, not an interface: it is nested in page props. */
export type InboxResult = {
  action: number | null
  message: string | null
  completedAt: string
}

/** Someone behind an item, as the client receives it. */
export type InboxActor = { name: string; avatar: string | null }

/**
 * One item as the client receives it, already translated. An alias, not an
 * interface, because `inbox.page()` sends items as page props.
 *
 * The lifecycle fields (`snoozedUntil`, `muted`, `actors`, `actorCount`,
 * `total`) are always present.
 */
export type InboxItem = {
  id: string
  type: string
  category: string | null
  group: string | null
  title: string
  body: string | null
  icon: string | null
  image: string | null
  url: string | null
  actions: ActionData[]
  actor: { name: string; avatar: string | null } | null
  toast: ToastType | null
  meta: JsonObject
  /** The keys of the configured tabs this item matches, in config order. */
  tabs: string[]
  readAt: string | null
  seenAt: string | null
  archivedAt: string | null
  result: InboxResult | null
  createdAt: string
  /**
   * When a snoozed item comes back; `null` when it is not snoozed. A past
   * time means it is due: the server wakes it on the next read.
   */
  snoozedUntil: string | null
  /** The item's `group` is muted for this notifiable (in this tenant). */
  muted: boolean
  /**
   * Who is behind the item, newest first: the actors of a collapsed item, or
   * `[actor]` for a plain one (`[]` without an actor).
   */
  actors: InboxActor[]
  /** How many distinct actors the item has, `actors` being only the first of them. */
  actorCount: number
  /** How many notifications the item stands for: 1, or more once collapsed. */
  total: number
  /**
   * The item's tag on a device, the same for a keyed (`k:…`) or collapsing
   * (`g:…`) item whatever its id, else the id. A push and a system
   * notification with one tag replace each other. Read it with
   * `pushTagOf(item)`.
   */
  tag?: string
  /**
   * Whether this is an announcement: published once for everyone, a tenant or
   * an audience, with this person's own state. It cannot be completed or
   * muted. Absent while announcements are off, read as `false`.
   */
  announcement?: boolean
  /**
   * When an announcement stops showing (ISO); `null` without an end and for a
   * notification. Absent while announcements are off, read as `null`.
   */
  expiresAt?: string | null
}

/** An alias, not an interface: it is nested in the shared prop. */
export type InboxCounts = {
  unread: number
  unseen: number
  /**
   * The server clock (ms) when these counts were read. Counts reach the
   * browser from several places in no guaranteed order: the client keeps the
   * ones read last and drops anything older.
   */
  at: number
  /**
   * The newest id on top of the inbox (not archived, not snoozed past now),
   * `null` when there is none. An item that comes back on top gets a new id,
   * so this moves exactly when something new shows on top of the list.
   * Without realtime, the client compares it with the mark its lists were
   * read with to tell that something arrived.
   */
  latest?: string | null
  /**
   * How many rows the visible list holds (the condition of `latest`). An item
   * unarchived or unsnoozed by hand keeps its id, so `latest` does not move
   * for it; this number does. Without realtime the client reloads a list
   * whose read counted fewer.
   */
  visible?: number
  /**
   * Unread, not archived items of each configured category, by key, in the
   * config's order. Only present with `categories`; it shares the `at` of
   * `unread`.
   */
  categories?: Record<string, number>
  /** Same as `categories`, for each configured tab. Only present with `tabs`. */
  tabs?: Record<string, number>
  /**
   * The earliest time a snoozed item comes back (ISO), so the client can set
   * one timer without the snoozed items loaded. Only present while something
   * is snoozed. It may be in the past while ended snoozes wait to be brought
   * back (a read brings back at most 20); the client then reads again.
   */
  wakeAt?: string
  /**
   * When the user's pause ends (ISO); `null` when not paused. Absent while
   * pausing is off. Read with the counts, so "the newest `at` wins" orders a
   * pause and a resume like any change. A past time reads as not paused.
   */
  pausedUntil?: string | null
  /**
   * The earliest end (ISO) of an announcement the person sees, so the client
   * can set one timer and drop it then, as for `wakeAt`. Only present while a
   * visible announcement has an end.
   */
  nextExpiry?: string
}

/**
 * A category of the config as the client receives it: the label already
 * translated, and its unread count when the prop was read.
 */
export type InboxCategory = {
  key: string
  label: string
  unread: number
}

/**
 * A tab of the config. Only the key travels back (`?tab=<key>`); what it
 * matches stays on the server.
 */
export type InboxTab = {
  key: string
  label: string
  unread: number
}

/**
 * A state change on one or more items, sent to the other tabs of the same
 * notifiable so they can update without refetching.
 */
export interface InboxChange {
  action:
    | 'read'
    | 'unread'
    | 'seen'
    | 'archive'
    | 'unarchive'
    | 'complete'
    | 'delete'
    | 'update'
    | 'retract'
    | 'snooze'
    | 'unsnooze'
    | 'mute'
    | 'unmute'
    | 'pause'
    | 'resume'
  /**
   * The items changed; `[]` for `mute`/`unmute` (they change a group) and for
   * `pause`/`resume` (the end travels in `counts.pausedUntil`).
   */
  ids: string[]
  /** `snooze`: when the items come back (ISO). */
  until?: string
  /** `mute` and `unmute`: the group muted or unmuted. */
  group?: string
}

/**
 * What the client receives for each toast, from the flash or the header,
 * with title and description translated in the request's locale.
 */
export interface ToastData {
  /**
   * Delivery id: one per toast sent, the same when one response carries it
   * twice (flash and header).
   */
  id: string
  /**
   * `true` when the app chose the id (`.id()` on the server, `id` in the
   * browser): a later toast with that id replaces this one in place.
   * Generated ids only identify a delivery; identical toasts are counted
   * ("×2") instead.
   */
  explicitId: boolean
  type: ToastType
  title: string
  description: string | null
  /**
   * Milliseconds on screen. Absent to let the client pick its default;
   * `null` keeps the toast open until dismissed.
   */
  duration?: number | null
  actions: ActionData[]
  /**
   * An icon name the client resolves; `null` uses the type's icon and
   * `false` shows no icon (nor image). Never a url.
   */
  icon: string | false | null
  /**
   * Image url shown in place of the icon, such as an avatar. Only rooted
   * paths and http(s) urls reach the client; anything else is `null`.
   */
  image: string | null
  /** How much of the work is done, from 0 to 1; `null` shows no bar. */
  progress: number | null
  /** `false` hides the dismiss button and ignores Escape and swipes. */
  dismissible: boolean
  position: ToastPosition | null
  /** The name of the Toaster that shows it; `null` is the default one. */
  toaster: string | null
  /**
   * Free-form data for the component that renders the toast's type. Absent
   * when the toast has none (the client then uses `{}`).
   */
  data?: Record<string, unknown>
}

/**
 * What every page receives about the inbox: enough for the bell (counts,
 * newest ids) and for the client to know where to fetch the rest. The
 * `revision` is opaque and changes whenever items are added, updated or
 * removed.
 *
 * A type alias rather than an interface, so Inertia accepts it as props.
 */
export type InboxSharedProp = {
  url: string
  channel: string | null
  /**
   * Whose inbox this is, as an opaque keyed hash: the same for one notifiable
   * in one tenant on every request, different for any other. The browser
   * compares it to tell that the inbox became someone else's (another user,
   * impersonation, a tenant switch).
   */
  identity: string
  allowedActions: string[]
  counts: InboxCounts
  latestIds: string[]
  revision: string | null
  /** The configured categories, in order; `[]` when none are configured. */
  categories: InboxCategory[]
  /** Whether the panel shows a row of category chips (`filterCategories` has any). */
  categoryFilter: boolean
  /**
   * The chips, in order: every configured category, or the subset the config
   * chose, each with its label and unread count.
   */
  filterCategories: InboxCategory[]
  /** The app's tabs, shown after the built-in filters; `[]` when none. */
  tabs: InboxTab[]
  /** Whether items can be selected for batch actions (the `/batch` route). */
  selectable: boolean
  /**
   * The pause menu's presets (minutes, or `'tomorrow'`, 8:00 the next day in
   * the browser's time). Absent while pausing is off. Whether the user is
   * paused is in `counts.pausedUntil`.
   */
  pause?: { presets: Array<number | 'tomorrow'> } | null
  /**
   * Whether the preferences routes answer (preferences are configured and
   * some category offers a channel).
   */
  preferences?: boolean
  /** Web push, while it is configured. */
  push?: InboxPushSettings
  /** Announcements, while they are on. */
  announcements?: InboxAnnouncementSettings
  /**
   * The browser's time zone, from the cookie the client writes
   * (`TIME_ZONE_COOKIE`). Absent until a page after the client started, or
   * when the cookie names a zone the server does not know.
   */
  timeZone?: string
}

/** The `announcements` key of the shared prop, while announcements are on. */
export type InboxAnnouncementSettings = {
  /**
   * The realtime channels announcements are told on (everyone's, and the
   * tenant's when there is one); `[]` while `announcements.broadcast` is off.
   */
  channels: string[]
  /** The most a tab waits (ms, at random) before it fetches an announcement. */
  spread: number
}

/** The `push` key of the shared prop, while web push is on. */
export type InboxPushSettings = {
  /** The VAPID public key the browser subscribes with, URL-safe base64. */
  publicKey: string
  /**
   * The path of the service worker, with `?v=<hash of the file>` so a new
   * file has a new url. Its scope is the folder it is in (`{prefix}/push/`).
   */
  worker: string
  /**
   * Whether this browser's device cookie points at a device of the user.
   * `false` while the browser holds a subscription means the server does not
   * know it as this user's: the page releases it (`POST /push/release`).
   */
  subscribed: boolean
  /**
   * The person, as an opaque HMAC of the owner's type and id (no tenant).
   * The page closes the pushes on screen only when this key changes or
   * `push` leaves the prop (a sign-out); a tenant switch changes nothing.
   */
  owner: string
  /**
   * `push.preview` of the config. Under `'generic'` the page's own system
   * notification shows `genericTitle` alone, as a push does: no body, no
   * avatar.
   */
  preview?: 'full' | 'generic'
  /** The title of a generic push ("New notification"), in the page's language; under `'generic'` only. */
  genericTitle?: string
}

/**
 * `POST /push/subscribe`: what `PushSubscription.toJSON()` gives, plus
 * `refresh`. A page's own re-save sends `refresh: true`, which only saves a
 * device the user still has; it answers `subscribed: false` for one removed
 * meanwhile, and the page unsubscribes. The endpoint must be an `https` URL
 * of a push service in `push.hosts` (at most 2048 characters, no user
 * name); `p256dh` a P-256 point and `auth` 16 bytes, both URL-safe base64.
 * 422 otherwise.
 */
export type PushSubscribeRequest = {
  endpoint: string
  /** Milliseconds since the epoch, or `null`. */
  expirationTime: number | null
  keys: { p256dh: string; auth: string }
  /**
   * The VAPID public key the subscription was made with
   * (`subscription.options.applicationServerKey`), URL-safe base64. One that
   * is not the server's current key answers 409
   * {@link PushKeyChangedResponse} and stores nothing. When absent, the
   * current key is stored.
   */
  applicationServerKey?: string
  refresh?: boolean
}

/** The `reason` of {@link PushKeyChangedResponse}. */
export const PUSH_KEY_CHANGED = 'vapid-key-changed'

/**
 * `POST /push/subscribe`, 409: the subscription was made with another VAPID
 * public key than the server's current one. Nothing was stored and the
 * device the cookie names is kept: the page replaces the subscription with
 * `publicKey` and saves it again.
 */
export type PushKeyChangedResponse = {
  message: string
  reason: typeof PUSH_KEY_CHANGED
  /** The server's current VAPID public key, URL-safe base64. */
  publicKey: string
}

/**
 * `POST /push/subscribe`, `POST /push/unsubscribe` and `POST /push/release`:
 * whether this browser is now a device of the user.
 */
export type PushSubscribeResponse = { subscribed: boolean }

/**
 * `POST /push/unsubscribe` (the user's own subscription of this endpoint)
 * and `POST /push/release` (any subscription of this endpoint, whoever
 * owns it: the browser holding the endpoint proves it is its own).
 */
export type PushEndpointRequest = { endpoint: string }

/** One device of the user, as `GET /push/devices` lists it. */
export type PushDevice = {
  id: string
  /** Read from the user agent it subscribed with: `Chrome`, `Firefox`, ...; `null` when unknown. */
  browser: string | null
  /** `macOS`, `Windows`, `Android`, `iOS`, ...; `null` when unknown. */
  platform: string | null
  /** When the device last saved its subscription (each page it opens with push on), ISO 8601. */
  activeAt: string
  /** Whether it is this browser. */
  current: boolean
}

/**
 * `GET /push/devices` and `DELETE /push/devices/:id`: the user's devices,
 * the most recently active first. Removing one that is gone, or someone
 * else's, changes nothing and answers the list all the same.
 */
export type PushDevicesResponse = { devices: PushDevice[] }

/** What the service worker receives in a push (Declarative Web Push). */
export type PushPayload = {
  web_push: 8030
  notification: {
    title: string
    body?: string
    /**
     * The absolute url the push opens: the item's `open` route
     * (`{prefix}/{id}/open`), or the app's root for the test push.
     */
    navigate: string
    tag: string
    icon?: string
    silent: false
    lang?: string
    dir: 'auto'
    /** Milliseconds since the epoch. */
    timestamp: number
    /**
     * The inbox item the push is of. Absent from the test push, which the page
     * visits through `navigate`.
     */
    data: { id?: string }
  }
  mutable: true
}

/**
 * What a page rendered with `inbox.page()` receives as props: the scope the
 * list was read with, its first page, the cursor of the next one and the
 * inbox's revision. Declare the page's props with it and hand them to the
 * list as they are:
 *
 *   export default function Page(props: NotificationListPageProps) {
 *     return <NotificationList initial={props} />
 *   }
 *
 * JSON-shaped, so it fits the page types AdonisJS generates and
 * `inertia.render()` accepts `await inbox.page(ctx)` for it without a cast.
 */
export type NotificationListPageProps = {
  filter: 'all' | 'unread' | 'snoozed' | 'archived'
  /** The configured tab the list was read with, or `null`. */
  tab: string | null
  /** The category the list was read with, or `null`. */
  category: string | null
  /** The scroll prop of `inbox.page()`: the first page of items. */
  notifications: { data: InboxItem[] }
  /** The cursor of the page after this one; `null` at the end. */
  nextCursor: string | null
  /** The inbox's revision when the page was read (see `InboxSharedProp.revision`). */
  revision: string | null
  /**
   * The inbox's `latest` mark and `visible` count (see `InboxCounts`), read
   * before the rows: the client compares later counts with these to tell an
   * arrival the rows lack.
   */
  latest?: string | null
  visible?: number
}

/**
 * `GET /`. Query string: `filter` (`all`, `unread`, `snoozed`, `archived`),
 * `tab` (a configured tab key), `category` (a configured category key, or
 * any stored value when none are configured), `cursor` and `per_page`. A
 * tab narrows the filter, a category narrows the tab. An unknown tab or
 * category answers 422.
 */
export interface ListResponse {
  items: InboxItem[]
  nextCursor: string | null
  counts: InboxCounts
}

/**
 * `GET /:id`. The id may be one the item had before it moved to the top
 * under a new one (a wake, a `key()` replacement, a collapse); it is
 * followed while among the item's last 20 ids and the item among the
 * user's 200 newest (404 otherwise). `item.id` is the current id.
 */
export interface ItemResponse {
  item: InboxItem
  counts: InboxCounts
  /**
   * Only for an announcement fetched while the person is paused or outside
   * their notification hours: the client plays no alert for it.
   */
  quiet?: true
}

/** Every state change route: `POST /:id/<action>`, the bulk routes and `/batch`. */
export interface ChangeResponse {
  change: InboxChange
  counts: InboxCounts
}

/** One thread the user muted, as `GET /mutes` lists it. */
export type InboxMuteEntry = {
  /** The muted `group()`. */
  group: string
  /** When it was muted, as ISO 8601. */
  mutedAt: string
}

/**
 * `GET /mutes`: the threads the user muted in the current tenant, newest
 * first, at most 500 (404 with `actions.mute` off). `DELETE /mutes`, with a
 * body `{ group }`, ends one (idempotent) and answers a `ChangeResponse`
 * whose change is `{ action: 'unmute', ids: [], group }`.
 */
export interface MutesResponse {
  mutes: InboxMuteEntry[]
  counts: InboxCounts
}

/**
 * How often a category's held e-mails (or other digest channel) reach a
 * person: `'instant'` sends each one as it comes, the others gather them in
 * one digest per hour, day or week, in the person's zone.
 */
export type InboxDigestFrequency = 'instant' | 'hourly' | 'daily' | 'weekly'

/** A day of the week, as the notification hours and `digests.weekday` name it. */
export type InboxWeekday =
  'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday'

/**
 * A person's notification hours: outside them arrivals are quiet and held
 * mail waits. Each day lists up to 4 ranges `'HH:MM-HH:MM'`; a range whose
 * end is before its start runs past midnight. An empty list is a day
 * without hours.
 */
export type InboxNotificationHours = {
  /** Off until the person turns the hours on. */
  enabled: boolean
  days: Record<InboxWeekday, string[]>
}

/**
 * `GET /preferences`: the table of the user's choices in the current
 * tenant, in config order, with labels translated. Absent choices read as
 * the default (on, or off for an opt-in category), so every cell has a
 * value.
 */
export type PreferencesResponse = {
  channels: Array<{
    key: string
    label: string
    /** Whether the user can turn the whole channel off. */
    globalSwitch: boolean
    /** The channel's own switch, `true` when it has none. */
    enabled: boolean
    /**
     * The channel's messages can wait for a digest (it is one of
     * `digests.channels`); always `false` without digests.
     */
    digest: boolean
    /** The channel covers the inbox. */
    inbox: boolean
    /** The channel covers web push. */
    push: boolean
  }>
  groups: Array<{ key: string; label: string; description: string | null }>
  categories: Array<{
    key: string
    label: string
    description: string | null
    group: string | null
    /** Always sent: shown on and not switchable. */
    locked: boolean
    /** The choice for each channel the category offers, by channel key. */
    channels: Record<string, boolean>
    /**
     * How often its digest channels reach the user; `null` for a category
     * without a digest.
     */
    frequency: InboxDigestFrequency | null
  }>
  /** The frequencies offered, `'instant'` first. Absent while digests are off. */
  frequencies?: InboxDigestFrequency[]
  /** The user's notification hours. Absent while the hours are off. */
  notificationHours?: InboxNotificationHours
  /**
   * The time zone the user's hours and digests run in (an IANA name): what
   * the app's `timezoneOf` answers, else the saved zone; `null` when neither
   * gives one. Absent while digests and notification hours are both off.
   */
  timezone?: string | null
}

/**
 * `POST /preferences` body: the choices to change, by category then
 * channel, and the channels' own switches. Locked or unknown categories,
 * channels a category does not offer and channels without a switch are
 * ignored. Answers a `PreferencesResponse`.
 */
export type PreferencesUpdate = {
  preferences?: Record<string, Record<string, boolean>>
  channels?: Record<string, boolean>
  /** The frequency of each category with a digest, by category key. */
  frequencies?: Record<string, InboxDigestFrequency>
  /** The browser's time zone (an IANA name), saved with a frequency or the hours. */
  timezone?: string
  /** Turns the hours on or off, and changes the ranges of the given days. */
  notificationHours?: {
    enabled?: boolean
    days?: Partial<Record<InboxWeekday, string[]>>
  }
}

/** `GET /counts` */
export interface CountsResponse {
  counts: InboxCounts
}

/**
 * What the server publishes on a notifiable's realtime channel. `arrived`
 * carries only the id; the client fetches the item when it needs it.
 * `replaces` names the id the item had before it moved to the top; the
 * client drops the old one. `quiet` arrivals are counted and listed,
 * without a toast or `onArrival`.
 */
export type RealtimeMessage =
  | { event: 'arrived'; id: string; counts: InboxCounts; replaces?: string; quiet?: true }
  | { event: 'changed'; change: InboxChange; counts: InboxCounts }

/**
 * What the server publishes on the announcement channels (everyone's, or a
 * tenant's), never on an owner's channel, and without counts. A tab waits a
 * random time up to `announcements.spread`, then fetches the item
 * (`GET /:id`); a 404 means it is not for this person.
 */
export type AnnouncementMessage = {
  event: 'announcement'
  id: string
  action: 'published' | 'updated' | 'withdrawn'
}

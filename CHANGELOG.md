# Changelog

## Unreleased

### Breaking changes in this release

Each is described in its section below; listed here once.

- **Wire (`ToastData`):** gains `explicitId`, `icon` (`string | false |
null`; `false` is no icon), `image`, `progress`, `dismissible`, `position`,
  `toaster` and an optional `data`; `duration` and `data` are left out unless
  the toast set them (the client reads a missing `data` as `{}`, and so do
  the testing helpers). `ToastType` accepts custom types.
- **Wire (`ActionData`, toasts and inbox):** gains `preserveScroll`,
  `preserveState` (`null` when unset), `only`, `keepOpen`, `altText` and
  `result`. `ActionData`, `InboxItem` and `InboxResult` are type aliases
  (they were interfaces: declaration merging no longer applies), and
  `InboxItem.meta`, `ActionData.data` and `ActionData.payload` are typed as
  JSON (`JsonObject`) instead of `Record<string, unknown>`.
- **Wire (`InboxItem`):** gains `tabs: string[]`, the keys of the
  configured tabs the item matches (`[]` when none), on the list, show and
  `inbox.page()` items. `serializeItem(row, translator, tabs?)` takes the
  configured tabs.
- **Wire (`InboxSharedProp`, `InboxCounts`):** the prop gains `identity`
  (an opaque key of the notifiable and tenant), `categories`
  (`{ key, label, unread }[]`), `categoryFilter`, `filterCategories` (the
  chips: `{ key, label, unread }[]`), `tabs` (`{ key, label, unread }[]`)
  and `selectable`. `InboxCounts` carries `at`, and `categories` and `tabs`
  (unread by key) when configured.
- **Wire (`InboxCounts`) and arrivals without realtime:** the counts carry
  `latest`, the newest id on top of the inbox (`null` when empty). Without
  realtime the client tells an arrival by that mark, no longer by unread
  rising: a client facing a server that leaves `latest` out reloads no list
  on its own (the counts still move). See
  [Arrival without realtime](#arrival-without-realtime-the-latest-mark).
- **Server delivery:** toasts queued for a programmatic non-Inertia request
  (fetch, `useHttp`: any body, not only JSON) ride the
  `X-Notifications-Toasts` header; a navigation to a non-Inertia answer
  flashes them for the next page. They were sent only with JSON bodies and
  dropped otherwise.
- **Routes:** the inbox routes are named `inbox.*` (they were
  `notifications.*`). `GET /` answers 422 for an unknown `tab`, and for an
  unknown `category` once `categories` are configured. The bulk routes
  (`POST /read`, `/seen`, `/archive`) take `tab` and `category`, validated
  the same way, and act on that list only; `POST /archive` also takes
  `onlyRead`. `POST /batch` answers 404 with `selectable: false`;
  `POST /seen/items` (`inbox.seen_items`, body `{ ids }`) marks items seen
  regardless of `selectable`. `POST /:id/complete` takes `{ action }` only:
  the index of an action that declares a `result` (422 for an index out of
  range, an action without a result, or no `action`); a `message` in the
  body is ignored (`manager.complete(..., { message })` still takes one
  server side).
- **`inbox.page()`:** reads `?filter=`, `?tab=` and `?category=` (or the
  options, which win) and returns
  `{ filter, tab, category, notifications, nextCursor, revision }`. Each
  query field is validated on its own (a bad `per_page` no longer drops the
  `tab`); an unknown `tab` / `category` option throws `E_INBOX_UNKNOWN_TAB`
  / `E_INBOX_UNKNOWN_CATEGORY`, and so does `list({ tab })` with an unknown
  key.
- **Config:** a tab with neither `category` nor `meta` is rejected. Tab
  `meta` requires Postgres, MySQL or SQLite: another database fails the
  boot (checked by the provider from the connection config). The resolved
  `categoryFilter` (`ResolvedInboxConfig`) is the list of chips
  (`{ key, label }[]`, empty for none), no longer a boolean; `defineConfig`
  still takes `true` / `false`.
- **Migration:** `notifiable_type`, `notifiable_id` and `tenant_id` are 100
  characters wide (they were 255): the unique index over them and
  `unique_key` did not fit MySQL's 3072-byte limit, so the published
  migration failed there. Tables created before keep working as they are
  on PostgreSQL and SQLite. On MySQL that migration failed at the unique
  index: the table exists without its indexes (so `key()` and `once()` do
  not dedupe) and the migration is not recorded as run. Set the owner
  columns of the published migration to 100, as the new stub does, then
  either drop `inbox_notifications` and run `node ace migration:run` again
  (its rows are lost), or keep the rows: delete the duplicates a `key()`
  may have stored, narrow the three columns to `VARCHAR(100)`, add the
  three indexes the stub declares (`inbox_notifications_unique_key` first)
  and record the migration in `adonis_schema`.
  An owner field over 100 characters (a resolver's or a target's type, id
  or tenant) throws `E_INBOX_OWNER_TOO_LONG`, naming the field, on any read
  or write, instead of a raw database error at insert time.
- **Requirements:** Inertia `^3.11.0`.
- **MySQL:** every table of the package is binary (`utf8mb4_0900_bin`),
  which needs MySQL 8.0.17 or later; strings compare exactly (case,
  accents, and trailing spaces under an older `PAD SPACE` collation). See
  [Announcements](#announcements).
- **`inbox:prune --days 0`** (or a negative count) exits 1 and deletes
  nothing; it deleted every read notification. One rule for the command,
  `prune(days)` of the inbox, the digests and the announcements (a
  `RangeError`) and `pruneAfterDays` (`E_INBOX_INVALID_CONFIG` at boot):
  a positive, finite number of days, at most 365 000 (about 999 years),
  whose cutoff is in the year 1000 or later: an earlier one was written
  with fewer than four digits (`931-10-07 …`), which SQLite and MySQL
  compared as text, later than every row, so everything went; a year 0 or
  below failed on Postgres and MySQL. `sqlDateTime` writes four digits. With
  announcements, `--days 0` would also have deleted every live one.
- **`inbox:prune --days N` with announcements on** also deletes every
  announcement published more than N days ago, read or not, even one
  without an end: an existing `--days 30` cron removes announcements older
  than 30 days once you turn them on.
- **Announcements:** optional, but an existing install **must** run the
  `inbox_announcements` migration before deploying with `announcements`
  configured. See [its section](#announcements).
- **Preferences and pause:** optional, but an existing install **must**
  run the `inbox_preferences` migration before deploying with either on;
  the type changes are listed under "Changed" in
  [its section](#preferences-and-pause).
- **Browser alerts and web push:** optional, but an existing install
  **must** run the `inbox_push_subscriptions` migration before deploying
  with `push` configured; `GET /:id/open` now finds an item in any tenant
  of its owner. See [its section](#browser-alerts-and-web-push).
- **Item lifecycle** (snooze, mute, collapse, `key()` + `once()`,
  throttle, import): the behaviour and type changes are listed under
  "Changed" in [its section](#item-lifecycle-snooze-mute-collapse-key--once-throttle-import),
  and an existing install **must** run the `inbox_lifecycle` migration
  before deploying it (every inbox send fails without it).
- **Client inbox store (views):** the inbox is one shared state
  (`InboxSharedState`: `ready`, `url`, `channel`, `identity`,
  `allowedActions`, `counts`, `revision`, `categories`, `tabs`,
  `categoryFilter`, `filterCategories`, `selectable`, `actionError`,
  `inboxAbsent`, `signedOut`) plus named lists (`inbox.view(name?)`,
  `InboxViewState`: `filter`, `category`, `tab`, `items`, `pending`,
  `loaded`, `nextCursor`, `loading`, `error`). `InboxApi.load` / `loadMore`
  moved to the view (`inbox.view().load(...)`); `inbox.store` holds only the
  shared state. Action failures land in the shared `actionError` instead of
  `error`, which is now the view's load error. `useNotifications()` keeps
  returning the same fields and functions (the default view merged with the
  shared state); `error` only reports loads, `actionError` actions.
  `complete(id, action)` requires the action index.
- **Client toast API:** `show(title, opts)` instead of a `ToastData`-like
  object; the store state is `{ toasts, queued }`; queued instead of dropped
  beyond the limit; `runAction(id, index, event?)` runs a toast's action
  (`toast.runAction`, `useToasts().runAction`, as the reference).
- **`useToasts(name?)`:** returns the toasts of one Toaster (the unnamed one
  by default) instead of every toast (`state` still has them all), and the
  same functions as `toast`: no `configure`, and no `runAction(action)` for
  arbitrary actions (use the top-level `runAction(action)`).
- **`errorToasts`:** off by default; `500` and `503` are no longer keys of
  their own by default but covered by `default`.
- **Failed inbox actions:** with no list on screen to show `actionError`
  (a mounted `<NotificationList>`, an open `<NotificationCenter>`, or a
  `claimActionErrors()` of your own), a failed action now raises an error
  toast (`inbox_update_failed`).

### Vue client (`./vue`)

- **`adonis-inertia-notifications/vue`**, the Vue 3 twin of `./react`, with
  the same exported names (a test keeps the two lists equal; the types
  differ only by `VueIconResolver` in place of `ReactIconResolver` and the
  composables' return types `UseNotifications`, `UseToasts` and
  `UseNotificationLabels`, and the `item` slot's payload `ItemSlotProps`):
  `<NotificationsProvider>`, `<Toaster>`, `<NotificationCenter>`,
  `<NotificationList>`, `<NotificationPreferences>`, `<PushDevices>`,
  `<NotificationHoursEditor>`, the building blocks (`<NotificationItem>`,
  `<ItemGroup>`, `<InboxHeader>`, `<SelectionBar>`, `<Tooltip>`), the
  composables (`useNotifications`, `useToasts`, `useSelection`,
  `usePreferences`, `usePush`, `useNotificationLabels`), `toast`,
  `runAction` and `initNotifications` on `@inertiajs/vue3`'s router and
  http client. Same markup, classes, ARIA, texts, keyboard and server
  rendering as React's, checked by scenarios that drive both clients.
  `vue` ^3.5 and `@inertiajs/vue3` ^3.11 are optional peer dependencies.
  The components are render functions in plain JavaScript (no `.vue`
  files, no build plugin).
- Render props are slots of the same name without `render` (`#item`,
  `#trigger`, `#header`, `#toast`…); `onItemClick`/`onAction` are the
  events `item-click(event, item)` and `action(event, item, index)` (the
  click first, so `.prevent` works); `open` and `selected` are
  `v-model:open` and `v-model:selected`. Composables return one read-only
  ref per field and plain functions, and throw outside a component's
  `setup`. Icons may be Vue components or VNodes. See the README's
  [Vue](README.md#vue) section.
- A Vue example app in `examples/vue` (AdonisJS 7, Inertia with Vue and
  SSR, SQLite, Transmit), in the repository only, not in the package.
- The framework-free parts of the React components (the toast facade, the
  list page's url and scroll, the panel session, the list's keys, the tail
  check, the snooze times, the busy timer, the hours editor's delayed save)
  moved into the shared client core, which both clients use. React's
  behaviour is unchanged.
- **Fix, the list page's url (React and Vue):** after a tab or chip click,
  a `preserveState` visit or `router.reload()` that Inertia ran before
  writing the list's own address made Inertia drop that write; the list
  stayed on the clicked tab while the address kept the old one, and
  clicking the tab again did nothing. `InertiaBindings.setUrl` may now
  return a promise that settles once Inertia is done with the visit
  (written or dropped; the built-in bindings do), and from then on the
  list follows the address bar. Bindings whose `setUrl` returns nothing
  keep the previous rule. A promise must settle only once the address is
  written or the visit dropped (Inertia's `onFinish`): an `async setUrl`
  that only calls `router.push` settles before Inertia writes the history
  entry, and the list goes back to the old tab for a moment.
- `setTranslations(table, { replace: true })`: the English defaults, then
  `table`; nothing of an earlier call stays. Without the option it still
  merges. A client-side language switch needs it (switching back to
  English with `{}` used to keep the previous language's texts); the
  README's advice now uses it.
- **Fix, `node ace configure`:** it threw "Cannot read properties of
  undefined (reading 'get')" before publishing a migration in a real app
  (ace does not boot the app for `configure`, so its config is not
  loaded). It now reads the migration folders from `config/database.ts`.
  When that file exists but fails to import (a failed env validation, for
  instance), configure stops with exit code 1, writing nothing; only an
  app without the file falls back to `database/migrations`.

### Announcements

Optional and off by default: an app without `announcements` in
`config/inbox.ts` reads nothing more, and its shared prop, counts and
items carry no new key. See [Announcements](README.md#announcements).

#### Added

- **Announcements (`announcements` in `config/inbox.ts`)**: a message
  published once for everyone, a tenant or a named audience, with an
  optional end, that each person sees in the notification center with a
  state of their own (read, seen, archived, snoozed, removed for them),
  including people who sign up later. Stored once in the new tables
  `inbox_announcements` (`announcementsTable`) and
  `inbox_announcement_states` (`announcementStatesTable`), joined to each
  read. Options: `audiences` (named predicates
  `(owner, ...params) => boolean | Promise<boolean>`), `broadcast`
  (default `false`), `spread` (default 1000 ms) and `audienceTimeout`
  (default 1000 ms, 1 to 60 000).
- **`inbox.announcements`**: `publish(message, options?)` (`audience`,
  `tenantId`, `expiresAt`, `key`),
  `update(idOrKey, message | null, options?)` (keeps the id and every
  person's state; only an explicit `null` clears an option),
  `withdraw(idOrKey)`, `find(idOrKey)`, `visibleTo(target)`,
  `scopeFor(target)` and `scopeForAction(target)` (`AnnouncementScope`,
  with its `owner`), `prune(days?)` and `forgetOwner(target)`, `enabled`.
  A message refuses the builders about one person or one delivery
  (`key()`, `once()`, `group()`, `collapse()`, `unlessReadWithin()`,
  `push()`, `toast()`, `quiet()`, `mention()`, `actor()`, `type()`/`from()`,
  an action with a result), and an option it does not know (`tenant`,
  or `key` in `update()`) is refused naming it. `key` is idempotent and global across tenants
  (another tenant's key throws); an empty or blank key is refused, and a
  key stays taken after its announcement ended, until it is pruned or
  withdrawn. `withdraw()` first ends the announcement for everyone (no
  read shows it, `find()` and `update()` no longer find it, its key is
  free, the open pages are told), then deletes the states at most 1000
  per transaction, each locking the announcement first, as prune does,
  and the row last; a withdrawal that stops midway is finished by the
  next `inbox:prune`.
- **Audiences fail closed**: only `true` shows; a throw, no answer within
  `audienceTimeout` (the late answer is dropped), another answer or a name
  gone from the config hides it, logged once an hour per audience and
  failure, with identifiers only. Each distinct audience with its
  parameters is called once per read entry point, at most 8 running at
  once, and `audienceTimeout` bounds all the calls of one read together
  (no call starts after it, so a hanging predicate never has more than 8
  calls running), asked in order of name (past roughly
  `8 × audienceTimeout / per-call latency` distinct audiences, the same
  tail is hidden on every read); the
  arrivals of the snoozes a read wakes count with that read's scope, and
  `inbox:unsnooze` builds one per owner.
- **Reads**: the lists, counts, revision, shared prop, `inbox.page()`,
  `GET /` and `GET /:id` include what the person sees (one cursor for
  both, an announcement in its place by id); `inbox.listEntries()`,
  `inbox.findEntry()`, `inbox.serializeEntries()`, `inbox.latestIds()`,
  `inbox.quietNow()` and the type `InboxEntry`. `inbox.list()` and
  `inbox.find()` stay notifications only. A category switched off for the
  inbox hides an announcement of that category; an announcement leaves
  every list and count at `expiresAt`, an exact instant (stored as epoch
  milliseconds: no millisecond dropped, no daylight saving hour, on every
  database).
- **Actions**: read, unread, seen, archive, unarchive, snooze, unsnooze
  and delete (removed for that person) on the single, batch, "mark all"
  and `/seen/items` routes and on `mark()`, `snooze()`, `unsnooze()` and
  `markAll()` (each takes an optional scope); `complete`, `mute` and
  `unmute` answer 404 for an announcement. A snooze ends with it back in
  its own place. Only a definite "no" is a 404: an id whose audience
  threw or timed out in that read (unless it ended, was withdrawn or
  removed by the person, or has a category they switched off), or any id that is not a notification
  while the action's scope could not be read, answers 503 on `GET /:id`,
  the item actions and `open`, so the client keeps the row and shows a
  failed action.
- **Real time** (with `broadcast: true`): one id-only message
  (`AnnouncementMessage`) after the outermost commit, on
  `notifications/announcements` or
  `notifications/tenants/:tenant/announcements`, authorized for any
  resolved owner (the tenant channel for its own tenant only);
  `InboxBroadcaster.announced?()` and `announcementChannelsFor?()`;
  `TransmitBroadcaster` implements both.
- **Wire**: `InboxItem.announcement` and `InboxItem.expiresAt`,
  `InboxCounts.nextExpiry`, `InboxSharedProp.announcements`
  (`InboxAnnouncementSettings`: `{ channels, spread }`),
  `ItemResponse.quiet`, `AnnouncementMessage`. All absent while
  announcements are off.
- **Client**: the store follows the announcement channels, waits a random
  part of `spread` (of at least 5 s in a hidden tab, whose timers the
  browser fires on whole-second wake-ups; a fresh wait within `spread`
  once it comes to the front), fetches the announcement (a 404 is "not for me",
  silent; several within one wait one after the other), takes it out at
  once when withdrawn and at its end (a timer on the server's clock,
  armed again when the page comes back to the front after it slept
  through its time; a counts read that fails then is tried again after a
  backoff), ends its snooze in place, shows no arrival toast for it and
  plays the browser alerts (closed again when it is withdrawn or ends).
  With realtime on for the notifications and the announcements' broadcast
  off, a counts read whose newest entry is an announcement the lists lack
  reloads them. An action answered 404 on an announcement the server no
  longer shows the person drops it quietly and reads the counts ("Remove"
  counts as done). An edit that brings an archived copy enters a loaded
  Archived list. The item has a megaphone, an "Announcement:" prefix for
  screen readers, `data-announcement="true"` and "Remove" in place of
  "Delete", no mute control. New texts `inbox_announcement` and
  `inbox_announcement_remove`.
- **Client types** an app's own fakes or wrappers meet: `InboxApi` gains
  `receiveAnnouncement(msg)` (required), `InboxSharedState` gains
  `announcementChannels` and `announcementSpread` (required),
  `InboxApiOptions` gains `random` and `page` (`InboxPage`), and
  `InboxItemLabels` gains `announcement` and `announcementRemove`.
- **Commands**: `node ace inbox:announce <title>` (with `--body`, `--url`,
  `--icon`, `--category`, `--audience name:p1,p2`, `--tenant`,
  `--expires 30m|12h|7d|ISO` and `--key`) and
  `node ace inbox:announcements:withdraw <idOrKey>`; `inbox:prune` deletes
  the ended announcements and those older than `pruneAfterDays`, read or
  not, with every person's state, at most 1000 states per transaction,
  each locking the announcement row first (an announcement read by many
  never holds the locks of one unbounded delete), and ends each one still
  live before its first state goes (nobody sees it come back unread
  meanwhile); the search for states
  whose announcement is gone runs on SQLite only, where the foreign key
  may not be enforced. An end past the year 9999 is refused.
- **Testing** (`./testing`): `assertAnnouncementVisible` and
  `assertAnnouncementHidden`.
- **Errors**: `E_INBOX_UNKNOWN_AUDIENCE` (500), `E_INBOX_ANNOUNCEMENTS_OFF`
  (500), `E_INBOX_ANNOUNCEMENT_KEY_BUSY` (503).
- **Migration**: the create migration makes both tables; an older install
  gets `<time>_inbox_announcements.ts` from `node ace configure`.
  `expires_at` is a `BIGINT` of epoch milliseconds.

#### Changed

- **MySQL: every table of the package is binary** (`utf8mb4_0900_bin`,
  MySQL 8.0.17 or later; MariaDB unsupported for this), in the create
  migration and every migration it publishes: tenants, owners, keys,
  groups and categories compare exactly, as on PostgreSQL and SQLite (with
  MySQL's default collation tenant `Acme` read tenant `acme`'s rows, and
  `key('Promo')` replaced `key('promo')`'s). Tables created before keep
  their collation until converted (`ALTER TABLE ... CONVERT TO`, see the
  README's Install; it rebuilds the table and holds its writes meanwhile).
- **Digests: a race fixed.** A row stored between the hold's check and its
  insert left the held item unmarked, so an `unlessReadWithin` mail could
  go out for a row deleted right after the send. The hold now checks again
  after its insert. A row stored and removed within the same instant as
  the send can still be mailed (documented).
- **Realtime: both announcement channel patterns are always registered**
  by `authorizeInboxChannels` (four patterns in all), and refuse everyone
  while announcements or their `broadcast` are off: an unregistered
  pattern is an open channel in Transmit.
- **The serializer sends an announcement's `snoozedUntil` only while its
  snooze runs** (a past one is `null`), so a client never holds an
  announcement whose snooze ended as snoozed. Notifications are unchanged.
- **The revision** gains a part for the announcements the person sees
  (`…~a.a.a.a.lo.hi`), absent when they see none. It stays opaque.
- **`GET /:id`** of an id that is not a notification looks it up as an
  announcement on the primary, with its scope (audiences and preferences)
  built there, and reads the counts once, there. A notification's counts
  are read after its lookup (looked up again when it was snoozed, since
  the counts' wake may give it a new id, only when its snooze was due, so
  a running snooze costs what it did before); a 404 reads no counts.
- **"Snoozed until" in a 24-hour locale** keeps the hour's two digits in
  every form: pt showed "dom., 02:11" with a weekday but "2:11" once the
  time was today (and "seg., 23 de nov., 9:00" with the date).
- **README (Realtime with Transmit):** each tab holds its own Transmit
  stream; over HTTP/1.1 a 7th tab of the app never loads, so serve it over
  HTTP/2.
- **Client, realtime live: an unsnooze or an unarchive made elsewhere**
  (another browser, a script, a job) brings the row back into an open
  list. Its message names an id no list of the tab held, so nothing put it
  back; now the rise of the counts' `visible` reloads the lists read with
  fewer rows, once, as without realtime. Notifications and announcements.
- **Logs**: with announcements on, a failed broadcast count or shared
  prop logs a database error without its statement and bindings (the
  stored audiences among them): its name, codes, schema names, the
  driver's reason and the stack's frames; so does any error whose message
  has knex's `<statement> - <reason>` shape (a connection dropped or timed
  out during a query carries no driver field). Any other error (a resolver's,
  the transport's) is logged whole, and with announcements off every
  error is, as before. An error `GET /` or `inbox.page()` throws reaches
  the app's exception handler unchanged.

### Digests and notification hours

All optional and off by default: an app without `digests` and
`notificationHours` reads nothing more on a send or a save, and its
preferences answer and shared prop are those of before. See
[Digests](README.md#digests), [Notification hours](README.md#notification-hours),
[`unlessReadWithin`](README.md#waiting-for-a-read-unlessreadwithin) and
[Time zones](README.md#time-zones).

#### Added

- **Digests (`digests` in `config/inbox.ts`)**: per category
  (`digest: true`) and tenant, a user picks "Instantly", hourly, daily or
  weekly; the mail of a `withInboxRules()` class with an inbox message is
  held in the new table `inbox_digest_items` (`digestTable`) and sent as
  one `InboxDigestNotification` (HTML and text, translated with the
  `inbox.digest_*` keys) at the next full hour, at `time`, or at `time` on
  `weekday`, in the person's zone. Options: `url`, `notifiableOf`
  (required), `channels`, `frequencies`, `time`, `weekday`, `timezone`,
  `inboxUrl` and `preferencesUrl` (a string or a function of the owner),
  `notification` (a subclass of the app's), `redeliver`, `lease`, `batch`.
  `digests` needs `preferences`; `digests: false` is off.
- **During a pause and outside the notification hours, the mail waits**
  (with `digests`): every category but locked ones and `critical`, until
  the pause ends or the hours start, then its digest if it has one. It
  comes out as the digest mail, so what the class's own mail carries
  beyond its inbox message (a one-time link, an attachment) is lost: such
  a class uses `{ hold: false }`, a locked category or `critical`.
- **`withInboxRules(Base, { hold: false })`**: a class that is never held
  and never waits. A send that names its own target for a held channel
  (`.via({ mail: { to } })`) sends that channel at once: the targets are
  read from Facteur's `facteur:notification:sending` event on the app's
  emitter, so an app that fakes that event, or gives Facteur another
  emitter, uses `{ hold: false }` for such a class.
- **The sender**: `inbox.digests.sendDue({ now?, limit? })` answers
  `{ owners, sent, left, failed, moved }`; `node ace inbox:digests:send
[--limit=N]` runs it (every minute, by cron or the app's scheduler).
  Claims with a token and a lease (portable, concurrent senders are safe),
  checks again (preferences, removed rows, mutes but for mentions, reads
  of `unlessReadWithin` items), sends at least once, backs off 1, 2, 4…
  minutes (at most 60) on failure, keeps a digest that ran no channel
  (warned on the first try, then once a day of tries). A `now` behind the
  server's clock judges what is due; leases run from the later of the
  two. `notifiableOf` answering `null` (strictly) forgets the owner's held
  items, logged at warn; `undefined` or a non-object is a failure, kept
  and tried again. On MySQL, a deadlock met while holding or marking
  inside the app's transaction fails the channel, so the send hears it.
  `inbox.digests.reschedule(target, { category?, timezoneChanged? })`,
  `inbox.digests.forgetOwner(target)`,
  `inbox.digests.forgetOwnerIn(target)` (that tenant only),
  `inbox.digests.held(target)`. A send again that the class's own
  `shouldSend()` refuses, before or after `super`, is forgotten quietly.
  `InboxDigestItem.id` is a number on every database; the
  event `inbox:digest_sent` (`{ target, count, channels }`); `inbox:prune`
  also prunes held items.
- **Notification hours (`notificationHours`)**: up to 4 ranges a day per
  person, off until they turn them on; outside them arrivals are quiet
  (no toast, sound or push). **`timezoneOf(owner)`** at the top of the
  config; else the browser's zone, saved with each frequency or hours
  change; else `digests.timezone`. `notificationHours` needs
  `preferences` (the person turns them on there). Luxon is an optional
  peer dependency, imported only with digests or hours on.
- **`InboxMessage.unlessReadWithin(minutes, channels)`**: the mail (the
  class sent again through `digests.redeliver[options.name]`) or the push
  goes only if the item is still unread after that many minutes; with a
  digest frequency the mail goes into the digest unless read.
  `getReadDelay(channel)`, `getWaitingChannels()`. A later send of the
  same `key()` takes over a waiting mail only when its own mail is held on
  that channel; otherwise the waiting mail still goes (two mails rather
  than none).
- **`node ace inbox:digests:send`** prints the run's counts as one JSON
  line after its summary; it exits 0 also when sends failed (retried).
- **Preferences**: `PreferencesResponse` gains `frequencies`, each
  category's `frequency`, `notificationHours` and `timezone` (the zone the
  hours and digests run in: the hook's, else the one saved), and each
  channel's `digest`; `PreferencesUpdate` takes `frequencies`,
  `notificationHours` and `timezone`. A save is one transaction:
  `E_INBOX_INVALID_PREFERENCES` (422, with the field) and
  `E_INBOX_PREFERENCES_BUSY` (503). `inbox:preferences_changed` carries
  `frequencies`, `notificationHours` and `timezone` when they changed.
- **Client**: the store's `setFrequency()` and `setNotificationHours()`
  (also on `usePreferences()`), its `loadOnce()` (joins the load on its
  way, so components mounting together send one `GET /preferences`), the
  Frequency column of
  `<NotificationPreferences>` (and its `hoursEditor` prop), the
  `<NotificationHoursEditor>` component (a typed time is saved after a
  half-second pause, when the focus leaves the day, on unmount, and when
  the page is hidden or goes away), the framework-free view models
  (`frequencyCell`, `hoursView`…), and new `inbox_preferences_frequency_*`,
  `inbox_preferences_hours_*` and `inbox_preferences_zone_refused` texts.
- **Testing** (`./testing`): `assertHeldForDigest`,
  `assertNothingHeldForDigest`, `assertDigestSent`, `assertNoDigestSent`,
  `assertDigestFrequency`, `assertWithinNotificationHours`,
  `assertOutsideNotificationHours` and `sendDueDigests`. A digest
  subclass's builder is recognised whether a method or a class field (the
  sender sends with a thin subclass that keeps the class's name), and the
  inbox manager reads `Date.now()` at each call, so a test that fakes the
  clock drives the app's own scheduler.
- **Migration**: the create migration makes `inbox_digest_items` (its
  `id` a `bigIncrements`); an older install gets `inbox_digest_items` from
  `node ace configure`. Every date column of the migrations is now a
  `dateTime` (DATETIME on MySQL: nothing ends in 2038; Postgres and SQLite
  are unchanged); tables an earlier version created keep their columns.
- **Boot**: a `digests.notification` class without the `deliverBy` entry
  of a digest channel fails the boot (`E_INBOX_INVALID_CONFIG`), as one
  without its `as<Channel>Message()` does.

#### Changed

- **`localeOf(owner)` moves to the top of the config**: the language of a
  person's texts (their pushes now, their digest later), a locale or
  `undefined` for the default. `push.localeOf` stays as an alias of it;
  setting both fails at boot (`E_INBOX_INVALID_CONFIG`, "use only the
  top-level `localeOf`"), and so does a hook that is not a function,
  naming its key. The resolved config carries it as `localeOf` (`null`
  without a hook); `ResolvedInboxPush` no longer has `localeOf`.
- **`inbox.localeOf(owner)`** answers the person's language as the hook
  says; a hook that throws or rejects is logged with the owner and the
  error's name (never its message) and the default locale is used.

### Browser alerts and web push

Both are optional and off by default: an app that passes no `alerts` gets
no listener, observer, lock or audio, and its title is never touched; an
app without a `push` block reads nothing more on a send, its push routes
answer 404, its shared prop has no `push` key, and no service worker is
registered. Web push is sent by the package itself, on `node:crypto` and
`fetch`: no new dependency. See [Browser alerts](README.md#browser-alerts)
and [Web push](README.md#web-push).

#### Added: browser alerts

- **`initNotifications({ alerts })`** with `titleCount` (the unread count
  in the tab's title, re-applied after Inertia replaces the `<title>`),
  `appBadge` (`navigator.setAppBadge`), `desktopNotifications` (a system
  notification while no tab of the app is visible; a click focuses the tab
  and opens the item), `sound` (`true` for a built-in chime, or a URL) and
  `soundInterval` (at most one sound per 2000 ms by default). Sound and
  system notifications come from one tab, elected with the Web Lock
  `adonis-inertia-notifications` (the visible tab without Web Locks), and
  only for non-quiet real-time arrivals: a paused user's title and badge
  count, nothing sounds or pops up. `client.configure({ alerts })` changes
  them at runtime (an option left out keeps its value); an invalid
  `soundInterval` throws a `RangeError`.
- **`requestNotificationPermission()`**, from `./client` and `./react`
  (with the `AlertsOptions` type): asks from a click, resolves `'denied'`
  without the Notification API.
- A system notification closes when its item is read, archived, deleted,
  retracted, snoozed or completed (here, in another tab or through
  realtime), when its item comes back under a new id, when nothing is
  unread, on a user switch or logout, when `desktopNotifications` turns
  off, and when the alerts stop. After a user switch, or once the system
  notifications are turned off, a click on an earlier one opens nothing.
- Its tag is the item's thread (`pushTagOf`), so the push of the same
  thread replaces it; it closes by the item it carries, never by the tag
  alone. While the push worker is active it is shown through its
  registration (a click goes the way of a push's); one still being shown
  when the user switches is closed once it shows.
- One set of alerts per window: a second copy of the package that turns
  an alert on replaces the first; one with every alert off changes
  nothing.
- **Translation `inbox_title_count`**: `'({count}) {title}'`, with
  `{count}` capped at "99+", `{number}` and `{title}`.

#### Added: web push on the server

- **Config `push`** (`publicKey`, `privateKey`, `subject`, `url`, `icon`,
  `preview`, `ttl`, `urgency`, `hosts`, `concurrency`, `dispatch`,
  `ownerOf`) and `pushTable` (default `inbox_push_subscriptions`). The
  resolved `privateKey` is not enumerable, so a printed config never shows
  it. A block whose `publicKey`, `privateKey` and `subject` are all unset
  or empty is off, with one boot warning; with only some of them set, the
  boot fails naming what is missing; keys that are not one P-256 pair stop
  the boot with the fix (`node ace inbox:push:vapid`), never quoting a
  key. The keys are read padded or in the standard base64 alphabet too, and
  resolved to unpadded URL-safe base64 (the form browsers give back), so
  such a key subscribes and sends. `push.icon` must be an absolute
  `https://` URL without a user name.
- **The table `inbox_push_subscriptions`** (no tenant column: a device is
  the person's, in every tenant), in the create migration, and published
  by `configure` for an app that has an older one.
- **Routes** in the group: `POST /push/subscribe` (`refresh: true` saves
  only a device of the user, found by its endpoint whatever the device
  cookie says, or, for an endpoint no device has, the device the cookie
  names; it writes the cookie again, never moves another owner's device
  (the write itself is conditional on the owner, so a concurrent subscribe
  of another person keeps the endpoint; `refresh: true` in the context of
  `inbox.push.subscribe()` does the same; what it answers is read back on
  the write connection, never a read replica),
  and answers `{ subscribed: false }` otherwise, so a changed `APP_KEY` or
  cleared cookies keep the same user's push), `POST /push/unsubscribe`,
  `POST /push/release` (removes the device of that exact endpoint, whoever
  owns it), `GET /push/devices`, `DELETE /push/devices/:id`; and outside
  it, public, `GET {prefix}/push/worker.js`. The device cookie
  `inbox_push_device` (signed, `httpOnly`, `sameSite: lax`, one year).
  Endpoints must be `https`, on `push.hosts`, at most 2048 characters, with
  no user name, port or fragment (`E_INBOX_INVALID_PUSH_SUBSCRIPTION`,
  422). A person keeps their 20 most recently active devices.
- **The shared prop's `push`** (`{ publicKey, worker, subscribed, owner,
preview, genericTitle? }`), only
  while push is on; `subscribed` is read on the write connection.
- **A push column in the preferences**, declared by the app
  (`push: { label: 'Push', via: ['push'] }`); a column covering `push`
  without the `push` block is a boot error. While push is off (its keys
  unset), a column covering only `push` is left out of the listing and a
  save to it is ignored; its stored choices stay for when push is on.
- **`push.localeOf(owner)`** (now an alias of the top-level `localeOf`,
  see "Digests and notification hours"): the language of a person's pushes (a
  locale, `undefined` for the default), asked once per pushed
  notification and only when the person has a device, also on
  `deliver(job)`; a hook that throws is logged and the default locale is
  used.
- **`InboxMessage.push()`**: once the row is committed, a push to each of
  the recipient's devices (Declarative Web Push, RFC 8291 `aes128gcm`,
  VAPID RFC 8292), not awaited by the send. Never for a quiet arrival
  (`quiet()`, a pause, over the throttle), a category switched off for the
  inbox or for the push column, a muted thread, a repeated `once()`, a
  rolled-back send (savepoints included) or a wake; a pause never quiets a
  locked category or a critical notification, so they push during a pause
  (`.quiet()` and the throttle still quiet them, and then they do not push).
- `POST /push/subscribe` takes `applicationServerKey`, the key the
  subscription was made with (a P-256 point, 422 otherwise), and stores
  the device with it (the current key when it is left out). One that is
  not the current key answers 409 `PushKeyChangedResponse`
  (`{ message, reason: 'vapid-key-changed', publicKey }`, the wire
  constant `PUSH_KEY_CHANGED`) and stores nothing, so the page subscribes
  again with the current key; `inbox.push.subscribe()` refuses it with
  `E_INBOX_INVALID_PUSH_SUBSCRIPTION`, and `inbox.push.keyChanged(key)`
  tells it.
- `push.dispatch(send, job)` to run the sending yourself: `send` in this
  process, or `job` (`PushJob`, plain JSON: the owner, the row's tenant and
  id, `critical`; nothing secret) stored by a persistent queue whose worker
  calls `inbox.push.deliver(job)`, which reads the row again (gone, read,
  archived or quiet: nothing; the owner's push preference again unless the
  row's category is locked, read again, or the job says `critical`) and
  sends as a direct push does; it rejects only what is not such a job. Call
  `send()` or `deliver(job)` for a push, never both (it would push twice);
  `deliver(job)` is not counted by `settled()`. A hook that throws, or
  returns a promise (or thenable) that rejects, is logged as a push that
  may not have been sent (the hook may have run `send` before it failed;
  return the queue's promise; one the hook discards with `void` is out of
  reach). And
  `push.concurrency` (default 50): the default dispatcher runs at most that
  many sends at once per process, each one notification to all of a
  person's devices (up to 20 requests); the others wait in memory, in
  order (each send reads its row again right before it goes out, so one
  read, archived or deleted while it waited pushes nothing; that read, and
  the one of `deliver(job)`, runs on the write connection, so a read
  replica that has not applied the insert yet does not drop the push), and a queue past 10 × `push.concurrency` is logged (again at most
  once a minute). `inbox.push.settled()` waits for every push dispatched,
  queued or running; a push of a send in a transaction is dispatched when
  the transaction commits, so call it after the transaction (inside, it
  resolves without those pushes; it never waits for a transaction).
- `push.preview: 'generic'` (the `inbox.push_generic_title` text, no body,
  no avatar). The link is the package's `open` route as the router builds
  it, after `push.url` (its path kept, only for an app behind a proxy that
  adds a sub-path the router does not know; an app that prefixes its own
  routes must not set it, the router already puts the prefix in), else
  after the origin of the page the device subscribed from; a link the
  router cannot build falls back to `routePrefix`, logged once.
- Devices a push service answers 404 or 410 for, and expired ones, are
  removed; one made with another VAPID public key is skipped and logged
  once per send ("must subscribe again"; the stored key is read the same
  way as the config's, so a device stored with the key as written, padded
  or in the standard alphabet, still receives); one whose host left
  `push.hosts`, or with no base for its link, is skipped and kept.
  Redirects are never followed; at most 4 KB of a refusal's body is read.
  A 400, 401 or 403 is logged and the device kept (a wrong VAPID setup
  must not delete every device); a 429, a 5xx, a timeout or a network
  error is logged and not retried, and `inbox.push.deliver(job)` resolves
  then too, so a queue does not retry it either.
- Failure log lines (`warn`) carry `{ subscription, status, reason }`: the
  device id, the push service's status (or `null`) and its reason (its JSON
  `reason`/`message`/`error.message` or its text, at most 200 characters),
  with the endpoint, its path and any part of it of 16 characters or more
  replaced by `[endpoint]`; never a key, the auth secret or the VAPID token.
- **Shared browsers:** with push on, the package listens to the session
  guard's `session_auth:logged_out` and `session_auth:login_succeeded` (by
  name: no `@adonisjs/auth` import). On a sign-out, the device this
  browser's cookie points to is removed, whoever owns it, and the cookie is
  cleared on the sign-out response. On another user's sign-in that device
  is removed at once; the browser keeps a stale cookie, which every route
  reads as "no device", until a route that owns it runs. The same user
  signing in again keeps it, and a remember-me sign-in on a later request
  changes nothing. An admin who impersonates a user loses their own device
  on that browser.
- `push.ownerOf(user, { guardName })`: who a signing-in user is, as
  `{ type, id }` (or `null`). Defaults to the user's `inboxTarget()`, else
  `notifiableType` and its `id`. The `type` must equal the stored
  notifiable type exactly; the `id` is compared as `String(id)`. An app
  that set `resolveNotifiableUsing()` without it is warned once, when the
  app is ready in the `web` process (or at the first sign-in, for a
  resolver set later). A user that cannot be named counts as someone else.
- `inbox.push` (`PushManager`): `subscribe`, `unsubscribe`, `release`,
  `devices`, `removeDevice`, `hasDevices` (read on the write connection:
  a push is held only for a person with a device), `device`, `forgetDevice(ctx)`
  (a sign-out for an app's own flows: clears the cookie on that response,
  resolves once the device is removed, tries a failing delete three times
  before it logs it, so a flow that awaits it may wait for all three,
  never rejects), `forgetOwner(target)`
  (every device of a person, for an account deleted), `send`,
  `sendTest`, `settled`, `enabled`. `settled()` also waits for the
  listeners' deletions. From the root: `buildPayload`, `encrypt`,
  `vapidHeader`, `pushTopic`, `pushTagOf`, `PushResult` (with `skipped`),
  `PushSubscription`, `PUSH_DEVICE_COOKIE`, `MAX_PUSH_DEVICES`,
  `LOGIN_SUCCEEDED_EVENT`, `LOGGED_OUT_EVENT`.
- Wire: `InboxSharedProp.push` (`InboxPushSettings`: with `preview`, and
  `genericTitle` under `'generic'`, so the page's own system notification
  of a hidden tab shows the generic title alone too), `InboxItem.tag`
  (optional: `k:` for a keyed item, `g:` for a collapsing one, else its
  id), `PushSubscribeRequest`, `PushSubscribeResponse`,
  `PushEndpointRequest`, `PushDevice`, `PushDevicesResponse`,
  `PushPayload` (its `data.id` is absent from the test push).

#### Added: web push in the browser

- **The service worker** (`{prefix}/push/worker.js`, scope
  `{prefix}/push/`): always shows a push (titled with the site's hostname,
  under the fixed tag `adonis-inertia-notifications:fallback`, when it
  cannot read one; under the push's own tag when the browser refuses to
  show it as sent), silently while a window of the app is focused; a click
  asks a window of the app to open the item's link with Inertia, else
  opens one after 500 ms. Only links of its own origin without a user name
  or password are opened (else the app's root). The page takes a visit
  only from the package's worker with the page's origin, and a "shown"
  message (which can only close a push) also without a `source`.
- **`client.push`** and **`usePush()`** (`enable`, `disable`,
  `loadDevices`, `removeDevice`, `deviceState`): `enable()` asks for the
  permission first, from the click; nothing asks on load.
- **The check of each page:** the subscription the browser holds is saved
  again with `refresh: true`. Only an answer `{ subscribed: false }`
  releases it (`POST /push/release`, then the browser's `unsubscribe()`,
  and every notification of the worker on screen closes); any other
  answer, an error or no answer leaves it alone. A device the server knows
  whose subscription has an older VAPID key gets a new one (the server's
  device and cookie stay until it is saved; a save that fails shows
  "failed" with a retry that saves what the browser holds, never off);
  nothing else is ever subscribed without a click. Every subscribe, refresh, unsubscribe
  and release runs under the Web Lock `adonis-inertia-notifications:push`.
- **`<PushDevices>`** (`./react`, with `PushDevicesProps`: `labels`,
  `classes`, `locale`): the device control and the other devices on their
  own. `<NotificationPreferences>` renders it alone while preferences are
  off and push is on (after hydration; nothing on the server), and nothing
  while both are off.
- **The device control and the other devices** below the preferences
  table (`data-inbox-push-device`, `data-state`, a live region that tells
  changes only), with `pushDeviceView` and `otherPushDevices` in
  `./client`, the `inbox_push_*` texts, `PushLabels` in `labels` and the
  `push` key of `classes`. On an iPhone or iPad outside the Home Screen it
  says how to add the site there (`home-screen`) only when the page links a
  web app manifest; without one it is `unsupported` (no control), as the
  Home Screen would open a Safari tab again.
- **Push needs the in-app channel:** `receives()` and the table's push
  switch (disabled, `inbox_preferences_needs_inbox`) follow the category's
  in-app choice.
  The disabled switch is named "Turn on {inbox} to use {channel}"
  ("Turn on In the app to use Push").
- Another person or a sign-out closes every notification of the push
  worker on screen; a tenant switch of the same person changes nothing for
  push (the shared prop's `push.owner`, an opaque key of the person, tells
  them apart; a server without it falls back to the inbox's `identity`),
  and `client.destroy()` closes and releases nothing. The push store's
  requests are its own, so the inbox's switch does not abort them. The last
  person is remembered across pages without push (a signed-out page from
  history): the next page of another person still closes their pushes.
- After a 409 `vapid-key-changed`, the page uses the key the server told it
  instead of its prop's; "Turn on" handles that answer as the check of each
  page does (one replacement, then `failed`), and a retry saves the
  subscription the browser holds without removing the server's device.
  Once a replacement is saved, the page posts `/push/unsubscribe` for the
  OLD endpoint only (a failure is ignored), so the owner keeps one row;
  `/push/unsubscribe` forgets the device cookie only when it names that
  endpoint (or none). Turning push off on a device posts `current: true`
  with the browser's endpoint: the user's device the cookie names goes too
  when it is another one (the endpoint before a renewal by the push
  service), and the cookie is forgotten; another user's device never.

#### Added: commands

- `node ace inbox:push:vapid`: generates one VAPID key pair and prints the
  three `VAPID_*` lines, their `start/env.ts` declarations and the `push`
  block of `config/inbox.ts`. It writes no file (the reference writes
  `.env`), so it has no `--force`.
- `node ace inbox:push:check`: checks that push is on (says plainly when it
  is off because no key is set), the keys, the subject (a warning for
  `localhost` or `example.com`, which Apple refuses), the table, the worker
  route and its file, the push preference column (a warning), the base of
  the links (`push.url`, else each device's origin; with no device yet, a
  fresh deploy, it passes: nothing to check until one subscribes) and
  `push.ownerOf` (the boot's warning). Says the
  fix of each failure, and exits with 1 when one fails. It boots the app
  itself, so keys that stop the boot are reported as a failed check.
- `node ace inbox:push:test <id>`: sends a test push (no inbox row,
  translatable `inbox.push_test_title` and `inbox.push_test_body`, opening
  the app's root, no item id) to every device of that owner, waits for it,
  and prints one line per device: browser and platform, the push service's
  host (never the endpoint), the status and what became of it: accepted,
  refused, removed, skipped or failed. Exits with 1 when the owner has no
  device or no device accepted it. `inbox.push.sendTest(target)` is the
  same send from code.

#### Added: testing

- `fakePush(inbox)` in `./testing`: records each push instead of sending
  it (`recorded()`: owner, device id, the payload as it would be sent,
  after the real sender's rules for each device, and `source`, what it was
  built from: the row's id, type, category and its title as the message
  gave it, with its values and untranslated), runs pushes at once rather
  than through `push.dispatch`, and with a `push` block whose keys are
  unset turns push on with a pair generated once per process (the routes,
  the worker route and the sign-in and sign-out listeners then work as
  with keys, so a suite needs none);
  `restore()` waits for the pushes in flight. One fake at a time per inbox:
  a second `fakePush()` before `restore()` throws. It records at dispatch: under a global test
  transaction, a send made in a transaction of its own is not pushed during
  the test, and when the global transaction commits
  (`db.commitGlobalTransaction()`) it is pushed then (its row re-checked on
  a connection usable after the commit, not on the finished transaction).
- `assertPushed(assert, fake, target, titleOrPredicate)`,
  `assertNotPushed(…)` and `assertNothingPushed(assert, fake)`: they wait
  for the pushes in flight, and their messages say what was pushed
  instead. A title matches the title sent, the message's title as it gave
  it, or that title formatted untranslated, so a push sent under
  `preview: 'generic'` or a translated title is still found; a failure
  names both (`"Invoice {number} paid" sent as "New notification"`).
- `createPushSubscription(inbox, target, overrides?)`: stores a device
  with a generated key pair and returns its private key and auth secret,
  to decrypt a real send.

#### Changed

- `GET {prefix}/:id/open` finds the item in any tenant of its owner (still
  filtered by the owner's type and id): a push or an e-mail link of one
  tenant works while another is current. The current tenant is searched
  first, as before; the read is announced to the item's own tenant.
- `GET /:id/open` answers an Inertia visit (`X-Inertia`) to a url on
  another origin with Inertia's external location (409 with
  `X-Inertia-Location`, through `ctx.inertia.location()` when present), so
  the client navigates the whole window; a same-origin url and a request
  that is not Inertia's are redirected as before.
- A preference that cannot be read for the push is logged and the push is
  sent, as for every channel.
- `<NotificationPreferences locale>` is used: the language of the device
  list's times.
- The command modules import the package's server code only when they run,
  so listing commands (every `node ace …`) loads nothing but Ace.

#### Differs from inertiaui/notifications

- An elected tab that goes to the background keeps the lock and says so
  on the `BroadcastChannel` `adonis-inertia-notifications` (a message of
  its own, `{ type: 'adonis-inertia-notifications:alerts-hidden' }`, which
  the cross-tab relay ignores); a visible tab that hears it takes the lock
  with `steal`. So a system notification only shows when no window of the
  app is visible. Without `BroadcastChannel`, the reference's behaviour.
- The sound window is measured on the tab's monotonic clock and shared by
  the tabs of the device through `localStorage` (per tab when storage is
  blocked); a sound the browser refused does not use it up; a user switch
  starts it over. The reference plays one sound per arrival.
- The push rides the inbox channel (`InboxMessage.push()`), sent after the
  commit by the package itself, not by a queued job; devices are the
  person's in every tenant; the tag is the thread's, not the id; the push
  column is declared by the app; the page releases a subscription the
  server does not know as the user's, and never subscribes a browser by
  itself; `inbox:push:vapid` prints the keys instead of writing `.env`;
  invalid keys stop the boot instead of failing each page.

#### Known limits

- A session that expires without a sign-out keeps receiving its user's
  pushes in that browser until someone signs in or out there:
  `push.preview: 'generic'` hides their content.
- A browser that lost its subscription (site data cleared, the browser
  dropped it) shows "off" and is not subscribed again by itself; its row
  stays listed as a device in the user's other browsers until a push to it
  is refused (404 or 410), or the user removes it.
- A visible window the user never clicked in can take the alerts'
  election and stays silent until clicked (browsers' autoplay rule).
- Nothing of this stage has run in a real browser or against a real push
  service yet (see
  [Browser support and what was verified](README.md#browser-support-and-what-was-verified)).

#### Migration steps for an existing install

**The `inbox_push_subscriptions` migration is required before you deploy
with `push` configured.** Run `node ace configure
adonis-inertia-notifications` again: next to a create migration that lacks
the table it publishes `<time>_inbox_push_subscriptions.ts`, once (or copy
`stubs/make/migration/inbox_push_subscriptions.stub`), then
`node ace migration:run`. Without it the push routes answer 500 and every
push fails (logged; the notifications are still stored). Apps with their
own locale files add the new client texts (`inbox_title_count`,
`inbox_preferences_needs_inbox`, `inbox_push_*`) and, with i18n, the server
texts `inbox.push_generic_title`, `inbox.push_test_title` and
`inbox.push_test_body`.

### Arrival without realtime: the `latest` mark

- **`InboxCounts.latest`**: the largest id that is not archived and not
  snoozed past now, read in the same statement as the other counts (no
  query of its own), for the owner in the tenant. Ids sort by time, and a
  snooze that ended or a keyed send that replaced a row gives it a new id,
  so the mark moves up exactly when something new shows on top of the
  list; a running snooze is left out, as the list leaves it out.
- **`InboxCounts.visible`**: how many rows the inbox list holds (the same
  rows as `latest`), in the same statement. An item unarchived or
  unsnoozed by hand keeps its id, so it moves this and not `latest`.
- **`inbox.page()` carries `latest` and `visible`** (and so do
  `NotificationListPageProps`, `NotificationListInitial` and
  `InboxViewInitial`, optional there), read before the rows: rows a page
  primed go by these, never by the shared prop's, which is read after the
  rows (an arrival in between would be credited to rows that lack it). Rows
  from a server that sends none start with no mark and reload once on the
  first counts that carry one.
- **Client store, without realtime:** each list keeps the mark it was read
  with (rows a page primed go by their page's marks). Any answer carrying
  counts (a poll, `refresh()`, a write, `mutes()`, a next page, a tail
  check, another list's page) with a newer mark reloads the lists read with
  an older one, once, with their tail to verify. It waits for the page reads
  in flight and for the own writes in flight, at most until the poll after
  the one that first carried the mark. A list's mark only rises with its
  own page reads: a row learned otherwise (moved to the top, found by an
  item fetch; an own unarchive of an item newer than the mark) costs one
  reload, never a missed arrival. An own action that brings no item back on
  top never reloads; a reload whose page carries the same mark starts no
  other; a reload that fails is tried again on the next answer. Each list
  also keeps the `visible` number it was read with (set only by its own
  page reads, never above an answer that came while the page was out,
  lowered by any answer with fewer rows, also while realtime is live; an
  answer without the number changes nothing); any answer with more rows
  reloads it once, like a newer mark: an item unarchived or unsnoozed by
  hand elsewhere shows, whatever was read in between, and an own unarchive
  or unsnooze costs one reload of each loaded list. A row archived,
  snoozed or deleted (here or elsewhere) and another unarchived or
  unsnoozed by hand elsewhere, both between two answers, cancel out: the
  list shows the change at the next navigation. Arrivals heard before the realtime channel first
  goes live reload the lists then; with realtime live nothing of this runs.
  This replaces the unread arithmetic, which left four narrow windows: the
  counts `refresh()` (and the reload after a large timed-out action) reads
  beside its pages were taken in silence; a page read took its counts in
  silence while an own write was in flight; realtime going live forgot an
  arrival it had put aside; a failed reload lost the arrival.
- **`inbox.page()` reads the counts once:** one counts statement, before
  the rows, which also tells whether a snooze already ended (only then is
  it woken and the counts read again). It no longer runs a separate probe
  for due snoozes, and no longer reads the pause, which the page does not
  send: one or two statements fewer per render of the notifications page.
- **Rows the first page load hydrated reload once when the inbox moved
  since they were read:** `inbox.page()` reads its rows before the shared
  prop, so a read, archive or delete made elsewhere in between moved only
  the prop's revision, and the rows showed it only after the next change.
  They now reload once in the background when their page's `revision`
  differs from the prop's; at the same revision (the ordinary page load)
  nothing is read. Rows without a revision (made by hand) stay as before.
  `inbox.page()` now reads its `revision` before the rows (after the
  counts): a change made elsewhere while the rows are read leaves the page
  with the older revision, so its rows reload, instead of vouching for rows
  that lack it.
- **The inbox revision also moves on a read, an archive or a snooze made in
  the same second as the newest write** (timestamps have second precision
  on SQLite and MySQL): besides the newest `updated_at` and the row count it
  carries the counts of read, archived and snoozed rows, all read in one
  statement (it was two). The value stays opaque to clients, but its format
  changed: each open tab reloads its lists once after the deploy.
- **The shared prop lowers the lists' `visible` number on every server
  page**, not only when the revision moved: an archive elsewhere that left
  the revision level (timestamps of second precision) and an unarchive of
  the same item later no longer leave a hydrated list without the item
  until the next change.

### Preferences and pause

Both are optional: an app that configures neither reads nothing more, gets
no new key in the shared prop and in the counts, and renders nothing new.
See [Preferences](README.md#preferences) and [Pausing](README.md#pausing).

#### Added

- **`preferencesTable`** (default `inbox_preferences`): the table of the
  preferences and the pause is configurable, as `table` and `mutesTable`
  are (the published migrations create the default name).
- **Preferences config.** The `categories` entries take `description`,
  `channels` (the preference channels offered, every one by default),
  `group`, `locked` (always sent, no switch; wins over `optIn`) and
  `optIn` (off until chosen); a new `preferences: { channels, groups }`
  block gives the columns (`label`, `via`: the Facteur channels covered,
  the key by default; `globalSwitch`, default `true`) and the headings.
  Off (`config.preferences: null`) until a channel is configured and a
  category offers it. Boot errors for a category `channels` entry or
  `group` that is not configured, `*` as a key, a key over 100 characters,
  two preference channels covering one Facteur channel, and wrong types;
  a boot warning for a `via` naming a channel `config/notifications.ts`
  does not configure. Without a `preferences` block, `description` and
  `optIn` are ignored and `locked` still lets a category through a mute
  and a pause.
- **Preferences on the server.** `inbox.preferencesFor(target,
translator?)`, `setPreferences(target, update, translator?)` (ignores
  unknown, locked, unoffered and switchless entries; stores only what
  differs from the current value), `allows(target, category, channel)` and
  `channelVerdicts(target, category, trx?)`. Choices are per owner and
  tenant, in the package's own `inbox_preferences` table (Facteur's
  `notification_preferences` is not used). `GET /preferences`
  (`inbox.preferences`) and `POST /preferences` (`inbox.update_preferences`,
  `PreferencesUpdate`), 404 while off. The shared prop carries
  `preferences: true` while on. The event `inbox:preferences_changed`
  (`{ target, categories, channels }`, only what changed, after the
  commit), typed in `EventsList`.
- **Preferences on delivery.** Only configured categories are checked: no
  category, or one outside the config, always sends; so do a locked
  category and Facteur's `critical`. The inbox channel skips a category
  switched off for `inbox` (a `once()` key is still used up by a hidden
  row, read and archived, when `withInboxRules()` decided the send and the
  class has another channel; an inbox-only class or one without the mixin
  stores nothing). `withInboxRules()` reads the choices once per
  send and turns each switched-off channel's `as<Channel>Message()` into
  one answering `null`, so only that channel is skipped; without the mixin
  the other channels keep sending. An optional `notificationCategory()` on
  the class names the category (sync or async; `null` falls back to the
  message's, then `options.category`). A failed read sends everything and
  logs. A locked category goes through a mute.
- **Pause.** `pause: {}` (or `{ presets }`, default `[30, 60, 120,
'tomorrow']`) in `config/inbox.ts`. `inbox.pause(target, until)`
  (`E_INBOX_INVALID_PAUSE`, 422, beyond 366 days or not in the future),
  `resume(target)` and `pausedUntil(target)`; `POST /pause { until }` and
  `POST /resume` (`inbox.pause`, `inbox.resume`), 404 while off, answering
  `{ change: { action: 'pause' | 'resume', ids: [] }, counts }` and telling
  the other tabs. The pause is the person's, in every tenant. While it
  runs, inbox arrivals and snoozes that wake are stored and counted but
  arrive quietly, mentions included; locked categories and `critical`
  arrive with sound. Mail and the other channels still go out. The end
  travels in `counts.pausedUntil` (while pausing is on); the shared prop
  carries `pause: { presets }`. Events `inbox:paused` and `inbox:resumed`.
- **Client.** `useNotifications()` and the inbox store gain
  `pauseOptions`, `pausedUntil`, `preferences`, `pause(preset | Date |
string)` and `resume()` (optimistic, through the answer's counts, read
  again on a timeout); the pause clears itself at its end, judged by an
  estimate of the server's clock (`inbox.serverNow()`). A preferences
  store (`client.preferences`): one request per switch at a time, put
  back with an error toast on failure, read again on a timeout, reset
  with the user.
- **React.** `<NotificationPreferences initial labels classes render*>`
  (renders nothing while preferences are off; `initial` avoids the
  spinner on the server render) and `usePreferences()`; its load errors
  are `role="alert"`. The header's
  "More actions" menu offers the pause times ("Until tomorrow" left open
  past its end sends the next one), the header root takes `tabindex="-1"`
  only while pausing is on, a "Notifications paused
  until …" line has a Resume button, a live region announces pausing and
  resuming, and the bell shows paused (`data-inbox-paused`, icon
  `paused`). `renderHeader` gets `pauseMenu`, `pausedUntil`, `pausedText`,
  `pause()` and `resume()`. Theme tokens `--color-inbox-switch` and
  `--color-inbox-switch-checked`.
- **`./client`:** `pauseEnd`, `pauseChoices`, `pausedLine`, `headerMenu`,
  `receives`, `isLocked`, `preferencesTable`, `preferencesView`.
- **Translations:** `inbox_bell_paused`, `inbox_pause`, `inbox_pause_for`,
  `inbox_pause_tomorrow`, `inbox_paused_until`, `inbox_resume`,
  `inbox_resumed` and the `inbox_preferences_*` keys (`title`,
  `category`, `locked`, `global`, `global_description`, `toggle`,
  `toggle_disabled`, `channel_off`, `empty`, `loading`, `error`,
  `reload_failed`, `retry`, `save_failed`).
- **Testing.** `assertPreferenceSet`, `assertChannelPreferenceSet`,
  `assertPaused` and `assertNotPaused` (they fail on unknown keys and
  while the feature is off), and `TestChannel`, a Facteur channel that
  records what it is sent, for tests that send for real (Facteur's
  `fake()` does not run `shouldSend()`).

#### Changed

- **`defineConfig`** has two overloads (input, or an already resolved
  config) and marks what it returns; a spread copy of a resolved config
  loses the mark and, with preferences on, is refused at boot.
  `categories`, `throttle` and `actions` given as anything but an object
  are refused.
- **`withInboxRules()`** may call `notificationCategory()` and build the
  inbox message in `shouldSend()` when the config has preferences or a
  locked category. It never answers `false` on preference grounds: with
  every channel switched off nothing goes out, but `afterSend()` still
  runs.
- **`configure`** looks for the create migration in every
  `migrations.paths` folder of the default connection and publishes the
  `inbox_preferences` migration next to it when missing.
- A snoozed item that wakes without a pause clears its row's `quiet` mark.
- **The paused line** ("Notifications paused until …") is rendered on the
  server and while hydrating in the provider's `timeZone` when it names
  one, so its hour no longer jumps to the browser's zone at hydration;
  without `timeZone`, as before. So are an item's "Snoozed until …" line
  and the full date in the title of its time. `snoozeTime()`
  and `pausedLine()` take an optional `timeZone` (its calendar days,
  too).
- **`<NotificationPreferences>` / `usePreferences()`** read the table again
  when the provider's `locale` changes, keeping it shown: its labels are
  translated by the server, and a language switch on the page left them in
  the old language.
- **Tooltips** no longer show on the focus a component gives back: the
  "More actions" button after a menu choice, Escape or Resume, and the
  snooze button after the snooze times close. After a pause or "Archive
  all" chosen by keyboard, one Escape closes the panel (it took two: the
  first only dismissed the tooltip). Keyboard focus the user moves to a
  control still shows its tooltip.
- **A timed-out mute, unmute or `unmuteGroup()`** that the re-read shows
  saved is relayed to the other tabs (a `changed` message with the
  group), as a pause or resume already was; they kept showing the thread
  as it was. The counts `GET /mutes` reads for a timed-out
  `unmuteGroup()` are taken like any answer's.
- A snoozed item that wakes clears its row's `throttled` flag, as a
  `key()` replacement and a collapse do: the flag is the one of the row's
  latest delivery, and a wake is not counted against the throttle.
- **May break an app's typecheck:** `InboxChange['action']` gains `pause`
  and `resume`; `InboxSharedState` gains `pauseOptions`, `pausedUntil` and
  `preferences`; `InboxApi` gains `pause`, `resume` and `serverNow`;
  `ResolvedInboxConfig` gains `preferences` and `pause`; `InboxCounts`
  gains the optional `pausedUntil`.

#### Migration steps for an existing install

**The `inbox_preferences` migration is required before you deploy with
`preferences` or `pause` on.** Run `node ace configure
adonis-inertia-notifications` again: next to a create migration that
lacks the table it publishes `<time>_inbox_preferences.ts`, once (or copy
`stubs/make/migration/inbox_preferences.stub`), then
`node ace migration:run`. With pausing on and no table every counts read
fails; with preferences on and no table the preferences routes fail and
sends go out unfiltered. Apps with their own locale files add the new
client texts listed above.

### Item lifecycle: snooze, mute, collapse, key + once, throttle, import

#### Added

- **Snooze.** `inbox.snooze(target, ids, until)` and `unsnooze(target, ids)`;
  `POST /:id/snooze` (`{ until }`, ISO 8601 with `Z` or `±HH:MM`),
  `POST /:id/unsnooze`, `POST /batch` with `snooze` (and `until`) or
  `unsnooze`, `GET /?filter=snoozed` (the Snoozed list). A snoozed item
  leaves the inbox lists and every count; when its time comes it comes back
  as a new notification, on top, unread and unseen, under a new id
  (`arrived { replaces }`). No scheduler: every read of the user's inbox
  (the GET routes, the shared prop, `inbox.page()`, `inbox.counts()`) first
  brings back their ended snoozes, at most 20 per read
  (`inbox.wake(target)`), and the counts carry `wakeAt`, the earliest
  snooze (ended or not), at which an open tab reads again. Optional
  `node ace inbox:unsnooze` (`inbox.wakeAll()`) for a cron. A snooze is at
  most 366 days long (422 on the route, `RangeError` from `inbox.snooze()`,
  which also refuses a time in the past beyond the route's 60 s of clock
  skew). `actions.snooze` (default `true`).
- **Mute.** `inbox.mute(target, group)`, `unmute`, `isMuted`,
  `mutedGroups`, `mutes` (the target's mutes in its tenant, newest first,
  at most 500); `POST /:id/mute` and `POST /:id/unmute` (404 for an item
  without a group), `GET /mutes` (`MutesResponse`) and `DELETE /mutes`
  with `{ group }` (ends a mute with no item of the group; idempotent). A
  muted thread (the `group()` of the items) stores nothing new for that
  user **in that tenant**; the items already there
  stay, marked `muted`. `InboxMessage.mention()` and Facteur's `critical`
  go through. `actions.mute` (default `true`; off, the stored mutes stay
  but are neither applied nor shown) and `mutesTable` (default
  `inbox_mutes`).
- **`withInboxRules(NotificationClass)`**: skips every channel (mail,
  push...) of a send the inbox would skip, a muted thread or a once key
  already sent, through the class's `shouldSend()`. It is a check before
  the write (two racing sends can both pass it); it fails open, logging
  the error; it does not see a target given only through `.via({ inbox })`.
  `inbox.wouldStore(target, message)` is that check.
- **Collapse with actors.** `InboxMessage.collapse(minutes = 60)` (at most
  366 days): sends of the same `group()` within the window, for the same
  recipient and tenant, become one item that comes back on top, unread,
  under a new id, with its newest 5 actors. The window starts with the
  first send and does not slide; archived, snoozed and other tenants' items
  are not joined. `actor({ name, avatar?, key? })` and `toInboxActor()`
  may give a `key` (`name:<name>` by default) that tells actors apart.
  `{actors}` in a title or body names them ("Sophie and 2 others"), from the
  translation keys `inbox.actors_one`, `inbox.actors_two` and
  `inbox.actors_many`, with English ICU fallbacks. `{count}` goes with it
  (how many actors, `actorCount`), so a title can pluralize by it and leave
  the names of many to the actors line; a `count` the message set wins. Known limits: a retried
  job counts twice; two first sends racing can open two items; inside a
  transaction of yours, on MySQL, concurrent sends can split into a second
  item; an item remembers who was counted for its newest 200 actors only,
  so `actorCount` stays exact but an older actor sending again counts once
  more.
- **`key()` and `once()` together.** `.key(k).once(o)` replaces the keyed
  item unless a send with that once key already replaced it (the newest
  200 once keys are remembered on the item; an older one replaces again). `InboxMessage.getKey()` and `getOnce()`.
- **Throttle per category.** `throttle: { [category]: { limit, seconds } }`
  and `throttleStore` in `config/inbox.ts`, counted per owner and tenant
  with `@adonisjs/limiter` (a new optional peer, `^3.1`). Deliveries past
  the limit are stored with `throttled = true` and arrive quietly
  (`arrived { quiet: true }`: counted and listed, no toast, no
  `onArrival`). Each stored delivery counts (a new item, a `key()`
  replacement, a collapsed send); skipped sends and imports do not. A
  send inside your transaction is counted when it commits, so one rolled
  back never counts (in a nested transaction, when the savepoint is
  released). A limiter that fails, or does not answer within 2 seconds, stores
  unthrottled and logs once, and is left alone for 30 seconds. Type
  `InboxThrottleConfig`.
- **Import.** `inbox.import(target, message, { sourceId, sentAt, readAt? })`
  stores a past notification as it happened (dated `sentAt`, seen, read at
  `readAt`), never announced, throttled, muted or collapsed. Its id is a
  UUID v7 of `sentAt` whose random part is a SHA-256 of the recipient, its
  tenant and `sourceId`: imports sort by their original date and a
  re-import for the same recipient is skipped (`null`). An id held by
  another recipient's row throws `E_INBOX_IMPORT_ID_TAKEN`. A `key()` /
  `once()` the target already has is not imported.
  `inbox.importMany(target, rows)` does 200 per insert and returns how
  many it stored. Types `InboxImportSource` and `InboxImportRow`.
- **By key, for every recipient.** `inbox.updateAll(key, message | (row)
=> message)`, `retractAll(key)`, `completeAll(key, result)` and
  `revertResultAll(key)` act on every row with the key, across all owners
  and tenants, 200 at a time, each owner told with its own counts; they
  return how many rows changed. They match `once()` rows too:
  `retractAll('x')` lets `once('x')` be delivered again to everyone.
  `inbox.revertResult(target, { id } | { key })` removes one item's result
  (announced as an `update`).
- `inbox.findByAnyId(target, id)`: an item also by one of its 20 previous
  ids, while the item is among the user's 200 newest. `inbox.counts(target, { wake: false })` reads without bringing
  snoozes back.
- **Errors.** `E_INBOX_INVALID_MESSAGE` (`collapse()` without `group()`, or
  with `key()` or `once()`), `E_INBOX_FIELD_TOO_LONG` (a key, once key,
  type, category or group over 255 characters), `E_INBOX_IMPORT_ID_TAKEN`;
  `E_INBOX_INVALID_CONFIG` also for an invalid `throttle`, a `throttle`
  without `@adonisjs/limiter`, and a `throttleStore` that
  `config/limiter.ts` does not have (at boot).
- **Wire.** `InboxItem.snoozedUntil`, `muted`, `actors` (`InboxActor[]`,
  `{ name, avatar }`, at most 5), `actorCount` and `total`;
  `InboxCounts.wakeAt`; `InboxChange` actions `snooze` (with `until`),
  `unsnooze`, `mute` and `unmute` (with `group` and `ids: []`); the
  `arrived` message's `replaces` and `quiet` (any boolean; only `true` is
  quiet);
  `NotificationListPageProps.filter` takes `snoozed`. `isRealtimeMessage`
  and the cross-tab reader accept them, and `ids: []` for the bulk and
  batch actions (a "mark all" that found no row).
- **Client store.** `snooze(id, until)`, `unsnooze(id)`, `mute(item)`,
  `unmute(item)`, `batch('snooze', ids, { until })` and
  `batch('unsnooze', ids)` (also on `useNotifications()`), optimistic in
  every view and rolled back on failure; a snooze in the past is a
  `RangeError` before any change. A `snoozed` view (`load({ filter:
'snoozed' })`, `all` when snoozing is off); `isSnoozed(item, now)`. The
  store reads again at the next snooze end (`counts.wakeAt`), with a
  backoff (5 s doubling to 5 minutes) while a snooze stays due, and when
  the page comes back to the front. `initNotifications({ requestTimeout })`
  (default 30000 ms): a request without an answer fails with
  `InboxTimeoutError`; a timed-out action's items and counts are read again
  before it is rolled back, since the server may have applied it.
  `view.verify()` and `verifyFrom`: after realtime messages may have been
  lost, the rows below a merged first page are read again in one request.
  `batch()` resolves with the ids of the requests the server took.
  `mutes()` and `unmuteGroup(group)` (also on `useNotifications()`; type
  `InboxMuteEntry` from `./react`) list the muted threads and end one by
  its group, for a muted-threads screen. A timed-out mute or unmute reads
  the item (or the muted threads) again before it rolls back. Without
  realtime, a poll or a snooze wake marks the rows below the reloaded first
  page to verify, and so does any reload for an arrival (see
  [Arrival without realtime](#arrival-without-realtime-the-latest-mark)).
  In a held view, a row that moved to the top keeps its old
  row (inert) until `showPending()`. A fetch by an old id that answers the
  new one moves the row; a plain item fetch that answers 404 drops it.
  Items from a server before this release get neutral values for the new
  fields. A destroy or a switch to another inbox aborts the requests in
  flight.
- **UI helpers** (`./client`, `./react`). `itemControls()` gives `snooze`
  and `mute`; `runItemControl(actions, control, idOrItem, until?)`;
  `batchControls()` gives `snooze`/`unsnooze` and
  `runBatchControl(actions, control, ids, until?)` runs one;
  `snoozeOptions(labels, now)` (later today, while now + 3 h is still
  today; tomorrow at 9:00; next Monday at 9:00, left out when Monday is
  tomorrow), `snoozeTime(until, now, locale)` (the time today, else the
  weekday and time, with the day and month on a later day with today's
  weekday or six or more calendar days ahead, and the year when not this
  one), `stackedActors(item)` and
  `actorsText(labels, item)`; types `SnoozeOption`, `BatchControl`,
  `BatchControlActions`, `ItemControlsOptions`. `inboxTabs()` offers the
  Snoozed tab while snoozing is allowed. Icons `snooze`, `unsnooze`, `mute`,
  `unmute`, and 17 translation keys (`inbox_snoozed`, `inbox_snooze`,
  `inbox_unsnooze`, `inbox_snooze_selected`, `inbox_unsnooze_selected`,
  `inbox_snooze_until`, `inbox_snoozed_until`, `inbox_snooze_later_today`,
  `inbox_snooze_tomorrow`, `inbox_snooze_next_week`,
  `inbox_snooze_times_updated`,
  `inbox_empty_snoozed`, `inbox_mute`, `inbox_unmute`, `inbox_muted`,
  `inbox_actors_and_other`, `inbox_actors_and_others`).
- **Components.** `NotificationItem`: a snooze button (H) that opens the
  snooze times in the row (Escape closes them without closing the panel),
  unsnooze in the Snoozed list and on a snoozed item, "Snoozed until
  {time}" in place of the relative time, a mute button and a "Thread
  muted" note, and up to three stacked avatars with the actors' text; new
  props `filter` and `snooze`. `SelectionBar`: batch snooze with its times
  below the bar (unsnooze in the Snoozed list); new props `snooze` and
  `locale`, `labels` for the times, `classes.action`. `NotificationCenter`
  and `NotificationList`: a `snooze?: (now: Date) => SnoozeOption[]` prop,
  the Snoozed tab and `?filter=snoozed`, and the rows to verify read again
  once the first of them is in view (the head row of a collapsed group
  holding it). `InboxClasses.actors`. Nothing of it renders while the
  server does not allow the action. One item shows its snooze times at a
  time, and they close when the focus leaves the item; a time that no
  longer exists at the click shows the fresh times. The inbox state gains
  `pendingChanges` (item id → the change waiting for the server's answer):
  the built-in row and the pressed control are `aria-busy` meanwhile. A
  timed-out `seen` report is not read again. `markAllRead()` and
  `archiveAll()` given to `renderHeader` do nothing where `canMarkAllRead`
  or `canArchiveAll` is false.
- **Testing.** `assertSnoozed(assert, inbox, target, id)`,
  `assertNotSnoozed`, `assertMuted(assert, inbox, target, group)` and
  `assertNotMuted` in `adonis-inertia-notifications/testing`, given the
  inbox manager (`services/main`).

#### Changed

- **`key()` re-sends move to the top under a new id.** A send with the key
  of an existing item replaces it as a new notification: on top, unread,
  unseen, unarchived, unsnoozed and without a result, under a **new id**,
  and `arrived` carries `replaces: <old id>` (it used to keep the id and its
  place). Use `inbox.update(key, ...)` for an edit in place. `GET /:id/open`
  and `GET /:id` follow an old id while it is among the item's last 20 ids
  and the item is among the user's 200 newest; otherwise they answer 404
  (no redirect to the list).
- **`key()` and `once()` are separate fields** (the last call no longer
  wins). An item stored with `once()` alone is never replaced by a `key()`
  of the same string; one stored with `once()` before this version still
  can be, since nothing tells it from a keyed item.
  `InboxMessage.getUniqueKey()` is removed: read `getKey()` and
  `getOnce()` (a message can have both).
- **`quiet()` arrives quietly.** A quiet message is announced as
  `arrived { quiet: true }` on every path (new, `once()`, `key()` and its
  replacement, collapse): counted and listed, no toast, no `onArrival`. It
  used to announce nothing, so other open tabs kept stale counts.
- **`{actors}` is filled in every title and body.** Every item's title and
  body values get an `actors` value (the localized names of its actors),
  unless the message set one: a text that already used `{actors}` with no
  value now shows the names (or `''` without an actor).
- **Stricter lengths.** `store()` throws `E_INBOX_FIELD_TOO_LONG` before
  writing a key, once key, type, category or group over 255 characters
  (MySQL stored them cut short: a key no later send matched), and so do
  `InboxMessage.group()`, `inbox.update(key, message)`, `import()`,
  `mute()` and `unmute()`. The mute routes answer 404 for an item whose
  group is longer (a row SQLite kept).
- **Reads bring snoozes back.** `GET /`, `GET /counts`, `GET /:id`,
  `GET /:id/open`, the shared prop and `inbox.page()` bring back the
  user's ended snoozes first; `GET /:id` and `GET /:id/open` answer an id
  the item had before it came back. Write responses never do.
- **Silent automatic reports.** The seen reports and `markAllSeen()` fail
  silently: no `actionError` (no banner, no toast), and they leave an
  earlier failure on screen.
- A poll (`refresh({ list: false })`) without realtime reloads the loaded
  views when its counts carry a newer `latest` mark or more `visible` rows
  than they were read with.
- **No "Mark all as read" in the Snoozed list** (it would change the
  inbox's items, not the snoozed ones); the reference keeps it there.
- The item renders its controls on the server from the provider's inbox
  prop, so the server markup has them too.
- **May break an app's typecheck:**
  - `InboxItem` gains the required `snoozedUntil`, `muted`, `actors`,
    `actorCount` and `total` (hand-written fixtures);
  - `InboxChange['action']` gains `snooze`, `unsnooze`, `mute` and
    `unmute`, `InboxFilter` and `NotificationListPageProps['filter']` gain
    `snoozed` (exhaustive switches);
  - `InboxView` gains `verify()` and `InboxViewState` gains `verifyFrom`
    (hand-written mocks); `InboxBatchAction` gains `'snooze' |
'unsnooze'`, and `batch()` resolves with `string[]` instead of `void`;
  - `ItemControl` gains `'snooze' | 'unsnooze' | 'mute' | 'unmute'`
    (records keyed by it), `ItemControls` gains `snooze` and `mute`,
    `ItemControlActions` gains `snooze`, `unsnooze`, `mute` and `unmute`,
    `batchControls()` returns `BatchControl[]`, and `itemControls()`
    requires its options with `now` (the list's clock);
  - `ResolvedInboxConfig` gains `actions.snooze`, `actions.mute`,
    `mutesTable`, `throttle` and `throttleStore`;
  - `InboxBroadcaster.arrived`'s payload gains `replaces?` and `quiet?`;
    `InertiaBindings.request` takes an optional fifth argument
    `{ signal }`.
- **Custom bindings send a body with `'delete'`.** `InertiaBindings.request`
  is now also called with `'delete'` and a JSON body (`unmuteGroup()`
  sends `DELETE /mutes` with `{ group }`). A binding of your own that only
  sends `data` for `'post'` still type-checks, but `unmuteGroup()` then
  fails with 422: send the body for `'delete'` too. `createInertiaBindings()`
  does.
- **An abandoned `mutes()` rejects with `InboxAbortedError`** (exported
  from `./client` and `./react`) when the store is destroyed or another
  user signs in meanwhile, so a screen can tell it from a failure.

#### Migration steps for an existing install

**The `inbox_lifecycle` migration is required.** Run it before you deploy
this version: every inbox insert writes the new `throttled` column, and
every send with a `group()` (with `actions.mute` on, the default) reads
`inbox_mutes`. Until it runs, every inbox send fails.

1. **MySQL tables of the first release** (255-character owner columns,
   no indexes): fix them first, as the "Migration" entry of the breaking
   changes above says. The new indexes include the owner columns and would
   not fit MySQL's key limit otherwise.
2. Run `node ace configure adonis-inertia-notifications` again: next to a
   create migration that lacks the `throttled` column it publishes
   `database/migrations/<time>_inbox_lifecycle.ts`, once (or copy
   `stubs/make/migration/inbox_lifecycle.stub` from the package). Then
   `node ace migration:run`. It adds `inbox_notifications.throttled`
   (boolean, default `false`), the indexes `inbox_notifications_snoozed`,
   `inbox_notifications_snoozed_until`, `inbox_notifications_collapse` and
   `inbox_notifications_key`, and the `inbox_mutes` table (unique index
   `inbox_mutes_unique`). A new app gets all of it from the create
   migration and no alter.
3. With another `table` or `mutesTable` in `config/inbox.ts`, edit the
   table names of the published migration before running it.
4. On MySQL every new index fits the 3072-byte limit (the widest,
   `inbox_notifications_collapse`, about 2.2 KB in utf8mb4). Sends with
   `key()` inside a transaction of yours can deadlock with a concurrent
   send of the same key to the same recipient: retry your transaction
   (the package does not).
5. Optional: schedule `node ace inbox:unsnooze` every minute, and
   `node ace add @adonisjs/limiter` before configuring a `throttle` (use a
   shared store, redis or database, with more than one process).
6. Apps with their own locale files: add the 17 new client texts listed
   under "UI helpers" above (`inbox_snoozed` ... `inbox_actors_and_others`,
   `inbox_snooze_times_updated` included) in every locale, or the English
   defaults show; and on the server, the keys `inbox.actors_one`,
   `inbox.actors_two` and `inbox.actors_many` that fill `{actors}` in
   titles and bodies (`@adonisjs/i18n`; without them the English
   fallbacks are used).
7. Apps that build `InboxItem` fixtures, mock the inbox store or switch
   over its unions: see "May break an app's typecheck" above.

### Identity, per-request texts, deep lists, MySQL

- **Whose inbox.** `InboxSharedProp.identity`: an HMAC-SHA256 of the
  notifiable type, id and tenant keyed with the app key, cut to 128 bits
  (`manager.identityOf(target)`; a plain SHA-256 without an app key). The
  client compares it (with the channel and the url, as before) to tell
  another inbox: without realtime the channel is `null` for everyone, so an
  impersonation or a tenant switch with no guest page in between used to
  keep the previous identity's rows until a background reload, and its
  answers still in flight could set the counts. The cross-tab relay is
  scoped by it too.
- **Background reloads keep the pages loaded.** A reload in the background
  (a server page whose revision moved, `refresh()` after a reconnect, more
  than 20 messages during a load, a restored page, `view.reload()`) asks
  for the first page only and used to replace the list with it: a reader
  sixty rows deep lost rows 21 to 60 and the scroll position. With several
  pages loaded the fresh page is now merged: its rows replace their copies,
  a listed id inside its range that it lacks leaves, new ids enter on top
  (behind "N new" while holding), and the rows below with their
  `nextCursor` stay. A fresh page that is the whole list, or that ends
  above everything listed (rows could hide in the gap), still replaces;
  so do `load()` and a change of scope. A copy read before the server
  stored an own action takes that action whatever it does to the row: one
  the action takes out of the list (archive, unarchive) stays out instead
  of coming back until the answer.
- **`<NotificationList>` and what scrolls it.** The scroller is the nearest
  ancestor that clips **and** overflows (it was any ancestor whose computed
  `overflow-y` was `auto`, which `overflow-x: hidden` alone produces: the
  sentinel then sat inside a full-height box and every page loaded at
  once, the hold never saw a scroll, and scrolling back did nothing). It is
  found again each time it matters, the scroll is heard in the capture
  phase at the window (the window's and any element's), and `scrollRoot`
  (`() => HTMLElement | null`) names it explicitly.
- **Texts per render.** `<NotificationsProvider labels locale>`: the
  package's texts by translation key (the shape of `setTranslations`) and
  the locale, for everything below. Every component resolves a text as its
  own `labels` prop, then the provider's, then `setTranslations`, then the
  defaults, so a server renders each request in its own language and the
  browser hydrates the same strings. `useNotificationLabels()`,
  `NotificationLabels`, `TranslationOverrides`.
- **MySQL.** The suite runs on MySQL 8 (`pnpm test:mysql`, and in CI). Tab
  `meta` there compares each value by `JSON_TYPE` and value (it used
  `JSON_CONTAINS`, never executed before, which finds a scalar inside an
  array: SQL and the items' `tabs` disagreed, and an SQL error in the
  counts would have turned the shared prop into `null`).
- **Typed page props.** `NotificationListPageProps` (`./wire`, `./react`):
  the props of a page rendered with `inbox.page()`, JSON-shaped, so
  `inertia.render(page, await inbox.page(ctx))` typechecks against the
  generated page types and `<NotificationList initial={props}>` takes them,
  with no cast. `JsonValue` and `JsonObject` from `./wire`.
- `inbox.page(ctx, { perPage })`: the size of the first page (`?per_page=`
  still wins, `maxPerPage` caps).
- `archiveAll({ onlyRead })` (client), `POST /archive { onlyRead: true }`
  and `manager.markAll(target, 'archive', { onlyRead })`: archive what was
  read, in the tab and category of the list. As in the reference, no
  built-in control calls it.
- `categoryFilter` takes a list (`['billing', { key: 'deploys', label:
'Releases' }]`): a chosen subset of chips, in order, with labels of their
  own. `InboxSharedState.filterCategories`.
- **Failed actions with no list on screen** (an arrival toast's action, the
  panel closed) raise an error toast, replaced in place by the next one; a
  list on screen keeps its banner and no toast is raised, and a failure a
  toast told is not repeated by a banner later. `claimActionErrors(inbox)`
  for a list of your own. A failed "seen" report (the tracker's own) never
  raises it.
- **Custom items.** `renderItem` markup marks its link `data-inbox-link`
  and its actions `data-inbox-action="<index>"`; the list opens the item
  and runs the action, with `onItemClick` / `onAction` first, in the panel
  and on the page.
- `<NotificationCenter view>` (default `center`): two bells on the same
  view share one list on purpose; a view each keeps them apart.
- The "inbox prop missing" warning is for a missing prop only, not for a
  `null` one (signed out), once per client; `InboxSharedState.signedOut`.
- The realtime adapter no longer reports a refused subscription to a
  channel nobody subscribes to anymore (a user switch behind an open
  stream).
- `InboxViewInitial` from `./client`; `reload` on `useNotifications()`;
  `InboxHttpError` from `./react`.

### Client inbox: views, batch, archive all, open, arrivals

- `runItemAction(inbox, item, index, bindings)` (`./client`, `./react`):
  runs an item's action and, when it declares a `result` and succeeded
  (Inertia `onSuccess`; leaving this tab, after the save; opening a new tab;
  dispatching an event), completes the item. A link that leaves this tab
  waits up to 1.5 s for the save. A second call while the item's action
  runs does nothing.
- `runAction(action, bindings, onSettled?, target?, save?)`: the new `save`
  runs once the action succeeded, as above.
- `complete(id, index)` shows the action's `result` text at once.
- `pendingActions` (item id → action index) in the inbox state and
  `useNotifications()`, set while `runItemAction` runs an item's action and
  saves its result; `useNotifications().runItemAction(item, index)`. An item
  already completed runs none of its actions.
- Translation key `inbox_result_done` ("Done"), for an item completed
  without text.
- `createSeenTracker(inbox, { threshold?, dwell?, delay?, root? })`
  (`./client`, `./react`): marks items seen after a second at least half in
  view (paused while the tab is hidden), batched into `POST /seen/items`.
  `dispose()` sends what already counted as seen; a row removed from the
  document is never counted.
- `useNotifications({ view })` and `inbox.view(name)`: independent lists on
  one page (a panel and a full page, say), each with its own filter,
  category, tab and pages, with the request ordering, the buffer of
  messages received during a load and the tombstones of deleted items kept
  per view. Actions, realtime messages, other tabs and reloads reach every
  view; an item archived in one list enters a loaded archived list (and
  leaves it again if the action fails). Views on a configured tab fetch
  their first page again when an arrival or a change may concern them.
- `load({ filter?, category?, tab? })` (`load('unread')` still works).
- `batch(action, ids)` (`read`, `unread`, `seen`, `archive`, `unarchive`,
  `delete`) in requests of 100, optimistic with a rollback per request;
  `seen` goes to `POST /seen/items`.
- `archiveAll({ category? })`, `markAllRead({ category? })`: bounded by the
  newest item shown (`before`), with the category's count guessed at once.
- `open(item, event?)`: marks read and visits the url through `runAction`.
- `holdArrivals(hold)` / `showPending()` and `pending`: arrivals wait behind
  a "N new" pill while held.
- `inbox.onArrival(listener)`: once per item that arrives in real time,
  with the item, fetched once for every view and listener.
- `unreadCount(state, { category } | { tab })` from `./client` and `./react`.
- `client.configure({ errorToasts })` switches error toasts at runtime
  without re-creating the client.
- Read and archive guesses also move `counts.categories`.
- Tab views place items by the `tabs` each item carries (no refetch, the
  loaded pages stay); an `update` moves an item between views.
- `inbox.releaseView(name)` forgets a view; `client.destroy()` also stops
  the inbox. The `'default'` view is always kept.
- `holding` in the view state; `itemHref(item)` (url rule) from `./client`
  and `./react`.
- A failed action and a fetch of the same item never cross: the fetched
  copy does not show the failed change, the rollback does not bring back
  old content (the item is fetched again when something else touched it
  meanwhile), and a failed `remove()` puts the row back. An action still
  waiting for its answer is kept on a copy fetched after it.
- A completion elsewhere during an arrival's fetch keeps the arrival. An
  arrival whose id is older than the loaded pages waits for its page
  (`loadMore()`), so lists stay in order.
- `markAllSeen()` from a category view moves the unseen count by that
  category's rows only, ahead of the answer.
- `onArrival` is per message: a `key()` re-send is announced again and shows
  its new content; `update` never.
- `markAllRead` / `archiveAll` / `markAllSeen` take `view` (the hook passes
  its own): the bound is that view's newest row; held items never count.
- `loadMore` drops a page whose cursor a background reload replaced.
- A `key()` re-send places its row by its new content (it leaves an
  archived, tab or category view it no longer fits); every arrival message
  is fetched and announced; a delete cancels all pending announcements of
  the id; an older edit answer landing last never overwrites a newer one.
- A held view also holds what an edit brings in.
- A view is released when its last subscriber leaves (after a microtask;
  StrictMode-safe) and stops taking changes at once; views loaded without a
  subscriber are reloaded in place; `releaseView('default')` does nothing.
- `markAll` from an empty acting view falls back to the other lists' rows;
  from a tab view the counts wait for the server.
- `markAll` sends the acting view's `tab` and `category` and only touches
  the rows of that tab; the `latestIds` fallback skips held ids.
- A fetched item (arrival, edit) keeps the read / seen / archive changes
  made while it loaded; only a newer fetch event supersedes it.
- Items entering a held view through an action or another tab wait in
  `pending`; entries and `showPending()` keep id order.
- Subscribing to a released view whose name is free brings it back.
- A listener passed to `onChange` or `onArrival` that throws never rolls
  back an action the server applied, skips the other listeners (the
  cross-tab relay among them) or rejects `receive()`: its error is rethrown
  on a microtask.
- A copy fetched, or a list page (first or next) loaded, while an own action
  was on its way keeps that action, even when the action's answer came
  before the page: the server may have read the page first (a completion
  sent after an Inertia visit answered, while the visit's background reload
  is out). A copy the server already completed keeps the result it stored
  instead of the local guess. A full page that lands while an own `remove()`
  waits for its answer leaves the item out.
- The per-item record of local steps drops the ones nothing can replay
  anymore, so overlapping actions on one item keep it small.

### Notification center items (React)

- `<NotificationItem>`, `<ItemGroup>` and `<Tooltip>` from `./react`,
  adapted from inertiaui/notifications: an item's avatar, icon or initials,
  title (a link only for a safe url), body, safe image and relative time;
  its actions (GET links as in the Toaster; `runItemAction`, `aria-busy` on
  the running one) or its result text; the read/unread, archive/unarchive
  and delete controls the server's `allowedActions` names, with tooltips
  showing the shortcut (a `title` without the Popover API); a selection
  checkbox; `onItemClick` / `onAction` that may `preventDefault()`;
  `labels` (`InboxItemLabels`) and `classes` (`InboxClasses`). `ItemGroup`
  renders the focusable `<li data-inbox-item data-inbox-id>` and folds the
  items of one `group` behind "Show N more". Both render on the server.
- `groupItems(items, group?)`, `itemControls(item, allowedActions)` and
  `runItemControl(inbox, control, id)` (`./client`, `./react`), with the
  `InboxGroup`, `ItemControl`, `ItemControls` and `ItemControlActions`
  types: the one place where `allowedActions`' `delete` maps to `remove()`.
- Translation keys `inbox_item_control`, `inbox_mark_as_read`,
  `inbox_mark_as_unread`, `inbox_archive`, `inbox_unarchive`,
  `inbox_delete`, `inbox_select`, `inbox_unread_state`, `inbox_just_now`,
  `inbox_show_more` and `inbox_show_less`.
- Built-in icons `notification`, `read`, `unread`, `archive`, `unarchive`,
  `delete` and `result` (a toast's `icon` may name them too).
- `theme.css` places an item's controls (`.notifications-inbox-controls`):
  over the end of the title on devices that hover, in a row below the text
  on touch screens.
- `runItemAction(inbox, item, index, bindings, event?)` and the hook's
  `runItemAction(item, index, event?)` take the click of a link action: a
  modified or middle click is left to the browser and marks the item read
  (and completes it when the action declares a `result`), as the reference
  does; a click while the item's action runs is prevented.
- `NotificationItem` and `ItemGroup` are memoized; the item's `onSelect` is
  `(selected, item)`, so one stable callback serves a list.
- `open(item, event)` on an item whose url the url rule refuses marks it
  read and stops there, without a warning. A middle click on an item's
  title marks it read too.
- A relative time ahead of the browser's clock reads "Just now"; a locale
  `Intl` rejects falls back to the default one instead of throwing.
- Logging out (`hydrate(null)`) while an item's action runs keeps that
  item locked in `pendingActions` until the action settles, so a second
  click cannot run it again.

### Notification center header and selection (React)

- `<InboxHeader variant view />` from `./react`, adapted from
  inertiaui/notifications: the panel's title (`titleId`), "Mark all as
  read" (`aria-disabled` with no unread in the view's tab and category;
  hidden in the archive), a "More actions" menu with "Archive all" (only
  while `archive` is allowed, in a list of every item; `role="menu"`, arrow
  keys, Escape closes the menu alone and returns focus to its button), the
  tabs (All, Unread, Archived while archiving is allowed, then the
  configured tabs, with their unread counts) and the category chips when
  `categoryFilter` is on. `variant="panel"`: a `role="tablist"` with a
  roving tab stop, Left/Right (following the reading direction), Home and
  End, and `aria-pressed` chips. `variant="page"`: links with
  `aria-current="page"` to `?filter=` / `?tab=` / `?category=` (`url`,
  `pageName`, or `hrefFor(scope)`); a plain click switches the view in
  place and calls `onNavigate(scope, href)`. `labels`, `classes`,
  `renderTab`, `icons`, `iconResolver`, `maxCount`, `locale`, `open`.
- `<SelectionBar view selected onChange />`: the select-all checkbox
  (indeterminate on a partial selection of the loaded items), "N selected"
  (live), a button per batch action the server allows (archive, or
  unarchive in the archive; read; unread; delete) through `batch()`, and a
  clear button. A batch clears the selection. Nothing renders without a
  selection or with `selectable: false`.
- `useSelection(view?)`: the selection of a view's items (`selected`,
  `selecting`, `isSelected`, `onChange`, `toggle`, `clear`), pruned when
  items leave the view and emptied when its filter, tab or category
  changes, or `selectable` turns off.
- `batchControls(filter, allowedActions)`, `inboxTabs(state, view,
labels?)`, `tabForKey(key, current, tabs, rtl?)`, `listHref(scope, url?,
pageName?)`, `listScope(url, state)` and `toggleSelected(selected, id,
checked)` (`./client`, `./react`), with the `InboxScope`, `InboxTabProps`,
  `InboxHeaderLabels` and `SelectionBarLabels` types; `InboxHeaderClasses`
  from `./react`.
- Translation keys `inbox_title`, `inbox_all`, `inbox_unread`,
  `inbox_archived`, `inbox_mark_all_as_read`, `inbox_archive_all`,
  `inbox_more_actions`, `inbox_categories`, `inbox_all_categories`,
  `inbox_selection`, `inbox_select_all`, `inbox_selected`,
  `inbox_read_selected`, `inbox_unread_selected`, `inbox_archive_selected`,
  `inbox_unarchive_selected`, `inbox_delete_selected` and
  `inbox_clear_selection`; the built-in icon `more`.
- `theme.css`: the tabs and chips scroll sideways and fade at their edges
  (`.notifications-inbox-fade`).
- `InboxHeader` takes `idPrefix` and `inboxTabId(prefix, { filter, tab })`
  (`./client`, `./react`) gives the tab ids, so the list can be a
  `tabpanel` named by the selected tab. The tab list keeps a tab stop when
  the view's scope matches no tab, and a scope no longer offered (removed
  tab, archive without archiving, dropped category) loads All. "Mark all as
  read" ignores clicks while one is in flight; the menu closes when "Archive
  all" stops being offered.
- `useSelection` returns `selectedIds` (a set) and `select(selected, item)`
  for `NotificationItem`'s `onSelect`, with stable identities;
  `SelectionBar` takes `onDone(reason)` to restore focus after it empties
  the selection.

### Notification center (React) and arrival toasts

- `<NotificationCenter />` from `./react`, adapted from
  inertiaui/notifications: a bell (`popovertarget`, named "Notifications, N
  new"; badge `count`, `dot` or `none`, counting `unseen` or `unread`, up to
  `maxCount`) and a `popover="auto"` dialog panel rendered by portal into a
  host the controller moves into a modal around the bell. The panel has the
  `InboxHeader`, the list (its own view `'center'`, loaded on the first
  opening, infinite scroll, a "N new" button for arrivals while scrolled,
  loading / empty / error states with "Try again", a failed next page that
  keeps the rows, the failed-action message), the `SelectionBar` and a
  "View all notifications" link to `href`. On screens under 40rem the panel
  is a sheet at the bottom, and the bottom toasts show at the top while it is
  open (theme.css), clear of its controls. Items count as seen once in view
  for a second (the reference's strategy, not "all seen on open"). Props
  `href`, `badge`, `count`, `maxCount`, `group`, `placement`, `open`,
  `onOpenChange`, `labels`, `classes`, `icons`, `iconResolver`, `locale`,
  `onItemClick`, `onAction`, and the render props `renderTrigger`,
  `renderBadge`, `renderHeader`, `renderTab`, `renderItem`,
  `renderLoading`, `renderEmpty`, `renderError`, `renderFooter`. Keyboard:
  J/K, U/E (only the controls the item shows), X (while selectable), Enter,
  Escape (stops there). The bell renders on the server (with its badge
  inside `NotificationsProvider`, without it otherwise); without the
  Popover API it is a link to `href`.
- `renderHeader` replaces the header row (title, "Mark all as read", the
  menu) and keeps the tabs and chips, as the reference: `InboxHeader` takes
  `renderHeader(props)` (`InboxHeaderRenderProps`), in the panel and on the
  page. `iconResolver` and the render props are used as given (keep them
  stable). Closing the panel clears the shared `actionError`.
- `ItemGroup` takes `selectedIds` as a `ReadonlySet` (`useSelection()`'s).
- The view state gains `moreFailed`: a failed next page keeps the rows with
  its own retry, a failed reload shows the load error in the list's place.
- Arrival toasts hold their item's lock (`pendingActions`) while an action
  runs, so the panel row and the toast never run it twice, and both
  re-check the item's `result` right before completing it; a run that
  settles after another user signed in does nothing to their inbox. A
  toast kept open by its running action when the panel opens still follows
  its notification. A server toast whose explicit id is an item a list
  shows acts and follows like an arrival toast (the reference recognises
  them by an id prefix). A background reload that succeeds clears the
  list's `error`. A custom header row without `id={titleId}` warns once.
- `VisibleToast.locked`: a notification toast whose item runs an action in
  the panel shows its actions disabled (none busy). An adopted server toast
  completes or locks the item only with the item's own action at that
  index. A closed arrival toast is forgotten at once, so an app toast that
  reuses its id later is a plain toast.
- `InboxApi.onReceive(listener)`: every message `receive()` applied
  (realtime or another tab), isolated like `onChange`/`onArrival`.
- Arrival toasts: `initNotifications({ arrivalToasts })` (`'requested'` by
  default, `'all'`, `'none'`; also `configure({ arrivalToasts })`). The
  toast's id is the item's id, so a toast flashed for the notification with
  that id is not shown twice; none shows while a panel is open, and opening
  the panel closes them. Running a toast action marks the item read and,
  when it declares a `result`, completes the item once it succeeded; a
  modified click on a link action does the same while the browser opens
  it. The toast closes when its notification is deleted or retracted
  (here or elsewhere), takes the new text on an edit, and every arrival
  toast closes when the inbox becomes someone else's. `ToastAction` gains
  the client-only `save` and `onFollow`.
- Translation keys `inbox_loading`, `inbox_empty`, `inbox_empty_unread`,
  `inbox_empty_archived`, `inbox_error`, `inbox_retry`, `inbox_show_new`,
  `inbox_view_all`, `inbox_update_failed`, `inbox_dismiss_error`,
  `inbox_toast_view`, `inbox_toast_view_alt`; the built-in icons `bell` and
  `empty`; the types `NotificationCenterProps`, `NotificationCenterLabels`,
  `NotificationCenterClasses`, the render props' types and
  `ArrivalToastsOption`.
- `shadcn.css` maps the inbox tokens to the shadcn/ui variables too. Its
  inbox muted text is `--muted-foreground` mixed 85% with `--foreground`
  (oklab), so small muted text on `--accent` (a hovered snooze option)
  reaches WCAG AA 4.5:1 in shadcn's default palette (5.64:1 light, 6.78:1
  dark; `--muted-foreground` as it is measured 4.34:1 in light mode).

### Notification list page (React) and the server snapshot

- `<NotificationList />` from `./react`, adapted from inertiaui/notifications:
  the page variant of the header (tabs and chips as links), the list of its
  own view `'page'` from the store (not an Inertia scroll prop), day
  headings (`groupByDay`, `timeZone`), infinite scroll (`loadMore="scroll"`,
  `buffer`) or a "Load more" button, a failed next
  page that keeps the rows, "N new" for arrivals while scrolled, per-item
  seen tracking, a sticky selection bar, keyboard, the failed-action
  message. The scope is synced with `?filter=`/`?tab=`/`?category=`
  (`syncUrl`): a tab or chip adds a history entry without a request, back
  and forward follow, a stale scope falls back in one request and replaces
  the url. It follows the window, or the nearest ancestor that scrolls on
  its own (an app shell with a fixed header): "scrolled down", the infinite
  scroll and the scroll back to the top. Types `NotificationListProps`, `NotificationListLabels`,
  `NotificationListClasses`, `NotificationListInitial`,
  `NotificationListEmptyProps`, `NotificationListErrorProps`.
- `<NotificationsProvider page={initialPage}>`: the server snapshot of the
  inbox from the page's shared prop and url, so the server renders the
  bell's count and every tab and chip, and hydration matches.
  `useNotifications({ view, initial })` starts an unused view on a scope
  and, optionally, a first page from `inbox.page()` (`InboxViewInitial`).
- `inbox.page(ctx)` reads `?filter=` like `?tab=` and `?category=` (each
  validated alone; `archived` without archiving lists every item) and
  returns `nextCursor` and the inbox's `revision` besides the scroll prop.
  `manager.revision(target)` is what the shared prop and `page()` carry.
- The list page takes `initial={inboxPageProps}` as is; a url with the
  cursor never adopts its rows and loses
  the cursor; a page without the inbox prop shows the empty list (the store
  sets `inboxAbsent`) and warns once; `listScope` is the one url parser
  (with the header's fallback; `INBOX_FILTERS`); the hash stays in the
  url; popstate to another page is ignored; holding also follows resizes;
  `--inbox-sticky-top`/`--inbox-sticky-bottom` offset the sticky parts.
  `NotificationsProvider` feeds the store on the browser's first render if
  Inertia has not, and takes `timeZone`. `InboxView.reload()` reloads a
  view in the background; `useSelection(view, { initial })`.
- Server-rendered list rows (`initial`) are kept without a request only
  on the first page load (the hydration) and when the server's page event
  for the visit follows with their `revision`. Anything else shows them
  and reloads the first page once in the background: a `history` or
  `cached` page (also a cached visit with `replace`, told apart by its
  missing `start` event), a client-side visit, a server page at another
  revision, rows without a `revision`, or no page event by the macrotask
  after the render (a list mounted later on its page). Another user's
  page keeps the rows it rendered on the same condition, and every other
  list on screen loads again instead of staying empty.
  A part that hydrates after Inertia's first page event (a lazy boundary)
  counts as a later mount; a list whose load had failed loads again too
  when another user's page arrives.
  `InboxView.prime(initial, { hydrating })`;
  `InboxViewInitial.revision`; `InboxView.reload()`. `inbox.page()` and
  the browser read a url's scope with one rule (`src/inbox_scope.ts`: a
  gone tab or the archive without archiving means every item, a valid
  category kept, a repeated key's first value, a category over 255
  characters ignored).
- `InertiaBindings.setUrl(url, { replace })` (optional): Inertia's
  client-side `router.push`/`replace`, used to sync the list page's url.
- Translation keys `inbox_load_more`, `inbox_today`, `inbox_yesterday`
  (labels `loadMore`, `today`, `yesterday`).

### UI foundation

- `adonis-inertia-notifications/theme.css`: the toast design tokens
  (`--color-toast-*`, `--radius-toast`, `--toast-*` variables) for Tailwind
  v4.1+, light and dark. `adonis-inertia-notifications/shadcn.css` maps them
  to the shadcn/ui variables (`--popover`, `--border`…).
- Translations: `setTranslations`, `trans`, `DEFAULT_TRANSLATIONS` and the
  `TranslationKey` / `TranslationParams` / `TranslationValue` types, from
  `./client` and `./react`. A custom toast type is announced with a
  `toast_type_<type>` translation the app registers.
- Icons: the built-in Heroicons paths, `setIconResolver` and `resolveIcon`
  (with `IconContext`, `IconResolverFn`), from `./client` and `./react`.
- `./react` also exports what a custom toast component needs: `ToastType`,
  `VisibleToast`, `ToastComponentProps`, `ToastRenderHelpers`, `ActionClick`
  and the error toast types.

### Testing

- `adonis-inertia-notifications/testing`: `readToasts`, `assertToast` and
  `assertNoToasts` read the toasts of a response: the `X-Notifications-Toasts`
  header, an Inertia page's flash, and, with the `@adonisjs/session` Japa
  plugin, the session flash a redirect wrote (`response.flashMessages()`),
  for `@japa/api-client` responses and plain `{ headers, body,
flashMessages? }` objects. Malformed headers fail with a clear message,
  toasts found in several places count once (by `id`), and `ToastData` and
  `ActionData` are re-exported.

### Client (React)

- `<Toaster>` from `adonis-inertia-notifications/react`, adapted from
  inertiaui/notifications: stacked toasts per position, named Toasters,
  swipe to dismiss, pause on hover, focus and hidden tab, `F8` to reach the
  toasts and `Escape` to dismiss, screen reader announcements (errors
  assertive, others polite), toasts kept usable above modal dialogs, and
  the `position`, `name`, `expand`, `visibleToasts`, `progress`, `swipe`,
  `hotkey`, `aboveModals`, `offset`, `gap`, `labels`, `icons`,
  `iconResolver`, `classes`, `components`, `renderToast` and `renderIcon`
  props. The limit stays an app setting (`initNotifications({ toasts:
{ limit } })`). GET actions with a safe url render as links, so modified
  and middle clicks are left to the browser; while an action runs, every
  click on a link (modified ones included) is ignored. A toast with `icon:
false` shows no icon. A toast sent to a Toaster name that nothing mounted
  is warned about once per name. An icon from `icons`, a
  resolver or the global resolver that is neither a React element nor a
  component falls back to the built-in icon. Styled with Tailwind v4.1 or
  newer: import `theme.css` (and optionally `shadcn.css`) and add an
  `@source` that reaches the installed package's `build/src/client`.
  Renders nothing on the server.
- `react-dom` `^19` is an optional peer dependency. The `./react` entry
  imports it (the Toaster's portal), so apps using that entry need it
  installed, hooks only included.
- `adonis-inertia-notifications/react`: `initNotifications()` (call once in the
  browser entry, before `createInertiaApp`), `useNotifications()` (counts,
  paginated list, optimistic read/unread/archive/delete/complete, bulk actions,
  `refresh`, bound `runAction(action)`) and `useToasts(name?)` (the toasts of
  one Toaster, the whole `state`, and the `toast` functions bound to the
  client, `runAction(id, index, event?)` included), plus the `toast` and
  `runAction(action)` helpers for code outside components.
- `adonis-inertia-notifications/client`: the framework-agnostic core
  (`initNotifications`, `getNotificationsClient`, `createInertiaBindings`,
  `transmitAdapter`, `runAction`, `InboxHttpError` and their types).
  `transmitAdapter` also takes a promise or a factory for a lazily loaded
  Transmit client; a factory runs on the first subscription only, so a page
  without a channel (logged out) opens no connection.
- Counts carry `at`, the server time they were read at, and the client only
  moves forward: a page rendered before a change was stored, a prefetched
  page, a late realtime message or an out-of-order answer no longer bring
  an older number back. Nothing has to be awaited before navigating. A send
  inside a transaction reads its counts after the commit, so they are never
  stamped before what others committed meanwhile.
- While the realtime connection is down the counts are polled every 30 s
  (`fallbackPoll`; `0`, `false` or `null` turn it off), so the bell keeps
  moving through an outage, including one the browser does not recover from
  and a Transmit client that never loaded.
- The suite also runs on Postgres (`pnpm test:pg`, and in CI).
- An action that fails never puts back an item deleted elsewhere in the
  meantime.
- Only a page that came from the server carries fresh counts. Client-side
  visits (`router.replace`, `router.push`, `replaceProp`), history entries
  (back/forward) and prefetched pages reuse props rendered earlier, so they
  no longer bring back counts a confirmed change already moved; a history
  or prefetched page asks the server for the counts instead. They still
  hydrate a first page and a change of inbox (another user or tenant).
- Inertia `^3.11.0` is now required (`navigate` tells history visits apart
  from that version on).
- A lazily loaded Transmit client that fails to load (a chunk that did not
  download) is retried after 5s and 30s while something is subscribed, then
  on the next subscription; a factory that throws no longer blocks its
  channel, and a rejected promise never surfaces as an unhandled rejection.
- A `load()` waiting for the shared prop ends, without a request, on a page
  whose props do not carry it.
- A `load()` called before the first page
  is reported (a page's mount effect) waits for the shared prop instead of
  requesting an empty url.
- Realtime through `@adonisjs/transmit`: new items and changes reach every tab
  of the recipient; the tab that made a change is left out via `x-transmit-uid`.
  `realtime: false` (or no adapter) turns it off.
- Cross-tab sync over `BroadcastChannel` (`crossTab`, on by default) and
  optional counts polling (`poll`, paused while the tab is hidden; `0`/`false`/`null`/`undefined` is
  off, `NaN` or a negative value throws).
- SSR-safe: nothing touches the DOM at import time, and the hooks render the
  empty state on the server.
- `client.destroy()` detaches the client; mounted hooks keep the last state
  instead of throwing.
- Error toasts (adapted from inertiaui/notifications), opt-in:
  `InitOptions.errorToasts` is `false` by default. Use `true` for the
  defaults, or an object with, per status, a title, `{ title, description }`
  or `false` to leave it to Inertia; any status can be added (`404: 'Not
found'`), and a status's own entry wins over `default` (every 5xx). The README recommends
  `errorToasts: import.meta.env.PROD`. A failed request through Inertia's
  http client (visits, `useHttp`, the `http` helpers) with 403, 419, 429,
  5xx or no answer (`ERR_NETWORK` only) shows an error toast, and for a
  visit it replaces Inertia's error dialog. 422, other 4xx, Inertia error
  pages and the inbox's own requests never toast. Toasts the server sent
  with the failure replace the error toast. There is one stable id per
  text, so repeats do not stack. `InertiaBindings` gains `onHttpException`
  and `onRequestFailure`.
- **Full client toast API** (adapted from inertiaui/notifications; breaking, listed above):
  - `toast(title, opts?)` is callable (type `info`), with `default`, `info`,
    `success`, `warning`, `error`, `loading`, `update`, `dismiss(id?, reason?)`,
    `promise` (returns `{ id, unwrap }`; a function that throws counts as a
    rejection), `track(msgs, visit?)` (Inertia visit options with the
    callbacks filled in, with the upload progress on the loading toast:
    `router.post(url, data, toast.track({ loading: 'Saving…' }))`), `fromHeaders`,
    `pause`/`resume(id?, reason?)`, `timer(id)` and `runAction(id, index,
event?)` (a modified click on a link action is left to the browser).
    `show` now takes `(title, opts)` instead of a `ToastData`-like object.
  - Options: every `ToastData` field, `action` shorthand, `politeness`,
    `onClose(reason)`, `onRemove()`; browser actions may have an `onClick`
    (a returned promise keeps the action pending).
  - The store's state is `{ toasts: VisibleToast[], queued }`. Toasts carry
    `count`, `revision`, `politeness`, `pendingAction` and `state`
    (`visible`/`closing`); a dismissed toast stays as `closing` for
    `removeDelay` (200 ms) before it leaves.
  - Default duration by length (5 to 12 s; warnings at least 8 s); errors,
    loading toasts and toasts with an action without `altText` stay open.
  - Beyond the limit toasts are queued by priority (error > warning > with
    actions > rest) instead of dropping the oldest; `overflow: 'drop-oldest'`
    or `'hide'` change that. Identical toasts are counted ("×2").
  - `InitOptions.toasts` (`limit`, `overflow`, `defaultDuration`,
    `persistentErrors`, `durationScale`, `autoDismiss`, `removeDelay`,
    `dedupe`); `maxToasts` stays as an alias of `toasts.limit`.
  - `useToasts()` also returns `state`, `update`, `promise`, `track`, `timer`,
    `runAction` and the typed helpers.
  - `runAction` honours `preserveScroll`, `preserveState` and `only`. Unset
    (`null`), a POST/PUT/PATCH/DELETE action keeps state and scroll when it
    lands on the current page; GET visits start fresh. Another method than
    GET is always an Inertia visit, even with `external`/`newTab`. An action
    with an `event` and a url now dispatches the event and still runs.
  - Client toasts vet `image` with the same rule as the server, and every
    action field gets its default (hand-made header payloads may omit them);
    an action with nothing to run is dropped, with one console warning.
  - `initNotifications()` called again with different options (`fallbackPoll`
    included) warns once that they are ignored.
  - `client.destroy()` removes the toasts at once and leaves no timer behind;
    a promise or visit that settles afterwards, or a later `show()`, does
    nothing.
  - A `defaultDuration` function that returns `undefined`, NaN, a negative or
    an infinite number falls back to the built-in rule; `null` is persistent.
  - A non-string title is coerced (`String(title)`, or the `title` of an
    object) with one warning, instead of being stored as is.
  - **Wire (breaking, listed above):** `ToastData` gains `explicitId`, `true` only when the
    app set the id (`.id()` on the server, `id` in the browser). Server toasts
    without one are counted like browser toasts ("×2", actions included when
    they match; the empty `data` object the server sends is no data); the
    same delivery arriving in the flash and the header still shows once, and
    a dismissed toast does not come back when its delivery id arrives again.
    A payload without the flag counts as explicit.
  - A plain toast is never counted into an open toast with an explicit id:
    the id's owner may replace or dismiss it, which would take the repeat
    along with it.

### Server

- A completion stored by action index (what the client sends) reads its
  `result.message` from that action's `result`, translated when read; an
  explicit `message` still wins.
- Categories, tabs and per-category counts: `categories`, `categoryFilter`,
  `tabs` and `selectable` in the config (validated by `defineConfig`), `?tab=`
  and a validated `?category=` on the list route, and unread counts per
  category and per tab folded into the single counts statement (jsonb
  containment on Postgres, `json_type`/`json_extract` on SQLite,
  `JSON_CONTAINS` on MySQL for tab meta). Labels are translated per request.

- **Wire (breaking, listed above):** toasts carry `icon`, `image`, `progress` (0..1,
  clamped), `dismissible` (default `true`), `position` and `toaster`, always
  present in the JSON, and `data`, sent only when `.with()` set any (an
  always-present `{}` defeated the client's "×2" dedupe). `duration` is left
  out unless the toast set one
  (`.duration()`, `.persistent()`), so the client picks its default; `null`
  still means persistent. `ToastType` adds `default` and `loading` and accepts
  the app's own types (`Toast.make(title, 'deployment')`).
- `Toast.default()`, `Toast.loading()` (persistent by default) and the same on
  `ctx.toast`; `.icon()` (`false` for no icon), `.image()`, `.progress()`,
  `.dismissible()`, `.position()`, `.toaster()`, `.with(data)`,
  `.action(label, url)` next to `.action(ToastAction)`;
  `Toast.configureUsing(fn)` for defaults applied to every new toast
  (process-wide, `null` removes it).
- **Breaking, listed above:** the toast middleware sends the header only to callers that
  read it (`readsHeaders`: never an `EventSource`; `Sec-Fetch-Dest: empty`,
  else `Sec-Fetch-Mode` `cors`/`same-origin`, else `X-Requested-With` or an
  `Accept` preferring JSON); navigations, streams and subresources keep the
  toasts for the next page. Such a non-Inertia request gets the toasts in the
  `X-Notifications-Toasts` header whatever the body (a 204, text, a file),
  so `ctx.toast.success('Deleted'); return response.noContent()` shows its
  toast, together with the toasts the previous request flashed and no page
  showed yet (a poll landing right after a redirect). A navigation to a
  non-Inertia answer (a download, a plain page) flashes them for the next
  Inertia page. A toast sent in the header is never also flashed. The
  encoded value is kept under 8 KB (`MAX_TOASTS_HEADER_BYTES`): the newest
  toasts that fit are sent and the older ones are flashed for the next page.
- The package's declarations no longer include `tsdown.config.d.ts`
  (`pnpm compile` emits them from `tsconfig.build.json`).
- `translate: false` in the config sends toast and inbox texts as written
  (placeholders still filled), as the reference's `translate` switch.
- Toast titles and descriptions are translated like inbox items (a
  translation key, or literal text with `{placeholders}`), with `ctx.i18n`
  when the toast is delivered: `.values({ ... })` for the title,
  `.description(text, values)`. `.duration()` ignores negative, NaN and
  infinite values.
- Toast `image` keeps only rooted paths and `http(s)` urls, on the server and
  again in the client; anything else (`data:`, `javascript:`, `//host`)
  becomes `null`.
- **Wire (breaking, listed above):** every action (toast or inbox) carries
  `preserveScroll`, `preserveState`, `only`, `keepOpen`, `altText` and
  `result`, set with the `ToastAction` methods of the same names. The two
  preserve flags are `null` when unset, so the client can apply its default
  for the method, and `false` only when set so. Stored actions written before
  get the defaults (`null` / `false`) when read.
- Action texts (label, `altText`, `result`) take placeholder values
  (`ToastAction.make(label, values)`, `.altText(text, values)`,
  `.result(text, values)`) and are translated like titles: a toast's when it
  is delivered, an inbox item's when it is read. Inbox actions are stored
  untranslated with a `values` field that never reaches the client; actions
  stored before it are read as literals.
- Transmit broadcaster set up by the provider when `@adonisjs/transmit` is
  installed, with automatic channel authorization (a user only subscribes to
  their own channel, in their own tenant).
- **Breaking, listed above:** the inbox routes are named `inbox.*` by default (they were
  `notifications.*`), which leaves `notifications.*` to the app's own pages.
  `router.notifications({ as })` names them otherwise. The shared prop's `url`
  is read from the registered list route itself, not looked up by name.
- `InboxMessage.toRoute(name, params?, { qs }?)` and `ToastAction.toRoute(...)`
  take a route name instead of a ready link; it is resolved when the message
  is built and stored as a url, in commands and workers too (the routes are
  committed on demand there).
- The published migration uses `jsonb` columns (json or text on databases
  without it).
- `shareInbox()` and `flashToasts()` type their key (`inbox`, `notifications`),
  so the page props know it; with a custom `sharedProp` or `flashKey`, pass the
  key as a type argument (`shareInbox<'myInbox'>(ctx)`).
- `shareInbox()` runs its queries one after another, so a page rendered
  inside a transaction (an app's test suite) never sends a query while
  another runs on the same client (a pg warning today, an error in pg@9).

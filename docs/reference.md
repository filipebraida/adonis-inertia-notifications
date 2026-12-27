# Reference

This page lists the parts of the package you look up rather than read:
every key of `config/inbox.ts`, the parts and options of `initNotifications()`,
every method of the inbox manager, the HTTP routes,
the database tables, the shared prop, the wire types, the Ace commands and the errors.
Each feature is explained on its own page; this page links to it.

## Configuration

The configuration lives in `config/inbox.ts`, under the key `inbox`. (The
key `notifications` belongs to Facteur.) Every option is optional. The
values below are the defaults:

<!-- mirror: tests/types/readme/config.ts -->

```ts
import { defineConfig } from 'adonis-inertia-notifications'

export default defineConfig({
  table: 'inbox_notifications',
  notifiableType: 'users',
  routePrefix: '/_notifications',
  sharedProp: 'inbox',
  flashKey: 'notifications',
  perPage: 20,
  maxPerPage: 100,
  pruneAfterDays: 90,
  actions: { unread: true, archive: true, delete: true, complete: true, snooze: true, mute: true },
  // false: toast and inbox texts are sent as written, never through ctx.i18n
  translate: true,
  categories: {},
  // true: a chip per category; or a chosen subset: ['billing', { key: 'deploys', label: 'Releases' }]
  categoryFilter: false,
  tabs: [],
  selectable: true,
  // findNotifiable: (search) => User.find(search), who `inbox:send` sends to (see "Try a notification out")
  // the table of muted threads (see "Muting threads")
  mutesTable: 'inbox_mutes',
  // the table of the preferences and the pause (see "Preferences")
  preferencesTable: 'inbox_preferences',
  // the table of the web push devices (see "Web push")
  pushTable: 'inbox_push_subscriptions',
  // { comments: { limit: 5, seconds: 60 } }: needs @adonisjs/limiter (see "Throttling per category")
  throttle: {},
  throttleStore: null,
  // { channels: { inbox: { label: 'In the app' } } } turns preferences on (see "Preferences")
  // {} or { presets: [30, 60, 120, 'tomorrow'] } turns pausing on (see "Pausing")
  pause: false,
  // push: { publicKey, privateKey, subject } turns web push on (see "Web push")
  // localeOf: async (owner) => locale, each person's language (see "What a push carries")
  // timezoneOf: async (owner) => zone, each person's time zone (see "Time zones")
  // notificationHours: {} turns notification hours on (see "Notification hours")
  // digests: { url, notifiableOf } turns digests on (see "Digests"); needs preferences
  // the table of the held mail (see "Digests")
  digestTable: 'inbox_digest_items',
  // announcements: { audiences: {...} } turns announcements on (see "Announcements")
  // the tables of the announcements and of each person's state of them
  announcementsTable: 'inbox_announcements',
  announcementStatesTable: 'inbox_announcement_states',
})
```

The `config/inbox.ts` that `node ace configure` writes has the same options
as comments, each with a short note.

Pass `defineConfig` your input, not a copy of what it returned. The resolved
config carries a mark so the provider does not resolve it twice. A spread
copy (`{ ...defineConfig(x), more }`) loses the mark, is read as input
again, and is refused at boot when preferences are on.

### General options

| Key              | Type              | Default                 | Meaning                                                                                                                                                                                                    |
| ---------------- | ----------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `table`          | `string`          | `'inbox_notifications'` | The table of the inbox items. The published migrations create this name: for another name, edit them before you run them.                                                                                 |
| `notifiableType` | `string`          | `'users'`               | The value stored as the notifiable type. The routes, the shared prop and `page()` use it with `auth.user.id` unless you call `resolveNotifiableUsing()`. Change it if your recipients are not users.      |
| `routePrefix`    | `string`          | `'/_notifications'`     | The prefix of the routes that `router.notifications()` registers. The shared prop's `url` falls back to it until the routes are registered.                                                               |
| `sharedProp`     | `string`          | `'inbox'`               | The name of the Inertia shared prop. If you change it, name it for the types too: `shareInbox<'myInbox'>(ctx)`.                                                                                           |
| `flashKey`       | `string`          | `'notifications'`       | The session flash key that carries toasts across redirects. If you change it, name it for the types too: `flashToasts<'alerts'>(ctx)`. See [Sending](./sending.md).                                       |
| `perPage`        | `number`          | `20`                    | Items per page. It cannot be greater than `maxPerPage` (boot error).                                                                                                                                       |
| `maxPerPage`     | `number`          | `100`                   | The most items a client may ask for with `?per_page=`.                                                                                                                                                     |
| `pruneAfterDays` | `number`          | `90`                    | `inbox:prune` and `prune()` delete read or archived items older than this. A positive number of at most 365 000. See [Prune old rows](#prune-old-rows).                                                                                       |
| `realtime`       | `'auto' \| false` | `'auto'`                | `'auto'` plugs in the Transmit broadcaster when `@adonisjs/transmit` is installed and registered. `false` keeps the inbox offline even then. See [Realtime](./realtime.md).                               |
| `translate`      | `boolean`         | `true`                  | Toast and inbox texts go through `ctx.i18n` when the app has it. `false` sends them as written and only fills the `{placeholders}`. See [Translations and icons](./translations-and-icons.md).            |
| `selectable`     | `boolean`         | `true`                  | Lets users select items to change them together. `false` hides selection in the panel and turns `POST /batch` off (404).                                                                                  |
| `findNotifiable` | `(search) => user` | none                    | Who `node ace inbox:send` sends to, from what was typed (an id, an email). Answers the user, or `null` when there is none. See [Try a notification out](./sending.md#try-a-notification-out).            |

### Actions

`actions` turns single inbox actions off. Each key is a `boolean` and
defaults to `true`. Read and seen are always allowed.

| Key                | When `false`                                                                                                                           |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `actions.unread`   | Items cannot be marked unread.                                                                                                         |
| `actions.archive`  | Items cannot be archived or unarchived.                                                                                                |
| `actions.delete`   | Items cannot be deleted.                                                                                                               |
| `actions.complete` | Items cannot be completed.                                                                                                             |
| `actions.snooze`   | No snoozing and no Snoozed tab. The snooze routes and a batch snooze answer 404. Snoozes already made still end on time.              |
| `actions.mute`     | No muting. The mute routes and `/mutes` answer 404. The stored mutes stay, but they are not applied and not shown.                     |

The shared prop's `allowedActions` follows these keys. See
[Item lifecycle](./item-lifecycle.md) for snoozing and muting.

### Categories, chips and tabs

| Key              | Type                                               | Default | Meaning                                                                                       |
| ---------------- | -------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------- |
| `categories`     | `Record<string, InboxCategoryConfig>`              | `{}`    | The keys you pass to `.category()`, with a label, in display order.                           |
| `categoryFilter` | `boolean \| Array<string \| { key, label? }>`     | `false` | The category chips of the panel and the list page.                                            |
| `tabs`           | `InboxTabConfig[]`                                 | `[]`    | Extra tabs after All, Unread, Snoozed and Archived.                                           |

```ts
export default defineConfig({
  categories: {
    billing: { label: 'inbox.categories.billing' },
    deploys: { label: 'Deploys' },
  },
  // Show the categories as filter chips in the panel.
  categoryFilter: true,
  tabs: [
    // The deploys sent with .with({ env: 'prod' }).
    { key: 'production', label: 'Production', category: 'deploys', meta: { env: 'prod' } },
    // Several categories at once.
    { key: 'money', label: 'Money', category: ['billing'] },
  ],
  // false hides selection in the panel and turns POST /batch off (404).
  selectable: true,
})
```

A category entry (`InboxCategoryConfig`):

| Field         | Type       | Default                    | Meaning                                                                                                                                                                         |
| ------------- | ---------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`       | `string`   | required                   | A translation key or a literal. Shown on the chip and in the panel.                                                                                                             |
| `description` | `string`   | none                       | Shown under the label on the preferences screen. Ignored without a `preferences` block.                                                                                         |
| `channels`    | `string[]` | every preference channel   | The preference channels the user can switch for this category. Without a `preferences` block, naming one is a boot error.                                                       |
| `group`       | `string`   | none                       | The preference group the category is listed under. Without a `preferences` block, naming one is a boot error.                                                                   |
| `locked`      | `boolean`  | `false`                    | Always sent and never shown as a choice (account and security notices). Even without a `preferences` block, a locked category goes through a mute and a pause.                   |
| `optIn`       | `boolean`  | `false`                    | Off until the user turns it on. A locked category is never opt-in. Ignored without a `preferences` block.                                                                       |
| `digest`      | `boolean`  | `false`                    | With digests on, the user picks how often its mail arrives. Needs a category that is not locked and offers a digest channel. Ignored without `digests`.                          |

See [Preferences and pause](./preferences-and-pause.md) and
[Digests and hours](./digests-and-hours.md) for the last five fields.

A tab entry (`InboxTabConfig`):

| Field      | Type                                         | Meaning                                                                                              |
| ---------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `key`      | `string`                                     | Sent back as `?tab=<key>`. Starts with a letter, then letters, digits, `-` and `_`.                  |
| `label`    | `string`                                     | A translation key or a literal.                                                                      |
| `category` | `string \| string[]`                         | Items of this category, or of any of these.                                                          |
| `meta`     | `Record<string, string \| number \| boolean>` | Items whose `.with()` meta has each of these values. Keys are letters, digits and `_`.             |

How categories and tabs behave:

- Each category and each tab gets an unread count (unread, not archived
  items of the user and tenant) in the counts and in the shared prop.
- Once any category is configured, `?category=` only accepts configured
  keys. Without configured categories it filters by whatever value was
  stored.
- `categoryFilter: true` shows one chip per configured category. A list
  shows only the listed ones, in the list's order. Each entry is a key or
  `{ key, label? }`. A label of its own is translated like a category's.
  Without it, the configured category's label is used. The other categories
  are still counted and still filter with `?category=`; they just have no
  chip:

  ```ts
  categoryFilter: ['billing', { key: 'deploys', label: 'Releases' }],
  ```

  Without configured `categories`, each entry needs its own `label`. Any
  stored category can be a chip then.

- A tab lists the not-archived items of its `category` (one or several)
  whose `.with()` meta has each of its `meta` values. Values compare by type
  and by value: `3` is not `'3'`, `true` is not `1`. Archived items stay out,
  as in **All**. `?filter=unread` narrows a tab to its unread items, and
  `?filter=archived` switches it to its archived items.
- Tab `meta` needs PostgreSQL, MySQL (8.0 or later) or SQLite. The app fails
  at boot on another database. Tabs with only a `category` work on any
  database. The whole test suite, tab meta included, runs on the three of
  them (`pnpm test`, `pnpm test:pg`, `pnpm test:mysql`).
- Every serialized item (list, show, `inbox.page()`) carries `tabs`: the
  keys of the tabs it matches. They are computed in JS with the same rules,
  so the browser can place arrivals and changes in a tab's list without
  knowing the tab's meta.

#### Details and limits of tab meta

- An array or an object stored under a meta key never matches a scalar, on
  any of the three databases. On MySQL each value is compared by
  `JSON_TYPE` and value, never with `JSON_CONTAINS` (which would find a
  scalar inside an array).
- The list (SQL) and the items' `tabs` (JS) can still disagree in three
  cases: integers beyond 2^53, numbers with more digits than a double
  holds (Postgres compares them exactly), and hand-written JSON with
  duplicate keys.

### Muting and throttling

| Key             | Type                                                    | Default         | Meaning                                                                                                                                                                                       |
| --------------- | ------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mutesTable`    | `string`                                                | `'inbox_mutes'` | The table of muted threads. The published migrations create this name: for another name, edit them before you run them.                                                                     |
| `throttle`      | `Record<string, { limit: number, seconds: number }>`    | `{}`            | At most `limit` items of a category reach a recipient every `seconds`. The rest are stored and arrive quietly (counted and listed, no toast). Keys are category keys. Needs `@adonisjs/limiter`. |
| `throttleStore` | `string \| null`                                        | `null`          | The store of `config/limiter.ts` the throttle counts in. `null` uses the limiter's default store.                                                                                            |

`limit` and `seconds` are positive integers. Once any category is
configured, a `throttle` key must be a configured category. See
[Item lifecycle](./item-lifecycle.md).

### Preferences and pause

| Key                | Type                                   | Default               | Meaning                                                                                                                                                       |
| ------------------ | -------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `preferences`      | `{ channels, groups? }`                | off                   | Lets users choose, per category, which channels reach them. Off until at least one channel is configured and a category offers it.                           |
| `pause`            | `false \| { presets? }`                | `false`               | Lets users pause notifications for a while: new items arrive quietly. `{}` turns it on with the default presets.                                             |
| `preferencesTable` | `string`                               | `'inbox_preferences'` | The table of the preferences and the pause. The published migrations create this name: for another name, edit them before you run them.                      |

| Field                                 | Type                     | Default                       | Meaning                                                                                                                              |
| ------------------------------------- | ------------------------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `preferences.channels.<key>.label`    | `string`                 | the channel's key             | The column heading: a translation key or a literal.                                                                                  |
| `preferences.channels.<key>.via`      | `string[]`               | `[key]`                       | The Facteur channels the column covers. While `push` is configured, `'push'` names web push here.                                     |
| `preferences.channels.<key>.globalSwitch` | `boolean`            | `true`                        | Whether the user can turn the whole channel off at once.                                                                             |
| `preferences.groups.<key>.label`      | `string`                 | required                      | A heading the preferences screen lists categories under.                                                                             |
| `preferences.groups.<key>.description`| `string`                 | none                          | Shown under the heading.                                                                                                             |
| `pause.presets`                       | `Array<number \| 'tomorrow'>` | `[30, 60, 120, 'tomorrow']` | The choices of the pause menu, in order: whole minutes (at most 366 days), or `'tomorrow'` (8:00 the next day, in the browser's time). |

Channels and groups are shown in the order you write them. A Facteur
channel is covered by one column only. A `via` that names no channel of
`config/notifications.ts` logs a warning. See
[Preferences and pause](./preferences-and-pause.md).

### Web push

| Key         | Type                    | Default                      | Meaning                                                                                                                                                                                     |
| ----------- | ----------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `push`      | `InboxPushConfig`       | off                          | A notification on the user's devices with the app closed. With `publicKey`, `privateKey` and `subject` all unset (or empty), push is off and the boot logs it once.                        |
| `localeOf`  | `(owner) => locale`     | none                         | The language of each person's texts, such as their pushes. `undefined` or `null` gives the app's default locale. `push.localeOf` is an alias; setting both fails at boot.                  |
| `pushTable` | `string`                | `'inbox_push_subscriptions'` | The table of each person's devices. The published migrations create this name: for another name, edit them before you run them.                                                            |

The fields of `push`:

| Field         | Type                                           | Default                                    | Meaning                                                                                                                                                                       |
| ------------- | ---------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `publicKey`   | `string \| undefined`                          | required                                   | The VAPID public key (a P-256 point of 65 bytes, URL-safe base64). `node ace inbox:push:vapid` makes a pair.                                                                  |
| `privateKey`  | `string \| undefined`                          | required                                   | The VAPID private key (a P-256 scalar of 32 bytes, URL-safe base64).                                                                                                         |
| `subject`     | `string \| undefined`                          | required                                   | A `mailto:` address or an `https://` URL where a push service can reach you. Apple refuses `localhost` and example domains.                                                   |
| `ttl`         | `number`                                       | `86400`                                    | Seconds a push service keeps an undelivered push. A positive integer.                                                                                                        |
| `urgency`     | `'very-low' \| 'low' \| 'normal' \| 'high'`    | `'normal'`                                 | How urgently the push service delivers.                                                                                                                                       |
| `icon`        | `string \| null`                               | `null`                                     | The icon of a push whose actor has no `https` avatar: an absolute `https://` URL without a user name.                                                                         |
| `url`         | `string \| null`                               | the origin the browser subscribed from     | The absolute base of the links a push opens. Set it in production. Keep the path of an app served under a sub-path. An app that prefixes its own routes must not set it.      |
| `hosts`       | `string[]`                                     | the services of Chrome, Firefox, Safari, Edge | The push services the server may call: an exact host, or `*.` and a domain. Default: `fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`. |
| `preview`     | `'full' \| 'generic'`                          | `'full'`                                   | `'generic'` leaves the title and the body out of the push, so a lock screen shows nothing of the notification.                                                               |
| `dispatch`    | `(send, job) => void \| PromiseLike<unknown>`  | send at once, not awaited                  | Runs each push once the inbox row is committed. Call `send()` later, or store `job` in a queue whose worker calls `inbox.push.deliver(job)`.                                  |
| `concurrency` | `number`                                       | `50`                                       | How many sends the default dispatcher runs at once. The rest wait in memory. Not applied to your own `dispatch`.                                                              |
| `ownerOf`     | `(user, { guardName }) => { type, id } \| null` | the user's `inboxTarget()`, else `notifiableType` and `id` | Who a user signing in is, as the inbox names its owner. Set it when you use `resolveNotifiableUsing()`.                                                   |
| `localeOf`    | `(owner) => locale`                            | none                                       | An alias of the top-level `localeOf`.                                                                                                                                         |

With only some of the three keys set, the boot fails and names what is
missing. See [Web push](./web-push.md).

### Digests and notification hours

| Key                 | Type                                  | Default                | Meaning                                                                                                                                                                                         |
| ------------------- | ------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `digests`           | `false \| InboxDigestsConfig`         | `false`                | A category with `digest: true` sends its mail every hour, day or week in one message, as each user picks. Needs `preferences` and `luxon`, and `inbox:digests:send` every minute.             |
| `notificationHours` | `false \| { days? }`                  | `false`                | Each user may choose the hours they accept notifications in. Outside them new items arrive quietly and held mail waits. `{}` turns it on. Needs `luxon`.                                      |
| `timezoneOf`        | `(owner) => zone`                     | none                   | Each person's time zone (an IANA name). `null` or `undefined` uses the zone their browser saved, else `digests.timezone`.                                                                       |
| `digestTable`       | `string`                              | `'inbox_digest_items'` | The table of the messages held for a digest or a later send. The published migrations create this name: for another name, edit them before you run them.                                      |

The fields of `digests`:

| Field            | Type                                  | Default                          | Meaning                                                                                                                                                   |
| ---------------- | ------------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`            | `string`                              | required                         | The absolute `http(s)` base of the links in a digest.                                                                                                     |
| `notifiableOf`   | `(owner) => notifiable \| null`       | required                         | The notifiable Facteur sends an owner's digest to. `null` forgets their held messages.                                                                    |
| `channels`       | `string[]`                            | `['mail']`                       | The preference channels whose messages can wait for a digest. Never one that covers the inbox or web push.                                                |
| `frequencies`    | `Array<'hourly' \| 'daily' \| 'weekly'>` | all three                     | The frequencies offered besides `'instant'`.                                                                                                              |
| `time`           | `string`                              | `'08:00'`                        | When daily and weekly digests go out, `HH:MM` in the person's zone.                                                                                       |
| `weekday`        | `InboxWeekday`                        | `'monday'`                       | The day of the weekly digest.                                                                                                                             |
| `timezone`       | `string`                              | `'UTC'`                          | The zone of a person without one. An IANA name, not an offset.                                                                                            |
| `inboxUrl`       | `string \| null \| (owner) => ...`    | `null`                           | The inbox page the digest links to. `null` hides the button.                                                                                              |
| `preferencesUrl` | `string \| null \| (owner) => ...`    | `null`                           | The preferences page the digest links to. `null` hides the link.                                                                                          |
| `notification`   | `() => import(...)`                   | the package's `InboxDigestNotification` | The class that sends the digest, to use your own layout.                                                                                           |
| `redeliver`      | `Record<string, () => import(...)>`   | `{}`                             | The notification classes `unlessReadWithin()` may send again later, keyed by the notification's name.                                                    |
| `lease`          | `number`                              | `600`                            | Seconds a sender holds the messages it claimed. At least 60.                                                                                              |
| `batch`          | `number`                              | `100`                            | Owners claimed at once. One `sendDue()` call sends up to ten batches.                                                                                     |

`notificationHours.days` gives the starting ranges of each day,
`'HH:MM-HH:MM'` in 24 h, at most 4 a day. A day left out starts at
`07:00-22:00`. An empty list is a day without hours. See
[Digests and hours](./digests-and-hours.md).

### Announcements

| Key                       | Type                                 | Default                       | Meaning                                                                                                                                                         |
| ------------------------- | ------------------------------------ | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `announcements`           | `false \| InboxAnnouncementsConfig`  | `false`                       | A message published once to everyone, a tenant or a named audience. Each person sees it in the notification center with their own state. `{}` turns it on.     |
| `announcementsTable`      | `string`                             | `'inbox_announcements'`       | The table of the announcements. The published migrations create this name: for another name, edit them before you run them.                                     |
| `announcementStatesTable` | `string`                             | `'inbox_announcement_states'` | The table of each person's state of an announcement (read, seen, archived, snoozed, removed). Same note on the migrations.                                      |

| Field             | Type                                         | Default | Meaning                                                                                                                                                                                |
| ----------------- | -------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audiences`       | `Record<string, (owner, ...params) => boolean>` | `{}` | The named audiences. Each answers whether an owner belongs to it. Anything but `true` hides the announcement. Names are 1 to 100 characters, without `:` or `,`.                    |
| `broadcast`       | `boolean`                                    | `false` | Tell the open tabs at once. Off, an announcement shows on the next page or counts read.                                                                                               |
| `spread`          | `number`                                     | `1000`  | With `broadcast`, each tab waits a random time up to this many milliseconds (0 to 60000) before it fetches the announcement.                                                          |
| `audienceTimeout` | `number`                                     | `1000`  | How long all the audience calls of one read may take together, in milliseconds (1 to 60000). A call that has not answered hides its announcements for that read, and is logged.       |

See [Announcements](./announcements.md).

### What `defineConfig` refuses at boot

A bad config throws `E_INBOX_INVALID_CONFIG` at boot, not on the first
request.

General options:

- `categories`, `throttle` or `actions` that is not an object by key (a
  list fails too);
- `perPage` greater than `maxPerPage`;
- `pruneAfterDays` that is not a positive number of at most 365 000;
- `findNotifiable` that is not a function;
- a `throttle` without `@adonisjs/limiter`, or with a `throttleStore` that
  `config/limiter.ts` does not have (checked by the provider).

Categories, chips and tabs:

- a category or tab key that does not start with a letter, or uses anything
  but letters, digits, `-` and `_`;
- a duplicate tab key, or one named after a built-in filter (`all`,
  `unread`, `archived`, `snoozed`);
- a tab entry that is not an object, or a tab with neither `category` nor
  `meta` (it would match everything: that is **All**);
- a tab category that is not among the configured `categories` (when any
  are configured);
- a meta key with anything but letters, digits and `_`, or a meta value
  that is not a string, a finite number or a boolean;
- a `categoryFilter` that is not `true`, `false` or a list; an entry that
  is listed twice, is not a configured category (when any are), or has no
  label to show;
- a missing label.

Preferences and pause:

- a category's `channels` entry or `group` that `preferences` does not
  configure (also without a `preferences` block, where nothing is
  configured), or a channel listed twice;
- `*` as a channel, group or category key (it stands for "every category"
  or "every channel" in the stored rows), and, with a `preferences` block,
  a key over 100 characters;
- a channel, group or field of the wrong type (`locked`, `optIn` and
  `globalSwitch` are booleans, `via` a non-empty list of channel names);
- two preference channels that cover the same Facteur channel (the error
  names both keys);
- a channel that covers `push` while `push` is not configured;
- a pause preset that is not whole minutes from 1 to 366 days or
  `'tomorrow'`, an empty `presets` list, and `pause: true`.

Web push:

- only some of `publicKey`, `privateKey` and `subject` set;
- a `subject` that is not a `mailto:` address or an `https://` URL;
- a `ttl` or `concurrency` that is not a positive integer, an unknown
  `urgency` or `preview`;
- an `icon` that is not an absolute `https://` URL without a user name or
  password, a `url` that is not an absolute `http(s)` URL;
- a `dispatch` or `ownerOf` that is not a function, an empty `hosts` list
  or an entry that is not a host;
- `localeOf` set both at the top level and in `push`.

Digests and notification hours:

- `digests` without preferences; a `digests.channels` entry that is not a
  preference channel, or covers the inbox or web push; an empty list;
- `digest: true` on a locked category, or on one that offers none of
  `digests.channels`; a `digest` that is not a boolean;
- a `time` that is not `HH:MM`, an unknown `weekday`, `frequencies` empty
  or with `'instant'` or an unknown value, a `timezone` that is not an IANA
  name, a `url` that is not an absolute `http(s)` URL, an `inboxUrl` or
  `preferencesUrl` that is neither a string, `null` nor a function;
- `notifiableOf` missing or not a function, `notification` not a function,
  `redeliver` not an object of functions, a `lease` under 60 seconds, a
  `batch` that is not a positive integer;
- `notificationHours` that is not `false` or an object, an unknown day, a
  bad range, more than 4 ranges in a day, no range in the whole week;
- `timezoneOf` that is not a function;
- from the provider: Luxon missing (`npm install luxon`), or a
  `digests.notification` that cannot be imported or lacks the
  `as<Channel>Message()` or the `deliverBy` entry of a digest channel.

Announcements:

- `announcements` that is not `false` or an object; `audiences` that is not
  an object of functions, or an audience name that is not 1 to 100
  characters without `:` or `,`;
- a `broadcast` that is not a boolean, a `spread` outside 0 to 60000, an
  `audienceTimeout` outside 1 to 60000 (whole milliseconds).

## Client options

`initNotifications()` sets up the browser client. Call it once, in the
browser entry, before `createInertiaApp` (see
[Set up the app entries](./getting-started.md#set-up-the-app-entries)).
React and Vue take the same options.

| Option | Default | Description |
| --- | --- | --- |
| `parts` | required | The parts to start, in any order: each starts after the parts it needs. Without `parts`, `initNotifications()` throws. |
| `flashKey` | `'notifications'` | Must match `flashKey` in `config/inbox.ts`. |

Every part comes from `adonis-inertia-notifications/client/<entry>`, and also
from `./client`, `./react` and `./vue`. A part whose needs are not listed
throws at init, naming the part to add and its entry.

| Part | Entry | Needs | Options |
| --- | --- | --- | --- |
| `toasts(options?)` | `toasts` | nothing | `limit` and the other toast settings (see [Durations, duplicates and the queue](./custom-ui.md#durations-duplicates-and-the-queue)), `errorToasts` |
| `counts(options?)` | `counts` | nothing | `sharedProp`, `requestTimeout` |
| `item()` | `item` | `counts` | none |
| `realtime(adapter, options?)` | `realtime` | `counts` | `poll`, `fallbackPoll` |
| `arrivalToasts(options?)` | `arrival-toasts` | `toasts`, `counts`, `item` | `mode` |
| `crossTab()` | `cross-tab` | `counts`, `item` | none |
| `announcements()` | `announcements` | `realtime`, `counts`, `item` | none |
| `inbox()` | `inbox` | `counts`, `item` | none; the components that read it start it when missing |
| `preferences()` | `preferences` | `counts` | none; the components that read it start it when missing |
| `push()` | `push` | `counts`, `item` | none |
| `alerts(options?)` | `alerts` | `counts`, `item` | see [Browser alerts](./web-push.md#browser-alerts) |
| `allParts(options?)` | `all` | nothing | every option below, in one object; starts every part but `inbox()` and `preferences()` |

The options:

| Option | Part | Default | Description |
| --- | --- | --- | --- |
| adapter | `realtime` | | A realtime adapter: `transmitRealtime()`, from the `transmit` entry, or `transmitAdapter(...)`, from the `realtime` entry. `null` or `false` turns realtime off. See [Realtime](./realtime.md). |
| `poll` | `realtime` | off | Counts refresh interval in ms. Also usable next to an adapter, as a fallback. `0`, `false`, `null` or unset is off. |
| `fallbackPoll` | `realtime` | `30000` | Counts refresh interval in ms while the adapter is disconnected. `0`, `false` or `null` turn it off. Unused when `poll` is on. |
| `limit`, ... | `toasts` | see [Durations, duplicates and the queue](./custom-ui.md#durations-duplicates-and-the-queue) | Toast durations, limit (default 5) and queue (`ToastSettings`). In `allParts()`, the `toasts` object. |
| `errorToasts` | `toasts` | `false` | A toast when a request fails, in place of Inertia's error dialog. See [Error toasts for failed requests](./components.md#error-toasts-for-failed-requests). |
| `mode` | `arrivalToasts` | `'requested'` | Which realtime arrivals show a toast: `'requested'`, `'all'` or `'none'`. In `allParts()`, `arrivalToasts`. See [Arrival toasts](./components.md#arrival-toasts). |
| `requestTimeout` | `counts` | `30000` | Ms an inbox request may wait for its answer (at most 2147483647). Details below. |
| `sharedProp` | `counts` | `'inbox'` | Must match `sharedProp` in `config/inbox.ts`. |
| the alerts | `alerts` | off | Browser alerts: the unread count in the tab title and on the app icon, a sound and a system notification. In `allParts()`, `alerts`. See [Browser alerts](./web-push.md#browser-alerts). |
| `crossTab` | `allParts()` only | `true` | `false` leaves out `crossTab()`, which relays this tab's actions to the other tabs (`BroadcastChannel`). |

`allParts()` takes `realtime` (the adapter), `poll`, `fallbackPoll`,
`crossTab`, `toasts`, `errorToasts`, `arrivalToasts`, `requestTimeout`,
`sharedProp` and `alerts`. Moving from 0.5, where these were options of
`initNotifications()`, is in [Upgrading](./migration.md#05--06).

The client `initNotifications()` returns has:

- `use(part)`: starts a part after init. A part already running is skipped;
  its needs must be running.
- `has(name)`: whether a part runs (`client.has('inbox')`).
- `configure({ errorToasts?, arrivalToasts?, alerts? })`: changes those
  options while the client runs. Each goes to the part that owns it; one
  whose part does not run is ignored, with a warning.
- `destroy()`: stops every part.
- `toast`, `counts`, `item`, `inbox`, `preferences`, `push`: the stores of
  the parts that run.

Polling pauses while the tab is hidden and catches up when the tab comes
back. `initNotifications()` returns the client. Later calls return the same
client and ignore their options. `client.destroy()` detaches it (for tests
or HMR); components still mounted keep showing the last state. A `load()`
called on a page whose props do not carry the inbox prop ends without a
request.

**`requestTimeout`.** When the time is up, the request is aborted and fails
with an `InboxTimeoutError` (with a `.timeout` field; exported from
`./client`, `./react` and `./vue`).

- A load ends in the list's `error`.
- An action's outcome is unknown: the server may have applied it. So the
  rows keep the change while its items and the counts are read again. With
  more than 25 items, the change rolls back and the lists reload instead.
  When that first read says "not applied", it reads once more 4 s later. If
  the action was applied, it ends with no error. If not, it rolls back with
  `actionError`.
- Meanwhile `pendingChanges` names the item. The built-in row is
  `aria-busy`, and so is the control that was pressed.
- A `seen` report is not read again: the seen tracker reports it later.

## Inbox manager

The inbox manager is the server API. Import it from `services/main`:

```ts
import inbox from 'adonis-inertia-notifications/services/main'

const target = await inbox.targetFor(ctx) // { type, id, tenantId } of the logged-in user
```

Most methods take a `target`: `{ type: 'users', id: '1', tenantId: null }`.

### Read items

| Method                                                          | What it does                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `list(target, { filter?, tab?, category?, cursor?, perPage? })` | One page, newest first: `{ rows, nextCursor }`. `filter` is `all`, `unread`, `snoozed` (the running snoozes) or `archived`. `tab` is a configured tab key. It does **not** bring ended snoozes back. They stay where they were until a read that wakes them: `counts()`, the model's `inboxCounts()`, `page()`, `wake()`, the GET routes or the shared prop. |
| `counts(target, { wake? })`                                     | `{ unread, unseen, at, latest, visible }`, archived and snoozed items left out. Also `categories` and `tabs` when configured, `wakeAt` while a snooze is set, and `pausedUntil` while pausing is on. It first brings back the ended snoozes, unless `wake: false`.                                     |
| `query(target)`                                                 | A Lucid query builder already scoped to the target.                                                                                                                                                                                                                                             |
| `find(target, id)`                                              | One item, or `null`.                                                                                                                                                                                                                                                                             |
| `findByAnyId(target, id)`                                       | Like `find`, but also finds an item by an id it had before it moved to the top (a wake, a `key()` re-send, a collapse). It is found while that id is among the item's last 20 and the item among the owner's 200 newest; `null` otherwise. Does not wake.                                        |
| `page(ctx, { filter?, tab?, category?, perPage? })`             | The props of a full notifications page. See [A full notifications page](#a-full-notifications-page).                                                                                                                                                                                              |
| `revision(target)`                                              | The inbox's revision, as the shared prop sends it. `null` for an empty inbox.                                                                                                                                                                                                                    |
| `latestIds(target, limit)`                                      | The ids on top of the center (not archived, not snoozed past now), newest first, at most `limit`. The shared prop sends 5 as `latestIds`.                                                                                                                                                        |
| `findEntry(target, id)`                                         | An item of the center as the target sees it: its notification (by a previous id too, as `findByAnyId`), else an announcement it sees, else `null`.                                                                                                                                                |
| `listEntries(target, options)`                                  | `list()` merged with the announcements the target sees, newest first, with one cursor for both: `{ entries, nextCursor }`.                                                                                                                                                                       |
| `serializeEntries(...)`                                         | Turns entries into wire items (`InboxItem`) in the reader's locale.                                                                                                                                                                                                                              |

### Change items

| Method                                                       | What it does                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mark(target, ids, action)`                                  | `read`, `unread`, `seen`, `archive`, `unarchive` or `delete`. Returns the ids that changed.                                                                                                                                                                                      |
| `markAll(target, action, { before?, category?, tab?, onlyRead? })` | `read`, `seen` or `archive` over the visible list, up to the `before` id, narrowed to a tab and/or a category. `onlyRead` (archive only) leaves the unread items alone. Returns the ids that changed.                                                                       |
| `store(target, message)`                                     | Stores an `InboxMessage` for the target, as the inbox channel does. Returns the row, or `null` when nothing was stored. See [Sending](./sending.md).                                                                                                                             |
| `wouldStore(target, message)`                                | Whether `store()` would store the message now (mute and `once` rules): what `withInboxRules()` asks. Preferences are not part of it: `true` does not promise a row for a category switched off for the inbox.                                                                  |

### Snooze and mute

| Method                                    | What it does                                                                                                                         |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `snooze(target, ids, until)`              | Snooze until a `Date`. Returns the ids that changed.                                                                                 |
| `unsnooze(target, ids)`                   | End the snooze now. Returns the ids that changed.                                                                                    |
| `wake(target)`                            | Bring back the ended snoozes of the target (at most 20). Returns how many came back.                                                 |
| `wakeAll()`                               | Bring back the ended snoozes of everyone (what `inbox:unsnooze` runs). Returns how many came back.                                   |
| `mute(target, group)` / `unmute(target, group)` | Mute or unmute a thread for the target in its tenant.                                                                          |
| `isMuted(target, group)`                  | Whether the target muted the group, as stored.                                                                                       |
| `mutedGroups(target, groups)`             | Which of the groups the target muted, as a `Set`, as stored.                                                                         |
| `mutes(target)`                           | The target's mutes in its tenant, newest first, at most 500: `{ group, mutedAt }[]`.                                                 |

See [Item lifecycle](./item-lifecycle.md).

### Keyed and actionable items

| Method                                               | What it does                                                                                                                                                                                                             |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `complete(target, { id } \| { key }, { action?, message? })` | Records the outcome of an actionable item, and marks it read. `false` when nothing was done: no such item, or (by id) the item moved to the top under a new id meanwhile. By key it follows the row.        |
| `update(target, key, message \| (data) => data)`     | Rewrites a keyed item in place (progress, status). Read, seen and archived are kept. A function may run again when the row moved to the top meanwhile: keep it free of side effects. `false` when the target has no item with that key. |
| `retract(target, key)`                               | Deletes a keyed item that stopped being true.                                                                                                                                                                            |
| `revertResult(target, { id } \| { key })`            | Removes the result of an item, so it shows its actions again. Read stays. `false` when it had none.                                                                                                                     |
| `updateAll(key, message \| (row) => message)`        | `update()` for **every recipient** with the key.                                                                                                                                                                         |
| `retractAll(key)`                                    | `retract()` for every recipient with the key.                                                                                                                                                                            |
| `completeAll(key, { action?, message? })`            | `complete({ key })` for every recipient with the key.                                                                                                                                                                    |
| `revertResultAll(key)`                               | `revertResult({ key })` for every recipient with the key.                                                                                                                                                                |

See [Item lifecycle](./item-lifecycle.md) for `key()` and `once()`.

#### Act for every recipient

`update`, `retract`, `complete` and `revertResult` act on one target. Their
`...All` versions act on **every row with that key, whoever it belongs to,
in every tenant**: the build status each member of a team got, the approval
request each admin got, an invite revoked for everyone.

<!-- mirror: tests/types/readme/by_key.ts -->

```ts
// Everyone who got the build-42 notification sees it pass, in place.
await inbox.updateAll('build-42', InboxMessage.make('Build #42 passed').type('build'))

// Or a message per recipient: the row tells whose it is.
await inbox.updateAll('build-42', (row) =>
  InboxMessage.make('Build #42 passed').type('build').with({ for: row.notifiableId })
)

await inbox.completeAll('approval-7', { message: 'Approved by Sophie' })
await inbox.revertResultAll('approval-7')
await inbox.retractAll('invite-9')
```

- They match the rows stored with `key()` **or** `once()` under that string,
  as the single-target versions do. So `retractAll('x')` also deletes every
  user's `once('x')` marker row: a later `once('x')` send is delivered
  again to everyone.
- `updateAll` edits in place: same id, same position, read and seen as they
  were. `completeAll` marks the rows read, as `complete` does.
  `revertResultAll` leaves read alone.
- Each owner's open tabs are told (`update`, `retract` or `complete`, with
  that owner's own counts). Each call returns how many rows changed.
- The rows go 200 at a time, each batch in a transaction of its own. A
  failure stops the call, and the batches before it stay done.
- A row that moves to the top under a new id during the walk (a wake, a
  re-send of its key) is written under its current id, or skipped when it
  is gone. It is never written or counted twice.
- A function given to `updateAll` (or to `update(target, key, fn)`) may be
  called again for the same recipient when the row moved between the read
  and the write: keep it free of side effects.
- They are the only cross-owner writes of the manager, and they never look
  at a request. Use them with keys that mean the same thing for everyone
  who has them, never with a key a user chose.

### Preferences, pause and quiet time

| Method                                    | What it does                                                                                                                                                                                                                                                                                       |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `preferencesFor(target, translator?)`     | The target's preferences table in its tenant (`PreferencesResponse`): the channels with their own switch, the groups, and the categories with the choice on each channel they offer (a locked one reads on). Labels are translated with `translator` (such as `ctx.i18n`), or left as written. Empty lists while preferences are off. |
| `setPreferences(target, update, translator?)` | Saves a `PreferencesUpdate` and answers the table. Ignores an unknown or locked category, a channel the category does not offer, and a channel without a switch. Stores what differs from the stored value (and a value with no row yet, even the default). Emits `inbox:preferences_changed` when something changed. |
| `allows(target, category, channel)`       | Whether a send of that category goes out on that **Facteur** channel for the target: what the inbox channel and `withInboxRules()` apply. `true` without a query while preferences are off. Also `true` for no category, a category outside the table, a locked one, or a channel the preference channels do not cover or the category does not offer. |
| `channelVerdicts(target, category, trx?)` | The same for every Facteur channel the preference channels cover, with one query: `{ inbox: true, mail: false }`. Runs in `trx` (a savepoint of it) when given.                                                                                                                                  |
| `holdPlan(owner, category, message, trx?)` | `channelVerdicts()`, plus which channels of the send to hold for a digest, from the same read. `withInboxRules()` calls it while digests are on.                                                                                                                                                  |
| `hold(target, item, trx?)`                | Writes one held channel of a send in the digest table. Throws when the write fails; `withInboxRules()` then sends the channel at once.                                                                                                                                                            |
| `linkHeld(target, links, client?)`        | Finds the inbox row each held item belongs to.                                                                                                                                                                                                                                                    |
| `pause(target, until)`                    | Pauses the person's notifications until a `Date`, in every tenant. The end must be in the future and at most 366 days ahead, else `E_INBOX_INVALID_PAUSE`. Saved even while pausing is off.                                                                                                       |
| `resume(target)`                          | Ends the pause. `true` when one was running.                                                                                                                                                                                                                                                      |
| `pausedUntil(target)`                     | When the person's pause ends, or `null`: not paused, ended, or pausing off.                                                                                                                                                                                                                       |
| `quietNow(owner)`                         | Whether the person is paused or outside their notification hours now. A read that fails answers `false` (logged).                                                                                                                                                                                 |
| `quietState(owner, client?)`              | What quiets the person now: `{ pausedUntil, hours, timezone }`.                                                                                                                                                                                                                                   |
| `timezoneOf(owner)`                       | The person's zone: `timezoneOf` from the config, else the zone they saved, else `digests.timezone`, else `'UTC'`.                                                                                                                                                                                 |
| `localeOf(owner)`                         | The person's language as the config's `localeOf` answers it, or `undefined` for the app's default.                                                                                                                                                                                               |

See [Preferences and pause](./preferences-and-pause.md) and
[Digests and hours](./digests-and-hours.md).

### Import past notifications

| Method                                                   | What it does                                                         |
| -------------------------------------------------------- | -------------------------------------------------------------------- |
| `import(target, message, { sourceId, sentAt, readAt? })` | Stores a past notification as it happened.                           |
| `importMany(target, rows)`                               | `import()` for many rows, 200 per insert. Returns how many were stored. |

See [Item lifecycle](./item-lifecycle.md).

### Requests, tenants and realtime

| Method                                                     | What it does                                                                                                    |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `resolveContextUsing((ctx) => tenantId)`                   | How the tenant of a request is found. Without it, items are tenantless.                                         |
| `resolveNotifiableUsing((ctx) => ({ type, id }) \| null)`  | How the notifiable of a request is found (sync or async). Without it: `auth.user`.                              |
| `targetFor(ctx)`                                           | The target of the request (the resolver, or the logged-in user), or `null`.                                     |
| `identityOf(target)`                                       | The opaque key the shared prop carries as `identity`.                                                           |
| `personKeyOf(target)`                                      | The opaque key the shared prop carries as `push.owner`.                                                         |
| `channelFor(target)`                                       | The realtime channel of a notifiable, when the broadcaster names one; else `null`.                              |
| `announcementChannelsFor(target)`                          | The announcement channels the shared prop sends; `[]` while `announcements.broadcast` is off.                   |
| `setBroadcaster(broadcaster \| null)`                      | Plugs in a realtime transport. See [Realtime](./realtime.md).                                                   |

### Maintenance

| Method        | What it does                                                                                                                                                                                                                  |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prune(days?)` | Deletes items read or archived more than `days` ago (default `pruneAfterDays`). Returns how many. `days` must be a positive number of at most 365 000 (about 999 years). 0, a negative, a non-finite or a larger number is a `RangeError`. |

The limit of 365 000 days exists because a cutoff before the year 1000
compares wrong as text on SQLite and MySQL. The same rule applies to
`pruneAfterDays` (a `defineConfig` error) and to `inbox:prune --days`
(exit 1).

### Web push: `inbox.push`

| Member                                                                     | What it does                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `push.enabled`                                                             | Whether push is configured.                                                                                                                                                                                                                                                        |
| `push.subscribe(target, subscription, { origin, userAgent, previous?, refresh? })` | Stores a browser's subscription (`PushSubscribeRequest`) as a device of the target's person: what `POST /push/subscribe` does. An endpoint another person had moves to this one, except with `refresh: true`, whose write depends on the owner (`null` then). The person's 20 most recently active devices are kept. Checks the endpoint against `push.hosts` and the keys before writing (`E_INBOX_INVALID_PUSH_SUBSCRIPTION`). Stores the device with its `applicationServerKey` (the current key when left out; another key is refused). |
| `push.refreshes(...)`                                                      | Whether a page's re-save (`refresh: true`) of an endpoint may save it for the target's person. Read on the write connection.                                                                                                                                                      |
| `push.keyChanged(applicationServerKey)`                                    | Whether a subscription made with that key (URL-safe base64) is of another key than the current one, because the app rotated its keys. This is what answers the 409 of `POST /push/subscribe`.                                                                                    |
| `push.unsubscribe(target, endpoint)`                                       | Removes the person's device of that endpoint. `true` when there was one.                                                                                                                                                                                                           |
| `push.release(endpoint)`                                                   | Removes the device of that endpoint, whoever owns it. `true` when there was one.                                                                                                                                                                                                   |
| `push.devices(target, currentHash?)`                                       | The person's devices (`PushDevice[]`), the most recently active first, with `current` on the one of `currentHash` (a device cookie's value).                                                                                                                                       |
| `push.removeDevice(target, id)`                                            | Removes one device by id. `false` for one that is gone or someone else's.                                                                                                                                                                                                          |
| `push.hasDevices(target)`                                                  | Whether the person has any device. Read on the write connection.                                                                                                                                                                                                                   |
| `push.device(target, hash)`                                                | The person's device of a cookie's hash. Read on the write connection.                                                                                                                                                                                                              |
| `push.forgetDevice(ctx)`                                                   | What a sign-out does to this browser's device: clears the cookie on this response and removes the device (three attempts, then logged). Never rejects. A flow that awaits it may wait for all three attempts (25 ms and 50 ms apart) when the database fails.                     |
| `push.forgetOwner(target)`                                                 | Removes every device of the person, in every tenant, and returns how many. Call it when you delete an account, so a person who is gone leaves no endpoint, browser or origin behind. Works with push off; without a `push` block it returns 0 without a query.                      |
| `push.send(target, payload)`                                               | Sends a payload to every device of the target's person now. Returns what happened to each: `PushResult[]` (`subscription`, `status`, `delivered`, `removed`, `skipped`, `reason`). Inbox notifications push on their own (`.push()`).                                               |
| `push.sendTest(target)`                                                    | The same with the test push.                                                                                                                                                                                                                                                       |
| `push.settled()`                                                           | Settles once every push dispatched so far is done.                                                                                                                                                                                                                                 |
| `push.deliver(job)`                                                        | Sends the push a `PushJob` describes (what `push.dispatch` got), for a queue's worker in another process. It reads the row again and pushes only if it still may: not gone, read, archived or quiet; the owner's push preference (unless the row's category is locked or the job says `critical`); the devices. Not counted by `settled()`. |

See [Web push](./web-push.md).

### Digests: `inbox.digests`

| Member                                         | What it does                                                                                                                                                   |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `digests.sendDue({ now?, limit? })`            | Sends the digests (and what waits for `unlessReadWithin()`) that are due, for at most `limit` owners. Returns an `InboxDigestRun`. What `inbox:digests:send` runs. |
| `digests.reschedule(target, { category? \| timezoneChanged? })` | Moves the send time of the target's held items after a change they depend on. Call it with `{ timezoneChanged: true }` when your `timezoneOf` starts answering another zone. Returns how many moved. |
| `digests.held(target)`                         | What waits in the held table for the target, in its tenant, oldest first (`InboxHeldItem[]`).                                                                  |
| `digests.forgetOwner(target)`                  | Forgets every held item of the person, in every tenant. Call it when you delete an account.                                                                     |
| `digests.forgetOwnerIn(target)`                | Forgets the person's held items in the target's tenant only. Call it when you remove a person from a team.                                                     |
| `digests.prune(days?)`                         | Forgets held items whose send time, or whose failed tries, are more than `days` old (default `pruneAfterDays`).                                                |
| `digests.notificationClass()`                  | The class that sends a digest: `digests.notification`'s, else `InboxDigestNotification`.                                                                       |
| `digests.useFacteur(resolver)`                 | Where Facteur comes from. The provider sets it; a test or an app without that provider passes its own instance.                                                 |

Each returns 0, `[]` or nothing without a query while digests are off. See
[Digests and hours](./digests-and-hours.md).

### Announcements: `inbox.announcements`

| Member                                   | What it does                                                                                                                      |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `announcements.enabled`                  | Whether announcements are on.                                                                                                     |
| `announcements.publish(message, options)` | Stores an announcement for everyone, a tenant or an audience, and tells the open pages once it is committed.                     |
| `announcements.update(idOrKey, ...)`     | Edits an announcement, found by its id or key. `null` when there is none.                                                         |
| `announcements.withdraw(idOrKey)`        | Withdraws an announcement from everyone. `false` when none has that id or key.                                                    |
| `announcements.find(idOrKey)`            | An announcement by its id, else by its key, or `null`.                                                                            |
| `announcements.findVisible(target, id, scope)` | The announcement as the target sees it, with its state, or `null`.                                                         |
| `announcements.visibleTo(target)`        | Every announcement the target sees now, newest first, with its state.                                                             |
| `announcements.scopeFor(target)` / `scopeForAction(target)` | What one read (or one action that then writes) needs to tell which announcements the target sees.               |
| `announcements.forgetOwner(target)`      | Forgets the person's state of every announcement, in every tenant. Call it when you delete an account.                           |
| `announcements.prune(days?)`             | Deletes the announcements that ended and those published more than `days` ago, read or not. What `inbox:prune` calls.            |

See [Announcements](./announcements.md).

### Who is the reader

By default the routes, the shared prop and `page()` use `ctx.auth.user.id`
with the configured `notifiableType`. So without `resolveNotifiableUsing()`,
the inbox routes must sit behind a guard whose user **is** that notifiable
type. Behind an `admin` guard whose users live in another table, the
default rule would read the inbox of the user with the same id. For anything
else, plug in a resolver:

```ts
inbox.resolveNotifiableUsing((ctx) => {
  const admin = ctx.auth?.use('admin').user ?? null
  return admin ? { type: 'admins', id: admin.id } : null // null → 401 / prop null
})
```

The resolver must also work without auth. The shared prop calls it on pages
rendered before the auth middleware runs (a 404 or an error page), where
`ctx.auth` is missing.

**Tenants on both sides must agree.** On the HTTP side the tenant comes from
`resolveContextUsing()`. On the sending side it comes from Facteur's
`.tenant()`. Both end up as the same `tenant_id` string. So a notification
sent with `.tenant('org-9')` is only visible to requests whose resolver
returns `'org-9'` (or `9` for `.tenant(9)`). A send without `.tenant()` is
tenantless, and only shows where the resolver returns `null` or
`undefined`.

**At most 100 characters** each for the notifiable type, the notifiable id
and the tenant id. This holds whether they come from these resolvers or
from `notificationTargets()` and Facteur's tenant on the sending side: it is
the width of their columns. A longer one throws `E_INBOX_OWNER_TOO_LONG`,
naming the field, on every read and write of that inbox, instead of a
database error at insert time.

**Public pages.** `shareInbox` only reads a user that auth already loaded;
it never runs a check itself. On pages without the `auth` middleware, add
your app's silent auth middleware (`silent_auth_middleware` in the starter
kits), or the prop stays `null` even for logged-in users.

### The model mixin

The model mixin gives the same reads to code that already holds the user:

```ts
await user.inbox().whereNull('read_at').orderBy('id', 'desc').limit(10)
await user.inboxCounts() // { unread, unseen }
```

The mixin is always tenantless. Use the manager with a full target for
tenant-scoped reads.

`inbox.query()` and `user.inbox()` return **scoped** builders. Extra
`where` calls only narrow them. But an `orWhere` must go inside a grouped
`where((q) => q.where(...).orWhere(...))`, or it would reach rows of other
users.

### A full notifications page

`inbox.page(ctx)` returns the props of a full notifications page:

```ts
router
  .get('/notifications', async (ctx) => {
    return ctx.inertia.render('notifications', await inbox.page(ctx, { perPage: 30 }))
  })
  .as('notifications')
  .use(middleware.auth())
```

The result is `{ filter, tab, category, notifications, nextCursor,
revision, latest, visible }`:

- `notifications` is an Inertia scroll prop.
- `nextCursor`, the shared prop's `revision`, and the arrival marks `latest`
  and `visible` are plain props, for `<NotificationList initial={props}>`.
  `latest` and `visible` are read before the rows.
- `filter`, `tab` and `category` also come from `?filter=`, `?tab=` and
  `?category=`. A bad query field is ignored on its own. `?filter=archived`
  without archiving lists every item. The options win over the query. An
  unknown tab or category in the options throws `E_INBOX_UNKNOWN_TAB` or
  `E_INBOX_UNKNOWN_CATEGORY`.
- `perPage` sets the size of the first page in place of the config's
  `perPage`. `?per_page=` still wins, and `maxPerPage` still caps it.
- Without a logged-in notifiable it throws `E_INBOX_UNAUTHENTICATED`.

The result typechecks against the page types AdonisJS generates
(`InertiaPages`) when the page declares its props with
`NotificationListPageProps`, with no cast on either side.

<!-- react -->

**React**

```tsx
// inertia/pages/notifications.tsx
import { NotificationList } from 'adonis-inertia-notifications/react'
import type { NotificationListPageProps } from 'adonis-inertia-notifications/wire'

export default function Notifications(props: NotificationListPageProps) {
  return <NotificationList initial={props} />
}
```

<!-- vue -->

**Vue**

```vue
<!-- inertia/pages/notifications.vue -->
<script setup lang="ts">
import { NotificationList, type NotificationListPageProps } from 'adonis-inertia-notifications/vue'

const props = defineProps<NotificationListPageProps>()
</script>

<template>
  <NotificationList :initial="props" />
</template>
```

<!-- /framework -->

`InboxPageProps`, from the package root, is the type of `inbox.page()`'s
result. See [Components](./components.md#show-every-notification-on-a-page-notificationlist) for `<NotificationList>`.

## Routes

`router.notifications({ prefix?, middleware?, as? })` registers the routes
as one group:

```ts
router.notifications({ middleware: [middleware.auth()] })
```

| Option       | Default       | Meaning                                                                                                                                  |
| ------------ | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `prefix`     | `routePrefix` | The path prefix of the group.                                                                                                            |
| `middleware` | none          | Middleware of the group, usually `[middleware.auth()]`. The worker route is outside the group and does not get it.                      |
| `as`         | `'inbox'`     | The name of the group: `inbox.index`, `inbox.read`, and so on. This leaves `notifications.*` to your own pages. A name your app already uses makes the router refuse the duplicate when it commits the routes (at boot). |

Everything is scoped to the authenticated user and tenant: an id of someone
else answers 404. Every JSON response carries `counts`; the POSTs also carry
the `change` they made. The paths below use the default prefix.

### Read

| Method | Path                           | Name           | What it does                                                                                                                                                                                                                                                                                         |
| ------ | ------------------------------ | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/_notifications`              | `inbox.index`  | The list. Query: `filter` (`all`, `unread`, `snoozed`, `archived`), `tab`, `category`, `cursor`, `per_page` (at most `maxPerPage`). Returns `{ items, nextCursor, counts }`.                                                                                                                        |
| GET    | `/_notifications/counts`       | `inbox.counts` | `{ counts }`.                                                                                                                                                                                                                                                                                        |
| GET    | `/_notifications/:id`          | `inbox.show`   | One item: `{ item, counts }`. Also takes an id the item had before it moved to the top, while that id is among the item's last 20 and the item among the user's 200 newest (404 otherwise). `item.id` is then the current id.                                                                        |
| GET    | `/_notifications/:id/open`     | `inbox.open`   | Marks the item read and redirects to its `url` (or to `/` if the url is unsafe). An Inertia visit (`X-Inertia`) to a url on another origin gets Inertia's external location instead (409 with `X-Inertia-Location`), so the whole window navigates. Takes a previous id as `GET /:id` does. Otherwise, and for an id never seen, 404 with no redirect to the list. |

`GET /:id/open` marks the item read **on a GET**, by design: it is the link
you put in emails and push notifications.

The list's `filter`, `tab` and `category` compose. A tab lists its
not-archived items. `filter=unread` narrows it to the unread ones and
`filter=archived` switches it to its archived items. `category` narrows
further. `tab` must be the key of a configured tab and `category` the key
of a configured category, or the route answers 422. The bulk routes
validate `tab` and `category` the same way. When no `categories` are
configured, `category` filters by whatever value was stored.

### Change items

| Method | Path                                  | Name                | What it does                                                                                                                                                                                                                                                  |
| ------ | ------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/_notifications/:id/read`            | `inbox.read`        | Marks one item read. The same for `unread`, `archive`, `unarchive` and `delete` (named `inbox.unread`, and so on).                                                                                                                                         |
| POST   | `/_notifications/:id/complete`        | `inbox.complete`    | Body: `{ action }`, the index of an action that declares a `result`. 422 otherwise: out of range, no result, or no `action`. A bare completion is for the server API. The text shown is that action's `result`, resolved when read. A `message` in the body is ignored. |
| POST   | `/_notifications/:id/snooze`          | `inbox.snooze`      | Body: `{ until }`, an ISO 8601 time with `Z` or `±HH:MM`, in the future (60 s of clock skew allowed) and at most 366 days ahead (422 otherwise).                                                                                                         |
| POST   | `/_notifications/:id/unsnooze`        | `inbox.unsnooze`    | Ends the snooze. No body.                                                                                                                                                                                                                                    |
| POST   | `/_notifications/:id/mute`            | `inbox.mute`        | Mutes the item's thread (`group`) for the user in the tenant. 404 for an item without a group. The change is `{ action, ids: [], group }`.                                                                                                                  |
| POST   | `/_notifications/:id/unmute`          | `inbox.unmute`      | Unmutes it, the same way.                                                                                                                                                                                                                                    |
| POST   | `/_notifications/read`                | `inbox.read_all`    | Marks all read. Body: `{ before?, category?, tab? }`, validated like the list's. `tab` and `category` compose, so it acts on the list on screen.                                                                                                           |
| POST   | `/_notifications/seen`                | `inbox.seen_all`    | Marks all seen. Same body.                                                                                                                                                                                                                                   |
| POST   | `/_notifications/archive`             | `inbox.archive_all` | Archives all. Same body, plus `onlyRead: true` (a JSON boolean): archive what was read and leave the unread items.                                                                                                                                          |
| POST   | `/_notifications/seen/items`          | `inbox.seen_items`  | Marks the given items seen. Body: `{ ids }`, 1 to 100 UUIDs; foreign ids are ignored. Works with `selectable: false`.                                                                                                                                       |
| POST   | `/_notifications/batch`               | `inbox.batch`       | Body: `{ action, ids }`, at most 100 ids; foreign ids are ignored. `action` is `read`, `unread`, `archive`, `unarchive`, `delete`, `snooze` (with `until`, as above) or `unsnooze`. 404 with `selectable: false`.                                          |

A single-item POST on an item already in the requested state answers 200
with no ids. On an item that moved to the top under a new id while the
request ran (a wake, a `key()` re-send, a collapse), it answers 404, and
the item's arrival names the id it replaces.

### Mutes, preferences and pause

| Method | Path                           | Name                       | What it does                                                                                                                                                                                                                                         |
| ------ | ------------------------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/_notifications/mutes`        | `inbox.mutes`              | The threads the user muted in the tenant, newest first, at most 500: `{ mutes: [{ group, mutedAt }], counts }`.                                                                                                                                      |
| DELETE | `/_notifications/mutes`        | `inbox.unmute_group`       | Body: `{ group }` (1 to 255 characters). Ends that mute, with no item of the group needed. Idempotent. The change is `{ action: 'unmute', ids: [], group }`.                                                                                        |
| GET    | `/_notifications/preferences`  | `inbox.preferences`        | The user's preferences table in the tenant (`PreferencesResponse`), labels in the request's language.                                                                                                                                                |
| POST   | `/_notifications/preferences`  | `inbox.update_preferences` | Body: a `PreferencesUpdate` with at least one field, JSON booleans only for the switches (422 otherwise). `frequencies` is accepted while digests are on, `notificationHours` while the hours are on, and `timezone` while either is on. Saves what may be changed, ignores the rest (an unknown or locked category, a channel the category does not offer, a channel without a switch) and answers the table. 503 when the save kept conflicting with other saves. |
| POST   | `/_notifications/pause`        | `inbox.pause`              | Body: `{ until }`, an ISO 8601 time with `Z` or `±HH:MM`, in the future (no clock skew allowed) and at most 366 days ahead (422 otherwise). The change is `{ action: 'pause', ids: [] }`, and its `counts.pausedUntil` is the end saved.            |
| POST   | `/_notifications/resume`       | `inbox.resume`             | Ends the pause. No body. The change is `{ action: 'resume', ids: [] }`.                                                                                                                                                                              |

### Web push

| Method | Path                                  | Name                      | What it does                                                                                                                                                                                                                    |
| ------ | ------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/_notifications/push/subscribe`      | `inbox.push.subscribe`    | Saves this browser as a device of the user and sets the device cookie. Answers `{ subscribed }`. Details below.                                                                                                                |
| POST   | `/_notifications/push/unsubscribe`    | `inbox.push.unsubscribe`  | Body: `{ endpoint, current? }`. Removes the user's device of that endpoint. Answers `{ subscribed: false }`. Details below.                                                                                                     |
| POST   | `/_notifications/push/release`        | `inbox.push.release`      | Body: `{ endpoint }`. Removes the device of that exact endpoint, whoever owns it: the browser that holds the endpoint proves it is its own. Forgets the cookie when it named that device. Answers `{ subscribed: false }`.    |
| GET    | `/_notifications/push/devices`        | `inbox.push.devices`      | `{ devices }`: `PushDevice[]`, the most recently active first, this browser marked `current`.                                                                                                                                  |
| DELETE | `/_notifications/push/devices/:id`    | `inbox.push.remove_device` | Removes one of the user's devices and answers the list as it is now (the same for an id that is gone or someone else's). Removing this browser's own device forgets its cookie. The list is read back on the write connection to decide. |
| GET    | `/_notifications/push/worker.js`      | `inbox.push.worker`       | The service worker. It is outside the group and its `middleware`: public, as browsers fetch it for updates with nobody signed in. `Cache-Control: no-cache`.                                                                   |

`POST /push/subscribe` in detail:

- The body is a `PushSubscribeRequest`: the browser's
  `PushSubscription.toJSON()`, plus `refresh` and `applicationServerKey`
  (the key the subscription was made with). The device is stored with that
  key, or with the current key when it is left out.
- With `refresh: true` (the page's own check) it saves only a device of the
  user. It finds it by its endpoint, whatever the device cookie says; when
  no device has the endpoint, it uses the one the cookie names. Then it
  writes the cookie again. A device removed elsewhere, or another owner's
  endpoint, answers `{ subscribed: false }` and forgets the cookie. A
  refresh never moves a device to another owner.
- A subscription made with another key than the current one answers 409
  with a `PushKeyChangedResponse` (`{ message, reason: 'vapid-key-changed',
  publicKey }`). It stores nothing and keeps the device and its cookie. The
  page then subscribes again with `publicKey`.
- 422 for an endpoint that is not `https`, not on `push.hosts`, longer than
  2048 characters, or with a user name, a port or a fragment; or for keys
  that are not a P-256 point and 16 bytes.

`POST /push/unsubscribe` in detail:

- It forgets the cookie, unless the cookie names another endpoint (the page
  removing the old endpoint of a key replacement).
- With `current: true` (the browser's own subscription: "Turn off" on this
  device), the user's device the cookie names goes too (the endpoint from
  before the push service renewed it), and the cookie is forgotten. Another
  user's device never goes.

See [Web push](./web-push.md).

### When routes answer 404

The routes are always registered, so the app's route list does not change
with the config. Some answer 404 instead:

| Routes                                                  | Answer 404 when                                   |
| ------------------------------------------------------- | ------------------------------------------------- |
| snooze, unsnooze, and a batch snooze                    | `actions.snooze` is `false`                       |
| mute, unmute, `GET /mutes`, `DELETE /mutes`             | `actions.mute` is `false`                         |
| `POST /batch`                                           | `selectable` is `false`                           |
| `GET /preferences`, `POST /preferences`                 | preferences are off                               |
| `POST /pause`, `POST /resume`                           | pausing is off (before validating)                |
| the push routes                                         | push is off (before validating)                   |

The preferences routes answer the table alone, without `counts`. The push
routes answer without `counts`.

### Call the routes from the browser

They are plain JSON routes, not Inertia visits:

- Send `Accept: application/json`. The routes answer their own errors as
  JSON. But anything handled by your app's exception handler (a 500, a CSRF
  failure) is negotiated, and without that header you get an HTML page back.
- Send the XSRF header on every POST when Shield's CSRF protection is on:
  `X-XSRF-TOKEN` with the value of the `XSRF-TOKEN` cookie. Axios does this
  on its own; `fetch` does not.
- Error shapes: `401` and `404` answer `{ message }`. `422` answers
  `{ errors: [{ field, message, rule }] }` (VineJS messages).
- An `:id` that is not a UUID does not match any inbox route. It falls
  through to **your app's** 404 handling (which may render an Inertia or
  HTML page), not to `{ message }`.

## Shared prop

`shareInbox(ctx)` adds `inbox` (or the name in `sharedProp`) to every page.
It is always included in partial reloads. The key is typed, so the page
props know it. If you change `sharedProp` (or `flashKey`), name the key for
the types too: `shareInbox<'myInbox'>(ctx)`, `flashToasts<'alerts'>(ctx)`.
See [Getting started](./getting-started.md) for the setup.

The prop is `null` when nobody is signed in (or the resolver returns
`null`), and when building it fails: the error is logged, the page still
renders.

```json
{
  "url": "/_notifications",
  "channel": null,
  "identity": "Zr0c1X3vJ1o0mVQ0C1yq5w",
  "allowedActions": [
    "read",
    "seen",
    "unread",
    "archive",
    "unarchive",
    "delete",
    "complete",
    "snooze",
    "unsnooze",
    "mute",
    "unmute"
  ],
  "counts": {
    "unread": 1,
    "unseen": 1,
    "at": 1796140800000,
    "latest": "01a231c5-85d3-7067-ad87-1c462667fa6c",
    "visible": 1
  },
  "latestIds": ["01a231c5-85d3-7067-ad87-1c462667fa6c"],
  "revision": "2026-12-01T13:22:42.000Z#1",
  "categories": [],
  "categoryFilter": false,
  "filterCategories": [],
  "tabs": [],
  "selectable": true
}
```

With `categories` and `tabs` configured, each entry carries its translated
label and its unread count, and `counts` carries the same numbers by key:

```json
{
  "counts": {
    "unread": 2,
    "unseen": 2,
    "at": 1796140800000,
    "latest": "01a231c5-85d3-7067-ad87-1c462667fa6c",
    "visible": 2,
    "categories": { "billing": 1, "deploys": 1 },
    "tabs": { "production": 1 }
  },
  "categories": [
    { "key": "billing", "label": "Billing", "unread": 1 },
    { "key": "deploys", "label": "Deploys", "unread": 1 }
  ],
  "categoryFilter": true,
  "filterCategories": [
    { "key": "billing", "label": "Billing", "unread": 1 },
    { "key": "deploys", "label": "Deploys", "unread": 1 }
  ],
  "tabs": [{ "key": "production", "label": "Production", "unread": 1 }],
  "selectable": true
}
```

| Key                | Present           | Meaning                                                                                                                                                         |
| ------------------ | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`              | always            | The real url of the list route, read from the route itself. It follows the `prefix` and `as` of `router.notifications()` and any group the routes sit in. Before the routes are registered, it falls back to `routePrefix`. |
| `channel`          | always            | The user's realtime channel, or `null` without realtime.                                                                                                        |
| `identity`         | always            | An opaque key of whose inbox this is. See below.                                                                                                                |
| `allowedActions`   | always            | The actions the config allows, in a fixed order. Read and seen are always there.                                                                                |
| `counts`           | always            | The `InboxCounts`. See below.                                                                                                                                   |
| `latestIds`        | always            | The ids on top of the inbox, newest first, at most 5.                                                                                                           |
| `revision`         | always            | An opaque mark of the inbox's state. `null` when the inbox is empty. See below.                                                                                |
| `categories`       | always            | The configured categories, in order, each `{ key, label, unread }`. `[]` when none are configured.                                                               |
| `categoryFilter`   | always            | Whether there are any chips.                                                                                                                                    |
| `filterCategories` | always            | The chips, in order: every configured category with `categoryFilter: true`, or the subset (with its own labels) the config lists.                              |
| `tabs`             | always            | The configured tabs, each `{ key, label, unread }`. `[]` when none.                                                                                             |
| `selectable`       | always            | Whether items can be selected for batch actions.                                                                                                                |
| `timeZone`         | the cookie is set | The browser's time zone, from the `inbox_tz` cookie the client writes, when the server knows it.                                                                |
| `pause`            | pausing on        | `{ presets }`: the choices of the pause menu.                                                                                                                   |
| `preferences`      | preferences on    | `true`.                                                                                                                                                         |
| `push`             | web push on       | `{ publicKey, worker, subscribed, owner, preview, genericTitle? }`. See below.                                                                                  |
| `announcements`    | announcements on  | `{ channels, spread }`: the announcement channels (`[]` unless `broadcast` is on) and the most a tab waits before it fetches an announcement.                   |

An app with none of these features gets none of the last four keys.
`timeZone` is absent until the browser client has written its cookie.

### Counts

The `unread` inside `categories[]` and `tabs[]` is the reading at page
load. The per-category and per-tab numbers in `counts` are read in the same
statement as `unread` and `unseen`, so they share their `at`. They travel in
`counts` everywhere counts do (every route response, realtime `arrived` and
`changed`). This is how a client keeps the chips and tabs current after the
page loaded.

| Field         | Present                      | Meaning                                                                                                                                                                          |
| ------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unread`      | always                       | Unread, not archived, not snoozed items.                                                                                                                                         |
| `unseen`      | always                       | Unseen items, counted the same way.                                                                                                                                              |
| `at`          | always                       | The server clock (ms) when the counts were read. The client keeps the newest reading and drops older ones.                                                                       |
| `latest`      | always                       | The newest id on top of the inbox (not archived, not snoozed past now), or `null`.                                                                                               |
| `visible`     | always                       | How many rows the inbox list holds: the same rows as `latest`.                                                                                                                   |
| `categories`  | with `categories`            | The unread count of each configured category, by key.                                                                                                                            |
| `tabs`        | with `tabs`                  | The unread count of each configured tab, by key.                                                                                                                                 |
| `wakeAt`      | while a snooze is set        | The earliest snooze end (ISO), ended or not. The client reads the counts again at that time, which brings the item back. See [Item lifecycle](./item-lifecycle.md).            |
| `pausedUntil` | while pausing is on          | The end of the pause (ISO), or `null`. It travels with the counts so a newer reading always wins. See [Preferences and pause](./preferences-and-pause.md).                      |
| `nextExpiry`  | while a visible announcement has an end | The next end (ISO) among what the person sees.                                                                                                                         |

`latest` and `visible` are read in the same statement as `unread`:

- Ids sort by time. An item that comes back on top (a snooze that ended, a
  keyed send that replaced it) gets a new id. So `latest` moves up exactly
  when something new shows on top of the list. Without realtime, the client
  compares it with the mark its lists were read with, to tell that
  something arrived (see [Custom UI](./custom-ui.md)). If `latest` is
  missing, the client reloads no list on its own.
- An item unarchived or unsnoozed by hand keeps its id, so `latest` does not
  move for it, but `visible` does. Without realtime, each list keeps the
  number it was read with, lowered by any answer with fewer rows (also
  while realtime is live). An answer with more rows than a list was read
  with reloads it once. So your own unarchive or unsnooze costs one
  background reload of each loaded list (the inbox, the Archived and
  Snoozed lists, the bell panel).
- What this cannot see: between two answers, one row archived, snoozed or
  deleted (here or on another device) and another row unarchived or
  unsnoozed by hand on another device cancel out. The list then shows the
  change at the next navigation. An answer without `visible` changes
  nothing.

### Revision

`revision` is **opaque**: compare it, never parse it. It changes when items
are added, updated or removed, so a client can tell whether its cached list
is stale (timestamps have second precision on SQLite and MySQL). It is
`null` when the inbox is empty.

### Identity and push owner

`identity` says **whose inbox this is** without saying who. It is one
opaque key per notifiable and tenant: the same on every request, different
for anyone else. The browser only compares it, to notice that the inbox
became someone else's (another user signed in, an impersonation, a tenant
switch) when neither the url nor the realtime channel changes. Without
realtime that is always the case, as `channel` is `null` for everyone. The
lists and counts of the previous identity are then dropped at once, and its
answers still in flight are ignored.

It is an HMAC-SHA256 of the notifiable type, id and tenant, keyed with the
app key (`APP_KEY`) and cut to 128 bits. It is stable across requests and
processes, and cannot be computed from the ids without the key. Without an
app key it is a plain SHA-256 of the same values (opaque at a glance only).
Rotating the app key changes every identity once, which costs each open tab
one reload of its lists. Do not use it for anything else: it is not a
session, a token or a user id.

`push.owner` (while push is on) says **which person this is**, the same
way: an HMAC of the notifiable type and id only, no tenant, under its own
label (so it never equals an identity). Devices and pushes belong to the
person, so the browser compares this key, not `identity`, to decide whether
the push state changed hands:

- A tenant switch of the same person changes nothing for push. The device
  stays on, the pushes on screen stay, and the answers in flight still land.
- Another person (a new key) or a sign-out (`push` gone from the prop)
  closes every push of the worker on screen and starts over.
- A page without this key goes by `identity`.

### The `push` key

| Field          | Meaning                                                                                                                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `publicKey`    | The VAPID public key the browser subscribes with.                                                                                                                                                             |
| `worker`       | The worker's path, with `?v=<hash of the file>`.                                                                                                                                                              |
| `subscribed`   | Whether this browser's device cookie names a device of the user. Read on the write connection, never a read replica, as the page acts on a `false`. One statement, only when the browser has a device cookie. A lookup that fails reads `false`, logged. |
| `owner`        | The person's opaque key (see above). No statement.                                                                                                                                                            |
| `preview`      | `'full'` or `'generic'`.                                                                                                                                                                                      |
| `genericTitle` | Only under `'generic'`: the translated `inbox.push_generic_title`, which the system notifications of an open tab then show alone. No statement.                                                              |

See [Web push](./web-push.md).

## Wire types

Every JSON shape the server sends lives in one module without AdonisJS
imports or augmentations, so a browser tsconfig can use it directly:

```ts
import type { InboxItem, InboxSharedProp } from 'adonis-inertia-notifications/wire'
```

The same types are also exported from the package root and from `./types`.
The shapes that travel as page props (`InboxItem`, `ActionData`,
`InboxResult`) are type aliases with JSON-typed `meta`, `data` and `payload`
(`JsonObject`), which is what Inertia's prop types accept.

| Type                                         | What it is                                                                                                                                                                         |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `InboxItem`                                  | One item of the list. See the fields below.                                                                                                                                        |
| `InboxCounts`                                | The counts (see [Counts](#counts)).                                                                                                                                                |
| `InboxActor`                                 | `{ name, avatar }`.                                                                                                                                                                |
| `ActionData`                                 | An action of an item or a toast.                                                                                                                                                   |
| `InboxResult`                                | The recorded outcome of an actionable item.                                                                                                                                        |
| `InboxChange`                                | A state change: `{ action, ids, until?, group? }`.                                                                                                                                 |
| `ToastData`, `ToastType`, `ToastPosition`    | A toast as the client receives it. See [Sending](./sending.md).                                                                                                                    |
| `InboxSharedProp`                            | The shared prop.                                                                                                                                                                   |
| `InboxCategory`, `InboxTab`                  | `{ key, label, unread }` entries of the shared prop.                                                                                                                               |
| `NotificationListPageProps`                  | The props of `inbox.page()`, for a page component.                                                                                                                                 |
| `ListResponse`                               | `GET /`: `{ items, nextCursor, counts }`.                                                                                                                                          |
| `ItemResponse`                               | `GET /:id`: `{ item, counts, quiet? }`. `quiet: true` on an announcement fetched while the person is paused or outside their hours.                                                |
| `ChangeResponse`                             | Every state change route: `{ change, counts }`.                                                                                                                                    |
| `CountsResponse`                             | `GET /counts`: `{ counts }`.                                                                                                                                                       |
| `MutesResponse`, `InboxMuteEntry`            | `GET /mutes`: `{ mutes: [{ group, mutedAt }], counts }`.                                                                                                                           |
| `PreferencesResponse`                        | The preferences table. A type alias, so a page can take it as a prop.                                                                                                              |
| `PreferencesUpdate`                          | The body of `POST /preferences`. A type alias.                                                                                                                                     |
| `InboxDigestFrequency`, `InboxWeekday`, `InboxNotificationHours` | The digest frequencies, the days of the week, and a person's notification hours.                                                                          |
| `InboxPushSettings`                          | The shared prop's `push`: `{ publicKey, worker, subscribed, owner, preview, genericTitle? }`.                                                                                       |
| `PushSubscribeRequest`                       | The body of `POST /push/subscribe`.                                                                                                                                                |
| `PushSubscribeResponse`                      | `{ subscribed }`.                                                                                                                                                                  |
| `PushKeyChangedResponse`                     | The 409 of `POST /push/subscribe`: `{ message, reason: 'vapid-key-changed', publicKey }`. `PUSH_KEY_CHANGED` is the `reason` value.                                                |
| `PushEndpointRequest`                        | `{ endpoint }`.                                                                                                                                                                    |
| `PushDevice`                                 | `{ id, browser, platform, activeAt, current }`.                                                                                                                                    |
| `PushDevicesResponse`                        | `{ devices }`.                                                                                                                                                                     |
| `PushPayload`                                | What the service worker receives. See [Web push](./web-push.md).                                                                                                                   |
| `InboxAnnouncementSettings`                  | The shared prop's `announcements`: `{ channels, spread }`.                                                                                                                         |
| `RealtimeMessage`                            | What the server publishes on a user's channel: `arrived` (with `id`, `counts`, `replaces?`, `quiet?`) or `changed` (with `change`, `counts`).                                       |
| `AnnouncementMessage`                        | The realtime message of the announcement channels: `{ event: 'announcement', id, action }`.                                                                                       |
| `JsonValue`, `JsonObject`                    | JSON types.                                                                                                                                                                        |

The module also exports the two header names the client needs:

| Constant              | Value                    | Meaning                                                                               |
| --------------------- | ------------------------ | ------------------------------------------------------------------------------------- |
| `TRANSMIT_UID_HEADER` | `x-transmit-uid`         | The realtime connection id of the tab making a change. That tab is left out of the broadcast. |
| `TOASTS_HEADER`       | `X-Notifications-Toasts` | The header that carries toasts.                                                       |

### Fields by feature

The optional parts of the wire, by feature. A key that is absent reads as
off (or as "no announcement").

Item lifecycle (see [Item lifecycle](./item-lifecycle.md)):

- `InboxItem.snoozedUntil` (ISO or `null`), `muted` (its thread is muted
  for the reader), `actors` (up to 5 `{ name, avatar }`, newest first),
  `actorCount` and `total`;
- `InboxCounts.wakeAt`, `InboxCounts.latest` and `InboxCounts.visible`;
- `InboxChange` actions `snooze` (with `until`), `unsnooze`, `mute` and
  `unmute` (with `group`);
- the `arrived` message's `replaces` (the id an item had before it moved to
  the top) and `quiet: true` (counted and listed, no toast).

Preferences and pause (see
[Preferences and pause](./preferences-and-pause.md)):

- `PreferencesResponse` and `PreferencesUpdate`;
- `InboxCounts.pausedUntil` (ISO or `null`, absent while pausing is off);
- `InboxChange` actions `pause` and `resume` (with `ids: []`);
- `InboxSharedProp.pause` (`{ presets }`) and `InboxSharedProp.preferences`
  (`true`), both absent while off.

Web push (see [Web push](./web-push.md)):

- `InboxSharedProp.push` (`InboxPushSettings`), absent while off;
  `genericTitle` only under `preview: 'generic'`;
- `InboxItem.tag`, the item's tag on a device;
- the route shapes `PushSubscribeRequest`, `PushSubscribeResponse`,
  `PushEndpointRequest`, `PushDevice` and `PushDevicesResponse`, and
  `PushPayload`.

Announcements (see [Announcements](./announcements.md)):

- `InboxItem.announcement` (`true` for an announcement, `false` for a
  notification) and `InboxItem.expiresAt` (ISO or `null`), both sent on
  every item while announcements are on, and absent while they are off;
- `InboxCounts.nextExpiry`, absent without one;
- `InboxSharedProp.announcements` (`InboxAnnouncementSettings`), absent
  while off;
- `ItemResponse.quiet`;
- `AnnouncementMessage`.

An announcement's item has the type `announcement`, its id as `tag`, no
group, actor, toast or result, and `snoozedUntil` only while its snooze
runs.

## Database tables

`node ace configure adonis-inertia-notifications` publishes one migration
per feature, written for the database of `config/database.ts` (see
[Where the migration goes](./getting-started.md#where-the-migration-goes)).
A table is only read when its feature is configured.

`configure` publishes each file once: it looks in every migrations folder of
the default connection first.

| Table                       | Config key                | Needed for                                    | Migration                             |
| --------------------------- | ------------------------- | --------------------------------------------- | ------------------------------------- |
| `inbox_notifications`       | `table`                   | Every inbox item                              | `<time>_create_inbox_notifications_table.ts` |
| `inbox_mutes`               | `mutesTable`              | Muted threads (`actions.mute`, `.group()`)    | `<time>_create_inbox_notifications_table.ts` |
| `inbox_preferences`         | `preferencesTable`        | `preferences` and `pause`                     | `<time>_create_inbox_preferences_table.ts`         |
| `inbox_push_subscriptions`  | `pushTable`               | `push`                                        | `<time>_create_inbox_push_subscriptions_table.ts`  |
| `inbox_digest_items`        | `digestTable`             | `digests` (also the pause, the hours and `unlessReadWithin`) | `<time>_create_inbox_digest_items_table.ts` |
| `inbox_announcements`       | `announcementsTable`      | `announcements`                               | `<time>_create_inbox_announcements_table.ts`       |
| `inbox_announcement_states` | `announcementStatesTable` | `announcements`                               | `<time>_create_inbox_announcements_table.ts`       |

The migrations create these names. To use another name, set the config key
and edit the migration before you run it.

Column types that hold on every database:

- Every date is a `dateTime` (`DATETIME` on MySQL, so nothing ends in 2038;
  `timestamptz` on PostgreSQL). The package writes and compares the dates
  in JavaScript, never against the database's clock. The one exception is
  `inbox_announcements.expires_at`, stored as epoch milliseconds
  (`bigInteger`).
- `data`, `result`, `collapsed` and `settings` are `jsonb` columns (JSON on
  MySQL and SQLite). The package reads and writes them in JavaScript; it
  never queries inside them.
- The owner columns `notifiable_type`, `notifiable_id` and `tenant_id` are
  100 characters. No tenant is stored as `''`, not `NULL`, so the unique
  keys work the same on every database (except in `inbox_announcements`,
  where `NULL` means every tenant).

### `inbox_notifications`

One row per inbox item.

| Column | Type | What it holds |
| --- | --- | --- |
| `id` | string, primary key | The item's id (a UUID v7). |
| `notifiable_type`, `notifiable_id`, `tenant_id` | 100 characters | The owner. `notifiable_type` defaults to `'users'`. |
| `type` | string | The notification type (`.from()` or `.type()`). |
| `category`, `group_key`, `unique_key` | string, nullable | `.category()`, `.group()` and `.key()` / `.once()`. |
| `data` | `jsonb` | Title, body, url, actions, actor, meta. |
| `quiet` | boolean | It arrived quietly. |
| `throttled` | boolean | It arrived over its category's throttle. |
| `read_at`, `seen_at`, `archived_at` | date, nullable | The item's state. |
| `result` | `jsonb`, nullable | The outcome of its action. |
| `snoozed_until` | date, nullable | When a snoozed item comes back. |
| `collapses_until` | date, nullable | Until when a collapsing item takes in the next ones of its group. |
| `collapsed` | `jsonb`, nullable | The actors and the count of a collapsed item. |
| `created_at`, `updated_at` | date | |

| Index | Columns | Used by |
| --- | --- | --- |
| `inbox_notifications_unique_key` (unique) | owner, tenant, `unique_key` | `.key()` and `.once()` |
| `inbox_notifications_list` | owner, tenant, `archived_at`, `id` | The lists |
| `inbox_notifications_read` | `notifiable_type`, `notifiable_id`, `read_at` | Reads by read state |
| `inbox_notifications_snoozed` | owner, tenant, `snoozed_until` | The Snoozed tab and the check for snoozes that are due |
| `inbox_notifications_snoozed_until` | `snoozed_until` | `inbox:unsnooze` |
| `inbox_notifications_collapse` | owner, tenant, `group_key`, `collapses_until` | The open collapsing item of a group |
| `inbox_notifications_key` | `unique_key`, `id` | The by-key actions for every recipient (`updateAll`, `retractAll`…) |

### `inbox_mutes`

One row per muted thread: `id`, the owner and tenant, `group_key` (255
characters) and `created_at`. The unique index `inbox_mutes_unique` covers
the owner, the tenant and the group.

### `inbox_preferences`

One row per choice: `id`, the owner and tenant, `category` and `channel`
(100 characters), `enabled` (boolean, nullable), `settings` (`jsonb`,
nullable), `created_at`, `updated_at`. The unique index
`inbox_preferences_unique` covers the owner, the tenant, the category and
the channel.

A row is a choice the user made (a category on a channel), a channel's own
switch (category `*`), or the person's settings (category and channel `*`),
which hold the pause. This is why `*` is refused as a key in the config.

### `inbox_push_subscriptions`

One row per browser that turned push on. A device belongs to the person in
every tenant, so the table has no tenant column.

| Column | Type | What it holds |
| --- | --- | --- |
| `id` | 36 characters, primary key | A UUID v7. |
| `notifiable_type`, `notifiable_id` | 100 characters | The owner. |
| `endpoint` | text | The push service URL, up to 2048 characters. |
| `endpoint_hash` | `char(64)`, unique (`inbox_push_subscriptions_endpoint_hash`) | The SHA-256 of the endpoint, because MySQL cannot index the endpoint itself. |
| `p256dh`, `auth` | 100 and 50 characters | The browser's keys. |
| `origin` | 255 characters, nullable | Where the browser subscribed from: the base of a push's link without `push.url`. |
| `user_agent` | text, nullable | The device list reads the browser and the system from it. |
| `expires_at` | date, nullable | The expiration the browser gave. |
| `vapid_public_key` | 100 characters | The key it subscribed with. After a key rotation, the device must subscribe again. |
| `created_at`, `updated_at` | date | `updated_at` is the last time a page of that browser saved it: "Active …" in the device list. |

The index `inbox_push_subscriptions_owner` covers the owner and
`updated_at`.

### `inbox_digest_items`

One row per held send and channel: mail held for a digest, a pause or the
notification hours, and sends waiting for `unlessReadWithin()`.

| Column | Type | What it holds |
| --- | --- | --- |
| `id` | big integer | |
| `notifiable_type`, `notifiable_id`, `tenant_id` | 100 characters | The owner. |
| `send_id` | `char(36)` | The id the send gave its inbox row. |
| `kind` | 16 characters | `digest`, `redeliver` or `push`. |
| `channel`, `category` | 100 characters | |
| `item_key`, `item_group` | 255 characters, nullable | The send's key and group. |
| `data` | `jsonb` | What the digest or the later send is built from. |
| `unless_read`, `in_inbox`, `row_stored`, `mention` | boolean | Flags of the send. |
| `attempts` | integer | Failed tries. The next try waits 1, 2, 4… minutes, at most 60. |
| `digest_at`, `wait_until`, `send_at` | date | When it goes out (`send_at`), its digest time, and the end of an `unlessReadWithin()` wait. |
| `claimed_by`, `claimed_until` | `char(36)`, date | The sender that claimed it, and until when. |
| `created_at`, `updated_at` | date | |

Indexes: the unique `inbox_digest_items_unique` (owner, tenant, `send_id`,
`channel`), `inbox_digest_items_send_at` and
`inbox_digest_items_claimed_by`.

### `inbox_announcements` and `inbox_announcement_states`

An announcement is stored once; each person's state of it is a row of the
states table, written only once they act on it.

`inbox_announcements`: `id` (36 characters, a UUID v7 minted at
publication, so a list of notifications and announcements shares one
cursor), `unique_key` (255, unique, `NULL` without a key), `audience` (255,
`name` or `name:p1,p2`, `NULL` for everyone), `tenant_id` (100, `NULL` for
every tenant), `type`, `category`, `data` (`jsonb`), `expires_at` (epoch
milliseconds, nullable), `created_at`, `updated_at`. Indexes on
`unique_key` (unique), `audience`, `tenant_id` and `expires_at`.

`inbox_announcement_states`: `announcement_id`, `notifiable_type` and
`notifiable_id` (together the primary key), `read_at`, `seen_at`,
`archived_at`, `snoozed_until`, `dismissed_at` (removed from this person's
notification center) and `state_changed_at`. An index on the owner, and a
foreign key to the announcement with `ON DELETE CASCADE`. The package does
not rely on the cascade: it deletes the states itself (SQLite applies the
cascade only with its foreign keys pragma on).

### MySQL

- **Every table is binary** (`utf8mb4` with `utf8mb4_0900_bin`, MySQL
  8.0.17 or newer). Tenants, owners, keys, groups, categories and audiences
  then compare exactly, as on PostgreSQL and SQLite. Why this matters is
  explained in [MySQL](./getting-started.md#mysql).
- **Index keys stay under MySQL's 3072-byte limit.** This is why the owner
  columns are 100 characters (four `utf8mb4` columns of 255 would make
  4080 bytes). In `utf8mb4`: `inbox_preferences_unique` is 2000 bytes,
  `inbox_digest_items_unique` 1744, `inbox_notifications_key` 2040 at most,
  the primary key of `inbox_announcement_states` 944.
- **Dates are `DATETIME`**, not `TIMESTAMP`, which ends in 2038. A browser
  may name a push expiration past 2038. On MySQL and SQLite the dates are
  stored as the process's local time: see
  [Time zones](./digests-and-hours.md#time-zones).

### When a table is missing

The feature fails when it first reads or writes the table:

- `inbox_mutes`: every send with a `group()` (with `actions.mute` on, the
  default) and every list holding grouped items.
- `inbox_preferences`: with `preferences`, every read of the choices fails
  (the sends still go out on every channel; the failure is logged) and the
  preferences routes answer 500. With `pause`, every read of the counts
  fails: the routes that answer counts fail, the shared prop is `null` and
  the realtime messages are dropped.
- `inbox_push_subscriptions`: `POST /push/subscribe` and
  `GET /push/devices` answer 500, each push fails and is logged (the item
  is still stored), and the shared prop reads "not subscribed".
  `node ace inbox:push:check` reports it.
- `inbox_digest_items`: holding fails, so the mail goes out at once
  (logged), and the sender fails every minute.

## Commands

| Command                                           | What it does                                                                                                                                                                                                                         | See                                                |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| `node ace make:inbox-notification <name>`         | Creates a Facteur notification delivered by the inbox channel. `--force` (`-f`) overwrites an existing file.                                                                                                                          | [Getting started](./getting-started.md)            |
| `node ace inbox:prune [--days=N]`                 | Deletes items read or archived more than N days ago (unread items are kept), and with digests and announcements their old rows too. N defaults to `pruneAfterDays`. | [Prune old rows](#prune-old-rows)                  |
| `node ace inbox:unsnooze`                         | Brings back every user's ended snoozes, as new items. Optional: the reads already do it for their user.                                                                                                                              | [Item lifecycle](./item-lifecycle.md)              |
| `node ace inbox:send [notification] [user]`       | Sends one of your notifications to a user with the params of its class's `static sample(to)`, through every channel, and prints each channel: `sent` or `failed (reason)`. Asks for what is left out. Exits 1 when a channel fails. | [Sending](./sending.md#try-a-notification-out) |
| `node ace inbox:digests:send [--limit=N]`         | Sends the digests (and what waits for `unlessReadWithin`) that are due. Run it every minute. `--limit` caps the owners of the run (a positive whole number). Prints what it did, then the counts as one JSON line. Exits 0 also when sends failed (the next run retries them). Does nothing while digests are off. | [Digests and hours](./digests-and-hours.md)        |
| `node ace inbox:announce <title> [...]`           | Publishes an announcement and prints its id. Flags: `--body`, `--url`, `--icon`, `--category`, `--audience` (`name` or `name:p1,p2`), `--tenant`, `--expires` (`30m`, `12h`, `7d` or an ISO date), `--key`. Exits 1 with the error when it is refused, and while announcements are off. | [Announcements](./announcements.md)                |
| `node ace inbox:announcements:withdraw <idOrKey>` | Withdraws an announcement from everyone. Exits 1 when none has that id or key, and while announcements are off.                                                                                                                     | [Announcements](./announcements.md)                |
| `node ace inbox:push:vapid`                       | Generates a VAPID key pair and prints the `VAPID_*` env lines, the `start/env.ts` declarations and the `push` config. Writes no file.                                                                                                | [Web push](./web-push.md)                          |
| `node ace inbox:push:check`                       | Checks each part of the web push setup and says how to fix each failure. Exits 1 when one fails (warnings do not).                                                                                                                  | [Web push](./web-push.md)                          |
| `node ace inbox:push:test <id>`                   | Sends a test push to every device of that user (no inbox row) and prints each push service's answer (host, status, reason). Exits 1 when push is off, the user has no device, or no device accepted the push.                       | [Web push](./web-push.md)                          |

### Prune old rows

Nothing is deleted on its own. `node ace inbox:prune` deletes old rows; run
it from a daily cron. With announcements on, run it every day (see
[Prune old announcements](./announcements.md#prune-old-announcements)).

```sh
node ace inbox:prune            # rows older than pruneAfterDays (90 by default)
node ace inbox:prune --days 30  # or -d 30
```

| Rows                                  | Deleted when                                                                                                     | Same from your code              |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Inbox items, of every notifiable      | Read, or archived, more than N days ago (`read_at` or `archived_at`). An unread item is kept, however old.      | `inbox.prune(days?)`             |
| Held items (with `digests`)           | Their send time, or their failed tries, go back more than N days: a sender that never ran.                      | `inbox.digests.prune(days?)`     |
| Announcements (with `announcements`)  | Ended, or published more than N days ago, read or not, even without an end. Every person's state goes with them. | `inbox.announcements.prune(days?)` |

- N defaults to `pruneAfterDays` in `config/inbox.ts`. It must be a
  positive number of at most 365 000: `--days 0` prints an error and exits
  1, as 0 would delete every read item and every live announcement.
- The command prints how many rows of each kind it deleted.
- An imported item is pruned like any other.

## Errors

Every error the package throws is exported as `errors` from the package
root, so a test or an exception handler can tell them apart:

```ts
import { errors } from 'adonis-inertia-notifications'

if (error instanceof errors.E_INBOX_FIELD_TOO_LONG) {
  // ...
}
```

| Code                                               | Status | Thrown when                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `E_INBOX_MISSING_TYPE`                             | 500    | A message without `.from(this)` or `.type()` is stored (or imported).                                                                                                                                                                                                                                            |
| `E_INBOX_MISSING_TARGET`                           | 500    | The `inbox` channel gets a send without targets.                                                                                                                                                                                                                                                                 |
| `E_INBOX_INVALID_CONFIG`                           | 500    | `config/inbox.ts` is wrong (`defineConfig`, at boot). Also a `throttle` without `@adonisjs/limiter`, or with a `throttleStore` that `config/limiter.ts` does not have (the provider, at boot).                                                                                                                  |
| `E_INBOX_INVALID_MESSAGE`                          | 500    | `store()` gets a message whose options cannot go together: `collapse()` without `group()`, or with `key()` or `once()`. Nothing is written. Also `unlessReadWithin()` while the message is built: minutes outside 1 to 10 080, no channel, or `'inbox'`. For announcements, see below.                         |
| `E_INBOX_OWNER_TOO_LONG`                           | 500    | A notifiable type, notifiable id or tenant id is over 100 characters (any read or write of that inbox).                                                                                                                                                                                                         |
| `E_INBOX_FIELD_TOO_LONG`                           | 500    | A key, once key, type, category or group is over 255 characters: `store()`, `import()`, `update()`, `InboxMessage.group()`, `mute()` and `unmute()`, before anything is written. For announcements, a key or category over 255 characters, or a tenant over 100.                                                |
| `E_INBOX_IMPORT_ID_TAKEN`                          | 500    | `import()` or `importMany()` meets its id on another recipient's row.                                                                                                                                                                                                                                            |
| `E_INBOX_INVALID_PUSH_SUBSCRIPTION`                | 422    | `inbox.push.subscribe()` gets an endpoint that is not `https`, not on `push.hosts`, too long, or with a user name, a port or a fragment; keys that are not a P-256 point and 16 bytes; an expiration time out of range; or an `applicationServerKey` that is not the current VAPID public key. Nothing is written. |
| `E_INBOX_INVALID_PAUSE`                            | 422    | `inbox.pause()` gets an end that is not a valid date, not in the future, or more than 366 days ahead. Nothing is saved.                                                                                                                                                                                          |
| `E_INBOX_INVALID_PREFERENCES`                      | 422    | `inbox.setPreferences()` gets notification hours or a time zone it cannot keep (a bad range, over 4 a day, hours on with none in the week, an offset). Nothing is saved.                                                                                                                                         |
| `E_INBOX_PREFERENCES_BUSY`                         | 503    | A preferences save kept conflicting with other saves (retried 20 times): saves of the same person, or on MySQL a neighbouring person's first save, as every save takes row locks, with or without digests. Nothing is saved; try again.                                                                          |
| `E_INBOX_UNKNOWN_TAB` / `E_INBOX_UNKNOWN_CATEGORY` | 500    | The app's own code passes a tab or category the config does not have (`list()`, `page()`). Request input answers 422 instead.                                                                                                                                                                                   |
| `E_INBOX_UNKNOWN_AUDIENCE`                         | 500    | `inbox.announcements.publish()` or `update()` names an audience that is not in `announcements.audiences`. Nothing is written.                                                                                                                                                                                    |
| `E_INBOX_ANNOUNCEMENTS_OFF`                        | 500    | `publish()`, `update()` or `withdraw()` of `inbox.announcements` while `announcements` is not configured.                                                                                                                                                                                                        |
| `E_INBOX_ANNOUNCEMENT_KEY_BUSY`                    | 503    | `publish()` with a `key` in your transaction meets the key of an announcement your transaction cannot read yet (published by another transaction that committed after your snapshot). Nothing is written; publish again in a new transaction.                                                                    |
| `E_INBOX_UNAUTHENTICATED`                          | 401    | `inbox.page(ctx)` without a logged-in notifiable.                                                                                                                                                                                                                                                                |
| `E_INBOX_NO_ROUTER`                                | 500    | `toRoute()` or `routeUrl()` before the app booted.                                                                                                                                                                                                                                                                               |

For announcements, `publish()` and `update()` also throw
`E_INBOX_INVALID_MESSAGE` for:

- a builder an announcement cannot use (the error names it);
- an `expiresAt` that is not a `Date` after now, or is past the year 9999;
- an audience parameter with a `,`, or an audience over 255 characters with
  its parameters;
- an empty tenant;
- a key used by another tenant's announcement.

Invalid arguments of the manager are plain errors:

- a `TypeError` for a snooze `until` that is not a date, or an empty import
  `sourceId`;
- a `RangeError` for a snooze in the past or beyond 366 days, a
  `collapse()` window that is not between 0 and 366 days, import dates in
  the future or before 1970, and a `prune(days)` (of the inbox, the digests
  or the announcements) whose days are not a positive number.

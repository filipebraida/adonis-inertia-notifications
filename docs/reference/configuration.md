---
title: Configuration
description: Every option of config/inbox.ts, with its default, and what fails at boot.
---

# Configuration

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
  // the table of muted threads (see "Mute a thread")
  mutesTable: 'inbox_mutes',
  // the table of the preferences and the pause (see "Preferences")
  preferencesTable: 'inbox_preferences',
  // the table of the web push devices (see "Web push")
  pushTable: 'inbox_push_subscriptions',
  // { comments: { limit: 5, seconds: 60 } }: needs @adonisjs/limiter (see "Throttle a category")
  throttle: {},
  throttleStore: null,
  // { channels: { inbox: { label: 'In the app' } } } turns preferences on (see "Preferences")
  // {} or { presets: [30, 60, 120, 'tomorrow'] } turns pausing on (see "Pause notifications")
  pause: false,
  // push: { publicKey, privateKey, subject } turns web push on (see "Web push")
  // localeOf: async (owner) => locale, each person's language (see "Push texts in the user's language")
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

## General options

| Key              | Type              | Default                 | Meaning                                                                                                                                                                                                    |
| ---------------- | ----------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `table`          | `string`          | `'inbox_notifications'` | The table of the inbox items. The published migrations create this name: for another name, edit them before you run them.                                                                                 |
| `notifiableType` | `string`          | `'users'`               | The value stored as the notifiable type. The routes, the shared prop and `page()` use it with `auth.user.id` unless you call `resolveNotifiableUsing()`. Change it if your recipients are not users.      |
| `routePrefix`    | `string`          | `'/_notifications'`     | The prefix of the routes that `router.notifications()` registers. The shared prop's `url` falls back to it until the routes are registered.                                                               |
| `sharedProp`     | `string`          | `'inbox'`               | The name of the Inertia shared prop. If you change it, name it for the types too: `shareInbox<'myInbox'>(ctx)`.                                                                                           |
| `flashKey`       | `string`          | `'notifications'`       | The session flash key that carries toasts across redirects. If you change it, name it for the types too: `flashToasts<'alerts'>(ctx)`. See [Show a toast from the server](../sending/toasts.md).                                       |
| `perPage`        | `number`          | `20`                    | Items per page. It cannot be greater than `maxPerPage` (boot error).                                                                                                                                       |
| `maxPerPage`     | `number`          | `100`                   | The most items a client may ask for with `?per_page=`.                                                                                                                                                     |
| `pruneAfterDays` | `number`          | `90`                    | `inbox:prune` and `prune()` delete read or archived items older than this. A positive number of at most 365 000. See [Prune old rows](./commands-and-errors.md#prune-old-rows).                                                                                       |
| `realtime`       | `'auto' \| false` | `'auto'`                | `'auto'` plugs in the Transmit broadcaster when `@adonisjs/transmit` is installed and registered. `false` keeps the inbox offline even then. See [Realtime](../delivery/realtime.md).                               |
| `translate`      | `boolean`         | `true`                  | Toast and inbox texts go through `ctx.i18n` when the app has it. `false` sends them as written and only fills the `{placeholders}`. See [Texts and languages](../interface/texts.md).            |
| `selectable`     | `boolean`         | `true`                  | Lets users select items to change them together. `false` hides selection in the panel and turns `POST /batch` off (404).                                                                                  |
| `findNotifiable` | `(search) => user` | none                    | Who `node ace inbox:send` sends to, from what was typed (an id, an email). Answers the user, or `null` when there is none. See [Try a notification out](../sending/messages.md#try-a-notification-out).            |

## Actions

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
[Pause, snooze and mute](../people/pause-snooze-mute.md) for snoozing and muting.

## Categories, chips and tabs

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

See [Preferences](../people/preferences.md) and
[Digests](../people/digests.md) for the last five fields.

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

### Limits of tab meta

- An array or an object stored under a meta key never matches a scalar, on
  any of the three databases. On MySQL each value is compared by
  `JSON_TYPE` and value, never with `JSON_CONTAINS` (which would find a
  scalar inside an array).
- The list (SQL) and the items' `tabs` (JS) can still disagree in three
  cases: integers beyond 2^53, numbers with more digits than a double
  holds (Postgres compares them exactly), and hand-written JSON with
  duplicate keys.

## Muting and throttling

| Key             | Type                                                    | Default         | Meaning                                                                                                                                                                                       |
| --------------- | ------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mutesTable`    | `string`                                                | `'inbox_mutes'` | The table of muted threads. The published migrations create this name: for another name, edit them before you run them.                                                                     |
| `throttle`      | `Record<string, { limit: number, seconds: number }>`    | `{}`            | At most `limit` items of a category reach a recipient every `seconds`. The rest are stored and arrive quietly (counted and listed, no toast). Keys are category keys. Needs `@adonisjs/limiter`. |
| `throttleStore` | `string \| null`                                        | `null`          | The store of `config/limiter.ts` the throttle counts in. `null` uses the limiter's default store.                                                                                            |

`limit` and `seconds` are positive integers. Once any category is
configured, a `throttle` key must be a configured category. See
[Throttle a category](../sending/repeats.md#throttle-a-category-throttle).

## Preferences and pause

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
[Preferences](../people/preferences.md) and
[Pause notifications](../people/pause-snooze-mute.md#pause-notifications).

## Web push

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
missing. See [Web push](../delivery/web-push.md) for the setup and
[Running web push](../delivery/push-operations.md#configuration-push) for the
options.

## Digests and notification hours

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
[Digests](../people/digests.md#the-digests-options) and
[Notification hours](../people/notification-hours.md).

## Announcements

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

See [Announcements](../sending/announcements.md).

## What `defineConfig` refuses at boot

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

---
title: Announcements
description: Publish one message for everyone, a tenant or an audience, then update, withdraw or expire it.
---

# Announcements

An announcement is a message the app publishes **once** for everyone, for one
tenant or for a named audience (a role, a plan, any rule of yours). It can
have an end. Each person sees it in their notification center as one more
item, with a state of their own: read, seen, archived, snoozed or removed.

## Announcement or notification?

You could also send the same notification to many people. The two work in a
different way:

| | Announcement | Notification sent to many people |
|---|---|---|
| Storage | One row for everyone. Each person's state is joined to it when the inbox is read. Nothing is written for people who never touch it. | One row per person, written when you send it. |
| Who sees it | Decided at read time. Someone who signs up later, or joins the audience later, sees it too. Someone who leaves the audience stops seeing it. | Only the people it was sent to. |
| Delivery | Only the notification center. Never an arrival toast (not even with `arrivalToasts: 'all'`), never a web push, a mail, a digest line or an `unlessReadWithin` wait. It never goes through Facteur. | Every channel of Facteur and of the inbox. |
| Edit or withdraw | One call changes or removes it for everyone. | One row per person to change. |
| Read API | `inbox.listEntries()`, `inbox.findEntry()` | Also `inbox.list()` and `inbox.find()` |

Use an announcement for news that is the same for a whole group: maintenance,
new terms, a product change. Use a notification when the message is about
one person, needs a result or a thread, or must reach people by push or mail.
If an announcement also needs a push or a mail, send a notification as well.

`inbox.list()` and `inbox.find()` return notifications only. The center reads
through `inbox.listEntries()` and `inbox.findEntry()`, which return both kinds
as an `InboxEntry`: `{ kind: 'notification' | 'announcement', row }`.

Announcements are optional. An app without `announcements` in
`config/inbox.ts` reads nothing more: no extra query, and no new key in the
shared prop, the counts or the items.

## Quick start

1. Run the announcements migration (`<time>_create_inbox_announcements_table.ts`).
   `node ace configure adonis-inertia-notifications` publishes it.
2. Add an `announcements` block to `config/inbox.ts`. An empty `{}` is enough
   for announcements to everyone:

<!-- mirror: tests/types/readme/announcements_config.ts -->

```ts
// config/inbox.ts
import { defineConfig } from 'adonis-inertia-notifications'

// The model is imported when a predicate runs, not at the top: this config
// is read during the boot, and a model's imports must not hold it up.
async function userOf(owner: { id: string }) {
  const { default: User } = await import('#models/user')
  return User.find(owner.id)
}

export default defineConfig({
  categories: { product: { label: 'Product news' } },
  announcements: {
    audiences: {
      // { audience: ['role', 'admin'] }: the owner, not the request; true shows it.
      role: (owner, role) => userOf(owner).then((user) => user?.role === role),
      // { audience: ['plan', 'pro', 'business'] }: any of the plans given.
      plan: (owner, ...plans) => userOf(owner).then((user) => plans.includes(user?.plan ?? '')),
    },
    // Tell the open tabs at once (off by default: they see it on their next read).
    broadcast: true,
    // Each tab waits a random time up to this many ms before it fetches it.
    spread: 1000,
    // An audience that has not answered in this many ms hides it, as one that throws.
    audienceTimeout: 1000,
  },
  // The defaults; the published migrations hardcode them.
  announcementsTable: 'inbox_announcements',
  announcementStatesTable: 'inbox_announcement_states',
})
```

3. Publish one, from your code or from the terminal
   (`node ace inbox:announce "We moved to a new office" --expires 7d`):

<!-- mirror: tests/types/readme/announcements_publish.ts -->

```ts
import inbox from 'adonis-inertia-notifications/services/main'
import { InboxMessage } from 'adonis-inertia-notifications'

const WEEK = 7 * 24 * 60 * 60 * 1000

// Everyone, in every tenant, for a week. Texts are translation keys (or
// plain text), translated in each reader's language when read.
await inbox.announcements.publish(
  InboxMessage.make('announcements.maintenance', { day: 'Sunday' })
    .body('announcements.maintenance_body')
    .url('/status')
    .icon('wrench')
    .category('product'),
  { expiresAt: new Date(Date.now() + WEEK), key: 'maintenance-2027-01' }
)

// The admins of one team. A key is global: put the tenant in it.
const terms = await inbox.announcements.publish(InboxMessage.make('announcements.terms'), {
  audience: ['role', 'admin'],
  tenantId: team.id,
  key: `terms-2027:${team.id}`,
})

// A correction keeps the id and each person's state (read stays read).
// An option left out is kept; null clears it (here: no end any more).
await inbox.announcements.update(terms.id, InboxMessage.make('announcements.terms_fixed'), {
  expiresAt: null,
})

// Gone for everyone, with each person's state; by id or by key.
await inbox.announcements.withdraw('maintenance-2027-01')
```

### Write the full translation key

The texts are your translation keys, written in full. In AdonisJS i18n a key
starts with the name of its file: `announcements.maintenance` is the key
`maintenance` of `resources/lang/<locale>/announcements.json`. If the texts
are in another file, say `notifications.json`, publish
`notifications.announcements.maintenance`.

A title that is not a key of the reader's language is shown as it was
published, with no error. So a missing key reaches people as the raw text
`announcements.maintenance`. Check each key in every language before you
publish.

### The components

`<NotificationCenter>` and `<NotificationList>` need nothing more. They list
an announcement with:

- a megaphone icon;
- an "Announcement:" prefix for screen readers (text key
  `inbox_announcement`);
- `data-announcement="true"` on its row;
- "Remove" (text key `inbox_announcement_remove`) in place of "Delete".

Add both text keys where your app already gives the components' other texts,
next to `inbox_delete`: in `setTranslations()`, or in the `labels` of your
`<NotificationsProvider>` when you feed them from your own i18n files. See
[Texts and languages](../interface/texts.md).

A UI of your own, or a test of the routes, tells an announcement from a
notification by `InboxItem.announcement` (`true`). It reads the end from
`InboxItem.expiresAt`. See the wire types in the
[reference](../reference/shared-prop.md#wire-types).

### Configuration

`announcements` is `false` (or absent) by default.

| Option | Default | What it does |
|---|---|---|
| `audiences` | `{}` | Named predicates: `(owner, ...params) => boolean \| Promise<boolean>`. A name is 1 to 100 characters, without `:` or `,`, and not a name of `Object.prototype` (`constructor`, ...). |
| `broadcast` | `false` | Tell the open tabs in real time. Needs `@adonisjs/transmit`. See [Show it in open tabs](./announcement-audiences.md#show-it-in-open-tabs). |
| `spread` | `1000` | Whole milliseconds, 0 to 60 000. Each tab waits a random time up to this before it fetches an announcement told in real time, and before it reads the counts again after one ended. |
| `audienceTimeout` | `1000` | Whole milliseconds, 1 to 60 000. How long all the audience calls of one read may take together. A call that has not answered by then (or not started) hides its announcements from that person for that read, as a call that throws, and is logged the same way. Its late answer is dropped. |

Two options at the top of the config (like `digestTable`) name the tables:

| Option | Default |
|---|---|
| `announcementsTable` | `inbox_announcements` |
| `announcementStatesTable` | `inbox_announcement_states` |

The migrations hardcode the defaults. If you change these names, edit the
migrations before you run them.

`defineConfig` fails at boot on:

- an `announcements` block that is not `false` or an object;
- an audience that is not a function, or a bad audience name;
- a `broadcast` that is not a boolean;
- a `spread` or `audienceTimeout` out of range.

## Publish, update and withdraw

All methods are on `inbox.announcements`.

| Method | What it does |
|---|---|
| `publish(message, options?)` | Stores one announcement and returns it as an `InboxAnnouncement`: `id`, `uniqueKey`, `audience`, `tenantId`, `category`, `data`, `expiresAt`, `createdAt`, `updatedAt`. Options: `audience`, `tenantId`, `expiresAt`, `key`. Any other option (for example a leftover `tenant`) is refused with `E_INBOX_INVALID_MESSAGE`, which names it. |
| `update(idOrKey, message \| null, options?)` | Changes its content (a message) and its `audience`, `tenantId` or `expiresAt`. An option left out (or `undefined`) is kept. Only an explicit `null` clears it. `key` is refused here with `E_INBOX_INVALID_MESSAGE`. Keeps the id and every person's state. Returns `null` when no announcement has that id or key. |
| `withdraw(idOrKey)` | Ends it for everyone. See [Withdraw an announcement](#withdraw-an-announcement). Returns `false` when no announcement has that id or key. |
| `find(idOrKey)` | The announcement by id, else by key, whoever it is for. |
| `visibleTo(target)` | Every announcement the target sees now, newest first, with their state. The testing helpers read this. |
| `prune(days?)` | See [Clean up](./announcement-audiences.md#clean-up). |
| `forgetOwner(target)` | See [Clean up](./announcement-audiences.md#clean-up). |
| `scopeFor(target)` / `scopeForAction(target)` | The `AnnouncementScope` of one read. See [Use the scope in a route of your own](./announcement-audiences.md#use-the-scope-in-a-route-of-your-own). |

While `announcements` is not configured:

| Method | Result |
|---|---|
| `publish()`, `update()`, `withdraw()` | throw `E_INBOX_ANNOUNCEMENTS_OFF` |
| `prune()`, `forgetOwner()` | `0`, without a query |
| `find()` | `null`, without a query |
| `visibleTo()` | an empty list |
| `scopeFor()` | `null` |

So an account deletion can call `forgetOwner()` whether announcements are on
or not.

### The message

`publish()` and `update()` take an `InboxMessage` with:

- a title, `body`, `icon`, `image`;
- `url` (or `toRoute`);
- actions **without** a result;
- `category` and `with()`.

Anything about one person or one delivery is refused with
`E_INBOX_INVALID_MESSAGE`, which names it, and nothing is written:
`key()`, `once()`, `group()`, `collapse()`, `unlessReadWithin()`, `push()`,
`toast()`, `quiet()`, `mention()`, `actor()`, `type()`/`from()`, and an action
with `result()`. The type of an announcement is always `announcement`.

`useTransaction(trx)` stores it in your transaction. The realtime message
waits for the commit.

### The options

| Option | Value | Refused |
|---|---|---|
| `audience` | A name of `announcements.audiences`, alone (`'staff'`) or with parameters (`['role', 'admin']`, `['plan', 'pro', 'business']`). `null` or absent: everyone. | An unknown name: `E_INBOX_UNKNOWN_AUDIENCE`. A parameter that contains `,` or is not a string, or more than 255 characters in all: `E_INBOX_INVALID_MESSAGE`. |
| `tenantId` | The tenant it shows in, a string or a number. `null` or absent: every tenant. | `''` is refused. Over 100 characters: `E_INBOX_FIELD_TOO_LONG`. |
| `expiresAt` | A `Date` strictly after now, and within the year 9999. `null` or absent: no end. | Not after now, or after the year 9999: `E_INBOX_INVALID_MESSAGE`. |
| `key` | Makes publishing idempotent. | Empty or blank: `E_INBOX_INVALID_MESSAGE`. Over 255 characters: `E_INBOX_FIELD_TOO_LONG`. |

A string audience is always a name: `'role:admin'` is an unknown name, not
the name `role` with a parameter.

A category is at most 255 characters (`E_INBOX_FIELD_TOO_LONG`).

### Publish once with a key

Publishing a key again returns the stored announcement. It writes nothing
and tells no one. This makes it safe in a deploy script that may run twice.
Two publishes of one key that race store one announcement.

- **A key is global, across tenants.** If another tenant's announcement uses
  the key (or one for every tenant, or the other way round), publishing
  throws `E_INBOX_INVALID_MESSAGE`. It does not return the other tenant's
  announcement. Put the tenant in the key (`terms-2027:${team.id}`) to
  publish one per tenant.
- **A key stays taken after its announcement ended**, until `inbox:prune`
  deletes the announcement or you withdraw it. Publishing the key again
  before that returns the ended announcement, and nobody sees anything new.
  Give each publication its own key (`maintenance-2027-02`).
- **In your transaction**, if another transaction published the key and
  committed after yours took its snapshot, publishing throws
  `E_INBOX_ANNOUNCEMENT_KEY_BUSY` (503) and writes nothing. Publish again in a
  new transaction.

### Update an announcement

`update()` runs the same checks as `publish()`. It moves `updated_at` (the
revision), so an open list shows the edit on its next page, or at once with
`broadcast` on.

- Nobody gets it back as unread. For an important change, publish a new
  announcement.
- A move to another tenant is told to the tabs of both tenants.
- An edit never brings it back to someone who removed it.
- An edit plays nothing: someone it brings into the audience gets no alert.
- On SQLite and MySQL, an edit made in the same second as the person's own
  newest change (the same millisecond on PostgreSQL) may leave the revision
  as it was. A tab without real time then shows the old text until something
  else changes.

## Withdraw an announcement

`withdraw(idOrKey)` (or `node ace inbox:announcements:withdraw`) ends it for
everyone at once:

1. No read shows it. `find()` and `update()` no longer find it, its key is
   free, and the open pages are told.
2. Then it deletes every person's state of it, at most 1000 rows per
   transaction. Each transaction locks the announcement first, as prune
   does.
3. Then it deletes the announcement.

If a withdrawal stops midway, the next `inbox:prune` finishes it.

It leaves a person's center in other ways too: when they leave its audience,
or switch its category off. Their counts change from their next read; an
open list changes on its next page. See
[Show it in open tabs](./announcement-audiences.md#show-it-in-open-tabs) for what an open tab follows.

## Let it expire

At `expiresAt` the announcement leaves every list (Archived and Snoozed too)
and every count. A read at `expiresAt` already misses it.

An open tab takes it out at that instant, without a request for the list.
The counts carry `nextExpiry`, the next end among what the person sees. The
client sets a timer for it, by its estimate of the server's clock, and sets
it again when the page comes back to the front after the timer slept
through it. Then the tab reads the counts after a random wait of up to
`spread`. If that read fails, it tries again after 5 s, then twice as long
each time.

- The end is stored as an exact instant (epoch milliseconds in a `BIGINT`).
  It is the same on every database and in any server time zone: no
  millisecond is dropped, and no daylight saving hour moves it.
- `publish()` and `update()` refuse an end that is not after now.

## Publish from the terminal

```sh
# Everyone, for a week (the texts are stored as typed: they are translated
# only when they are keys of your translations)
node ace inbox:announce announcements.welcome --body announcements.welcome_body --expires 7d

# The admins of one tenant, once (running it again prints the same id)
node ace inbox:announce "New terms of service" --audience role:admin --tenant 42 \
  --url /terms --category product --key terms-2027:42 --expires 2027-02-01T00:00:00Z

# Gone for everyone, by id or key
node ace inbox:announcements:withdraw terms-2027:42
```

`inbox:announce <title>` prints the id of the announcement. Its flags:

| Flag | Value |
|---|---|
| `--body` | The body. |
| `--url` | The link it opens. |
| `--icon` | The icon name. |
| `--category` | The category. |
| `--audience` | `name`, or `name:p1,p2` for a name with parameters. |
| `--tenant` | The tenant it shows in. Every tenant without it. |
| `--expires` | `30m`, `12h`, `7d` from now, or an ISO date. An ISO date without an offset is in the process's local time. |
| `--key` | Publishes once: running it again prints the same id. |

It exits 1 with the error when the announcement is refused (an unknown
audience, an end in the past, `0d`...) and while announcements are off.

`inbox:announcements:withdraw <idOrKey>` exits 1 when no announcement has
that id or key.

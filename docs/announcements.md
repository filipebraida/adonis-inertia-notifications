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
[Translations and icons](./translations-and-icons.md).

A UI of your own, or a test of the routes, tells an announcement from a
notification by `InboxItem.announcement` (`true`). It reads the end from
`InboxItem.expiresAt`. See the wire types in the
[reference](./reference.md#wire-types).

### Configuration

`announcements` is `false` (or absent) by default.

| Option | Default | What it does |
|---|---|---|
| `audiences` | `{}` | Named predicates: `(owner, ...params) => boolean \| Promise<boolean>`. A name is 1 to 100 characters, without `:` or `,`, and not a name of `Object.prototype` (`constructor`, ...). |
| `broadcast` | `false` | Tell the open tabs in real time. Needs `@adonisjs/transmit`. See [Show it in open tabs](#show-it-in-open-tabs). |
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
| `prune(days?)` | See [Clean up](#clean-up). |
| `forgetOwner(target)` | See [Clean up](#clean-up). |
| `scopeFor(target)` / `scopeForAction(target)` | The `AnnouncementScope` of one read. See [Use the scope in a route of your own](#use-the-scope-in-a-route-of-your-own). |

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

## Target an audience

An audience is a predicate in the config. It is called with the **owner**
(`{ type, id, tenantId }`, the person as the inbox knows them) and the
parameters the announcement was published with.

It is not given the request. The counts of a realtime message are read in a
job, a command or another person's request, where there is no request for
that person. So the predicate loads what it needs itself, and imports a
model inside the predicate, as in the config example above.

### It fails closed

Only an answer of exactly `true` shows the announcement. It is hidden from
that person when:

- the predicate throws or rejects;
- it does not answer within `audienceTimeout` (1000 ms by default; its late
  answer is dropped);
- it answers anything else (`'true'`, `1`, `undefined`);
- the audience name is no longer in the config.

Each case is logged at `warn` with the audience's name and the owner, never
the parameters, the title or the data. It is logged once an hour for each
audience and each way it failed.

This is the opposite of preferences, which fail open: a preference read that
fails sends the notification. Here, an announcement for the admins shown to
everyone could leak what it says. A hidden announcement is only late.

### It runs on every read

Who sees what is decided when the inbox is read. Someone who joins the
audience sees it from their next read. Someone who leaves stops seeing it,
read or not.

Each read entry point calls each audience of the live announcements once,
not once per announcement. The entry points are: the shared prop, a page,
`GET /:id`, an action, and the counts of a realtime message. Each distinct
name **with its parameters** (`team:42`, `team:43`) is one call. So
parameters per person or per team multiply the calls of every read.

- At most 8 calls run at once. A call that timed out keeps its place, and no
  call starts after the time is up.
- `audienceTimeout` bounds all the calls of one read together. A read never
  waits longer for its audiences. The calls not answered (or not started) by
  then hide their announcements.
- The audiences are called in order of name, so the same ones are hidden on
  every read. Past about `8 × audienceTimeout / per-call latency` distinct
  audiences, the tail is hidden on **every** read. For example: 160
  `team:<id>` audiences at 50 ms each, with the default 1 s.

Keep predicates cheap: one read of the user, not a query per call of a loop,
and nothing slow. Cache inside the predicate what it fetches.

### Predicates and your transactions

The counts sent with a realtime message read the scope too. When a
notification is stored in a nested transaction of yours (`useTransaction()`
with a savepoint), your predicates run while that transaction is open. A
predicate that queries the database takes another connection, which does not
see your uncommitted rows.

On SQLite the pool holds one connection, so the predicate waits for it. At
`audienceTimeout` the announcement is hidden and the timeout is logged. The
predicate's query runs late, once the connection is free, and its answer is
dropped.

## Target a tenant

An announcement without a tenant shows in every tenant, and in an app
without tenants. One with a tenant shows only in that tenant.

The state belongs to the **person**, not the tenant: read in one team means
read in all of them. This differs from preferences and muted threads, which
are per tenant. A change of that state (read, archived, removed) reaches the
person's open tabs in the tenant where they made it at once. A tab open in
another tenant catches up on its next read (counts, list or page).

## What the person can do

A person can read, mark unread, see, archive, unarchive, snooze, unsnooze and
delete an announcement. They can do it one by one, in a batch, with "mark
all" and with `POST /seen/items`. Each action is for that person only.

- **Delete removes it from their center** ("Remove" in the components). The
  others still have it.
- `complete`, `mute` and `unmute` of an announcement answer 404. It has no
  result and no thread.
- An id the person does not see (another tenant, outside the audience,
  ended, withdrawn, removed) answers 404 on every route, whether it exists or
  not.
- Only a definite "no" is a 404. While the read cannot tell, an id that is
  not one of the person's notifications answers **503** on the item routes
  (`GET /:id`, the actions, `open`). This happens when the audience threw or
  did not answer within `audienceTimeout`, or when the action could not read
  the announcements at all. The tab shows a failed action and keeps the row.

### Snooze

A snoozed announcement comes back **in its own place**, under the same id. A
snoozed notification comes back on top as a new item; an announcement does
not. `inbox:unsnooze` and the wake-up done by reads never touch
announcements.

An open tab puts it back at the end of the snooze, by its estimate of the
server's clock. If that estimate is still a little behind at the wake-up, the
tab reloads its open lists once (the counts then show one more row). The
longest snooze is 366 days, as for notifications.

### What reaches the person

- It counts as unread and unseen, in the categories and tabs it matches.
- No arrival toast, ever.
- The [browser alerts](./web-push.md#browser-alerts) play for a new announcement told in
  real time: the title count, the sound and the system notification. Not
  while the person is [paused](./preferences-and-pause.md#pause-notifications) or outside their
  [notification hours](./digests-and-hours.md#set-notification-hours): `GET /:id` answers
  `quiet: true` then, judged at the moment of the fetch.
- The system notification of an announcement closes when it is withdrawn or
  ends, or when an edit told in real time takes it out of the person's
  audience. A person who leaves the audience another way (a role change) is
  told nothing: that system notification stays until it is closed.
- An edit (`updated`) plays nothing.

### Categories and preferences

An announcement with a category is hidden while the person has that category
switched off for the `inbox` channel in the tenant read. It comes back when
they switch it on. Without a category, or with a locked one, it always
shows.

Reading the preferences costs one query per read entry point, and only when
a live announcement has a category the person could switch off.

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
[Show it in open tabs](#show-it-in-open-tabs) for what an open tab follows.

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

## Show it in open tabs

### Without real time

`broadcast` is `false` by default: no message tells an announcement. An open
tab shows a new one:

- on its next page;
- or on a counts read whose newest entry it is and which its lists lack. A
  counts read is a poll, an action's answer, or the counts of a
  notification's realtime message. The open lists then reload, with no toast
  and no alert.

An announcement published before a newer notification shows on the next
page.

### With `broadcast: true`

With `broadcast: true` and [Transmit](./realtime.md), each publication, edit
and withdrawal sends **one** message:

```ts
{ event: 'announcement', id, action }
```

`action` is `published`, `updated` or `withdrawn`. The message has nothing
else: no title, audience, category or counts. It goes on a shared channel:

| Announcement | Channel |
|---|---|
| For every tenant | `notifications/announcements` |
| For one tenant | `notifications/tenants/:tenant/announcements` |

An edit that moves it to another tenant is told on both channels.

In the browser, the `announcements()` part subscribes these channels. It is
in `allParts()`; a list of parts of your own must name it (see
[Realtime](./realtime.md#in-the-browser)).

**Who may listen.** Any request whose resolver gives an owner may subscribe
to `notifications/announcements`. The tenant channel accepts only requests
from that tenant. Both are refused while announcements or `broadcast` are
off. Both patterns are registered even then, so their names are never open
channels.

**Whoever listens learns that an announcement exists, and when it is edited
or withdrawn, even outside its audience.** The message carries only the id.
The content is fetched through `GET /:id`, which answers 404 to anyone who
does not see it.

**The spread.** Each open tab of everyone waits a random time up to `spread`
(1 s by default), then fetches the announcement with `GET /:id`, which runs
the audiences for that person. With N open tabs, there are N fetches within
the spread.

- A hidden tab draws its wait over at least 5 s (`max(spread, 5000)`).
  Browsers fire the timers of a background tab on whole-second wake-ups. So
  hidden tabs show it a few seconds later. A tab brought to the front
  meanwhile draws a fresh wait within `spread`.
- Several announcements told within one wait are fetched one after the
  other.
- A 404 means "not for me" and changes nothing.
- A withdrawal takes it out of the lists at once, and the tab reads the
  counts after the wait.

**An action on an announcement the person no longer sees.** It may be
withdrawn, out of the audience, or in a category switched off, and nothing
may have told the tab. The server answers the action with a 404. The tab
reads the item again. If it is gone, it leaves the lists quietly and the
counts are read again, as for a withdrawal. "Remove" of it counts as done,
with no error. Two cases keep the error:

- The server still shows the announcement but refused the action itself
  (`complete`, `mute`).
- The server could not decide (a 503: an audience that failed). The row
  stays in the list.

**After the commit.** In `useTransaction(trx)` the message is sent once the
transaction commits, and not at all on a rollback. In a **nested**
transaction it waits for the outermost commit. So in these cases a nested
publish is **not** broadcast (the tabs still see it on their next read):

- under Lucid's global test transaction (`withGlobalTransaction()`, which
  never commits);
- after a raw `ROLLBACK` statement of the app;
- after the implicit commit of a MySQL DDL statement inside the transaction.

**Arrivals of notifications.** With announcements on, the counts sent with
each notification's realtime message read the announcements' scope too. If
that read fails (the tables are not migrated, an outage), the message of that
arrival is dropped and logged, as for any failed counts read. The item is
stored, and the tabs see it on their next read.

## Clean up

### Prune old announcements

`node ace inbox:prune` (and `inbox.announcements.prune(days?)`) deletes, read
or not, with every person's state of them:

- the announcements that **ended**;
- those **published more than `pruneAfterDays` ago** (90 by default, or
  `--days`).

Unread notifications are kept forever, but an unread announcement goes after
that many days. If one must stay, give it an end or publish it again.

`--days` (or `days`) is a positive number of days, at most 365 000 (about
999 years: the cutoff must stay in the year 1000 or later). It ages the
notifications, the held digest items and the announcements alike. `--days 0`
is refused (exit 1), because it would delete every read notification and
every live announcement.

**With announcements on, an `inbox:prune --days 30` cron deletes every
announcement published more than 30 days ago, even one without an end.** Run
prune daily.

- **Batches.** The states of each announcement are deleted at most 1000 per
  transaction. Each transaction locks the announcement row first and checks
  again that it is still due. The row goes with its last batch. So a
  person's action on another announcement never waits for one delete of
  every state of an announcement read by many people. An announcement edited
  back to life while its states are being deleted keeps those not deleted
  yet.
- **Orphans.** On SQLite, prune also deletes states whose announcement is
  already gone (deleted by hand, where the cascade needs a pragma). This
  costs one scan of the states table per run. PostgreSQL and MySQL keep the
  foreign key, so no state can lose its announcement there, and prune does
  not look for them.

### Delete a person's state

`inbox.announcements.forgetOwner(target)` deletes the person's state of every
announcement, in every tenant (the state is per person). It returns how many
rows went. Call it when you delete an account, with
`inbox.digests.forgetOwner()` and `inbox.push.forgetOwner()`.

While announcements are off it returns 0 without a query, so the call can
stay in your account deletion if you turn them off later.

## Details and limits

### Use the scope in a route of your own

`scopeFor(target)` and `scopeForAction(target)` return the
`AnnouncementScope` of one read. It holds:

- `owner`, `tenantId` and `now`;
- the audiences the owner is in;
- the categories the owner switched off;
- `unsure`: the audiences that threw or timed out.

The scope is built once per entry point and passed to `counts()`,
`listEntries()`, `mark()`... Use it in a route of your own.
`scopeForAction` reads on the primary and returns `null` (logged) when the
read fails. A scope built for someone else sees nothing.

### Cost

While announcements are off, they cost nothing: no extra query or key.

While they are on, with nothing live for the person's tenant, each read
entry point costs one more query: the scope (the distinct audiences and
categories of the live announcements). With something live:

| Read | Statements |
|---|---|
| `counts()` | 2: the scope, then one `UNION ALL` of the notifications and the announcements. |
| the shared prop | 5 (3 while off): the scope, the counts, two lists of latest ids, the revision. |
| `inbox.page()` | 5 (3 while off): the scope, the counts, the revision, and one list of each. |
| `GET /:id` of an announcement | The notification lookup (none found), then on the primary the scope, the announcement and the counts. The counts are read once. Also for an id the person does not see: every tab a broadcast reaches reads the primary twice (the scope and the lookup) before its 404. |
| an action (read, archive, ...) | One scope read on the primary (its query and the audiences) on top of the action, also for a notification id. Plus a short shared lock on the announcement rows it writes. |

Add, per entry point, one call of each live audience (with its parameters)
and at most one preferences read.

### When the scope cannot be read

**Run the migration before you turn announcements on.**

- In an action, a failed scope read is logged once an hour, and the action
  goes on for the notifications. An announcement id then answers 503, and
  the tab keeps the row.
- A read fails whole. While the scope cannot be read (the tables are not
  migrated, an outage), the shared prop is `null` on every page (the bell is
  gone) and `GET /` answers 500.

What the logs keep:

- The package logs a failed shared prop and failed realtime counts. For a
  database error it keeps the error's name, codes and the driver's reason
  (`no such table: inbox_announcement_states`) with the stack's frames. It
  never keeps the statement, because its bindings hold the stored audiences.
- Any other error (your resolver's, the transport's) is logged whole. While
  announcements are off, every error is logged whole.
- `GET /`, `GET /:id` and `inbox.page()` throw the error to your app. Your
  exception handler logs it as it logs any error: with the statement and its
  bindings.

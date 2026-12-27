# Item lifecycle

These tools decide what happens to an item after the first send: whether a
later send replaces it, is skipped, or joins it, and what the user can do
with it (snooze it, mute its thread). Use them when one event can send the
same notification many times, or when users get too many notifications.

| I want to…                                        | Use                                             |
| ------------------------------------------------- | ----------------------------------------------- |
| replace an item with a newer version of it        | [`key()`](#replace-an-item-key)                 |
| send a notification only once per recipient       | [`once()`](#send-once-once)                     |
| turn a burst of sends into one item               | [`collapse()`](#collapse-a-burst-collapse)      |
| limit how many items of a category pop up         | [`throttle`](#throttle-a-category-throttle)     |
| hide an item until later                          | [snooze](#snooze-an-item)                       |
| stop the notifications of one thread              | [mute](#mute-a-thread)                          |
| apply these rules to mail, push and the rest too  | [`withInboxRules()`](#apply-the-rules-to-every-channel-withinboxrules) |
| bring notifications sent before the inbox existed | [`inbox.import()`](#import-existing-notifications) |

The shortest example: an export job that reports its progress in one item.

<!-- mirror: tests/types/readme/key_once.ts -->

```ts
InboxMessage.make('Exporting your files…').key('export-7').once('export-7:started')
InboxMessage.make('Your files are ready').key('export-7').once('export-7:ready')
// Sent again: skipped, the item keeps "Your files are ready".
InboxMessage.make('Exporting your files…').key('export-7').once('export-7:started')
```

## Replace an item (`key`)

`.key('export-7')` gives the item a key. The first send with that key stores
the item. Each later send with the same key **replaces** it.

The replacement is a new notification:

- it comes back **on top of the list, unread and unseen**;
- it is unarchived, unsnoozed and has no action result;
- it takes the new type, category, group and data;
- it gets a **new id**. The realtime `arrived` event names the id it
  `replaces`. A link with the old id still opens it through
  `GET /:id/open`, within limits (see [Routes](./reference.md#routes)).

A `.quiet()` replacement arrives quietly: it is counted, but no toast pops.

To change an item **in place** (a progress, a status) and keep its id, its
position and its read/seen state, do not send it again with the key. Use
`inbox.update(key, ...)` (see the [inbox manager](./reference.md#keyed-and-actionable-items)).

## Send once (`once`)

`.once('invoice-7-overdue')` alone skips the send when the recipient already
has an item with that key. It does not matter whether that item was stored
with `key()` or with `once()`.

An item stored with `once()` alone holds its key. A `key()` send with the
same string is skipped: it never replaces that item.

### Combine `key` and `once`

`key()` and `once()` are separate, and you can use both on one message.
`.key('export-7').once('export-7:ready')` replaces the keyed item, unless a
send with that once key already replaced it.

The item remembers each once key that replaced it. So a webhook that arrives
twice, or a job that runs again, never brings an older status back. See the
example at the top of this page.

The item remembers its **newest 200** once keys. An older once key is
forgotten, and a send with it replaces the item again.

### What happens, in one table

For a recipient who already has an item with the string:

| The send has     | The item was stored with            | What happens                                              |
| ---------------- | ----------------------------------- | --------------------------------------------------------- |
| `key(k)`         | `key(k)`                            | Replaced: on top, unread, new id, `arrived { replaces }`. |
| `key(k).once(o)` | `key(k)`, never replaced with `o`   | Replaced, and `o` is remembered on the item.              |
| `key(k).once(o)` | `key(k)`, already replaced with `o` | Skipped.                                                  |
| `key(k)`         | `once(k)` alone                     | Skipped.                                                  |
| `once(k)` alone  | `key(k)` or `once(k)`               | Skipped.                                                  |

These rules decide what the inbox stores. The notification's other channels
(mail, push...) still go out. To skip them by the same rules, see
[`withInboxRules()`](#apply-the-rules-to-every-channel-withinboxrules).

### Details and limits

- Two first sends of the same key or once key can race. Only one item is
  stored: the unique index (owner, tenant, key) decides, and the loser
  stores nothing.
- On MySQL, two sends of the same key to the same recipient, both inside
  transactions of yours, can deadlock. Retry your transaction (see
  `.useTransaction()` in [Sending](./sending.md)).
- A row whose key state is empty (its `collapsed` column is null) counts as
  keyed: a `key()` send of the same string replaces it, and a `once()` send
  is skipped by it.

## Collapse a burst (`collapse`)

Several notifications of the same group, sent within a time window, become
one item:

<!-- mirror: tests/types/readme/collapse.ts -->

```ts
asInboxMessage() {
  return InboxMessage.make('{actors} commented on issue #{number}', { number: 42 })
    .from(this)
    .group('issue:42')
    .actor(this.params.author) // { name, avatar?, key? } or toInboxActor()
    .collapse(10) // minutes, 60 by default, at most 366 days
}
```

How the window works:

- The first send stores the item and opens a window of `minutes`.
- A later send of the same group, for the same recipient and tenant, while
  the window is open, joins the item. The item takes the new message (type,
  category, texts, actions). It comes back **on top, unread and unseen,
  under a new id** (`arrived` carries `replaces: <old id>`). It loses any
  earlier action result.
- The window starts with the first send. Later sends do not extend it.
  After the window, the next send opens a new item.
- A send never joins an archived item, a snoozed item, or an item of
  another tenant.
- A muted group takes nothing, collapsing or not.
- Each send still goes out on the notification's other channels.

### Actors and counts

The item keeps its newest 5 actors, newest first, each one once. An actor
who sends again moves to the front with its newest name and avatar. Two
actors are the same when they have the same `key` (`name:<name>` by
default).

| Field        | What it holds                                              |
| ------------ | ---------------------------------------------------------- |
| `actors`     | the kept actors, `{ name, avatar }`                        |
| `actorCount` | every distinct actor of the window                         |
| `total`      | how many sends it took; a send without an actor counts too |

A plain item (no `collapse()`) has `actors: [actor]` (or `[]`),
`actorCount` 1 (or 0) and `total` 1.

### Name the actors in the text (`{actors}` and `{count}`)

**`{actors}`** in the title or body names the actors in the reader's
locale: "Sophie", "Sophie and Maria", "Sophie and 2 others". The count is
`actorCount - 1`. A message that sets an `actors` value itself keeps its
value.

The names come from the server keys `inbox.actors_one` (`{name}`),
`inbox.actors_two` (`{name}`, `{other}`) and `inbox.actors_many` (`{name}`,
`{count}`) of your `@adonisjs/i18n` messages. Without a translator, or
without the key, English ICU messages are used. The keys and their English
texts are listed in
[Translate stored titles and bodies on the server](./translations-and-icons.md#translate-stored-titles-and-bodies-on-the-server).

**`{count}`** goes with `{actors}`. It is the number of actors
(`actorCount`, exact even past the names kept; 1 for a plain item with an
actor, 0 without one). It is passed to a title or body that uses `{actors}`
or `{count}`, unless the message set a `count` value itself. So a text can
choose its form by it.

The built-in rows show the actors line (`actorsText`) only from two actors
on. A title that leaves the names to that line when there are many can still
name the one actor:

```json
{
  "team.invited": "{count, plural, one {Invited to the team: {actors}} other {New invitations to the team}}"
}
```

### Details and limits

- `collapse()` needs `group()`, and cannot be combined with `key()` or
  `once()`. `store()` throws `E_INBOX_INVALID_MESSAGE` before it writes.
- To stay small, the item remembers who was counted for its **newest 200**
  actors only. `actorCount` stays exact, but an actor older than those 200
  who sends again is counted once more.
- Facteur gives a send no id. So a retried job that already stored its
  notification counts twice (`total` + 1). Its actor is not repeated.
- Concurrent later sends are not split off. After a few lost attempts, a
  send waits for the window. Inside a transaction of yours it does not
  wait, because a deadlock would roll your work back, so it may open a
  second item. That split comes from MySQL's default isolation, REPEATABLE
  READ: the transaction's snapshot keeps showing the row another send
  already moved. It does not happen on Postgres, whose READ COMMITTED reads
  the moved row.
- Two first sends racing can both open a window (two items). A later send
  joins the newest.
- A send that runs out of attempts even outside a transaction (far more
  contention than expected) opens a second item and logs a warning once.

## Throttle a category (`throttle`)

At most `limit` notifications of a category reach a recipient every
`seconds`. The ones over the limit are **still stored**, flagged
`throttled`, and **arrive quietly**: the bell counts them and the list shows
them, but no toast pops and `onArrival` is not called.

<!-- mirror: tests/types/readme/throttle_config.ts -->

```ts
// config/inbox.ts
export default defineConfig({
  throttle: { comments: { limit: 5, seconds: 60 } },
  // throttleStore: 'redis', // a store of config/limiter.ts; its default one otherwise
})
```

| Option          | What it does                                                      |
| --------------- | ----------------------------------------------------------------- |
| `throttle`      | per category: `{ limit, seconds }`                                |
| `throttleStore` | a store of `config/limiter.ts`; its default store when not given |

The throttle counts with `@adonisjs/limiter`, an optional peer. Install it
with `node ace add @adonisjs/limiter`.

- A `throttle` without the limiter fails the boot (`E_INBOX_INVALID_CONFIG`).
- A `throttleStore` that `config/limiter.ts` does not have also fails the
  boot.
- Without a `throttle`, the limiter is never touched.

**Use a shared store** (redis or database) when the app runs more than one
process (several web servers, queue workers). The memory store counts per
process, so each process lets `limit` through.

The throttle belongs to the inbox. The notification's other channels (mail,
push...) still go out.

### What counts

- Every stored delivery of the category counts: a new item, a `key()`
  replacement, each send that joins a collapsed item.
- A send that stores nothing does not count: a muted thread, a repeated
  `once()`, the loser of a race. `inbox.import()` does not count either.
- Each owner and tenant counts apart, per category. The limiter key is
  `inbox:<type>:<id>:<tenant>:<category>`, or a SHA-256 of it when it is
  long or a part holds a colon.
- The item keeps the flag of its **latest** delivery. A replacement or a
  collapse under the limit clears it. A snooze that ends clears it too (a
  wake is not counted).
- A `.quiet()` send arrives the same way, throttled or not: it is announced
  quietly, so other open tabs keep their counts right.

### Details and limits

- A send is counted after the write, once it is committed:
  - Outside a transaction of yours: after the inbox's own transaction
    commits.
  - Inside yours (`.useTransaction()`): when your transaction commits,
    through an `after('commit')` hook. `trx.commit()` waits for it, at most
    the limiter's 2 seconds. A send whose transaction rolls back is never
    counted. The flag is then written after your commit, so the row that
    `store()` returned reads `throttled: false` until then.
  - Inside a **nested** transaction (a savepoint): it is counted and
    flagged in that transaction, when the send is stored. A rollback of the
    outer transaction afterwards still counts. Pass the outer transaction
    to avoid that.
- A row that moves to the top under a new id between your commit and that
  flag write (a re-send of its key, a collapse) keeps `throttled: false`.
  The new delivery is counted, and flagged, on its own.
- On SQLite, whose pool has one connection, prefer redis or memory for
  sends inside a **nested** transaction of yours. The database store would
  wait for that connection.
- A limiter that fails (its store is down), or takes more than 2 seconds to
  answer, never loses a notification. The notification is stored and
  announced as not throttled, and the failure is logged once until the
  limiter counts again. After a failure the limiter is left alone for 30
  seconds: those sends are not throttled and do not wait. Then it is asked
  again.

## Snooze an item

A user snoozes an item until a time. The item leaves the inbox lists (All,
Unread, the tabs) and every count at once. It shows in the **Snoozed** list
(`?filter=snoozed`) until then.

When its time comes, it **comes back as a new notification**: on top of the
list, unread and unseen, under a **new id**. The realtime `arrived` event
carries `replaces: <old id>`. A link with the old id still opens it through
`GET /:id/open` while the old id is among the item's last 20 ids and the
item is among the user's 200 newest. Otherwise it answers 404.

<!-- mirror: tests/types/readme/snoozing.ts -->

```ts
import inbox from 'adonis-inertia-notifications/services/main'

const target = await inbox.targetFor(ctx)
if (target) {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
  await inbox.snooze(target, [id], tomorrow) // the ids that changed
  await inbox.unsnooze(target, [id]) // back in its place now, as it was
}
```

### No scheduler needed

Every read of the inbox first brings back the user's own snoozes that ended,
at most 20 per read (the next read takes the rest). A read is any of these:
the list and counts routes, `GET /:id`, `GET /:id/open`, the shared prop,
`inbox.page()`, `inbox.counts()`.

The counts carry `wakeAt`, the earliest snooze of the inbox (including one
that ended and still waits). An open tab reads again at that time by
itself, so the item shows up on time with no page visit. Without an open
tab, the item comes back on the user's next request.

Writes never wake: the answer of a POST reads the counts as they are.

### Optional cron

`node ace inbox:unsnooze` brings back the ended snoozes of every user, 200
at a time, and announces each one on realtime. Then a user with no tab
reading at that moment (on another device, say) sees the count and the item
on time. It sends nothing on mail or the other channels. Schedule it every
minute with your scheduler of choice.

Each item comes back once, however many reads, tabs or commands race for it.

### What a snooze does

- An archived item cannot be snoozed: it is left out of the ids.
- An item that is archived and snoozed shows in Archived only. Unarchiving
  it keeps the snooze.
- Snoozing a snoozed item sets the new time.
- `unsnooze` ends a snooze at once and leaves the item where it was, read
  or not.
- "Mark all" and "archive all" leave snoozed items alone.

### Routes

| Route                | Body                                     |
| -------------------- | ---------------------------------------- |
| `POST /:id/snooze`   | `{ until }`                              |
| `POST /:id/unsnooze` |                                          |
| `POST /batch`        | `{ action: 'snooze', ids, until }`       |
| `POST /batch`        | `{ action: 'unsnooze', ids }`            |
| `GET /?filter=snoozed` |                                        |

`until` is an ISO 8601 time with its zone (`Z` or `±HH:MM`). A time without
a zone is refused with a 422. See [Routes](./reference.md#routes) for all routes.

### Details and limits

- `until` is cut to the second and must be in the future. The route allows
  60 seconds of clock skew. `inbox.snooze()` throws a `RangeError` for an
  older time.
- `until` is at most **366 days** ahead. Past that the route answers 422 and
  `inbox.snooze()` throws a `RangeError`.
- To turn snoozing off, set `actions: { snooze: false }` in
  `config/inbox.ts`. The snooze routes then answer 404, the controls are
  hidden (`snooze` and `unsnooze` leave `allowedActions`), and
  `?filter=snoozed` lists All. Snoozes already made still end on time.

## Mute a thread

A user mutes a thread, which is the `group()` of an item. Later
notifications of that group are **not stored** for them.

A mute belongs to the user **in one tenant**. Muting `issue:42` in one
tenant leaves it unmuted in another, as every inbox read is per tenant.

<!-- mirror: tests/types/readme/muting.ts -->

```ts
await inbox.mute(target, 'issue:42')
await inbox.isMuted(target, 'issue:42') // true
await inbox.mutedGroups(target, ['issue:42', 'issue:43']) // Set { 'issue:42' }
await inbox.mutes(target) // [{ group: 'issue:42', mutedAt: '2026-12-02T10:00:00.000Z' }]
await inbox.unmute(target, 'issue:42')
```

**What is skipped.** Every new send of the group for that user and tenant,
collapsing sends included. Nothing is remembered of a skipped send: a later
`once()` with the same key still goes through once the thread is unmuted.

**What is not skipped:**

- The items the user already has stay. They are marked `muted` on the wire,
  and the list shows "Thread muted".
- A message marked `.mention()` (someone wrote to the user) goes through a
  muted thread.
- A notification class with Facteur's `critical` option goes through. It is
  read by `.from(this)`, or by `withInboxRules()`.
- `inbox.import()` ignores mutes.
- A send without a group is never muted.

**Other channels.** The `inbox` channel always respects a mute. Mail, push
and the rest only do with
[`withInboxRules()`](#apply-the-rules-to-every-channel-withinboxrules) on
the notification class.

**Listing.** `inbox.mutes(target)` lists the groups the target muted in its
tenant, newest first, at most 500, as stored. Each entry is
`{ group, mutedAt }`, with `mutedAt` as ISO 8601. Use it for a "muted
threads" screen. That screen needs no item of the group: the items may have
been deleted or pruned, and a mute stays until it is undone.

### A muted-threads screen in the browser

`useNotifications()` gives `mutes()` and `unmuteGroup(group)`. Neither
needs an item of the thread loaded.

- `mutes()` resolves with the `InboxMuteEntry[]` (`{ group, mutedAt }`).
  It rejects when the list cannot be read: a 404 with muting off, or an
  `InboxAbortedError` when the store let go of it (a destroy, or another
  user signed in meanwhile).
- `unmuteGroup(group)` ends a mute. Every loaded item of the thread shows
  unmuted at once, in every list, as `unmute(item)` does. A failure puts it
  back and sets `actionError`.

<!-- react -->

**React**

```tsx
import { useEffect, useState } from 'react'
import { useNotifications, type InboxMuteEntry } from 'adonis-inertia-notifications/react'

export function MutedThreads() {
  const { mutes, unmuteGroup } = useNotifications()
  const [entries, setEntries] = useState<InboxMuteEntry[]>([])

  useEffect(() => {
    mutes().then(setEntries, () => setEntries([]))
  }, [mutes])

  return (
    <ul>
      {entries.map((entry) => (
        <li key={entry.group}>
          {entry.group}
          <button
            onClick={async () => {
              await unmuteGroup(entry.group)
              setEntries((all) => all.filter((e) => e.group !== entry.group))
            }}
          >
            Unmute
          </button>
        </li>
      ))}
    </ul>
  )
}
```

<!-- vue -->

**Vue**

```vue
<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useNotifications, type InboxMuteEntry } from 'adonis-inertia-notifications/vue'

const { mutes, unmuteGroup } = useNotifications()
const entries = ref<InboxMuteEntry[]>([])

onMounted(() => {
  mutes().then((list) => (entries.value = list), () => (entries.value = []))
})

async function unmute(group: string) {
  await unmuteGroup(group)
  entries.value = entries.value.filter((e) => e.group !== group)
}
</script>

<template>
  <ul>
    <li v-for="entry in entries" :key="entry.group">
      {{ entry.group }}
      <button @click="unmute(entry.group)">Unmute</button>
    </li>
  </ul>
</template>
```

<!-- /framework -->

Without a framework layer, `client.inbox!.mutes()` reads the same list; the
`inbox` exists with the `inbox()` part.
`InboxAbortedError` is exported from `./client`, `./react` and `./vue`.

### Routes

| Route                | What it does                                                         |
| -------------------- | -------------------------------------------------------------------- |
| `POST /:id/mute`     | mutes the thread of that item                                        |
| `POST /:id/unmute`   | unmutes the thread of that item                                      |
| `GET /mutes`         | lists the user's mutes in the tenant: `{ mutes, counts }` (`MutesResponse`) |
| `DELETE /mutes`      | body `{ group }`: ends one mute without an item of the group         |

- `POST /:id/mute` and `POST /:id/unmute` answer 404 for an item without a
  group, or with a group over 255 characters. Otherwise they answer
  `{ change: { action: 'mute', ids: [], group }, counts }`. The realtime
  `changed` event carries the same change to the user's other tabs.
- `DELETE /mutes` is idempotent. It answers 422 for a missing, empty or
  over-255-character group. It is answered and announced like
  `POST /:id/unmute`.
- In the browser, a mute, an unmute or an `unmuteGroup()` whose request
  timed out, but that the re-read shows saved, is relayed to the other tabs
  (`BroadcastChannel`) as its answer would have been.

### Details and limits

- A group is at most 255 characters. `mute()`, `unmute()` and
  `InboxMessage.group()` throw `E_INBOX_FIELD_TOO_LONG` above that.
- Muting twice is the same as muting once.
- There is no batch mute.
- To turn muting off, set `actions: { mute: false }`. The mute routes then
  answer 404, the controls are hidden, and the stored mutes stop applying:
  sends are stored again and items show as not muted. The rows of
  `inbox_mutes` stay, and come back into force when muting is turned on.

## Apply the rules to every channel (`withInboxRules()`)

Facteur has no global hook before a send, so the inbox can only skip its own
channel. To also skip the notification's other channels (mail, push...),
extend the class with `withInboxRules()`, exported from the package root.
It skips them for a muted thread, a once key already sent, or a key held by
a `once()` item.

<!-- mirror: tests/types/readme/reply_posted.ts -->

```ts
import { Notification } from '@facteurjs/adonisjs/types'
import { InboxMessage, withInboxRules } from 'adonis-inertia-notifications'

export default class ReplyPosted extends withInboxRules(Notification<User, { issue: Issue }>) {
  asInboxMessage() {
    return InboxMessage.make('New reply on #{number}', { number: this.params.issue.number })
      .from(this)
      .group(`issue:${this.params.issue.id}`)
  }
  // asMailMessage() { ... }: skipped too while the thread is muted
}
```

Its `shouldSend()` builds the inbox message once (the `inbox` channel reuses
it) and asks the inbox whether it would store it
(`inbox.wouldStore(target, message)`). `false` skips the send on every
channel.

It also applies the rules of other pages:

- With [preferences](./preferences-and-pause.md) configured, it skips, one
  by one, the channels the recipient switched off for the notification's
  category.
- With [digests](./digests-and-hours.md) configured, it **holds** the mail
  of a digest category, of a paused user, and outside the user's
  notification hours. It keeps a mail or a push waiting for
  `unlessReadWithin` (see [Digests and hours](./digests-and-hours.md)).
  `withInboxRules(Base, { hold: false })` opts a class out of holding and
  waiting; the other rules stay. A send that names its own mail target
  (`.via({ mail: { to } })`) mails at once.

### Details and limits

- It is a check **before** the write. Two sends of the same once key racing
  can both pass it: the inbox keeps only one, but the other channels may
  send twice.
- A class that defines `shouldSend()` itself must call
  `super.shouldSend()`. Its own `false` wins before anything is built.
- The inbox it checks is the notifiable's own
  (`notificationTargets().inbox`) in the send's tenant. Facteur calls
  `shouldSend()` before it resolves the channels, so a target given only
  through `.via({ inbox: {...} })` is not seen. Such a send goes out on
  every channel, and only the inbox channel skips.
- A notifiable without an inbox target, or a class without
  `asInboxMessage()`, is sent as usual by these rules. The
  [preferences](./preferences-and-pause.md) still apply to it.
- It **fails open**. If the check throws (the database is down, the builder
  throws), the error is logged through the app's logger and the send goes
  on, on every channel. The inbox channel then fails on its own. Losing a
  critical notification is worse than one mail too many in a muted thread.
  The log names the notification class and the recipient (`notification`,
  `target`). A builder that returns something other than an `InboxMessage`
  is logged as such.
- A class with Facteur's `critical` option goes through a muted thread,
  whether or not its `asInboxMessage()` calls `.from(this)`. So does a
  category that the config marks `locked`, whichever way the class names
  it.
- A `deliverBy.<channel>.if` must be **synchronous**. Facteur calls it
  without awaiting it, so a Promise counts as "send": the channel always
  goes, and is held like any other. A rejected Promise is an unhandled
  rejection. Read what `if` needs before the send and pass it in the
  params.

## Import existing notifications

`inbox.import()` stores a notification that was sent before the inbox
existed, as it happened:

- dated `sentAt`;
- seen;
- read at `readAt`, or unread without one;
- not announced, not throttled, not muted;
- never collapsed (a `collapse()` message is stored as a plain item);
- in the target's tenant.

This loop reads Facteur's own `notifications` table (the `database`
channel: `id`, `notifiable_id`, `tenant_id`, `type`, `content`, `read_at`,
`created_at`...) and maps its `content` to a message:

<!-- mirror: tests/types/readme/import_loop.ts -->

```ts
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import inbox from 'adonis-inertia-notifications/services/main'
import { InboxMessage } from 'adonis-inertia-notifications'
import type { InboxImportRow, NotifiableRef } from 'adonis-inertia-notifications'

let after = 0
for (;;) {
  const rows = await db.from('notifications').where('id', '>', after).orderBy('id').limit(500)
  if (rows.length === 0) break
  after = rows[rows.length - 1].id

  // importMany() takes one target: group the page by recipient and tenant.
  const byOwner = new Map<string, { target: NotifiableRef; rows: InboxImportRow[] }>()
  for (const row of rows) {
    let content
    try {
      content = typeof row.content === 'string' ? JSON.parse(row.content) : row.content
    } catch (error) {
      // Malformed legacy JSON: log it and go on with the next row.
      logger.warn({ err: error, id: row.id }, 'notification with unreadable content, not imported')
      continue
    }
    if (!content?.title) {
      logger.warn({ id: row.id }, 'notification without a title, not imported')
      continue
    }
    const target = { type: 'users', id: String(row.notifiable_id), tenantId: row.tenant_id ?? null }
    const owner = `${target.id}|${target.tenantId ?? ''}`
    if (!byOwner.has(owner)) byOwner.set(owner, { target, rows: [] })
    byOwner.get(owner)!.rows.push({
      // Your mapping: whatever your toDatabase() stored.
      message: InboxMessage.make(content.title)
        .body(content.body ?? '')
        .type(row.type),
      sourceId: `facteur:${row.id}`,
      sentAt: new Date(row.created_at),
      readAt: row.read_at ? new Date(row.read_at) : null,
    })
  }
  for (const { target, rows: page } of byOwner.values()) {
    try {
      await inbox.importMany(target, page)
    } catch {
      // importMany() checks every row first, so one bad legacy row (a
      // created_at in the future, a read_at before 1970, a type over 255
      // characters) refuses the whole group: import its rows one by one,
      // log the bad ones and go on. Rows already stored are skipped.
      for (const { message, ...source } of page) {
        try {
          await inbox.import(target, message, source)
        } catch (error) {
          logger.warn({ err: error, sourceId: source.sourceId }, 'notification not imported')
        }
      }
    }
  }
}
```

| Method                           | Returns                                           |
| -------------------------------- | ------------------------------------------------- |
| `import(target, message, source)` | the row it stored, or `null` when it skipped it  |
| `importMany(target, rows)`       | how many rows it stored (0 on a re-run)           |

Both check every row first: the type, the field widths and the dates.
`sentAt` and `readAt` must be after 1970 and not in the future. Both use the
messages' transaction (`useTransaction()`) when they have one; for
`importMany()` it is the same transaction for all rows.

### Running it again is safe

- `sourceId` identifies the notification within a source, for that
  recipient. A second import of the same source for the same recipient is
  skipped, and the row stays as the user left it (read, archived,
  completed...).
- Prefix `sourceId` (`facteur:`) when you import from more than one source.
- A broadcast copied to each user may share one `sourceId`, because the id
  also depends on the recipient.
- A `key()` or `once()` the target already has is not imported, and the row
  that holds it is left alone.
- An imported `key()` row is replaced by a later `key()` send, and an
  imported `once()` row holds its key, as if they had been sent.

### Details and limits

- The item's id is derived from the recipient, its tenant, `sourceId` and
  `sentAt`: a UUID v7 of `sentAt` whose random part is a SHA-256 of the
  other three. The list sorts imports by their original date.
- An id held by another recipient's row (written by other means) throws
  `E_INBOX_IMPORT_ID_TAKEN` instead of being skipped.
- Open tabs are not told. But the inbox's revision (the shared prop's
  `revision`) moves, so they reload the list in the background on their
  next Inertia request.
- `prune()` treats imported items like any other: an item read (or
  archived) more than `pruneAfterDays` ago goes on its next run. So import
  old read notifications only if you want them gone soon. Unread ones stay.

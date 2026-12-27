---
title: Replace, collapse and throttle
description: Replace an item, send it only once, turn a burst into one item, limit a category, and apply the rules to every channel.
---

# Replace, collapse and throttle

These tools decide what happens to an item after the first send: whether a
later send replaces it, is skipped, joins it, or arrives quietly. Use them when one event can send the
same notification many times, or when users get too many notifications.

| I want to…                                        | Use                                             |
| ------------------------------------------------- | ----------------------------------------------- |
| replace an item with a newer version of it        | [`key()`](#replace-an-item-key)                 |
| send a notification only once per recipient       | [`once()`](#send-once-once)                     |
| turn a burst of sends into one item               | [`collapse()`](#collapse-a-burst-collapse)      |
| limit how many items of a category pop up         | [`throttle`](#throttle-a-category-throttle)     |
| hide an item until later                          | [snooze](../people/pause-snooze-mute.md#snooze-an-item)                       |
| stop the notifications of one thread              | [mute](../people/pause-snooze-mute.md#mute-a-thread)                          |
| apply these rules to mail, push and the rest too  | [`withInboxRules()`](#apply-the-rules-to-every-channel-withinboxrules) |
| bring notifications sent before the inbox existed | [`inbox.import()`](./import.md) |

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
  `GET /:id/open`, within limits (see [Routes](../reference/routes.md)).

A `.quiet()` replacement arrives quietly: it is counted, but no toast pops.

To change an item **in place** (a progress, a status) and keep its id, its
position and its read/seen state, do not send it again with the key. Use
`inbox.update(target, key, message)` (see the [inbox manager](../reference/inbox-manager.md#keyed-and-actionable-items)).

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

### Limits of `key()` and `once()`

- Two first sends of the same key or once key can race. Only one item is
  stored: the unique index (owner, tenant, key) decides, and the loser
  stores nothing.
- On MySQL, two sends of the same key to the same recipient, both inside
  transactions of yours, can deadlock. Retry your transaction (see
  [Deadlocks with `.key()` on MySQL](./messages.md#deadlocks-with-key-on-mysql)).
- A row whose key state is empty (its `collapsed` column is null) counts as
  keyed: a `key()` send of the same string replaces it, and a `once()` send
  is skipped by it.

### `once()` and a switched-off inbox

With [preferences](../people/preferences.md), a user can switch the inbox off
for a category. A send of that category is then not listed as new in their
inbox. But when the class uses
[`withInboxRules()`](#apply-the-rules-to-every-channel-withinboxrules) and has another channel (an `as<Channel>Message()`
other than `asInboxMessage()`), the `once()` key is used up anyway, so
that the same send is skipped on every channel next time:

- A hidden row holds the key. It is stored read, archived and quiet, and
  it shows in the Archived list. With `key()`, an existing keyed row keeps
  its content and only records the once key.
- That row is a row like any other. `inbox:prune` deletes it
  `pruneAfterDays` after the send, and so does deleting it from the
  archive. Either way the key is freed: the same `once()` send then goes
  out again on the other channels.
- A user who unarchives it gets, in their list, the item they had opted
  out of.
- An inbox-only class, a class without the mixin, or an inbox the mixin
  did not decide for (a `.via()` inbox of another owner) stores nothing:
  no other channel asks for the key. So an opt-in broadcast with `once()`
  leaves no archived item with the users who never opted in.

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
[Translate stored titles and bodies on the server](../interface/texts.md#translate-stored-titles-and-bodies-on-the-server).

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

### Limits of `collapse()`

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

### How sends are counted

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

- With [preferences](../people/preferences.md) configured, it skips, one
  by one, the channels the recipient switched off for the notification's
  category.
- With [digests](../people/digests.md) configured, it **holds** the mail
  of a digest category, of a paused user, and outside the user's
  notification hours. It keeps a mail or a push waiting for
  `unlessReadWithin` (see [Mail only if unread](../people/held-mail.md)).
  `withInboxRules(Base, { hold: false })` opts a class out of holding and
  waiting; the other rules stay. A send that names its own mail target
  (`.via({ mail: { to } })`) mails at once.

### Limits of `withInboxRules()`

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
  [preferences](../people/preferences.md) still apply to it.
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

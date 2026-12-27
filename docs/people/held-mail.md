---
title: Mail only if unread
description: Send mail or push only when the notification is still unread, and manage the mail that waits.
---

# Mail only if unread, and held mail

Send the mail or the push of a notification only if the user has not read it
in the app, and manage what waits. It needs a `digests` block in
`config/inbox.ts` and the sender (see [Digests](./digests.md#turn-on-digests)).

## Send mail or push only if unread: `unlessReadWithin`

A notification can send its mail, its push, or both, only if the user has
not read it in the app within some minutes:

<!-- mirror: tests/types/readme/unless_read.ts -->

```ts
// app/notifications/comment_posted.ts
import { Notification } from '@facteurjs/adonisjs/types'
import { InboxMessage, withInboxRules } from 'adonis-inertia-notifications'

export default class CommentPosted extends withInboxRules(
  Notification<User, { issueId: number; author: string }>
) {
  static options = {
    name: 'comment-posted',
    category: 'comments',
    deliverBy: { inbox: true, mail: true },
  }

  asInboxMessage() {
    return InboxMessage.make('{author} commented', { author: this.params.author })
      .from(this)
      .url(`/issues/${this.params.issueId}`)
      .push()
      .unlessReadWithin(30, ['mail', 'push']) // mail and push only if still unread in 30 minutes
  }
  // asMailMessage() { ... }: built when the wait ends, if the comment is still unread
}

// config/inbox.ts, in digests: the classes a wait sends again, by options.name
// redeliver: { 'comment-posted': () => import('#notifications/comment_posted') },
```

`unlessReadWithin(minutes, channels)`:

- `minutes`: 1 to 10 080 (a week).
- `channels`: Facteur channel names, plus `'push'` for the message's web
  push. `'inbox'` is refused.
- A second call replaces the first.
- It needs `digests` configured and the scheduled sender: the waits end
  when `inbox:digests:send` runs.

### How each channel waits

**Mail** (any Facteur channel of the class). The inbox stores the
notification at once, and the mail is held. When the wait ends and the item
is still unread, **your class is sent again** through that channel alone.
So the mail is yours, built at that moment. The inbox does not store it
twice. For this:

- the class must be listed in `digests.redeliver` under its `options.name`;
- its params must survive JSON: no `Date`, `Map`, class instance or
  `undefined` in an object;
- the entry must load **that very class**. A subclass inherits
  `options.name`, so give a subclass a name and an entry of its own;
- keep a class listed until its waits are over. A name gone from the
  registry is forgotten, with one error log.

**A category the user gets in a digest.** The mail goes into the digest
instead, marked "unless read". The first digest after the wait leaves it out
if the user read it meanwhile.

**Push.** The push is held, for a device the person has (no device, nothing
waits). It is delivered when the wait ends if the row is still unread, not
archived, not snoozed, its category's push is still on, and its thread is
not muted (a mention passes a mute). A push due while the person is paused
or outside their hours is dropped, as a quiet arrival's push is. A held push
is sent by the sender's process, **not through your `push.dispatch`**: its
tracing, rate limits or queue do not apply. A send that failed after it
reached some devices may reach them again.

### When the wait ends

- Reading the item (in the app, by any read) cancels the mail and the push.
- Seeing it in the list, archiving it or snoozing it is not reading. The
  mail still goes. An archived row, or one still snoozed, is not pushed.
- A notification removed since sends nothing.
- A notification replaced by a later send of its `key()` (or collapsed into
  the same row) sends nothing for the first send only when a later send's
  own mail is still waiting on the same channel. That later mail goes at its
  own time, whatever was sent after it. A waiting push follows the same
  rule: a later store that pushed nothing (quiet, over the throttle, during
  a pause) lets it go.
- A category or channel switched off since, or a thread muted since, leaves
  it out.
- A pause or the hours at that moment move the mail to their end.
- If your class's `shouldSend()` answers `false` when it is sent again
  (before or after it calls `super.shouldSend()`), the mail is dropped
  quietly.
- An `afterSend()` in your class must call `super.afterSend()`. Without it,
  a send again that ran no channel is taken for such a refusal and dropped
  too.
- A failure is tried again 1, 2, 4… minutes later, at most 60 minutes
  apart.

### When the mail goes at once instead

In these cases the mail is sent at once, with a warning in the log (the
class, the channel and the owner; never the params):

- no `digests` configured;
- a locked category, or `critical`;
- a class with `{ hold: false }`;
- a class not in `digests.redeliver`, or listed under its name with another
  class;
- params that JSON would change;
- a send whose inbox target comes only from `.via()`.

Some cases can send two mails. See
[`unlessReadWithin` limits](#unlessreadwithin-limits).

## `unlessReadWithin` limits

- A class **without** `withInboxRules()` that sends the same `key()` while a
  mail waits mails at once, and the waiting mail still goes: two mails.
- A later send of the same `key()` takes over only on evidence: its own
  mail waiting on that channel. These cases leave the first mail waiting,
  and it still goes if the item is unread (two mails rather than none):
  - a later send that mailed **at once** (a locked category, `critical`,
    `{ hold: false }`, a wait it could not keep);
  - a later send whose own held mail **already went** (a shorter wait, or
    hours that opened before the first mail was due): no evidence is left;
  - a later send that mailed nothing (`.via()` without the mail, Facteur's
    own preferences turning it off).
- A push works the same way. When a later send of the row pushed at once,
  the earlier waiting push still goes if the item is unread. Both carry the
  item's tag, so on the device the second replaces the first.
- A row stored and then removed or retracted within the same instant as its
  send (the milliseconds before the hold checks it a second time) can still
  have its `unlessReadWithin` mail sent.

## Manage held items from your code

```ts
const run = await inbox.digests.sendDue() // { owners, sent, left, failed, moved }
await inbox.digests.forgetOwner(target) // number of items forgotten
await inbox.digests.held(target) // what waits, oldest first
```

| Method or event | What it does |
| --- | --- |
| `inbox.digests.sendDue()` | Sends what is due. See [Run the sender every minute](./digests.md#run-the-sender-every-minute). |
| `inbox.digests.forgetOwner(target)` | Forgets the person's held items in every tenant. Answers the number forgotten. Call it when you delete an account, with `inbox.push.forgetOwner()` for their devices. `notifiableOf` answering `null` does the same at the next send. |
| `inbox.digests.forgetOwnerIn({ type, id, tenantId })` | Forgets the person's held items in that tenant only. Call it when a person leaves a team, so that team's digest does not reach them. |
| `inbox.digests.held(target)` | Lists what waits for the target in its tenant (`InboxHeldItem`: `kind`, `channel`, `category`, `digestAt`, `sendAt`, `data`…), oldest first, all of it. There is no limit: a busy owner on a weekly digest has many. |
| `inbox.digests.reschedule(target, { timezoneChanged: true })` | Moves the held mail to a new zone. See [Time zones](./notification-hours.md#time-zones). |
| `inbox:digest_sent` event | `{ target, count, channels }`, emitted and awaited after each digest that went out. A listener that throws is logged. |

`data` in a held item is what the send is rebuilt from: the stored
notification, a waiting mail's notification **params** (a reset token, an
internal id…) or a waiting push's job. Never send it to the browser as it
is.

## Guarantees and their costs

- **At least once.** A sender claims the due items with a token and a lease,
  sends, then deletes them. A crash between the send and the delete sends
  that digest again after the lease (10 minutes): a rare duplicate. So does
  a hold whose write committed but whose answer was lost: that mail goes at
  once and again in the digest.
- **Failures back off.** A digest whose send failed is tried again 1, 2, 4…
  minutes later, at most 60 minutes apart, logged with identifiers only.
- **A digest that ran no channel is kept** and retried the same way, with a
  warning that names the likely causes:
  - the notifiable has no target for the channel (no
    `notificationTargets().mail`);
  - your subclass's `deliverBy` lacks the channel (the boot refuses a
    digest channel without a `deliverBy` entry);
  - Facteur's own preferences turned it off.

  `inbox:prune` ends it. An owner whose digest keeps going through no
  channel is warned on the first try, then once a day of tries.
- **A deadlock in your transaction reaches you.** On MySQL, a deadlock met
  while holding a channel or marking the held items inside your
  transaction is not swallowed. The channel fails and your send hears it
  (MySQL rolled your whole transaction back).
- **Concurrent senders are safe and add throughput.** Two at once never send
  one digest twice. One call sends batch after batch: `batch` owners each,
  up to ten batches. That is 1000 owners by default, or 60 000 an hour at
  one call a minute. A second sender takes the next owners. A call can run
  for minutes: give a workflow step a timeout to match.

## Linking a held item to its inbox row

A held item finds its row again when the row moved (a `key()` replacement,
a collapse, a wake from a snooze). Three rare limits:

- A Facteur retry that arrives after the collapse window it opened was
  closed opens a second row.
- A key retracted and sent again 21 times or more links the old item to the
  new row, which shows the newest content.
- A send with neither `key()` nor `group()`, whose row woke from a snooze
  and is no longer among the owner's 200 newest rows, is not found. It is
  left out and its mail dropped.

## Storage and privacy

- A held item stores the notification as the inbox stores it (its title,
  body, values, actor, links), its category, key and group. For an
  `unlessReadWithin` mail it also stores the notification's name and
  params.
- A held item lives until it is sent or left out, or until `inbox:prune`
  deletes it: `pruneAfterDays` after its send time, or once its failed
  tries add up to that many days. See [Prune old rows](../reference/commands-and-errors.md#prune-old-rows).
- The logs carry identifiers only (owner, item id, channel, error name and
  code), never an address, a subject, a body or params.

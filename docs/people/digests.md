---
title: Digests
description: Send the mail of a category in one hourly, daily or weekly email, with a sender that runs every minute.
---

# Digests

A digest sends the mails of a category together, in one email every hour, day
or week, as each user chooses. It is one of three features that let a
notification's mail (or push) wait and go out later:
**digests**, **notification hours** and **`unlessReadWithin`**. They share
one mechanism. The package keeps the waiting message in a table of its own,
`inbox_digest_items`, and a sender that your app runs **every minute** sends
it when it is due. The package runs no timer of its own: nothing waits and
nothing is sent until something calls the sender.

| Feature | What it does | What holds the mail |
| --- | --- | --- |
| Digests | A user gets the mail of a category at once, or in one email every hour, day or week. | The user's frequency for the category. |
| Notification hours | A user sets the hours they accept notifications in. Outside them, notifications arrive quietly and mail waits. | The end of the quiet time. |
| `unlessReadWithin` | Mail or push goes only if the user has not read the notification in the app within some minutes. | The wait, then the read state. |

The sender is the `node ace inbox:digests:send` command, run once a minute
by cron or by your scheduler (see
[Run the sender every minute](#run-the-sender-every-minute)).

All three need Luxon and [preferences](./preferences.md). Holding mail also
needs the `inbox_digest_items` migration and a `digests` block in `config/inbox.ts`, also for notification hours and
`unlessReadWithin`. This page sets it all up. The other two features have
pages of their own: [Notification hours](./notification-hours.md) and
[Mail only if unread](./held-mail.md).

## Turn on digests

A user chooses, per category, to get its emails **at once** or **in one
digest** every hour, day or week, in their own time zone. The mails of a
digest category are kept in the package's table and sent together, as one
email that lists them, when the digest is due.

Digests are optional. An app without `digests` reads nothing more on a
send, and its preferences answer has no `frequencies` key.

1. Install Luxon. It does the time math of digests and notification hours.
   It is an optional peer dependency, and an app with Lucid usually has it
   already. Without it the boot fails and says what to install.

   ```sh
   npm install luxon
   ```

2. Run the `inbox_digest_items` migration. `node ace configure
   adonis-inertia-notifications` creates it. Running `configure` again adds
   it to an app that does not have it.

3. Configure [preferences](./preferences.md). Digests need them:
   the frequency is a column of that table, and `digests` without
   preferences fails at boot. Mark the categories that may come in a digest
   with `digest: true`, and add a `digests` block:

<!-- mirror: tests/types/readme/digests_config.ts -->

```ts
// config/inbox.ts
import { defineConfig } from 'adonis-inertia-notifications'
import env from '#start/env' // APP_URL: Env.schema.string({ format: 'url', tld: false })

// The model is imported when a hook runs, not at the top: this config is
// read during the boot, and a model's imports must not hold it up.
async function userOf(owner: { id: string }) {
  const { default: User } = await import('#models/user')
  return User.find(owner.id)
}

export default defineConfig({
  categories: {
    comments: { label: 'Comments', digest: true }, // the user picks how often its mail comes
    billing: { label: 'Billing', digest: true },
    account: { label: 'Account and security', locked: true }, // never held
  },
  // Digests need the preferences table: the frequency is one of its columns.
  preferences: {
    channels: { inbox: { label: 'In the app' }, mail: { label: 'Email' } },
  },
  // Each user may turn on hours they accept notifications in (07:00-22:00 to start).
  notificationHours: { days: { saturday: [], sunday: [] } },
  digests: {
    url: env.get('APP_URL'), // the absolute base of the links in a digest
    // Who Facteur sends an owner's digest to; null forgets their held mail.
    notifiableOf: userOf,
    inboxUrl: '/notifications',
    preferencesUrl: '/settings/notifications',
    // time: '08:00', weekday: 'monday', timezone: 'UTC', channels: ['mail'],
  },
  // Optional: each person's zone and language, from your own users table.
  timezoneOf: (owner) => userOf(owner).then((user) => user?.timezone),
  localeOf: (owner) => userOf(owner).then((user) => user?.locale),
})
```

4. Extend the classes that send mail with
   [`withInboxRules()`](../sending/repeats.md#apply-the-rules-to-every-channel-withinboxrules). Only these classes are held.
   A class without it mails at once, whatever the user chose. See
   [What is held](#what-is-held-and-what-is-mailed-at-once) for the full
   list of conditions.

<!-- mirror: tests/types/readme/invoice_paid.ts -->

```ts
// app/notifications/invoice_paid.ts
import { Notification } from '@facteurjs/adonisjs/types'
import { MailMessage } from '@facteurjs/adonisjs/channels/mail'
import { InboxMessage, withInboxRules } from 'adonis-inertia-notifications'
import type User from '#models/user'

export default class InvoicePaid extends withInboxRules(Notification<User, { number: string }>) {
  static options = {
    name: 'InvoicePaid',
    category: 'billing', // a `digest: true` category
    deliverBy: { inbox: true, mail: true },
  }

  asInboxMessage() {
    return InboxMessage.make('Invoice {number} paid', { number: this.params.number }).from(this)
  }

  asMailMessage() {
    return MailMessage.create()
      .subject(`Invoice ${this.params.number} paid`)
      .text('Thank you for your payment.')
  }
}

// app/models/user.ts, in the User class (composed with withInbox()):
// notificationTargets() {
//   return { inbox: { notifiableId: String(this.id) }, mail: { email: this.email } }
// }
```

5. Run the sender every minute. See
   [Run the sender every minute](#run-the-sender-every-minute).

6. `<NotificationPreferences>` shows a **Frequency** column with the
   frequencies offered. See
   [The frequency menus](./preferences-screen.md#the-frequency-menus).

### The `digests` options

| Option | Default | What it does |
| --- | --- | --- |
| `url` | required | The absolute `http(s)` base of the digest's links (items, buttons). |
| `notifiableOf` | required | `(owner) => notifiable \| null`. The notifiable that Facteur sends the owner's digest to (your user model). See below. |
| `channels` | `['mail']` | The preference channels (keys of `preferences.channels`) whose messages can wait. Never a channel that covers the inbox or web push. |
| `frequencies` | `['hourly', 'daily', 'weekly']` | The frequencies offered besides "Instantly". |
| `time` | `'08:00'` | When the daily and weekly digests go out, `HH:MM` in the person's zone. |
| `weekday` | `'monday'` | The day of the weekly digest. |
| `timezone` | `'UTC'` | The zone of a person who has none (see [Time zones](./notification-hours.md#time-zones)). |
| `inboxUrl` | `null` | The inbox page that the digest's button opens: a path (joined to `url`) or a URL. It can be a function of the owner, for one page per tenant. `null` hides the button. |
| `preferencesUrl` | `null` | The preferences page that the footer links to. Same forms as `inboxUrl`. |
| `notification` | the package's class | `() => import(...)` of your subclass of `InboxDigestNotification`, for a mail with your layout. |
| `redeliver` | `{}` | The classes that `unlessReadWithin()` sends again, by their `options.name` (see [`unlessReadWithin`](./held-mail.md#send-mail-or-push-only-if-unread-unlessreadwithin)). |
| `lease` | `600` | Seconds a sender holds what it claimed. At least 60. |
| `batch` | `100` | Owners claimed at once. One call sends up to ten batches. |

What `notifiableOf` answers:

| Answer | Result |
| --- | --- |
| A notifiable (an object) | The digest is sent to it. |
| `null` (strictly) | The owner's held mail is forgotten (a deleted account). Logged at warn. |
| `undefined` or a non-object | A failure: the mail is kept, logged with the hook's name, and tried again. |
| The hook throws | A failure, as above. |

`digests: false`, or no `digests`, is off. At boot, `digest: true` is
refused on a locked category and on a category that offers none of
`digests.channels`.

### What the user gets

- One digest per owner, tenant and channel. An hourly digest goes at the
  next full hour. A daily one goes at `time` every day. A weekly one goes at
  `time` on `weekday`. All in the user's zone and language (`localeOf`).
- The digest lists the held notifications by category, in the config's
  order. Notifications without a category come last, as "Other". Newest
  first.
- Each entry shows its title, body, actors and time, as the inbox shows
  them at send time. A row updated by `key()` or collapsed since shows its
  current text, once.
- "Instantly" is the default. A frequency that the config does not offer
  reads as "Instantly".
- A user in three tenants with a daily digest gets three emails a day, each
  with that tenant's links.

## Run the sender every minute

Nothing is sent until something calls `inbox.digests.sendDue()`. You have
two ways to call it.

**A cron line** that runs the command:

```sh
* * * * * cd /path/to/app && TZ=UTC node ace inbox:digests:send
```

The command exits 0 also when some sends failed. Failed sends are tried
again 1, 2, 4… minutes later. A monitor reads the last line the command
prints: the run's counts as JSON, for example
`{"owners":1,"sent":0,"left":0,"failed":1,"moved":0}`. The `--limit` flag
sets the most owners sent in one run (by default, ten batches of
`digests.batch`). With `digests` off, the command says so and sends nothing.

**Your own scheduler** calls `inbox.digests.sendDue()` every minute. It is
the same work:

<!-- mirror: tests/types/readme/digests_job.ts -->

```ts
// A job your scheduler runs every minute: a scheduled durable workflow
// (one step), a queue's repeatable job, a timer in a worker process.
import logger from '@adonisjs/core/services/logger'
import inbox from 'adonis-inertia-notifications/services/main'

export async function sendDigests() {
  let run
  try {
    run = await inbox.digests.sendDue() // { owners, sent, left, failed, moved }
  } catch (error) {
    // Nothing could be sent (the database down, a table missing): say it in
    // the app's log, then fail the run as before, so the scheduler sees it.
    logger.error({ err: error }, 'digests failed')
    throw error
  }
  // Counts only, and only for a minute that did something.
  if (run.owners > 0 || run.moved > 0) logger.info(run, 'digests sent')
  return run
}
```

`sendDue()` answers `{ owners, sent, left, failed, moved }`:

| Count | Meaning |
| --- | --- |
| `owners` | Owners claimed. |
| `sent` | Digests sent, plus mails sent again and pushes delivered after a wait. |
| `left` | Items left out. |
| `failed` | Failed sends. They are tried again. |
| `moved` | Items moved to the end of a pause or to the start of the hours. |

Rules for the scheduler:

- One call sends up to ten batches and can take minutes. A timeout that your
  scheduler puts on the job must allow for that.
- You may skip a minute while the previous run still goes, or let two runs
  overlap. Two runs share the work and never send one digest twice.
- Keep the scheduler's past runs short-lived: there is one a minute.
- A `sendDue()` that throws sent nothing. The release of paused and quiet
  mail stops with it. Log it where someone will look, as in the example: a
  failed run every minute is easy to miss.
- Every process that holds or sends must run with the same `TZ`, ideally
  `TZ=UTC` (see [Time zones](./notification-hours.md#time-zones)).

## Use your own layout for the digest mail

The package's `InboxDigestNotification` sends a plain HTML and text email.
It is dark-mode aware and has no images except the actors' avatars. It
needs no Edge and no extra runtime dependency. Each entry shows its title,
its actors line as the inbox shows it ("Ana and 2 others"), its body and its
time.

The digest mail sets no sender. It goes out from the `from` of your
`config/mail.ts` (`defineConfig({ from: env.get('EMAIL_FROM'), … })`). If
your mail classes each set their own `from`, add one there, or the digest
has no From.

Its texts are translation keys of your `@adonisjs/i18n` messages, with
English fallbacks:

| Key | English fallback |
| --- | --- |
| `inbox.digest_subject` | "You have {count, plural, one {# new notification} other {# new notifications}}" |
| `inbox.digest_lead` | "{count} in {category}" |
| `inbox.digest_view_all` | "View all notifications" |
| `inbox.digest_manage` | "Manage your preferences" |
| `inbox.digest_footer` | "You receive this digest because of your notification preferences." |
| `inbox.digest_other` | "Other" |

For your own layout, subclass it and name it in `digests.notification`. The
boot checks that it has an `as<Channel>Message()` for each digest channel.

<!-- mirror: tests/types/readme/digest_mail.ts -->

```ts
// app/notifications/digest_notification.ts
import { InboxDigestNotification } from 'adonis-inertia-notifications'

export default class DigestNotification extends InboxDigestNotification {
  // this.digest: the owner, the locale, the zone, the subject, the sections
  // and their items, already translated, links absolute.
  renderMail() {
    const plain = super.renderMail() // the package's own text part
    return { subject: this.digest.subject, html: renderBrandedHtml(this.digest), text: plain.text }
  }
}

// config/inbox.ts, in digests:
// notification: () => import('#notifications/digest_notification'),
```

To build the mail yourself (an Edge view through Facteur's `MailMessage`),
replace `asMailMessage()` instead. A digest channel other than mail needs
its own `as<Channel>Message()` and `deliverBy` entry. The params
(`InboxDigest`) are plain JSON, so a queued send keeps them.

## What is held, and what is mailed at once

Only the mail (each channel of `digests.channels`) of a class with
`withInboxRules()` and an inbox message is held. It is held:

- for a **digest**, in a category that offers one (`digest: true`) and that
  the user set to hourly, daily or weekly;
- during a **[pause](./pause-snooze-mute.md#pause-notifications)** and **outside the user's
  [notification hours](./notification-hours.md#set-notification-hours)**, for **every** category
  (also no category, or one outside the preferences table). The mail waits
  for the end of the pause or the start of the hours, then for its digest if
  it has one.

Whatever held it, a held mail comes out as the package's **digest mail**:
one mail that lists what waited ("You have N new notifications"). It never
comes out as the class's own mail. Brand it through `digests.notification`.

A class is held only when it has all of these:

- the `withInboxRules()` mixin;
- a category with `digest: true` (in `static options` or on the message),
  for a digest;
- the inbox and the mail in `deliverBy`;
- an inbox message with `.from(this)`;
- a mail builder;
- a recipient whose `notificationTargets()` names both `inbox` and `mail`.
  Without the inbox target, nothing is held. Without the mail target, the
  digest is kept and retried until `inbox:prune`.

These are never held and always mail at once:

- a locked category, and a class with Facteur's `critical`;
- a class without `withInboxRules()`, and a class without an inbox message
  (`asInboxMessage()` missing or answering `null`): there is nothing to
  list;
- a send whose inbox target comes only from `.via({ inbox })`: the class
  cannot see it;
- a send that names its own target for a held channel
  (`.via({ mail: { to: 'billing@acme.com' } })`): that channel goes at once;
- a class declared `withInboxRules(Base, { hold: false })`. It keeps the
  mute, `once()`, the preferences and the quiet arrival. It also covers
  `unlessReadWithin`: nothing of such a class waits.

The package reads the targets of a send from Facteur's
`facteur:notification:sending` event on the app's emitter. If your app
fakes that event in tests, or Facteur has another emitter, the package does
not see the target and holds the mail for the owner's own address. Use
`withInboxRules(Base, { hold: false })` for such a class.

A category that the user switched off on mail is not held: it is not sent
at all.

A held item is written **without** calling your `asMailMessage()`. So a
builder that would answer `null` for this recipient is still in the digest.
Facteur's `fake()` never runs the builders, so nothing is held under it:
[test digests](../operate/testing-features.md#test-digests-and-notification-hours) with a real send.

## What the sender checks again

When the digest is due, the sender leaves out:

- a category or channel that the user switched off since;
- a notification removed since (deleted, retracted);
- an `unlessReadWithin` item read since;
- a thread muted since. A mention stays, as a mention passes a mute.

Read, snoozed, archived and throttled notifications stay in the digest. A
person still paused, or outside their hours, gets theirs when that ends.

A notification whose inbox row was never stored (the inbox off for that
category) is mailed from what was held. One cost: a notification removed
just as it was stored, before the hold marked its row as stored, cannot be
told from one never stored, and appears in one digest.

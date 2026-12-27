# Digests and notification hours

Three features let a notification's mail (or push) wait and go out later:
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

All three features need Luxon, the `inbox_digest_items` migration and
[preferences](./preferences-and-pause.md). Holding mail needs a `digests`
block in `config/inbox.ts`, also for notification hours and
`unlessReadWithin`. The next section sets it all up.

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

3. Configure [preferences](./preferences-and-pause.md). Digests need them:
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
   [`withInboxRules()`](./item-lifecycle.md#apply-the-rules-to-every-channel-withinboxrules). Only these classes are held.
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
   [The frequency menus](#the-frequency-menus).

### The `digests` options

| Option | Default | What it does |
| --- | --- | --- |
| `url` | required | The absolute `http(s)` base of the digest's links (items, buttons). |
| `notifiableOf` | required | `(owner) => notifiable \| null`. The notifiable that Facteur sends the owner's digest to (your user model). See below. |
| `channels` | `['mail']` | The preference channels (keys of `preferences.channels`) whose messages can wait. Never a channel that covers the inbox or web push. |
| `frequencies` | `['hourly', 'daily', 'weekly']` | The frequencies offered besides "Instantly". |
| `time` | `'08:00'` | When the daily and weekly digests go out, `HH:MM` in the person's zone. |
| `weekday` | `'monday'` | The day of the weekly digest. |
| `timezone` | `'UTC'` | The zone of a person who has none (see [Time zones](#time-zones)). |
| `inboxUrl` | `null` | The inbox page that the digest's button opens: a path (joined to `url`) or a URL. It can be a function of the owner, for one page per tenant. `null` hides the button. |
| `preferencesUrl` | `null` | The preferences page that the footer links to. Same forms as `inboxUrl`. |
| `notification` | the package's class | `() => import(...)` of your subclass of `InboxDigestNotification`, for a mail with your layout. |
| `redeliver` | `{}` | The classes that `unlessReadWithin()` sends again, by their `options.name` (see [`unlessReadWithin`](#send-mail-or-push-only-if-unread-unlessreadwithin)). |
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
  `TZ=UTC` (see [Time zones](#time-zones)).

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
- during a **[pause](./preferences-and-pause.md#pause-notifications)** and **outside the user's
  [notification hours](#set-notification-hours)**, for **every** category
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
[test digests](./testing.md#test-digests-and-notification-hours) with a real send.

## Set notification hours

Each user may set the hours they accept notifications in, per weekday.
Outside them:

- new inbox notifications **arrive quietly**: stored and counted, but no
  toast, no sound and no push, as during a [pause](./preferences-and-pause.md#what-a-pause-does);
- with `digests` configured, the mail of a `withInboxRules()` class waits
  for the hours to start. Then it comes out as the digest mail (one mail
  that lists what waited), not as the class's own mail.

Locked categories and `critical` still arrive with sound, and their mail
goes at once. The bell shows no "outside your hours" line.

**The cost.** Anything that the class's own mail carries and its inbox
message does not (a one-time link, an attachment) never reaches the person.
A class whose mail must arrive as written opts out with
`withInboxRules(Base, { hold: false })`, or uses a locked category or
`critical`.

Turn the hours on in `config/inbox.ts`:

```ts
notificationHours: { days: { saturday: [], sunday: [] } },
```

- `notificationHours: {}` (or `{ days }`) is on. `false`, or no key, is off.
- It needs Luxon, as digests do, and
  [preferences](./preferences-and-pause.md): each user turns their hours on
  in that table's routes and editor. `notificationHours` without
  `preferences` fails at boot (`E_INBOX_INVALID_CONFIG`).
- `days` are the hours a user starts from: `'HH:MM-HH:MM'` in 24 h, up to
  4 ranges a day. A day left out starts at `07:00-22:00`. An empty list is
  a day without hours. The week needs at least one range.
- A range that ends at or before its start runs past midnight.
  `00:00-00:00` is the whole day.
- Each user has their hours **off** until they turn them on (in
  [`<NotificationHoursEditor>`](#show-the-hours-editor-notificationhourseditor)).
  A week with no range cannot be on.
- The hours belong to the person, in every tenant, like the pause. They run
  in the person's zone ([Time zones](#time-zones)). The hours open at the
  first instant inside them, also on a night when the clocks change.
- Turning the hours off, or changing them, moves the held mail to the new
  times at once. The sender delivers it on its next run.

Set a user's hours from your code (only the days given change):

```ts
await inbox.setPreferences(target, {
  notificationHours: { enabled: true, days: { monday: ['09:00-17:00'] } },
})
```

It throws `E_INBOX_INVALID_PREFERENCES`, and saves nothing, for a bad range,
more than 4 ranges in a day, hours on over an empty week, or a zone that is
not an IANA name.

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

## Time zones

Digests and notification hours run on each person's clock. Their zone comes
from the first of these that answers:

1. your `timezoneOf(owner)` hook, at the top level of `config/inbox.ts`,
   when it answers a zone;
2. the browser's zone, which `<NotificationPreferences>` and
   `<NotificationHoursEditor>` save with each frequency or hours change;
3. `digests.timezone` (default `'UTC'`).

A hook that throws, or answers something that is not a zone, is logged
(with the owner's identifiers, never the value), and the next source is
used.

Zones are IANA names (`America/Sao_Paulo`, `Asia/Kolkata`, `UTC`). Fixed
offsets such as `+03:00` are refused. Names that stand for a fixed offset
(`EST`, `MST`, `HST`, `Etc/GMT+3`) are accepted and have no daylight saving:
a New York user saved as `EST` gets the digest an hour off in summer. A
browser never reports these names: they come only from a `timezoneOf` hook
or a hand-made request.

**When your hook's answer changes** (a user edits their zone in your app),
move their held mail to the new zone:

```ts
await inbox.digests.reschedule(target, { timezoneChanged: true })
```

Saves of the frequency, the hours or the zone through the package, a pause
and a resume reschedule on their own.

**Daylight saving.** A digest time that falls in the hour the clocks skip
goes out at the shifted time (02:30 becomes 03:30). A digest time in the
hour that happens twice goes out once, at the **later** of the two. Once a
year, that can be up to an hour later than a user expects.

**Use one `TZ` for every process, ideally `TZ=UTC`.** On SQLite and MySQL,
the held items' times are stored as the process's local wall clock. So every
process that holds or sends them (web, workers, the scheduler) must run with
the same `TZ`: a web process and a scheduler in different zones disagree on
every time. In a zone with daylight saving, the hour the clocks go back
happens twice, and both times are stored the same. Then:

- a stored time comes back an hour off (which one is not guaranteed: it
  depends on the driver and the date);
- a sender's live lease looks expired, so another sender takes its items
  and the digest is sent twice.

Postgres stores the instant and is not affected.

## Show the hours editor: `<NotificationHoursEditor>`

With `notificationHours` configured, `<NotificationPreferences>` shows the
notification hours editor below its table (also when every category is
locked). `<NotificationHoursEditor>` shows the same editor alone, for a page
of its own.

<!-- react -->

**React**

<!-- mirror: tests/types/readme/hours_editor.tsx -->

```tsx
// inertia/pages/settings/quiet_hours.tsx
import {
  NotificationHoursEditor,
  type PreferencesResponse,
} from 'adonis-inertia-notifications/react'

export default function QuietHours(props: { preferences: PreferencesResponse | null }) {
  return (
    <section>
      <h2>When we notify you</h2>
      <NotificationHoursEditor
        initial={props.preferences}
        labels={{ title: 'Quiet hours' }}
        classes={{ hours: 'rounded-lg border' }}
      />
    </section>
  )
}
```

<!-- vue -->

**Vue**

```vue
<!-- inertia/pages/settings/quiet_hours.vue -->
<script setup lang="ts">
import {
  NotificationHoursEditor,
  type PreferencesResponse,
} from 'adonis-inertia-notifications/vue'

defineProps<{ preferences: PreferencesResponse | null }>()
</script>

<template>
  <section>
    <h2>When we notify you</h2>
    <NotificationHoursEditor
      :initial="preferences"
      :labels="{ title: 'Quiet hours' }"
      :classes="{ hours: 'rounded-lg border' }"
    />
  </section>
</template>
```

<!-- /framework -->

The table shows the editor below itself. To place
`<NotificationHoursEditor>` somewhere else on the same page, pass
`hoursEditor={false}` (Vue: `:hours-editor="false"`) to
`<NotificationPreferences>`, or the page gets two editors.

| Prop | Description |
| --- | --- |
| `initial` | `PreferencesResponse \| null`: the table the page already has, rendered on the server and on the first render. |
| `labels` | `NotificationHoursLabels`, in place of the `inbox_preferences_hours*` texts: `title`, `description`, `descriptionNoDigests`, `day`, `off`, `startLabel`, `endLabel`, `add`, `addLabel`, `remove`, `removeLabel`, `allDay`, `nextDay`, `lastDay`, `noRoom`, `zone`, …. |
| `classes` | Class names for the parts: `hours` (the root), `label`, `description`, `switch`, `time`, `error`. |
| `locale` | The language of the weekday names. The provider's by default. See the SSR note below. |

The props are the same in Vue. The editor emits no events.

**`locale` under SSR.** Give it, here or on the provider, from data that
both renders see (an Inertia shared prop), never from `navigator`. If it is
left out, the server names the days in Node's locale and the browser in its
own. React then reports a hydration mismatch and renders the page again on
the client.

### What the editor shows

- A switch (`role="switch"`, named by the editor's title) turns the hours
  on or off. Its description is the editor's description (what the hours
  do), plus its reason or error when it has one.
- One row per weekday, Monday first, named in `locale`. Each row has:
  - its own switch ("Notification hours on Monday");
  - per range, two `<input type="time">` named "Monday, range 1: from" and
    "… until";
  - a Remove button for each range when there are several ("Remove 09:00 to
    17:00 on Monday");
  - an Add button after the last range ("Add hours on Monday").
- A range that ends at or before its start says "02:00 the next day".
  `00:00-00:00` says "All day".
- A day turned on copies the first range of the nearest earlier day, or
  09:00-17:00. An added range starts an hour after the latest one.
- While the hours are off, the days stay editable, and a line under the
  title says "These hours apply once notification hours are on."
  (`[data-inbox-hours-off-note]`, the editor's description).
- "Times in America/Sao_Paulo" names the zone the hours run in. See
  [the zone line](#the-zone-line).

### How it saves

- Each change of a day saves that day alone, and shows at once on screen.
- A switch, Add or Remove saves at once.
- A time typed in a field is saved when the user pauses (half a second) or
  the focus leaves the day. It is also saved when the editor unmounts, the
  page is hidden or the page goes away; a request sent as a tab closes may
  still be cut off. So the values a field passes through on the way are not
  saved (an end of "17" passes through 01:00).
- A range being typed (an emptied field) is not saved. Its day shows "Enter
  a start and an end time for each range." (`role="alert"`, tied to the
  fields).
- While a day has the focus, its ranges keep the order typed. The server's
  order (sorted) shows when the focus leaves it.

### Errors and disabled controls

- A day that the server refuses, or whose save fails, goes back at once,
  also while the focus is in it, with the error toast. The day says the
  reason when the server refused it. Typed ranges that went back without a
  reason say "Your notification hours could not be saved.". A day switch or
  a Remove that failed shows only the toast.
- A refusal reads the table again. A day that another device changed, read
  again, just shows its new ranges.
- A control that does nothing says why, as its description and below it.
  This applies to the hours switch over an empty week, the last day with
  hours ("At least one day keeps its hours."), and the Add button at 4
  ranges or with no room before midnight. These controls stay in the tab
  order (`aria-disabled`).
- A standalone editor whose table could not be loaded says "Your
  notification hours could not be loaded." with a "Try again" button
  (`[data-inbox-hours-load-error]`, `[data-inbox-hours-retry]`).
- Nothing shows while the table has no `notificationHours` (hours off on
  the server), nor while it loads. With neither digests nor hours, the
  preferences table has no Frequency column and no hours editor.
- Nothing the editor renders depends on the browser's zone or the current
  time.

### The zone line

"Times in America/Sao_Paulo" names the zone the hours run in: what your
`timezoneOf` hook answers, else the zone saved for the user. Without a hook,
no zone is saved before the user's first frequency or hours change.

The browser's zone is still saved with each change. But while the hook
answers, the hook's zone is the one shown and used.

A browser zone that the server does not know is left out of the save, and
the editor says so, below the table or standalone on the page. Without any
editor on the page (no `notificationHours`, or `hoursEditor={false}` and no
standalone editor), the table says it below itself
(`[data-inbox-preferences-zone-error]`).

### The frequency menus

With `digests` in the inbox config, `<NotificationPreferences>` adds a
**Frequency** column after the channels:

- one native `<select data-inbox-frequency="<category>">` per category that
  has a frequency, named "Billing: frequency";
- it offers the frequencies the server offers: "Instantly", "Hourly
  digest", "Daily digest", "Weekly digest";
- a change shows at once and is saved with the browser's time zone;
- a refused change goes back, with the error toast and the reason below the
  menu (`role="alert"`, in its `aria-describedby`, `aria-invalid`);
- while the user gets the category on no digest channel, the menu is
  `aria-disabled` (still in the tab order) and offers only its current
  value. Its reason, "Turn on Email to choose how often", shows below it and
  is its description.

### Data attributes

| Selector | Part |
| --- | --- |
| `[data-inbox-hours]` | The editor, with `data-state="on\|off"`. |
| `[data-inbox-hours-switch]` | The hours switch. |
| `[data-inbox-hours-day="<weekday>"]` | A day row, with `data-state`. |
| `[data-inbox-hours-day-switch]` | A day's switch. |
| `[data-inbox-hours-range="<weekday>-<index>"]` | A range. |
| `[data-inbox-hours-start]`, `[data-inbox-hours-end]` | A range's time fields. |
| `[data-inbox-hours-add]`, `[data-inbox-hours-remove]` | The Add and Remove buttons. |
| `[data-inbox-hours-day-error]` | A day's error. |
| `[data-inbox-hours-error]` | The editor's error. |
| `[data-inbox-hours-zone]` | The zone line. |
| `[data-inbox-hours-off-note]` | The line shown while the hours are off. |
| `[data-inbox-hours-load-error]`, `[data-inbox-hours-retry]` | The load error and its "Try again" button. |
| `[data-inbox-preferences-zone-error]` | The table's zone error, without an editor. |
| `[data-inbox-frequency="<category>"]` | A frequency menu. |
| `[data-inbox-frequency-reason="<category>"]` | A frequency menu's reason. |
| `[data-inbox-frequency-error="<category>"]` | A frequency menu's error. |

## Manage held items from your code

```ts
const run = await inbox.digests.sendDue() // { owners, sent, left, failed, moved }
await inbox.digests.forgetOwner(target) // number of items forgotten
await inbox.digests.held(target) // what waits, oldest first
```

| Method or event | What it does |
| --- | --- |
| `inbox.digests.sendDue()` | Sends what is due. See [Run the sender every minute](#run-the-sender-every-minute). |
| `inbox.digests.forgetOwner(target)` | Forgets the person's held items in every tenant. Answers the number forgotten. Call it when you delete an account, with `inbox.push.forgetOwner()` for their devices. `notifiableOf` answering `null` does the same at the next send. |
| `inbox.digests.forgetOwnerIn({ type, id, tenantId })` | Forgets the person's held items in that tenant only. Call it when a person leaves a team, so that team's digest does not reach them. |
| `inbox.digests.held(target)` | Lists what waits for the target in its tenant (`InboxHeldItem`: `kind`, `channel`, `category`, `digestAt`, `sendAt`, `data`…), oldest first, all of it. There is no limit: a busy owner on a weekly digest has many. |
| `inbox.digests.reschedule(target, { timezoneChanged: true })` | Moves the held mail to a new zone. See [Time zones](#time-zones). |
| `inbox:digest_sent` event | `{ target, count, channels }`, emitted and awaited after each digest that went out. A listener that throws is logged. |

`data` in a held item is what the send is rebuilt from: the stored
notification, a waiting mail's notification **params** (a reset token, an
internal id…) or a waiting push's job. Never send it to the browser as it
is.

## Details and limits

### What the sender checks again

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

### Guarantees and their costs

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

### Linking a held item to its inbox row

A held item finds its row again when the row moved (a `key()` replacement,
a collapse, a wake from a snooze). Three rare limits:

- A Facteur retry that arrives after the collapse window it opened was
  closed opens a second row.
- A key retracted and sent again 21 times or more links the old item to the
  new row, which shows the newest content.
- A send with neither `key()` nor `group()`, whose row woke from a snooze
  and is no longer among the owner's 200 newest rows, is not found. It is
  left out and its mail dropped.

### Changing the frequency, the zone or the hours

A change of the frequency or the zone moves what is held to the next digest
of the new choice. A pause, a resume and an hours change move it past the
pause and into the hours. Each change moves only what no sender has claimed
yet. A digest already due (during a pause, for example) moves to the next
one on a frequency or zone change: a user can put off their digest by at
most one period per change of their own.

### Storage and privacy

- A held item stores the notification as the inbox stores it (its title,
  body, values, actor, links), its category, key and group. For an
  `unlessReadWithin` mail it also stores the notification's name and
  params.
- A held item lives until it is sent or left out, or until `inbox:prune`
  deletes it: `pruneAfterDays` after its send time, or once its failed
  tries add up to that many days. See [the reference](./reference.md).
- The logs carry identifiers only (owner, item id, channel, error name and
  code), never an address, a subject, a body or params.

### `unlessReadWithin` limits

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

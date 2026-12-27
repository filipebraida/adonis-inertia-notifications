---
title: Preferences
---

# Preferences

Preferences let each user choose what reaches them and how, in a table of
categories by channels: comments in the app but not by email, product news
not at all. Pause lets a user quiet new notifications for a while ("for
1 hour", "until tomorrow") and resume when they want. Both are optional and
off by default. This page covers the server side and the screens:
`<NotificationPreferences>`, and the pause menu of the panel and the list
page.

## Turn preferences on

1. Run the `inbox_preferences` migration before you deploy. A new install
   has it; `node ace configure adonis-inertia-notifications` adds it to an
   install that does not (see [Getting started](../start/getting-started.md)).
2. Describe the table in `config/inbox.ts`. The preference fields go on
   the `categories` you already have. The channels and the groups go in a
   `preferences` block.
3. Extend the notification classes that also send by mail (or by any
   channel other than the inbox) with
   [`withInboxRules()`](../sending/repeats.md#apply-the-rules-to-every-channel-withinboxrules). Without it only the inbox
   applies the choices: the class keeps sending mail for a category the
   user switched off.
4. Put [`<NotificationPreferences>`](./preferences-screen.md#show-the-preferences-screen) on a
   settings page.

<!-- mirror: tests/types/readme/preferences_config.ts -->

```ts
// config/inbox.ts
import { defineConfig } from 'adonis-inertia-notifications'

export default defineConfig({
  categories: {
    comments: { label: 'Comments', description: 'Replies on your issues', group: 'work' },
    deploys: { label: 'Deploys', channels: ['inbox'], group: 'work' },
    product: { label: 'Product news', optIn: true },
    account: { label: 'Account and security', locked: true },
  },
  preferences: {
    channels: {
      inbox: { label: 'In the app' },
      mail: { label: 'Email', via: ['mail'] },
    },
    groups: { work: { label: 'Work' } },
  },
})
```

A category can be **locked**: it is always sent and shows no switch. Use
it for account and security notices. A category can be **opt-in**: it is
off until the user turns it on. A channel can have a switch of its own
that turns it off for every category at once.

An app that configures no preferences reads nothing more on a send, gets
no new key in the shared prop, and `<NotificationPreferences>` renders
nothing (only the web push device section, when
[web push](../delivery/web-push.md) is on).

Without the `inbox_preferences` table and with `preferences` on, every
read of the choices fails. The sends still go out on every channel (the
read fails open and is logged), and the preferences routes answer 500.

## Declare channels and categories

`preferences.channels` are the columns of the table, in order. Each one
takes:

| Option         | Default       | Description                                                                                                                                  |
| -------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`        |               | The column heading.                                                                                                                          |
| `via`          | `[<its key>]` | The Facteur channels it covers. So `inbox` covers the inbox channel and `mail` covers Facteur's `mail`.                                      |
| `globalSwitch` | `true`        | Gives the channel a switch in an "All notifications" row. That switch turns the channel off for every category.                             |

`preferences.groups` are the headings of the table: `{ work: { label:
'Work' } }`.

On a category:

| Option        | Default           | Description                                                                                       |
| ------------- | ----------------- | ------------------------------------------------------------------------------------------------- |
| `description` |                   | Shown under the category's label.                                                                 |
| `channels`    | every channel     | The preference channels the category offers. `[]` leaves the category out of the table.          |
| `group`       |                   | A key of `preferences.groups`: the heading the category goes under.                               |
| `locked`      | `false`           | Always on. It wins over `optIn`.                                                                  |
| `optIn`       | `false`           | Off until the user turns it on.                                                                   |

Labels and descriptions are translation keys or literal texts, like the
category labels (see [Translations and icons](../interface/texts.md)).

Rules checked at boot:

- A Facteur channel is covered by one preference channel only. Two
  preference channels covering the same one fail at boot.
- A `via` naming a channel that `config/notifications.ts` does not
  configure (`inbox` aside) logs one warning at boot, with the name of the
  preference channel. Its switches would save and never skip a send.
- `*` is refused as a key: the table uses it for its own rows.
- Preferences are on once a channel is configured and a category offers
  it. Otherwise they are off, and `config.preferences` is `null`.
- Without a `preferences` block, `description` and `optIn` are ignored,
  and a category whose `channels` or `group` names anything is a boot
  error. `locked` still counts: a locked category goes through a mute and
  a [pause](./pause-snooze-mute.md#pause-notifications) with or without preferences.

## What the choices do to a send

- **Only the categories of the table are checked.** A notification
  without a category, or with a category the config does not list, is
  **always sent**, on every channel, even when the whole channel is
  switched off. So is a category that offers no channel (`channels: []`).
  Give a notification a category if the user must be able to turn it off.
- **Locked and critical always send.** A locked category, and a class with
  Facteur's `critical` option, go out on every channel, whatever the user
  chose. They also go through a mute, and arrive with sound during a
  pause.
- A channel that no preference channel covers (`via`), or that the
  category does not offer, is always sent.
- **Web push needs the in-app choice.** A push column
  (`push: { label: 'Push', via: ['push'] }`, see
  [Web push](../delivery/web-push.md)) decides the pushes of a category only among
  what the user receives in the app. A category switched off for the app
  is not stored, so it is not pushed, and its push switch shows disabled.
- Otherwise a channel goes out when its own switch is on (or it has none)
  **and** the user's choice for the category is on. Without a stored
  choice, the default applies: on, or off for an `optIn` category.
- A mention (`.mention()`) follows the choice like any notification of its
  category. Unlike a mute, preferences make no exception for it.
- Only a choice that differs from the current value is stored. A cell the
  user never changed, or saved at the value it already had (a screen that
  saves the whole table), keeps following the config: if you turn `optIn`
  on or off later, it moves for those users too. A stored choice stays.
- Switching a channel off keeps the choices under it. When the channel is
  switched on again, each category is back where the user left it.
- **Choices are per user and per tenant**, like mutes. The choices made in
  one tenant do not hold in another, so a user who belongs to two tenants
  chooses twice. The [pause](./pause-snooze-mute.md#pause-notifications) is different: it
  belongs to the person, in every tenant.
- `inbox.import()` stores past notifications whatever the choices say.

## How each channel applies the choices

**The inbox channel** always applies the choice for `inbox`, with or
without the mixin. A category switched off there is not stored: nothing
is shown, counted or announced. The other channels go on.

**The other channels** apply the choices only through `withInboxRules()`.
Its `shouldSend()` reads the user's choices once (one query per send).
On that instance, it replaces each `as<Channel>Message()` of a channel
switched off for the category with one that answers `null`. Facteur takes
`null` as "skip this channel", and the other channels still go out. This
works on a plain send, with `.via()` and with `useDriverBatching()`.
`asInboxMessage()` still runs once per send.

### The category of a send

The category is, in this order:

1. the class's `notificationCategory()`, when it defines one (sync or
   async);
2. else the inbox message's `.category()`;
3. else Facteur's `static options.category`.

A `null` or `undefined` answer means "no opinion" and falls back to the
next one. It never means "uncategorized": to always send, use a locked
category or `critical`. A class without an inbox message (mail only)
names its category in `notificationCategory()` or in its options:

<!-- mirror: tests/types/readme/notification_category.ts -->

```ts
import { Notification } from '@facteurjs/adonisjs/types'
import { withInboxRules } from 'adonis-inertia-notifications'

export default class WeeklyDigest extends withInboxRules(Notification<User, { team: string }>) {
  static options = { name: 'Weekly digest', deliverBy: { mail: true } }

  // No inbox message to carry a category: the class names it.
  notificationCategory() {
    return this.params.team === 'ops' ? 'deploys' : 'comments'
  }

  // asMailMessage() { ... }: skipped while the user switched the category off by mail
}
```

The class's category wins over the message's, for the recipient's own
inbox too: one decision per send, the same on every channel. An inbox the
mixin did not decide for (a class without the mixin, or a
`.via({ inbox })` of another owner) goes by the message's own category.
Keep the two the same.

### Whose choices

- The choices of the notifiable's inbox target
  (`notificationTargets().inbox`), or, without one, of its `id` with the
  configured `notifiableType`, in the send's tenant.
- A send with `.via({ inbox })` naming another owner stores by **that
  owner's** choice for `inbox`. The other channels follow the
  notifiable's choices.
- An anonymous send (`.via()` without `.to()`) has nobody's choices: it
  goes out on every channel.

`shouldSend()` never answers `false` because of preferences (only a mute
or a used `once()` key do). With every channel switched off nothing goes
out, but Facteur still runs the class's `afterSend()` and emits its "sent"
event for that send.

## Read and change preferences from your code

The [inbox manager](../reference/inbox-manager.md#preferences-pause-and-quiet-time) reads and writes the same table:

<!-- mirror: tests/types/readme/preferences_manager.ts -->

```ts
await inbox.preferencesFor(target) // { channels, groups, categories }: the table
await inbox.setPreferences(target, {
  preferences: { comments: { mail: false } }, // a category on a channel
  channels: { mail: true }, // a channel's own switch
})
await inbox.allows(target, 'comments', 'mail') // false: a Facteur channel name
await inbox.channelVerdicts(target, 'comments') // { inbox: true, mail: false }
```

`setPreferences()` ignores, without refusing, a category that is unknown
or locked, a channel the category does not offer, and a channel without a
switch, as the route does. It answers the table as it is after the save.

## React to changes

A save that changed something emits `inbox:preferences_changed` on the
app's emitter, typed in `EventsList`, with `{ target, categories,
channels }`:

- `categories` is only what this save changed, by category then channel.
- `channels` is the channels' own switches this save changed.
- Either may be empty. Nothing is emitted when nothing changed.
- With [digests or notification hours](./digests.md) on, it
  also carries `frequencies` (the categories whose frequency changed),
  `notificationHours` (the whole hours as now saved) and `timezone` (the
  zone as now saved), each only when it changed.

Pausing emits `inbox:paused` (`{ target, until }`) and `inbox:resumed`
(`{ target }`):

<!-- mirror: tests/types/readme/inbox_events.ts -->

```ts
// start/events.ts
import emitter from '@adonisjs/core/services/emitter'

emitter.on('inbox:preferences_changed', ({ target, categories, channels }) => {
  // Only what this save changed: { comments: { mail: false } }, { mail: true }
  console.log(target.id, categories, channels)
})
emitter.on('inbox:paused', ({ target, until }) => console.log(target.id, until))
emitter.on('inbox:resumed', ({ target }) => console.log(target.id))
```

- The events are emitted once the write is committed, and awaited inside
  the request that made it. A slow listener delays that answer, so queue
  heavy work.
- A listener that throws is logged and never fails the save, which is
  already done.
- Listeners must be idempotent: two identical saves at the same moment
  can both emit `inbox:preferences_changed` (the stored state is the
  same).
- `inbox:paused` is emitted for a new pause and for a new end of a running
  pause, not for the same end again. `inbox:resumed` is emitted only when
  a pause was running. Both are emitted while pausing is off too, since
  the write happened.

## Routes

The routes sit under the package's route prefix (`/_notifications` by
default). See [Reference](../reference/configuration.md) for the full list.

| Route              | Body                                                       | Answer                                                                                     | Off            |
| ------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------- |
| `GET /preferences` |                                                            | The user's table in the tenant (`PreferencesResponse`), labels in the request's language.  | 404 while preferences are off |
| `POST /preferences` | `{ preferences?, channels? }` (`PreferencesUpdate`)       | Saves what may be saved, answers the table.                                                | 404 while preferences are off |
| `POST /pause`      | `{ until }`                                                | `{ change: { action, ids: [] }, counts }`                                                  | 404 while pausing is off |
| `POST /resume`     | nothing                                                    | `{ change: { action, ids: [] }, counts }`                                                  | 404 while pausing is off |

`POST /preferences`:

- needs at least one key, and takes JSON booleans only; anything else is
  a 422;
- with digests or notification hours on, also takes `frequencies`
  (`{ billing: 'daily' }`), `notificationHours` (`{ enabled?, days? }`,
  only the days given change) and `timezone` (the browser's);
- is all or nothing. A bad range, more than 4 ranges a day, hours on over
  an empty week, an unknown frequency, or a zone that is not an IANA name
  answers 422 with the field (`notificationHours.days.monday.0`,
  `frequencies.billing`, `timezone`…). A key of a feature that is off is
  refused the same way;
- answers 503 (`E_INBOX_PREFERENCES_BUSY`) when it keeps conflicting with
  other saves. The client tries it again.

With digests or notification hours on, the table also has `frequencies`
(the ones offered, `instant` first), each category's `frequency` (`null`
for one without a digest), `notificationHours` and `timezone` (the zone
saved, or `null`). Without either feature, the table and the body have
none of these keys.

`POST /pause` takes `until`: an ISO 8601 time with `Z` or `±HH:MM`, in the
future and at most 366 days ahead. No clock skew is allowed: anything else
is a 422. In the answer, `counts.pausedUntil` is the end saved (`null`
after a resume, with or without a pause). When the pause changed, the
user's other tabs are told with a `changed` message of the same change.

## Details and limits

**`once()` and a switched-off inbox.** When the class uses
`withInboxRules()` and has another channel (an `as<Channel>Message()`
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

See [Item lifecycle](../sending/repeats.md) for `once()` and `key()`.

**Transactions.** The read of the choices runs in the inbox message's
transaction (`useTransaction()`), in a savepoint of it, so a failed read
leaves your transaction usable. A class without an inbox message has no
way to hand its transaction over: send it after the commit. Inside an
open transaction on SQLite, whose pool has one connection, such a send
waits forever.

**It fails open.**

- A read that fails sends on every channel (the inbox stores) and is
  logged through the app's logger.
- A `notificationCategory()` that throws is logged too. The mixin applies
  no preference to that send, so every other channel goes out. The inbox
  channel still applies the recipient's `inbox` choice for the inbox
  message's own category (`.category()`) when it stores.
- For the locked rule, the category then falls back to the message's,
  then the options'. A mute and `once()` still apply.

**Cost.**

- While preferences are off, nothing is read, and `notificationCategory()`
  is only called when the config has a locked category.
- A pause costs one small query per counts read while pausing is on, and
  nothing while it is off.

**On the wire.** While pausing is on, every `counts` (each answer, each
realtime message, the shared prop) carries `pausedUntil`: the end as ISO,
or `null`. The client takes the newest counts by their `at`, so a late
answer never undoes a newer pause. While pausing is off the field is not
there, and the shared prop has no `pause` key.

**The table.** A row of `inbox_preferences` is a choice the user made (a
category on a channel), a channel's own switch (category `*`), or the
person's settings (category and channel `*`, tenant `''`), which hold the
pause.

**Facteur's own preferences** (its `notification_preferences` table, read
through its database adapter) are not used. The package neither reads
nor writes them, because that table has no categories, opt-in or owner
type. If your app turned them on, they still apply on their own, on top.

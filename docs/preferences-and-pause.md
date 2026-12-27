# Preferences and pause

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
   install that does not (see [Getting started](./getting-started.md)).
2. Describe the table in `config/inbox.ts`. The preference fields go on
   the `categories` you already have. The channels and the groups go in a
   `preferences` block.
3. Extend the notification classes that also send by mail (or by any
   channel other than the inbox) with
   [`withInboxRules()`](./item-lifecycle.md#apply-the-rules-to-every-channel-withinboxrules). Without it only the inbox
   applies the choices: the class keeps sending mail for a category the
   user switched off.
4. Put [`<NotificationPreferences>`](#show-the-preferences-screen) on a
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
[web push](./web-push.md) is on).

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
category labels (see [Translations and icons](./translations-and-icons.md)).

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
  a [pause](#pause-notifications) with or without preferences.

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
  [Web push](./web-push.md)) decides the pushes of a category only among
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
  chooses twice. The [pause](#pause-notifications) is different: it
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

## Show the preferences screen

`<NotificationPreferences>` is the table of preferences: a row per
category, a column per channel, a switch in each cell. Each switch is
saved as the user flips it. Put it on a settings page.

Pass the table as a page prop (`initial`). The server then renders it, and
the browser starts with it instead of a spinner:

<!-- mirror: tests/types/readme/preferences_route.ts -->

```ts
import inbox from 'adonis-inertia-notifications/services/main'

router
  .get('/settings/notifications', async (ctx) => {
    const target = await inbox.targetFor(ctx)
    // The table as it is now, in the request's language: the page shows it
    // at once, also in the server render.
    const preferences = target ? await inbox.preferencesFor(target, ctx.i18n) : null
    return ctx.inertia.render('settings/notifications', { preferences })
  })
  .use(middleware.auth())
```

`ctx.i18n` exists with `@adonisjs/i18n`. Without it, or with
`translate: false`, leave the second argument out: the labels go out as
written, as the route sends them.

<!-- react -->

**React**

<!-- mirror: tests/types/readme/preferences_page.tsx -->

```tsx
// inertia/pages/settings/notifications.tsx
import {
  NotificationPreferences,
  type PreferencesResponse,
} from 'adonis-inertia-notifications/react'

export default function NotificationSettings(props: { preferences: PreferencesResponse | null }) {
  return (
    <section>
      <h2>Notifications</h2>
      <NotificationPreferences initial={props.preferences} />
    </section>
  )
}
```

<!-- vue -->

**Vue**

This page also places the notification hours editor itself, so it turns
off the one inside the table (`:hours-editor="false"`, see
[Digests and notification hours](./digests-and-hours.md)):

<!-- mirror: examples/vue/inertia/pages/settings/notifications.vue -->

```vue
<script setup lang="ts">
import {
  NotificationHoursEditor,
  NotificationPreferences,
  type PreferencesResponse,
} from 'adonis-inertia-notifications/vue'
import AppLayout from '~/layouts/app.vue'

defineOptions({ layout: AppLayout })
defineProps<{ preferences: PreferencesResponse | null }>()
</script>

<template>
  <div class="page">
    <h1 class="page__title">Notification settings</h1>
    <NotificationPreferences :initial="preferences" :hours-editor="false" />
    <!-- The notification hours, in a section of their own. -->
    <NotificationHoursEditor :initial="preferences" />
  </div>
</template>
```

<!-- /framework -->

To build your own screen instead, use the `usePreferences()` hook (a
composable in Vue), described in [Custom UI](./custom-ui.md).

### How the screen behaves

- It renders **nothing**, and loads nothing, while the app has no
  preferences configured (the shared prop has no `preferences: true`) and
  sends no pushes. Wrap your heading in the same check
  (`usePreferences().enabled`) if it should go too.
- With web push on and preferences off, it renders the device section
  alone, after hydration (no table, nothing on the server).
- With every category locked, it shows "There are no notification
  preferences you can change." (`renderEmpty` replaces it).
- Each switch is saved on its own, and changes on screen at once. Two
  quick clicks on one switch end on the last one.
- A switch that cannot be saved goes back to the saved value and shows one
  error toast: "Your preferences could not be saved."
  (`inbox_preferences_save_failed`). A save without an answer in time is
  checked by reading the table again (twice at most) before it counts as
  failed.
- It loads the current table after mount, also with `initial`. That
  background reload shows nothing. It loads the table again when the
  provider's `locale` changes (the server translates the labels), and
  keeps the old table on screen meanwhile.
- A table that cannot be loaded shows "The preferences could not be
  loaded." with **Try again**. A reload that fails over a table on screen
  keeps the table, with "The latest preferences could not be loaded." and
  **Try again** above it. Both messages are `role="alert"`, so a screen
  reader says them.
- Without `initial`, the first render is a loading state
  (`role="status"`).
- Pass the page prop itself, the object Inertia gives the page, not a copy
  made on each render. A given object is shown and hydrated once, so after
  another user signs in in the same tab, the previous user's table is not
  shown again.
- It makes one `GET /preferences` on mount, also in development. React
  StrictMode's second mount effect, and any other component that mounts
  meanwhile (such as a standalone hours editor), joins the load already
  on its way (`loadOnce()`).
- There is no realtime for preferences. Another tab sees a change the
  next time it loads the table.

### Props

| Prop                    | Description                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `initial`               | `PreferencesResponse \| null`: the table the page already has (`inbox.preferencesFor()`), shown on the server and on the first render.                                                                                                                                                                                                                              |
| `hoursLabels`           | `NotificationHoursLabels`: the texts of the notification hours editor below the table (see [Digests and notification hours](./digests-and-hours.md)).                                                                                                                                                                                                               |
| `hoursEditor`           | `false` leaves the notification hours editor out of the table, for a page that places `<NotificationHoursEditor>` itself (one editor per page). Defaults to `true`.                                                                                                                                                                                                  |
| `labels`                | `PreferencesLabels`: `title` (the caption), `category`, `locked`, `global`, `globalDescription`, `toggle` (`{category}`, `{channel}`), `toggleDisabled`, `channelOff`, `empty`, `loading`, `error`, `reloadFailed`, `retry`. Also the `PushLabels` of the device control (`pushDevice`, `pushOff`, `pushOn`, `pushTurnOn`, …, one per `inbox_push_*` text). The save toast reads the translations. |
| `classes`               | `PreferencesClasses`: `preferences` (the root), `table`, `head`, `group`, `row`, `label`, `description`, `badge`, `switch`, `error`, `push` (the device control), `select` (a frequency menu), `hours` (the hours editor), `time` (its time fields).                                                                                                                 |
| `locale`                | The language of the device list's times ("Active 5 minutes ago" and its full date) and of the weekday names of the hours editor below the table. The provider's by default. Under SSR, give it (or the provider's) from data both renders see, such as an Inertia shared prop (see [Digests and notification hours](./digests-and-hours.md)).                      |
| `renderCategory(row)`   | Replaces the label, badge and description of a category (`PreferencesRow`: `key`, `label`, `description`, `locked`, `cells`).                                                                                                                                                                                                                                       |
| `renderGroup(group)`    | Replaces a group's heading (`{ key, label, description }`).                                                                                                                                                                                                                                                                                                         |
| `renderChannel(column)` | Replaces a channel's column heading (`{ key, label }`).                                                                                                                                                                                                                                                                                                             |
| `renderEmpty()`         | Replaces the text shown when every category is locked.                                                                                                                                                                                                                                                                                                              |

In Vue the props are the same (`:hours-editor`, `:hours-labels`), and the
render props are the slots `#category`, `#group`, `#channel` and `#empty`,
with the same argument.

### Markup and accessibility

- A `<table>` with a screen-reader-only `<caption>` and a column header
  per channel (`<th scope="col">`).
- The "All notifications" row of the channels that have their own switch
  (`<tbody data-inbox-preferences-global>`).
- The categories without a group (`<tbody data-inbox-preference-group="">`),
  then a `<tbody data-inbox-preference-group="<key>">` per group, with its
  heading (`<th scope="rowgroup">`).
- Each category is a `<th scope="row">` with its description and, when it
  is locked, an "Always on" badge.
- A channel that no category offers and that has no switch gets no column.
  A channel a category does not offer is an empty cell.
- Each switch is a `<button role="switch" aria-checked>` named
  "Comments: Email". Space and Enter flip it, as on any button.
- A locked category, or a category under a channel switched off, shows
  `aria-disabled`: it stays in the tab order and ignores clicks. Its name
  says why: "Account: Email, Always on", "Comments: Email, Email is turned
  off in All notifications".
- A push switch of a category the user does not receive in the app is
  disabled too, unchecked, and named "Billing: Push, Turn on In the app to
  use Push" (`inbox_preferences_needs_inbox`): a push needs the in-app
  choice.

### The web push control

While [web push](./web-push.md) is on and the browser supports it, the
table (or the "empty" text) is followed by the device control:

- the title "Push notifications on this device" and what its state means;
- a button that turns push on or off for this device (or tries a failed
  request again);
- the user's other devices, each with "Active 5 minutes ago" and a
  **Remove** button.

It renders whether or not a push column is declared. Nothing renders on
the server or while hydrating, because the server cannot know the
browser's state: the control shows right after. It is announced only when
its state changes while the page is open (an `aria-live` region). After a
removal, the focus goes to the next device's Remove button, else the
previous one's, else the control's button. The control hides in a browser
without web push. `<PushDevices>` is the same control on its own (see
[Web push](./web-push.md)).

```html
<div data-inbox-push-device data-state="off" role="group" aria-labelledby="…" tabindex="-1">
  <span data-inbox-push-device-title>Push notifications on this device</span>
  <span data-inbox-push-device-status>Off. Turn them on to get notifications…</span>
  <button type="button" data-inbox-push-device-button>Turn on for this device</button>
  <div data-inbox-push-device-announcement aria-live="polite" class="sr-only"></div>
  <div data-inbox-push-other-devices>
    <h3 id="…">Other devices with push notifications</h3>
    <ul aria-labelledby="…">
      <li data-inbox-push-other-device="<id>">
        <span data-inbox-push-other-device-name>Safari on iOS</span>
        <time datetime="…" title="…">Active 2 days ago</time>
        <button
          type="button"
          aria-label="Remove Safari on iOS"
          data-inbox-push-other-device-remove
        >
          Remove
        </button>
      </li>
    </ul>
  </div>
</div>
```

| `data-state`  | Meaning                                                                       |
| ------------- | ----------------------------------------------------------------------------- |
| `off`, `on`   | Push is off or on for this device.                                            |
| `busy`        | A request is running: `aria-busy` on the control, `aria-disabled` on its button. |
| `blocked`     | Says what to do instead. No button.                                           |
| `home-screen` | Says what to do instead. No button.                                           |
| `insecure`    | Says what to do instead. No button.                                           |
| `brave`       | Says what to do instead.                                                      |
| `failed`      | Says what to do instead.                                                      |

The heading of the other devices is an `<h3>`: put the component under an
`<h2>`.

### Styling and tests

The switches use two theme tokens: `--color-inbox-switch` (off) and
`--color-inbox-switch-checked` (on). `shadcn.css` maps them to
`--muted-foreground` and `--primary`. The device control adds no token:
it uses the existing `--color-inbox-*` ones and the item's action button
styles.

In tests, query the parts by:

| Selector                                     | Part                                         |
| -------------------------------------------- | -------------------------------------------- |
| `[data-inbox-preferences]`                   | The root, with `aria-busy` while a retry runs |
| `[data-inbox-preferences-loading]`           | The loading state                            |
| `[data-inbox-preferences-error]`             | The load error                               |
| `[data-inbox-preferences-empty]`             | The "nothing to change" text                 |
| `[data-inbox-preferences-reload-error]`      | The failed reload over a table               |
| `[data-inbox-preferences-retry]`             | Try again                                    |
| `[data-inbox-preference-category="<key>"]`   | A category row                               |
| `[data-inbox-preference="<category>.<channel>"]` | A switch                                 |
| `[data-inbox-preference-channel="<channel>"]` | A channel's own switch                      |
| `[data-inbox-push-device]`                   | The device control, with `data-state`        |
| `[data-inbox-push-device-button]`            | Its button                                   |
| `[data-inbox-push-other-device="<id>"]`      | Another device                               |
| `[data-inbox-push-other-device-remove]`      | Its Remove button                            |

For tests of the server side, see [Testing](./testing.md).

## Read and change preferences from your code

The [inbox manager](./reference.md#preferences-pause-and-quiet-time) reads and writes the same table:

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
- With [digests or notification hours](./digests-and-hours.md) on, it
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

## Pause notifications

While a user is paused, new inbox notifications are still stored and
counted, but they **arrive quietly**: no toast, no `onArrival`, and the
bell shows that notifications are paused.

### Turn pausing on

1. Run the `inbox_preferences` migration before you deploy, even without
   `preferences`: the pause is stored there (see
   [Getting started](./getting-started.md)). With pausing on and no table,
   every counts read fails until you migrate: the routes that answer
   counts fail (500), the shared prop is `null` and the realtime messages
   are dropped. A send still stores, with sound, and logs the error.
2. Add `pause: {}` to `config/inbox.ts`.
3. There is nothing to render. The panel and the list page offer the pause
   in their menu, show the paused line, and mark the bell (see
   [The pause on screen](#the-pause-on-screen)).

`pause.presets` are the choices of the menu, in order:

```ts
pause: { presets: [15, 60, 'tomorrow'] },
```

- A preset is a whole number of minutes (1 minute to 366 days), or
  `'tomorrow'` (8:00 the next day, in the browser's time zone).
- The default is `[30, 60, 120, 'tomorrow']`.
- A repeated preset is dropped.
- Anything else, an empty list, or `pause: true` fails at boot.

### What a pause does

- It quiets **everything except locked categories and `critical`
  notifications**, mentions included, with or without preferences.
- A quiet arrival is stored `quiet` and announced as
  `arrived { quiet: true }`, like a throttled one. A throttled arrival
  during a pause is quiet too.
- **Web push follows the inbox.** A quiet arrival is not pushed (see
  [Web push](./web-push.md)), and the push is dropped, not kept for the
  end of the pause. Locked and `critical` notifications push, unless
  `.quiet()` or the throttle made them quiet.
- A toast your code queues (`ctx.toast`) is not an arrival: it still
  shows.
- **The pause belongs to the person**, in every tenant: pausing in one
  tenant pauses the others. The user's other tabs in the same tenant see
  it at once (realtime and the tabs of the browser). Tabs in another
  tenant see it on their next read.
- **It ends by itself.** There is no scheduler: an ended pause reads as no
  pause everywhere, and an open tab clears its paused state at the end
  time with no request.
- A pause saved while pausing is off (`inbox.pause()` works either way)
  does nothing until pausing is turned on.
- If reading the pause fails during a send or a wake, the notification
  arrives with sound and the error is logged.

### Mail during a pause

**Without `digests`, only the inbox is paused.** Mail and the other
channels go out as usual. A class that must not mail during a pause has to
check `inbox.pausedUntil()` itself.

**With `digests` configured, mail waits for the end of the pause.** A
notification class with `withInboxRules()` and an inbox message keeps the
mail of a paused person (each channel of `digests.channels`). It sends it
when the pause ends, moved to the start of the person's notification
hours if the pause ends outside them. A category the person gets in a
digest waits for its digest, moved the same way.

What waited comes out as the package's **digest mail**, not as the
class's own mail: one mail that lists what waited ("You have N new
notifications"). You can brand it through `digests.notification`.

**The cost:** anything the class's own mail carries that its inbox
message does not (a one-time link, an attachment) never reaches the
person, because the digest lists the inbox message. A class whose mail
must arrive as written (a sign-in link, an invoice PDF) opts out with
`withInboxRules(Base, { hold: false })`, or uses a locked category or
`critical`.

Mail is held for every category, also without a category. Locked
categories, `critical`, a class without the mixin or without an inbox
message, a class with `{ hold: false }` and a send that names its own mail
target (`.via({ mail: { to } })`) still mail at once. The full list, and
why a faked `facteur:notification:sending` event matters, is in
[What is held, and what is mailed at once](./digests-and-hours.md#what-is-held-and-what-is-mailed-at-once).

### Snoozed items during a pause

A snooze that ends during a pause comes back quietly, by the same rule,
except for a locked category. A stored item keeps its message's category
but not whether it was critical, so a critical item wakes quietly. So does
an item locked only through the class's `notificationCategory()` (its
message carries another category, or none): it arrived with sound, and
wakes quietly.

### Pause from your code

<!-- mirror: tests/types/readme/pausing.ts -->

```ts
await inbox.pause(target, new Date(Date.now() + 60 * 60 * 1000)) // for an hour
await inbox.pausedUntil(target) // the Date it ends, or null
await inbox.resume(target) // true: a pause was running
```

- `pause()` throws `E_INBOX_INVALID_PAUSE` for an end that is not a valid
  date, is not in the future, or is more than **366 days** ahead.
- The end is kept in UTC on the person's settings row of
  `inbox_preferences` (tenant `''`).
- `pausedUntil()` answers `null` while pausing is off.
- The events are listed under [React to changes](#react-to-changes).

To offer the pause from your own UI, see the hooks in
[Custom UI](./custom-ui.md).

### The pause on screen

With `pause` in the config, the header of `<NotificationCenter>` (the
panel) and of `<NotificationList>` (the list page) offers the pause.
Without it, none of the following shows. See
[Components](./components.md) for the rest of these components.

- The "More actions" menu exists when "Archive all" **or** the pause is
  offered. It holds a group named "Pause notifications"
  (`role="group"`) with one item per preset, each with its end time. By
  default: "For 30 minutes", "For 1 hour", "For 2 hours" and "Until
  tomorrow".
- The group stays while paused: a choice moves the end. A number of
  minutes counts from the click. "Until tomorrow" sends the end it
  showed, or, if the menu stayed open past it, the next 8:00 from the
  store's clock.
- While paused, a line "Notifications paused until 3:30 PM" with a
  **Resume** button shows under the panel's title (on the list page,
  above the toolbar).
- Resume moves the focus to the menu button. When there is no menu, it
  moves to the panel or the page, or to the header itself (which takes
  `tabindex="-1"` only while pausing is offered).
- A separate screen-reader-only live region says "Notifications paused
  until …" when a pause starts or its end moves, and "Notifications
  resumed" when it ends (by Resume, at its end, or from another tab). It
  never says the state the page arrived with. It keeps its last
  announcement until the next change, so a screen reader browsing the
  header can find it next to the visible line.
- The bell is marked paused: the `paused` icon (a struck-through bell),
  `data-inbox-paused`, and the name "Notifications, 3 new, paused"
  (`inbox_bell_paused`).
- The times follow the store's estimate of the server's clock
  (`inbox.serverNow()`). So a browser clock that is wrong neither changes
  what the server quiets nor makes a pause click fail.
- The line and the bell leave at the end time by themselves. The server
  render and the hydration agree, even when the pause ended in between.

The same in React and Vue. In tests, query the pause by:

| Selector                                | Part                                            |
| --------------------------------------- | ----------------------------------------------- |
| `[data-inbox-pause-option="<preset>"]`  | A menu item (`30` or `tomorrow`)                |
| `[data-inbox-pause-time]`               | Its end time                                    |
| `[data-inbox-paused-until]`             | The paused line                                 |
| `[data-inbox-resume]`                   | The Resume button                               |
| `[data-inbox-pause-announcer]`          | The live region                                 |
| `[data-inbox-paused]`                   | The bell                                        |

## Routes

The routes sit under the package's route prefix (`/_notifications` by
default). See [Reference](./reference.md) for the full list.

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

See [Item lifecycle](./item-lifecycle.md) for `once()` and `key()`.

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

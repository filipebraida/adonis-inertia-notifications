---
title: The preferences screen
description: The NotificationPreferences component, its props and markup, and how to build the screen yourself.
---

# The preferences screen

`<NotificationPreferences>` is the table of preferences: a row per
category, a column per channel, a switch in each cell. Each switch is
saved as the user flips it. Put it on a settings page. It shows
nothing until preferences are configured: do
[Turn preferences on](./preferences.md#turn-preferences-on) first.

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
[Notification hours](./notification-hours.md)):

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
composable in Vue), described in
[Build a preferences screen](#build-a-preferences-screen-with-usepreferences).

## How the screen behaves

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

## The frequency menus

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

## Props

| Prop                    | Description                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `initial`               | `PreferencesResponse \| null`: the table the page already has (`inbox.preferencesFor()`), shown on the server and on the first render.                                                                                                                                                                                                                              |
| `hoursLabels`           | `NotificationHoursLabels`: the texts of the notification hours editor below the table (see [Notification hours](./notification-hours.md)).                                                                                                                                                                                                               |
| `hoursEditor`           | `false` leaves the notification hours editor out of the table, for a page that places `<NotificationHoursEditor>` itself (one editor per page). Defaults to `true`.                                                                                                                                                                                                  |
| `labels`                | `PreferencesLabels`: `title` (the caption), `category`, `locked`, `global`, `globalDescription`, `toggle` (`{category}`, `{channel}`), `toggleDisabled`, `channelOff`, `empty`, `loading`, `error`, `reloadFailed`, `retry`. Also the `PushLabels` of the device control (`pushDevice`, `pushOff`, `pushOn`, `pushTurnOn`, …, one per `inbox_push_*` text). The save toast reads the translations. |
| `classes`               | `PreferencesClasses`: `preferences` (the root), `table`, `head`, `group`, `row`, `label`, `description`, `badge`, `switch`, `error`, `push` (the device control), `select` (a frequency menu), `hours` (the hours editor), `time` (its time fields).                                                                                                                 |
| `locale`                | The language of the device list's times ("Active 5 minutes ago" and its full date) and of the weekday names of the hours editor below the table. The provider's by default. Under SSR, give it (or the provider's) from data both renders see, such as an Inertia shared prop (see [Notification hours](./notification-hours.md)).                      |
| `renderCategory(row)`   | Replaces the label, badge and description of a category (`PreferencesRow`: `key`, `label`, `description`, `locked`, `cells`).                                                                                                                                                                                                                                       |
| `renderGroup(group)`    | Replaces a group's heading (`{ key, label, description }`).                                                                                                                                                                                                                                                                                                         |
| `renderChannel(column)` | Replaces a channel's column heading (`{ key, label }`).                                                                                                                                                                                                                                                                                                             |
| `renderEmpty()`         | Replaces the text shown when every category is locked.                                                                                                                                                                                                                                                                                                              |

In Vue the props are the same (`:hours-editor`, `:hours-labels`), and the
render props are the slots `#category`, `#group`, `#channel` and `#empty`,
with the same argument.

## Markup and accessibility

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

## The web push control

While [web push](../delivery/web-push.md) is on and the browser supports it, the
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
[Show the device control](../delivery/web-push.md#show-the-device-control)).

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

## Styling and tests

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
| `[data-inbox-frequency="<category>"]` | A frequency menu. |
| `[data-inbox-frequency-reason="<category>"]` | A frequency menu's reason. |
| `[data-inbox-frequency-error="<category>"]` | A frequency menu's error. |
| `[data-inbox-push-device]`                   | The device control, with `data-state`        |
| `[data-inbox-push-device-button]`            | Its button                                   |
| `[data-inbox-push-other-device="<id>"]`      | Another device                               |
| `[data-inbox-push-other-device-remove]`      | Its Remove button                            |

For tests of the server side, see
[Test preferences and the pause](../operate/testing.md#test-preferences-and-the-pause).

## Build a preferences screen with `usePreferences`

`usePreferences` is the store `<NotificationPreferences>` is built on. Every component shares
it.

<!-- react -->

**React**

<!-- mirror: tests/types/readme/preference_switch.tsx -->

```tsx
import { usePreferences } from 'adonis-inertia-notifications/react'

function MailSwitch({ category }: { category: string }) {
  const { enabled, data, setPreference } = usePreferences()
  const entry = data?.categories.find((candidate) => candidate.key === category)
  // Preferences off, the table not loaded yet, or no mail for this category.
  if (!enabled || !entry || !('mail' in entry.channels)) return null
  const on = entry.channels.mail
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-disabled={entry.locked}
      onClick={() => {
        if (!entry.locked) void setPreference(category, 'mail', !on)
      }}
    >
      Email
    </button>
  )
}
```

<!-- vue -->

**Vue**

```vue
<script setup lang="ts">
import { computed } from 'vue'
import { usePreferences } from 'adonis-inertia-notifications/vue'

const props = defineProps<{ category: string }>()
const { enabled, data, setPreference } = usePreferences()
const entry = computed(() =>
  data.value?.categories.find((candidate) => candidate.key === props.category)
)

function flip() {
  const current = entry.value
  if (current && !current.locked) {
    void setPreference(props.category, 'mail', !current.channels.mail)
  }
}
</script>

<template>
  <!-- Preferences off, the table not loaded yet, or no mail for this category. -->
  <button
    v-if="enabled && entry && 'mail' in entry.channels"
    type="button"
    role="switch"
    :aria-checked="entry.channels.mail"
    :aria-disabled="entry.locked"
    @click="flip"
  >
    Email
  </button>
</template>
```

<!-- /framework -->

`usePreferences({ initial? })` returns:

| Field                                  | Description                                                                                                                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `enabled`                              | Whether the app offers preferences (the shared prop's `preferences`). While `false` nothing loads: the routes answer 404.                                                          |
| `status`                               | `'idle' \| 'loading' \| 'ready' \| 'error'`. `'loading'` only while there is no table yet. A failed reload is `'error'` with `data` kept.                                           |
| `data`                                 | The table (`PreferencesResponse`), or `null`. With `initial`, the table given until the store has its own.                                                                          |
| `reloading`                            | A load runs while a table shows (a retry, the reload after mount).                                                                                                                  |
| `setPreference(category, channel, on)` | Turns a category on or off on a channel, shown at once. One request per switch at a time, the newest value last. A failure puts the saved value back, with the error toast. Never rejects. |
| `setChannel(channel, on)`              | The same for a channel's own switch. Ignored for a channel without one.                                                                                                             |
| `setFrequency(category, frequency)`    | The digest frequency of a category, with the browser's zone. Ignored without `frequencies`, for a category without one, or for a frequency not offered.                             |
| `setNotificationHours(change)`         | `{ enabled?, days? }`: turns the hours on or off and changes the given days, with the browser's zone. Only what differs from the table is sent. Ignored without `notificationHours`. |
| `invalid`                              | What the server refused of the last frequency or hours saves, by control (`frequency:<category>`, `hours:<day>`, `hours`, `timezone`). Absent while nothing is refused.             |
| `reload()`                             | Reads the table again (the retry of an error).                                                                                                                                      |

- It loads the table when it mounts, while `enabled`. Components that mount
  together (the table and a standalone hours editor) share that one load.
- Locked categories, channels a category does not offer and unchanged
  values send nothing.
- A change of user (another identity in the shared prop, a logout) forgets
  the table and drops the answers still on their way.
- Outside a component the same store is
  `getNotificationsClient()!.preferences`: `load()`, `loadOnce()`,
  `hydrate(table)`, `setPreference()`, `setChannel()`, `setFrequency()`,
  `setNotificationHours()`, `getState()`, `subscribe()`.

For a table of your own, `./client` exports the pieces the component
renders:

| Function                               | Returns                                                                                                                                               |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `receives(data, category, channel)`    | Whether that category gets that channel, as the server decides it. A locked category, an unknown category or a channel not offered answer `true`.     |
| `isLocked(data, category)`             | Whether the category is locked.                                                                                                                       |
| `preferencesTable(data, labels?)`      | The columns, the "All notifications" row and the sections with their cells, aligned, each with its accessible name and the reason it is disabled.    |
| `preferencesView(enabled, state, labels?)` | Which of loading, error, empty or the table to show.                                                                                              |

The digest and notification hours helpers are listed in
[The framework-free core](../interface/build-your-own.md#use-the-framework-free-core).

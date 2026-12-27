---
title: Notification hours
description: Let users set the hours they accept notifications in, with time zones and the ready-made editor.
---

# Notification hours

Notification hours let each user choose when notifications may disturb them.
They need Luxon and [preferences](./preferences.md); to hold mail outside the
hours, also [digests](./digests.md#turn-on-digests).

## Set notification hours

Each user may set the hours they accept notifications in, per weekday.
Outside them:

- new inbox notifications **arrive quietly**: stored and counted, but no
  toast, no sound and no push, as during a [pause](./pause-snooze-mute.md#what-a-pause-does);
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
  [preferences](./preferences.md): each user turns their hours on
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

## Changing the frequency, the zone or the hours

A change of the frequency or the zone moves what is held to the next digest
of the new choice. A pause, a resume and an hours change move it past the
pause and into the hours. Each change moves only what no sender has claimed
yet. A digest already due (during a pause, for example) moves to the next
one on a frequency or zone change: a user can put off their digest by at
most one period per change of their own.

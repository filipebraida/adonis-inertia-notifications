---
title: Pause, snooze and mute
description: Let users pause notifications for a while, snooze one item until later, or mute a thread.
---

# Pause, snooze and mute

Three ways for a user to get fewer interruptions: pause every notification
for a while, snooze one item until later, or mute one thread. Pausing is off
until you turn it on; snoozing and muting are on.

## Pause notifications

While a user is paused, new inbox notifications are still stored and
counted, but they **arrive quietly**: no toast, no `onArrival`, and the
bell shows that notifications are paused.

### Turn pausing on

1. Run the `inbox_preferences` migration before you deploy, even without
   `preferences`: the pause is stored there (see
   [Getting started](../start/getting-started.md)). With pausing on and no table,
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
  [What pushes and what does not](../delivery/web-push.md#what-pushes-and-what-does-not)), and the push is dropped, not kept for the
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

A pause costs one small query per counts read while pausing is on, and
nothing while it is off.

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
[What is held, and what is mailed at once](./digests.md#what-is-held-and-what-is-mailed-at-once).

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
- The events are listed under [React to changes](./preferences.md#react-to-changes).
- The routes are `POST /pause` and `POST /resume`: see
  [Mutes, preferences and pause](../reference/routes.md#mutes-preferences-and-pause).

To offer the pause from your own UI, see
[Pause from your own UI](../interface/item-actions.md#pause-from-your-own-ui).

### The pause on screen

With `pause` in the config, the header of `<NotificationCenter>` (the
panel) and of `<NotificationList>` (the list page) offers the pause.
Without it, none of the following shows. See [The bell](../interface/bell.md) and
[The notifications page](../interface/notifications-page.md) for the rest of
these components.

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

### The pause on the wire

While pausing is on, every `counts` (each answer, each
realtime message, the shared prop) carries `pausedUntil`: the end as ISO,
or `null`. The client takes the newest counts by their `at`, so a late
answer never undoes a newer pause. While pausing is off the field is not
there, and the shared prop has no `pause` key.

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
a zone is refused with a 422. See [Routes](../reference/routes.md) for all routes.

### Limits of a snooze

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
[`withInboxRules()`](../sending/repeats.md#apply-the-rules-to-every-channel-withinboxrules) on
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

### Limits of a mute

- A group is at most 255 characters. `mute()`, `unmute()` and
  `InboxMessage.group()` throw `E_INBOX_FIELD_TOO_LONG` above that.
- Muting twice is the same as muting once.
- There is no batch mute.
- To turn muting off, set `actions: { mute: false }`. The mute routes then
  answer 404, the controls are hidden, and the stored mutes stop applying:
  sends are stored again and items show as not muted. The rows of
  `inbox_mutes` stay, and come back into force when muting is turned on.

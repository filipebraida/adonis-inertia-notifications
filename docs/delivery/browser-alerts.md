---
title: Browser alerts
description: The unread count in the tab title and app icon, a sound and system notifications while the app is open.
---

# Browser alerts

For a user who has the app open but looks at something else: the unread
count in the tab's title and on the installed app's icon, a sound, and a
system notification when something arrives. All are off until you turn them
on. To reach a user whose tabs are all closed, see
[Web push](./web-push.md).

<!-- mirror: tests/types/readme/browser_alerts.ts -->

```ts
initNotifications({
  parts: allParts({
    realtime: transmitRealtime(),
    alerts: {
      titleCount: true, // "(3) Dashboard"
      appBadge: true, // the count on the installed app's icon
      desktopNotifications: true, // after the user allowed them (below)
      sound: true, // the built-in chime, or '/sounds/ping.mp3'
    },
  }),
})
```

| Option                 | Default | What the user gets |
| ---------------------- | ------- | ------------------ |
| `titleCount`           | `false` | The unread count in front of the tab's title: "(3) Dashboard", or "(99+) Dashboard" above 99. The plain title at 0. Text: `inbox_title_count`. |
| `appBadge`             | `false` | The unread count on the app's icon (`navigator.setAppBadge`). Cleared at 0 and on logout. Only for an installed app (a PWA); elsewhere nothing happens. |
| `desktopNotifications` | `false` | A system notification for each arrival while no tab of the app is visible, once the user allowed notifications. Under `push.preview: 'generic'` it shows the generic title alone, as a push does. |
| `sound`                | `false` | A sound for each arrival, also while the tab is visible. `true` plays a built-in two-note chime (no file to ship). A string is the URL of your own audio file. |
| `soundInterval`        | `2000`  | At most one sound per this many ms: a burst of arrivals plays once (the toasts and the count still show each one). `0` plays every one. |

With parts of your own, list `alerts({ ... })` from
`adonis-inertia-notifications/client/alerts`, with the same options, after
`counts()` and `item()`. With `push()` too, the system notifications go
through the push worker, so a click on one behaves as on a push.

Only arrivals in real time make a sound or a system notification: they need
the `realtime` part (see [Turn on realtime with Transmit](./realtime.md#turn-on-realtime-with-transmit)). Without it,
the title and the badge still follow the counts that pages and `poll`
bring, but nothing plays or pops up.

In Vue the parts are the same: `initNotifications()` comes from
`adonis-inertia-notifications/vue`.

## Ask for permission and let users mute

Nothing asks for the notification permission on page load: browsers
penalize or hide such prompts. Call `requestNotificationPermission()` from
a click. It resolves to:

| Value       | Meaning |
| ----------- | ------- |
| `'granted'` | The user allowed notifications. |
| `'denied'`  | The user refused, or the browser has no notifications (an insecure origin, some mobile browsers). |
| `'default'` | The user closed the prompt without an answer. |

Once the user refused, only the user can undo it, in the browser's site
settings. Hide your button and tell them where to look.

The package has no mute setting of its own. The switch below is yours: it
keeps the choice (here in `localStorage`) and passes `sound: false` through
`configure()`. Call `applyMuted()` once after `initNotifications()`, so a
muted user stays muted on the next visit. You can do the same for
`desktopNotifications`.

<!-- react -->

**React**

<!-- mirror: tests/types/readme/alerts_controls.tsx -->

```tsx
import { useEffect, useState } from 'react'
import {
  getNotificationsClient,
  requestNotificationPermission,
} from 'adonis-inertia-notifications/react'

// Asks from a click: browsers refuse (or hide) a prompt that comes on load.
// The permission is read after hydration, so the server render matches.
function AllowNotificationsButton() {
  const [permission, setPermission] = useState<NotificationPermission>('denied')
  useEffect(() => {
    if (typeof Notification === 'function') setPermission(Notification.permission)
  }, [])
  if (permission !== 'default') return null // granted, or the browser said no
  return (
    <button
      type="button"
      onClick={async () => setPermission(await requestNotificationPermission())}
    >
      Show notifications on this computer
    </button>
  )
}

// The mute switch is the app's: it keeps the choice and turns the sound off.
const MUTED = 'notifications-muted'
const SOUND = true // or '/sounds/ping.mp3'

function readMuted() {
  try {
    return localStorage.getItem(MUTED) === '1'
  } catch {
    return false // no storage (the server, a blocked private window): not muted
  }
}

// Call once at startup, after `initNotifications()`.
export function applyMuted() {
  getNotificationsClient()?.configure({ alerts: { sound: readMuted() ? false : SOUND } })
}

function MuteToggle() {
  const [muted, setMuted] = useState(false)
  useEffect(() => setMuted(readMuted()), [])
  const toggle = () => {
    try {
      localStorage.setItem(MUTED, muted ? '0' : '1')
    } catch {}
    getNotificationsClient()?.configure({ alerts: { sound: muted ? SOUND : false } })
    setMuted(!muted)
  }
  return (
    <button type="button" aria-pressed={muted} onClick={toggle}>
      {muted ? 'Unmute' : 'Mute'}
    </button>
  )
}
```

<!-- vue -->

**Vue**

```ts
// inertia/muted.ts: the mute switch is the app's
import { getNotificationsClient } from 'adonis-inertia-notifications/vue'

const MUTED = 'notifications-muted'
const SOUND = true // or '/sounds/ping.mp3'

export function readMuted() {
  try {
    return localStorage.getItem(MUTED) === '1'
  } catch {
    return false // no storage (the server, a blocked private window): not muted
  }
}

// Call once at startup, after `initNotifications()`.
export function applyMuted() {
  getNotificationsClient()?.configure({ alerts: { sound: readMuted() ? false : SOUND } })
}

export function setMuted(muted: boolean) {
  try {
    localStorage.setItem(MUTED, muted ? '1' : '0')
  } catch {}
  getNotificationsClient()?.configure({ alerts: { sound: muted ? false : SOUND } })
}
```

```vue
<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { requestNotificationPermission } from 'adonis-inertia-notifications/vue'
import { readMuted, setMuted } from '~/muted'

// Asks from a click: browsers refuse (or hide) a prompt that comes on load.
// The permission is read once mounted, so the server render matches.
const permission = ref<NotificationPermission>('denied')
const muted = ref(false)

onMounted(() => {
  if (typeof Notification === 'function') permission.value = Notification.permission
  muted.value = readMuted()
})

async function allow() {
  permission.value = await requestNotificationPermission()
}

function toggleMute() {
  muted.value = !muted.value
  setMuted(muted.value)
}
</script>

<template>
  <button v-if="permission === 'default'" type="button" @click="allow">
    Show notifications on this computer
  </button>
  <button type="button" :aria-pressed="muted" @click="toggleMute">
    {{ muted ? 'Unmute' : 'Mute' }}
  </button>
</template>
```

<!-- /framework -->

Change any alert option while the page runs with
`getNotificationsClient()?.configure({ alerts: { ... } })`. An option you
leave out keeps its value.

## What the system notification does

A click on it brings the tab to the front, marks the notification read and
visits its url, like a click on its row.

It closes by itself when:

- its notification is read, archived, deleted, retracted, snoozed or
  completed, in this tab, in another tab, or on another device (through
  real time);
- its item comes back on top under a new id;
- nothing is unread any more;
- the user switches or logs out;
- you turn `desktopNotifications` off;
- the client is destroyed.

After a user switch, or once `desktopNotifications` is off, a click on a
notification shown before opens nothing.

Its tag is the item's thread (`pushTagOf(item)`, see
[The tag](./push-behavior.md#the-tag-what-replaces-what-on-a-device)). A newer notification
of the same thread replaces it on screen, and so does a push of that
thread. It still closes by the item it shows, never by the tag alone.

**With web push on.** When the package's push worker is active in this
browser (the user turned [web push](./web-push.md#turn-on-web-push) on here), the system
notification is shown through the worker's registration instead of
`new Notification`. It can then also show on Android (not yet tried on a
device), and its click goes the way of a push's click (the worker asks the
tab to open the item). Without the worker, a page on Android cannot show a
system notification: nothing pops up there, but the sound still plays.

## Word the title count your way

The count is added in the browser only; the server renders the page's own
title. Inertia replaces the `<title>` element on visits, so the client
watches the `<head>` and puts the count back in front of the new title:
"(3) Settings - App" after a visit to Settings. It writes only when the
title changes, so it never loops with Inertia. Reading the notifications,
here or in another tab, lowers the count at once.

The text is the translation `inbox_title_count` (default
`({count}) {title}`):

| Placeholder | Value |
| ----------- | ----- |
| `{count}`   | The count as the badge shows it ("99+") |
| `{number}`  | The count itself |
| `{title}`   | The page's title |

Plural forms pick by `number`; a function gets both:

```ts
setTranslations({ inbox_title_count: ({ number, title }) => `${title} • ${number} unread` })
```

## Limits of the alerts

**Quiet arrivals.** During a pause, a throttled burst or a `.quiet()` send,
the notification is counted and listed but not announced. The title and
the badge go up ("(4) Dashboard"); there is no toast, no sound and no
system notification. A pause never quiets locked categories and
`critical` notifications: they sound and pop up during a pause. `.quiet()`
and a category's throttle still make them quiet. The same rule decides a
[push](./web-push.md#what-pushes-and-what-does-not). See
[Pause, snooze and mute](../people/pause-snooze-mute.md) and
[Replace, collapse and throttle](../sending/repeats.md) for pause and throttle.

**One tab alerts, not every tab.** Transmit delivers each arrival to each
open tab; tabs never relay arrivals. So the tabs of a browser elect one tab
with a Web Lock named `adonis-inertia-notifications`:

- A tab that comes to the front takes over.
- When the elected tab closes, a waiting tab follows.
- An elected tab that goes to the background keeps the lock and tells the
  other tabs (on the `BroadcastChannel` of the same name). A visible window
  of the app then takes over (with two windows side by side: the one still
  on screen). With every tab hidden, it keeps the lock.

So the elected tab is a visible one whenever the user can see the app.
Three tabs, one arrival: one sound, one system notification. The elected
tab plays the sound, visible or not, once the user has clicked or typed in
it. It shows the system notification only while it is hidden, which means
no tab of the app is visible; otherwise the user sees the toast and the
count.

The election does not check whether the user ever clicked in a tab. A
second window the user never clicked in (one restored with the browser, a
window left open on another screen) can take the election when the window
the user works in goes to the background. It stays silent until the user
clicks in it, and the arrival shows only as its toast and count there.

Without Web Locks (a site served over plain `http://` other than
`localhost`, or a browser that blocks the site's data), every visible tab
alerts and the hidden ones stay silent, so two windows side by side both
play the sound. System notifications need HTTPS anyway.

The message to the other tabs is the only difference from
inertiaui/notifications, where a minimized window keeps the election while
another one is in front. Without `BroadcastChannel` the behaviour is the
same as there.

**Sound and autoplay.** Browsers only play sound in a tab the user has
interacted with (a click, a key). Until then the tab stays silent: the
sound is skipped, not delayed, so it never plays late. Chromium and Safari
report this through `navigator.userActivation`; when a browser blocks the
sound anyway, the package ignores it. So right after opening a tab from a
bookmark, or in a tab restored with the browser, the first arrivals are
silent until the user clicks somewhere in the page.

The `soundInterval` counts only sounds that played: a sound the browser
refused does not use it up. The tabs of the device share the interval
through `localStorage`, so when the election moves to another tab, that tab
stays quiet until the interval has passed. With `localStorage` blocked
(some private windows), each tab keeps its own interval, and a tab that
just took over may play again within it. A user switch starts the interval
over.

**Cost and server render.** With no option on, nothing is attached: no
listener, no observer, no lock, no audio object, and the title is never
touched. On the server render the alerts do nothing.

**Two copies of the package.** A window runs one set of alerts. If a second
copy of the package turns one on (two bundles, a hot reload), it replaces
the first, so the title never shows the count twice. A copy with every
alert off changes nothing.

**What was checked.** The alerts' behaviour (the election between real
tabs, autoplay, closing from the page) was checked in a real Chromium.
Other browsers rest on reading, as for web push: see
[Browser support and what was verified](./push-behavior.md#browser-support-and-what-was-verified).

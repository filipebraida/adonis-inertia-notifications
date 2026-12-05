# Browser alerts and web push

The package can tell users about a new notification outside the page, on
two levels. Pick one, or turn on both: they are separate options.

|                     | Browser alerts                                         | Web push                                                  |
| ------------------- | ------------------------------------------------------ | --------------------------------------------------------- |
| When the user sees it | While a tab of the app is open, even in the background | Even with every tab of the app closed                   |
| What the user gets  | The count in the tab title and on the app icon, a sound, a system notification | A system notification on each device where they turned push on |
| Server setup        | None                                                   | VAPID keys, a table, `.push()` on each message            |
| Client setup        | The `alerts` option of `initNotifications()`           | A device control where the user clicks "Turn on"          |
| Service worker      | No                                                     | Yes, the package serves it                                |

Both are off until you turn them on.

## Browser alerts

For a user who has the app open but looks at something else: the unread
count in the tab's title and on the installed app's icon, a sound, and a
system notification when something arrives.

<!-- mirror: tests/types/readme/browser_alerts.ts -->

```ts
initNotifications({
  realtime: transmitAdapter(new Transmit({ baseUrl: window.location.origin })),
  alerts: {
    titleCount: true, // "(3) Dashboard"
    appBadge: true, // the count on the installed app's icon
    desktopNotifications: true, // after the user allowed them (below)
    sound: true, // the built-in chime, or '/sounds/ping.mp3'
  },
})
```

| Option                 | Default | What the user gets |
| ---------------------- | ------- | ------------------ |
| `titleCount`           | `false` | The unread count in front of the tab's title: "(3) Dashboard", or "(99+) Dashboard" above 99. The plain title at 0. Text: `inbox_title_count`. |
| `appBadge`             | `false` | The unread count on the app's icon (`navigator.setAppBadge`). Cleared at 0 and on logout. Only for an installed app (a PWA); elsewhere nothing happens. |
| `desktopNotifications` | `false` | A system notification for each arrival while no tab of the app is visible, once the user allowed notifications. Under `push.preview: 'generic'` it shows the generic title alone, as a push does. |
| `sound`                | `false` | A sound for each arrival, also while the tab is visible. `true` plays a built-in two-note chime (no file to ship). A string is the URL of your own audio file. |
| `soundInterval`        | `2000`  | At most one sound per this many ms: a burst of arrivals plays once (the toasts and the count still show each one). `0` plays every one. |

Only arrivals in real time make a sound or a system notification: they need
the `realtime` option (see [Turn on realtime with Transmit](./realtime.md#turn-on-realtime-with-transmit)). Without it,
the title and the badge still follow the counts that pages and `poll`
bring, but nothing plays or pops up.

In Vue the option is the same: `initNotifications()` comes from
`adonis-inertia-notifications/vue`.

### Ask for permission and let users mute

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

**Vue**

```vue
<script setup lang="ts">
import { onMounted, ref } from 'vue'
import {
  getNotificationsClient,
  requestNotificationPermission,
} from 'adonis-inertia-notifications/vue'

// Asks from a click: browsers refuse (or hide) a prompt that comes on load.
// The permission is read once mounted, so the server render matches.
const permission = ref<NotificationPermission>('denied')
const MUTED = 'notifications-muted'
const SOUND = true // or '/sounds/ping.mp3'
const muted = ref(false)

onMounted(() => {
  if (typeof Notification === 'function') permission.value = Notification.permission
  try {
    muted.value = localStorage.getItem(MUTED) === '1'
  } catch {} // no storage (a blocked private window): not muted
})

async function allow() {
  permission.value = await requestNotificationPermission()
}

function toggleMute() {
  try {
    localStorage.setItem(MUTED, muted.value ? '0' : '1')
  } catch {}
  getNotificationsClient()?.configure({ alerts: { sound: muted.value ? SOUND : false } })
  muted.value = !muted.value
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

Change any alert option while the page runs with
`getNotificationsClient()?.configure({ alerts: { ... } })`. An option you
leave out keeps its value.

### What the system notification does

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
[The tag](#the-tag-what-replaces-what-on-a-device)). A newer notification
of the same thread replaces it on screen, and so does a push of that
thread. It still closes by the item it shows, never by the tag alone.

**With web push on.** When the package's push worker is active in this
browser (the user turned [web push](#turn-on-web-push) on here), the system
notification is shown through the worker's registration instead of
`new Notification`. It can then also show on Android (not yet tried on a
device), and its click goes the way of a push's click (the worker asks the
tab to open the item). Without the worker, a page on Android cannot show a
system notification: nothing pops up there, but the sound still plays.

### Word the title count your way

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

Use a function for plurals:

```ts
setTranslations({ inbox_title_count: ({ number, title }) => `${title} • ${number} unread` })
```

### Details and limits of the alerts

**Quiet arrivals.** During a pause, a throttled burst or a `.quiet()` send,
the notification is counted and listed but not announced. The title and
the badge go up ("(4) Dashboard"); there is no toast, no sound and no
system notification. A pause never quiets locked categories and
`critical` notifications: they sound and pop up during a pause. `.quiet()`
and a category's throttle still make them quiet. The same rule decides a
[push](#what-pushes-and-what-does-not). See
[Preferences and pause](./preferences-and-pause.md) and
[Item lifecycle](./item-lifecycle.md) for pause and throttle.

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
`localhost`), every visible tab alerts and the hidden ones stay silent, so
two windows side by side both play the sound. System notifications need
HTTPS anyway.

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
[Browser support and what was verified](#browser-support-and-what-was-verified).

## Turn on web push

Web push is for a user who closed the app. A notification shows on the
devices where they turned push on (a laptop's browser, an Android phone,
an iPhone app on the Home Screen), even with no tab of the app open.

Each push is a stored inbox notification. The server encrypts it for each
device and sends it through that browser's push service (Google's for
Chrome, Mozilla's for Firefox, Apple's for Safari). The package's service
worker shows it. A click opens the app on the item and marks it read.

Push is off until you configure it. Without a `push` block in
`config/inbox.ts`, nothing is read on a send, the push routes answer 404,
the shared prop has no `push` key, and no service worker is registered.

1. **Generate the keys.** `node ace inbox:push:vapid` prints a new VAPID
   key pair as three env lines, the declarations for `start/env.ts` and
   the `push` block. It writes no file. Put the three lines in your
   environment (`.env` locally, your deploy's secrets in production).
   Replace the subject with a `mailto:` address or an `https://` URL of
   your own:

   ```sh
   VAPID_PUBLIC_KEY=<the public key it printed>
   VAPID_PRIVATE_KEY=<the private key it printed>
   VAPID_SUBJECT=mailto:ops@your-domain.com
   ```

   The private key is a secret: keep it out of version control and logs.
   Use the same pair on every server and in every environment that sends
   to the same devices (see [Keys](#keys-rotation-and-environments)). Add
   the three names, without values, to your `.env.example`
   (`VAPID_PUBLIC_KEY=`, `VAPID_PRIVATE_KEY=`, `VAPID_SUBJECT=`), so the
   next machine and the deploy know they exist.

2. **Declare them** as optional, so a machine without them boots (push is
   then off there):

   <!-- mirror: tests/types/readme/push_env.ts -->

   ```ts
   // start/env.ts
   import { Env } from '@adonisjs/core/env'

   export default await Env.create(new URL('../', import.meta.url), {
     // ...your other variables
     // Optional: a machine without them boots with push off.
     VAPID_PUBLIC_KEY: Env.schema.string.optional(),
     VAPID_PRIVATE_KEY: Env.schema.string.optional(),
     VAPID_SUBJECT: Env.schema.string.optional(),
   })
   ```

3. **Configure `push`**, and add a push column to the preferences so users
   choose which categories reach their devices:

   <!-- mirror: tests/types/readme/push_config.ts -->

   ```ts
   // config/inbox.ts
   import env from '#start/env'
   import { defineConfig } from 'adonis-inertia-notifications'

   export default defineConfig({
     categories: {
       invoices: { label: 'Invoices' },
       account: { label: 'Account and security', locked: true },
     },
     preferences: {
       channels: {
         inbox: { label: 'In the app' },
         // The push column: a switch per category for the pushes.
         push: { label: 'Push', via: ['push'] },
       },
     },
     push: {
       publicKey: env.get('VAPID_PUBLIC_KEY'),
       privateKey: env.get('VAPID_PRIVATE_KEY'),
       subject: env.get('VAPID_SUBJECT'),
     },
   })
   ```

   The push column is optional, and the package adds none for you.
   Without it, pushes follow the in-app choice alone: every `.push()` of a
   category the user receives in the app is pushed. The column shows in
   the table only while push is on (the three keys set).

   `via: ['push']` names web push, which exists only while the `push`
   block is there. A column that covers `push` without the block is a boot
   error; a block whose three values are empty is not.

   Adding a `preferences` block turns the whole preferences feature on:
   the preferences screen, its routes and the `inbox_preferences` table.
   To keep preferences off, leave the `preferences` block out. See
   [Preferences and pause](./preferences-and-pause.md).

4. **Run the migration.** The package's migration creates the
   `inbox_push_subscriptions` table:

   ```sh
   node ace configure adonis-inertia-notifications
   node ace migration:run
   ```

   When the table is missing, `node ace configure
   adonis-inertia-notifications` adds a migration that creates it (once).

5. **Ask for a push** with `.push()` on each message that should reach a
   closed app:

   <!-- mirror: tests/types/readme/push_message.ts -->

   ```ts
   // app/notifications/invoice_paid.ts
   import { Notification } from '@facteurjs/adonisjs/types'
   import { InboxMessage } from 'adonis-inertia-notifications'

   export default class InvoicePaid extends Notification<User, { invoice: Invoice }> {
     static options = { name: 'InvoicePaid', category: 'invoices', deliverBy: { inbox: true } }

     asInboxMessage() {
       return InboxMessage.make('Invoice {number} paid', { number: this.params.invoice.number })
         .from(this)
         .url(`/invoices/${this.params.invoice.id}`)
         .push() // also on the user's devices, once stored
     }
   }
   ```

6. **Show the device control.** `<NotificationPreferences>` shows it below
   the table: "Push notifications on this device", a "Turn on for this
   device" button, and the user's other devices. Nothing else is needed on
   the client: `initNotifications()` reads the `push` key of the shared
   prop. To put the control elsewhere, see
   [Show the device control](#show-the-device-control).

7. **Check it.** `node ace inbox:push:check` checks each part (the keys,
   the subject, the table, the worker route, the push column, the base of
   the links) and says how to fix what fails. Then turn push on in a
   browser, close every tab of the app, and run
   `node ace inbox:push:test <user id>`. The test push should show.

   Run `node ace inbox:push:check` in your production deploy too. With
   the three variables all unset, the app boots with push off and says so
   in one boot log line only. The check exits with 1 then, so a deploy
   that forgot them fails instead.

`node ace inbox:push:check` passes and nothing shows? See
[Troubleshooting](#troubleshooting).

## Show the device control

The device control lets the user turn push on and off for this browser and
see their other devices. `<NotificationPreferences>` shows it below its
table; while preferences are off it shows the device section alone (the
control and the other devices, no table). To put the control anywhere
else, render `<PushDevices />`.

**React**

```tsx
import { PushDevices } from 'adonis-inertia-notifications/react'

export default function DevicesSettings() {
  return <PushDevices />
}
```

**Vue**

```vue
<script setup lang="ts">
import { PushDevices } from 'adonis-inertia-notifications/vue'
</script>

<template>
  <PushDevices />
</template>
```

The control hides while the app sends no pushes or the browser has no web
push. Its props are the same as the device section of
`<NotificationPreferences>`:

| Prop      | Type | Description |
| --------- | ---- | ----------- |
| `labels`  | `PushLabels` | Texts, in place of the `inbox_push_*` translations (below). |
| `classes` | `{ push?, label?, description? }` | Class names added to its parts: `push` on the section, `label` and `description` on its texts. |
| `locale`  | `string` | The locale of "Active 5 minutes ago" for the other devices. The provider's when left out. |

| Label                   | Translation key                  | Default text |
| ----------------------- | -------------------------------- | ------------ |
| `pushDevice`            | `inbox_push_device`              | Push notifications on this device |
| `pushOff`               | `inbox_push_off`                 | Off. Turn them on to get notifications on this device, even when the app is closed. |
| `pushOn`                | `inbox_push_on`                  | On. This device gets the categories you chose for push notifications. |
| `pushTurnOn`            | `inbox_push_turn_on`             | Turn on for this device |
| `pushTurnOff`           | `inbox_push_turn_off`            | Turn off |
| `pushTurningOn`         | `inbox_push_turning_on`          | Turning on… |
| `pushTurningOff`        | `inbox_push_turning_off`         | Turning off… |
| `pushBlocked`           | `inbox_push_blocked`             | Notifications are blocked for this site. Allow them in your browser's site settings to turn on push notifications. |
| `pushHomeScreen`        | `inbox_push_home_screen`         | On iPhone and iPad, push notifications only work from the Home Screen. Tap Share, choose Add to Home Screen, and open the app from there. |
| `pushInsecure`          | `inbox_push_insecure`            | Push notifications need a secure connection. Open this site over HTTPS to turn them on. |
| `pushBrave`             | `inbox_push_brave`               | Brave blocks push notifications until you turn on "Use Google services for push messaging" in its privacy settings. Turn it on, then try again. |
| `pushFailed`            | `inbox_push_failed`              | Push notifications could not be turned on for this device. |
| `pushFailedOff`         | `inbox_push_failed_off`          | Push notifications could not be turned off for this device. |
| `pushRetry`             | `inbox_push_retry`               | Try again |
| `pushDevices`           | `inbox_push_devices`             | Other devices with push notifications |
| `pushDeviceName`        | `inbox_push_device_name`         | {browser} on {platform} |
| `pushDeviceUnknown`     | `inbox_push_device_unknown`      | Unknown browser |
| `pushDeviceActive`      | `inbox_push_device_active`       | Active {time} |
| `pushDeviceActiveNow`   | `inbox_push_device_active_now`   | Active just now |
| `pushDeviceRemove`      | `inbox_push_device_remove`       | Remove |
| `pushDeviceRemoveLabel` | `inbox_push_device_remove_label` | Remove {device} (the button's accessible name) |
| `pushRemoveFailed`      | `inbox_push_remove_failed`       | The device could not be removed. (a toast) |

See [Translate the components into another language](./translations-and-icons.md#translate-the-components-into-another-language)
to change the texts for every locale.

## Build your own control with `usePush`

`usePush()` gives web push on this device, for a control of your own. The
built-in device control is built on it. Every component shares one store;
outside a component, use `getNotificationsClient().push`.

**React**

<!-- mirror: tests/types/readme/use_push.tsx -->

```tsx
import { usePush } from 'adonis-inertia-notifications/react'

// A control of your own, for a page without <NotificationPreferences>.
export function PushOnThisDevice() {
  const push = usePush()
  // null: the app sends no pushes, or this browser has no web push.
  if (push.deviceState === null) return null
  if (push.reason === 'blocked') {
    return <p>Notifications are blocked: allow them in the site settings.</p>
  }
  if (push.reason === 'home-screen' || push.reason === 'insecure') return null
  return (
    <button
      type="button"
      aria-disabled={push.busy}
      // From the click: enable() asks for the permission first.
      onClick={() => void (push.subscribed ? push.disable() : push.enable())}
    >
      {push.subscribed ? 'Turn off on this device' : 'Turn on on this device'}
    </button>
  )
}
```

**Vue**

In Vue, `usePush()` is a composable: each field is a read-only ref. Call it
in `setup`.

```vue
<script setup lang="ts">
import { usePush } from 'adonis-inertia-notifications/vue'

// A control of your own, for a page without <NotificationPreferences>.
const { deviceState, reason, subscribed, busy, enable, disable } = usePush()

// From the click: enable() asks for the permission first.
const toggle = () => void (subscribed.value ? disable() : enable())
</script>

<template>
  <!-- deviceState null: the app sends no pushes, or this browser has no web push. -->
  <template v-if="deviceState !== null">
    <p v-if="reason === 'blocked'">
      Notifications are blocked: allow them in the site settings.
    </p>
    <button
      v-else-if="reason !== 'home-screen' && reason !== 'insecure'"
      type="button"
      :aria-disabled="busy"
      @click="toggle"
    >
      {{ subscribed ? 'Turn off on this device' : 'Turn on on this device' }}
    </button>
  </template>
</template>
```

| Field              | Description |
| ------------------ | ----------- |
| `available`        | The app sends pushes (the shared prop has `push`). |
| `supported`        | This browser can receive pushes. |
| `permission`       | The browser's notification permission: `'default'`, `'granted'` or `'denied'`. |
| `subscribed`       | This device receives the signed-in user's pushes. |
| `busy`             | Turning push on or off is in progress. |
| `reason`           | Why push cannot turn on here, or why the last request failed (table below), or `null`. |
| `request`          | `{ action: 'subscribe' \| 'unsubscribe', status: 'pending' \| 'brave' \| 'failed' }` while a request runs or after it failed (its retry runs the same action). `null` once it succeeded. |
| `devices`          | The user's devices (`PushDevice[]`, this one marked `current`) once `loadDevices()` ran, else `null`. |
| `deviceState`      | The device control's state: `'off'`, `'on'`, `'busy'`, `'blocked'`, `'home-screen'`, `'insecure'`, `'brave'` or `'failed'`. `null` while the control hides (no push, or a browser without it). |

| `reason`        | Meaning |
| --------------- | ------- |
| `'insecure'`    | The page is not on HTTPS. |
| `'unsupported'` | The browser has no web push. |
| `'home-screen'` | iPhone or iPad outside the Home Screen, on a page that links a web app manifest. Without a manifest: `'unsupported'`. |
| `'blocked'`     | The user blocked notifications. |
| `'brave'`       | Brave, with its Google push setting off. |
| `'failed'`      | The last request failed. |

| Action             | What it does |
| ------------------ | ------------ |
| `enable()`         | Turns push on for this device. Call it from a click: it asks for the permission first (browsers refuse or hide a prompt outside a click). Then it registers the worker, subscribes and saves the subscription. A save answered 409 `vapid-key-changed` subscribes once more with the key the answer carries. Once the new subscription is saved, the row of the one it replaced is removed. This device's own row is only removed by `disable()`. |
| `disable()`        | Turns push off for this device: the server first, then the browser. A failure leaves it on, with `request` failed. |
| `loadDevices()`    | Loads `devices`. |
| `removeDevice(id)` | Removes another device. It leaves `devices` at once, and comes back with the toast `inbox_push_remove_failed` (id `inbox:push-remove-failed`) when the server refuses. Use `disable()` for this device. |

Good to know:

- Nothing asks for the permission on load; only `enable()` does.
- On the server, and while hydrating, the state is "unavailable". The
  browser's state follows after hydration, so the server render matches.
- A browser that lost its subscription (site data cleared, or dropped by
  the browser) shows off and does not subscribe again by itself; the user
  turns it on again. Its old row stays in the user's other devices until a
  push to it is refused (404 or 410) or the user removes it.
- Turning push on waits at most 10 s for the worker to activate, then ends
  in `failed` with a retry.
- A person keeps at most 20 devices: a new one removes the least recently
  active.
- For another framework, `pushDeviceView(state, labels?)` and
  `otherPushDevices(devices, labels, locale, now)` from `./client` give the
  texts and buttons the built-in control shows.
- `pushTagOf(item)` from `./client` is the tag of an item's push and
  system notification (see
  [The tag](#the-tag-what-replaces-what-on-a-device)).

## What pushes and what does not

The server decides when the notification is stored. A push goes out only
for an arrival that is announced, not quiet: in an open tab, the one that
would raise a toast and a sound. Every one of these must hold:

| Condition | Details |
| --------- | ------- |
| The message asked: `.push()` | `.push(false)` takes it back. A notification of another channel only (mail) never pushes: a push is always the push of an inbox item. |
| It was stored | A muted thread, a category the user switched off for the app ("In the app"), a repeated `once()` key and the hidden row a `once()` key keeps store nothing visible, so they push nothing. A `.mention()` reaches a muted thread, and so does its push. |
| It committed | A send in a transaction pushes once the transaction commits; a rollback pushes nothing. A send in a savepoint waits for the outermost transaction. See [Send from scripts and transactions](#send-from-scripts-and-transactions). |
| It arrives announced | `.quiet()`, a paused user, or a category over its throttle make it quiet, and a quiet arrival does not push. The push is dropped, not kept for later: the user finds the item in the inbox. A pause never quiets a locked category or a `critical` notification, so they push during a pause. `.quiet()` and the throttle do quiet them, and then they do not push. |
| The user's push choice allows it | The push column for the item's category is on (and its own switch, if the column has one). See below. |
| The person has a device | Read last, so a send that does not push reads nothing. |

About the push choice:

- A push also needs the in-app choice. The table disables the push switch
  of a category the user does not receive in the app ("Turn on In the app
  to use Push").
- A locked category and a `critical` notification skip the push column.
- A category the table does not list, or that does not offer the push
  column, pushes.
- A choice that cannot be read is logged and the push is sent, as for every
  channel.

Only `store()` pushes. A wake (a snoozed item coming back) and the other
changes of an item (read, `update()`, `complete()`) never push, and
neither does `inbox.import()`.

### What happens on each device

| The device | What happens |
| ---------- | ------------ |
| Its push service answers 2xx | Delivered. |
| Its push service answers 404 or 410 (the subscription no longer exists) | Removed. |
| Its subscription expired (the browser said when) | Removed, nothing sent. |
| It subscribed with another VAPID public key | Skipped and kept. One warning per send names the devices. See [Keys](#keys-rotation-and-environments). |
| Its host is no longer in `push.hosts` | Skipped and kept, logged. |
| No `push.url` and no stored origin | Skipped and kept, logged ("set push.url"). |
| Any other answer, no answer in 10 s, a network error | Kept, logged. |

A failure is logged as a warning with `{ subscription, status, reason }`:

- `subscription`: the device's id;
- `status`: the push service's status, or `null`;
- `reason`: its reason, at most 200 characters, from at most 4 KB of its
  answer. The endpoint, and any long part of it, is replaced by
  `[endpoint]`.

The log never holds a key, the auth secret or the VAPID token. A redirect
is never followed. One device's failure never stops the others, and
nothing in a push can make the send fail: the item is stored either way.

**Refusals are not pruned, and nothing is retried.** Only 404 and 410
remove a device. A 400, 401 or 403 is logged on every send and the device
is kept. A push service also answers these to a wrong VAPID setup (a key
pair or subject it refuses): removing on them would delete every user's
devices at once. Fix the setup and they deliver again.

The package retries nothing. A 429 (with or without `Retry-After`), a 5xx,
a timeout or a network error is logged, and that push is lost for that
device. `inbox.push.deliver(job)` resolves in that case too (it rejects
only for something that is not a `PushJob`), so a queue's own retry does
not run for it. Handing pushes to a queue through `push.dispatch` keeps
them across a restart; it does not retry a refused send.

## What a push carries

```json
{
  "web_push": 8030,
  "notification": {
    "title": "Invoice INV-7 paid",
    "body": "Paid by card.",
    "navigate": "https://app.acme.com/_notifications/01a2.../open",
    "tag": "01a2...",
    "icon": "https://cdn.acme.com/avatars/sophie.png",
    "silent": false,
    "lang": "en",
    "dir": "auto",
    "timestamp": 1796140800000,
    "data": { "id": "01a2..." }
  },
  "mutable": true
}
```

The push is Declarative Web Push JSON (`"web_push": 8030`). A browser that
supports this format can show the notification itself, from the JSON alone,
without the service worker. With `"mutable": true`, a browser that runs the
service worker still hands the push to it, and the package's worker shows
it the same way. Other browsers always go through the service worker.

| Part | Value |
| ---- | ----- |
| Title and body | The item's title and body as the list shows them, in the person's locale (below). With `preview: 'generic'`: "New notification" (the server text `inbox.push_generic_title`), no body and no avatar. |
| `icon` | The actor's avatar when it is an absolute `https` URL, else `push.icon`, else none. |
| `navigate` (the link) | The item's `GET {prefix}/:id/open`, as the router builds it (with any prefix of a group around `router.notifications()`), on top of `push.url`, else of the origin the device subscribed from. A route the router cannot build (a prefix with a parameter the package cannot fill) falls back to `routePrefix`, logged once. |
| `tag` | The item's thread. See [The tag](#the-tag-what-replaces-what-on-a-device). |
| Header `TTL` | `push.ttl` |
| Header `Urgency` | `push.urgency` |
| Header `Topic` | A keyed hash of the tag. A push service that honours it replaces a push of the same thread still waiting for an offline device. |

**Size.** A push fits in one 4 KB record. The body is shortened first, then
the title, each ending with "…". When a cut would leave no body (or no
title), the icon is dropped instead, so a long avatar URL never costs the
whole text.

### Push texts in the user's language

A stored item does not know its reader's locale. The texts are translated
in the locale the top-level `localeOf(owner)` hook answers, else in the
app's default locale (with `@adonisjs/i18n`; without it, untranslated).

```ts
// config/inbox.ts: each user's pushes in the language they chose. The model
// is imported when the hook runs, not at the top: this config is read
// during the boot, and a model's imports must not hold it up.
localeOf: async (owner) => {
  const { default: User } = await import('#models/user')
  return (await User.find(owner.id))?.locale ?? undefined
},
```

- The hook is asked once per pushed notification, only when the person has
  a device, also on `deliver(job)`.
- A locale the app does not support falls back as
  `i18n.getSupportedLocaleFor()` says.
- A hook that throws is logged with the owner and the error's name (never
  its message), and the default locale is used.
- `inbox.localeOf(owner)` gives the same answer, for your own texts.
- The test push of `inbox:push:test` is always in the default locale.
- `push.localeOf` is an alias of the hook, kept for apps that set it
  there. Setting both fails at boot (`E_INBOX_INVALID_CONFIG`).

The server texts of a push (`inbox.push_generic_title`,
`inbox.push_test_title`, `inbox.push_test_body`) and their English defaults
are listed in
[Translate stored titles and bodies on the server](./translations-and-icons.md#translate-stored-titles-and-bodies-on-the-server).

## Configuration (`push`)

| Key           | Default                       | Description |
| ------------- | ----------------------------- | ----------- |
| `publicKey`   | (required)                    | The VAPID public key: a P-256 point of 65 bytes, URL-safe base64. Padded or standard base64 is read too, and turned into unpadded URL-safe base64. Browsers subscribe with it. |
| `privateKey`  | (required)                    | The VAPID private key: 32 bytes, URL-safe base64 (padded or standard base64 is read too). Signs each push. Kept out of a printed or serialized config. |
| `subject`     | (required)                    | A `mailto:` address or an `https://` URL where a push service can reach you. Apple refuses `localhost` and `example.com` (as inertiaui/notifications reports): use a domain of yours, also locally. |
| `url`         | the subscribing page's origin | The absolute base of the links a push opens, such as `https://app.acme.com`. See the note below. |
| `icon`        | `null`                        | The icon of a push whose actor has no `https` avatar: an absolute `https://` URL without a user name (a boot error otherwise). |
| `preview`     | `'full'`                      | `'generic'` sends "New notification" (`inbox.push_generic_title`) with no body and no avatar, so a lock screen shows nothing of it. See [Shared computers](#shared-computers). |
| `ttl`         | `86400`                       | Seconds a push service keeps a push for a device that is offline. |
| `urgency`     | `'normal'`                    | `'very-low'`, `'low'`, `'normal'` or `'high'` (the `Urgency` header). |
| `hosts`       | the four below                | The push services the server may call: an exact host, or `*.` and a domain for its subdomains. The default lists Chrome's, Firefox's, Safari's and Edge's: `fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`. |
| `concurrency` | `50`                          | How many sends the default dispatcher runs at once in this process. A send is one notification to all of one person's devices (up to 20 requests). See [Large sends](#large-sends). |
| `dispatch`    | `null`                        | `(send, job) => void \| Promise`: run each push's sending yourself (`send`), or hand its `job` (plain JSON) to a queue whose worker calls `inbox.push.deliver(job)`, in place of the default dispatcher. Return the queue's promise: a rejection is logged. See [Large sends](#large-sends). |
| `ownerOf`     | `null`                        | `(user, { guardName }) => { type, id } \| null`: who a user signing in is, as the inbox names its owner. Set it when you use `inbox.resolveNotifiableUsing()`. See [Apps with their own guard or resolver](#apps-with-their-own-guard-or-resolver). |
| `localeOf`    | `null`                        | An alias of the top-level `localeOf` (see [Push texts in the user's language](#push-texts-in-the-users-language)). Setting both fails at boot. |

Outside the block, `pushTable` (default `inbox_push_subscriptions`) names
the table. The published migrations create that name: for another one,
edit them before you run them.

**When to set `push.url`.** Without it, each device's links use the origin
it subscribed from, as its request said; a device with neither is skipped
and logged.

| Your app | `push.url` |
| -------- | ---------- |
| Behind a proxy that adds a sub-path the router does not know | Set it, with the path: `https://acme.com/app`. |
| Prefixes its own routes (a group around `router.notifications()`) | Do not set it: the router already puts that prefix in each link, and `push.url`'s path would be added twice. |
| Reached on more than one origin | Leave it unset: the worker opens only links of its own origin and sends any other to the root. |

**Boot checks.** `defineConfig` fails at boot, naming the key, on:

- a subject that is not `mailto:` or `https://`;
- a malformed `hosts` entry (a scheme, a port, a path, a user name, a bare
  `*`, `*.com`);
- an option of the wrong type.

The provider then checks the keys. A pair that is not one P-256 pair stops
the boot with a message naming `VAPID_PUBLIC_KEY` or `VAPID_PRIVATE_KEY`
and the fix (`node ace inbox:push:vapid`), never a key.

**Keys missing.** With `publicKey`, `privateKey` and `subject` all unset or
empty (a machine whose environment has none), push is off and the boot
logs one warning:

```text
web push is off: "push" in config/inbox.ts has no keys and no subject (set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT to turn it on)
```

The app boots, the push column of the preferences is accepted, and nothing
is pushed. The table leaves out a column that covers only `push`: users
are not offered a switch that does nothing, and a save to it is ignored.
Its stored choices stay and apply again once the keys are set. A column
whose `via` also names a Facteur channel still shows.

With only some of the three set, the boot fails, naming what is missing.
So a production deploy that forgot all three runs with push silently off:
watch for that line, and run `node ace inbox:push:check` in the deploy (it
exits with 1 when push is off).

## Commands (`inbox:push:*`)

| Command | What it does |
| ------- | ------------ |
| `node ace inbox:push:vapid` | Prints a new key pair as the three env lines, their `start/env.ts` declarations and the `push` block, with a placeholder subject (`mailto:you@example.com`) to replace. It writes no file, so it has no `--force` (inertiaui/notifications writes `.env`). Run it again for a new pair, which makes every device subscribe again. |
| `node ace inbox:push:check` | Checks the push setup, says how to fix each failure, and exits with 1 when a check fails. Fits a deploy step. |
| `node ace inbox:push:test <id>` | Sends a test push to every device of that owner (of `notifiableType`) and prints what became of it on each device. |

### `inbox:push:check`

It boots the app itself, so keys that stop the boot show as a failed
check, with their message. It checks, in order:

1. push is on (when it is off because no key is set, it says so and
   stops);
2. the keys (it shows the public key shortened, never the private one);
3. the subject;
4. the table;
5. the worker route and its file;
6. the push column;
7. the base of the links;
8. `push.ownerOf`.

A subject on `localhost` or `example.com`, no push column, and a resolver
without `push.ownerOf` only warn, and warnings do not change the exit
code. Without `push.url` and with no device yet (a fresh deploy), the base
of the links passes: each device's links will use the origin it subscribes
from, and there is nothing to check until one does.

```text
[ success ] Push configured
[ success ] VAPID keys: BJXpiJ8g…UiqQ (one P-256 pair)
[ success ] VAPID subject: mailto:ops@acme.test
[ success ] Subscriptions table: inbox_push_subscriptions
[ success ] Service worker route: /_notifications/push/worker.js
[ success ] Push preference column: push
[ success ] Links: https://app.acme.test
[ success ] Web push is ready. Send a test push with "node ace inbox:push:test <id>"
```

### `inbox:push:test <id>`

It stores no inbox row, waits for the push, and prints one line per
device: the browser and system, the push service's host (never the
endpoint), the status, and the outcome.

| Outcome | Meaning |
| ------- | ------- |
| `accepted` | The push service took it. |
| `refused: <reason>` | The push service's status and reason. |
| `removed` | 404 or 410, or the subscription expired. |
| `skipped` | Another VAPID key, a host off `push.hosts`, or no base for the link. |
| `failed` | No answer: a network error or a timeout. |

It exits with 1 when the owner has no device or no device accepted it.

```text
[ success ] Chrome on macOS · fcm.googleapis.com · 201 · accepted
[ error ] Firefox on Linux · updates.push.services.mozilla.com · 410 · removed: <reason>
[ info ] 1 of 2 devices accepted the test push; a device that is offline shows it once it is back online
```

The test push says "Test push" / "Pushes reach this device. Open it to go
to the app." (the server texts `inbox.push_test_title` and
`inbox.push_test_body`, in the app's default locale). It opens the app's
root (`push.url` with its path, else the device's origin), carries no item
(`data` is `{}`), and has the tag `inbox-push-test`, so each test replaces
the previous one. `inbox.push.sendTest(target)` is the same send from code.

## The tag: what replaces what on a device

A device keeps one notification per tag: a new push with the tag of one on
screen replaces it. The tag is the item's thread, computed by the server
(`InboxItem.tag`; read it with `pushTagOf(item)` from `./client`):

| Item | Tag |
| ---- | --- |
| A `.key()` item | `k:` and a hash of the tenant and the key, so a replacement replaces the previous push. |
| A `.collapse()` item | `g:` and a hash of the tenant and the group, so "Sophie and 2 others commented" replaces "Sophie commented". Two collapse windows of one group share it: the newer one replaces the older on the device. |
| Any other item | Its id. Ids change when an item moves to the top; the two tags above do not. |

The system notification an open tab shows
([Browser alerts](#browser-alerts)) uses the same tag, so the push and the
tab's notification of one thread replace each other.

A push closes once its item is read, archived, deleted, retracted, snoozed
or completed in an open tab of the app. It closes by the item it carries,
never by the tag alone: another item of the thread may show under it.

## Tenants and the link

A device belongs to the **person**, not to the tenant. The table has no
tenant column: a person who turned push on gets the pushes of every tenant
on that device. You cannot turn push on in one tenant only.

The `open` route finds the item in any tenant of its owner, filtered by the
owner's type and id, never wider: the current tenant first, then the
others. So a push of tenant A opens while tenant B is current, and the read
is announced to tenant A's tabs.

The item's url then opens as a click on its row would:

- a path of the app: an Inertia visit;
- a url on another origin: the whole window. The route answers an Inertia
  request with a 409 and `X-Inertia-Location`.

## The click on a push

The service worker shows each push. While a window of the app is focused,
it shows the push silently (that window shows the toast).

A click closes the push and asks a window of the app to open the link: the
focused one, else a visible one, else any. The page opens the item through
the inbox when it has it (the same visit as a click on its row), else it
visits the link with Inertia. With no window, or none that answers within
500 ms, the worker opens a new window on the link.

Safety rules:

- The worker opens only links of its own origin, else the app's root, and
  never a link with a user name or a password in it.
- A page visits a link only when the message comes from the package's
  worker (its script, whatever its version) with the page's origin, and
  only a link of its own origin without credentials.
- The "a push showed" message can only close a push whose toast is open.
  So the page also takes it from a message with no `source`, never from
  another worker. (Chromium fills `source`, with the worker's versioned
  script and the page's origin, for a page the worker does not control;
  other browsers are unverified.)

Other cases:

- A push the worker cannot read shows with the site's hostname as its
  title (the worker has no translations; the hostname needs none), under
  one fixed tag, `adonis-inertia-notifications:fallback`, so repeated
  unreadable pushes replace each other.
- A push the browser refuses to show as sent (an option it rejects) falls
  back to the hostname under the push's own tag.
- An open tab that shows the item's toast closes the push it already
  showed.

## Shared computers

A push subscription belongs to the browser, not to the session. Once
subscribed, the browser receives whatever the server sends to it, whoever
is signed in. The server finds "this browser's device" through the device
cookie the browser got when it subscribed: `inbox_push_device`, signed,
`httpOnly`, `sameSite: lax`, for a year.

**Recommended on shared computers:**

- set `push.preview: 'generic'`, so a lock screen and the notification
  centre show "New notification" and nothing of the content. The page's
  own system notification (`alerts.desktopNotifications` in a hidden tab)
  follows it too: the shared prop carries `push.preview` and the title;
- tell users to sign out, or to turn push off for that device before they
  leave;
- a user can remove a device they no longer use from the list of other
  devices, on any other device ("Remove").

The server forgets a browser's device at these points:

| What happens in the browser | Its device |
| --------------------------- | ---------- |
| The user signs out (`session_auth:logged_out`) | **With the device cookie:** removed, whoever owns it, and the cookie is cleared on the sign-out response. **Without it** (cleared, or no longer verifying): nothing is removed. See "Without the device cookie" below. |
| Another user signs in (`session_auth:login_succeeded`) | **With the device cookie:** the previous user's device is removed at once. **Without it:** nothing is removed at the sign-in. Either way the browser still holds the subscription: the new user's next page check releases it (below), and the previous user's notifications on screen close. |
| The same user signs in again | Kept. |
| The same user switches tenant | Kept, and nothing changes in the page: the device, the pushes on screen and the answers in flight are the person's (`push.owner`). |
| A remember-me sign-in on a later request | Nothing changes (that event is not a sign-in). |
| An admin impersonates a user (the guard logs them in) | With the device cookie, the admin's device on that browser is removed, on purpose. |
| The cookie was cleared (or no longer verifies), the subscription kept | The next page of the **same** user keeps it: the server finds the device by its endpoint and writes the cookie again. The next page of **another** user releases it. |
| The session **expires** without a sign-out | Kept: **its pushes keep arriving in that browser** (see the gap below). |

**The sign-in and sign-out listeners.** The package listens to the session
guard's two events by name, without importing `@adonisjs/auth`. It does
nothing with push off. Both listeners find the device through the cookie
that the sign-in or sign-out request carries.

After another user's sign-in, the browser keeps a stale device cookie. It
names a device that is gone, which every route reads as "no device". Only
the routes that own the cookie clear or replace it: subscribe,
unsubscribe, release (when it holds that endpoint's hash), removing this
browser's device, and a sign-out.

**The check of each page** covers what the listeners cannot see (no
cookie, a sign-in the listeners missed). On each page load where
notifications are allowed and the browser holds a subscription of the
package's worker, the page sends it back to the server
(`POST {prefix}/push/subscribe` with `refresh: true`).

- The server saves it, and writes the device cookie again, only when that
  endpoint's device is the signed-in user's. It finds the device by its
  endpoint, whatever the cookie says. When no device has the endpoint,
  it also accepts a cookie that names one of the user's devices: a push
  service renewed the browser's endpoint.
- A device removed elsewhere, or an endpoint that is another owner's
  device, gets `{ subscribed: false }`. A refresh never moves a device from
  one owner to another: only a click does.
- Only that explicit answer makes the page release the subscription:
  `POST {prefix}/push/release` (which removes the row of that exact
  endpoint, whoever owns it: holding the endpoint proves the browser holds
  it), then the browser's own unsubscribe. Every notification of the
  worker on screen closes.
- An error status, no answer, a redirect to a login page, an HTML or empty
  body leave the subscription alone.
- A 409 `vapid-key-changed` (a device the server knows, subscribed with a
  key from before a rotation) replaces the subscription instead, as
  [Keys](#keys-rotation-and-environments) says.

The page never subscribes by itself: only the user's click does (and a
device the server confirmed whose VAPID key changed gets a new
subscription). Every subscribe, refresh, unsubscribe and release runs under
one Web Lock, `adonis-inertia-notifications:push`, held until the server
answers, so two tabs never interleave them. After a release, the new user
turns push on for themselves with one click.

**Pushes on screen when the person changes.** Each page's shared prop
names the person (`push.owner`, an opaque key). When a page names another
person than the last one this page knew, every notification of the worker
on screen closes. Pages without push in between (such as a signed-out page
from history) do not make it forget. A sign-out page closes them too. The
same person in another tenant closes nothing.

**Without the device cookie.** A browser can hold a subscription without
its cookie: the cookies were cleared but not the site's data, or the
cookie no longer verifies (after an `APP_KEY` change). The sign-out and
sign-in listeners do not see it until a page writes the cookie again. The
next signed-in page does: the same user keeps the device (push stays on,
and the cookie is written again), and another user's page releases it, as
above. A sign-out made before such a page leaves the device receiving.

**The gap that remains: a session that expires.** A session that ends
without a sign-out (it timed out, or the browser was closed with a
session-only cookie) fires no event, and a signed-out page has no inbox
prop, so nothing releases the browser. On a browser nobody else signs in
to, the previous user's pushes keep showing until:

- a send to it fails (the push service answers that the subscription is
  gone, and the device is removed), or
- the device is removed from another browser (the list of other devices,
  "Remove").

Another user's sign-in there removes it (with the device cookie), or that
user's next page releases it. This is why the recommendations above
matter.

### Apps with their own guard or resolver

- **The sign-in compares owners.** On a sign-in, the device stays only
  when it is the signing-in user's. The owner comes from
  `push.ownerOf(user, { guardName })` when set, else from the user's
  `inboxTarget()` (the `withInbox()` mixin), else from `notifiableType`
  and `user.id`. The `type` must be the stored notifiable type exactly,
  and the id is compared as `String(id)`. A user that cannot be named (the
  hook throws or answers `null`, no id) counts as someone else: the device
  goes, and the log says so.
- **An app with `inbox.resolveNotifiableUsing()`** must set
  `push.ownerOf` to give the same owner. Otherwise every sign-in removes
  the user's own device (push turns itself off). Without it, one warning
  is logged when the app is ready (in the `web` process), or at the first
  sign-in for a resolver set later, and `inbox:push:check` shows it.

  <!-- mirror: tests/types/readme/push_owner.ts -->

  ```ts
  // config/inbox.ts, for an app whose admins sign in with their own guard
  // and are their own notifiable type (inbox.resolveNotifiableUsing(...)).
  import { defineConfig } from 'adonis-inertia-notifications'

  export default defineConfig({
    notifiableType: 'users',
    push: {
      publicKey: env.get('VAPID_PUBLIC_KEY'),
      privateKey: env.get('VAPID_PRIVATE_KEY'),
      subject: env.get('VAPID_SUBJECT'),
      // The owner the resolver gives for this user; null when it cannot say
      // (the device of this browser is then removed).
      ownerOf: (user, { guardName }) => {
        const id = (user as { id: number }).id
        return guardName === 'admin' ? { type: 'admins', id } : { type: 'users', id }
      },
    },
  })
  ```

- **Sign-outs the session guard does not see** (an access token, an SSO
  logout, a custom flow): call `inbox.push.forgetDevice(ctx)`. It clears
  the cookie on that response at once and never throws. It resolves once
  the device is removed. A failing delete is tried three times, 25 ms and
  50 ms apart, then logged, so a flow that awaits it may wait for all
  three attempts while the database fails.

  <!-- mirror: tests/types/readme/push_forget_device.ts -->

  ```ts
  import inbox from 'adonis-inertia-notifications/services/main'

  // A sign-out the session guard does not see (an API token, an SSO logout).
  export async function signOut(ctx: HttpContext) {
    // Clears the device cookie on this response and removes the device of
    // this browser; never throws.
    await inbox.push.forgetDevice(ctx)
    await revokeToken(ctx)
    return ctx.response.redirect('/')
  }
  ```

### Delete a user's devices with the account

The devices are kept until a push to them fails. A deleted user receives
nothing more, but their endpoints, browsers and origins stay in the table.
Remove them where you delete the account:

```ts
await user.delete()
await inbox.push.forgetOwner({ type: 'users', id: String(user.id), tenantId: null })
```

## Send from scripts and transactions

A push goes out after its notification is stored, without making the send
wait: `await facteur.notification(...).send()` resolves before the push is
out. Most of the time that is what you want.

Two cases need `await inbox.push.settled()`. It settles once every push
dispatched so far is done (queued ones included). It never rejects and
never waits for a transaction.

| Case | Why |
| ---- | --- |
| A script, a command or a job that exits after sending | A process that stops loses the pushes still in flight or queued in memory. Await `settled()` before it ends (`node ace inbox:push:test` does). |
| A send in a transaction | A push of a send made with `.useTransaction(trx)` is dispatched when the transaction commits (nothing on a rollback). Call `settled()` **after** the transaction, not inside its callback: inside, the transaction's pushes are not dispatched yet, so it resolves without them. |

A send in a savepoint (a transaction inside a transaction) waits for the
outermost transaction to commit, then pushes only if its row is still
there.

<!-- mirror: tests/types/readme/push_settled.ts -->

```ts
// A script that stores a notification in its own transaction, then exits.
import db from '@adonisjs/lucid/services/db'
import { InboxMessage } from 'adonis-inertia-notifications'
import inbox from 'adonis-inertia-notifications/services/main'

await db.transaction(async (trx) => {
  // ...the script's own writes, with trx
  const message = InboxMessage.make('Import finished').type('import.finished').push()
  await inbox.store(target, message.useTransaction(trx))
  // Here the push is not dispatched yet: settled() would not wait for it.
})
// After the commit: the push is out once this resolves.
await inbox.push.settled()
```

`settled()` also waits for the deletions of the sign-in and sign-out
listeners. Under a test suite's global transaction, see
[Testing](./testing.md).

## Large sends

The default dispatcher runs at most `push.concurrency` (50) sends at once
in a process. Each send goes to all of one person's devices (up to 20
requests), so up to 1,000 requests can be in flight. Other sends wait in
memory, in order.

- A queue past 10 × `push.concurrency` (500 by default) is logged as a
  warning, again at most once a minute while it stays that long.
- A notification to a thousand users therefore waits in memory for its
  turn, and a process that exits loses what is still queued.
- Each send reads its row again right before it goes out: a row read,
  archived or deleted while it waited (the user read it in an open tab)
  pushes nothing.

For large sends, you have two options.

**Send from your queue's jobs.** Use one job per batch of recipients, and
await `inbox.push.settled()` at the end of each job, so a job ends only
once its pushes are out.

**Hand each push to your queue.** `push.dispatch(send, job)` replaces the
default dispatcher and gets each push in two forms. For each push, call
**either** `send()` in this process **or** `inbox.push.deliver(job)` in a
worker, never both: both push it twice.

| Form | What it is |
| ---- | ---------- |
| `send` | The sending in this process: a function that never rejects (it logs its own failures). `settled()` counts it once it starts. It reads the row again first, as `deliver(job)` does for read, archived and deleted rows. Run it when you want (pace it, hand it to a worker pool in the process). A queue that persists its jobs cannot store it, because it is a function. |
| `job` | The same push as plain JSON (`PushJob`): `{ kind: 'adonis-inertia-notifications:push', owner: { type, id }, tenantId, id, critical }`. The row's owner, tenant and id, and whether the send was critical; nothing secret, no text. Store it in a queue that persists its jobs (Redis, a database), and have its worker, in any process, call `await inbox.push.deliver(job)`. |

<!-- mirror: tests/types/readme/push_queue.ts -->

```ts
// config/inbox.ts: hand each push to the queue as a job (plain JSON).
import env from '#start/env'
import { defineConfig } from 'adonis-inertia-notifications'

export default defineConfig({
  push: {
    publicKey: env.get('VAPID_PUBLIC_KEY'),
    privateKey: env.get('VAPID_PRIVATE_KEY'),
    subject: env.get('VAPID_SUBJECT'),
    dispatch: (_send, job) => queue.add('inbox-push', job),
  },
})

// The queue's worker, in another process: the row is read again there.
import type { PushJob } from 'adonis-inertia-notifications'
import inbox from 'adonis-inertia-notifications/services/main'

queue.process('inbox-push', (data) => inbox.push.deliver(data as PushJob))
```

What `inbox.push.deliver(job)` does:

- It reads the row again. Nothing is pushed for a row that is gone, read
  or archived by then, for one that arrived quietly, or for one whose owner
  turned the push off meanwhile. The exceptions are a locked category
  (read again from your config and the row) and a job that says
  `critical`.
- It reads the devices then, and removes the dead ones as a direct send
  does.
- It never rejects for a failed send (logged), only for something that is
  not such a job (a `TypeError`).
- `settled()` does not count it: the queue awaits it.
- It trusts the job's `critical`: no row stores it, so a job that claims
  it skips the owner's push preference. Keep the queue private, and never
  build a job from a request.

Return the queue's promise, as in the example. A dispatch hook that
throws, or whose returned promise rejects (the queue is down), is logged
and that push is not sent; the notification stays stored. Do not write
`void queue.add(...)`: a promise the hook discards is out of the package's
reach, and its rejection is unhandled, which stops a Node process.
`push.concurrency` does not apply to a dispatch of your own.

## The service worker

The package serves its worker at `GET {prefix}/push/worker.js?v=<hash>`
(the hash of the file, so a new version installs), with the scope
`{prefix}/push/`. The narrow scope means it never handles your app's
requests and lives beside a service worker of your own (a PWA's at `/`):
the browser keeps one registration per scope. It only shows pushes and
opens their links; it caches nothing. It is plain JavaScript served from
memory (read once at boot), with `Cache-Control: no-cache`, and answers
404 while push is off.

**It must stay public.** The browser fetches the worker again for updates,
with nobody signed in. `router.notifications()` registers it outside its
own group, so the `middleware` option (your auth) does not apply to it.
Inside a group of your own whose middleware refuses or redirects a request
(auth, a required tenant, an IP filter), the worker route gets that
middleware too:

- an update check while signed out fails, and a browser keeps its old
  worker until the user next visits signed in;
- a middleware that refuses even signed-in users makes turning push on
  fail.

Register `router.notifications()` outside such groups, and pass your auth
through its `middleware` option.

**Content Security Policy.** With a CSP, allow the worker with
`worker-src 'self'` (without it, browsers use `script-src`).

## Keys: rotation and environments

A push service accepts a push only when it is signed with the key the
browser subscribed with. So:

- **Use one pair everywhere** that sends to the same devices: every server,
  every worker process. A device subscribed against one environment's key
  does not get the pushes of another's.
- **Rotate only when you must** (a private key that leaked). There is no
  way to move the devices to a new key without each of them subscribing
  again.

**What a rotation does.** Every device must subscribe again. The sender
knows each device's key, skips the devices of the old key, and logs one
warning per send:

```text
N push device(s) skipped: subscribed with another VAPID public key, each must subscribe again
```

A device gets pushes again once its user opens the app on it with
notifications allowed:

1. The page sends the key of its subscription (`applicationServerKey`)
   with each save, where the browser tells it. The server stores the
   device with it.
2. The server answers a key it no longer signs with by a 409 carrying the
   current key. This also covers a page rendered before the deploy (its
   prop has the old key).
3. From that answer on, the page uses the key it was told instead of its
   prop's (the next page brings the new key anyway). So "Turn on" in a page
   rendered before the deploy subscribes with the current key too: its
   save's 409 replaces the subscription once and saves again. A second
   refusal ends in "failed".
4. The server's device and the cookie stay until the new subscription is
   saved, which replaces the old row through the cookie. Once saved, the
   page also removes the old endpoint's row
   (`POST {prefix}/push/unsubscribe`, for a browser without the cookie).
   A failure there is ignored, and the sender skips that row as "another
   VAPID public key".

A browser that does not tell the key of its subscription keeps the old
subscription until the user turns push off and on.

When the save fails (a network error, an expired session), the control
shows "failed" with "Try again". The retry saves the subscription the
browser now holds, without asking for the permission again and without
removing anything on the server; push never turns itself off. The old
subscription cannot come back once replaced (a browser holds one
subscription per worker), so a device whose user never retries stays
skipped until it opens the app again.

**Changing `APP_KEY`** (the app's key, not VAPID's) makes every device
cookie unreadable, because it is signed. Push stays on: each browser's next
page of the same user finds its device by the endpoint and writes the
cookie again. Until that page, the sign-out and sign-in listeners cannot
find the device of that browser (see [Shared computers](#shared-computers)).

## Browser support and what was verified

| Browser | What the user gets |
| ------- | ------------------ |
| Chrome and Edge | Desktop and Android. On desktop the browser must be running (in the background is enough) for a push to show. |
| Firefox | Desktop and Android. |
| Safari on macOS | Safari 16.1 and later on macOS 13 and later. |
| Safari on iPhone and iPad | iOS and iPadOS 16.4 and later, only for a site added to the Home Screen and opened from there. That needs a web app manifest with `"display": "standalone"`. See below. |
| Brave | Only with its "Use Google services for push messaging" setting on. Otherwise turning push on shows "brave", with the setting to change and a retry. |
| A site on plain `http://` | No push (only HTTPS and `localhost` are secure). The control says "insecure", with no button. |
| A browser without web push | The control does not render. |

**iPhone and iPad in the browser.** On a page that links a manifest
(`<link rel="manifest">`), the control says so ("home-screen") and offers no
button. Without a manifest it does not render ("unsupported"), as adding
the site to the Home Screen would not help. The store looks once, when the
first page with push arrives. A manifest link added after that (by a
script, an Inertia `<Head>`) is seen only after a full reload; until then
the page is told "unsupported".

The browser facts in this table come from inertiaui/notifications'
documentation, not from tests of this package, except the plain `http://`
row and "a browser without web push", seen in Chromium.

**Run by the package's tests:**

- the server half end to end over real HTTP (Node's `fetch`), against a
  local fake push service that checks the VAPID signature and decrypts
  each push (the RFC 8291 example passes byte for byte);
- what pushes and what does not, on SQLite, PostgreSQL and MySQL;
- the service worker's handlers, run against a fake `self`;
- the client's push store, the release rule and the device control,
  against a fake browser;
- the alerts' election, on fakes and on Node's real Web Locks and
  `BroadcastChannel`.

**Run in a real Chromium** (headless, through automation, in an app that
uses the package):

- a real push sent by the server over HTTP to a fake push service that
  checks the VAPID signature and decrypts it, handed to the real service
  worker with every tab of the app closed (the DevTools protocol), shown
  with its title, body, tag and link, the link opening and reading the
  item. The subscription itself came from a fake `PushManager` with keys
  the test holds, as headless Chromium refuses to subscribe;
- the permission prompt from the button's click, and never on load;
- the narrow scope next to an app's own root worker;
- a new worker version keeping the subscription;
- Web Locks and the election between real tabs and windows (with real
  hidden tabs);
- the sound only after a click in the tab;
- closing notifications from the page (`getNotifications()`);
- a push shown silently and closed by the focused tab;
- the key check after a rotation (the 409 `vapid-key-changed` reaching the
  page through Inertia's HTTP client, one replacement);
- the shared-computer rules;
- a message of the worker to a page it does not control, carrying the
  worker as its `source`.

**Not verified:**

- a real push service (Google's, Mozilla's, Apple's) and the browser's own
  decryption;
- the click on a real system notification. The worker's click handler ran
  only from a synthetic event, so the 500 ms wait before it opens a window
  is not checked against Firefox's limit;
- Firefox, Safari (macOS and iOS), Android and Brave.

These are to be checked by hand; until then they rest on reading.

## Local development

- `http://localhost` (any port) counts as secure: push works there. A
  local domain such as `http://acme.test` needs HTTPS.
- Your machine sends each push to the browser's push service: it needs to
  reach the internet, and the push services in `push.hosts`.
- Use a real subject. Apple refuses a subject on `localhost` or
  `example.com` (reported by inertiaui/notifications; not verified here).
  `inbox:push:check` warns about both.
- Without the three `VAPID_*` variables on a machine, push is off there:
  the app boots, with one warning.

## Troubleshooting

### The app does not boot, or push is off

| Symptom | Cause | Fix |
| ------- | ----- | --- |
| The boot logs "web push is off: "push" in config/inbox.ts has no keys and no subject", and no control shows. | The three `VAPID_*` variables are empty in this environment. | Set the three (from `node ace inbox:push:vapid`). |
| The app does not boot: `"push.privateKey" must be set …` (or `publicKey`), or `"push.subject" must be a mailto: address or an https:// URL`. | Some of the three are set, not all. | Set all three, or none to keep push off. |
| The app does not boot: "VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not one P-256 pair". | The keys come from two pairs (two environments, two runs of the command). | Copy both from one `inbox:push:vapid` output, or rotate (every device subscribes again). |
| The app does not boot: "Web push needs VAPID_PUBLIC_KEY …" or "… is not a valid P-256 private key". | A key was cut or changed when copied. | Copy both keys again from the same pair. |
| The app does not boot: `channel "push" covers "push", which needs the "push" config`. | A preference column covers `push` and `config/inbox.ts` has no `push` block. | Add the `push` block (its values may be empty), or rename the column. |
| The boot warns that `resolveNotifiableUsing()` is set without `push.ownerOf`, and push turns off at each sign-in. | The sign-in cannot tell the user's own device apart. | Set `push.ownerOf` to give the resolver's owner (see [Apps with their own guard or resolver](#apps-with-their-own-guard-or-resolver)). |

### The control or the column is missing, or turning on fails

| Symptom | Cause | Fix |
| ------- | ----- | --- |
| No push column in the preferences table. | The app did not declare one, or push is off (the three `VAPID_*` unset): the table then leaves a push-only column out. | Set the keys (`node ace inbox:push:check`). Else add `push: { label: 'Push', via: ['push'] }` to `preferences.channels`, and `'push'` to the `channels` of the categories that list theirs. |
| No device control. | Push is off (no `push` in the shared prop), the component is not on the page, or the browser has no web push. | Run `node ace inbox:push:check`. Render `<NotificationPreferences>` or `<PushDevices>`, or build the control with `usePush()`. |
| The control says push needs a secure connection. | The page is on plain `http://`, not `localhost`. | Serve it over HTTPS. |
| An iPhone says push only works from the Home Screen (the page links a manifest). | Safari on iOS offers push only to a site on the Home Screen. | Add a web app manifest (`"display": "standalone"`). The user adds the site to the Home Screen and opens it from there. |
| Turning push on fails in Brave. | Brave turns off Google's push service. | Turn on "Use Google services for push messaging" in Brave's privacy settings, then try again. |
| "Push notifications could not be turned on" (the control's `failed`). | Saving the subscription failed: its push service is not in `push.hosts` (422), the table is missing (500), the worker did not activate in 10 s, a request failed, or the server answered 409 `vapid-key-changed` again after the one replacement (servers with different keys). | Look at the `POST {prefix}/push/subscribe` answer and the server log. Add the host to `push.hosts`, run the migration, check that the worker route answers. |
| The first `POST {prefix}/push/subscribe` or `GET {prefix}/push/devices` answers 500 (the database says the table does not exist). | Push is on and the migration did not run. | `node ace configure adonis-inertia-notifications`, then `node ace migration:run`. `inbox:push:check` reports it. |
| A new worker version does not reach signed-out browsers. | The worker route is behind an auth middleware of an enclosing group. | Register `router.notifications()` outside that group (see [The service worker](#the-service-worker)). |

### `inbox:push:test` reports a problem

| Symptom | Cause | Fix |
| ------- | ----- | --- |
| 403 from `web.push.apple.com`, such as `BadJwtToken`. | Apple refuses the subject (as inertiaui/notifications reports). | Set `VAPID_SUBJECT` to an address or URL on a domain you own, not `localhost` or `example.com`. |
| Another 400, 401 or 403. | The push service refuses the VAPID token: a wrong subject, or a subscription made with another key than the one stored (a browser that does not tell its key is stored with the current one). | Run `node ace inbox:push:check`. Then open the app on that device (the page's check replaces a subscription of an older key), or turn push off and on there. |
| `removed` with 404 or 410. | The user blocked notifications or cleared the site's data, and the push service forgot the subscription. | Nothing: the device was removed. The user can turn push on again. |
| `removed` with "the subscription expired". | The browser gave an expiry time that passed. | Turn push on again in that browser. |
| `skipped` with "another VAPID public key". | The device subscribed before the keys were rotated. | Open the app on that device with notifications allowed. |
| `skipped` with an endpoint "not allowed". | The device's push service left `push.hosts` after it subscribed. | Add the host back, or let the user turn push on in a browser whose push service is listed. |
| `skipped` with "no origin to link to". | No `push.url`, and the device stored no origin. | Set `push.url`. |
| `failed` with "did not answer" or a network error. | The server cannot reach the push service. | Allow outgoing HTTPS from the server to the hosts of `push.hosts`. |
| 429. | The push service limits how many pushes it takes from your server. | Try again later; spread large sends (see [Large sends](#large-sends)). |
| The push services accept the test push, but nothing shows. | The system silences the browser (Focus, Do Not Disturb), or a desktop Chrome is not running. | Allow notifications for the browser in the system settings; keep the browser running. |

### Pushes do not go out, or go to the wrong place

| Symptom | Cause | Fix |
| ------- | ----- | --- |
| No notification is pushed. | The message does not call `.push()`, or the notification does not go through the `inbox` channel. | Call `.push()` on the `InboxMessage`, and deliver by `inbox`. |
| A notification arrives without a push. | It arrived quietly (a pause, its throttle, `.quiet()`), or the user turned push off for its category. | Nothing. See [What pushes and what does not](#what-pushes-and-what-does-not). |
| A category is never pushed to a user. | The user receives that category only by other channels: a push needs the in-app choice on. | Nothing. The table shows the push switch disabled, "Turn on In the app to use Push". |
| Pushes stop after a deploy, logged as skipped for "another VAPID public key". | The deploy brought other keys. | Deploy the old keys, or let each device subscribe again (see [Keys](#keys-rotation-and-environments)). |
| A device listed under "Other devices" that no longer exists. | That browser lost its subscription (site data cleared); the server keeps its row until a push to it is refused. | Nothing, or "Remove" it: the row goes at its next push (404 or 410) anyway. |
| The previous user's pushes show on a shared computer. | The session expired without a sign-out, or the browser signed out without its device cookie (and no signed-in page loaded since). | See [Shared computers](#shared-computers): `preview: 'generic'`, sign out, or remove the device. |

---
title: Web push
description: "Send notifications to a user's devices with the site closed: setup, the device control and what is pushed."
---

# Web push

The package can tell users about a new notification outside the page, on
two levels. Pick one, or turn on both: they are separate options.

|                     | Browser alerts                                         | Web push                                                  |
| ------------------- | ------------------------------------------------------ | --------------------------------------------------------- |
| When the user sees it | While a tab of the app is open, even in the background | Even with every tab of the app closed                   |
| What the user gets  | The count in the tab title and on the app icon, a sound, a system notification | A system notification on each device where they turned push on |
| Server setup        | None                                                   | VAPID keys, a table, `.push()` on each message            |
| Client setup        | The `alerts()` part, or `alerts` in `allParts()`       | The `push()` part and a device control where the user clicks "Turn on" |
| Service worker      | No                                                     | Yes, the package serves it                                |

Both are off until you turn them on. This page is about web push; for the
other column, see [Browser alerts](./browser-alerts.md).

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
   to the same devices (see [Keys](./push-operations.md#keys-rotation-and-environments)). Add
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
   [Preferences](../people/preferences.md).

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
   device" button, and the user's other devices. On the client, the `push()`
   part (in `allParts()`, or from `adonis-inertia-notifications/client/push`)
   reads the `push` key of the shared prop. Without it, the control is not
   shown. To put the control elsewhere, see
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
[Troubleshooting](./push-troubleshooting.md#troubleshooting).

Before you ship it:

- [Shared computers](./push-devices.md#shared-computers): whose pushes a
  browser receives, and `preview: 'generic'`;
- [Configuration](./push-operations.md#configuration-push): every `push`
  option, large sends and key rotation;
- [The service worker](./push-behavior.md#the-service-worker): where to
  register the routes, and the CSP;
- [Browser support](./push-behavior.md#browser-support-and-what-was-verified);
- [Build your own control with `usePush`](./push-devices.md#build-your-own-control-with-usepush).

## Show the device control

The device control lets the user turn push on and off for this browser and
see their other devices. `<NotificationPreferences>` shows it below its
table; while preferences are off it shows the device section alone (the
control and the other devices, no table). To put the control anywhere
else, render `<PushDevices />`.

<!-- react -->

**React**

```tsx
import { PushDevices } from 'adonis-inertia-notifications/react'

export default function DevicesSettings() {
  return <PushDevices />
}
```

<!-- vue -->

**Vue**

```vue
<script setup lang="ts">
import { PushDevices } from 'adonis-inertia-notifications/vue'
</script>

<template>
  <PushDevices />
</template>
```

<!-- /framework -->

The control hides while the app sends no pushes or the browser has no web
push. Its props are the same as the device section of
`<NotificationPreferences>`:

| Prop      | Type | Description |
| --------- | ---- | ----------- |
| `labels`  | `PushLabels` | Texts, in place of the `inbox_push_*` translations (see below the table). |
| `classes` | `{ push?, label?, description? }` | Class names added to its parts: `push` on the section, `label` and `description` on its texts. |
| `locale`  | `string` | The locale of "Active 5 minutes ago" for the other devices. The provider's when left out. |

To change a text only in this control, pass `labels` with the key's name
without `inbox_`, in camelCase: `inbox_push_turn_on` becomes `pushTurnOn`,
`inbox_push_device_remove_label` becomes `pushDeviceRemoveLabel`. To change it
for the whole app, translate the key instead; see
[Translate the components into another language](../interface/texts.md#translate-the-components-into-another-language).

The keys and their English texts are in
[All the text keys](../reference/text-keys.md), under
`inbox_push_`. Two of them are not shown as text:
`inbox_push_device_remove_label` is the accessible name of each device's
Remove button, and `inbox_push_remove_failed` is a toast.

## What pushes and what does not

The server decides when the notification is stored. A push goes out only
for an arrival that is announced, not quiet: in an open tab, the one that
would raise a toast and a sound. Every one of these must hold:

| Condition | Details |
| --------- | ------- |
| The message asked: `.push()` | `.push(false)` takes it back. A notification of another channel only (mail) never pushes: a push is always the push of an inbox item. |
| It was stored | A muted thread, a category the user switched off for the app ("In the app"), a repeated `once()` key and the hidden row a `once()` key keeps store nothing visible, so they push nothing. A `.mention()` reaches a muted thread, and so does its push. |
| It committed | A send in a transaction pushes once the transaction commits; a rollback pushes nothing. A send in a savepoint waits for the outermost transaction. See [Send from scripts and transactions](./push-operations.md#send-from-scripts-and-transactions). |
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
| It subscribed with another VAPID public key | Skipped and kept. One warning per send names the devices. See [Keys](./push-operations.md#keys-rotation-and-environments). |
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
| `tag` | The item's thread. See [The tag](./push-behavior.md#the-tag-what-replaces-what-on-a-device). |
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
[Translate stored titles and bodies on the server](../interface/texts.md#translate-stored-titles-and-bodies-on-the-server).

# adonis-inertia-notifications

In-app notifications for [AdonisJS](https://adonisjs.com) apps that use
[Inertia](https://inertiajs.com), with React or Vue 3.

You send a notification with [Facteur](https://facteur.julr.dev), as you
already do for mail. The package stores it in your database, shows it in a
bell and on a notifications page, and keeps the counts current on every page.
It also shows toasts sent from your controllers, even across a redirect.

![A notification arrives live with a toast and a count on the bell; the panel marks it read and archives it; then the notifications page.](docs/images/demo.gif)

## A first look

A notification declares its inbox message next to its other channels:

```ts
// app/notifications/invoice_paid_notification.ts
import { Notification } from '@facteurjs/adonisjs/types'
import { InboxMessage, ToastAction, routeUrl } from 'adonis-inertia-notifications'

export default class InvoicePaidNotification extends Notification<User, { invoice: Invoice }> {
  static options = {
    name: 'Invoice paid',
    category: 'billing',
    deliverBy: { inbox: true, mail: true },
  }

  asInboxMessage() {
    const { invoice } = this.params
    return InboxMessage.make('Invoice {number} was paid', { number: invoice.number })
      .body('Paid by card.')
      .toRoute('invoices.show', { id: invoice.id })
      .action(
        ToastAction.make('Send receipt').post(routeUrl('invoices.receipt', { id: invoice.id }))
      )
      .icon('receipt')
      .from(this)
  }
}

await facteur.notification(InvoicePaidNotification).params({ invoice }).to(user).send()
```

A controller can show a toast:

```ts
async update({ toast, response }: HttpContext) {
  // ...
  toast.success('Saved', { description: 'Your changes were stored.' })
  return response.redirect().back()
}
```

The browser client is made of parts, started once in the browser entry.
`allParts()` starts them all; a screen with toasts alone can start just
`toasts()` (see [Pick the parts](docs/getting-started.md#pick-the-parts)):

```ts
initNotifications({ parts: allParts({ realtime: transmitAdapter(transmit) }) })
```

And the bell goes in your layout.

**React**

```tsx
// inertia/layouts/app.tsx
import type { ReactNode } from 'react'
import { NotificationCenter } from 'adonis-inertia-notifications/react'
import { urlFor } from '~/client'

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <header>
        <NotificationCenter href={urlFor('notifications')} />
      </header>
      <main>{children}</main>
    </>
  )
}
```

**Vue**

```vue
<!-- inertia/layouts/app.vue -->
<script setup lang="ts">
import { NotificationCenter } from 'adonis-inertia-notifications/vue'
import { urlFor } from '~/client'
</script>

<template>
  <header>
    <NotificationCenter :href="urlFor('notifications')" />
  </header>
  <main>
    <slot />
  </main>
</template>
```

## What it does

| Feature                     | What you get                                                                                                                                  | Page                                                             |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Inbox                       | A list per user (and tenant) with unread and unseen counts, read, archive, delete and actions on each item                                    | [Sending](docs/sending.md)                                       |
| Toasts                      | `ctx.toast` in controllers; they survive redirects and also answer `fetch` requests                                                           | [Sending](docs/sending.md#show-a-toast-from-the-server-ctxtoast) |
| Ready-made components       | `<NotificationCenter>` (the bell), `<NotificationList>` (the page) and `<Toaster>`, in React and Vue, with keyboard and screen reader support | [Components](docs/components.md)                                 |
| Your own interface          | Hooks (React) and composables (Vue) with the same data the components use                                                                     | [Custom UI](docs/custom-ui.md)                                   |
| Item lifecycle              | Replace an item, send only once, collapse a burst into "Sophie and 3 others", throttle a category, snooze, mute a thread                      | [Item lifecycle](docs/item-lifecycle.md)                         |
| Preferences and pause       | Each user chooses what reaches them, per category and channel, and can pause everything for a while                                           | [Preferences and pause](docs/preferences-and-pause.md)           |
| Digests and hours           | Mail in an hourly, daily or weekly digest; hours in which a user accepts notifications; mail only if still unread                             | [Digests and hours](docs/digests-and-hours.md)                   |
| Announcements               | One message for everyone or for an audience, without one row per user                                                                         | [Announcements](docs/announcements.md)                           |
| Realtime                    | Arrivals without a reload, through `@adonisjs/transmit`                                                                                       | [Realtime](docs/realtime.md)                                     |
| Browser alerts and web push | System notifications with the tab open, and push with the site closed                                                                         | [Web push](docs/web-push.md)                                     |
| Translations and icons      | Texts stored as keys and translated for each reader; every label and icon can be replaced                                                     | [Translations and icons](docs/translations-and-icons.md)         |

Everything after the inbox and the toasts is optional and off until you
configure it.

## Requirements

- Node.js 24 or newer
- AdonisJS 7 with `@adonisjs/lucid` ^22, `@adonisjs/session` ^8 and
  `@adonisjs/inertia` ^5 (Inertia 3)
- `@facteurjs/adonisjs` ^2.1, configured
- SQLite, PostgreSQL or MySQL 8.0.17 or newer
- React 19 with `@inertiajs/react` ^3.11, or Vue 3.5 with `@inertiajs/vue3`
  ^3.11
- Tailwind CSS ^4.1 and `tailwind-merge` ^3.7 for the ready-made components

The optional features have their own requirements, listed in
[Getting started](docs/getting-started.md#requirements).

## Install

```sh
node ace add adonis-inertia-notifications
node ace migration:run
```

Then follow [Getting started](docs/getting-started.md): it goes from here to
a working bell, step by step, in React and in Vue. A complete Vue app is in
[`examples/vue`](examples/vue).

Coming from 0.5? `initNotifications()` now takes its parts, and
`tailwind-merge` must be installed: see [Upgrading](docs/migration.md#05--06).

## Documentation

**Start here**

- [Getting started](docs/getting-started.md): install, set up the server and
  the client, send the first notification
- [Sending](docs/sending.md): inbox messages, actions and toasts

**On the screen**

- [Components](docs/components.md): the bell, the page and the toasts
- [Translations and icons](docs/translations-and-icons.md)
- [Custom UI](docs/custom-ui.md): hooks, composables and building blocks

**Features**

- [Item lifecycle](docs/item-lifecycle.md)
- [Preferences and pause](docs/preferences-and-pause.md)
- [Digests and notification hours](docs/digests-and-hours.md)
- [Announcements](docs/announcements.md)
- [Realtime](docs/realtime.md)
- [Browser alerts and web push](docs/web-push.md)

**Running it**

- [Reference](docs/reference.md): configuration, routes, commands, errors
- [Testing](docs/testing.md)
- [Production](docs/production.md)
- [Upgrading](docs/migration.md): from 0.5 to 0.6
- [Coming from inertiaui/notifications](docs/coming-from-inertiaui.md)

## Credits

Inspired by [inertiaui/notifications](https://github.com/inertiaui/notifications)
(Laravel), adapted to AdonisJS, Facteur and the AdonisJS Inertia adapter.

Parts of the UI layer are adapted from inertiaui/notifications, MIT, copyright
(c) Protone Media B.V.: the theme, the icons, the translations, the toasts
(store, Toaster and its controller, actions, error toasts) and the
notification center (`NotificationCenter`, `NotificationList`,
`NotificationItem`, `ItemGroup`, `InboxHeader`, `SelectionBar`, `Tooltip` and
their DOM controllers, the seen tracker, the handling of item actions, the
arrival toasts, the snooze, mute and actors controls), the browser alerts
(the title count, the app badge, the tab election, the sound and the system
notifications), web push in the browser (the service worker, the push
store, the device control and its other devices, `usePush`), the pause in the
header and the bell, and the preferences table and its store
(`NotificationPreferences`, `usePreferences`). So are the rules of
the item lifecycle on the server: bringing an ended snooze back and the
`inbox:unsnooze` command, the delivery rule of muted threads
(`withInboxRules()`), the replacement rules of `key()` and `once()`,
collapsing with actors, the per-category throttle, the import, the
by-key actions for every recipient, the preferences (what is checked, the
channel switches, locked and opt-in categories) and the pause, and the
server side of web push (the subscriptions and their checks, the
`aes128gcm` encryption, the VAPID header, the payload, the sender, when a
notification is pushed, forgetting a shared browser's device, the
`inbox:push:*` commands and the testing fake), and digests and notification
hours (the digest's content and mail, the frequency and its schedule, the
notification hours and their editor, `unlessReadWithin`, the
`inbox:digests:send` command and the testing helpers). Each adapted file
names its source at the top. The built-in
icons are [Heroicons](https://heroicons.com), MIT, copyright (c) Tailwind Labs,
Inc. The full license texts are in [NOTICE.md](NOTICE.md).

## License

MIT

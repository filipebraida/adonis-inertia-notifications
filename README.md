# adonis-inertia-notifications

In-app notifications for [AdonisJS](https://adonisjs.com) apps that use
[Inertia](https://inertiajs.com), with React or Vue 3.

You send a notification with [Facteur](https://facteur.julr.dev), as you
already do for mail. The package stores it in your database, shows it in a
bell and on a notifications page, and keeps the counts current on every page.
It also shows toasts sent from your controllers, even across a redirect.

![A notification arrives live with a toast and a count on the bell; the panel marks it read and archives it; then the notifications page.](docs/images/demo.gif)

**[Read the documentation](https://filipe.braida.com.br/adonis-inertia-notifications/)**, where you can also try
it in the page.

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

Beyond the inbox and the toasts, and off until you configure them:
announcements, preferences per user, pause and snooze, email digests,
realtime, browser alerts and web push.

## Install

```sh
node ace add adonis-inertia-notifications
node ace migration:run
```

Then follow [Getting started](https://filipe.braida.com.br/adonis-inertia-notifications/start/getting-started):
it goes from here to a working bell, step by step, in React and in Vue. A
complete Vue app is in [`examples/vue`](examples/vue).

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
[Getting started](https://filipe.braida.com.br/adonis-inertia-notifications/start/getting-started#requirements).

## With a coding agent

The package ships a skill and the documentation of its version. Add one line
to your `AGENTS.md` or `CLAUDE.md`:

```md
For notifications, read node_modules/adonis-inertia-notifications/skills/adonis-inertia-notifications/SKILL.md first.
```

There is also an [`llms.txt`](https://filipe.braida.com.br/adonis-inertia-notifications/llms.txt).

## Upgrading

What changes between versions is in [Upgrading](https://filipe.braida.com.br/adonis-inertia-notifications/operate/upgrading)
and in the [changelog](CHANGELOG.md).

## Credits

Inspired by [inertiaui/notifications](https://github.com/inertiaui/notifications)
(Laravel), adapted to AdonisJS, Facteur and the AdonisJS Inertia adapter.
Parts of the interface, of the item rules and of web push are adapted from it,
MIT, copyright (c) Protone Media B.V. Each adapted file
names its source at the top. The built-in
icons are [Heroicons](https://heroicons.com), MIT, copyright (c) Tailwind Labs,
Inc. What was adapted,
and the full license texts, are in [NOTICE.md](NOTICE.md).

## License

MIT

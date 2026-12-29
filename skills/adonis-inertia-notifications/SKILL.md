---
name: adonis-inertia-notifications
description: Use when an AdonisJS app with Inertia (React or Vue) needs in-app notifications with the adonis-inertia-notifications package - an inbox, a bell, toasts from controllers, announcements, user preferences, pause, snooze or mute, email digests, realtime arrivals, browser alerts or web push - or when changing, testing, upgrading or debugging that code.
---

# adonis-inertia-notifications

Notifications are Facteur classes. The package adds an `inbox` channel that
stores them in the app's database, JSON routes, a shared Inertia prop, and
React and Vue components.

The pages linked here ship with the package and match the installed version.
Read the page of the task before you write code; do not rely on memory for
option names. The links are relative to this file. From the root of the app,
the pages are in `node_modules/adonis-inertia-notifications/docs/`.

## Set it up

Follow [Getting started](../../docs/start/getting-started.md) in its order.
Every step is needed:

1. `node ace add adonis-inertia-notifications`, then `node ace migration:run`.
2. Add `inbox: inboxChannel()` to the channels of `config/notifications.ts`.
3. `withInbox()` on the User model, and `notificationTargets()` with an
   `inbox` entry.
4. `router.notifications({ middleware: [middleware.auth()] })`.
5. `shareInbox(ctx)` in `share()` and `flashToasts(ctx)` in `flash()` of the
   Inertia middleware.
6. The theme and the `@source` line in the app's stylesheet.
7. `initNotifications({ parts })` in the browser entry, and the provider and
   one `<Toaster>` in both entries.
8. `<NotificationCenter>` in the layout.

Then send one notification and check that the row is in
`inbox_notifications`.

## Mistakes to avoid

- **Nothing is stored and nothing fails.** Facteur skips the `inbox` channel
  without an error when `notificationTargets()` has no `inbox` entry.
- **`initNotifications()` in the wrong place.** Call it once, before
  `createInertiaApp`, in the browser entry only: never in the SSR entry. It
  needs `parts`.
- **Hydration errors.** The SSR entry renders the same provider, app and
  Toaster, in the same positions. In Vue, the browser entry uses
  `createSSRApp`.
- **Unstyled components.** The `@source` path is relative to the CSS file and
  must reach `build/src/client` of the installed package. `tailwind-merge`
  must be installed.
- **A toast lost on a redirect.** The toast middleware goes after the session
  middleware, in the router stack.
- **Two config files.** `config/inbox.ts` is this package's.
  `config/notifications.ts` is Facteur's.
- **Mail that ignores the user's choices.** Preferences, mutes and digests
  reach the other channels only through `withInboxRules()` on the class.
- **Changing an item by sending it again.** A new send with the same `key()`
  replaces the item: it goes to the top, unread, with a new id. To change it
  in place, use `inbox.update(target, key, message)`, or
  `inbox.updateAll(key, message)` for every recipient.
- **Features that do nothing.** Preferences, pause, digests, notification
  hours, announcements and web push are off until `config/inbox.ts` turns
  them on.
- **Mail that never leaves.** Digests, and mail held by `unlessReadWithin()`,
  leave when `node ace inbox:digests:send` runs. Run it every minute.
- **`facteur.fake()` in a test of the inbox.** It stores nothing. Send for
  real.

## Which page to read

| Task | Page |
| --- | --- |
| SSR, time zones, provider props, a monorepo | [App setup in detail](../../docs/start/app-setup.md) |
| Write a notification: title, body, link, buttons | [Send inbox messages](../../docs/sending/messages.md) |
| Show a toast from a controller | [Show a toast from the server](../../docs/sending/toasts.md) |
| Replace, send once, collapse or throttle; apply the rules to mail | [Replace, collapse and throttle](../../docs/sending/repeats.md) |
| One message for everyone, a tenant or a group | [Announcements](../../docs/sending/announcements.md), [Audiences and open tabs](../../docs/sending/announcement-audiences.md) |
| Bring in old notifications | [Import existing notifications](../../docs/sending/import.md) |
| The bell and its panel | [The bell](../../docs/interface/bell.md) |
| A page with every notification | [The notifications page](../../docs/interface/notifications-page.md) |
| Toast position, room for a fixed header, colors, arrival toasts | [Toasts on screen](../../docs/interface/toaster.md) |
| A failed request, or its own notice in a form | [Error toasts](../../docs/interface/error-toasts.md) |
| Another language, or other words | [Texts and languages](../../docs/interface/texts.md), [All the text keys](../../docs/reference/text-keys.md) |
| Other icons | [Icons](../../docs/interface/icons.md) |
| An interface of the app's own | [Build your own notification UI](../../docs/interface/build-your-own.md), then [useNotifications](../../docs/interface/use-notifications.md), [Item actions](../../docs/interface/item-actions.md), [Arrivals](../../docs/interface/arrivals.md), [useToasts](../../docs/interface/use-toasts.md) or [Building blocks](../../docs/interface/building-blocks.md) |
| Users choose what reaches them | [Preferences](../../docs/people/preferences.md), [The preferences screen](../../docs/people/preferences-screen.md) |
| Pause, snooze, mute a thread | [Pause, snooze and mute](../../docs/people/pause-snooze-mute.md) |
| Mail once a day, quiet hours, mail only if unread | [Digests](../../docs/people/digests.md), [Notification hours](../../docs/people/notification-hours.md), [Mail only if unread](../../docs/people/held-mail.md) |
| Arrivals without a reload | [Realtime](../../docs/delivery/realtime.md) |
| Tab title, sound, system notifications with the app open | [Browser alerts](../../docs/delivery/browser-alerts.md) |
| Push with the site closed | [Web push](../../docs/delivery/web-push.md), [Push commands and troubleshooting](../../docs/delivery/push-troubleshooting.md) |
| Shared computers, `usePush` | [Devices and shared computers](../../docs/delivery/push-devices.md) |
| Push options, large sends, keys | [Running web push](../../docs/delivery/push-operations.md) |
| Before a deploy | [Running it in production](../../docs/operate/production.md) |
| Tests | [Testing](../../docs/operate/testing.md), [Testing push, digests and announcements](../../docs/operate/testing-features.md) |
| A new version of the package | [Upgrading](../../docs/operate/upgrading.md), [the changelog](../../CHANGELOG.md) |

To look something up: [config/inbox.ts](../../docs/reference/configuration.md),
[client options](../../docs/reference/client-options.md),
[the inbox manager](../../docs/reference/inbox-manager.md) (the server API),
[routes](../../docs/reference/routes.md),
[the shared prop and the types](../../docs/reference/shared-prop.md),
[tables](../../docs/reference/database.md),
[commands and errors](../../docs/reference/commands-and-errors.md).

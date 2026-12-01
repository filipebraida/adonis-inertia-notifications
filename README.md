# adonis-inertia-notifications

In-app notifications for [Inertia.js](https://inertiajs.com) on
[AdonisJS](https://adonisjs.com): an inbox stored in your database and
server-side toasts, delivered through [Facteur](https://facteur.julr.dev).
Send a notification the way you already do with Facteur, and the package owns
the rest: the table, the JSON routes, the counts shared with every page and the
toast plumbing across redirects.

> This release ships the **server side**. The React and Vue components
> (`<Toaster>`, `<NotificationCenter>`, `<NotificationList>` and headless hooks)
> are **coming in the next release**. Until then the routes, the shared prop and
> the toast flash below are a stable contract you can build a client on.

## Why

A notification declares an inbox message next to its other channels:

```ts
// app/notifications/invoice_paid_notification.ts
import { Notification } from '@facteurjs/adonisjs/types'
import { InboxMessage, ToastAction } from 'adonis-inertia-notifications'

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
      .url(`/invoices/${invoice.id}`)
      .action(ToastAction.make('Send receipt').post(`/invoices/${invoice.id}/receipt`))
      .icon('receipt')
      .from(this)
  }
}

await facteur.notification(InvoicePaidNotification).params({ invoice }).to(user).send()
```

And a controller can toast the user, even across a redirect:

```ts
async update({ toast, response }: HttpContext) {
  // ...
  toast.success('Saved', { description: 'Your changes were stored.' })
  return response.redirect().back()
}
```

What you get:

- **Inbox** — list with cursor pagination, unread / unseen counts, read, unread,
  archive, delete, completion of actionable items, upserts (`key`) and
  idempotent sends (`once`), all scoped to the user (and tenant).
- **Shared prop** — every Inertia page receives the counts and the newest ids;
  the list itself is fetched as JSON when the panel opens.
- **Toasts** — `ctx.toast` survives redirects (session flash), shows on the
  page rendered in the same request, and rides a header on JSON responses.
- **i18n** — titles and bodies are stored as keys plus values and translated at
  read time, in the reader's locale, when `@adonisjs/i18n` is installed.

## Requirements

- Node.js >= 24
- `@adonisjs/core` ^7, `@adonisjs/lucid` ^22, `@adonisjs/session` ^8
- `@adonisjs/inertia` ^5 (Inertia v3 client)
- `@facteurjs/adonisjs` ^2.1 and `@facteurjs/core` ^2.3, configured
  (`node ace add @facteurjs/adonisjs`)
- `@vinejs/vine` ^4
- Optional: `@adonisjs/i18n` ^3 for translated titles

## Install

```sh
node ace add adonis-inertia-notifications
```

`add` installs the package and runs its `configure` hook, which:

- publishes `config/inbox.ts` and the `create_inbox_notifications_table` migration;
- registers the provider and the commands in `adonisrc.ts`;
- adds the toast middleware to the **router** stack in `start/kernel.ts`;
- prints the wiring steps below.

> Prefer doing it manually? `npm i adonis-inertia-notifications && node ace configure adonis-inertia-notifications`.
> This is also the way to install a local tarball (`npm i ./adonis-inertia-notifications-x.y.z.tgz`),
> since `node ace add` expects a package name.

Then run the migration:

```sh
node ace migration:run
```

## Setup

### 1. Add the channel to Facteur

```ts
// config/notifications.ts
import { inboxChannel } from 'adonis-inertia-notifications'

const config = defineConfig({
  // ...
  channels: {
    inbox: inboxChannel(),
    // mail: channels.mail(), ...
  },
})
```

### 2. Make your User model a recipient

```ts
// app/models/user.ts
import { compose } from '@adonisjs/core/helpers'
import { withInbox } from 'adonis-inertia-notifications'

export default class User extends compose(BaseModel, withAuthFinder(hash), withInbox()) {
  notificationTargets() {
    return { inbox: { notifiableId: String(this.id) } }
  }
}
```

> Facteur **silently skips** the `inbox` channel for a recipient whose
> `notificationTargets()` has no `inbox` entry. If nothing is stored, check this first.

### 3. Register the routes

```ts
// start/routes.ts
router.notifications({ middleware: [middleware.auth()] })
```

### 4. Share the inbox and the toasts

```ts
// app/middleware/inertia_middleware.ts
import { shareInbox, flashToasts } from 'adonis-inertia-notifications'

export default class InertiaMiddleware extends BaseInertiaMiddleware {
  share(ctx: HttpContext) {
    return {
      // ...
      ...shareInbox(ctx),
    }
  }

  flash(ctx: HttpContext) {
    return { ...flashToasts(ctx) }
  }
}
```

`shareInbox` is safe on pages rendered before auth runs (a 404, for example):
the prop is `null` when nobody is logged in.

### 5. Keep the toast middleware after the session middleware

`configure` adds `adonis-inertia-notifications/toast_middleware` at the end of
the `router.use([...])` stack, after `@adonisjs/session/session_middleware`.
Keep it there: toasts that ride a redirect are written to the session flash,
which is only committed when the middleware runs inside the session middleware.

### 6. Create a notification

```sh
node ace make:inbox-notification InvoicePaid
```

Creates `app/notifications/invoice_paid_notification.ts` with `deliverBy: { inbox: true }`
and an `asInboxMessage()` that already calls `.from(this)`.

## Server API

### `InboxMessage`

Returned from `asInboxMessage()`. Every method is chainable.

| Method                                  | Description                                                                                           |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `InboxMessage.make(title, values?)`     | Title (a translation key or literal text) and its ICU `{name}` values.                                |
| `.body(text, values?)`                  | Secondary text, same rules as the title.                                                              |
| `.url(href)`                            | Where the item leads when clicked (`GET /_notifications/:id/open`).                                   |
| `.action(ToastAction)` / `.actions([])` | Buttons on the item.                                                                                  |
| `.icon(name)` / `.image(src)`           | Icon name (resolved by the client) or image URL.                                                      |
| `.actor(actor)`                         | `{ name, avatar? }`, or any object with `toInboxActor()`.                                             |
| `.category(name)` / `.group(name)`      | Category (filterable) and group label.                                                                |
| `.key(key)`                             | Upsert: replaces the recipient's item with the same key, which comes back unread (same id).           |
| `.once(key)`                            | Idempotent: skips the send when an item with this key exists, even under concurrent sends.            |
| `.with(meta)`                           | Free-form metadata for the client.                                                                    |
| `.toast(type)`                          | Ask the client to also show the item as a toast when it arrives.                                      |
| `.quiet()`                              | Store without announcing it in realtime.                                                              |
| `.from(this)`                           | Takes the type (`options.identifier` or the class name) and `options.category` from the notification. |
| `.type(id)`                             | Explicit type, instead of `.from(this)`.                                                              |
| `.useTransaction(trx)`                  | Store inside your transaction; the "arrived" event waits for the commit.                              |

**`.from(this)` (or `.type()`) is required.** Facteur does not pass the
notification to the channel, so the message has to carry its type. Without
either, the channel throws `E_INBOX_MISSING_TYPE` and nothing is stored.

> With a **nested** transaction (a savepoint) passed to `.useTransaction()`,
> the realtime "arrived" event fires when the savepoint is released, not when
> the outer transaction commits.

### `ToastAction`

Shared by inbox items and toasts.

| Method                                                              | Description                                          |
| ------------------------------------------------------------------- | ---------------------------------------------------- |
| `ToastAction.make(label)`                                           | A button with this label.                            |
| `.url(href)`                                                        | Inertia visit (GET).                                 |
| `.post(href, data?)` / `.put(...)` / `.patch(...)` / `.delete(...)` | Inertia visit with that method and body.             |
| `.external()`                                                       | Full browser navigation instead of an Inertia visit. |
| `.openUrlInNewTab()`                                                | Open the URL in a new tab.                           |
| `.event(name, payload?)`                                            | Handled on the client: dispatches an event.          |

> **Urls are sanitized when sent to the client.** The `url` of an item and of
> every action (inbox or toast) is kept only if it is a same-site path (`/x`,
> but not `//host` or `/\host`) or an absolute `http(s)` url without whitespace
> or control characters; anything else (`javascript:`, `data:`, relative paths
> without `/`) reaches the client as `null`. External `http(s)` urls are
> **allowed on purpose**, since notifications often link to other sites: this
> is not an open-redirect guard for external hosts, so check the host yourself
> if users must stay on your domain.

### Toasts: `ctx.toast` and `Toast`

```ts
ctx.toast.success('Saved', { description: 'Your changes were stored.' })
ctx.toast.error('Payment failed').persistent().action(ToastAction.make('Retry').post('/pay'))
ctx.toast.push(Toast.warning('Low balance').duration(10_000))
```

| Method                                                     | Description                                                         |
| ---------------------------------------------------------- | ------------------------------------------------------------------- |
| `ctx.toast.success / info / warning / error(title, opts?)` | Queue a toast; `opts.description` is optional. Returns the `Toast`. |
| `ctx.toast.push(toast)`                                    | Queue a `Toast` built elsewhere.                                    |
| `Toast.make(title, type?)`, `Toast.success(title)`, ...    | Build a toast.                                                      |
| `.description(text)`                                       | Secondary text.                                                     |
| `.duration(ms)` / `.persistent()`                          | Auto-dismiss delay (default 5000 ms), or never.                     |
| `.id(id)`                                                  | Stable id, so the client can replace a toast.                       |
| `.action(ToastAction)`                                     | A button.                                                           |

How the queued toasts reach the browser:

| Response                              | Delivery                                                                        |
| ------------------------------------- | ------------------------------------------------------------------------------- |
| Inertia page rendered in this request | The page's top-level `flash`, under `notifications.toasts` (via `flashToasts`). |
| Redirect (or Inertia 409 location)    | Session flash, then the next page's `flash`. Survives redirect chains.          |
| JSON to a non-Inertia request         | `X-Notifications-Toasts` header: base64 of the JSON array.                      |
| Anything else                         | Dropped, so they never pop up on an unrelated later page.                       |

> `X-Notifications-Toasts` is a response **header**. Keep toasts on JSON
> responses small: proxies and load balancers often cap headers at 4–8 KB.

### Inbox manager (`services/main`)

```ts
import inbox from 'adonis-inertia-notifications/services/main'

const target = await inbox.targetFor(ctx) // { type, id, tenantId } of the logged-in user
```

Most methods take a `target` (`{ type: 'users', id: '1', tenantId: null }`).

> **Tenants on both sides must agree.** On the HTTP side the tenant comes from
> `resolveContextUsing()`; on the sending side it comes from Facteur's
> `.tenant()`. Both end up as the same `tenant_id` string, so a notification
> sent with `.tenant('org-9')` is only visible to requests whose resolver
> returns `'org-9'` (or `9` for `.tenant(9)`). A send without `.tenant()` is
> tenantless and only shows where the resolver returns `null`/`undefined`.
> The model mixin (`user.inbox()`, `user.inboxCounts()`) is always tenantless;
> use the manager with a full target for tenant-scoped reads.
>
> **Public pages.** `shareInbox` only reads a user that auth already loaded, it
> never runs a check itself. On pages without the `auth` middleware, add your
> app's silent auth middleware (`silent_auth_middleware` in the starter kits)
> or the prop stays `null` even for logged-in users.

| Method                                                       | Description                                                                                 |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `list(target, { filter?, category?, cursor?, perPage? })`    | One page, newest first: `{ rows, nextCursor }`.                                             |
| `counts(target)`                                             | `{ unread, unseen }`, archived items excluded.                                              |
| `query(target)`                                              | Lucid query builder already scoped to the target.                                           |
| `find(target, id)`                                           | One item or `null`.                                                                         |
| `mark(target, ids, action)`                                  | `read`, `unread`, `seen`, `archive`, `unarchive` or `delete`. Returns the ids that changed. |
| `markAll(target, action, { before?, category? })`            | `read`, `seen` or `archive` over the visible list, up to the `before` id.                   |
| `complete(target, { id } \| { key }, { action?, message? })` | Record the outcome of an actionable item (also marks it read).                              |
| `update(target, key, message \| (data) => data)`             | Rewrite a keyed item in place (progress, status). Read/seen/archived are kept.              |
| `retract(target, key)`                                       | Delete a keyed item that stopped being true.                                                |
| `resolveContextUsing((ctx) => tenantId)`                     | How the tenant of a request is found. Without it, items are tenantless.                     |
| `resolveNotifiableUsing((ctx) => ({ type, id }) \| null)`    | How the notifiable of a request is found (sync or async). Without it: `auth.user`.          |
| `targetFor(ctx)`                                             | The target of the request (resolver, or the logged-in user), or `null`.                     |
| `page(ctx, { filter? })`                                     | Props for a full notifications page: `{ filter, notifications }` (an Inertia scroll prop).  |
| `prune(days?)`                                               | Delete items read or archived more than `days` ago (default `pruneAfterDays`).              |

> **Who is the notifiable on the reading side?** By default the routes, the
> shared prop and `page()` use `ctx.auth.user.id` with the configured
> `notifiableType`. So without `resolveNotifiableUsing()`, the inbox routes must
> sit behind a guard whose user **is** that notifiable type: behind an `admin`
> guard whose users live in another table, the default rule would read the
> inbox of the user with the same id. For anything else, plug in a resolver:
>
> ```ts
> inbox.resolveNotifiableUsing((ctx) => {
>   const admin = ctx.auth?.use('admin').user ?? null
>   return admin ? { type: 'admins', id: admin.id } : null // null → 401 / prop null
> })
> ```
>
> The resolver must also work without auth: the shared prop calls it on pages
> rendered before the auth middleware runs (a 404 or an error page), where
> `ctx.auth` is missing.

The model mixin gives the same reads to code that already holds the user:

```ts
await user.inbox().whereNull('read_at').orderBy('id', 'desc').limit(10)
await user.inboxCounts() // { unread, unseen }
```

> `manager.query()` and `user.inbox()` return **scoped** builders. Extra `where`
> calls only narrow them, but an `orWhere` must go inside a grouped
> `where((q) => q.where(...).orWhere(...))`, or it would reach rows of other users.

A full notifications page:

```ts
router
  .get('/notifications', async (ctx) => {
    return ctx.inertia.render('notifications', await inbox.page(ctx))
  })
  .use(middleware.auth())
```

### Routes

`router.notifications({ prefix?, middleware? })` registers these routes as one
group named `notifications.*`. Everything is scoped to the authenticated user
(and tenant): an id of someone else answers 404. Every JSON response carries
`counts`; the POSTs also carry the `change` they made.

| Route                               | Description                                                                                                                                      |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /_notifications`               | List. Query: `filter` (`all`, `unread`, `archived`), `category`, `cursor`, `per_page` (≤ `maxPerPage`). Returns `{ items, nextCursor, counts }`. |
| `GET /_notifications/counts`        | `{ counts }`.                                                                                                                                    |
| `GET /_notifications/:id`           | One item.                                                                                                                                        |
| `GET /_notifications/:id/open`      | Marks the item read and redirects to its `url` (or `/` if the url is unsafe).                                                                    |
| `POST /_notifications/:id/read`     | Also `unread`, `archive`, `unarchive`, `delete`.                                                                                                 |
| `POST /_notifications/:id/complete` | Body: `{ action?, message? }`.                                                                                                                   |
| `POST /_notifications/read`         | Mark all read. Also `seen`, `archive`. Body: `{ before?, category? }`.                                                                           |
| `POST /_notifications/batch`        | Body: `{ action, ids }` (at most 100 ids; foreign ids are ignored).                                                                              |

> `GET /:id/open` marks the item read **on a GET**, by design: it is the link
> you put in emails and push notifications.

Actions turned off in the config answer 404.

**Calling the routes from the browser.** They are plain JSON routes, not
Inertia visits:

- Send `Accept: application/json`. The routes answer their own errors as JSON,
  but anything handled by your app's exception handler (a 500, a CSRF failure)
  is negotiated, and without that header you get an HTML page back.
- Send the XSRF header on every POST when Shield's CSRF protection is on:
  `X-XSRF-TOKEN` with the value of the `XSRF-TOKEN` cookie (axios does this on
  its own, `fetch` does not).
- Error shapes: `401` and `404` answer `{ message }`; `422` answers
  `{ errors: [{ field, message, rule }] }` (VineJS messages).
- An `:id` that is not a UUID does not match any inbox route, so it falls
  through to **your app's** 404 handling (which may render an Inertia or HTML
  page), not to `{ message }`.

### Shared prop

`shareInbox(ctx)` adds `inbox` (configurable) to every page, always included in
partial reloads:

```json
{
  "url": "/_notifications",
  "channel": null,
  "allowedActions": ["read", "seen", "unread", "archive", "unarchive", "delete", "complete"],
  "counts": { "unread": 1, "unseen": 1 },
  "latestIds": ["01a231c5-85d3-7067-ad87-1c462667fa6c"],
  "revision": "2026-12-01T13:22:42.000Z#1"
}
```

`revision` is **opaque**: compare it, never parse it. It changes when items are
added, updated or removed, so a client can tell whether its cached list is
stale (timestamps have second precision on SQLite and MySQL). It is `null` when
the inbox is empty.

`url` is the real url of the list route (`notifications.index`), so it follows
the `prefix` given to `router.notifications()` and any group the routes sit in.
Before the routes are registered it falls back to `routePrefix`.

### Wire types

Every JSON shape the server sends (`InboxItem`, `InboxCounts`, `ActionData`,
`InboxChange`, `ToastData`, `InboxSharedProp` and the route responses
`ListResponse`, `ItemResponse`, `ChangeResponse`, `CountsResponse`) lives in one
module without AdonisJS imports or augmentations, so a browser tsconfig can use
it directly:

```ts
import type { InboxItem, InboxSharedProp } from 'adonis-inertia-notifications/wire'
```

The same types are also exported from the package root and from `./types`.
The module also exports the two header names the client needs:
`TRANSMIT_UID_HEADER` (`x-transmit-uid`, the realtime connection id of the tab
making a change, left out of the broadcast) and `TOASTS_HEADER`
(`X-Notifications-Toasts`).

### Realtime (`InboxBroadcaster`)

The manager announces new items and changes through an optional
`InboxBroadcaster` (`inbox.setBroadcaster(...)`), which the realtime transport
of the next release implements. Its methods may be sync or async; a failure is
logged and never fails the send. When it implements `channelFor(target)`, the
shared prop's `channel` carries that channel name (otherwise `null`).

> A `.key()` send that replaces an existing item fires `arrived` again **with
> the id the client may already hold**: clients update that item in place (and
> move it to "unread") instead of adding a duplicate.

### Commands

| Command                                   | Description                                                        |
| ----------------------------------------- | ------------------------------------------------------------------ |
| `node ace make:inbox-notification <name>` | Create a Facteur notification delivered by the inbox channel.      |
| `node ace inbox:prune [--days=N]`         | Delete read or archived items older than N days (unread are kept). |

## Configuration

`config/inbox.ts` (the key is `inbox`; `notifications` belongs to Facteur):

```ts
import { defineConfig } from 'adonis-inertia-notifications'

export default defineConfig({
  table: 'inbox_notifications',
  notifiableType: 'users',
  routePrefix: '/_notifications',
  sharedProp: 'inbox',
  flashKey: 'notifications',
  perPage: 20,
  maxPerPage: 100,
  pruneAfterDays: 90,
  actions: { unread: true, archive: true, delete: true, complete: true },
})
```

Every option is optional; the values above are the defaults.

## Client

React and Vue components, headless hooks and realtime updates through
`@adonisjs/transmit` are **coming in the next release**.

## Credits

Inspired by [inertiaui/notifications](https://github.com/inertiaui/notifications)
(Laravel), adapted to AdonisJS, Facteur and the AdonisJS Inertia adapter.

## License

MIT

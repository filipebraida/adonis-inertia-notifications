# adonis-inertia-notifications

In-app notifications for [Inertia.js](https://inertiajs.com) on
[AdonisJS](https://adonisjs.com): an inbox stored in your database and
server-side toasts, delivered through [Facteur](https://facteur.julr.dev).
Send a notification the way you already do with Facteur, and the package owns
the rest: the table, the JSON routes, the counts shared with every page and the
toast plumbing across redirects.

> This release ships the **server side** and a headless **React client**
> (`useNotifications`, `useToasts`, realtime through `@adonisjs/transmit`). The
> ready-made components (`<Toaster>`, `<NotificationCenter>`,
> `<NotificationList>`) and the Vue client are **coming in the next release**;
> the hooks below are enough to build your own bell today.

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
- Optional, for the React client: `react` ^19 and `@inertiajs/react` ^3.11
- Optional, for realtime: `@adonisjs/transmit` ^3 and `@adonisjs/transmit-client` ^1.1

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
import router from '@adonisjs/core/services/router'
import { middleware } from '#start/kernel'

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

| Method                                  | Description                                                                                                                   |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `InboxMessage.make(title, values?)`     | Title (a translation key or literal text) and its ICU `{name}` values.                                                        |
| `.body(text, values?)`                  | Secondary text, same rules as the title.                                                                                      |
| `.url(href)`                            | Where the item leads when clicked (`GET /_notifications/:id/open`).                                                           |
| `.toRoute(name, params?, { qs }?)`      | Like `.url()`, from a route name. Resolved when the message is built and stored as a link. Works in commands and workers too. |
| `.action(ToastAction)` / `.actions([])` | Buttons on the item.                                                                                                          |
| `.icon(name)` / `.image(src)`           | Icon name (resolved by the client) or image URL.                                                                              |
| `.actor(actor)`                         | `{ name, avatar? }`, or any object with `toInboxActor()`.                                                                     |
| `.category(name)` / `.group(name)`      | Category (filterable) and group label.                                                                                        |
| `.key(key)`                             | Upsert: replaces the recipient's item with the same key, which comes back unread (same id).                                   |
| `.once(key)`                            | Idempotent: skips the send when an item with this key exists, even under concurrent sends.                                    |
| `.with(meta)`                           | Free-form metadata for the client.                                                                                            |
| `.toast(type)`                          | Ask the client to also show the item as a toast when it arrives.                                                              |
| `.quiet()`                              | Store without announcing it in realtime.                                                                                      |
| `.from(this)`                           | Takes the type (`options.identifier` or the class name) and `options.category` from the notification.                         |
| `.type(id)`                             | Explicit type, instead of `.from(this)`.                                                                                      |
| `.useTransaction(trx)`                  | Store inside your transaction; the "arrived" event waits for the commit.                                                      |

**`.from(this)` (or `.type()`) is required.** Facteur does not pass the
notification to the channel, so the message has to carry its type. Without
either, the channel throws `E_INBOX_MISSING_TYPE` and nothing is stored.

> With a **nested** transaction (a savepoint) passed to `.useTransaction()`,
> the realtime "arrived" event fires when the savepoint is released, not when
> the outer transaction commits, and its counts are read inside the
> transaction (they can miss what others commit before it does). Pass the
> outer transaction when the event must wait for the real commit.

### `ToastAction`

Shared by inbox items and toasts.

| Method                                                              | Description                                                                                                      |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `ToastAction.make(label, values?)`                                  | A button with this label (a key or literal text) and its `{placeholder}` values.                                 |
| `.url(href)`                                                        | Inertia visit (GET).                                                                                             |
| `.toRoute(name, params?, { qs }?)`                                  | Like `.url()` (GET), from a route name.                                                                          |
| `.post(href, data?)` / `.put(...)` / `.patch(...)` / `.delete(...)` | Inertia visit with that method and body.                                                                         |
| `.external()`                                                       | Full browser navigation instead of an Inertia visit.                                                             |
| `.openUrlInNewTab()`                                                | Open the URL in a new tab.                                                                                       |
| `.event(name, payload?)`                                            | Handled on the client: dispatches an event.                                                                      |
| `.preserveScroll(flag = true)` / `.preserveState(flag = true)`      | Options for the Inertia visit. Unset (`null`), the client uses its default for the method; `false` overrides it. |
| `.only(['props'])`                                                  | Partial reload: the visit fetches only these props.                                                              |
| `.keepOpen(flag = true)`                                            | The toast stays open after the action ran.                                                                       |
| `.altText(text, values?)`                                           | Where else to do the same, for screen reader users.                                                              |
| `.result(text, values?)`                                            | What an inbox item shows once this action succeeds.                                                              |

Every action reaches the client with all these fields, `false` or `null` when
unset (actions stored by older versions get the defaults when read). The label,
`altText` and `result` are translated like titles: a toast's when it is
delivered, an inbox item's when it is read (they are stored untranslated, with
their values, so each reader gets their own locale).

> **Urls are sanitized when sent to the client.** The `url` of an item and of
> every action (inbox or toast) is kept only if it is a same-site path (`/x`,
> but not `//host` or `/\host`), an absolute `http(s)` url, or a `mailto:` or
> `tel:` link, without whitespace or control characters; anything else
> (`javascript:`, `data:`, relative paths without `/`) reaches the client as
> `null`. The client applies the same rule again before running an action.
> The `GET /:id/open` redirect is stricter: only paths and `http(s)` urls,
> anything else goes to `/`. External `http(s)` urls are **allowed on
> purpose**, since notifications often link to other sites: this is not an
> open-redirect guard for external hosts, so check the host yourself if users
> must stay on your domain. An absolute url on another origin is followed with
> a full browser navigation even without `.external()`, since an Inertia visit
> cannot cross origins.

### Toasts: `ctx.toast` and `Toast`

```ts
ctx.toast.success('Saved', { description: 'Your changes were stored.' })
ctx.toast.error('Payment failed').persistent().action(ToastAction.make('Retry').post('/pay'))
ctx.toast.push(Toast.warning('Low balance').duration(10_000))
ctx.toast
  .loading('Importing contacts…')
  .id(`import-${id}`)
  .progress(done / total)
ctx.toast.push(Toast.make('Sophie invited you', 'invite').with({ team: 'Acme' }))
```

| Method                                                                         | Description                                                                                                                                                                                         |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ctx.toast.default / success / info / warning / error / loading(title, opts?)` | Queue a toast; `opts.description` is optional. Returns the `Toast`.                                                                                                                                 |
| `ctx.toast.push(toast)`                                                        | Queue a `Toast` built elsewhere.                                                                                                                                                                    |
| `Toast.make(title, type = 'info')`                                             | Build a toast. `type` is a built-in one or your own (`'deployment'`: lowercase letters, digits, dashes).                                                                                            |
| `Toast.default / success / info / warning / error / loading(title)`            | Build a toast of that type. `loading` is persistent unless given a duration.                                                                                                                        |
| `.values({ name })`                                                            | Values for the title's `{placeholders}`.                                                                                                                                                            |
| `.description(text, values?)`                                                  | Secondary text and its values.                                                                                                                                                                      |
| `.duration(ms)` / `.persistent()`                                              | Auto-dismiss delay, or never. Unset, the client picks its default. Negative, NaN or infinite values are ignored.                                                                                    |
| `.id(id)`                                                                      | Stable id, so the client replaces the open toast with the same id (`explicitId: true`). Without it, identical toasts are counted ("×2").                                                            |
| `.action(ToastAction)`                                                         | A button.                                                                                                                                                                                           |
| `.progress(n)`                                                                 | A progress bar, from 0 to 1 (clamped); `null` removes it.                                                                                                                                           |
| `.icon(name)` / `.image(url)`                                                  | An icon name the client resolves, or an image (an avatar) in place of the icon. Only rooted paths and `http(s)` images are kept: `data:`, `javascript:`, `//host` and relative paths become `null`. |
| `.dismissible(flag = true)`                                                    | `false`: no dismiss button, Escape or swipe.                                                                                                                                                        |
| `.position('top-center')`                                                      | Overrides the Toaster's position (`top-` or `bottom-` + `left`, `center`, `right`).                                                                                                                 |
| `.toaster(name)`                                                               | Shows the toast in the Toaster with that name.                                                                                                                                                      |
| `.with(data)`                                                                  | Data for the component that renders the type (`toast.data`). Each call adds to the earlier ones.                                                                                                    |
| `Toast.configureUsing(fn)`                                                     | Defaults for every toast created afterwards (`fn` receives the toast). Process-wide; `null` removes it. See below.                                                                                  |

**Translation.** Title, description and the action texts follow the inbox
rule: a translation key is translated, anything else is literal text whose
`{placeholders}` are filled from the values. It happens when the toast is
delivered (flashed for the next request, rendered by `flashToasts`, or sent in
the header), with `ctx.i18n`, so in the locale of that request. A toast
flashed before a redirect is translated in the locale of the request that
flashed it, not the one that shows it. Without `@adonisjs/i18n` the
placeholders are still filled. A malformed message never fails the request.

```ts
ctx.toast.success('toasts.saved').values({ name: invoice.number })
ctx.toast.push(Toast.error('Import failed').description('toasts.rows_failed', { count }))
```

**Defaults for every toast.** `Toast.configureUsing` keeps one callback for the
whole process, so call it once while the app boots (a provider's `boot()` or a
preload file), never in a request: each call replaces the previous callback.
It runs when a toast is created, after the type's own defaults, so options set
on the toast itself still win. An error it throws is not caught: it surfaces
where the toast is created:

```ts
// start/toasts.ts (preloaded)
Toast.configureUsing((toast) => toast.position('top-right'))
```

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
| `counts(target)`                                             | `{ unread, unseen, at }`, archived items excluded.                                          |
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

`router.notifications({ prefix?, middleware?, as? })` registers these routes as
one group named `inbox.*` (`inbox.index`, `inbox.read`, ...), which leaves
`notifications.*` to your own pages. Pass `as` to name them otherwise; a name
your app already uses makes the router refuse the duplicate when it commits
the routes (at boot). Everything is scoped to the authenticated user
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
partial reloads. The key is typed, so the page props know it; if you change
`sharedProp` (or `flashKey`), name the key for the types too:
`shareInbox<'myInbox'>(ctx)`, `flashToasts<'alerts'>(ctx)`.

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

`url` is the real url of the list route, read from the route itself, so it follows
the `prefix` and `as` given to `router.notifications()` and any group the routes
sit in.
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
`InboxBroadcaster` (`inbox.setBroadcaster(...)`). When `@adonisjs/transmit` is
installed, the provider sets up the Transmit broadcaster and the channel
authorization on its own (see [Realtime with Transmit](#realtime-with-transmit)).
A custom broadcaster's methods may be sync or async; a failure is logged and
never fails the send. When it implements `channelFor(target)`, the shared
prop's `channel` carries that channel name (otherwise `null`).

> A `.key()` send that replaces an existing item fires `arrived` again **with
> the id the client may already hold**: clients update that item in place (and
> move it to "unread") instead of adding a duplicate.

### Commands

| Command                                   | Description                                                        |
| ----------------------------------------- | ------------------------------------------------------------------ |
| `node ace make:inbox-notification <name>` | Create a Facteur notification delivered by the inbox channel.      |
| `node ace inbox:prune [--days=N]`         | Delete read or archived items older than N days (unread are kept). |

### Running it in production

- **Short-lived senders.** Transmit publishes to its transport without
  waiting for it. A process that sends a notification and ends right away
  (a script, a one-off job) must shut the app down gracefully so the publish
  goes out; an abrupt `process.exit()` can drop the realtime event. The item
  itself is already stored, so the recipient still sees it on the next visit.
- **More than one server.** Behind a load balancer, configure Transmit with
  its Redis transport, or a message published on one node never reaches the
  tabs connected to another.
- **Restarts and outages.** `@adonisjs/transmit-client` stops reconnecting
  after 5 failed attempts (about 15 seconds), and an Inertia tab never
  reloads: create the client with
  `maxReconnectAttempts: Number.POSITIVE_INFINITY` so it keeps retrying. After
  it reconnects, the inbox refreshes its counts and loaded list, so whatever
  was sent meanwhile shows up. While the connection is down the counts are
  polled every 30 s (`fallbackPoll`), which also covers the case the browser
  does not recover from: a proxy answering the event stream with an HTTP
  error (a 502 or 503 during a deploy) closes it for good.
- **Modular apps.** `configure` publishes the migration to
  `database/migrations`; move it wherever your migrations live.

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

The React client lives in `adonis-inertia-notifications/react`: two hooks
over small external stores, a `toast` object and a `runAction` helper for
code outside components, and a styled [`<Toaster>`](#toaster) (the hooks
also work with markup of your own). It also re-exports the types
you render with (`InboxItem`, `InboxCounts`, `ToastData`, `ActionData`,
`InboxFilter`). (The framework-agnostic core is exported from
`adonis-inertia-notifications/client`: `initNotifications`,
`getNotificationsClient`, `createInertiaBindings`, `transmitAdapter`,
`runAction`, `InboxHttpError` and their types.)

### Setup (`inertia/app.tsx`)

Call `initNotifications()` **once, in the browser entry, before
`createInertiaApp`**. Inertia 3 has no getter for the current page: the first
page's props (the inbox counts, the first toasts) only reach listeners that are
already attached when Inertia boots. Later calls return the same client and
ignore their options.

With realtime through Transmit:

```tsx
// inertia/app.tsx
import { createInertiaApp } from '@inertiajs/react'
import { Transmit } from '@adonisjs/transmit-client'
import { initNotifications, transmitAdapter } from 'adonis-inertia-notifications/react'

initNotifications({
  realtime: transmitAdapter(
    new Transmit({
      baseUrl: window.location.origin,
      // keep retrying through a network outage (the default gives up after ~15 s)
      maxReconnectAttempts: Number.POSITIVE_INFINITY,
    })
  ),
})

createInertiaApp({/* ... */})
```

If your app loads the Transmit client lazily, pass a promise or a factory
instead of an instance. The factory runs once, on the first subscription;
until it resolves nothing subscribes and the client id is `null`:

```tsx
initNotifications({
  realtime: transmitAdapter(() => getTransmitSingleton()),
})
```

A factory that fails (a chunk that did not download) is called again after 5 s
and 30 s while a channel is subscribed, and then on the next subscription. A
`load()` called on a page whose props do not carry the inbox prop ends without
a request.

Without Transmit, the counts follow page visits; add polling if you want them
to move on their own:

```tsx
initNotifications({ poll: 30_000 }) // refresh the counts every 30 s
```

| Option         | Default           | Description                                                                                                                   |
| -------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `realtime`     | `null`            | A realtime adapter (`transmitAdapter(...)`). `null`/`false`/unset turns realtime off.                                         |
| `poll`         | off               | Counts refresh interval in ms, also usable next to `realtime` as a fallback. `0`/`false`/`null`/unset is off.                 |
| `fallbackPoll` | `30000`           | Counts refresh interval in ms while `realtime` is disconnected. `0`, `false` or `null` turn it off; unused when `poll` is on. |
| `crossTab`     | `true`            | Relays this tab's actions to the other tabs (`BroadcastChannel`).                                                             |
| `toasts`       | see below         | Toast durations, limit and queue (`ToastSettings`).                                                                           |
| `maxToasts`    | `5`               | Alias of `toasts.limit` (which wins).                                                                                         |
| `errorToasts`  | `false`           | A toast when a request fails, in place of Inertia's error dialog. See [Error toasts](#error-toasts).                          |
| `flashKey`     | `'notifications'` | Must match `flashKey` in `config/inbox.ts`.                                                                                   |
| `sharedProp`   | `'inbox'`         | Must match `sharedProp` in `config/inbox.ts`.                                                                                 |

Polling pauses while the tab is hidden and catches up when it comes back.
`initNotifications()` returns the client; `client.destroy()` detaches it (for
tests or HMR). Components still mounted keep showing the last state.

#### Error toasts

With `errorToasts` on, a failed request through Inertia's http client shows
an error toast, and for a visit the toast takes the place of Inertia's error
dialog. This covers Inertia visits (`runAction` visits included: they go to
your app's urls), `useHttp` and the `http` helpers. They are off by default,
as in the reference. The recommended setup turns them on in production only:

```ts
initNotifications({ errorToasts: import.meta.env.PROD })
```

In development, Inertia's dialog shows the AdonisJS error page of a 500,
which a toast would hide. Also, an app that turns them on must render the
toasts (`useToasts()` or a `<Toaster>`): without a renderer, the failure
would disappear silently instead of showing the dialog.

The texts come from the `error_toast_` translations (`setTranslations()`).
500, 503 and the other 5xx share the `error_toast_5xx` key, and their
`error_toast_5xx_description`:

| Key       | Default title                | Covers                                      |
| --------- | ---------------------------- | ------------------------------------------- |
| `403`     | This action is unauthorized. | 403                                         |
| `419`     | This page has expired.       | 419 (CSRF token or session expired)         |
| `429`     | Too many requests.           | 429                                         |
| `500`     | Something went wrong.        | 500                                         |
| `503`     | Something went wrong.        | 503                                         |
| `default` | Something went wrong.        | any other 5xx (500 and 503 fall back to it) |
| `network` | You appear to be offline.    | a request that got no answer at all         |

```ts
initNotifications({ errorToasts: true }) // the defaults
initNotifications({
  errorToasts: {
    419: 'Your session expired. Refresh the page.', // on, with this text
    503: false, // leaves 503 to Inertia's dialog
  },
})
```

- Other statuses (404, a bare 409) keep Inertia's behaviour, and validation
  errors (422) never toast: show them next to the form fields. A 409 asset
  version mismatch is a full reload Inertia does on its own.
- An Inertia page answered with an error status (your own error page)
  renders as usual, without a toast.
- `network` means the request got no answer (Inertia's `ERR_NETWORK`). Other
  errors thrown while a visit is handled (a stale chunk after a deploy, a
  throwing `onSuccess`, a render error) do not show it.
- When the server sent toasts with the failure, they take the place of the
  error toast; the dialog still stays away.
- A visit shows one toast: it comes from the http client's failure, and
  Inertia's `httpException` event only keeps the dialog away. A visit whose
  own `onHttpException` returns `false` still gets the toast. A prefetch that
  fails shows an error toast too, as in the reference.
- Each text has a fixed id, so a failure repeated while its toast is open
  updates that toast instead of stacking another. Error toasts stay open
  until dismissed (`toasts.persistentErrors`).
- The inbox's own requests never toast; the inbox exposes its failures in
  `error`. They are told apart by the error object Inertia's client throws
  back to the caller, so an app request to the same url at the same moment
  still toasts. While an inbox request is in flight, any failure waits up to
  10 s for it to settle before it is reported. Two cases can still let a
  failure of the inbox show a toast: an app `http.onError` handler that
  throws (the inbox's request then rejects with that handler's error, not
  the original one, so it cannot claim it), and app `http.onError` handlers
  that take longer than 10 s in total (the wait ends and the failure is
  reported). A custom http client must rethrow the same error object it
  passed to `http.processError()` (Inertia's XHR and axios clients do), or
  failures of the inbox may toast too.

### `useNotifications()`

```tsx
const { counts, items, loaded, loading, error, read, load } = useNotifications()
```

| State                                          | Type                              | Description                                                                 |
| ---------------------------------------------- | --------------------------------- | --------------------------------------------------------------------------- |
| `ready`                                        | `boolean`                         | The shared prop was seen (false on a logged-out page).                      |
| `counts`                                       | `{ unread; unseen; at }`          | Kept current by page visits, realtime, other tabs and polling.              |
| `items`                                        | `InboxItem[]`                     | The loaded page(s) of the list; empty until `load()`.                       |
| `loaded`                                       | `boolean`                         | `load()` ran at least once for the current filter.                          |
| `loading`                                      | `boolean`                         | A list request is in flight.                                                |
| `nextCursor`                                   | `string \| null`                  | Non-null while there is a next page (`loadMore()`).                         |
| `filter`                                       | `'all' \| 'unread' \| 'archived'` | The filter of the loaded list.                                              |
| `error`                                        | `Error \| null`                   | The last failed request; optimistic changes are rolled back when one fails. |
| `channel`, `url`, `allowedActions`, `revision` |                                   | From the shared prop.                                                       |

| Action                            | Description                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------------ |
| `load(filter?)` / `loadMore()`    | Fetch the first / next page of the list; a `load()` before the shared prop is seen waits for it. |
| `read(id)` / `unread(id)`         | Optimistic; the counts update at once.                                                           |
| `archive(id)` / `unarchive(id)`   | Optimistic.                                                                                      |
| `remove(id)`                      | Deletes the item.                                                                                |
| `complete(id, action?)`           | Completes an actionable item.                                                                    |
| `markAllRead()` / `markAllSeen()` | Bulk actions; call `markAllSeen()` when the panel opens.                                         |
| `refresh({ list? })`              | Refetch the counts (and the loaded list, unless `list: false`).                                  |
| `runAction(action)`               | Run an item action: Inertia visit, external link or DOM event.                                   |

Every action is bound once per client, so the functions keep their identity
across renders.

### `useToasts()` and `toast`

```tsx
const { toasts, state, update, dismiss, pause, resume, timer, runToastAction, runAction } =
  useToasts()
```

`toasts` holds the toasts on screen (`VisibleToast`): the `ToastData` fields
(`id`, `type`, `title`, `description`, `duration`, `actions`, `icon`, `image`,
`progress`, `dismissible`, `position`, `toaster`, `data`) plus `count` (the same
toast shown again while open, "×2"), `revision` (bumped when the text changes,
to announce it again), `politeness`, `pendingAction` (the index of the action
running) and `state`: `visible`, or `closing` while it plays its exit animation
(`toasts.removeDelay`, 200 ms). Toasts beyond the limit wait in a queue and are
only counted, in `state.queued`. `duration` is already resolved: `null` means it
stays open.

Toasts arrive from the server's `ctx.toast` (flash after a redirect, or the
`X-Notifications-Toasts` header on JSON responses) and from the client:

```ts
import { toast } from 'adonis-inertia-notifications/react'

toast('Export queued') // info; also toast.default / info / success / warning / error / loading
const id = toast.success('Saved', { description: 'All good.', duration: 4000 })
toast.dismiss(id) // or toast.dismiss() for all

// Change an open toast; omitted fields keep their value. A new title, type,
// description, duration or actions restarts its timer; progress does not.
const upload = toast.loading('Uploading 1 of 3…', { progress: 0, dismissible: false })
toast.update(upload, { title: 'Uploading 2 of 3…', progress: 0.5 })
toast.success('3 files uploaded', { id: upload, dismissible: true }) // replaces it in place

// A loading toast until the promise settles, then success or error in its place.
const report = await toast
  .promise(buildReport(), {
    loading: 'Building report…',
    success: (r) => `${r.name} is ready`,
    error: 'Could not build the report',
  })
  .unwrap()

// An Inertia visit: a loading toast (with the upload progress) while it runs.
router.post('/invoices', data, toast.track({ loading: 'Saving…', error: 'Could not save' }))
// Your own visit options and callbacks go second and keep working.
form.post('/invoices', toast.track({ loading: 'Saving…' }, { onSuccess: () => form.reset() }))

// The toasts header of a response that did not go through Inertia.
toast.fromHeaders((await fetch('/api/copy', { method: 'POST' })).headers)
```

Options (all optional): `id` (replace the toast with that id), `type`,
`description`, `duration` (ms, `null` to keep it open, left out for the
default), `action`/`actions`, `icon` (a name, never a url), `image` (rooted
paths and http(s) only), `progress` (0..1), `dismissible`, `position`, `toaster`,
`data`, `politeness`, `onClose(reason)` and `onRemove()`. Close reasons:
`timeout`, `dismiss`, `swipe`, `escape`, `action`, `replaced`, `overflow`,
`programmatic` (a `dismiss()` call).

Actions take the fields of `ActionData` (`url`, `method`, `data`, `external`,
`newTab`, `event`, `payload`, `preserveScroll`, `preserveState`, `only`,
`keepOpen`, `altText`), and in the browser also `onClick(toast)`: return a
promise to keep the toast open, with the action pending, until it settles.
`runToastAction(id, index)` runs one: the toast closes once it succeeded (a
failed visit leaves it open to try again), unless `keepOpen`. An action that
sends POST/PUT/PATCH/DELETE keeps the page's state and scroll when it lands
back on the current page (an Undo that redirects back); GET visits start fresh;
an explicit `preserveScroll`/`preserveState` always wins. Action urls are vetted
again on the client: `javascript:` and `data:` urls never run, for toasts made
in the browser too.

**Durations.** Without a `duration`, a toast stays 2 s plus 60 ms per
character, between 5 and 12 s (warnings at least 8 s). Errors, loading toasts
and toasts with an action stay open (an action may need time to reach), unless
every action has an `altText` telling where else to do the same.
**Duplicates.** The same toast (type, title and description; no id, actions or
data, where an empty `data` object counts as none) shown while open is counted
("×2", `count`) instead of stacked. Server
toasts count too, also with actions (as long as they are the same), unless
the app gave them an id with `.id()`: that id replaces the open toast instead
(a progress message, say). The id the server generates otherwise is only a
delivery id (`ToastData.explicitId: false`), so one response that carries the
same toast in the flash and the header still shows it once, and a toast the
user dismissed does not come back when the same delivery id arrives again. A
plain toast is never counted into an open toast that has an id: it shows on
its own.
**Queue.** Beyond `limit` per toaster, toasts wait; errors first, then
warnings, then toasts with actions, then the rest.

`pause(id?, reason?)`/`resume(id?, reason?)` stop and restart timers (one
toast's, or all without an id) per reason: they run again once every reason is
resumed, with at least a second left. `timer(id)` returns
`{ duration, remaining, paused }`.

```ts
initNotifications({
  toasts: {
    limit: 3, // per toaster; default 5
    overflow: 'queue', // or 'drop-oldest' / 'hide'
    defaultDuration: 6000, // or (toast) => ms | null; unset = by length
    persistentErrors: true, // errors stay open
    durationScale: 1, // multiply every timed toast
    autoDismiss: true, // false keeps every toast open
    removeDelay: 200, // exit animation, ms; 0 removes at once
    dedupe: true,
  },
})
```

`runAction(action)` (from the hook, or exported at the top level for code
outside components) runs an action outside any toast; before
`initNotifications()` it does nothing and warns once, like `toast` (whose
`promise` and `track` still run the work and your callbacks).

### `<Toaster>`

A styled Toaster, adapted from
[inertiaui/notifications](https://github.com/inertiaui/notifications). It
shows the toasts of the store above (flashed by `ctx.toast`, or made with
`toast()` in the browser) and takes care of stacking, timers, swiping, the
keyboard and screen readers. Render exactly one where it is never
unmounted by a visit: next to `<App>` in `createInertiaApp`'s `setup`, so
guest and signed-in pages share it whatever layout they use:

```tsx
// inertia/app.tsx
import { Toaster } from 'adonis-inertia-notifications/react'

createInertiaApp({
  // ...
  setup({ el, App, props }) {
    createRoot(el).render(
      <>
        <App {...props} />
        <Toaster />
      </>
    )
  },
})
```

A persistent layout works too. A layout that each page renders itself is
mounted again on every visit; the toasts survive it (they live in the
client), but two such layouts on one page would render two Toasters.

It needs Tailwind CSS v4.1 or newer. `react-dom` is an optional peer
dependency of the package (the server side does not need it), but the
`adonis-inertia-notifications/react` entry imports it for the Toaster's
portal, so it must be installed even if you only use the hooks; every React
DOM app already has it.

In the stylesheet that imports Tailwind, import the theme and let Tailwind
scan the package's built client, where the Toaster's classes live. The
`@source` path is relative to that CSS file and must reach the installed
package's `build/src/client`. In a single app, from `inertia/css/app.css`:

```css
@import 'tailwindcss';
@import 'adonis-inertia-notifications/theme.css';
/* Optional: map the toast tokens to the shadcn/ui variables (--popover, --border, ...). */
@import 'adonis-inertia-notifications/shadcn.css';

@source '../../node_modules/adonis-inertia-notifications/build/src/client';
```

In a monorepo, point at wherever the package is installed for that app. With
the app in `apps/web` and its CSS in `apps/web/inertia/css/app.css`, the
package may sit in the app's own `node_modules` (pnpm) or be hoisted to the
root one:

```css
/* apps/web/inertia/css/app.css, package in apps/web/node_modules */
@source '../../node_modules/adonis-inertia-notifications/build/src/client';
/* or, hoisted to the repository root's node_modules */
@source '../../../../node_modules/adonis-inertia-notifications/build/src/client';
```

The `@import`s resolve from the CSS file that contains them, like any
import, so they belong in the stylesheet of the app that depends on the
package. A shared UI package of the monorepo (a `packages/ui` with the
shadcn `globals.css`) usually does not depend on it: import that file from
the app's stylesheet first, then the theme. The starter kit does this, with
its stylesheet deeper in the app:

```css
/* apps/web/app/core/ui/css/app.css */
@import 'tailwindcss';
@import '@workspace/ui/globals.css';
@import 'adonis-inertia-notifications/theme.css';
@import 'adonis-inertia-notifications/shadcn.css';

@source '../../../../node_modules/adonis-inertia-notifications/build/src/client';
```

A Storybook (or any other app) that imports this stylesheet gets the theme
and the `@source` with it, since both resolve from the stylesheet's own
folder. A pnpm `injected` dependency is a symlink in `node_modules`, which
Tailwind follows.

If the toasts render unstyled, the `@source` path does not reach the package.

On the server and during hydration the Toaster renders nothing; the toasts
appear once the page is hydrated, in an element of their own appended to
`<body>`.

#### Props

| Prop            | Default          | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `position`      | `'bottom-right'` | `top-left`, `top-center`, `top-right`, `bottom-left`, `bottom-center` or `bottom-right`, for toasts without a `position` of their own.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `name`          |                  | Shows only the toasts whose `toaster` option has this name. Toasts without one go to the Toaster without a name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `expand`        | `false`          | Shows every toast at full height instead of stacking them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `visibleToasts` | `3`              | How many toasts show in the collapsed stack.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `progress`      | `false`          | A bar that counts down the time left on timed toasts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `swipe`         | `true`           | Whether a toast can be swiped away toward its edge.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `hotkey`        | `'F8'`           | The [`KeyboardEvent.code`](https://developer.mozilla.org/en-US/docs/Web/API/UI_Events/Keyboard_event_code_values) that focuses the newest toast, or codes and modifiers such as `['altKey', 'KeyT']`. `false` turns it off.                                                                                                                                                                                                                                                                                                                                                                                   |
| `aboveModals`   | `true`           | Keeps the toasts usable above the modal dialogs of other libraries and above dialog popovers. Open modal `<dialog>`s are followed either way.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `offset`, `gap` | `1rem`, `0.5rem` | Distance from the screen edges and between expanded toasts, any CSS length.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `labels`        |                  | Texts of this Toaster, in place of the translations: `region` (the region's name, default `'Notifications'`; the shortcut is added as `'Notifications (F8)'`), `dismiss` (default `'Dismiss: {title}'`), `count` (default `'×{count}'`) and `types` (the word announced before the title, defaults `'Success'`, `'Info'`, `'Warning'`, `'Error'`), e.g. `{ dismiss: 'Fechar {title}', types: { error: 'Erro' } }`. Coming from inertiaui/notifications: `label` → `labels.region`, `dismissLabel` → `labels.dismiss`, `typeLabels` → `labels.types`; placeholders are `{title}` and `{count}` (not `:title`). |
| `icons`         | `{}`             | Icons by name: for a toast's `icon` option, for a type (`success`, ...) or replacing a built-in icon (`dismiss`, `spinner`). A React element or a component, which receives the built-in `className`.                                                                                                                                                                                                                                                                                                                                                                                                         |
| `iconResolver`  |                  | `(name, context) => component \| element \| null`, in place of the global `setIconResolver()`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `classes`       | `{}`             | Classes merged over the built-in ones of each part: `toast`, `icon`, `title`, `description`, `actions`, `action`, `dismiss`, `progress`. A conflicting class wins (`{ toast: 'rounded-none' }`).                                                                                                                                                                                                                                                                                                                                                                                                              |
| `components`    | `{}`             | Components that render the toasts of a type, keyed by type, such as `{ invite: InviteToast }`. They receive `toast`, `dismiss` and `runAction(index, event?)`.                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `renderToast`   |                  | `(toast, { dismiss, runAction }) => node`, replacing the content of every toast. Pass the click event to `runAction(index, event)` so modified clicks are left to the browser.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `renderIcon`    |                  | `(toast) => node`, replacing the icon of every toast.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

The most toasts each Toaster shows at once (5 by default; the rest wait in
the queue) is set for the whole app with
`initNotifications({ toasts: { limit } })`, not on the Toaster.

#### Customization

Colors and the radius are Tailwind theme tokens; override them in your CSS
(also under `.dark`):

```css
:root {
  --color-toast-surface: var(--color-white);
  --color-toast-action: var(--color-violet-600);
  --radius-toast: 0.75rem;
}
```

The tokens are `--color-toast-` `surface`, `foreground`, `muted-foreground`,
`border`, `icon`, `icon-hover`, `control-hover`, `ring`, `action`, and one per
type: `default`, `info`, `success`, `warning`, `error`, `loading`. The stack
reads `--toast-offset`, `--toast-gap`, `--toast-peek`, `--toast-width`,
`--toast-duration` and `--toast-easing` on `.notifications-toast-list`.

With `components` or `renderToast` the Toaster still handles stacking,
timers, swiping, the keyboard and announcements; call `runAction(index)` so
the URL rule, the pending state and `keepOpen` still apply. Links, buttons
and form fields never start a swipe; add `data-toast-no-swipe` to anything
else that should not (selectable text, say).

Built-in texts come from the translations (`setTranslations()`, keys
`toaster_label`, `toast_dismiss`, `toast_count`, `toast_type_*`,
`toaster_hotkey_*`); `labels` overrides them for one Toaster.

The first action is the primary one (outlined in the action color), the
rest are secondary. A GET action with a safe url renders as a link
(an `a` element, with `target="_blank" rel="noopener noreferrer"` for `newTab`), so
a middle click or a click with a modifier key opens it the browser's way,
runs nothing and leaves the toast open. Other actions render as buttons. A
plain click runs the action through `runAction` (visits, events, the URL
rule) and closes the toast once it succeeds, unless the action has
`keepOpen`. While a visit runs the action shows a spinner and the toast's
actions are disabled.

#### Keyboard and accessibility

- Press <kbd>F8</kbd> (the `hotkey`) to move focus to the newest toast;
  <kbd>Tab</kbd> moves through the toasts, their actions and dismiss buttons.
- <kbd>Escape</kbd> on a focused toast dismisses it (not an open modal under
  it). Focus moves to the next toast, or back to where it was.
- New toasts never take focus. Screen readers announce each one as plain
  text ("Error: Payment failed. Your card was declined." plus each action's
  `altText`): errors in an assertive live region, the rest in a polite one.
  An updated or repeated toast is announced again.
- The region is named "Notifications (F8)"; each dismiss button is named
  after its toast ("Dismiss: Saved").
- Each type has its own icon shape, so the type does not rely on color.
- Timers stop while the pointer is over the toasts, a toast has focus, a
  toast is being swiped, or the tab is hidden; a resumed toast stays at least
  one more second.
- With reduced motion, toasts fade instead of sliding and the countdown bar
  shows the time left without moving.
- `progress` (0 to 1) renders a `progressbar` named after the toast.

### Example: a bell with shadcn/ui

```tsx
import { Bell } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useNotifications } from 'adonis-inertia-notifications/react'

export function NotificationBell() {
  const { counts, items, loaded, nextCursor, load, loadMore, markAllSeen, read, runAction } =
    useNotifications()

  const onOpenChange = (open: boolean) => {
    if (!open) return
    if (!loaded) void load()
    if (counts.unseen > 0) void markAllSeen()
  }

  return (
    <Popover onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative">
          <Bell className="size-5" />
          {counts.unread > 0 && (
            <span className="absolute -top-1 -right-1 rounded-full bg-red-500 px-1 text-xs text-white">
              {counts.unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 space-y-2">
        {items.map((item) => (
          <div
            key={item.id}
            className={item.readAt ? 'opacity-60' : ''}
            onClick={() => read(item.id)}
          >
            <p className="font-medium">{item.title}</p>
            {item.body && <p className="text-sm text-muted-foreground">{item.body}</p>}
            {item.actions.map((a) => (
              <Button
                key={a.label}
                size="sm"
                variant="link"
                onClick={(e) => {
                  // Keep the row's own click (mark as read) out of it.
                  e.stopPropagation()
                  runAction(a)
                }}
              >
                {a.label}
              </Button>
            ))}
          </div>
        ))}
        {nextCursor && (
          <Button variant="ghost" onClick={() => loadMore()}>
            Load more
          </Button>
        )}
      </PopoverContent>
    </Popover>
  )
}
```

This uses shadcn/ui on Radix. With shadcn/ui on Base UI, the trigger takes a
`render` prop instead of `asChild`:
`<PopoverTrigger render={<Button variant="ghost" size="icon" className="relative" />}>`.

### Example: showing toasts with sonner

```tsx
import { useEffect, useRef } from 'react'
import { toast as sonner } from 'sonner'
import { useToasts } from 'adonis-inertia-notifications/react'

// Sonner has no `default`, `loading` keeps its own spinner, and custom types
// (`'deployment'`) are unknown to it: those use the plain `sonner.message`.
const SONNER_TYPES = ['info', 'success', 'warning', 'error', 'loading'] as const
const show = (type: string) =>
  (SONNER_TYPES as readonly string[]).includes(type)
    ? sonner[type as (typeof SONNER_TYPES)[number]]
    : sonner.message

export function SonnerBridge() {
  const { toasts, dismiss, runAction } = useToasts()
  const shown = useRef(new Set<string>())
  useEffect(() => {
    for (const t of toasts) {
      // Skip toasts on their way out, and each toast after its first time.
      if (t.state !== 'visible' || shown.current.has(t.id)) continue
      shown.current.add(t.id)
      const action = t.actions[0]
      show(t.type)(t.title, {
        id: t.id,
        description: t.description ?? undefined,
        duration: t.duration ?? Infinity, // null: stays until dismissed
        action: action && { label: action.label, onClick: () => runAction(action) },
      })
      dismiss(t.id) // sonner owns it from here
    }
  }, [toasts, dismiss, runAction])
  return null
}
```

Render `<SonnerBridge />` next to sonner's `<Toaster />`.

### Which counts win

Counts reach the browser from several places: the page prop, the answer of an
action, a realtime message, another tab. Each carries `at`, the server time
they were read at, and the store only moves forward: counts older than the
ones on screen are dropped. A prefetched page or a late message cannot bring
an old number back, and nothing has to be awaited before navigating:

```ts
void read(item.id)
router.visit(item.url)
```

If the page is rendered before the server stored the read, it can show the
previous count for a moment, until the read's answer arrives; from then on
that page's older counts lose.

Client-side visits (`router.push`, `router.replace`, `replaceProp`) and
back/forward reuse props rendered earlier; after a back/forward or a
prefetched page the store also asks the server for the counts. With more than
one server, keep their clocks in sync (NTP): the stamp is each server's own,
and a server running ahead makes the others' counts lose for that long.

### SSR

The client modules never touch `window`, `document` or `BroadcastChannel` at
import time. Call `initNotifications()` only in the browser entry
(`inertia/app.tsx`), never in `inertia/ssr.tsx`. On the server the hooks render
the empty state (no counts, no toasts) and fill in after hydration, so the
markup always matches. `<Toaster>` renders nothing on the server and during
hydration.

### Realtime with Transmit

```sh
node ace add @adonisjs/transmit
npm i @adonisjs/transmit-client
```

With `@adonisjs/transmit` installed the provider broadcasts every new item and
change on the notifiable's channel (`notifications/<type>/<id>`, or
`notifications/tenants/<tenant>/<type>/<id>` with a tenant) and **authorizes
those channels automatically**: a user may only subscribe to their own
channel, in their own tenant. The channel check needs to know the user on the
subscribe request, so register Transmit's routes with authentication (an app
that already runs a silent auth middleware in the router stack, like the
AdonisJS starter kits, is covered by it):

```ts
// start/routes.ts
import transmit from '@adonisjs/transmit/services/main'
import { middleware } from '#start/kernel'

transmit.registerRoutes((route) => {
  if (route.getPattern() === '__transmit/subscribe') route.middleware(middleware.auth())
})
```

Notes:

- The client subscribes to the channel named in the shared prop and
  resubscribes when it changes (login, logout, tenant switch). Each time the
  server confirms a subscription it fetches the counts once, to catch
  anything sent between the page render and the subscription. A notifiable
  whose type, id or tenant is empty gets no channel (and no realtime), since
  such a channel would match no authorized pattern.
- The `x-transmit-uid` header is handled for you: each request carries the
  tab's Transmit uid, so the server leaves that tab out of the broadcast it
  already applied.
- Other tabs are updated twice over (realtime and `BroadcastChannel`); both
  converge on the server's counts, which may **briefly lag** in another tab.
- A refused subscription does not throw or show in the hooks: Transmit answers
  it with an error status (400 when the channel check refuses). The adapter
  logs it once to the console and tries again on each reconnection; pass
  `onSubscribeFailed` to `new Transmit({ ... })` for your own handling.
- A custom `RealtimeAdapter` should call the third argument of
  `subscribe(channel, onMessage, onReady)` once the subscription is live;
  the catch-up refresh waits for it.
- Tabs only relay changes to tabs showing the same inbox (same channel, or
  same inbox url without realtime).
- `realtime: false` (or leaving it out) turns realtime off on the client.

### Coming next

`<NotificationCenter>`, `<NotificationList>` and the Vue client are
**coming in the next release**.

## Testing

`adonis-inertia-notifications/testing` reads the toasts a response delivered,
in a Japa test. It works with a `@japa/api-client` response or a plain
`{ headers, body }` object, and takes `assert` from the test context (any
object with `fail(message)` does). It has no dependency on either package.

```ts
import { assertNoToasts, assertToast, readToasts } from 'adonis-inertia-notifications/testing'

// A JSON response: the toasts ride the X-Notifications-Toasts header.
test('saving shows a toast', async ({ client, assert }) => {
  const response = await client.post('/settings').json({ theme: 'dark' })
  assertToast(assert, response, { type: 'success', title: 'Saved' })
  // A subset of the fields; `actions` and other objects are matched by the
  // keys you list. A predicate works too:
  assertToast(assert, response, (toast) => toast.actions.length === 1)
})

// An Inertia page: ask for the page object, the toasts are in its flash.
test('a failed save shows an error', async ({ client, assert }) => {
  const response = await client.get('/settings').header('X-Inertia', 'true')
  assertToast(assert, response, { type: 'error' })
  assert.lengthOf(readToasts(response), 1)
  assertNoToasts(assert, await client.get('/about').header('X-Inertia', 'true'))
})
```

With `@adonisjs/inertia`'s api-client plugin, `client.get('/settings').withInertia()`
sends the same `X-Inertia` header; either way the toasts sit in the page
object's top-level `flash`.

Matching rules: a listed field must be equal; arrays (such as `actions`) must
match in exact length and order, each element as a subset; a key set to
`undefined` requires the field to be absent; `duration: null` means a
persistent toast. A malformed `X-Notifications-Toasts` header, or a body that
looks like JSON but does not parse, fails with a clear error instead of
reading as "no toasts", and a toast present in both the header and the flash
is counted once (by `id`).

A toast queued before a redirect is flashed to the session, so it shows on
the response of the next page you request with the same cookies. If the app
changed `flashKey`, pass `{ flashKey }` as the last argument.

## Credits

Inspired by [inertiaui/notifications](https://github.com/inertiaui/notifications)
(Laravel), adapted to AdonisJS, Facteur and the AdonisJS Inertia adapter.

Parts of the UI layer (theme, icons, translations and, in later releases, the
components) are adapted from inertiaui/notifications, MIT, copyright (c)
Protone Media B.V. The full license text is in [NOTICE.md](NOTICE.md).

## License

MIT

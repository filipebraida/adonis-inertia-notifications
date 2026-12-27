# Sending notifications

This page shows how to describe what a person sees in their inbox, how to add
buttons to it, and how to show a toast from a controller. Read it after
[Getting started](./getting-started.md), once the bell is on screen.

An inbox notification is a Facteur notification class with
`deliverBy: { inbox: true }`. Its `asInboxMessage()` method returns an
`InboxMessage`. A toast is a short message that is shown once and never
stored: you queue it with `ctx.toast` during a request.

## Send your first inbox message

`node ace make:inbox-notification InvoicePaid` creates the class. Fill in
`asInboxMessage()`:

```ts
// app/notifications/invoice_paid_notification.ts
import type User from '#models/user'
import type Invoice from '#models/invoice'
import { Notification } from '@facteurjs/adonisjs/types'
import { InboxMessage, ToastAction } from 'adonis-inertia-notifications'

export default class InvoicePaidNotification extends Notification<User, { invoice: Invoice }> {
  static options = {
    name: 'Invoice paid',
    deliverBy: { inbox: true },
  }

  asInboxMessage() {
    const { invoice } = this.params
    return InboxMessage.make('Invoice {number} was paid', { number: invoice.number })
      .body('The money is in your account.')
      .category('billing')
      .toRoute('invoices.show', { id: invoice.id })
      .action(ToastAction.make('Download').url(`/invoices/${invoice.id}/pdf`).external())
      .from(this)
  }
}
```

Send it with Facteur, for example from a controller:

```ts
import facteur from '@facteurjs/adonisjs/services/main'
import InvoicePaidNotification from '#notifications/invoice_paid_notification'

await facteur.notification(InvoicePaidNotification).params({ invoice }).to(user).send()
```

**`.from(this)` (or `.type()`) is required.** Facteur does not pass the
notification to the channel, so the message has to carry its type itself.
Without `.from()` or `.type()`, the channel throws `E_INBOX_MISSING_TYPE` and
nothing is stored. The class that `make:inbox-notification` creates already
calls `.from(this)`.

## Try a notification out

To see how a notification looks (the bell, the toast, the page, the mail)
without going through the flow that sends it, give its class a
`static sample(to)`: the params the real flow would pass. It gets the user
it goes to (for their name or language) and may be async.

<!-- mirror: tests/types/readme/notification_sample.ts -->

```ts
// app/notifications/member_invited_notification.ts
import { Notification } from '@facteurjs/adonisjs/types'
import { InboxMessage } from 'adonis-inertia-notifications'
import type User from '#models/user'

type Params = { invitee: string }

export default class MemberInvitedNotification extends Notification<User, Params> {
  static options = {
    name: 'member-invited',
    deliverBy: { inbox: true },
  }

  // What `node ace inbox:send` sends: the params of a real invitation.
  static sample(): Params {
    return { invitee: 'Sample Invitee' }
  }

  asInboxMessage() {
    return InboxMessage.make('{name} was invited', { name: this.params.invitee }).from(this)
  }
}
```

Then say how to find the user from what you type, in `config/inbox.ts`:

<!-- mirror: tests/types/readme/find_notifiable.ts -->

```ts
// config/inbox.ts
import { defineConfig } from 'adonis-inertia-notifications'

export default defineConfig({
  // Who `node ace inbox:send` sends to: an email or an id, as typed.
  async findNotifiable(search) {
    const { default: User } = await import('#models/user')
    return search.includes('@') ? User.findBy('email', search) : User.find(search)
  },
})
```

The model is imported inside the hook: the config is read during the
boot, and a model's imports must not hold it up. Then send it:

```sh
node ace inbox:send                                 # asks for both
node ace inbox:send member-invited ana@example.com
```

The notifications listed are the classes Facteur found in `app/` that have
a `sample()`, named by their `options.name`. Every
channel of the notification runs, as on a real send: the inbox item and
its toast appear for that user, the mail goes out (Mailpit in development),
and pushes reach their devices. Each channel is printed as `sent` or
`failed (reason)`; a failed channel makes the command exit 1.

## Describe the message (`InboxMessage`)

`InboxMessage.make()` starts a message. Every method returns the message, so
you can chain them.

| Method                                  | What it does                                                                                                                                                                      |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `InboxMessage.make(title, values?)`     | The title (a translation key or literal text) and the values of its ICU `{name}` placeholders.                                                                                    |
| `.body(text, values?)`                  | Secondary text. Same rules as the title.                                                                                                                                          |
| `.url(href)` | Where the item leads when clicked (through `GET /_notifications/:id/open`): a path of your site (`/invoices/1`, starting with `/`), another site (`https://…`), `mailto:` or `tel:`. See [Which URLs are allowed](#which-urls-are-allowed). |
| `.toRoute(name, params?, { qs }?)`      | Like `.url()`, from a route name. See [Link to a route](#link-to-a-route).                                                                                                       |
| `.action(ToastAction)` / `.actions([])` | Buttons on the item. See [Add buttons](#add-buttons-toastaction).                                                                                                                 |
| `.icon(name)`                           | An icon name. The client resolves it to an icon.                                                                                                                                  |
| `.image(src)`                           | An image URL.                                                                                                                                                                     |
| `.actor(actor)`                         | Who is behind the notification: `{ name, avatar?, key? }`, or any object with a `toInboxActor()` method.                                                                         |
| `.category(name)`                       | The category. Users can filter by it.                                                                                                                                             |
| `.group(name)`                          | The thread the item belongs to. A user mutes a group, and `.collapse()` joins items of the same group.                                                                            |
| `.collapse(minutes = 60)`               | Joins the recipient's items of the same group sent within the window into one item ("Sophie and 3 others").                                                                       |
| `.key(key)`                             | Replaces the recipient's item with the same key. The item comes back on top, unread, under a new id.                                                                              |
| `.once(key)`                            | Sends only once: the send is skipped when an item with this key exists, even when two sends run at the same time. Works together with `.key()`.                                   |
| `.with(meta)`                           | Free-form metadata for the client. Each call adds to the earlier ones.                                                                                                            |
| `.toast(type)`                          | Asks the client to also show the item as a toast when it arrives.                                                                                                                 |
| `.quiet()`                              | Stores the item and lets it arrive quietly: it is counted and listed, but shows no toast and does not call `onArrival`.                                                           |
| `.push(on = true)`                      | Also sends it to the recipient's devices as a web push, once it is stored and committed. Not when it arrives quietly, nor when the user turned push off for its category. See [Web push](./web-push.md). |
| `.mention(flag = true)`                 | The notification is about the recipient (a mention, a reply to them). It reaches them even in a thread they muted.                                                               |
| `.unlessReadWithin(minutes, channels)`  | Sends the other channels only if the item is still unread after `minutes`. See [Digests and notification hours](./digests-and-hours.md).                                         |
| `.from(this)`                           | Takes the type (`options.identifier`, or the class name) and `options.category` from the notification class. It also reads Facteur's `options.critical`.                          |
| `.type(id)`                             | Sets the type yourself, instead of `.from(this)`.                                                                                                                                 |
| `.useTransaction(trx)`                  | Stores the item inside your transaction. The realtime "arrived" event and the web push wait for the commit.                                                                       |

`.from(this)` never overwrites a type or category that `.type()` or
`.category()` already set. The explicit call always wins, in any order.

`.key()`, `.once()`, `.collapse()`, `.quiet()` and `.mention()` are explained
in [Item lifecycle](./item-lifecycle.md), with throttling, snoozing and muting.
Texts, locales and icon names are explained in
[Translations and icons](./translations-and-icons.md).

### Show who did it

```ts
InboxMessage.make('{name} replied to your post', { name: author.fullName })
  .body('Sounds good, ship it.')
  .actor({ name: author.fullName, avatar: author.avatarUrl, key: `user:${author.id}` })
  .group(`post:${post.id}`)
  .collapse(30)
  .from(this)
```

The actor's `key` tells two actors apart when items collapse. Without a key,
the name is used (`name:<name>`). The key is not stored in the item.

`.collapse()` needs `.group()`. It cannot be combined with `.key()` or
`.once()`: `store()` throws `E_INBOX_INVALID_MESSAGE`. The window is at most
366 days; a value that is not a positive number, or is longer, throws a
`RangeError`.

### Link to a route

```ts
InboxMessage.make('Invoice paid')
  .toRoute('invoices.show', { id: invoice.id }, { qs: { tab: 'payments' } })
  .from(this)
```

`.toRoute()` takes the same arguments as AdonisJS's `urlFor`: the route's
name, its params (an object or a list) and `{ qs }`. They are checked the
same way: with the route types AdonisJS generates for your app
(`.adonisjs/server/routes.d.ts`), a name you have no route for, or a missing
param, is a type error.

For an action that is not a link (`.post()`, `.put()`, `.patch()`,
`.delete()`), or anywhere else a URL goes, use `routeUrl()`. It takes the same
arguments and returns the URL:

```ts
import { ToastAction, routeUrl } from 'adonis-inertia-notifications'

ToastAction.make('Send receipt').post(routeUrl('invoices.receipt', { id: invoice.id }))
```

Why not `urlFor` itself: it knows the routes only once the HTTP server has
started. In a command or a queue worker, where notifications are often sent,
it finds no route. `toRoute()` and `routeUrl()` load the routes first, so
they work in every process. Before the app boots (a plain unit test) they
throw `E_INBOX_NO_ROUTER`.

The route name is turned into a URL when the message is built, and the item
stores that URL. An old item still opens after you rename the route. But if
you change the route's pattern, an old item keeps the old path.

### Read a message back

Code that inspects a message (a test, a custom channel) can read what the
builders set:

| Method                       | Returns                                                                                              |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| `getType()`                  | The type, or `null` before `.from()` or `.type()`.                                                   |
| `getCategory()`              | The category, or `null`.                                                                             |
| `getGroup()`                 | The group, or `null`.                                                                                |
| `getKey()`                   | The `.key()`, or `null`.                                                                             |
| `getOnce()`                  | The `.once()` key, or `null`.                                                                        |
| `getCollapseMinutes()`       | The window of `.collapse()` in minutes, or `null` when the message does not collapse.                |
| `getActorKey()`              | What tells the actor apart: its `key`, else `name:<name>`. `null` without an actor.                  |
| `getReadDelay(channel)`      | The minutes `channel` waits for the item to be read (`.unlessReadWithin()`), or `null` when it sends at once. |
| `getWaitingChannels()`       | The channels that wait for the item to be read.                                                      |
| `isQuiet()`                  | Whether `.quiet()` was called.                                                                       |
| `wantsPush()`                | Whether `.push()` asked for a web push.                                                              |
| `isMention()`                | Whether `.mention()` was set.                                                                        |
| `isCritical()`               | Whether the class is critical (Facteur's `options.critical`, read by `.from()`).                     |
| `getTransaction()`           | The transaction of `.useTransaction()`, or `null`.                                                   |
| `toData()`                   | A JSON copy of what the item stores (title, body, url, actions, actor, meta…).                       |

## Add buttons (`ToastAction`)

A `ToastAction` is a button. The same class works on inbox items and on
toasts.

```ts
InboxMessage.make('{name} invited you to {team}', { name: inviter.fullName, team: team.name })
  .actions([
    ToastAction.make('Accept').post(`/invitations/${invitation.id}/accept`).result('Accepted'),
    ToastAction.make('Decline').delete(`/invitations/${invitation.id}`).preserveScroll(),
  ])
  .from(this)
```

| Method                                                              | What it does                                                                                                     |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `ToastAction.make(label, values?)`                                  | A button with this label (a translation key or literal text) and the values of its `{placeholders}`.             |
| `.url(href)`                                                        | An Inertia visit (GET).                                                                                          |
| `.toRoute(name, params?, { qs }?)`                                  | Like `.url()` (GET), from a route name. Resolved when the action is built.                                       |
| `.post(href, data?)` / `.put(...)` / `.patch(...)` / `.delete(...)` | An Inertia visit with that method and body. For a named route, pass `routeUrl(name, params)`: see [Link to a route](#link-to-a-route). |
| `.external()`                                                       | A full browser navigation instead of an Inertia visit.                                                           |
| `.openUrlInNewTab()`                                                | Opens the URL in a new tab.                                                                                      |
| `.event(name, payload?)`                                            | Handled on the client: dispatches an event instead of navigating.                                                |
| `.preserveScroll(flag = true)`                                      | Inertia visit option: keep the scroll position.                                                                  |
| `.preserveState(flag = true)`                                       | Inertia visit option: keep the page's local state (form input).                                                  |
| `.only(['props'])`                                                  | A partial reload: the visit fetches only these props.                                                            |
| `.keepOpen(flag = true)`                                            | The toast stays open after the action ran.                                                                       |
| `.altText(text, values?)`                                           | Tells screen reader users where else they can do the same ("Undo from the Trash page"). A toast may close first. |
| `.result(text, values?)`                                            | What an inbox item shows in place of its actions once this action succeeds ("Approved").                         |

When `preserveScroll` or `preserveState` is not set (`null`), the client uses
its default for the method. `false` overrides that default.

Every action reaches the client with all of these fields. A field that is not
set arrives as `false` or `null`. A stored action that lacks a field gets the
default when it is read.

The label, `altText` and `result` are translated like titles. A toast's texts
are translated when the toast is delivered. An inbox item's texts are stored
untranslated, with their values, and translated when the item is read, so each
reader gets their own locale.

URLs are checked before they reach the browser. See
[Which URLs are allowed](#which-urls-are-allowed).

## Show a toast from the server (`ctx.toast`)

```ts
router.post('/invoices/:id', async ({ toast, response }) => {
  // ...
  toast.success('Saved', { description: 'Your changes were stored.' })
  return response.redirect().back()
})
```

`ctx.toast` queues toasts during the request. The toast middleware delivers
them to the browser (see
[How toasts reach the browser](#how-toasts-reach-the-browser)).
A queued toast can still be changed after it was queued, because it is turned
into data only when it is delivered.

More examples:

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

| Method                                                                         | What it does                                                                                                                                                                 |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ctx.toast.default / success / info / warning / error / loading(title, opts?)` | Queues a toast and returns the `Toast`. `opts.description` is optional.                                                                                                      |
| `ctx.toast.push(toast)`                                                        | Queues a `Toast` built elsewhere.                                                                                                                                            |
| `Toast.make(title, type = 'info')`                                             | Builds a toast. `type` is a built-in type or your own, such as `'deployment'`: lowercase letters, digits and dashes, starting with a letter. Anything else throws.          |
| `Toast.default / success / info / warning / error / loading(title)`            | Builds a toast of that type. A `loading` toast stays open until you give it a duration.                                                                                      |
| `.values({ name })`                                                            | Values for the title's `{placeholders}`.                                                                                                                                     |
| `.description(text, values?)`                                                  | Secondary text and its values.                                                                                                                                               |
| `.duration(ms)`                                                                | How long the toast stays, in milliseconds. Not set: the client picks its default. Negative, NaN or infinite values are ignored.                                              |
| `.persistent()`                                                                | The toast never closes on its own.                                                                                                                                           |
| `.id(id)`                                                                      | A stable id. The client replaces the open toast with the same id (`explicitId: true`). Without an id, identical toasts are counted ("×2").                                   |
| `.action(ToastAction)` / `.action(label, url)`                                 | A button: a `ToastAction`, or a label and a URL for a plain GET visit (`.action('View', '/invoices/1')`).                                                                    |
| `.progress(n)`                                                                 | A progress bar from 0 to 1. Values outside are clamped. `null` or NaN removes the bar.                                                                                       |
| `.icon(name)`                                                                  | An icon name the client resolves. `false`: no icon and no image. `null`: the type's icon.                                                                                    |
| `.image(url)`                                                                  | An image (an avatar) in place of the icon. Only rooted paths and `http(s)` URLs are kept; `data:`, `javascript:`, `//host` and relative paths become `null`.                 |
| `.dismissible(flag = true)`                                                    | `false`: no dismiss button, and Escape or a swipe does not close it.                                                                                                         |
| `.position('top-center')`                                                      | Overrides the Toaster's position: `top-` or `bottom-`, then `left`, `center` or `right`. Any other value throws.                                                             |
| `.toaster(name)`                                                               | Shows the toast in the Toaster with that name.                                                                                                                               |
| `.with(data)`                                                                  | Data for the component that renders the type (`toast.data`). Each call adds to the earlier ones. It travels as JSON, also through the session.                               |
| `Toast.configureUsing(fn)`                                                     | Defaults for every toast created afterwards. See [Set defaults for every toast](#set-defaults-for-every-toast).                                                              |

How the client renders toasts, and how to render your own types, is on the
[Components](./components.md) page.

### Translate a toast

Title, description and the action texts follow the same rule as inbox items.
A translation key is translated. Anything else is literal text, and its
`{placeholders}` are filled from the values.

```ts
ctx.toast.success('toasts.saved').values({ name: invoice.number })
ctx.toast.push(Toast.error('Import failed').description('toasts.rows_failed', { count }))
```

The translation happens when the toast is delivered: when it is flashed for
the next request, rendered by `flashToasts`, or sent in the header. It uses
`ctx.i18n`, so it is in the locale of that request. A toast flashed before a
redirect is translated in the locale of the request that flashed it, not the
request that shows it. Without `@adonisjs/i18n`, the placeholders are still
filled. A malformed message never fails the request.

A literal title that happens to equal a translation key is translated too
(`'Saved'`, when your `en` file has a `Saved` key). To send every text as
written, set `translate: false` in `config/notifications.ts` (see
[Reference](./reference.md)). Placeholders are still filled, and nothing goes
through `ctx.i18n`, for toasts and inbox items alike.

### Set defaults for every toast

```ts
// start/toasts.ts (preloaded)
Toast.configureUsing((toast) => toast.position('top-right'))
```

`Toast.configureUsing` keeps one callback for the whole process. Call it once
while the app boots (in a provider's `boot()` or a preload file), never in a
request. Each call replaces the previous callback, and `null` removes it.

The callback runs when a toast is created, after the type's own defaults. So
options set on the toast itself still win. An error thrown by the callback is
not caught: it surfaces where the toast is created.

### How toasts reach the browser

| Response                                                                                                                                         | How the toasts are delivered                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| An Inertia page rendered in this request                                                                                                         | In the page's top-level `flash`, under `notifications.toasts` (through `flashToasts`).                                                            |
| A redirect (or an Inertia 409 location)                                                                                                          | Session flash, then the next page's `flash`. They survive redirect chains.                                                                        |
| A non-Inertia request whose caller never reads headers (a navigation to a download or a plain page, an `EventSource`, an image or another subresource) | Session flash, like a redirect, so they show on the next Inertia page. The same happens when the headers were already sent (a stream).            |
| Any answer to a non-Inertia request from code that reads headers (`fetch`, `useHttp`: JSON, 204...)                                              | The `X-Notifications-Toasts` header: base64 of a JSON array. It also carries the toasts that the previous request flashed and no page showed yet. These toasts are never also flashed. |
| Anything else (an Inertia request answered without a page)                                                                                       | Dropped, so they never pop up on an unrelated later page.                                                                                         |

So `ctx.toast.success('Deleted'); return response.noContent()` shows its
toast:

- for a `fetch`, when you call `toast.fromHeaders(res.headers)`;
- for a `useHttp` or `http` call, which reads the header on its own;
- on the next page, after a plain link to an export.

**Who reads the header.** The middleware decides with `readsHeaders`, exported
from `adonis-inertia-notifications/toast_middleware`. The rules, in order:

1. An `EventSource` (`Accept: text/event-stream`, such as the Transmit stream)
   never reads it.
2. With `Sec-Fetch-Dest`: only `empty` (fetch, XHR) reads it. A `document`
   (a navigation), an `image`, `script`, `style`, `font` and the other
   subresources do not.
3. With only `Sec-Fetch-Mode`: `cors` and `same-origin` read it. `navigate`
   and `no-cors` do not.
4. Without these headers: a request with `X-Requested-With` reads it
   (Inertia's clients send it). Then a request whose `Accept` prefers JSON to
   HTML reads it. Anything else does not, also a request without `Accept`.
   Its toasts wait for the next page instead of riding a header that nobody
   reads.

Browsers send the `Sec-Fetch-*` headers on https and on localhost.

**Header size.** Proxies and load balancers often limit headers to 4–8 KB. The
middleware keeps the encoded value under 8 KB (`MAX_TOASTS_HEADER_BYTES`,
8192 bytes). The newest toasts that fit are sent. The older ones are flashed
for the next page. Without a session they are dropped, with a warning.

Flashed toasts live in the session. With the cookie session store, keep them
few and short.

**Other origins.** A caller on another origin can read the header only when
your CORS config exposes it. Add `exposeHeaders: ['X-Notifications-Toasts']`
in `config/cors.ts` (`Access-Control-Expose-Headers`).

## Details and limits

### Which URLs are allowed

The `url` of an item, and of every action (inbox or toast), is checked before
it is sent to the client. It is kept only if it is one of these, without
whitespace or control characters:

- a same-site path (`/x`, but not `//host` or `/\host`);
- an absolute `http(s)` URL;
- a `mailto:` or `tel:` link.

Anything else (`javascript:`, `data:`, relative paths without `/`) reaches the
client as `null`. The client applies the same rule again before it runs an
action.

The `GET /:id/open` redirect is stricter. It accepts only paths and `http(s)`
URLs. Anything else goes to `/`.

External `http(s)` URLs are allowed on purpose, because notifications often
link to other sites. This is not an open-redirect guard for external hosts.
If users must stay on your domain, check the host yourself.

An absolute URL on another origin is opened with a full browser navigation,
even without `.external()`, because an Inertia visit cannot cross origins.

### Transactions

With `.useTransaction(trx)`, the realtime "arrived" event and the web push
wait for the commit.

If you pass a **nested** transaction (a savepoint), the "arrived" event fires
when the outermost transaction commits from Lucid 22.6 on, and when the
savepoint is released in earlier versions. Either way its counts are read
inside the transaction, so they can miss what others commit before it. Pass
the outer transaction to have them read after the commit.

### Deadlocks with `.key()` on MySQL

On MySQL, these can deadlock when they run inside your transactions:

- two sends of the **same key** to the same recipient, at the same moment
  (the shared lock that a skipped insert keeps, then the row lock);
- such a send and a snooze of that row that ends at the same moment;
- such a send and a `retract()` or `retractAll()` of that key at the same
  moment.

InnoDB rolls back the losing transaction, and its error surfaces from
`notify()` (or `inbox.store()`). The package does not retry inside your
transaction: retry it yourself, as for any deadlock.

First sends of different keys or recipients, and `.collapse()` sends, take no
locking read that can match nothing. So they do not deadlock each other. (The
one exception: a collapse window that closes at the very moment another
delivery moves it.)

Sends outside a transaction of yours never fail on a deadlock. The package
runs its own transaction again. A snooze wake rolled back that way is left
for the next read.

### Length limits

The key, the once key, the type, the category and the group are stored in
columns of **255 characters**. `store()` throws `E_INBOX_FIELD_TOO_LONG`,
naming the field, before it writes a longer value. (MySQL would store a key
cut short, and no later send with that key would ever match it.)

`.group()` already refuses a longer group, with the same error.
`inbox.update(key, message)` refuses a longer type or category.

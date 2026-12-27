---
title: Show a toast from the server
description: Queue toasts with ctx.toast in a controller, translate them, and how they reach the browser after a redirect.
---

# Show a toast from the server (`ctx.toast`)

A toast is a short message that is shown once and never stored. Queue it with
`ctx.toast` in a controller; it shows after the redirect. It needs the toast
middleware and `flashToasts`
([Set up the server](../start/getting-started.md#set-up-the-server)) and a
[`<Toaster>`](../interface/toaster.md) in the app entries:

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

How the client renders toasts, and how to render your own types, is in
[Toasts on screen](../interface/toaster.md).

## Translate a toast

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
written, set `translate: false` in `config/inbox.ts` (see
[General options](../reference/configuration.md#general-options)). Placeholders are still filled, and nothing goes
through `ctx.i18n`, for toasts and inbox items alike.

## Set defaults for every toast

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

## How toasts reach the browser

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

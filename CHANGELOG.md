# Changelog

## Unreleased

### Client (React)

- `adonis-inertia-notifications/react`: `initNotifications()` (call once in the
  browser entry, before `createInertiaApp`), `useNotifications()` (counts,
  paginated list, optimistic read/unread/archive/delete/complete, bulk actions,
  `refresh`, bound `runAction`) and `useToasts()` (visible toasts, `dismiss`,
  `pause`/`resume`, bound `runAction`), plus the `toast` and `runAction` helpers
  for code outside components.
- `adonis-inertia-notifications/client`: the framework-agnostic core
  (`initNotifications`, `getNotificationsClient`, `createInertiaBindings`,
  `transmitAdapter`, `runAction`, `InboxHttpError` and their types).
  `transmitAdapter` also takes a promise or a factory for a lazily loaded
  Transmit client; a factory runs on the first subscription only, so a page
  without a channel (logged out) opens no connection.
- The shared prop is also read from client-side visits (`router.replace`,
  `router.push`, `replaceProp`), and a `load()` called before the first page
  is reported (a page's mount effect) waits for the shared prop instead of
  requesting an empty url.
- Realtime through `@adonisjs/transmit`: new items and changes reach every tab
  of the recipient; the tab that made a change is left out via `x-transmit-uid`.
  `realtime: false` (or no adapter) turns it off.
- Cross-tab sync over `BroadcastChannel` (`crossTab`, on by default) and
  optional counts polling (`poll`, paused while the tab is hidden; `0`/`false`/`null`/`undefined` is
  off, `NaN` or a negative value throws).
- SSR-safe: nothing touches the DOM at import time, and the hooks render the
  empty state on the server.
- `client.destroy()` detaches the client; mounted hooks keep the last state
  instead of throwing.

### Server

- Transmit broadcaster set up by the provider when `@adonisjs/transmit` is
  installed, with automatic channel authorization (a user only subscribes to
  their own channel, in their own tenant).
- `router.notifications({ as })` names the routes (`notifications.*` by
  default), for apps that already have a `notifications.index` route (the
  router refuses the duplicate name at boot). The shared prop's `url` is read
  from the registered list route itself, not looked up by name.
- `shareInbox()` and `flashToasts()` type their key (`inbox`, `notifications`),
  so the page props know it; with a custom `sharedProp` or `flashKey`, pass the
  key as a type argument (`shareInbox<'myInbox'>(ctx)`).
- `shareInbox()` runs its queries one after another, so a page rendered
  inside a transaction (an app's test suite) never sends a query while
  another runs on the same client (a pg warning today, an error in pg@9).

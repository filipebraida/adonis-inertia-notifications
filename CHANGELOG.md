# Changelog

## Unreleased

### Client (React)

- `adonis-inertia-notifications/react`: `initNotifications()` (call once in the
  browser entry, before `createInertiaApp`), `useNotifications()` (counts,
  paginated list, optimistic read/unread/archive/delete/complete, bulk actions,
  `refresh`, bound `runAction`) and `useToasts()` (visible toasts, `dismiss`,
  `pause`/`resume`, bound `runAction`), plus the `toast` and `runAction` helpers
  for code outside components.
- `adonis-inertia-notifications/client`: the framework-agnostic core (stores,
  Inertia bindings, inbox HTTP client, `transmitAdapter`).
- Realtime through `@adonisjs/transmit`: new items and changes reach every tab
  of the recipient; the tab that made a change is left out via `x-transmit-uid`.
  `realtime: false` (or no adapter) turns it off.
- Cross-tab sync over `BroadcastChannel` (`crossTab`, on by default) and
  optional counts polling (`poll`, paused while the tab is hidden; any falsy
  value is off).
- SSR-safe: nothing touches the DOM at import time, and the hooks render the
  empty state on the server.
- `client.destroy()` detaches the client; mounted hooks keep the last state
  instead of throwing.

### Server

- Transmit broadcaster set up by the provider when `@adonisjs/transmit` is
  installed, with automatic channel authorization (a user only subscribes to
  their own channel, in their own tenant).

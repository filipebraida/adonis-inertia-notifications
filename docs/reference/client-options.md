---
title: Client options
description: The parts and options of initNotifications(), with their entries and defaults.
---

# Client options

`initNotifications()` sets up the browser client. Call it once, in the
browser entry, before `createInertiaApp` (see
[Set up the app entries](../start/getting-started.md#set-up-the-app-entries)).
React and Vue take the same options.

| Option | Default | Description |
| --- | --- | --- |
| `parts` | required | The parts to start, in any order: each starts after the parts it needs. Without `parts`, `initNotifications()` throws. |
| `flashKey` | `'notifications'` | Must match `flashKey` in `config/inbox.ts`. |

Every part comes from `adonis-inertia-notifications/client/<entry>`, and also
from `./client`, `./react` and `./vue`. A part whose needs are not listed
throws at init, naming the part to add and its entry.

| Part | Entry | Needs | Options |
| --- | --- | --- | --- |
| `toasts(options?)` | `toasts` | nothing | `limit` and the other toast settings (see [Durations, duplicates and the queue](../interface/use-toasts.md#durations-duplicates-and-the-queue)), `errorToasts` |
| `counts(options?)` | `counts` | nothing | `sharedProp`, `requestTimeout` |
| `item()` | `item` | `counts` | none |
| `realtime(adapter, options?)` | `realtime` | `counts` | `poll`, `fallbackPoll` |
| `arrivalToasts(options?)` | `arrival-toasts` | `toasts`, `counts`, `item` | `mode` |
| `crossTab()` | `cross-tab` | `counts`, `item` | none |
| `announcements()` | `announcements` | `realtime`, `counts`, `item` | none |
| `inbox()` | `inbox` | `counts`, `item` | none; the components that read it start it when missing |
| `preferences()` | `preferences` | `counts` | none; the components that read it start it when missing |
| `push()` | `push` | `counts`, `item` | none |
| `alerts(options?)` | `alerts` | `counts`, `item` | see [Browser alerts](../delivery/browser-alerts.md) |
| `allParts(options?)` | `all` | nothing | every option below, in one object; starts every part but `inbox()` and `preferences()` |

The options:

| Option | Part | Default | Description |
| --- | --- | --- | --- |
| adapter | `realtime` | | A realtime adapter: `transmitRealtime()`, from the `transmit` entry, or `transmitAdapter(...)`, from the `realtime` entry. `null` or `false` turns realtime off. See [Realtime](../delivery/realtime.md). |
| `poll` | `realtime` | off | Counts refresh interval in ms. Also usable next to an adapter, as a fallback. `0`, `false`, `null` or unset is off. |
| `fallbackPoll` | `realtime` | `30000` | Counts refresh interval in ms while the adapter is disconnected. `0`, `false` or `null` turn it off. Unused when `poll` is on. |
| `limit`, ... | `toasts` | see [Durations, duplicates and the queue](../interface/use-toasts.md#durations-duplicates-and-the-queue) | Toast durations, limit (default 5) and queue (`ToastSettings`). In `allParts()`, the `toasts` object. |
| `errorToasts` | `toasts` | `false` | A toast when a request fails, in place of Inertia's error dialog. See [Error toasts for failed requests](../interface/error-toasts.md#error-toasts-for-failed-requests). |
| `mode` | `arrivalToasts` | `'requested'` | Which realtime arrivals show a toast: `'requested'`, `'all'` or `'none'`. In `allParts()`, `arrivalToasts`. See [Arrival toasts](../interface/toaster.md#arrival-toasts). |
| `requestTimeout` | `counts` | `30000` | Ms an inbox request may wait for its answer (at most 2147483647). Details below. |
| `sharedProp` | `counts` | `'inbox'` | Must match `sharedProp` in `config/inbox.ts`. |
| the alerts | `alerts` | off | Browser alerts: the unread count in the tab title and on the app icon, a sound and a system notification. In `allParts()`, `alerts`. See [Browser alerts](../delivery/browser-alerts.md). |
| `crossTab` | `allParts()` only | `true` | `false` leaves out `crossTab()`, which relays this tab's actions to the other tabs (`BroadcastChannel`). |

`allParts()` takes `realtime` (the adapter), `poll`, `fallbackPoll`,
`crossTab`, `toasts`, `errorToasts`, `arrivalToasts`, `requestTimeout`,
`sharedProp` and `alerts`. Moving from 0.5, where these were options of
`initNotifications()`, is in [Upgrading](../operate/upgrading.md#05--06).

The client `initNotifications()` returns has:

- `use(part)`: starts a part after init. A part already running is skipped;
  its needs must be running.
- `has(name)`: whether a part runs (`client.has('inbox')`).
- `configure({ errorToasts?, arrivalToasts?, alerts? })`: changes those
  options while the client runs. Each goes to the part that owns it; one
  whose part does not run is ignored, with a warning.
- `destroy()`: stops every part.
- `toast`, `counts`, `item`, `inbox`, `preferences`, `push`: the stores of
  the parts that run.

Polling pauses while the tab is hidden and catches up when the tab comes
back. `initNotifications()` returns the client. Later calls return the same
client and ignore their options. `client.destroy()` detaches it (for tests
or HMR); components still mounted keep showing the last state. A `load()`
called on a page whose props do not carry the inbox prop ends without a
request.

**`requestTimeout`.** When the time is up, the request is aborted and fails
with an `InboxTimeoutError` (with a `.timeout` field; exported from
`./client`, `./react` and `./vue`).

- A load ends in the list's `error`.
- An action's outcome is unknown: the server may have applied it. So the
  rows keep the change while its items and the counts are read again. With
  more than 25 items, the change rolls back and the lists reload instead.
  When that first read says "not applied", it reads once more 4 s later. If
  the action was applied, it ends with no error. If not, it rolls back with
  `actionError`.
- Meanwhile `pendingChanges` names the item. The built-in row is
  `aria-busy`, and so is the control that was pressed.
- A `seen` report is not read again: the seen tracker reports it later.

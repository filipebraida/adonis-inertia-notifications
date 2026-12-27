---
title: Upgrading
description: What changes between versions, what to do about it, and how deprecations work.
---

# Upgrading

What changes between versions, and what to do about it. The full list of
changes is in the [CHANGELOG](../../CHANGELOG.md).

## Versioning

From 0.8 on, an upgrade within 0.x does not break an app without warning
first:

- A patch (0.8.1) only fixes and adds.
- A minor (0.9) may add, and may deprecate. A deprecated API keeps working
  for at least one more minor. Its types mark it `@deprecated`, it warns
  once in the browser console or the server log, and the CHANGELOG names
  its replacement.
- Only after that may a minor remove or change it. The CHANGELOG marks the
  change **Breaking**, and this page says what to do.

1.0 comes once the API has gone a few minors without a breaking change.
From then on, a break waits for a major (2.0).

## 0.9 → 0.10

`allParts()` leaves out `inbox()` and `preferences()`. The components that
read them start them when they need them, so a first screen built on
`allParts()` gets lighter. An app that reads `client.inbox` or
`client.preferences` outside those components, such as
`getNotificationsClient()!.inbox!.onArrival(...)` at startup, adds the part
next to the others:

```ts
import { allParts } from 'adonis-inertia-notifications/client/all'
import { inbox } from 'adonis-inertia-notifications/client/inbox'

initNotifications({ parts: [...allParts({ realtime: transmitRealtime() }), inbox()] })
```

## 0.8 → 0.9

Nothing breaks.

- `<NotificationCenter>` fetches its panel when the user first reaches for
  the bell, so it costs a first screen little. An app that loads the center
  later on its own (the old "Load the panel later" recipe) can render it
  directly.
- The lists and the preferences start their part when a component needs it:
  `<NotificationList>`, `useNotifications`, the center's panel,
  `<NotificationPreferences>` and `usePreferences`.

0.9 also warned that 0.10 would leave `inbox()` and `preferences()` out of
`allParts()`; see [0.9 → 0.10](#09--010).

## 0.5 → 0.6

The browser client is now made of parts: the toasts, the counts, the
single-item actions, realtime, the lists, preferences, push and so on. An
app starts only the parts its screens use, so a page with toasts alone no
longer downloads the notification center.

Five things break:

- `initNotifications()` takes the parts it starts. Without `parts` it throws.
  From `/react` and `/vue`, its options are required in the types too.
- The client's `toast`, `counts`, `item`, `inbox`, `preferences` and `push`
  exist only with their part, so their types are optional. Under `strict`,
  `getNotificationsClient()!.inbox.view()` no longer compiles: write
  `client.inbox!.view()`, or check `client.inbox` first.
- `tailwind-merge` is a peer dependency: install it.
- A text is only known once the part or component that shows it started, so
  `trans()` of another part's key returns the key.

The server, the database and the props are unchanged.

### The one-line upgrade

`allParts()` starts every part, with the defaults of 0.5. It takes the
options `initNotifications()` took, so the upgrade is one line.

Before, in 0.5:

```ts
import { initNotifications, transmitAdapter } from 'adonis-inertia-notifications/react'

initNotifications({
  realtime: transmitAdapter(new Transmit({ baseUrl: window.location.origin })),
  arrivalToasts: 'all',
  maxToasts: 3,
})
```

After, in 0.6:

<!-- mirror: tests/types/readme/migration_all_parts.ts -->

```ts
import { allParts } from 'adonis-inertia-notifications/client/all'
import { initNotifications } from 'adonis-inertia-notifications/react'
import { transmitRealtime } from 'adonis-inertia-notifications/client/transmit'

initNotifications({
  parts: allParts({
    realtime: transmitRealtime(),
    arrivalToasts: 'all',
    toasts: { limit: 3 },
  }),
})
```

`allParts` is also exported by `adonis-inertia-notifications/react`,
`/vue` and `/client`. Vue is the same, from `adonis-inertia-notifications/vue`.

An app that called `initNotifications()` with no options writes
`initNotifications({ parts: allParts() })`. It behaves as before: cross-tab
on, `arrivalToasts: 'requested'`, `fallbackPoll` 30000.

The only option `allParts()` does not take is `maxToasts`, an alias that is
gone: write `toasts: { limit }`.

### Starting only the parts you use

To ship less, list the parts instead. Each comes from an entry of its own,
and each says which others it needs: a missing one throws at init, naming
the part to add and its entry.

```
[adonis-inertia-notifications] the "item" part needs "counts": add counts() from 'adonis-inertia-notifications/client/counts'
```

| Part | Entry | Needs | Gives |
| --- | --- | --- | --- |
| `toasts(options?)` | `/client/toasts` | nothing | `<Toaster>`, `useToasts`, `toast()` |
| `counts(options?)` | `/client/counts` | nothing | the counts, `useCounts` |
| `item()` | `/client/item` | `counts` | read, archive, snooze… of one item |
| `realtime(adapter, options?)` | `/client/realtime` | `counts` | the user's channel, `poll`, `fallbackPoll` |
| `arrivalToasts(options?)` | `/client/arrival-toasts` | `toasts`, `counts`, `item` | a toast for each arrival |
| `crossTab()` | `/client/cross-tab` | `counts`, `item` | this tab's actions in the other tabs |
| `announcements()` | `/client/announcements` | `realtime`, `counts`, `item` | announcements in real time |
| `inbox()` | `/client/inbox` | `counts`, `item` | the center, the list page, `useNotifications` |
| `preferences()` | `/client/preferences` | `counts` | `<NotificationPreferences>`, `usePreferences` |
| `push()` | `/client/push` | `counts`, `item` | `<PushDevices>`, `usePush` |
| `alerts(options?)` | `/client/alerts` | `counts`, `item` | the title count, the app badge, sound and system notifications |
| `allParts(options?)` | `/client/all` | nothing | every part above |

Every entry starts with `adonis-inertia-notifications`. The parts can be
listed in any order. Examples, for an app with toasts only and for a first
screen with toasts and a bell, are in
[Pick the parts](../start/getting-started.md#pick-the-parts).

### Where each option went

| 0.5 option | 0.6 | In `allParts()` |
| --- | --- | --- |
| `realtime` | `realtime(adapter)` | `realtime` |
| `poll` | `realtime(adapter, { poll })`; without Transmit, `realtime(null, { poll })` | `poll` |
| `fallbackPoll` | `realtime(adapter, { fallbackPoll })` | `fallbackPoll` |
| `crossTab` | list `crossTab()`, or leave it out | `crossTab` |
| `toasts` | `toasts({ limit, overflow, … })` | `toasts` |
| `maxToasts` | `toasts({ limit })` | `toasts: { limit }` |
| `errorToasts` | `toasts({ errorToasts })` | `errorToasts` |
| `arrivalToasts` | `arrivalToasts({ mode })` | `arrivalToasts` |
| `requestTimeout` | `counts({ requestTimeout })` | `requestTimeout` |
| `sharedProp` | `counts({ sharedProp })` | `sharedProp` |
| `alerts` | `alerts(options)` | `alerts` |
| `flashKey` | stays on `initNotifications({ parts, flashKey })` | (not a part option) |

`configure()` changes `errorToasts`, `arrivalToasts` and `alerts` at runtime,
as before. It hands each option to the part that owns it, and warns once when
that part is not running.

### Cross-tab is a part

In 0.5 the tabs relayed their actions to each other unless `crossTab: false`.
Now that is the `crossTab()` part: `allParts()` includes it, but a list of
your own must name it.

```ts
import { crossTab } from 'adonis-inertia-notifications/client/cross-tab'
```

### Adding a part later

`client.use(part)` starts a part after init, for a screen loaded later:

```ts
const client = getNotificationsClient()!
if (!client.has('inbox')) client.use(inbox())
```

It starts from the page the counts already took, and a part already running
is skipped.

### A bell without the center: `useCounts`

In 0.5 a bell of your own read the counts through `useNotifications()`,
which needs the lists. `useCounts()` needs only the `counts` part: it
returns `{ counts, signedOut, ready }`. It comes from
`adonis-inertia-notifications/react/counts` (or `/vue/counts`). See
[A bell of your own](../interface/components.md#a-bell-of-your-own-usecounts).

### Components name the part they miss

A component whose part is not running throws in the browser, naming the
part and its entry:

```
[adonis-inertia-notifications] NotificationCenter needs the "inbox" part: add inbox() from 'adonis-inertia-notifications/client/inbox'
```

In a server render without a client the components render their empty
state, as before. The `toast()` function without the `toasts` part warns
once and does nothing.

### Install `tailwind-merge`

The components merge your `classes` with `tailwind-merge`, which is now a
peer dependency instead of a bundled one. Most Tailwind and shadcn apps
already have it. If yours does not:

```sh
npm i tailwind-merge
```

### Translations are registered per part

Each part registers its default texts when it starts, and each component
when it first renders. Until then, `trans()` of one of their keys returns
the key: with toasts alone, `trans('inbox_title')` is `'inbox_title'`. This
also holds in a server render without a client.

- Texts you set with `setTranslations()` win, whenever you set them, before
  or after the part started.
- `DEFAULT_TRANSLATIONS` still lists every key with its English text. Read
  it for a text of a part your app does not start.
- `setTranslations(table, { replace: true })` starts over from the defaults
  registered so far.

### Bundle sizes

What the first screen downloads, gzipped, with the peer dependencies left
out (`react`, `react-dom`, `vue`, `@inertiajs/*`, `tailwind-merge`). The
chunks fetched on demand come later: the Transmit client (about 2 KB) on the
first subscription, the center's panel on first use.

| App | Limit | React | Vue |
| --- | --- | --- | --- |
| Toasts only | 25 KB | 20.1 KB | 21.1 KB |
| First screen: toasts, counts, item, realtime with Transmit, arrival toasts, cross-tab, the provider, `<Toaster>` and a `useCounts` bell | 40 KB | 35.0 KB | 36.0 KB |
| The same with `<NotificationCenter>` in place of the `useCounts` bell | 40 KB | 37.1 KB | 38.3 KB |

`tailwind-merge` is left out because Tailwind apps, shadcn ones among them,
usually ship it already. An app that does not adds it on top.

The barrels (`/react`, `/vue`) give the same sizes, within 0.2 KB, when
your bundler drops unused exports; the entries per part make sure of it.
`npm run size` measures the apps both ways.

To measure them yourself, in a clone of the repository:

```sh
npm install
npm run size
```

It builds the package, bundles each app of `size/fixtures/` as a consumer
would, and prints the total and the share of each dependency. It fails when
a total passes its limit in `size/limits.json`, and so does CI.

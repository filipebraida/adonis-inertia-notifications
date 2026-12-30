---
title: Realtime
description: Show new notifications in every open tab at once, through Transmit or a broadcaster of your own.
---

# Realtime

With realtime, a new notification shows up in every open tab at once, without
a page visit. The package uses `@adonisjs/transmit` for this. Realtime is
optional: the inbox works without it, and you can turn it on later.

## What works without realtime

Without Transmit, the bell's counts and lists still stay correct:

- The counts follow page visits. Each Inertia page carries them in the
  shared prop.
- The answer of every action (read, archive, snooze...) carries fresh counts.
- The tabs of the same browser tell each other about their actions
  (`BroadcastChannel`, the `crossTab()` part, in `allParts()`). A tab only
  relays changes to tabs that show the same inbox: the same inbox URL, when
  there is no realtime.
- To make the counts move on their own, add polling:

  ```tsx
  initNotifications({ parts: allParts({ poll: 30_000 }) }) // refresh the counts every 30 s
  ```

- Announcements show on the next read.

What you do not get: a toast or a new row the moment a notification arrives
in another request. The `realtime()` and `crossTab()` parts and their options
are listed in [Client options](../reference/client-options.md).

## Turn on realtime with Transmit

Install the server and the client package:

```sh
node ace add @adonisjs/transmit
npm i @adonisjs/transmit-client
```

### On the server

When `@adonisjs/transmit` is installed, the provider does the rest on its own:

- It broadcasts every new item and every change on the notifiable's channel:
  `notifications/<type>/<id>`, or
  `notifications/tenants/<tenant>/<type>/<id>` with a tenant.
- It **authorizes those channels**: a user may subscribe only to their own
  channel, in their own tenant.

The channel check needs to know the user on the subscribe request. So
register Transmit's routes with authentication:

```ts
// start/routes.ts
import transmit from '@adonisjs/transmit/services/main'
import { middleware } from '#start/kernel'

transmit.registerRoutes((route) => {
  if (route.getPattern() === '__transmit/subscribe') route.middleware(middleware.auth())
})
```

If your app already runs a silent auth middleware in the router stack (like
the AdonisJS starter kits), that middleware is enough.

### In the browser

Give the `realtime` part a Transmit adapter, in the browser entry, before
`createInertiaApp`. `transmitRealtime()`, from
`adonis-inertia-notifications/client/transmit`, creates the Transmit client
for you. With `allParts()`, pass it as the `realtime` option. With parts of
your own, it is `realtime(transmitRealtime())`, after `counts()`.

<!-- react -->

**React**

```tsx
// inertia/app.tsx
import { createInertiaApp } from '@inertiajs/react'
import { allParts, initNotifications } from 'adonis-inertia-notifications/react'
import { transmitRealtime } from 'adonis-inertia-notifications/client/transmit'

initNotifications({
  parts: allParts({
    realtime: transmitRealtime(),
  }),
})

createInertiaApp({/* ... */})
```

<!-- vue -->

**Vue**

```ts
// inertia/app.ts
import { createInertiaApp } from '@inertiajs/vue3'
import { allParts, initNotifications } from 'adonis-inertia-notifications/vue'
import { transmitRealtime } from 'adonis-inertia-notifications/client/transmit'

initNotifications({
  parts: allParts({
    realtime: transmitRealtime(),
  }),
})

createInertiaApp({/* ... */})
```

<!-- /framework -->

`transmitRealtime()` creates the client in the browser, on the first
subscription, at the page's origin, with the options that keep realtime
through an outage and a deploy:

- `maxReconnectAttempts: Number.POSITIVE_INFINITY`: Transmit's default gives
  up after about 15 s of network outage.
- `eventSourceFactory: reconnectingEventSource()`: after an HTTP error, such
  as a proxy's 502 while the app restarts, the browser closes the stream for
  good. This opens it again (see
  [Restarts and outages](../operate/production.md#restarts-and-outages)).

Without them, the counts fall back to polling, but arrivals stop until a
reload. It also gives Transmit a client id that works over plain http:
Transmit's own needs `crypto.randomUUID`, which a browser only has on https
or localhost, so a phone opening the dev server by its LAN address would
have no realtime. It loads `@adonisjs/transmit-client` in a chunk of its
own, on the first subscription. Pass Transmit's options to change these or add others:
`transmitRealtime({ onSubscribeFailed })`. It has an entry of its own
because it imports `@adonisjs/transmit-client`: the other entries work
without it installed.

The stream closes once no channel is left, such as after a logout, and the
next subscription opens another.

### Your own Transmit client

`transmitRealtime()` creates a client of its own, with its own connection.
An app that already creates a Transmit client, for its own channels, would
then open two event streams per tab. It hands its client to
`transmitAdapter` from `adonis-inertia-notifications/client/realtime` (also
in `/react`, `/vue` and `/client`) instead. Give it the same two options:

```ts
import { Transmit } from '@adonisjs/transmit-client'
import {
  allParts,
  initNotifications,
  reconnectingEventSource,
  transmitAdapter,
} from 'adonis-inertia-notifications/react'

export const transmit = new Transmit({
  baseUrl: window.location.origin,
  maxReconnectAttempts: Number.POSITIVE_INFINITY,
  eventSourceFactory: reconnectingEventSource(),
})

initNotifications({ parts: allParts({ realtime: transmitAdapter(transmit) }) })
```

The same with the parts listed one by one:

```tsx
import { counts } from 'adonis-inertia-notifications/client/counts'
import { realtime } from 'adonis-inertia-notifications/client/realtime'
import { transmitRealtime } from 'adonis-inertia-notifications/client/transmit'

initNotifications({
  parts: [
    counts(),
    realtime(transmitRealtime(), { fallbackPoll: 30_000 }),
    // toasts(), item(), arrivalToasts(), crossTab()... as the screen needs
  ],
})
```

`realtime(null)` (or `realtime: false` in `allParts()`) turns realtime off on
the client. Without realtime, the counts follow page visits. To make them
move on their own, add polling:

```tsx
realtime(null, { poll: 30_000 }) // refresh the counts every 30 s
```

`poll` also works next to an adapter, as a fallback. The options of each part
are in [Client options](../reference/client-options.md).

**Announcements.** The `announcements()` part (from
`adonis-inertia-notifications/client/announcements`, in `allParts()`)
subscribes the announcement channels the shared prop names and fetches what
they tell (see [Announcements](../sending/announcement-audiences.md#with-broadcast-true)). It
needs `realtime`, `counts` and `item`. Without it, an announcement shows on
the next read.

### Load the Transmit client lazily

`transmitRealtime()` already creates the client on the first subscription.
To load your own client's code later, pass a promise or a factory to
`transmitAdapter` instead of an instance. The factory runs once, on the
first subscription. Until it resolves,
nothing subscribes and the client id is `null`.

```tsx
realtime(transmitAdapter(() => getTransmitSingleton())) // or allParts({ realtime: ... })
```

A factory that fails (a chunk that did not download) is called again after
5 s and 30 s while a channel is subscribed, and then on the next
subscription.

### How the client uses the channel

- The client subscribes to the channel named in the shared prop (`channel`).
  It subscribes again when the channel changes (login, logout, tenant
  switch).
- Each time the server confirms a subscription, the client fetches the counts
  once. This catches anything sent between the page render and the
  subscription.
- A notifiable whose type, id or tenant is empty gets no channel, and so no
  realtime. Such a channel would match no authorized pattern.
- The `x-transmit-uid` header is handled for you. Each request carries the
  tab's Transmit uid, so the server leaves that tab out of the broadcast: the
  tab already applied the change.
- Other tabs are updated twice: by realtime and by `BroadcastChannel`. Both
  converge on the server's counts, which may **lag for a moment** in another
  tab.
- Tabs only relay changes to tabs that show the same inbox (the same
  channel).

### When a subscription is refused

A refused subscription does not throw and does not show in the hooks or
composables. Transmit answers it with an error status (400 when the channel
check refuses, a 5xx when the server fails). The adapter logs it once to the
console and counts realtime as down, so the counts are polled
(`fallbackPoll`). It tries again after 5 s, 30 s, then every minute, and on
each reconnection. For your own handling, pass `onSubscribeFailed` to
`transmitRealtime({ ... })` or `new Transmit({ ... })`.

After a reconnection, Transmit sends the subscriptions again but says
nothing when that fails. So the adapter deletes and creates each one again
itself, and a failure there is handled the same way.

### Serve the app over HTTP/2

Each open tab holds its own Transmit stream. Over HTTP/1.1 a browser allows
about 6 connections per host. So with six tabs of the app open, a 7th tab
never loads. Put HTTP/2 in front of the app (a reverse proxy such as Caddy or
nginx), where the streams share one connection.

For more servers, restarts and short-lived scripts, see
[Production](../operate/production.md).

## Which counts win

Counts reach the browser from several places: the page prop, the answer of an
action, a realtime message, another tab. Each carries `at`, the server time
they were read at. The store only moves forward: counts older than the ones on
screen are dropped.

So a prefetched page or a late message cannot bring an old number back, and
nothing has to be awaited before navigating:

```ts
void read(item.id)
router.visit(item.url)
```

If the page is rendered before the server stored the read, it can show the
previous count for a moment, until the read's answer arrives. From then on,
that page's older counts lose.

Client-side visits (`router.push`, `router.replace`, `replaceProp`) and
back/forward reuse props rendered earlier. After a back/forward or a
prefetched page, the store also asks the server for the counts.

With more than one server, keep their clocks in sync (NTP). The stamp is each
server's own, and a server whose clock runs ahead makes the others' counts
lose for that long.

## Use your own broadcaster (`InboxBroadcaster`)

The inbox manager announces new items and changes through an optional
`InboxBroadcaster`, set with `inbox.setBroadcaster(...)`. With
`@adonisjs/transmit` installed, the provider sets the Transmit broadcaster
and the channel authorization for you. Write your own only for another
transport.

| Method                                     | Required | What it does                                                                                                                                                  |
| ------------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `arrived(target, payload)`                 | yes      | A new item, or one that moved to the top. `payload` is `{ id, counts, replaces?, quiet? }`.                                                                   |
| `changed(target, payload, exceptUid?)`     | yes      | A change (read, archive...). `payload` is `{ change, counts }`. `exceptUid` is the tab to leave out.                                                          |
| `channelFor(target)`                       | no       | The channel name. The shared prop's `channel` carries it. Without this method, or when it returns `null`, `channel` is `null`.                                |
| `announced({ id, action, tenantId })`      | no       | Sends the id-only `AnnouncementMessage`. `tenantId` is `null` for an announcement shown in every tenant.                                                      |
| `announcementChannelsFor(target)`          | no       | The announcement channels a person's browser listens to (the shared prop's `announcements.channels`).                                                         |

The methods may be sync or async. A failure is logged and never fails the
send.

**Items that move to the top.** A `.key()` replacement, a collapsed send and
a snooze that ended move an item to the top under a **new id**. `arrived`
then carries the new id and `replaces: <old id>`. Clients drop the old id and
put the new one on top, instead of adding a duplicate.

**Quiet arrivals.** A throttled delivery and a `.quiet()` one fire `arrived`
with `quiet: true`.

**Announcements.** The two announcement methods are used only with
[announcements](../sending/announcements.md) and `broadcast: true`. A broadcaster
without them tells no announcement, and the prop carries `channels: []`: the
tabs see announcements on their next read. The Transmit broadcaster
implements both.

**A custom `RealtimeAdapter`** on the client should call the third argument
of `subscribe(channel, onMessage, onReady)` once the subscription is live.
The catch-up refresh of the counts waits for it.

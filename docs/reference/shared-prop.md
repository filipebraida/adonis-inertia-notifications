---
title: Shared prop and wire types
description: The inbox prop of every page, the counts, and the TypeScript shapes of the JSON.
---

# Shared prop and wire types

What the server sends to the browser: the shared prop of every page, and the
TypeScript shapes of the JSON.

## Shared prop

`shareInbox(ctx)` adds `inbox` (or the name in `sharedProp`) to every page.
It is always included in partial reloads. The key is typed, so the page
props know it. If you change `sharedProp` (or `flashKey`), name the key for
the types too: `shareInbox<'myInbox'>(ctx)`, `flashToasts<'alerts'>(ctx)`.
See [Getting started](../start/getting-started.md) for the setup.

The prop is `null` when nobody is signed in (or the resolver returns
`null`), and when building it fails: the error is logged, the page still
renders.

```json
{
  "url": "/_notifications",
  "channel": null,
  "identity": "Zr0c1X3vJ1o0mVQ0C1yq5w",
  "allowedActions": [
    "read",
    "seen",
    "unread",
    "archive",
    "unarchive",
    "delete",
    "complete",
    "snooze",
    "unsnooze",
    "mute",
    "unmute"
  ],
  "counts": {
    "unread": 1,
    "unseen": 1,
    "at": 1796140800000,
    "latest": "01a231c5-85d3-7067-ad87-1c462667fa6c",
    "visible": 1
  },
  "latestIds": ["01a231c5-85d3-7067-ad87-1c462667fa6c"],
  "revision": "2026-12-01T13:22:42.000Z#1",
  "categories": [],
  "categoryFilter": false,
  "filterCategories": [],
  "tabs": [],
  "selectable": true
}
```

With `categories` and `tabs` configured, each entry carries its translated
label and its unread count, and `counts` carries the same numbers by key:

```json
{
  "counts": {
    "unread": 2,
    "unseen": 2,
    "at": 1796140800000,
    "latest": "01a231c5-85d3-7067-ad87-1c462667fa6c",
    "visible": 2,
    "categories": { "billing": 1, "deploys": 1 },
    "tabs": { "production": 1 }
  },
  "categories": [
    { "key": "billing", "label": "Billing", "unread": 1 },
    { "key": "deploys", "label": "Deploys", "unread": 1 }
  ],
  "categoryFilter": true,
  "filterCategories": [
    { "key": "billing", "label": "Billing", "unread": 1 },
    { "key": "deploys", "label": "Deploys", "unread": 1 }
  ],
  "tabs": [{ "key": "production", "label": "Production", "unread": 1 }],
  "selectable": true
}
```

| Key                | Present           | Meaning                                                                                                                                                         |
| ------------------ | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`              | always            | The real url of the list route, read from the route itself. It follows the `prefix` and `as` of `router.notifications()` and any group the routes sit in. Before the routes are registered, it falls back to `routePrefix`. |
| `channel`          | always            | The user's realtime channel, or `null` without realtime.                                                                                                        |
| `identity`         | always            | An opaque key of whose inbox this is. See below.                                                                                                                |
| `allowedActions`   | always            | The actions the config allows, in a fixed order. Read and seen are always there.                                                                                |
| `counts`           | always            | The `InboxCounts`. See below.                                                                                                                                   |
| `latestIds`        | always            | The ids on top of the inbox, newest first, at most 5.                                                                                                           |
| `revision`         | always            | An opaque mark of the inbox's state. `null` when the inbox is empty. See below.                                                                                |
| `categories`       | always            | The configured categories, in order, each `{ key, label, unread }`. `[]` when none are configured.                                                               |
| `categoryFilter`   | always            | Whether there are any chips.                                                                                                                                    |
| `filterCategories` | always            | The chips, in order: every configured category with `categoryFilter: true`, or the subset (with its own labels) the config lists.                              |
| `tabs`             | always            | The configured tabs, each `{ key, label, unread }`. `[]` when none.                                                                                             |
| `selectable`       | always            | Whether items can be selected for batch actions.                                                                                                                |
| `timeZone`         | the cookie is set | The browser's time zone, from the `inbox_tz` cookie the client writes, when the server knows it.                                                                |
| `pause`            | pausing on        | `{ presets }`: the choices of the pause menu.                                                                                                                   |
| `preferences`      | preferences on    | `true`.                                                                                                                                                         |
| `push`             | web push on       | `{ publicKey, worker, subscribed, owner, preview, genericTitle? }`. See below.                                                                                  |
| `announcements`    | announcements on  | `{ channels, spread }`: the announcement channels (`[]` unless `broadcast` is on) and the most a tab waits before it fetches an announcement.                   |

An app with none of these features gets none of the last four keys.
`timeZone` is absent until the browser client has written its cookie.

### Counts

The `unread` inside `categories[]` and `tabs[]` is the reading at page
load. The per-category and per-tab numbers in `counts` are read in the same
statement as `unread` and `unseen`, so they share their `at`. They travel in
`counts` everywhere counts do (every route response, realtime `arrived` and
`changed`). This is how a client keeps the chips and tabs current after the
page loaded.

| Field         | Present                      | Meaning                                                                                                                                                                          |
| ------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unread`      | always                       | Unread, not archived, not snoozed items.                                                                                                                                         |
| `unseen`      | always                       | Unseen items, counted the same way.                                                                                                                                              |
| `at`          | always                       | The server clock (ms) when the counts were read. The client keeps the newest reading and drops older ones.                                                                       |
| `latest`      | always                       | The newest id on top of the inbox (not archived, not snoozed past now), or `null`.                                                                                               |
| `visible`     | always                       | How many rows the inbox list holds: the same rows as `latest`.                                                                                                                   |
| `categories`  | with `categories`            | The unread count of each configured category, by key.                                                                                                                            |
| `tabs`        | with `tabs`                  | The unread count of each configured tab, by key.                                                                                                                                 |
| `wakeAt`      | while a snooze is set        | The earliest snooze end (ISO), ended or not. The client reads the counts again at that time, which brings the item back. See [Snooze an item](../people/pause-snooze-mute.md#snooze-an-item).            |
| `pausedUntil` | while pausing is on          | The end of the pause (ISO), or `null`. It travels with the counts so a newer reading always wins. See [Pause, snooze and mute](../people/pause-snooze-mute.md).                      |
| `nextExpiry`  | while a visible announcement has an end | The next end (ISO) among what the person sees.                                                                                                                         |

`latest` and `visible` are read in the same statement as `unread`:

- Ids sort by time. An item that comes back on top (a snooze that ended, a
  keyed send that replaced it) gets a new id. So `latest` moves up exactly
  when something new shows on top of the list. Without realtime, the client
  compares it with the mark its lists were read with, to tell that
  something arrived (see [Arrivals and live lists](../interface/arrivals.md)). If `latest` is
  missing, the client reloads no list on its own.
- An item unarchived or unsnoozed by hand keeps its id, so `latest` does not
  move for it, but `visible` does. Without realtime, each list keeps the
  number it was read with, lowered by any answer with fewer rows (also
  while realtime is live). An answer with more rows than a list was read
  with reloads it once. So your own unarchive or unsnooze costs one
  background reload of each loaded list (the inbox, the Archived and
  Snoozed lists, the bell panel).
- What this cannot see: between two answers, one row archived, snoozed or
  deleted (here or on another device) and another row unarchived or
  unsnoozed by hand on another device cancel out. The list then shows the
  change at the next navigation. An answer without `visible` changes
  nothing.

### Revision

`revision` is **opaque**: compare it, never parse it. It changes when items
are added, updated or removed, so a client can tell whether its cached list
is stale (timestamps have second precision on SQLite and MySQL). It is
`null` when the inbox is empty.

### Identity and push owner

`identity` says **whose inbox this is** without saying who. It is one
opaque key per notifiable and tenant: the same on every request, different
for anyone else. The browser only compares it, to notice that the inbox
became someone else's (another user signed in, an impersonation, a tenant
switch) when neither the url nor the realtime channel changes. Without
realtime that is always the case, as `channel` is `null` for everyone. The
lists and counts of the previous identity are then dropped at once, and its
answers still in flight are ignored.

It is an HMAC-SHA256 of the notifiable type, id and tenant, keyed with the
app key (`APP_KEY`) and cut to 128 bits. It is stable across requests and
processes, and cannot be computed from the ids without the key. Without an
app key it is a plain SHA-256 of the same values (opaque at a glance only).
Rotating the app key changes every identity once, which costs each open tab
one reload of its lists. Do not use it for anything else: it is not a
session, a token or a user id.

`push.owner` (while push is on) says **which person this is**, the same
way: an HMAC of the notifiable type and id only, no tenant, under its own
label (so it never equals an identity). Devices and pushes belong to the
person, so the browser compares this key, not `identity`, to decide whether
the push state changed hands:

- A tenant switch of the same person changes nothing for push. The device
  stays on, the pushes on screen stay, and the answers in flight still land.
- Another person (a new key) or a sign-out (`push` gone from the prop)
  closes every push of the worker on screen and starts over.
- A page without this key goes by `identity`.

### The `push` key

| Field          | Meaning                                                                                                                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `publicKey`    | The VAPID public key the browser subscribes with.                                                                                                                                                             |
| `worker`       | The worker's path, with `?v=<hash of the file>`.                                                                                                                                                              |
| `subscribed`   | Whether this browser's device cookie names a device of the user. Read on the write connection, never a read replica, as the page acts on a `false`. One statement, only when the browser has a device cookie. A lookup that fails reads `false`, logged. |
| `owner`        | The person's opaque key (see above). No statement.                                                                                                                                                            |
| `preview`      | `'full'` or `'generic'`.                                                                                                                                                                                      |
| `genericTitle` | Only under `'generic'`: the translated `inbox.push_generic_title`, which the system notifications of an open tab then show alone. No statement.                                                              |

See [Web push](../delivery/web-push.md).

## Wire types

Every JSON shape the server sends lives in one module without AdonisJS
imports or augmentations, so a browser tsconfig can use it directly:

```ts
import type { InboxItem, InboxSharedProp } from 'adonis-inertia-notifications/wire'
```

The same types are also exported from the package root and from `./types`.
The shapes that travel as page props (`InboxItem`, `ActionData`,
`InboxResult`) are type aliases with JSON-typed `meta`, `data` and `payload`
(`JsonObject`), which is what Inertia's prop types accept.

| Type                                         | What it is                                                                                                                                                                         |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `InboxItem`                                  | One item of the list. See the fields below.                                                                                                                                        |
| `InboxCounts`                                | The counts (see [Counts](#counts)).                                                                                                                                                |
| `InboxActor`                                 | `{ name, avatar }`.                                                                                                                                                                |
| `ActionData`                                 | An action of an item or a toast.                                                                                                                                                   |
| `InboxResult`                                | The recorded outcome of an actionable item.                                                                                                                                        |
| `InboxChange`                                | A state change: `{ action, ids, until?, group? }`.                                                                                                                                 |
| `ToastData`, `ToastType`, `ToastPosition`    | A toast as the client receives it. See [Show a toast from the server](../sending/toasts.md).                                                                                                                    |
| `InboxSharedProp`                            | The shared prop.                                                                                                                                                                   |
| `InboxCategory`, `InboxTab`                  | `{ key, label, unread }` entries of the shared prop.                                                                                                                               |
| `NotificationListPageProps`                  | The props of `inbox.page()`, for a page component.                                                                                                                                 |
| `ListResponse`                               | `GET /`: `{ items, nextCursor, counts }`.                                                                                                                                          |
| `ItemResponse`                               | `GET /:id`: `{ item, counts, quiet? }`. `quiet: true` on an announcement fetched while the person is paused or outside their hours.                                                |
| `ChangeResponse`                             | Every state change route: `{ change, counts }`.                                                                                                                                    |
| `CountsResponse`                             | `GET /counts`: `{ counts }`.                                                                                                                                                       |
| `MutesResponse`, `InboxMuteEntry`            | `GET /mutes`: `{ mutes: [{ group, mutedAt }], counts }`.                                                                                                                           |
| `PreferencesResponse`                        | The preferences table. A type alias, so a page can take it as a prop.                                                                                                              |
| `PreferencesUpdate`                          | The body of `POST /preferences`. A type alias.                                                                                                                                     |
| `InboxDigestFrequency`, `InboxWeekday`, `InboxNotificationHours` | The digest frequencies, the days of the week, and a person's notification hours.                                                                          |
| `InboxPushSettings`                          | The shared prop's `push`: `{ publicKey, worker, subscribed, owner, preview, genericTitle? }`.                                                                                       |
| `PushSubscribeRequest`                       | The body of `POST /push/subscribe`.                                                                                                                                                |
| `PushSubscribeResponse`                      | `{ subscribed }`.                                                                                                                                                                  |
| `PushKeyChangedResponse`                     | The 409 of `POST /push/subscribe`: `{ message, reason: 'vapid-key-changed', publicKey }`. `PUSH_KEY_CHANGED` is the `reason` value.                                                |
| `PushEndpointRequest`                        | `{ endpoint }`.                                                                                                                                                                    |
| `PushDevice`                                 | `{ id, browser, platform, activeAt, current }`.                                                                                                                                    |
| `PushDevicesResponse`                        | `{ devices }`.                                                                                                                                                                     |
| `PushPayload`                                | What the service worker receives. See [Web push](../delivery/web-push.md).                                                                                                                   |
| `InboxAnnouncementSettings`                  | The shared prop's `announcements`: `{ channels, spread }`.                                                                                                                         |
| `RealtimeMessage`                            | What the server publishes on a user's channel: `arrived` (with `id`, `counts`, `replaces?`, `quiet?`) or `changed` (with `change`, `counts`).                                       |
| `AnnouncementMessage`                        | The realtime message of the announcement channels: `{ event: 'announcement', id, action }`.                                                                                       |
| `JsonValue`, `JsonObject`                    | JSON types.                                                                                                                                                                        |

The module also exports the two header names the client needs:

| Constant              | Value                    | Meaning                                                                               |
| --------------------- | ------------------------ | ------------------------------------------------------------------------------------- |
| `TRANSMIT_UID_HEADER` | `x-transmit-uid`         | The realtime connection id of the tab making a change. That tab is left out of the broadcast. |
| `TOASTS_HEADER`       | `X-Notifications-Toasts` | The header that carries toasts.                                                       |

### Fields by feature

The optional parts of the wire, by feature. A key that is absent reads as
off (or as "no announcement").

Item lifecycle (see
[Replace, collapse and throttle](../sending/repeats.md) and
[Pause, snooze and mute](../people/pause-snooze-mute.md)):

- `InboxItem.snoozedUntil` (ISO or `null`), `muted` (its thread is muted
  for the reader), `actors` (up to 5 `{ name, avatar }`, newest first),
  `actorCount` and `total`;
- `InboxCounts.wakeAt`, `InboxCounts.latest` and `InboxCounts.visible`;
- `InboxChange` actions `snooze` (with `until`), `unsnooze`, `mute` and
  `unmute` (with `group`);
- the `arrived` message's `replaces` (the id an item had before it moved to
  the top) and `quiet: true` (counted and listed, no toast).

Preferences and pause (see [Preferences](../people/preferences.md) and
[Pause, snooze and mute](../people/pause-snooze-mute.md)):

- `PreferencesResponse` and `PreferencesUpdate`;
- `InboxCounts.pausedUntil` (ISO or `null`, absent while pausing is off);
- `InboxChange` actions `pause` and `resume` (with `ids: []`);
- `InboxSharedProp.pause` (`{ presets }`) and `InboxSharedProp.preferences`
  (`true`), both absent while off.

Web push (see [Web push](../delivery/web-push.md)):

- `InboxSharedProp.push` (`InboxPushSettings`), absent while off;
  `genericTitle` only under `preview: 'generic'`;
- `InboxItem.tag`, the item's tag on a device;
- the route shapes `PushSubscribeRequest`, `PushSubscribeResponse`,
  `PushEndpointRequest`, `PushDevice` and `PushDevicesResponse`, and
  `PushPayload`.

Announcements (see [Announcements](../sending/announcements.md)):

- `InboxItem.announcement` (`true` for an announcement, `false` for a
  notification) and `InboxItem.expiresAt` (ISO or `null`), both sent on
  every item while announcements are on, and absent while they are off;
- `InboxCounts.nextExpiry`, absent without one;
- `InboxSharedProp.announcements` (`InboxAnnouncementSettings`), absent
  while off;
- `ItemResponse.quiet`;
- `AnnouncementMessage`.

An announcement's item has the type `announcement`, its id as `tag`, no
group, actor, toast or result, and `snoozedUntil` only while its snooze
runs.

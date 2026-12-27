---
title: Routes
description: The HTTP routes of the package, their bodies and answers, and when they answer 404.
---

# Routes

`router.notifications({ prefix?, middleware?, as? })` registers the routes
as one group:

```ts
router.notifications({ middleware: [middleware.auth()] })
```

| Option       | Default       | Meaning                                                                                                                                  |
| ------------ | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `prefix`     | `routePrefix` | The path prefix of the group.                                                                                                            |
| `middleware` | none          | Middleware of the group, usually `[middleware.auth()]`. The worker route is outside the group and does not get it.                      |
| `as`         | `'inbox'`     | The name of the group: `inbox.index`, `inbox.read`, and so on. This leaves `notifications.*` to your own pages. A name your app already uses makes the router refuse the duplicate when it commits the routes (at boot). |

Everything is scoped to the authenticated user and tenant: an id of someone
else answers 404. Every JSON response carries `counts`; the POSTs also carry
the `change` they made. The paths below use the default prefix.

## Read

| Method | Path                           | Name           | What it does                                                                                                                                                                                                                                                                                         |
| ------ | ------------------------------ | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/_notifications`              | `inbox.index`  | The list. Query: `filter` (`all`, `unread`, `snoozed`, `archived`), `tab`, `category`, `cursor`, `per_page` (at most `maxPerPage`). Returns `{ items, nextCursor, counts }`.                                                                                                                        |
| GET    | `/_notifications/counts`       | `inbox.counts` | `{ counts }`.                                                                                                                                                                                                                                                                                        |
| GET    | `/_notifications/:id`          | `inbox.show`   | One item: `{ item, counts }`. Also takes an id the item had before it moved to the top, while that id is among the item's last 20 and the item among the user's 200 newest (404 otherwise). `item.id` is then the current id.                                                                        |
| GET    | `/_notifications/:id/open`     | `inbox.open`   | Marks the item read and redirects to its `url` (or to `/` if the url is unsafe). An Inertia visit (`X-Inertia`) to a url on another origin gets Inertia's external location instead (409 with `X-Inertia-Location`), so the whole window navigates. Takes a previous id as `GET /:id` does. Otherwise, and for an id never seen, 404 with no redirect to the list. |

`GET /:id/open` marks the item read **on a GET**, by design: it is the link
you put in emails and push notifications.

The list's `filter`, `tab` and `category` compose. A tab lists its
not-archived items. `filter=unread` narrows it to the unread ones and
`filter=archived` switches it to its archived items. `category` narrows
further. `tab` must be the key of a configured tab and `category` the key
of a configured category, or the route answers 422. The bulk routes
validate `tab` and `category` the same way. When no `categories` are
configured, `category` filters by whatever value was stored.

## Change items

| Method | Path                                  | Name                | What it does                                                                                                                                                                                                                                                  |
| ------ | ------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/_notifications/:id/read`            | `inbox.read`        | Marks one item read. The same for `unread`, `archive`, `unarchive` and `delete` (named `inbox.unread`, and so on).                                                                                                                                         |
| POST   | `/_notifications/:id/complete`        | `inbox.complete`    | Body: `{ action }`, the index of an action that declares a `result`. 422 otherwise: out of range, no result, or no `action`. A bare completion is for the server API. The text shown is that action's `result`, resolved when read. A `message` in the body is ignored. |
| POST   | `/_notifications/:id/snooze`          | `inbox.snooze`      | Body: `{ until }`, an ISO 8601 time with `Z` or `±HH:MM`, in the future (60 s of clock skew allowed) and at most 366 days ahead (422 otherwise).                                                                                                         |
| POST   | `/_notifications/:id/unsnooze`        | `inbox.unsnooze`    | Ends the snooze. No body.                                                                                                                                                                                                                                    |
| POST   | `/_notifications/:id/mute`            | `inbox.mute`        | Mutes the item's thread (`group`) for the user in the tenant. 404 for an item without a group. The change is `{ action, ids: [], group }`.                                                                                                                  |
| POST   | `/_notifications/:id/unmute`          | `inbox.unmute`      | Unmutes it, the same way.                                                                                                                                                                                                                                    |
| POST   | `/_notifications/read`                | `inbox.read_all`    | Marks all read. Body: `{ before?, category?, tab? }`, validated like the list's. `tab` and `category` compose, so it acts on the list on screen.                                                                                                           |
| POST   | `/_notifications/seen`                | `inbox.seen_all`    | Marks all seen. Same body.                                                                                                                                                                                                                                   |
| POST   | `/_notifications/archive`             | `inbox.archive_all` | Archives all. Same body, plus `onlyRead: true` (a JSON boolean): archive what was read and leave the unread items.                                                                                                                                          |
| POST   | `/_notifications/seen/items`          | `inbox.seen_items`  | Marks the given items seen. Body: `{ ids }`, 1 to 100 UUIDs; foreign ids are ignored. Works with `selectable: false`.                                                                                                                                       |
| POST   | `/_notifications/batch`               | `inbox.batch`       | Body: `{ action, ids }`, at most 100 ids; foreign ids are ignored. `action` is `read`, `unread`, `archive`, `unarchive`, `delete`, `snooze` (with `until`, as above) or `unsnooze`. 404 with `selectable: false`.                                          |

A single-item POST on an item already in the requested state answers 200
with no ids. On an item that moved to the top under a new id while the
request ran (a wake, a `key()` re-send, a collapse), it answers 404, and
the item's arrival names the id it replaces.

## Mutes, preferences and pause

| Method | Path                           | Name                       | What it does                                                                                                                                                                                                                                         |
| ------ | ------------------------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/_notifications/mutes`        | `inbox.mutes`              | The threads the user muted in the tenant, newest first, at most 500: `{ mutes: [{ group, mutedAt }], counts }`.                                                                                                                                      |
| DELETE | `/_notifications/mutes`        | `inbox.unmute_group`       | Body: `{ group }` (1 to 255 characters). Ends that mute, with no item of the group needed. Idempotent. The change is `{ action: 'unmute', ids: [], group }`.                                                                                        |
| GET    | `/_notifications/preferences`  | `inbox.preferences`        | The user's preferences table in the tenant (`PreferencesResponse`), labels in the request's language.                                                                                                                                                |
| POST   | `/_notifications/preferences`  | `inbox.update_preferences` | Body: a `PreferencesUpdate` with at least one field, JSON booleans only for the switches (422 otherwise). `frequencies` is accepted while digests are on, `notificationHours` while the hours are on, and `timezone` while either is on. Saves what may be changed, ignores the rest (an unknown or locked category, a channel the category does not offer, a channel without a switch) and answers the table. 503 when the save kept conflicting with other saves. |
| POST   | `/_notifications/pause`        | `inbox.pause`              | Body: `{ until }`, an ISO 8601 time with `Z` or `±HH:MM`, in the future (no clock skew allowed) and at most 366 days ahead (422 otherwise). The change is `{ action: 'pause', ids: [] }`, and its `counts.pausedUntil` is the end saved.            |
| POST   | `/_notifications/resume`       | `inbox.resume`             | Ends the pause. No body. The change is `{ action: 'resume', ids: [] }`.                                                                                                                                                                              |

## Web push

| Method | Path                                  | Name                      | What it does                                                                                                                                                                                                                    |
| ------ | ------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/_notifications/push/subscribe`      | `inbox.push.subscribe`    | Saves this browser as a device of the user and sets the device cookie. Answers `{ subscribed }`. Details below.                                                                                                                |
| POST   | `/_notifications/push/unsubscribe`    | `inbox.push.unsubscribe`  | Body: `{ endpoint, current? }`. Removes the user's device of that endpoint. Answers `{ subscribed: false }`. Details below.                                                                                                     |
| POST   | `/_notifications/push/release`        | `inbox.push.release`      | Body: `{ endpoint }`. Removes the device of that exact endpoint, whoever owns it: the browser that holds the endpoint proves it is its own. Forgets the cookie when it named that device. Answers `{ subscribed: false }`.    |
| GET    | `/_notifications/push/devices`        | `inbox.push.devices`      | `{ devices }`: `PushDevice[]`, the most recently active first, this browser marked `current`.                                                                                                                                  |
| DELETE | `/_notifications/push/devices/:id`    | `inbox.push.remove_device` | Removes one of the user's devices and answers the list as it is now (the same for an id that is gone or someone else's). Removing this browser's own device forgets its cookie. The list is read back on the write connection to decide. |
| GET    | `/_notifications/push/worker.js`      | `inbox.push.worker`       | The service worker. It is outside the group and its `middleware`: public, as browsers fetch it for updates with nobody signed in. `Cache-Control: no-cache`.                                                                   |

`POST /push/subscribe` in detail:

- The body is a `PushSubscribeRequest`: the browser's
  `PushSubscription.toJSON()`, plus `refresh` and `applicationServerKey`
  (the key the subscription was made with). The device is stored with that
  key, or with the current key when it is left out.
- With `refresh: true` (the page's own check) it saves only a device of the
  user. It finds it by its endpoint, whatever the device cookie says; when
  no device has the endpoint, it uses the one the cookie names. Then it
  writes the cookie again. A device removed elsewhere, or another owner's
  endpoint, answers `{ subscribed: false }` and forgets the cookie. A
  refresh never moves a device to another owner.
- A subscription made with another key than the current one answers 409
  with a `PushKeyChangedResponse` (`{ message, reason: 'vapid-key-changed',
  publicKey }`). It stores nothing and keeps the device and its cookie. The
  page then subscribes again with `publicKey`.
- 422 for an endpoint that is not `https`, not on `push.hosts`, longer than
  2048 characters, or with a user name, a port or a fragment; or for keys
  that are not a P-256 point and 16 bytes.

`POST /push/unsubscribe` in detail:

- It forgets the cookie, unless the cookie names another endpoint (the page
  removing the old endpoint of a key replacement).
- With `current: true` (the browser's own subscription: "Turn off" on this
  device), the user's device the cookie names goes too (the endpoint from
  before the push service renewed it), and the cookie is forgotten. Another
  user's device never goes.

See [Web push](../delivery/web-push.md).

## When routes answer 404

The routes are always registered, so the app's route list does not change
with the config. Some answer 404 instead:

| Routes                                                  | Answer 404 when                                   |
| ------------------------------------------------------- | ------------------------------------------------- |
| snooze, unsnooze, and a batch snooze                    | `actions.snooze` is `false`                       |
| mute, unmute, `GET /mutes`, `DELETE /mutes`             | `actions.mute` is `false`                         |
| `POST /batch`                                           | `selectable` is `false`                           |
| `GET /preferences`, `POST /preferences`                 | preferences are off                               |
| `POST /pause`, `POST /resume`                           | pausing is off (before validating)                |
| the push routes                                         | push is off (before validating)                   |

The preferences routes answer the table alone, without `counts`. The push
routes answer without `counts`.

## Call the routes from the browser

They are plain JSON routes, not Inertia visits:

- Send `Accept: application/json`. The routes answer their own errors as
  JSON. But anything handled by your app's exception handler (a 500, a CSRF
  failure) is negotiated, and without that header you get an HTML page back.
- Send the XSRF header on every POST when Shield's CSRF protection is on:
  `X-XSRF-TOKEN` with the value of the `XSRF-TOKEN` cookie. Axios does this
  on its own; `fetch` does not.
- Error shapes: `401` and `404` answer `{ message }`. `422` answers
  `{ errors: [{ field, message, rule }] }` (VineJS messages).
- An `:id` that is not a UUID does not match any inbox route. It falls
  through to **your app's** 404 handling (which may render an Inertia or
  HTML page), not to `{ message }`.

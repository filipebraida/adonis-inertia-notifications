---
title: Inbox manager
description: "Every method of the server API: read and change items, preferences, push, digests and announcements."
---

# Inbox manager

The inbox manager is the server API. Import it from `services/main`:

```ts
import inbox from 'adonis-inertia-notifications/services/main'

const target = await inbox.targetFor(ctx) // { type, id, tenantId } of the logged-in user
```

Most methods take a `target`: `{ type: 'users', id: '1', tenantId: null }`.

## Read items

| Method                                                          | What it does                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `list(target, { filter?, tab?, category?, cursor?, perPage? })` | One page, newest first: `{ rows, nextCursor }`. `filter` is `all`, `unread`, `snoozed` (the running snoozes) or `archived`. `tab` is a configured tab key. It does **not** bring ended snoozes back. They stay where they were until a read that wakes them: `counts()`, the model's `inboxCounts()`, `page()`, `wake()`, the GET routes or the shared prop. |
| `counts(target, { wake? })`                                     | `{ unread, unseen, at, latest, visible }`, archived and snoozed items left out. Also `categories` and `tabs` when configured, `wakeAt` while a snooze is set, and `pausedUntil` while pausing is on. It first brings back the ended snoozes, unless `wake: false`.                                     |
| `query(target)`                                                 | A Lucid query builder already scoped to the target.                                                                                                                                                                                                                                             |
| `find(target, id)`                                              | One item, or `null`.                                                                                                                                                                                                                                                                             |
| `findByAnyId(target, id)`                                       | Like `find`, but also finds an item by an id it had before it moved to the top (a wake, a `key()` re-send, a collapse). It is found while that id is among the item's last 20 and the item among the owner's 200 newest; `null` otherwise. Does not wake.                                        |
| `page(ctx, { filter?, tab?, category?, perPage? })`             | The props of a full notifications page. See [A full notifications page](#a-full-notifications-page).                                                                                                                                                                                              |
| `revision(target)`                                              | The inbox's revision, as the shared prop sends it. `null` for an empty inbox.                                                                                                                                                                                                                    |
| `latestIds(target, limit)`                                      | The ids on top of the center (not archived, not snoozed past now), newest first, at most `limit`. The shared prop sends 5 as `latestIds`.                                                                                                                                                        |
| `findEntry(target, id)`                                         | An item of the center as the target sees it: its notification (by a previous id too, as `findByAnyId`), else an announcement it sees, else `null`.                                                                                                                                                |
| `listEntries(target, options)`                                  | `list()` merged with the announcements the target sees, newest first, with one cursor for both: `{ entries, nextCursor }`.                                                                                                                                                                       |
| `serializeEntries(...)`                                         | Turns entries into wire items (`InboxItem`) in the reader's locale.                                                                                                                                                                                                                              |

## Change items

| Method                                                       | What it does                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mark(target, ids, action)`                                  | `read`, `unread`, `seen`, `archive`, `unarchive` or `delete`. Returns the ids that changed.                                                                                                                                                                                      |
| `markAll(target, action, { before?, category?, tab?, onlyRead? })` | `read`, `seen` or `archive` over the visible list, up to the `before` id, narrowed to a tab and/or a category. `onlyRead` (archive only) leaves the unread items alone. Returns the ids that changed.                                                                       |
| `store(target, message)`                                     | Stores an `InboxMessage` for the target, as the inbox channel does. Returns the row, or `null` when nothing was stored. See [Send inbox messages](../sending/messages.md).                                                                                                                             |
| `wouldStore(target, message)`                                | Whether `store()` would store the message now (mute and `once` rules): what `withInboxRules()` asks. Preferences are not part of it: `true` does not promise a row for a category switched off for the inbox.                                                                  |

## Snooze and mute

| Method                                    | What it does                                                                                                                         |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `snooze(target, ids, until)`              | Snooze until a `Date`. Returns the ids that changed.                                                                                 |
| `unsnooze(target, ids)`                   | End the snooze now. Returns the ids that changed.                                                                                    |
| `wake(target)`                            | Bring back the ended snoozes of the target (at most 20). Returns how many came back.                                                 |
| `wakeAll()`                               | Bring back the ended snoozes of everyone (what `inbox:unsnooze` runs). Returns how many came back.                                   |
| `mute(target, group)` / `unmute(target, group)` | Mute or unmute a thread for the target in its tenant.                                                                          |
| `isMuted(target, group)`                  | Whether the target muted the group, as stored.                                                                                       |
| `mutedGroups(target, groups)`             | Which of the groups the target muted, as a `Set`, as stored.                                                                         |
| `mutes(target)`                           | The target's mutes in its tenant, newest first, at most 500: `{ group, mutedAt }[]`.                                                 |

See [Pause, snooze and mute](../people/pause-snooze-mute.md).

## Keyed and actionable items

| Method                                               | What it does                                                                                                                                                                                                             |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `complete(target, { id } \| { key }, { action?, message? })` | Records the outcome of an actionable item, and marks it read. `false` when nothing was done: no such item, or (by id) the item moved to the top under a new id meanwhile. By key it follows the row.        |
| `update(target, key, message \| (data) => data)`     | Rewrites a keyed item in place (progress, status). Read, seen and archived are kept. A function may run again when the row moved to the top meanwhile: keep it free of side effects. `false` when the target has no item with that key. |
| `retract(target, key)`                               | Deletes a keyed item that stopped being true.                                                                                                                                                                            |
| `revertResult(target, { id } \| { key })`            | Removes the result of an item, so it shows its actions again. Read stays. `false` when it had none.                                                                                                                     |
| `updateAll(key, message \| (row) => message)`        | `update()` for **every recipient** with the key.                                                                                                                                                                         |
| `retractAll(key)`                                    | `retract()` for every recipient with the key.                                                                                                                                                                            |
| `completeAll(key, { action?, message? })`            | `complete({ key })` for every recipient with the key.                                                                                                                                                                    |
| `revertResultAll(key)`                               | `revertResult({ key })` for every recipient with the key.                                                                                                                                                                |

See [Replace, collapse and throttle](../sending/repeats.md) for `key()` and `once()`.

### Act for every recipient

`update`, `retract`, `complete` and `revertResult` act on one target. Their
`...All` versions act on **every row with that key, whoever it belongs to,
in every tenant**: the build status each member of a team got, the approval
request each admin got, an invite revoked for everyone.

<!-- mirror: tests/types/readme/by_key.ts -->

```ts
// Everyone who got the build-42 notification sees it pass, in place.
await inbox.updateAll('build-42', InboxMessage.make('Build #42 passed').type('build'))

// Or a message per recipient: the row tells whose it is.
await inbox.updateAll('build-42', (row) =>
  InboxMessage.make('Build #42 passed').type('build').with({ for: row.notifiableId })
)

await inbox.completeAll('approval-7', { message: 'Approved by Sophie' })
await inbox.revertResultAll('approval-7')
await inbox.retractAll('invite-9')
```

- They match the rows stored with `key()` **or** `once()` under that string,
  as the single-target versions do. So `retractAll('x')` also deletes every
  user's `once('x')` marker row: a later `once('x')` send is delivered
  again to everyone.
- `updateAll` edits in place: same id, same position, read and seen as they
  were. `completeAll` marks the rows read, as `complete` does.
  `revertResultAll` leaves read alone.
- Each owner's open tabs are told (`update`, `retract` or `complete`, with
  that owner's own counts). Each call returns how many rows changed.
- The rows go 200 at a time, each batch in a transaction of its own. A
  failure stops the call, and the batches before it stay done.
- A row that moves to the top under a new id during the walk (a wake, a
  re-send of its key) is written under its current id, or skipped when it
  is gone. It is never written or counted twice.
- A function given to `updateAll` (or to `update(target, key, fn)`) may be
  called again for the same recipient when the row moved between the read
  and the write: keep it free of side effects.
- They are the only cross-owner writes of the manager, and they never look
  at a request. Use them with keys that mean the same thing for everyone
  who has them, never with a key a user chose.

## Preferences, pause and quiet time

| Method                                    | What it does                                                                                                                                                                                                                                                                                       |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `preferencesFor(target, translator?)`     | The target's preferences table in its tenant (`PreferencesResponse`): the channels with their own switch, the groups, and the categories with the choice on each channel they offer (a locked one reads on). Labels are translated with `translator` (such as `ctx.i18n`), or left as written. Empty lists while preferences are off. |
| `setPreferences(target, update, translator?)` | Saves a `PreferencesUpdate` and answers the table. Ignores an unknown or locked category, a channel the category does not offer, and a channel without a switch. Stores what differs from the stored value (and a value with no row yet, even the default). Emits `inbox:preferences_changed` when something changed. |
| `allows(target, category, channel)`       | Whether a send of that category goes out on that **Facteur** channel for the target: what the inbox channel and `withInboxRules()` apply. `true` without a query while preferences are off. Also `true` for no category, a category outside the table, a locked one, or a channel the preference channels do not cover or the category does not offer. |
| `channelVerdicts(target, category, trx?)` | The same for every Facteur channel the preference channels cover, with one query: `{ inbox: true, mail: false }`. Runs in `trx` (a savepoint of it) when given.                                                                                                                                  |
| `holdPlan(owner, category, message, trx?)` | `channelVerdicts()`, plus which channels of the send to hold for a digest, from the same read. `withInboxRules()` calls it while digests are on.                                                                                                                                                  |
| `hold(target, item, trx?)`                | Writes one held channel of a send in the digest table. Throws when the write fails; `withInboxRules()` then sends the channel at once.                                                                                                                                                            |
| `linkHeld(target, links, client?)`        | Finds the inbox row each held item belongs to.                                                                                                                                                                                                                                                    |
| `pause(target, until)`                    | Pauses the person's notifications until a `Date`, in every tenant. The end must be in the future and at most 366 days ahead, else `E_INBOX_INVALID_PAUSE`. Saved even while pausing is off.                                                                                                       |
| `resume(target)`                          | Ends the pause. `true` when one was running.                                                                                                                                                                                                                                                      |
| `pausedUntil(target)`                     | When the person's pause ends, or `null`: not paused, ended, or pausing off.                                                                                                                                                                                                                       |
| `quietNow(owner)`                         | Whether the person is paused or outside their notification hours now. A read that fails answers `false` (logged).                                                                                                                                                                                 |
| `quietState(owner, client?)`              | What quiets the person now: `{ pausedUntil, hours, timezone }`.                                                                                                                                                                                                                                   |
| `timezoneOf(owner)`                       | The person's zone: `timezoneOf` from the config, else the zone they saved, else `digests.timezone`, else `'UTC'`.                                                                                                                                                                                 |
| `localeOf(owner)`                         | The person's language as the config's `localeOf` answers it, or `undefined` for the app's default.                                                                                                                                                                                               |

See [Preferences](../people/preferences.md),
[Pause, snooze and mute](../people/pause-snooze-mute.md#pause-notifications)
and [Notification hours](../people/notification-hours.md).

## Import past notifications

| Method                                                   | What it does                                                         |
| -------------------------------------------------------- | -------------------------------------------------------------------- |
| `import(target, message, { sourceId, sentAt, readAt? })` | Stores a past notification as it happened.                           |
| `importMany(target, rows)`                               | `import()` for many rows, 200 per insert. Returns how many were stored. |

See [Import existing notifications](../sending/import.md).

## Requests, tenants and realtime

| Method                                                     | What it does                                                                                                    |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `resolveContextUsing((ctx) => tenantId)`                   | How the tenant of a request is found. Without it, items are tenantless.                                         |
| `resolveNotifiableUsing((ctx) => ({ type, id }) \| null)`  | How the notifiable of a request is found (sync or async). Without it: `auth.user`.                              |
| `targetFor(ctx)`                                           | The target of the request (the resolver, or the logged-in user), or `null`.                                     |
| `identityOf(target)`                                       | The opaque key the shared prop carries as `identity`.                                                           |
| `personKeyOf(target)`                                      | The opaque key the shared prop carries as `push.owner`.                                                         |
| `channelFor(target)`                                       | The realtime channel of a notifiable, when the broadcaster names one; else `null`.                              |
| `announcementChannelsFor(target)`                          | The announcement channels the shared prop sends; `[]` while `announcements.broadcast` is off.                   |
| `setBroadcaster(broadcaster \| null)`                      | Plugs in a realtime transport. See [Realtime](../delivery/realtime.md).                                                   |

## Maintenance

| Method        | What it does                                                                                                                                                                                                                  |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prune(days?)` | Deletes items read or archived more than `days` ago (default `pruneAfterDays`). Returns how many. `days` must be a positive number of at most 365 000 (about 999 years). 0, a negative, a non-finite or a larger number is a `RangeError`. |

The limit of 365 000 days exists because a cutoff before the year 1000
compares wrong as text on SQLite and MySQL. The same rule applies to
`pruneAfterDays` (a `defineConfig` error) and to `inbox:prune --days`
(exit 1).

## Web push: `inbox.push`

| Member                                                                     | What it does                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `push.enabled`                                                             | Whether push is configured.                                                                                                                                                                                                                                                        |
| `push.subscribe(target, subscription, { origin, userAgent, previous?, refresh? })` | Stores a browser's subscription (`PushSubscribeRequest`) as a device of the target's person: what `POST /push/subscribe` does. An endpoint another person had moves to this one, except with `refresh: true`, whose write depends on the owner (`null` then). The person's 20 most recently active devices are kept. Checks the endpoint against `push.hosts` and the keys before writing (`E_INBOX_INVALID_PUSH_SUBSCRIPTION`). Stores the device with its `applicationServerKey` (the current key when left out; another key is refused). |
| `push.refreshes(...)`                                                      | Whether a page's re-save (`refresh: true`) of an endpoint may save it for the target's person. Read on the write connection.                                                                                                                                                      |
| `push.keyChanged(applicationServerKey)`                                    | Whether a subscription made with that key (URL-safe base64) is of another key than the current one, because the app rotated its keys. This is what answers the 409 of `POST /push/subscribe`.                                                                                    |
| `push.unsubscribe(target, endpoint)`                                       | Removes the person's device of that endpoint. `true` when there was one.                                                                                                                                                                                                           |
| `push.release(endpoint)`                                                   | Removes the device of that endpoint, whoever owns it. `true` when there was one.                                                                                                                                                                                                   |
| `push.devices(target, currentHash?)`                                       | The person's devices (`PushDevice[]`), the most recently active first, with `current` on the one of `currentHash` (a device cookie's value).                                                                                                                                       |
| `push.removeDevice(target, id)`                                            | Removes one device by id. `false` for one that is gone or someone else's.                                                                                                                                                                                                          |
| `push.hasDevices(target)`                                                  | Whether the person has any device. Read on the write connection.                                                                                                                                                                                                                   |
| `push.device(target, hash)`                                                | The person's device of a cookie's hash. Read on the write connection.                                                                                                                                                                                                              |
| `push.forgetDevice(ctx)`                                                   | What a sign-out does to this browser's device: clears the cookie on this response and removes the device (three attempts, then logged). Never rejects. A flow that awaits it may wait for all three attempts (25 ms and 50 ms apart) when the database fails.                     |
| `push.forgetOwner(target)`                                                 | Removes every device of the person, in every tenant, and returns how many. Call it when you delete an account, so a person who is gone leaves no endpoint, browser or origin behind. Works with push off; without a `push` block it returns 0 without a query.                      |
| `push.send(target, payload)`                                               | Sends a payload to every device of the target's person now. Returns what happened to each: `PushResult[]` (`subscription`, `status`, `delivered`, `removed`, `skipped`, `reason`). Inbox notifications push on their own (`.push()`).                                               |
| `push.sendTest(target)`                                                    | The same with the test push.                                                                                                                                                                                                                                                       |
| `push.settled()`                                                           | Settles once every push dispatched so far is done.                                                                                                                                                                                                                                 |
| `push.deliver(job)`                                                        | Sends the push a `PushJob` describes (what `push.dispatch` got), for a queue's worker in another process. It reads the row again and pushes only if it still may: not gone, read, archived or quiet; the owner's push preference (unless the row's category is locked or the job says `critical`); the devices. Not counted by `settled()`. |

See [Running web push](../delivery/push-operations.md) and
[Shared computers](../delivery/push-devices.md#shared-computers).

## Digests: `inbox.digests`

| Member                                         | What it does                                                                                                                                                   |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `digests.sendDue({ now?, limit? })`            | Sends the digests (and what waits for `unlessReadWithin()`) that are due, for at most `limit` owners. Returns an `InboxDigestRun`. What `inbox:digests:send` runs. |
| `digests.reschedule(target, { category? \| timezoneChanged? })` | Moves the send time of the target's held items after a change they depend on. Call it with `{ timezoneChanged: true }` when your `timezoneOf` starts answering another zone. Returns how many moved. |
| `digests.held(target)`                         | What waits in the held table for the target, in its tenant, oldest first (`InboxHeldItem[]`).                                                                  |
| `digests.forgetOwner(target)`                  | Forgets every held item of the person, in every tenant. Call it when you delete an account.                                                                     |
| `digests.forgetOwnerIn(target)`                | Forgets the person's held items in the target's tenant only. Call it when you remove a person from a team.                                                     |
| `digests.prune(days?)`                         | Forgets held items whose send time, or whose failed tries, are more than `days` old (default `pruneAfterDays`).                                                |
| `digests.notificationClass()`                  | The class that sends a digest: `digests.notification`'s, else `InboxDigestNotification`.                                                                       |
| `digests.useFacteur(resolver)`                 | Where Facteur comes from. The provider sets it; a test or an app without that provider passes its own instance.                                                 |

Each returns 0, `[]` or nothing without a query while digests are off. See
[Run the sender every minute](../people/digests.md#run-the-sender-every-minute)
and
[Manage held items from your code](../people/held-mail.md#manage-held-items-from-your-code).

## Announcements: `inbox.announcements`

| Member                                   | What it does                                                                                                                      |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `announcements.enabled`                  | Whether announcements are on.                                                                                                     |
| `announcements.publish(message, options)` | Stores an announcement for everyone, a tenant or an audience, and tells the open pages once it is committed.                     |
| `announcements.update(idOrKey, ...)`     | Edits an announcement, found by its id or key. `null` when there is none.                                                         |
| `announcements.withdraw(idOrKey)`        | Withdraws an announcement from everyone. `false` when none has that id or key.                                                    |
| `announcements.find(idOrKey)`            | An announcement by its id, else by its key, or `null`.                                                                            |
| `announcements.findVisible(target, id, scope)` | The announcement as the target sees it, with its state, or `null`.                                                         |
| `announcements.visibleTo(target)`        | Every announcement the target sees now, newest first, with its state.                                                             |
| `announcements.scopeFor(target)` / `scopeForAction(target)` | What one read (or one action that then writes) needs to tell which announcements the target sees.               |
| `announcements.forgetOwner(target)`      | Forgets the person's state of every announcement, in every tenant. Call it when you delete an account.                           |
| `announcements.prune(days?)`             | Deletes the announcements that ended and those published more than `days` ago, read or not. What `inbox:prune` calls.            |

See [Announcements](../sending/announcements.md).

## Who is the reader

By default the routes, the shared prop and `page()` use `ctx.auth.user.id`
with the configured `notifiableType`. So without `resolveNotifiableUsing()`,
the inbox routes must sit behind a guard whose user **is** that notifiable
type. Behind an `admin` guard whose users live in another table, the
default rule would read the inbox of the user with the same id. For anything
else, plug in a resolver:

```ts
inbox.resolveNotifiableUsing((ctx) => {
  const admin = ctx.auth?.use('admin').user ?? null
  return admin ? { type: 'admins', id: admin.id } : null // null → 401 / prop null
})
```

The resolver must also work without auth. The shared prop calls it on pages
rendered before the auth middleware runs (a 404 or an error page), where
`ctx.auth` is missing.

**Tenants on both sides must agree.** On the HTTP side the tenant comes from
`resolveContextUsing()`. On the sending side it comes from Facteur's
`.tenant()`. Both end up as the same `tenant_id` string. So a notification
sent with `.tenant('org-9')` is only visible to requests whose resolver
returns `'org-9'` (or `9` for `.tenant(9)`). A send without `.tenant()` is
tenantless, and only shows where the resolver returns `null` or
`undefined`.

**At most 100 characters** each for the notifiable type, the notifiable id
and the tenant id. This holds whether they come from these resolvers or
from `notificationTargets()` and Facteur's tenant on the sending side: it is
the width of their columns. A longer one throws `E_INBOX_OWNER_TOO_LONG`,
naming the field, on every read and write of that inbox, instead of a
database error at insert time.

**Public pages.** `shareInbox` only reads a user that auth already loaded;
it never runs a check itself. On pages without the `auth` middleware, add
your app's silent auth middleware (`silent_auth_middleware` in the starter
kits), or the prop stays `null` even for logged-in users.

## The model mixin

The model mixin gives the same reads to code that already holds the user:

```ts
await user.inbox().whereNull('read_at').orderBy('id', 'desc').limit(10)
await user.inboxCounts() // { unread, unseen }
```

The mixin is always tenantless. Use the manager with a full target for
tenant-scoped reads.

`inbox.query()` and `user.inbox()` return **scoped** builders. Extra
`where` calls only narrow them. But an `orWhere` must go inside a grouped
`where((q) => q.where(...).orWhere(...))`, or it would reach rows of other
users.

## A full notifications page

`inbox.page(ctx)` returns the props of a full notifications page:

```ts
router
  .get('/notifications', async (ctx) => {
    return ctx.inertia.render('notifications', await inbox.page(ctx, { perPage: 30 }))
  })
  .as('notifications')
  .use(middleware.auth())
```

The result is `{ filter, tab, category, notifications, nextCursor,
revision, latest, visible }`:

- `notifications` is an Inertia scroll prop.
- `nextCursor`, the shared prop's `revision`, and the arrival marks `latest`
  and `visible` are plain props, for `<NotificationList initial={props}>`.
  `latest` and `visible` are read before the rows.
- `filter`, `tab` and `category` also come from `?filter=`, `?tab=` and
  `?category=`. A bad query field is ignored on its own. `?filter=archived`
  without archiving lists every item. The options win over the query. An
  unknown tab or category in the options throws `E_INBOX_UNKNOWN_TAB` or
  `E_INBOX_UNKNOWN_CATEGORY`.
- `perPage` sets the size of the first page in place of the config's
  `perPage`. `?per_page=` still wins, and `maxPerPage` still caps it.
- Without a logged-in notifiable it throws `E_INBOX_UNAUTHENTICATED`.

The result typechecks against the page types AdonisJS generates
(`InertiaPages`) when the page declares its props with
`NotificationListPageProps`, with no cast on either side.

<!-- react -->

**React**

```tsx
// inertia/pages/notifications.tsx
import { NotificationList } from 'adonis-inertia-notifications/react'
import type { NotificationListPageProps } from 'adonis-inertia-notifications/wire'

export default function Notifications(props: NotificationListPageProps) {
  return <NotificationList initial={props} />
}
```

<!-- vue -->

**Vue**

```vue
<!-- inertia/pages/notifications.vue -->
<script setup lang="ts">
import { NotificationList, type NotificationListPageProps } from 'adonis-inertia-notifications/vue'

const props = defineProps<NotificationListPageProps>()
</script>

<template>
  <NotificationList :initial="props" />
</template>
```

<!-- /framework -->

`InboxPageProps`, from the package root, is the type of `inbox.page()`'s
result. See [The notifications page](../interface/notifications-page.md) for `<NotificationList>`.

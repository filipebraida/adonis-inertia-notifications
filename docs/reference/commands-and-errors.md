---
title: Commands and errors
description: The Ace commands and the errors, with what each does or means.
---

# Commands and errors

The Ace commands of the package, and the errors it throws or answers with.

## Commands

| Command                                           | What it does                                                                                                                                                                                                                         | See                                                |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| `node ace make:inbox-notification <name>`         | Creates a Facteur notification delivered by the inbox channel. `--force` (`-f`) overwrites an existing file.                                                                                                                          | [Getting started](../start/getting-started.md)            |
| `node ace inbox:prune [--days=N]`                 | Deletes items read or archived more than N days ago (unread items are kept), and with digests and announcements their old rows too. N defaults to `pruneAfterDays`. | [Prune old rows](#prune-old-rows)                  |
| `node ace inbox:unsnooze`                         | Brings back every user's ended snoozes, as new items. Optional: the reads already do it for their user.                                                                                                                              | [Snooze an item](../people/pause-snooze-mute.md#snooze-an-item)              |
| `node ace inbox:send [notification] [user]`       | Sends one of your notifications to a user with the params of its class's `static sample(to)`, through every channel, and prints each channel: `sent` or `failed (reason)`. Asks for what is left out. Exits 1 when a channel fails. | [Sending](../sending/messages.md#try-a-notification-out) |
| `node ace inbox:digests:send [--limit=N]`         | Sends the digests (and what waits for `unlessReadWithin`) that are due. Run it every minute. `--limit` caps the owners of the run (a positive whole number). Prints what it did, then the counts as one JSON line. Exits 0 also when sends failed (the next run retries them). Does nothing while digests are off. | [Run the sender every minute](../people/digests.md#run-the-sender-every-minute)        |
| `node ace inbox:announce <title> [...]`           | Publishes an announcement and prints its id. Flags: `--body`, `--url`, `--icon`, `--category`, `--audience` (`name` or `name:p1,p2`), `--tenant`, `--expires` (`30m`, `12h`, `7d` or an ISO date), `--key`. Exits 1 with the error when it is refused, and while announcements are off. | [Announcements](../sending/announcements.md)                |
| `node ace inbox:announcements:withdraw <idOrKey>` | Withdraws an announcement from everyone. Exits 1 when none has that id or key, and while announcements are off.                                                                                                                     | [Announcements](../sending/announcements.md)                |
| `node ace inbox:push:vapid`                       | Generates a VAPID key pair and prints the `VAPID_*` env lines, the `start/env.ts` declarations and the `push` config. Writes no file.                                                                                                | [Web push](../delivery/web-push.md)                          |
| `node ace inbox:push:check`                       | Checks each part of the web push setup and says how to fix each failure. Exits 1 when one fails (warnings do not).                                                                                                                  | [`inbox:push:check`](../delivery/push-troubleshooting.md#inboxpushcheck)                          |
| `node ace inbox:push:test <id>`                   | Sends a test push to every device of that user (no inbox row) and prints each push service's answer (host, status, reason). Exits 1 when push is off, the user has no device, or no device accepted the push.                       | [`inbox:push:test`](../delivery/push-troubleshooting.md#inboxpushtest-id)                          |

### Prune old rows

Nothing is deleted on its own. `node ace inbox:prune` deletes old rows; run
it from a daily cron. With announcements on, run it every day (see
[Prune old announcements](../sending/announcement-audiences.md#prune-old-announcements)).

```sh
node ace inbox:prune            # rows older than pruneAfterDays (90 by default)
node ace inbox:prune --days 30  # or -d 30
```

| Rows                                  | Deleted when                                                                                                     | Same from your code              |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Inbox items, of every notifiable      | Read, or archived, more than N days ago (`read_at` or `archived_at`). An unread item is kept, however old.      | `inbox.prune(days?)`             |
| Held items (with `digests`)           | Their send time, or their failed tries, go back more than N days: a sender that never ran.                      | `inbox.digests.prune(days?)`     |
| Announcements (with `announcements`)  | Ended, or published more than N days ago, read or not, even without an end. Every person's state goes with them. | `inbox.announcements.prune(days?)` |

- N defaults to `pruneAfterDays` in `config/inbox.ts`. It must be a
  positive number of at most 365 000: `--days 0` prints an error and exits
  1, as 0 would delete every read item and every live announcement.
- The command prints how many rows of each kind it deleted.
- An imported item is pruned like any other.

## Errors

Every error the package throws is exported as `errors` from the package
root, so a test or an exception handler can tell them apart:

```ts
import { errors } from 'adonis-inertia-notifications'

if (error instanceof errors.E_INBOX_FIELD_TOO_LONG) {
  // ...
}
```

| Code                                               | Status | Thrown when                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `E_INBOX_MISSING_TYPE`                             | 500    | A message without `.from(this)` or `.type()` is stored (or imported).                                                                                                                                                                                                                                            |
| `E_INBOX_MISSING_TARGET`                           | 500    | The `inbox` channel gets a send without targets.                                                                                                                                                                                                                                                                 |
| `E_INBOX_INVALID_CONFIG`                           | 500    | `config/inbox.ts` is wrong (`defineConfig`, at boot). Also a `throttle` without `@adonisjs/limiter`, or with a `throttleStore` that `config/limiter.ts` does not have (the provider, at boot).                                                                                                                  |
| `E_INBOX_INVALID_MESSAGE`                          | 500    | `store()` gets a message whose options cannot go together: `collapse()` without `group()`, or with `key()` or `once()`. Nothing is written. Also `unlessReadWithin()` while the message is built: minutes outside 1 to 10 080, no channel, or `'inbox'`. For announcements, see below.                         |
| `E_INBOX_OWNER_TOO_LONG`                           | 500    | A notifiable type, notifiable id or tenant id is over 100 characters (any read or write of that inbox).                                                                                                                                                                                                         |
| `E_INBOX_FIELD_TOO_LONG`                           | 500    | A key, once key, type, category or group is over 255 characters: `store()`, `import()`, `update()`, `InboxMessage.group()`, `mute()` and `unmute()`, before anything is written. For announcements, a key or category over 255 characters, or a tenant over 100.                                                |
| `E_INBOX_IMPORT_ID_TAKEN`                          | 500    | `import()` or `importMany()` meets its id on another recipient's row.                                                                                                                                                                                                                                            |
| `E_INBOX_INVALID_PUSH_SUBSCRIPTION`                | 422    | `inbox.push.subscribe()` gets an endpoint that is not `https`, not on `push.hosts`, too long, or with a user name, a port or a fragment; keys that are not a P-256 point and 16 bytes; an expiration time out of range; or an `applicationServerKey` that is not the current VAPID public key. Nothing is written. |
| `E_INBOX_INVALID_PAUSE`                            | 422    | `inbox.pause()` gets an end that is not a valid date, not in the future, or more than 366 days ahead. Nothing is saved.                                                                                                                                                                                          |
| `E_INBOX_INVALID_PREFERENCES`                      | 422    | `inbox.setPreferences()` gets notification hours or a time zone it cannot keep (a bad range, over 4 a day, hours on with none in the week, an offset). Nothing is saved.                                                                                                                                         |
| `E_INBOX_PREFERENCES_BUSY`                         | 503    | A preferences save kept conflicting with other saves (retried 20 times): saves of the same person, or on MySQL a neighbouring person's first save, as every save takes row locks, with or without digests. Nothing is saved; try again.                                                                          |
| `E_INBOX_UNKNOWN_TAB` / `E_INBOX_UNKNOWN_CATEGORY` | 500    | The app's own code passes a tab or category the config does not have (`list()`, `page()`). Request input answers 422 instead.                                                                                                                                                                                   |
| `E_INBOX_UNKNOWN_AUDIENCE`                         | 500    | `inbox.announcements.publish()` or `update()` names an audience that is not in `announcements.audiences`. Nothing is written.                                                                                                                                                                                    |
| `E_INBOX_ANNOUNCEMENTS_OFF`                        | 500    | `publish()`, `update()` or `withdraw()` of `inbox.announcements` while `announcements` is not configured.                                                                                                                                                                                                        |
| `E_INBOX_ANNOUNCEMENT_KEY_BUSY`                    | 503    | `publish()` with a `key` in your transaction meets the key of an announcement your transaction cannot read yet (published by another transaction that committed after your snapshot). Nothing is written; publish again in a new transaction.                                                                    |
| `E_INBOX_UNAUTHENTICATED`                          | 401    | `inbox.page(ctx)` without a logged-in notifiable.                                                                                                                                                                                                                                                                |
| `E_INBOX_NO_ROUTER`                                | 500    | `toRoute()` or `routeUrl()` before the app booted.                                                                                                                                                                                                                                                                               |

For announcements, `publish()` and `update()` also throw
`E_INBOX_INVALID_MESSAGE` for:

- a builder an announcement cannot use (the error names it);
- an `expiresAt` that is not a `Date` after now, or is past the year 9999;
- an audience parameter with a `,`, or an audience over 255 characters with
  its parameters;
- an empty tenant;
- a key used by another tenant's announcement.

Invalid arguments of the manager are plain errors:

- a `TypeError` for a snooze `until` that is not a date, or an empty import
  `sourceId`;
- a `RangeError` for a snooze in the past or beyond 366 days, a
  `collapse()` window that is not between 0 and 366 days, import dates in
  the future or before 1970, and a `prune(days)` (of the inbox, the digests
  or the announcements) whose days are not a positive number.

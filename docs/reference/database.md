---
title: Database tables
description: The tables and migrations of the package, their columns and indexes, and the rules for MySQL.
---

# Database tables

`node ace configure adonis-inertia-notifications` publishes one migration
per feature, written for the database of `config/database.ts` (see
[Where the migration goes](../start/getting-started.md#where-the-migration-goes)).
A table is only read when its feature is configured.

`configure` publishes each file once: it looks in every migrations folder of
the default connection first.

| Table                       | Config key                | Needed for                                    | Migration                             |
| --------------------------- | ------------------------- | --------------------------------------------- | ------------------------------------- |
| `inbox_notifications`       | `table`                   | Every inbox item                              | `<time>_create_inbox_notifications_table.ts` |
| `inbox_mutes`               | `mutesTable`              | Muted threads (`actions.mute`, `.group()`)    | `<time>_create_inbox_notifications_table.ts` |
| `inbox_preferences`         | `preferencesTable`        | `preferences` and `pause`                     | `<time>_create_inbox_preferences_table.ts`         |
| `inbox_push_subscriptions`  | `pushTable`               | `push`                                        | `<time>_create_inbox_push_subscriptions_table.ts`  |
| `inbox_digest_items`        | `digestTable`             | `digests` (also the pause, the hours and `unlessReadWithin`) | `<time>_create_inbox_digest_items_table.ts` |
| `inbox_announcements`       | `announcementsTable`      | `announcements`                               | `<time>_create_inbox_announcements_table.ts`       |
| `inbox_announcement_states` | `announcementStatesTable` | `announcements`                               | `<time>_create_inbox_announcements_table.ts`       |

The migrations create these names. To use another name, set the config key
and edit the migration before you run it.

Column types that hold on every database:

- Every date is a `dateTime` (`DATETIME` on MySQL, so nothing ends in 2038;
  `timestamptz` on PostgreSQL). The package writes and compares the dates
  in JavaScript, never against the database's clock. The one exception is
  `inbox_announcements.expires_at`, stored as epoch milliseconds
  (`bigInteger`).
- `data`, `result`, `collapsed` and `settings` are `jsonb` columns (JSON on
  MySQL and SQLite). The package reads and writes them in JavaScript; it
  never queries inside them.
- The owner columns `notifiable_type`, `notifiable_id` and `tenant_id` are
  100 characters. No tenant is stored as `''`, not `NULL`, so the unique
  keys work the same on every database (except in `inbox_announcements`,
  where `NULL` means every tenant).

## `inbox_notifications`

One row per inbox item.

| Column | Type | What it holds |
| --- | --- | --- |
| `id` | string, primary key | The item's id (a UUID v7). |
| `notifiable_type`, `notifiable_id`, `tenant_id` | 100 characters | The owner. `notifiable_type` defaults to `'users'`. |
| `type` | string | The notification type (`.from()` or `.type()`). |
| `category`, `group_key`, `unique_key` | string, nullable | `.category()`, `.group()` and `.key()` / `.once()`. |
| `data` | `jsonb` | Title, body, url, actions, actor, meta. |
| `quiet` | boolean | It arrived quietly. |
| `throttled` | boolean | It arrived over its category's throttle. |
| `read_at`, `seen_at`, `archived_at` | date, nullable | The item's state. |
| `result` | `jsonb`, nullable | The outcome of its action. |
| `snoozed_until` | date, nullable | When a snoozed item comes back. |
| `collapses_until` | date, nullable | Until when a collapsing item takes in the next ones of its group. |
| `collapsed` | `jsonb`, nullable | The actors and the count of a collapsed item. |
| `created_at`, `updated_at` | date | |

| Index | Columns | Used by |
| --- | --- | --- |
| `inbox_notifications_unique_key` (unique) | owner, tenant, `unique_key` | `.key()` and `.once()` |
| `inbox_notifications_list` | owner, tenant, `archived_at`, `id` | The lists |
| `inbox_notifications_read` | `notifiable_type`, `notifiable_id`, `read_at` | Reads by read state |
| `inbox_notifications_snoozed` | owner, tenant, `snoozed_until` | The Snoozed tab and the check for snoozes that are due |
| `inbox_notifications_snoozed_until` | `snoozed_until` | `inbox:unsnooze` |
| `inbox_notifications_collapse` | owner, tenant, `group_key`, `collapses_until` | The open collapsing item of a group |
| `inbox_notifications_key` | `unique_key`, `id` | The by-key actions for every recipient (`updateAll`, `retractAll`…) |

## `inbox_mutes`

One row per muted thread: `id`, the owner and tenant, `group_key` (255
characters) and `created_at`. The unique index `inbox_mutes_unique` covers
the owner, the tenant and the group.

## `inbox_preferences`

One row per choice: `id`, the owner and tenant, `category` and `channel`
(100 characters), `enabled` (boolean, nullable), `settings` (`jsonb`,
nullable), `created_at`, `updated_at`. The unique index
`inbox_preferences_unique` covers the owner, the tenant, the category and
the channel.

A row is a choice the user made (a category on a channel), a channel's own
switch (category `*`), or the person's settings (category and channel `*`,
tenant `''`), which hold the pause. This is why `*` is refused as a key in the config.

## `inbox_push_subscriptions`

One row per browser that turned push on. A device belongs to the person in
every tenant, so the table has no tenant column.

| Column | Type | What it holds |
| --- | --- | --- |
| `id` | 36 characters, primary key | A UUID v7. |
| `notifiable_type`, `notifiable_id` | 100 characters | The owner. |
| `endpoint` | text | The push service URL, up to 2048 characters. |
| `endpoint_hash` | `char(64)`, unique (`inbox_push_subscriptions_endpoint_hash`) | The SHA-256 of the endpoint, because MySQL cannot index the endpoint itself. |
| `p256dh`, `auth` | 100 and 50 characters | The browser's keys. |
| `origin` | 255 characters, nullable | Where the browser subscribed from: the base of a push's link without `push.url`. |
| `user_agent` | text, nullable | The device list reads the browser and the system from it. |
| `expires_at` | date, nullable | The expiration the browser gave. |
| `vapid_public_key` | 100 characters | The key it subscribed with. After a key rotation, the device must subscribe again. |
| `created_at`, `updated_at` | date | `updated_at` is the last time a page of that browser saved it: "Active …" in the device list. |

The index `inbox_push_subscriptions_owner` covers the owner and
`updated_at`.

## `inbox_digest_items`

One row per held send and channel: mail held for a digest, a pause or the
notification hours, and sends waiting for `unlessReadWithin()`.

| Column | Type | What it holds |
| --- | --- | --- |
| `id` | big integer | |
| `notifiable_type`, `notifiable_id`, `tenant_id` | 100 characters | The owner. |
| `send_id` | `char(36)` | The id the send gave its inbox row. |
| `kind` | 16 characters | `digest`, `redeliver` or `push`. |
| `channel`, `category` | 100 characters | |
| `item_key`, `item_group` | 255 characters, nullable | The send's key and group. |
| `data` | `jsonb` | What the digest or the later send is built from. |
| `unless_read`, `in_inbox`, `row_stored`, `mention` | boolean | Flags of the send. |
| `attempts` | integer | Failed tries. The next try waits 1, 2, 4… minutes, at most 60. |
| `digest_at`, `wait_until`, `send_at` | date | When it goes out (`send_at`), its digest time, and the end of an `unlessReadWithin()` wait. |
| `claimed_by`, `claimed_until` | `char(36)`, date | The sender that claimed it, and until when. |
| `created_at`, `updated_at` | date | |

Indexes: the unique `inbox_digest_items_unique` (owner, tenant, `send_id`,
`channel`), `inbox_digest_items_send_at` and
`inbox_digest_items_claimed_by`.

## `inbox_announcements` and `inbox_announcement_states`

An announcement is stored once; each person's state of it is a row of the
states table, written only once they act on it.

`inbox_announcements`: `id` (36 characters, a UUID v7 minted at
publication, so a list of notifications and announcements shares one
cursor), `unique_key` (255, unique, `NULL` without a key), `audience` (255,
`name` or `name:p1,p2`, `NULL` for everyone), `tenant_id` (100, `NULL` for
every tenant), `type`, `category`, `data` (`jsonb`), `expires_at` (epoch
milliseconds, nullable), `created_at`, `updated_at`. Indexes on
`unique_key` (unique), `audience`, `tenant_id` and `expires_at`.

`inbox_announcement_states`: `announcement_id`, `notifiable_type` and
`notifiable_id` (together the primary key), `read_at`, `seen_at`,
`archived_at`, `snoozed_until`, `dismissed_at` (removed from this person's
notification center) and `state_changed_at`. An index on the owner, and a
foreign key to the announcement with `ON DELETE CASCADE`. The package does
not rely on the cascade: it deletes the states itself (SQLite applies the
cascade only with its foreign keys pragma on).

## MySQL

- **Every table is binary** (`utf8mb4` with `utf8mb4_0900_bin`, MySQL
  8.0.17 or newer). Tenants, owners, keys, groups, categories and audiences
  then compare exactly, as on PostgreSQL and SQLite. Why this matters is
  explained in [MySQL](../start/getting-started.md#mysql).
- **Index keys stay under MySQL's 3072-byte limit.** This is why the owner
  columns are 100 characters (four `utf8mb4` columns of 255 would make
  4080 bytes). In `utf8mb4`: `inbox_preferences_unique` is 2000 bytes,
  `inbox_digest_items_unique` 1744, `inbox_notifications_key` 2040 at most,
  the primary key of `inbox_announcement_states` 944.
- **Dates are `DATETIME`**, not `TIMESTAMP`, which ends in 2038. A browser
  may name a push expiration past 2038. On MySQL and SQLite the dates are
  stored as the process's local time: see
  [Time zones](../people/notification-hours.md#time-zones).

## When a table is missing

The feature fails when it first reads or writes the table:

- `inbox_mutes`: every send with a `group()` (with `actions.mute` on, the
  default) and every list holding grouped items.
- `inbox_preferences`: with `preferences`, every read of the choices fails
  (the sends still go out on every channel; the failure is logged) and the
  preferences routes answer 500. With `pause`, every read of the counts
  fails: the routes that answer counts fail, the shared prop is `null` and
  the realtime messages are dropped.
- `inbox_push_subscriptions`: `POST /push/subscribe` and
  `GET /push/devices` answer 500, each push fails and is logged (the item
  is still stored), and the shared prop reads "not subscribed".
  `node ace inbox:push:check` reports it.
- `inbox_digest_items`: holding fails, so the mail goes out at once
  (logged), and the sender fails every minute.

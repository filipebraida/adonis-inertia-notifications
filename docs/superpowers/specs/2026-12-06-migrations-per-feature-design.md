# Migrations per feature, in the app's dialect

## Why

`node ace configure` published one create migration with seven tables
(inbox, mutes, preferences, push, digests, announcements and their
states), each wrapped in an `exact()` helper that only acts on MySQL, with
comments about MySQL's index byte cap and the package's internals. The
migration becomes the app's code: a Postgres app reads MySQL workarounds,
and someone who only wants the bell cannot tell which tables are which.

## What changes

- **One migration per feature**, under the names the upgrade migrations
  already had, so configure recognises both:
  - `create_inbox_notifications_table`: `inbox_notifications` and `inbox_mutes`;
  - `inbox_preferences`;
  - `inbox_push_subscriptions`;
  - `inbox_digest_items`;
  - `inbox_announcements`: `inbox_announcements` and `inbox_announcement_states`.
- **The app's dialect only.** Configure reads the default connection's
  `client` in `config/database.ts`, which it already imports for the
  migration folders, and renders each stub with `dialect`:
  - `mysql` (mysql, mysql2): every table sets `utf8mb4` and
    `utf8mb4_0900_bin` directly;
  - `other` (pg, SQLite, anything else): no collation code;
  - `any` (no config found): the runtime `exact()` helper, as before.
- **Short comments**: what a column holds, not why the package needs it.
- **The lifecycle alter migration stays**, for apps whose create migration
  predates the lifecycle schema, and gets the same dialect treatment.

## Unchanged

- The schema, column for column, index for index, on every database.
- Apps that already ran the all-in-one create migration: configure finds
  the tables named in it and publishes nothing more.
- Running configure again publishes nothing.

## Tests

- Rendered for the suite's dialect, the five migrations give the same
  schema (now with MySQL column collations) as the suite's migrations,
  which are the `any` rendering.
- Each dialect's rendering carries only its own code.
- Configure: a new app gets the five migrations in order; an app with the
  all-in-one create migration gets none; the dialect follows the client.

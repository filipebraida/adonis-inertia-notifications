# Stage 7 research: announcements

Date: 2026-12-04. Read-only survey of the reference, our package and the kit. The detailed plan of Stage 7 is built from it.

> **Still unverified.** Nothing below was run against an app, a database, a browser or Transmit. What was run, in one throwaway `node -e` call (Node v24.23.0, no file written):
> - `uuid` 14.0.3 (`OURS/node_modules/uuid`): three v7 ids minted with `msecs` of `2026-12-04T10:00:00.000Z`, `…00.001Z` and `2099-01-01` compare in time order as plain strings (`a < b`, `b < c`, and `[c, a, b].sort()` gives `a, b, c`); `validate()` is `true` and `version()` is `7`. This is what lets an announcement id and an inbox row id share one keyset (§1.2).
>
> Read, never run:
> - Every claim about the reference (PHP, its JS and React) comes from reading its source, docs and test names. Its suites were not run.
> - Every claim about our package comes from reading HEAD `0a09e1b`. No test was run.
> - From memory, not checked here: knex's `.onConflict(cols).merge(cols)` exists on Postgres, SQLite (3.24+) and MySQL, where it becomes `ON DUPLICATE KEY UPDATE` and ignores the conflict columns; MySQL 8 warns that `VALUES()` in that clause is deprecated (8.0.20+) but still runs it; SQLite enforces `ON DELETE CASCADE` only with `PRAGMA foreign_keys = ON`, which is per connection; a single statement (a `UNION ALL` included) reads one snapshot on Postgres under READ COMMITTED and on InnoDB's consistent read; Postgres and glibc/ICU collations may ignore `-` at the first level, which does not change the order of v7 ids, since every one has its hyphens at the same places; AdonisJS's `router.matchers.uuid()` accepts any UUID version (the inbox rows already use v7 under it).
>
> **Working tree note.** Both checkouts were read only. The kit was not built or run; no `.env*` file was opened; port 3333 was not touched. The only file written is this one.

Path prefixes:
- `REF/` is the inertiaui clone at `/tmp/claude-1000/-home-filipebraida-Work-workspace-adonis-notifications/028f07db-c272-4cda-9b22-3aca6a8c7b0e/scratchpad/inertiaui-notifications/repo` (commit `e4d1eae`, tag 1.1.0). It is present.
- `OURS/` is `/home/filipebraida/Work/workspace/adonis-notifications` on branch `feat/kit-adoption` (HEAD `0a09e1b`).
- `KIT/` is `/home/filipebraida/Work/workspace/adonisjs-starter-kit/apps/web` on branch `feat/adonis-inertia-notifications` (HEAD `a381f16`).

**Read in full:** `REF/docs/notification-center/announcements.md`, `REF/database/migrations/create_inbox_announcements_table.php`, `REF/src/Announcement.php`, `REF/src/Models/InboxAnnouncement.php`, `REF/src/Models/InboxAnnouncementState.php`, `REF/src/Concerns/IncludesAnnouncements.php`, `REF/src/Concerns/PaginatesInbox.php`, `REF/src/Events/AnnouncementPublished.php`, `REF/src/InboxCounts.php`. Ours: `src/inbox/inbox_query.ts`, `src/realtime/channels.ts`, `src/realtime/transmit_broadcaster.ts:1-100`, `stubs/make/migration/inbox_notifications.stub:1-140`, `commands/inbox_prune.ts`, `src/testing/main.ts`.
**Read in part:** `REF/src/Concerns/SummarizesInbox.php:25-145`, `REF/src/Concerns/ReadsInboxWithSummary.php:40-65`, `REF/src/Concerns/RunsBatchActions.php:95-135`, `REF/src/Http/Controllers/InboxController.php:100-135`, `REF/config/inertia-notifications.php:55-70`, `REF/js/realtime.ts:80-135`, `REF/js/inbox.ts` (`loadArrival` `:210-225,1490-1530`, `isExpired` `:341-342`, the list filter `:868`), `REF/docs/notification-center/testing.md:30-45`, the test names of `REF/tests/AnnouncementTest.php` and `REF/demo-app/tests/Browser/AnnouncementsTest.php`, and `grep` hits for `announcement` over `REF/src`, `REF/js`, `REF/react/src`. Ours: `src/inbox/inbox_manager.ts` (types `:130-212`, `wouldStore` and the preference/quiet checks `:2600-2740`, `counts`/`wake` `:2382-2450`, `allows` `:3285-3303`, `list`/`find` `:3959-4006`, `mark`/`snooze`/`markAll` `:4115-4229`, `updateAll`/`retractAll`/`#forEveryOwner` `:4405-4590`, `resolveContextUsing`/`targetFor` `:4632-4685`, `page`/`revision`/`prune`/`#apply`/`#summary`/`#announce`/`#changed` `:4700-5125`), `src/wire.ts` (`InboxItem`, `InboxCounts`, `InboxChange`, `InboxSharedProp`, `RealtimeMessage`), `src/http/shared_props.ts:1-60,140-160`, `src/http/inbox_controller.ts:118-134`, `src/http/routes.ts:60-105`, `src/inbox/serializer.ts:55-95`, `src/inbox/inbox_message.ts` (method list), `src/types.ts:220-265,455-470`, `src/client/core/realtime.ts:80-110`, `src/client/core/arrival_toasts.ts:60-76`, `src/client/core/inbox_store.ts` (`grep` for `latest`/`visible`, `fetchToPlace` `:1584`). Kit: `config/inbox.ts:1-60`, `config/database.ts`, `config/transmit.ts`, `app/auth/models/user.ts` (`grep`), `app/users/enums/capability.ts`, the module tree.

---

## 0. Scope: the gap-map IDs of Stage 7

The roadmap row (`OURS/docs/superpowers/roteiro.md`, row 7) asks for: a notice for everyone or for an audience, with an expiry and a state per user. Done when an announcement shows in the notification center of every user of the kit. It depends on Stage 2.

IDs from the gap map (`OURS/docs/superpowers/notes/2026-12-01-gap-map-inertiaui.md`):

- **A1 announcements** (`:66`): audiences (closures/classes, checked on every read), expiry, a per-user state table, categories/tabs/context, a broadcast on a public channel. "What it takes": two tables; merge into the list and counts (UNION + cursor); state routes; an audience registry; a Transmit channel. Size L, depends on N11.
- Pieces of other IDs that A1 touches: **N10** (a field in the shared prop, `:37`), **N11** (tabs and category counts must count announcements), **N13** (prune, `:40`), **S3/S5/S6/S7** (snooze, mark all, batch, actions apply to announcements, `:49-53`), **R1/R3** (realtime and `onArrival`, `:74-76`), **B1** (browser alerts fire for an announcement, Stage 5 survey `:55`), **I1/Y2** (the "Announcement" label and the megaphone icon, `:77,79`; the gap map's UI notes already list the sr-only "Announcement:" prefix and `data-announcement`, `:137-155`), **X1** (test helpers, `:80`), **C1** (commands, `:81`).
- Earlier surveys left Stage 7 three notes: announcements skip disabled categories (Stage 4 survey `:43,137`), arrive `quiet` during a pause (`:406`), are never pushed but do fire browser alerts (Stage 5 survey `:55`).

Not in Stage 7: Vue (V1, Stage 8); the reference's demo routes (`REF/demo-app/routes/web.php:143-160`).

---

## 1. Cross-cutting findings

### 1.1 The reference stores one row per announcement and a state row only on interaction

`inbox_announcements` holds the announcement once (`REF/database/migrations/create_inbox_announcements_table.php:23-36`); `inbox_announcement_states` gets a row only when a user reads, sees, archives, snoozes or deletes it (`:38-54`). The docs sell this as "users who sign up after you publish it see it too" (`REF/docs/notification-center/announcements.md:8`). Every read merges the two: list, counts, find, batch, bulk (§2.3).

### 1.2 Our keyset is the id, and a v7 id works for both tables

Our list orders by `id desc` and pages with `id < cursor` (`OURS/src/inbox/inbox_manager.ts:3981-3988`); the cursor is the last id (`:3988`). Ids are UUID v7 minted by the package (`OURS/src/inbox/models/inbox_notification.ts:69`), so they sort by time (checked, see the block above). The reference pages by `(created_at, id)` and has to merge two cursors, forward and backward (`REF/src/Concerns/IncludesAnnouncements.php:31-82`). If an announcement's id is a v7 minted when it is published, **one string cursor serves both tables**: read `perPage + 1` from each after the cursor, merge by id, keep `perPage + 1`. We only page forward, so the "previous cursor" half of the reference is not needed. The `latest` mark (`MAX(id)` of the visible list, `:4977`) also extends as is: the larger of the two maxima.

### 1.3 Our SQL fragments name columns without a table, and the reference's schema already allows that

`notSnoozedCondition` writes `snoozed_until` (`OURS/src/inbox/inbox_query.ts:139-141`), `tabCondition` writes `category` and `data` (`:221-290`), the counts write `read_at`, `seen_at` and `id` (`inbox_manager.ts:4960-4990`), all unqualified. The reference's state table has **no column that shares a name with the announcements table** on purpose ("the lists join this table, so its columns do not share a name", `REF/database/migrations/create_inbox_announcements_table.php:38-40`; `REF/src/Models/InboxAnnouncementState.php` docblock). If we keep that rule (announcements: `id`, `category`, `data`, `created_at`, `updated_at`; states: `read_at`, `seen_at`, `archived_at`, `snoozed_until`, `dismissed_at`, and a change stamp that is **not** called `updated_at`), the same fragments can be reused on the joined announcement query without rewriting them.

### 1.4 Everything is keyed by an owner reference, so an audience cannot be "the user model"

The package reads and counts for a `NotifiableRef { type, id, tenantId }` (`OURS/src/inbox/inbox_query.ts:24-36`), resolved from a request by `targetFor(ctx)` (`inbox_manager.ts:4661-4671`). Counts are also read **without a request**: after every arrival (`#announce`, `:5047-5087`) and every change (`#changed`, `:5089-5109`), to put them in the realtime message, and those run from jobs and workflows as well. With announcements counted, the audience check runs there too. So an audience predicate must take the owner reference, not `HttpContext`; the app loads its user from it, as the kit's config already does for other hooks (`KIT/config/inbox.ts:5-9`). The reference passes the notifiable model (`REF/src/Announcement.php:100-121`), which Laravel always has.

### 1.5 An unauthorized Transmit channel is open to anyone

Our channel names note it: "Transmit lets anyone subscribe to a channel no pattern secures" (`OURS/src/realtime/channels.ts:18-21`). The two authorized patterns are the per-owner ones (`:7-10`, authorized at `transmit_broadcaster.ts:79-100`). A shared announcements channel needs its own `authorize()` (any notifiable the request resolves to), or guests can listen. The reference uses a private channel that every signed-in user may join (`REF/src/NotificationsServiceProvider.php:173-178`).

### 1.6 Reads already write

`counts()` is a "read entry point" that wakes ended snoozes before counting (`inbox_manager.ts:2385-2433`), and so do `page()` and the shared prop (`shared_props.ts:43-45`). That precedent matters for option C in §3 (materialize on read).

---

## 2. What the reference does

### 2.1 Publishing (`REF/src/Announcement.php`)

- `Announcement::make($title, $replace)` wraps an `InboxMessage` (`:60-73`) and exposes only `body`, `icon`, `image`, `url`, `action`, `actions`, `category`, `with` (`:171-254`; docs `:22`). No key, once, group, collapse, toast, actor, push.
- `audience($name, ...$params)` (`:263-281`), stored as `name:p1,p2` (`:277-278`); a name with `:` or a parameter with `,` throws (`:365-382`); an undefined audience throws at publish (`:351-358`).
- `for($context)` (a team, `:288-293`), `expiresAt($time)` converted to the app's zone (`:298-303`).
- `publish()` refuses an action with a result (`:312-314,339-346`; docs `:33`), creates the row with `data = $message->toArray()` (`:316-323`), and broadcasts `AnnouncementPublished` when `inbox.broadcast_announcements` is on (`:325-331`).
- No `update`, `withdraw` or scheduled start in the API. Withdrawal is `$model->delete()` (docs `:200`); there is no scheduling (only expiry).

### 2.2 Audiences

- `Announcement::defineAudience($name, fn (User $user, string ...$params): bool)` in a service provider (`:84-89`; docs `:37-58`), or an invokable class resolved by the container (`:126-133`; docs `:60-83`).
- `includes()` runs the callback and **throws** unless it returns a bool, so a mistake never widens the audience (`:100-121`; docs `:48`).
- A callback typed for another model (`fn (User $u)` read by a Team) includes nobody of that model, checked by reflection (`:141-154`).
- An audience no longer defined includes nobody (docs `:85`).
- Checked **on every read**: `audiencesOf($notifiable)` loads the distinct audiences of unexpired announcements and runs each callback (`REF/src/Models/InboxAnnouncement.php:107-117`); the query then keeps `audience IS NULL OR audience IN (…)` (`:172-175`). Docs warn: "every Inertia page of a signed-in user checks the audiences" (`:87-88`).
- Guests: nothing. Announcements exist only in a notifiable's center.

### 2.3 Data model and reads

- **Announcements** (`create_inbox_announcements_table.php:23-36`): uuid `id`; `audience` (indexed); `category`; nullable morph `context`; `data` json; `expires_at` DATETIME (indexed; the tests cover a time after 2038, `REF/tests/AnnouncementTest.php:308`); `created_at`, `updated_at`; index `(created_at, id)`.
- **States** (`:41-54`): `announcement_id` (FK, cascade), morph `notifiable`, `read_at`, `seen_at`, `archived_at`, `snoozed_until`, `dismissed_at`; primary key `(announcement_id, notifiable_type, notifiable_id)`. Per notifiable, **not per context**.
- **Visible to** (`InboxAnnouncement.php:163-179`): left join the user's state; not dismissed; unexpired (`:186-191`); audience; context: an announcement without context shows in every context, one with a context only while that context is current, and nobody sees a context announcement in an app without a context resolver (`:438-452`; docs `:149-161`); categories the user turned off for the `inbox` channel are left out (`:459-470`; docs `:147`).
- **Scopes** mirror notifications: active, unread, read, unseen, archived, snoozed (`:200-266`).
- **State writes** are upserts in chunks of 100 (`InboxAnnouncementState.php:207-222`), for one item (`InboxAnnouncement.php:420-431`) or a query (`:127-132`).
- **List**: the notifications page reads `perPage + 1`, the announcements after the same cursor read `perPage + 1`, they are sorted together and cut (`REF/src/Concerns/PaginatesInbox.php:37-53`; `IncludesAnnouncements.php:31-92`).
- **Counts and summary**: one statement, `UNION ALL` of the notifications' count rows, their latest row, the announcements' count rows by category and their latest row (`REF/src/Concerns/SummarizesInbox.php:119-141`; `IncludesAnnouncements.php:102-131`). The counts the bell shows include announcements (`REF/src/InboxCounts.php:18-19`), but the PHP `inbox` relation does not (docs `:200`).
- **Find and actions**: `Inbox::find()` tries the notification, then the announcement in the current context (`REF/src/Inbox.php:194-197`); every single action route uses `findNotificationOrAnnouncement` (`REF/src/Http/Controllers/InboxController.php:151-261`); batch loads both (`REF/src/Concerns/RunsBatchActions.php:76`); `delete` on an announcement is `dismiss()` for that user (`:123-127`); bulk read/seen/archive include announcements (`REF/src/Concerns/UpdatesNotificationsInBulk.php:34-130`).
- **Snooze**: per user; "returns to its old place once the snooze ends, since the unsnooze command only brings back notifications" (docs `:110`).
- **Serialization**: the shape of a notification with `type: 'announcement'`, `announcement: true`, `expiresAt` (`InboxAnnouncement.php:389-413`); notifications send `announcement: false` (`REF/src/Models/InboxNotification.php:633`).
- **Prune**: Laravel's `model:prune` with the announcement model: expired ones and those older than `prune_after_days`, read or not (`InboxAnnouncement.php:361-369`; docs `:94-104`). States go by cascade.

### 2.4 Real time

- Off by default (`REF/config/inertia-notifications.php:68`). When on, `AnnouncementPublished` (queued, after commit) carries **only the id and an opaque context key** on the private channel `inertiaui.announcements` (`REF/src/Events/AnnouncementPublished.php:279-324`); the shared prop names the channel (`SummarizesInbox.php:260`).
- Each browser waits a random 0 to 1 s (`ANNOUNCEMENT_SPREAD`, `REF/js/realtime.ts:15-16,89-101`), then `loadArrival(id, context)` requests `GET /{id}` (`REF/js/inbox.ts:1499-1515`); a 404 (not in the audience) changes nothing (`:1512`). The response holds the counts too (`InboxController.php:111-116`).
- The fetched announcement carries `quiet` outside the user's notification hours or during a pause (`REF/src/Concerns/ReadsInboxWithSummary.php:59-61`).
- It never shows a toast (`REF/js/realtime.ts:276`; docs `:33`), but plays the sound and the desktop notification unless quiet, and runs the arrival callback (docs `:180`). It is never pushed (Stage 5 survey `:55`) and never digested (no reference to announcements in `REF/src/Digest.php` or `REF/src/Push.php`).
- Edits and withdrawals are not broadcast: open lists drop an expired item on their next update (docs `:92`; `REF/js/inbox.ts:868`).

### 2.5 React and JS

- `InboxItem.announcement: boolean`, `expiresAt: string | null` (`REF/js/inbox.ts:125-128,446-447`); `isExpired()` (`:341-342`) leaves expired items out of the list it builds (`:868`).
- `NotificationItem`: the `announcement` icon (a megaphone, `REF/js/icons.ts:73`) when the item has none, else `notification` (`REF/react/src/NotificationItem.tsx:113`); an sr-only "Announcement: " before the title (`:155`; text `inbox_announcement` in `REF/js/translations.ts:104`).
- `ItemGroup`: `data-announcement="true"` on the `li` (`REF/react/src/ItemGroup.tsx:75`) for styling (docs `:114-120`); a custom item can branch on `item.announcement` (docs `:124-141`).

### 2.6 Testing helpers and commands

- **No announcement assertions.** The testing trait covers notifications and "leave[s] out announcements" (`REF/docs/notification-center/testing.md:39`). The package's own tests use plain queries (`REF/tests/AnnouncementTest.php`, 46 tests: storage once, signup after, audience rules, expiry and 2038, per-user state, paging forward and back, counts, summary, tabs, bulk, batch, dismiss, refusal outside the audience, preferences, context, locale, broadcast, quiet, prune). Browser tests: 4 (`REF/demo-app/tests/Browser/AnnouncementsTest.php:14-65`).
- **No command.** Publishing is PHP; pruning is `model:prune` (docs `:94-104`). The `unsnooze` command skips announcements (docs `:110`).

---

## 3. The central design question: fan out on write, or merge at read

Three shapes, each costed against our code.

**A. Fan out on write.** `publish()` writes one `inbox_notifications` row per recipient, with a key such as `announcement:<id>`.

**B. One row + per-person state, merged at read** (the reference; the gap map's plan, `:66`).

**C. Materialize on read** (lazy fan-out). The announcement is one row; the first read of each person after it is published inserts that person's inbox row (idempotent through the existing `(owner, tenant, unique_key)` index and `#insertIgnore`), and from then on it is an ordinary row.

| Concern | A. Fan out on write | B. Merge at read | C. Materialize on read |
|---|---|---|---|
| List and keyset | Nothing changes. | Merge two `id < cursor` reads in `list()` (`inbox_manager.ts:3959-3989`); simple thanks to §1.2. | Nothing changes after the materialize step. |
| Counts, `latest`, `visible`, `wakeAt`, category and tab counts | Nothing changes. | A second branch in the one-statement `#summary` (`:4941-5034`), summed in JS; keeps "one snapshot" if it stays one statement (`UNION ALL`). | Nothing changes. |
| `revision` | Nothing changes. | Must add the announcements' and states' aggregates (`:4807-4824`); the state table needs a change stamp. | Nothing changes. |
| Shared prop `latestIds` | Nothing changes. | Merge the top 5 (`shared_props.ts:14,46-49`). | Nothing changes. |
| Find, show, mark, batch, snooze, seen, delete | Nothing changes. | Every path learns a second table: `show` (`inbox_controller.ts:122-134`), `findByAnyId`, `#mark`/`markAll`/`#apply` (`:4115-4229,4897-4929`), batch and seen routes. State writes are upserts. | Nothing changes. |
| A user created after publishing | Misses it unless the app calls a catch-up at sign-up. | Sees it. | Sees it on first read. |
| Audience changes after publishing | Frozen at publish. | Re-evaluated on every read: joiners see it, leavers lose it. | Frozen at that person's first read after publishing (leavers keep it; joiners who already read miss it). |
| Audience cost | Once per recipient, at publish; the app must enumerate owners (the package does not know the users table). | Every read, and every counts read behind a realtime message (§1.4): one predicate call per distinct live audience. | Only while unmaterialized announcements exist for that person; usually zero. |
| Tenants | One row per (person, tenant): the app enumerates memberships. | A column on the announcement; state per person (D5). | Per (person, tenant) row: read in team A, still unread in team B. |
| Expiry | Rows need deleting at expiry (a scheduler: `retractAll(key)` exists, `:4447`) or a new `expires_at` on the hot table. | A `WHERE`; exact; no scheduler. | Same problem as A for rows already materialized. |
| Edit | `updateAll(key, message)` exists (`:4413-4435`): N writes, N broadcasts. | One row update. | `updateAll` for materialized rows; the rest get the new data. |
| Withdraw | `retractAll(key)`: N deletes, N broadcasts. | One delete (+ states). | Delete + `retractAll(key)`. |
| Per-user delete | Deletes the row; fine. | A `dismissed_at` state. | Needs a tombstone, or the next read materializes it again (a watermark per person in the settings row would do, but makes "joiners" worse). |
| Snooze | Our wake: comes back on top as new (new id). | Comes back in place (no new id possible); `visible` makes listless clients reload. | Our wake. |
| Real time | One `arrived` per recipient, each with its own counts query (`#announce`, `:5047-5087`): 100 000 users means 100 000 count statements at publish. | One id-only message on a shared channel; every open tab fetches it (thundering herd, spread by a random delay). | Same shared message; each tab's fetch materializes. |
| Large audience on SQLite/Postgres/MySQL 8 | 100 000 rows × the item's JSON per announcement; inserts in chunks (`IMPORT_CHUNK = 200`, `:353`) inside a job; long; SQLite holds its single writer for all of it. | O(1) write. Reads: a left join on the state primary key over the few live announcements. | Writes spread over users' first reads; only active users get rows. |
| Pause, hours, preferences | `store()` applies them as for any row: quiet, skipped when switched off (and never back). | Read-time: hidden while the category is off (back when on); `quiet` computed at fetch. | `store()` at materialization: quiet then; switched off then means never. |
| Prune | Our prune keeps unread rows forever (`:4851-4859`). | Prune the announcement (+ states). | Both. |
| Risk to existing invariants | None. | Highest: the 5 150-line manager's one-snapshot counts, `latest`/`visible`, revision. | Low on reads; the materialize step joins `wake` as a write inside reads. |

**What the reference chose:** B.

**Recommendation: B**, for these reasons:
1. The roadmap's promise ("for everyone or an audience, with expiry and per-user state") and its done test ("shows in the center of every user") include users created later and audiences that change; only B gives both without app hooks.
2. Expiry, edit and withdrawal are one write each, with no scheduler. Our package has avoided schedulers on the read side so far (snooze wakes on read, `inbox_manager.ts:2423-2433`).
3. No write amplification: the cost does not grow with the audience, which matters on SQLite.
4. The merge is cheaper for us than for the reference (§1.2, §1.3): one id cursor, forward only, and reusable unqualified SQL fragments.
5. Real time is one message, which the client's realtime adapter can carry on a second channel (it already keeps a map of channels, `OURS/src/client/core/realtime.ts:210-384`).

Its cost is real: every read path learns a second table (a list of the sites is in §5), and the audience predicates run on every read and behind every realtime message. Two mitigations: no announcement query at all while the feature is off (D2); when it is on, one small query for the distinct live audiences first, and nothing more when it returns no row.

**C is the fallback** if the author prefers to leave the read paths alone: it reuses every existing mechanism and costs a step in `#read`, a tombstone, and a different behaviour for audiences, tenants and expiry (the table's third column). **A is not recommended**: it needs the app to enumerate users and to catch up new ones, and it writes and broadcasts per recipient.

The rest of this survey assumes B.

---

## 4. Audience

### 4.1 Kinds

- **Everyone:** no audience. Every notifiable the package resolves sees it.
- **A tenant:** `tenant: '<id>'` on the announcement. Compared with the reading owner's `tenantId` (`OURS/src/inbox/inbox_manager.ts:4661-4671`). Without a tenant, it shows in every tenant and in apps without tenants (the reference's rule, docs `:161`).
- **A role, a plan, a flag:** a named audience with parameters, `audience: ['role', 'admin', 'owner']`.
- **Any predicate:** the same mechanism; the predicate decides.

### 4.2 How an app would express it

In the config, beside the other hooks, with the lazy user import the kit already uses (`KIT/config/inbox.ts:5-9`):

```ts
// config/inbox.ts
announcements: {
  audiences: {
    // (owner, ...params) => boolean. Called with the reading owner
    // ({ type, id, tenantId }) and the parameters the announcement names.
    role: async (owner, ...roles) => {
      const user = await userOf(owner)
      return user !== null && (await user.hasAnyRole(roles))
    },
    admins: async (owner) => (await userOf(owner))?.isAdmin === true,
  },
},
```

```ts
await inbox.announcements.publish(
  new InboxMessage('announcements.maintenance', { day: 'Sunday' })
    .body('announcements.maintenance_body')
    .url('/status'),
  { audience: ['role', 'admin'], expiresAt: DateTime.now().plus({ days: 3 }), tenant: null }
)
```

Why the config and not a runtime `defineAudience()`: the package's hooks already live in `defineConfig` (`localeOf`, `timezoneOf`, `digests.notifiableOf`, `OURS/src/types.ts:220-265,455-470`), names can be checked at boot and typed for `publish()`, and the realtime counts in a job (§1.4) need the same registry without a provider having run app code. A Bouncer check fits inside a predicate (`new Bouncer(user, abilities)` needs no request); `ctx` is not available (§1.4).

Rules taken from the reference (`REF/src/Announcement.php:100-121,351-382`): a predicate must return a boolean (anything else hides the announcement and is logged, never widens it); an unknown audience name at publish throws; an audience removed from the config later hides its announcements; parameters are strings without `,`; names without `:`. One call per distinct live audience string per read, memoized within that read.

### 4.3 Guests

No inbox, no announcements: the shared prop is `null` for a guest (`OURS/src/http/shared_props.ts:144-158`), and the routes answer 401. A banner for visitors is the app's page content, not this feature. The announcement channel must refuse a guest subscription (§1.5).

---

## 5. What our package has, and where announcements must fit

### 5.1 Tables

`inbox_notifications` (`OURS/stubs/make/migration/inbox_notifications.stub:14-70`): string `id` (v7), owner columns bounded to 100 (`:16-23`), `tenant_id NOT NULL DEFAULT ''` for the unique key (`:21-23`), `type`, `category`, `group_key`, `unique_key`, `data` jsonb, `quiet`, `throttled`, `read_at`, `seen_at`, `archived_at`, `result`, `snoozed_until` (TIMESTAMP, snoozes capped at a year, `:36-38`), `collapses_until`, `collapsed`, timestamps; list index `(owner, tenant, archived_at, id)` (`:49-52`). The create stub already makes five tables, and add stubs exist for installed apps (`stubs/make/migration/`).

Proposed for announcements (D2, D5), following §1.3:
- `inbox_announcements`: `id` string(36) primary (v7 minted at publish); `key` string(255) nullable unique (D13); `audience` string(255) nullable, indexed; `tenant_id` string(100) **nullable** (null = every tenant; no unique key involves it, so the `''` trick is not needed); `category` string(255) nullable; `type` string(255) (`'announcement'`); `data` jsonb (the message's `toData()`, untranslated, as rows); `expires_at` DATETIME nullable, indexed (past 2038); `created_at`, `updated_at`.
- `inbox_announcement_states`: `announcement_id` string(36); `notifiable_type` 100; `notifiable_id` 100; `read_at`, `seen_at`, `archived_at`, `snoozed_until`, `dismissed_at`; `state_changed_at` (for the revision; not `updated_at`, §1.3); primary key `(announcement_id, notifiable_type, notifiable_id)`: 236 characters, 944 bytes on utf8mb4, under MySQL's 3 072. Prune deletes states explicitly rather than trusting the cascade (SQLite's pragma, from memory).

### 5.2 Reads: `page()`, counts, the shared prop

- `list()` (`inbox_manager.ts:3959-3989`): filter `all`/`unread`/`snoozed`/`archived`, `tab`, `category`, `id < cursor`, `perPage + 1`. Merge as in §1.2.
- `page()` (`:4700-4797`) reads the marks first (`#read`, `:4750`), the revision (`:4755`), then the rows, so an arrival in between makes the client reload: the merged rows keep that order.
- `#summary` (`:4941-5034`): **one statement** with positional aliases for categories and tabs; `latest` = `MAX(id)` of the visible list; `visible` = its row count; `due` and `wakeAt` from `snoozed_until`. Announcements add a second one-row aggregate over `inbox_announcements LEFT JOIN states` with the same aliases, glued by `UNION ALL` and summed in JS. `latest` = the larger id; `wakeAt` = the earlier time; `due` stays notifications-only (an announcement's snooze needs no wake).
- `InboxCounts` (`OURS/src/wire.ts:187-242`) needs no new field for the basic case; D6 may add the earliest expiry.
- Shared prop (`shared_props.ts:34-80`): `counts()` first, then `latestIds` (top 5 visible ids, `:14,46-49`), then the revision. All three merge.
- `revision()` (`:4807-4824`): one statement over the owner's rows; must also move on an announcement's publish, edit, withdrawal, expiry (the visible count changes) and on a state change.

### 5.3 Writes and actions

`mark`/`snooze`/`unsnooze`/`markAll` select ids then write by id (`#apply`, `:4897-4929`) and announce a `changed` (`#changed`, `:5089-5109`). For announcements: split the ids by table, upsert states, keep the same `InboxChange` (ids are ids). `markAll({ before })` (`:4199-4229`) applies `id <= before` to announcements too. `complete` (`:4230`) and `mute` answer 404 for an announcement (no result, no group). `delete` dismisses for that person. `snooze` keeps the `MAX_SNOOZE_DAYS` rule. Wake (`:2436-2512`) leaves announcements alone.

### 5.4 Categories, preferences, pause, hours, digests, push, mute, throttle

| Rule | Where | For an announcement |
|---|---|---|
| Category switched off for `inbox` | `#skipsAsSwitchedOff` (`:2673-2700`), `#allowsOn` (`:3289-3303`), one read of the owner's preferences (`#storedPreferences`, `:3576`) | Hidden at read while off (owner and tenant, like every preference); shows again when turned back on. Locked categories and announcements without a category always show (D9). |
| Pause, notification hours | `#quietedByDnd` (`:2707-2730`) at store time | Computed when the item is fetched for an arrival: `quiet` on `GET /:id` (the reference's rule, `REF/src/Concerns/ReadsInboxWithSummary.php:59-61`). Still counted. |
| Digests, `unlessReadWithin`, mail | `withInboxRules()` and the held items | Never: an announcement is not sent through Facteur. |
| Push | `#pushAfter` on store | Never (as the reference). |
| Mute, collapse, actors, `key`/`once` per user, throttle, `quiet()` | Message builder, `store()` | Not applicable; the builder methods are refused at publish (D13). |
| Prune | `prune()` keeps unread (`:4851-4859`) | Its own rule (D7). |

### 5.5 Real time today

Per-owner channels `notifications/:type/:id` and `notifications/tenants/:tenant/:type/:id` (`OURS/src/realtime/channels.ts:7-28`), authorized for the owner only (`transmit_broadcaster.ts:79-100`). Messages: `arrived { id, counts, replaces?, quiet? }` and `changed { change, counts }` (`OURS/src/wire.ts:747-749`); the client fetches an arrived item (`fetchToPlace`, `OURS/src/client/core/inbox_store.ts:1584`). `isRealtimeMessage` drops anything without valid `counts` (`OURS/src/client/core/realtime.ts:86-110`), so older clients ignore a new message type: safe to add.

Proposed: `notifications/announcements` (two segments; no clash with the three- and five-segment owner patterns) for announcements without a tenant, and `notifications/tenants/:tenant/announcements` (four segments) for a tenant's; both authorized for any notifiable the request resolves to (the tenant one: in that tenant). Message: `{ event: 'announcement', id, action: 'published' | 'updated' | 'withdrawn' }`, no content, no counts. The client waits a random spread, then `GET /:id` (whose `ItemResponse` already carries `counts`, `inbox_controller.ts:122-134`); 404 means "not for me". `withdrawn` removes the item and refreshes counts. The shared prop names the channels (`announcements: { channels: string[] } | null`).

### 5.6 The client and the React parts

- `InboxItem` (`OURS/src/wire.ts:133-181`) gains `announcement: boolean` and `expiresAt: string | null`, always present (the file's rule for lifecycle fields, `:127-131`); a client tolerates their absence from an older server.
- The store drops an item whose `expiresAt` passed, as the reference does (`REF/js/inbox.ts:868`), and refreshes counts then (D6).
- `arrivalToast` (`OURS/src/client/core/arrival_toasts.ts:66-76`) must return none for an announcement even in mode `all`. Browser alerts go through `onArrival`, so an announcement plays sound and the system notification unless quiet (Stage 5 survey `:55`).
- `NotificationItem`/`item_group`: megaphone icon when the item has none (our icons have only `notification: BELL`, `OURS/src/client/ui/icons.ts:39`), sr-only "Announcement:" prefix, `data-announcement` on the `li` next to `data-read`/`data-archived` (`OURS/src/client/react/item_group.tsx:164-168`), no mute or complete control, "delete" reads as "remove".
- Labels: `inbox_announcement` in `OURS/src/client/ui/translations.ts`.

### 5.7 Testing helpers and commands

`src/testing/main.ts` exports toast, inbox (snooze, mute, preferences, pause), push and digest helpers (`:1-53`), all taking a manager. Commands: `inbox:prune`, `inbox:unsnooze`, `inbox:digests:send`, push commands (`OURS/commands/`). Proposed: `assertAnnouncementVisible(assert, inbox, target, matcher?)` and `assertAnnouncementHidden(...)` (read through the same visibility query), and `inbox:prune` extended (D7). An `inbox:announce` command is D14.

### 5.8 Wire summary

| Piece | Change |
|---|---|
| `InboxItem` | `announcement`, `expiresAt` (always present). `type: 'announcement'`; `group: null`, `muted: false`, `actors: []`, `actorCount: 0`, `total: 1`, `result: null`, `tag: id`. |
| `InboxCounts` | Unchanged shape; values include announcements. Optional earliest expiry (D6). |
| `InboxSharedProp` | `announcements?: { channels: string[] } \| null`. |
| `RealtimeMessage` | Unchanged for owner channels; a separate `AnnouncementMessage` on the shared channels. |
| `InboxChange` | Unchanged; announcement ids appear in `ids`. |

---

## 6. Database concerns (SQLite, Postgres, MySQL 8)

- **One snapshot for counts:** the summary stays one statement with a `UNION ALL` of two one-row aggregates (from memory: one statement reads one snapshot on Postgres and InnoDB; SQLite has one writer). Both branches must have the same column list and types; Postgres types a bare `NULL` in a union from the other branch, but `SUM(CASE …)` on both sides avoids the question.
- **Bindings:** the audience filter is `audience IS NULL OR audience IN (…)`; an empty list must become a false condition (knex's `whereIn([])` does that, from memory).
- **Upserts of state:** `onConflict(pk).merge(columns)`; `read` must keep an earlier `seen_at` (`COALESCE`, as `#apply` does, `:4910-4913`), which on MySQL goes through `ON DUPLICATE KEY UPDATE` (from memory; to test on all three).
- **Times:** `expires_at` and `snoozed_until` in DATETIME, written with `sqlDateTime` and the manager clock (`inbox_query.ts:98-105`), so tests that move the clock move expiry too.
- **Cascade:** do not rely on it on SQLite; prune deletes states first.
- **Id order:** JS string order and SQL order agree for lowercase v7 ids (§1.2 and the note on collations above).
- **Plans:** live announcements are few (prune keeps the table small); the left join hits the state primary key. An `EXPLAIN` on each database with many announcements and states was not done.

---

## 7. Open decisions

Each is phrased as what the library does for an app developer and for an end user, with a recommended default and its cost. ⚠ marks the ones that change what an end user sees or receives.

**D1. ⚠ How an announcement is stored and read.** (a) Merge at read: one row, plus a state row per person only once they act on it (§3 B). (b) One inbox row per recipient at publish (A). (c) A row per person written on their first read after publishing (C). **Recommend (a).** End user: sees every announcement meant for them, including ones published before they signed up; it follows their audience as it changes. Cost: every read path learns a second table; audience predicates run on every read.

**D2. Opt-in.** `announcements: false | { audiences?, broadcast?, … }` in `defineConfig`, off by default; the tables come in the create stub and an add stub, like `inbox_preferences`. **Recommend opt-in.** Cost: an app turns it on and runs a migration; off means zero extra queries.

**D3. ⚠ How an audience is declared and checked.** Named predicates in the config, `(owner, ...params) => boolean | Promise<boolean>`, given the owner reference (not the request, §1.4); strict boolean; an unknown name throws at publish; a removed name, a non-boolean answer or a throw hides the announcement and is logged ("fail closed"). **Recommend.** End user: a broken predicate hides an announcement rather than showing it to the wrong people. Cost: the app loads its user inside the predicate; one call per live audience per read, also behind every realtime message's counts. The opposite of the preferences' "fail open"; the README must say why.

**D4. ⚠ When the audience is checked.** (a) On every read, as the reference: someone who joins sees past announcements; someone who leaves stops seeing them, read or not. (b) Once, at first sight. **Recommend (a)**, which (a) of D1 gives for free.

**D5. ⚠ Tenants and state scope.** An announcement without a tenant shows in every tenant; one with a tenant only in that tenant. The state (read, archived, snoozed, dismissed) is per person, not per tenant: read in one team, read in all. **Recommend.** End user: one announcement is one item to deal with, whichever team they are in. Cost: unlike notifications, mutes and preferences, which are per tenant; documented.

**D6. ⚠ Expiry.** At `expiresAt` it leaves every list (Archived and Snoozed included) and every count; an open list drops it at that time without a request, and the counts carry the earliest expiry so a client refreshes then (as `wakeAt` does for snoozes). **Recommend.** End user: an expired notice vanishes on time, also from the badge. Cost: one more aggregate and one client timer; the reference only drops it from lists on the next update.

**D7. ⚠ Prune.** `inbox:prune` deletes announcements that expired, and those older than `pruneAfterDays`, read or not, with their states (the reference's rule). **Recommend.** End user: an unread announcement with no expiry disappears after 90 days by default, while unread notifications are kept forever. Cost: a different rule from notifications; documented.

**D8. ⚠ What arrives with an announcement.** Counted in unread and unseen; no toast, even with `arrivalToasts: 'all'`; browser alerts (title count, sound, system notification) fire unless the person is paused or outside their hours; never pushed, mailed or digested. **Recommend** (the reference). Cost: an app that wants a push for an important announcement sends a notification instead.

**D9. ⚠ Preferences.** An announcement with a category is hidden while the person has that category off for the inbox, and comes back when they turn it on; a locked category or no category always shows. **Recommend.** Cost: one preferences read per announcement read (already read in the same request for other reasons only sometimes).

**D10. ⚠ What a person can do with an announcement.** Read, unread, seen, archive, unarchive, snooze, select in bulk, "mark all" and delete, all for themselves; delete only removes it from their own center; no complete/result, no mute; a snooze ends **in place** (it cannot come back on top as new like a notification, which takes a new id). **Recommend.** End user: a snoozed announcement reappears where it was, unlike a snoozed notification. Cost: the client reloads through `visible`; the README says the difference.

**D11. ⚠ Editing and withdrawing.** `inbox.announcements.update(idOrKey, message, options?)` changes the text, audience or expiry for everyone and keeps each person's state (read stays read); `withdraw(idOrKey)` removes it for everyone. With broadcasting on, open tabs refetch or drop it. **Recommend keeping state on edit**, no "mark unread again" option in Stage 7. End user: a correction does not bring the notice back as unread. Cost: an important change needs a new announcement.

**D12. ⚠ Real time.** Off by default (`announcements.broadcast: false`): open pages see a new announcement on their next visit or counts read. On: an id-only message on an authorized shared channel (one for everyone, one per tenant), each tab fetching it after a random 0 to 1 s. **Recommend.** Cost: with it on, N open tabs make N requests within a second at publish, each running the audience predicates; the spread may need to grow with the audience (configurable).

**D13. The publishing API.** `inbox.announcements.publish(message: InboxMessage, { audience?, tenant?, expiresAt?, key? })`, reusing our builder (`useTransaction` for a publish inside the app's transaction, broadcast after commit as `#announce` does). Refused at publish: `key()`/`once()` on the message, `group`, `collapse`, `unlessReadWithin`, `push`, `toast`, `quiet`, `mention`, an action with a result, a past `expiresAt`. An optional announcement `key` makes `publish` idempotent (a deploy script run twice) and lets `update`/`withdraw` take the key. **Recommend.** Cost: one more unique index.

**D14. A command.** `node ace inbox:announce <title> [--body] [--url] [--category] [--audience name:p1,p2] [--tenant] [--expires 7d] [--key]`, plus `inbox:announcements:withdraw <id|key>`. **Recommend** (the reference has none). Cost: texts typed on a command line are not translated unless they are keys; documented.

**D15. Test helpers.** `assertAnnouncementVisible`/`assertAnnouncementHidden` for a target (with a matcher on title, category, read state), read through the same visibility query; publishing in tests is the real `publish()`. **Recommend.** Cost: small.

**D16. The wire.** As §5.8; older clients ignore the new message and the new fields. **Recommend.**

**D17. Scheduled start (`startsAt`).** Not in the reference. **Recommend leaving it out of Stage 7**: an app publishes from a job at the time it wants. Cost: no "publish on Monday 9:00" without a scheduler in the app.

**D18. ⚠ Kit scope.** See §8. **Recommend** the command plus translations, no admin page.

---

## 8. Kit adoption (least code)

The kit runs Postgres (`KIT/config/database.ts:10`) and Transmit on Redis (`KIT/config/transmit.ts:2,12`), has no tenants (no `resolveContextUsing` in `KIT/app` or `KIT/start`), and has roles through `@adonis-agora/authz` (`KIT/app/auth/models/user.ts:63-64`).

The least code that meets "shows in the center of every user":
1. The kit's create migration gets the two tables, as in Stages 3 to 6 (the stub's copy, no alter migration).
2. `announcements: {}` in `KIT/config/inbox.ts` (optionally `broadcast: true`, since the kit has Transmit).
3. Two keys in the kit's notification translations (pt and en) for one announcement, e.g. `announcements.welcome` and its body.
4. Publish with the library's command (D14): `node ace inbox:announce announcements.welcome --body announcements.welcome_body --expires 7d`. No kit code. Without D14, a ten-line kit command or seeder calling `inbox.announcements.publish()`.
5. Optional, to try audiences: one `admins` predicate using the authz roles and the existing `userOf` (`KIT/config/inbox.ts:5-9`).

The browser check then covers: two existing users and one invited after publishing see it in the bell and on `/notifications`; reading it for one leaves it unread for the other; the megaphone and "Announcement:" in pt and en; an open tab receives it with broadcasting on, with no toast; expiry removes it. An admin impersonating a user sees that user's state (the resolver decides, as for notifications).

---

## 9. Risks, and what only a browser or a database can settle

1. **Invariants of the read paths (D1).** The counts are one snapshot, `latest`/`visible` drive listless reloads, the revision drives background reloads, and the client has many rules built on them (`inbox_store.ts:1028-1192,3023-3060`). A merge that gets one of them slightly wrong shows as a list that does not reload, a badge off by one, or a reload loop. Mitigation: unit tests per invariant on the three databases; a browser round without realtime (as Stage 3's C7).
2. **Audience cost and failure (D3, D12).** Predicates run on every read, on every realtime counts read, and N times at publish with broadcasting. A slow predicate slows every page. Mitigation: one distinct-audiences query that short-circuits to nothing; memo per read; README warning as the reference's (docs `:87-88`); a test that a throwing predicate hides and logs.
3. **SQL on three databases:** the `UNION ALL` summary, upserts with `COALESCE` on MySQL, DATETIME past 2038, the state primary key size, cascade on SQLite. Only a run on each database settles them (the package's suite already runs on all three).
4. **Thundering herd** on publish with broadcasting: only measurable against a running app with many tabs; at least a test that the spread is applied and a 404 is silent.
5. **Client behaviour** that only a browser shows: no toast but sound and system notification; quiet during a pause; an expired item leaving an open panel on time and the badge following; a snooze ending in place; SSR and hydration of the new icon and label; `data-announcement` styling; RTL; pt-BR.
6. **Prune of unread announcements (D7)** can surprise an app; documented.
7. **Scope:** the roadmap gives 1.5 weeks; the reference's 46 tests plus the read-path changes, the client, the command and the kit look like the upper end of that.

---

## 10. Candidate tasks, in order

0. **Contract and migration.** `announcements` config (audiences, broadcast, spread), boot checks; the two tables in the create stub and an add stub; wire types. *Deliverable:* `defineConfig` and migration tests on three databases.
1. **Publish, update, withdraw.** The API of D13 and D11, validation, `key`, after-commit hooks. *Deliverable:* manager tests.
2. **Visibility.** Audience registry and evaluation (D3, D4), tenant (D5), expiry (D6), preferences (D9), dismissed. *Deliverable:* `assertAnnouncementVisible/Hidden` and their tests.
3. **Reads.** Merged `list()`, `#summary` branch, `revision`, `latestIds`, `page()`, `show`. *Deliverable:* paging, counts, tabs, categories and revision tests, including an announcement between two pages of notifications.
4. **Writes.** State upserts in `mark`, `markAll`, `snooze`, `unsnooze`, batch, seen, delete as dismiss; 404 for complete and mute (D10). *Deliverable:* HTTP tests.
5. **Real time.** Channels, authorization, the message, quiet on fetch (D8, D12). *Deliverable:* broadcaster and authorization tests.
6. **Client.** Store (fields, expiry, the new message, spread, 404), no toast, alerts, React item parts, labels, icon. *Deliverable:* store and component tests, stories.
7. **Prune and commands** (D7, D14). *Deliverable:* command tests.
8. **Documentation.** README section, CHANGELOG, NOTICE credit for the adapted parts.
9. **Kit** (§8), then **browser verification** in a separate worktree (§9 item 5), in pt and en.

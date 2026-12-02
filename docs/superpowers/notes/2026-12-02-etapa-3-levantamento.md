# Stage 3 research: item lifecycle

Date: 2026-12-02. Read-only survey of both repos.

> **Still unverified.** Items marked "verify" were not checked against running code:
> - the `@adonisjs/limiter` container binding name (`limiter.manager`?) and the field names on `LimiterResponse` (`consumed`, `limit`?);
> - whether `uuid` v7 gives a deterministic id for fixed `msecs` and `random` options.
>
> Owner columns (`notifiable_type`, `notifiable_id`, `tenant_id`) are 100 characters wide, as the stub already declares. Every MySQL key-length figure below assumes that.

Path prefixes:
- `REF/` is the inertiaui clone (`.../scratchpad/inertiaui-notifications/repo`).
- `OURS/` is `/home/filipebraida/Work/workspace/adonis-notifications` on branch `feat/kit-adoption`.
- `KIT/` is `/home/filipebraida/Work/workspace/adonisjs-starter-kit/apps/web` on branch `feat/adonis-inertia-notifications`.

Line numbers are for the files as they were on 2026-12-02.

---

## 0. Scope: the gap-map IDs of Stage 3

The gap map's phased roadmap (`OURS/docs/superpowers/notes/2026-12-01-gap-map-inertiaui.md:241`) puts these in Stage 3:

| ID | What | Covered by the six bullets? |
|---|---|---|
| S3 | Snooze, the Snoozed tab, the unsnooze command | yes (snooze) |
| S4 | Mute threads (`inbox_mutes`), which skips every channel | yes (mute) |
| N6 | `mention()` gets through a muted thread | **no**: implied by mute, but not named |
| N5 | Collapse with actors | yes (collapse) |
| N3 | `key` + `once` together, plus resetting archive, snooze and result on replace | yes |
| N8 | `update`/`retract`/`complete`/`revertResult` by key **for every recipient** | **no** |
| N9 | Import of old notifications | yes |
| N12 | Per-category throttle | yes |
| S6 | `/batch` with snooze and unsnooze | **no**: needed for the done-when, since the selection bar offers snooze |
| S7 | `actions` config gains `snooze` and `mute` (`selectable` already exists) | **no**: needed, since the buttons only render when allowed |

Also touched, though no single ID owns them:
- C1: the `unsnooze` ace command.
- N10: shared-prop fields for each new feature.
- X1: test helpers that assert snoozed and muted state.
- The roadmap row for Stage 3 (`OURS/docs/superpowers/roteiro.md:29`) lists none of N6, N8, S6 or S7. The plan should add them explicitly. N8 is the only one that could slip to a later stage without hurting the done-when.

---

## 1. Cross-cutting finding: our list is ordered by `id`, not `created_at`

This decides how "comes back as new" (snooze), "moves to top" (collapse) and "key replace moves to top" can work.

**The reference** orders by `created_at`. It bumps a row by setting `created_at = now` (`REF/src/Models/InboxNotification.php:314-319` for unsnooze, `:365` for collapse, `:399` for a key replace), and the id stays stable.

**Ours** orders by the UUIDv7 `id`, and the cursor is the last id:
- server: `OURS/src/inbox/inbox_manager.ts:364-370` and `:427` (`before`), and the `id` in the list index (`stubs/make/migration/inbox_notifications.stub:40-43`);
- client: `newestId` (`src/client/core/inbox_store.ts:532-535`), `withinLoaded` (`:1294-1298`), `restoreItem` (`src/client/core/inbox_reducers.ts:214-216`), the `before` of mark-all (`inbox_store.ts:1617-1665`), and `latestIds` (`src/http/shared_props.ts:39-44`).

Today a `key()` re-send keeps its id, so it **stays in its old place**. The manager says so (`inbox_manager.ts:213-218`), and the client says such an item "stays out" when it is older than the loaded pages (`inbox_store.ts:1300-1305`).

**Option A, recommended: re-key on bump.** A bumped row gets a fresh `v7()` id in the same `UPDATE`.
- Every "id order = arrival order" invariant of the server and of the 2,222-line store stays true.
- The arrival message gains `replaces?: string` (the old id). The client tombstones the old id and places the new one on top. The counts are absolute and stamped, so nothing is counted twice; the reference needs `counts` on a collapse broadcast for exactly this reason (`REF/src/Concerns/RecordsNotifications.php:430-434`), and our counts are always absolute.
- Updating a primary key is fine on SQLite, Postgres and MySQL 8, and no other table points to `inbox_notifications.id`.
- Costs:
  - An old id goes stale: an action in flight on it answers 404, which the client already treats as "gone".
  - A `/:id/open` link to an old id should redirect to the list instead of 404ing. This matters for Stage 5 push.
  - Keep the last ~20 previous ids in `collapsed.ids`, so Stage 5 can resolve old links if needed.

**Option B: a separate sort column** (`position`, v7, used for order and cursor). The id stays stable, but every client comparison above has to move to the new field, the wire gains a field, and the list index plus a backfill migration change. That is riskier right after Stage 2 stabilized the store.

**Design decision:** use Option A for all three bumps (key replace, collapse, unsnooze-as-new). `inbox.update(key)` stays in place: it is an edit, not a new notification, as the reference's `Inbox::update` is (`REF/src/Concerns/ChangesNotifications.php:118-131`).

---

## 2. Snooze (S3, S6, part of S7, part of C1)

### A. Reference

**Data model**
- `snoozed_until datetime null` with an index on it alone, for the command's sweep across all users (`REF/database/migrations/create_inbox_notifications_table.php:46-47`).
- No snooze-specific counts column.

**Scopes** (`REF/src/Models/InboxNotification.php`)
- `active` = not archived AND (`snoozed_until` null OR `<= now`) (`:136-140`). Every inbox list, count and bulk read uses it. A snooze that has ended therefore shows again without any job, **in its old place with its old read state** (documented in `REF/docs/notification-center/component.md:263-270`).
- `snoozed` = not archived AND `snoozed_until > now` (`:189-192`). An archived item that is also snoozed shows only in Archived.
- `dueToUnsnooze` = not archived, `snoozed_until` not null and `<= now` (`:202-205`). It leaves archived items alone.

**Writes**
- `snooze(until)` stores `until` in the app timezone (`:274-277`).
- `unsnooze()` only writes when the item is snoozed (`:282-287`).
- `unsnoozeAsNew()` (`:296-323`):
  - locks the row and re-reads it with `dueToUnsnooze` and the **same** `snoozed_until`, so it does nothing when the item was snoozed again, archived, or already brought back by an overlapping run;
  - then sets `created_at = snoozed_until`, `snoozed_until = null`, `read_at = null` and `seen_at = null`.
- `Inbox::unsnoozeDue()` (`REF/src/Concerns/ChangesNotifications.php:39-58`) runs `dueToUnsnooze()->lazyById(200)`. For each row brought back, `broadcastUnsnoozed` (`:63-80`) sends an `InboxChanged` item change **with the full item**, so open pages place it at the top.
- The command `inertia-notifications:unsnooze` (`REF/src/Console/UnsnoozeCommand.php:34-41`) must be scheduled `everyMinute` by the app (`component.md:265-268`). The package never schedules it itself.

**HTTP**
- `POST {id}/snooze` and `{id}/unsnooze` (`REF/src/NotificationsServiceProvider.php:225-226`).
- They answer 404 unless `actions` includes `snooze` (`REF/src/Http/Controllers/InboxController.php:52`, `:197-217`).
- The validator requires `until` to be a date `after:now` (`REF/src/Http/Requests/SnoozeNotificationRequest.php`).
- Batch accepts `snooze` (which needs `until`, same rule) and `unsnooze` (`REF/src/Http/Requests/BatchNotificationsRequest.php:34`, `REF/src/Concerns/RunsBatchActions.php:37,68,135`).
- The change event carries `action: 'snooze', ids, until` (`REF/src/Events/InboxChanged.php:55`, `REF/src/Concerns/BroadcastsInboxChanges.php:128-142`).

**Counts and lists**
- Counts use `active()` (`REF/src/Concerns/SummarizesInbox.php:127`), so snoozed items count neither as unread nor unseen.
- "Mark all read" also uses `active()` (`REF/src/Concerns/UpdatesNotificationsInBulk.php:59`), so snoozed items stay unread.
- The `snoozed` filter exists only while snoozing is offered (`REF/src/Concerns/FiltersInbox.php:87`, `:216-222`).
- Snoozed and archived lists fall back to "all" when the action is off (`REF/docs/notification-center/notifications-page.md:23`).

**Config**
- `inbox.actions` defaults to `['snooze','archive','mute']` (`REF/config/inertia-notifications.php:53`, `REF/src/Inbox.php:62,108`).
- With snooze off, snoozed items still come back at their time (`component.md:249`).

**Client store** (`REF/js/inbox.ts`)
- Types:
  - the filter includes `'snoozed'` (`:8`);
  - batch actions include snooze and unsnooze (`:25`);
  - the `items` change kind may carry `until` (`:75`, parsed at `:579-585`).
- `isSnoozed(item, now)` compares with the client clock (`:344`).
- Transitions: snoozing an item sets `snoozedUntil` (`:680-685`), and a snoozed item is left alone by bulk reads (`:651`).
- `inInbox` = not archived and not snoozed (`:988`), which drives counts and lists.
- Filtering: a snoozed item belongs only in the `snoozed` list (`:876-884`).
- "Newer copy" is decided by `createdAt`, so an item that came back replaces its old copy (`:360-370`).
- The store has no timer for the end of a snooze. Components get a `now` prop and `isSnoozed(item, now)` decides what shows (`REF/react/src/NotificationItem.tsx:31,74`).

**Client UI**
- `snoozeOptions(labels, now)` (`REF/js/inbox.ts:1883-1904`):
  - "Later today" is +3 h, offered only if that is still today;
  - "Tomorrow" is 09:00;
  - "Next week" is the next Monday at 09:00, left out when Monday is tomorrow.
- `snoozeTime` shows "9:00 AM", or "Mon 9:00 AM" when the time is not today (`:1907-1912`).
- `NotificationItem` (`REF/react/src/NotificationItem.tsx`):
  - the snooze button (key H, `aria-expanded`) toggles an inline option group that takes focus (`:96-106`, `:246-264`, `:283-297`);
  - in the Snoozed tab the same button unsnoozes;
  - a "Snoozed until :time" line replaces the relative time (`:178-186`);
  - there is no snooze button on archived items (`:283`).
- `SelectionBar` offers snooze, or unsnooze in the Snoozed tab, with the options shown below the bar (`REF/react/src/SelectionBar.tsx:57-64`, `REF/js/notificationCenter.ts:244`).
- The Snoozed tab sits third in `INBOX_FILTERS` (`REF/js/notificationCenter.ts:25`).
- A custom option list can be passed with the `snooze` prop (`REF/js/notificationCenter.ts:268`, `REF/react/src/NotificationCenter.tsx:78`, `REF/react/src/NotificationList.tsx:73`).
- Labels live in `REF/js/translations.ts:46,55-56,67-68,74-78,92`.

**Edge cases the reference pins down**
- An archived item that is snoozed stays archived, also when its time comes.
- A row is brought back only once, even when two runs of the command overlap.
- A row that was snoozed again or archived after the sweep read it is left alone.
- `until` after 2038 works (`REF/tests/InboxTest.php:947`).
- The app timezone may differ from UTC (`:958`).

**Tests**
- `REF/tests/InboxTest.php:909` (past time refused), `:917` (out of inbox and counts, back in its old place at the time), `:947`, `:958`, `:978`, `:1099` (lists off when the action is off), `:1160`, `:1186` (batch), `:1494`, `:1527`, `:1551`, `:1572`, `:1587` (command).
- `REF/tests/InboxContextTest.php:250,281,299`.
- `REF/js/inbox.test.ts:869,1047,1079,1086,1109,1402,1440`.
- `REF/js/notificationCenter.test.ts:100,110`.
- `REF/js/notificationCenterSlots.test.ts:187` (the `now` clock).
- `REF/js/hydration.test.ts:155`.
- `REF/js/translations.test.ts:83`.
- `REF/js/toast.test.ts:379` (an unsnoozed item toasts like an arrival).

### B. What we have

**Server**
- The column `snoozed_until` is already in the stub, unused (`OURS/stubs/make/migration/inbox_notifications.stub:30-31`), and the model maps it (`src/inbox/models/inbox_notification.ts:141-142`). There is no index on it.
- Filters:
  - `ScopeFilter`/`INBOX_FILTERS` are `all|unread|archived` (`src/inbox_scope.ts:259,280`);
  - the `filter` enum of `listValidator` is the same (`src/http/validators.ts:384`);
  - `ListOptions`/`InboxFilter` in the manager are the same (`src/inbox/inbox_manager.ts:43-52`);
  - so is `NotificationListPageProps.filter` (`src/wire.ts:323`).
- `defineConfig` already reserves the tab name `snoozed` (`src/define_config.ts:17-18`).
- `list()` filters only on `archived_at` (`inbox_manager.ts:356-361`). So do counts (`:798-810`), `markAll` (`:426`) and `latestIds` (`src/http/shared_props.ts:39-44`).
- `MarkAction` and `#pending`/`#apply` (`inbox_manager.ts:41`, `:729-779`) have no snooze, and `#apply` has no way to receive the `until` value.
- `BATCH_ACTIONS = read|unread|archive|unarchive|delete` (`src/http/validators.ts:350`).
- `#ensureEnabled` (`src/http/inbox_controller.ts:324-335`) and `config.actions = {unread, archive, delete, complete}` (`src/define_config.ts:160-165`, `src/types.ts:55`) have no snooze.
- `allowedActions()` (`src/http/shared_props.ts:18-28`).
- There is no snooze route (`src/http/routes.ts:70-86`).
- Counts: one statement with `SUM(CASE …)` for unread, unseen, each category and each tab, over the owner's non-archived rows, stamped `at` (`inbox_manager.ts:781-826`).

**Wire**
- `InboxItem` has no `snoozedUntil` (`src/wire.ts:124-149`).
- `InboxChange.action` has no snooze (`:200-212`).

**Client**
- `InboxFilter` is `all|unread|archived` (`src/client/core/inbox_reducers.ts:3`).
- `transitionItem` has no snooze (`:13-35`). Neither do `belongsTo` and `entersView` (`:53-55`, `:88-93`), nor `InboxBatchAction` (`src/client/core/inbox_store.ts:193`).
- The realtime validator `isRealtimeMessage` only accepts actions in `CHANGE_ACTIONS` (`src/client/core/realtime.ts:91-99`). A new action is dropped until it is added there.
- Keyboard: `SHORTCUTS.h = 'snooze'` is already mapped (`src/client/ui/notification_center.ts:96-106`), with no handler.
- The builtin tabs add `archived` only when allowed (`src/client/ui/inbox_header.ts:129`).
- Controls:
  - `ItemControl` is `read|unread|archive|unarchive|delete` (`src/client/ui/inbox_item.ts:22`);
  - `itemControls` (`:38`), `batchControls` (`:259`);
  - the item renders read, archive and delete only (`src/client/react/notification_item.tsx:352-357`).
- The panel already has a minute clock, `useMinuteClock(open)` (`src/client/react/notification_center.tsx:248`), and `NotificationItem` takes `now` (`notification_item.tsx:46-48`).

### C. What is missing

**Schema** (stub, plus an alter migration for existing apps, see §8)
- Index `inbox_notifications_snoozed` on `(notifiable_type, notifiable_id, tenant_id, snoozed_until)`. It serves the Snoozed tab and the per-owner wake check. Key length on MySQL: 300 characters × 4 bytes + 5 = 1,205 bytes, fine.
- An optional global index on `snoozed_until`, only if the ace sweep ships.
- Partial indexes (`WHERE snoozed_until IS NOT NULL`) exist on Postgres and SQLite but not on MySQL. Use plain indexes.
- **MySQL trap:** the stub uses `table.timestamp`, which is a MySQL `TIMESTAMP` capped at 2038-01-19. The reference's "after 2038" test would fail there.
  - Recommendation: cap `until` in the validator (for example at most 366 days ahead) rather than change column types.
  - The UI offers at most next week.

**Server API** (`InboxManager`)
- `snooze(target, ids, until, exceptUid?)` and `unsnooze(target, ids, exceptUid?)`. Do it either by widening `mark()` with an options bag `{ until }`, or with a dedicated method. `#apply` needs the value.
- `#pending` rules:
  - snooze → not archived;
  - unsnooze → `snoozed_until` not null.
- An "active" helper, `(snoozed_until IS NULL OR snoozed_until <= ?)`, with the `sqlDateTime` stamp (`src/inbox/inbox_query.ts:36-43`). Use it in:
  - `list` for `all`, `unread` and tabs (`inbox_manager.ts:356-363`);
  - `markAll` (`:426`);
  - `#counts` (`:798-810`);
  - shared-prop `latestIds`.
- The `snoozed` filter: not archived AND `snoozed_until > now`.
- **Waking up as new (no scheduler needed).** Recommended design:
  1. `#counts` gains two more aggregates in the same statement:
     - `due` = `SUM(CASE WHEN snoozed_until IS NOT NULL AND snoozed_until <= ? THEN 1 ELSE 0 END)`;
     - `wake` = `MIN(CASE WHEN snoozed_until > ? THEN snoozed_until END)`.
     The statement's `whereNull('archived_at')` already leaves archived items out, as the reference's `dueToUnsnooze` does.
  2. A new `wake(target)` runs only when `due > 0`. It applies the reference's `unsnoozeAsNew` rule as one transaction per row (lock the row, recheck it is still due with the same `snoozed_until`), then:
     - **re-keys** the row (new v7 id, see §1);
     - sets `created_at = now` (not `snoozed_until`: the id is the order, and a v7 id for a past instant would sort below newer items);
     - clears `read_at`, `seen_at` and `snoozed_until`.
     It then announces `arrived { id: new, replaces: old }`.
  3. Call `wake` from the reading entry points before reading: controller `index`, `counts` and `show`, `inbox.page()`, and the shared prop. The common path costs no extra query, because `due` comes from the counts statement that already runs.
  4. Optional ace command `inbox:unsnooze` that sweeps every owner by `snoozed_until`, for apps that want open tabs updated without a request. It is not needed for the done-when.

**Routes**
- `POST /:id/snooze` with body `{ until }`, and `POST /:id/unsnooze`.
- `/batch` gains `snooze`, which requires `until`, and `unsnooze`.
- All of them answer 404 when `actions.snooze` is false.
- Validator: `until` is an ISO date, after now (allow ~1 minute of skew), at most 366 days ahead.

**Config**
- `actions.snooze` (default `true`, as in the reference).
- `allowedActions` adds `snooze` and `unsnooze`.

**Wire** (`src/wire.ts`)
- `InboxItem.snoozedUntil: string | null`.
- `InboxChange.action` gains `'snooze' | 'unsnooze'`, plus `until?: string`.
- `ScopeFilter` and `NotificationListPageProps.filter` gain `'snoozed'`.
- `InboxCounts.wakeAt?: string`, the earliest future `snoozed_until`, sent only when one exists. It travels with every response, realtime message and tab, so the client can set one timer without having the snoozed rows loaded.
- `RealtimeMessage.arrived` gains `replaces?: string`.

**Client store** (`inbox_store.ts`, `inbox_reducers.ts`)
- `api.snooze(id, until)` and `api.unsnooze(id)` with optimistic deltas: snoozing an unread active item is unread −1, and unseen −1 when it was not seen.
- `batch('snooze', ids, until)`.
- `belongsTo`/`entersView`/`staysInView` with a `snoozed` filter, using `isSnoozed(item, now)`.
- `transitionItem` 'snooze'/'unsnooze'.
- Handling of `replaces`: tombstone the old id, place the new one.
- A wake timer: at `min(counts.wakeAt, earliest snoozedUntil loaded)`, clamped to about 24.8 days (the `setTimeout` limit; the reference notes it at `REF/js/inbox.ts:623`), call `refresh()`.
- `realtime.ts:91-99` and `cross_tab.ts` must accept the new actions and fields.

**UI** (`src/client/ui`, `src/client/react`)
- Port `snoozeOptions`/`snoozeTime` (`REF/js/inbox.ts:1883-1912`) into `inbox_item.ts`, with our `{name}` placeholders.
- `ItemControl` gains `snooze|unsnooze`. `itemControls` hides snooze on archived items.
- The `h` shortcut gets its handler.
- `inboxTabs` adds `snoozed` when it is allowed (`inbox_header.ts:129`), with the empty text `inbox_empty_snoozed`.
- `NotificationItem`: the snooze button plus the inline options group (the focus rules of `REF NotificationItem.tsx:96-106`), and the "Snoozed until" line.
- `SelectionBar`: snooze or unsnooze, with options below the bar.
- A `snooze?: (now: Date) => SnoozeOption[]` prop on `NotificationCenter`, `NotificationList` and `SelectionBar`.
- `NotificationList` needs a minute clock too, if it has none (it uses `now` for `isSnoozed`).
- Icons `snooze` and `unsnooze` (`src/client/ui/icons.ts`).
- Translations:
  - `inbox_snoozed`, `inbox_snooze`, `inbox_unsnooze`;
  - `inbox_snooze_selected`, `inbox_unsnooze_selected`;
  - `inbox_snooze_until`, `inbox_snoozed_until` (`'Snoozed until {time}'`);
  - `inbox_snooze_later_today`, `inbox_snooze_tomorrow`, `inbox_snooze_next_week`;
  - `inbox_empty_snoozed`.

### D. Risks and decisions

1. **Wake without a scheduler.**
   - Laravel relies on `Schedule::everyMinute`, which AdonisJS lacks.
   - Recommendation: the lazy wake on read plus the client timer. Optionally an ace command for cron, or a durable workflow (the kit has `@adonis-agora/durable`).
   - Consequence: an item comes back "as new" at the next request of that user, and an open tab issues that request through the timer.
   - Without a tab open, nothing happens until the next visit. That is the same as the reference without the command.
2. **A write during GET and the shared prop.** The `wake` UPDATE runs inside page loads.
   - It is guarded by `due > 0`, so it is rare.
   - It must not run inside a caller's transaction. The shared prop uses `db.connection()`.
   - Two concurrent page loads both see `due`; the row lock and the recheck of the same `snoozed_until` make the second a no-op.
3. **SQLite has no `FOR UPDATE`.** Knex ignores `forUpdate()` on sqlite3 and prints a warning.
   - Guard it with `client.dialect.name`.
   - Writes on SQLite are serialized anyway.
4. **Parsing `MIN(snoozed_until)` is dialect-dependent.**
   - Postgres returns a `Date` or a string with an offset.
   - SQLite and MySQL return `yyyy-MM-dd HH:mm:ss` in the **server's local time**, because `sqlDateTime` writes local time on those dialects (`inbox_query.ts:36-43`).
   - Parse it by the same convention, and add a test per dialect.
5. **Client clock skew** for `isSnoozed`. The server is authoritative, and the client timer only triggers a refresh, so skew delays the wake by at most the skew.
6. **Snooze on an unloaded or old item, or a click on a stale id after a wake**: 404 → the item is gone. Acceptable.

---

## 3. Mute a thread (S4, N6, part of S7)

### A. Reference

**Data model**
- Table `inbox_mutes`: id, morphs `notifiable`, `group_key`, timestamps.
- Unique key on `(notifiable_type, notifiable_id, group_key)` (`REF/database/migrations/create_inbox_notifications_table.php:78-88`).
- The table name comes from the config (`REF/config/inertia-notifications.php:69`).
- No tenant or context column: a mute is global for the user.

**API**
- `Inbox::mute(notifiable, group)` uses `createOrFirst`, so muting twice is idempotent. `unmute` deletes, and `isMuted` checks existence (`REF/src/Concerns/MutesThreads.php:20-45`).
- `InboxMute::isThreadMuted` returns false for a null group (`REF/src/Models/InboxMute.php:53-62`).

**Enforcement.** `ApplyDeliveryRules` listens to Laravel's `NotificationSending` and returns `false`, which skips **every channel** (`REF/src/Listeners/ApplyDeliveryRules.php:29-39`). `threadIsMuted` (`:107-120`) skips only when all of these hold:
- the message has a group;
- it is not a `mention()` (`REF/src/InboxMessage.php:348-353`);
- `mute` is in `actions`;
- the category is not `locked`.

Muting covers only `notify()`, not a direct `Inbox::record` (`component.md:302`).

**Existing items stay.** Muting hides nothing that the user already has (`MutesThreads.php:183`, `REF/tests/MuteTest.php:56`).

**Serialized field**
- `muted` = `Inbox::allows('mute') && isMuted` (`REF/src/Models/InboxNotification.php:629-630`).
- Lists preload it with one query over the page's group keys (`REF/src/Concerns/PaginatesInbox.php:59-100`).
- With mute off, threads show as unmuted, but the rows are kept (`component.md:251`).

**HTTP**
- `POST {id}/mute` and `{id}/unmute` (`REF/src/NotificationsServiceProvider.php:229-230`). They answer 404 when the action is off (`InboxController.php:53`).
- They need an item with a group key: `findGroupedNotification`, which is a 404 otherwise (`InboxController.php:235-254`, `:377`).
- Response and broadcast change: `{ kind: 'mute', group, muted }` (`REF/src/Events/InboxChanged.php:60-62`). Counts do not change.
- Batch has no mute.

**Client**
- `item.muted` is parsed (`REF/js/inbox.ts:118-119,442`), and so is the `mute` change (`:564-565`).
- `changeThread` applies optimistically to every item of the group, with no count delta (`:1250-1252`).
- A per-group map with revisions, so an older copy fetched later does not undo the mute (`:783-845`, `:1053-1057`). Changes from another session or context apply too.
- UI: a mute/unmute button only when `item.group !== null` and the action is allowed, plus a "Thread muted" note (`REF/react/src/NotificationItem.tsx:188-193`, `:299-310`).
- Labels: `inbox_mute`, `inbox_unmute`, `inbox_muted` (`REF/js/translations.ts:57-59`).
- `useNotifications` exposes `mute(item)` and `unmute(item)` (`component.md:312`).

**Tests**
- `REF/tests/MuteTest.php:23,42,56,64,75,84,119,139,162,170,178,189,216`.
- `REF/js/mute.test.ts:66,73,91,102,119,128`.

### B. What we have

- `group_key` is stored (`stub:22`, `model:111-112`) and serialized as `group` (`src/inbox/serializer.ts:233`).
- There is no mutes table, no mention, and no route.
- **Facteur hooks**:
  - channels run in parallel (`Promise.all` in `node_modules/@facteurjs/core/dist/notifications/notification_sender.mjs:278-296`);
  - each notification instance has `shouldSend()` and `beforeSend()`, with `this.notifiable`, `this.params` and `this.tenantId` (`dist/types/notifications.d.mts:13-32`, called in `dist/facteur.mjs:57-60`), so `shouldSend() === false` skips the whole send;
  - `deliverBy.<channel>.if({ to, params })` can skip one channel (`dist/notifications/channel_resolver.mjs:39-50`);
  - `static options.critical` bypasses stored preferences (`:57`).
- `InboxMessage.from(notification)` already reads `ctor.options` (`src/inbox/inbox_message.ts:140-146`), so it can also pick up `critical`.
- The realtime `changed` message requires `change.ids` to be a string array (`src/client/core/realtime.ts:95-98`).
- The manager's `#changed` returns early when `ids.length === 0` (`inbox_manager.ts:873`).

### C. What is missing

**Schema.** Table `inbox_mutes`:
- `id` increments;
- `notifiable_type` varchar 100, `notifiable_id` varchar 100;
- `tenant_id` varchar 100, not null, default `''` (same trick as the stub's lines 17-19);
- `group_key` varchar 255;
- `created_at`;
- unique `inbox_mutes_unique` on `(notifiable_type, notifiable_id, tenant_id, group_key)`. On MySQL that is (100+100+100+255) × 4 = 2,220 bytes, under 3,072.

Also a config `mutesTable` (default `inbox_mutes`). Mutes are per tenant because every other read is; see D.

**Message API**
- `InboxMessage.mention(flag = true)` and `isMention()`.
- `from()` also records `critical` (`getCritical()`), for "locked" categories until Stage 4 brings real locked categories.

**Manager**
- `mute(target, group)`: insert, ignoring a conflict.
- `unmute(target, group)` and `isMuted(target, group)`.
- `mutedGroups(target, groups[])`: one `whereIn` query.
- `store()` checks the mute first: when group ≠ null, not a mention, not critical, and `actions.mute`, it skips and returns `null`, as a repeated `once()` does.
- Broadcast `changed { action: 'mute' | 'unmute', ids: [], group }`. Relax the guard at `inbox_manager.ts:873` for group changes.

**All channels (the reference's semantics).** Ship a helper, because Facteur has no global interceptor:
- a mixin or function for Facteur `Notification` classes, e.g. `withInboxRules()`, that overrides `shouldSend()`;
- it builds `this.asInboxMessage()` when present and checks the mute (and the `once` key, §5) for `this.notifiable` and `this.tenantId`;
- the manager comes from the container.
- Without the mixin, only the inbox channel skips. Document this.

**Serializer.** `serializeItem(row, translator, tabs, extras?: { muted?: boolean })` (`src/inbox/serializer.ts:207-251`) emits `muted`. `list`, `page`, `show` and arrival fetches compute it with `mutedGroups`, one query per page.

**Routes**
- `POST /:id/mute` and `/:id/unmute`.
- They answer 404 unless `actions.mute`, and 422 (or 404, as the reference does) when the item has no group.
- The response's `ChangeResponse.change = { action: 'mute', ids: [], group }`.

**Config**
- `actions.mute` (default `true`).
- `allowedActions` adds `mute` and `unmute`.

**Wire**
- `InboxItem.muted: boolean`.
- `InboxChange.group?: string`.
- Actions `'mute' | 'unmute'`.

**Client**
- `api.mute(item)` and `api.unmute(item)`: optimistic over every loaded item with that group in every view, rolled back on failure.
- A per-group revision map, as in the reference (`REF/js/inbox.ts:783-845`), so a stale fetch cannot undo the mute.
- Accept the change in `realtime.ts` and `cross_tab.ts`.

**UI**
- `ItemControl` `mute|unmute`, shown only when `item.group !== null` and allowed.
- `NotificationItem`: the button plus the "Thread muted" line.
- Icons `mute` and `unmute`.
- Labels `inbox_mute`, `inbox_unmute`, `inbox_muted`.
- Mute is not a batch action.

### D. Risks and decisions

1. **No Facteur-wide skip.** Recommend both:
   - the inbox channel always checks: cheap, indexed, and only when a group is set;
   - an opt-in `shouldSend` mixin for "every channel".
   - The gap map's other idea, a `deliverBy.*.if` helper, only sees `{to, params}` and not the message, so it would need the group passed in again. The `shouldSend` route is better.
   - `shouldSend` runs before channel resolution, so a muted send is skipped for mail too.
2. **Tenant scope.** The reference's mutes are global per user. With ours scoped to the tenant (the `''` trick), muting `discussion:3` in tenant A does not mute it in tenant B.
   - Recommendation: per tenant, consistent with every other read.
   - Open question for the author.
3. **Calling `asInboxMessage()` twice** (once in `shouldSend`, once in the channel) assumes it has no side effects. Document it, and cache the message on the instance in the mixin.
4. **Locked categories** do not exist until Stage 4. Use `critical` as the bypass now, and map locked → `critical` in Stage 4, as the gap map already plans (`gap-map:60`).

---

## 4. Collapse with actors (N5)

### A. Reference

**Builder**
- `collapse(minutes = 60)` (`REF/src/InboxMessage.php:335-340`).
- It needs `group()`. It cannot be combined with `key()` or `once()`: `guardCollapse` throws a `LogicException` (`REF/src/Concerns/CollapsesNotifications.php:81-98`).
- `actor(model, name, avatar)` (`InboxMessage.php:262-269`).
- `getActorKey()` is the xxh64 of `morphClass|key`, or of `name|<name>` (`:533-541`).
- `getActorDetails()` returns `{name?, avatar?}` (`:547-553`).

**Data model**
- `collapses_until datetime` and `collapsed json` (`migration:50-54`).
- Index `(notifiable_type, notifiable_id, group_key, collapses_until)` (`:72-75`).

**Record path** (`REF/src/Concerns/RecordsNotifications.php`)
- `record` (`:78-124`): for a collapsing message, `collapse()` is tried first. When no row is open, the new row opens the window through `fillNewRow`: `collapsed = {ids:[id], actors:[…], actor_keys:[…]}` and `collapses_until = now + minutes` (`:165-172`).
- `collapsibleRows` (`CollapsesNotifications.php:63-74`): the same owner, `active()` (not archived and not snoozed), the same `group_key`, `collapses_until > now`, the same context; the newest window first.
- `collapse()` locks that row in a transaction (`:23-56`):
  - skips when the notification id is already in `collapsed.ids` (dedupe for retried jobs and for the other channels of the same notification);
  - else runs `fillCollapsed` plus the delivery flags (throttle counted per collapsed delivery, `quiet`).
- `fillCollapsed` (`REF/src/Models/InboxNotification.php:343-370`):
  - takes the new message's type, category and data;
  - moves the actor to the front without duplicates;
  - keeps `actors` capped at `MAX_ACTORS = 5` (`:52`), each `{key, name?, avatar?}`;
  - keeps `actor_keys` uncapped, which is the source of `actorCount`;
  - appends `ids`;
  - resets `result`, `read_at` and `seen_at`, and sets `created_at = now`, so the row moves to the top as unread and unseen.
- Retry dedupe across many newer rows: `findStored` with `whereJsonContains('collapsed->ids', id)` (`RecordsNotifications.php:328-338`).

**Serialization** (`InboxNotification.php`)
- `actors` = the newest actors without keys (`:787-794`).
- `actorCount` = `count(actor_keys)`, or 1/0 for a plain item (`:654-661`).
- `total` = `count(ids)`, or 1 (`:642-649`).
- Wire fields `actor`, `actors`, `actorCount`, `total` (`:616-619`).

**`:actors` in the title**
- `translatedTitle` injects `actors` into the title replacements (`:695-703`).
- `actorsText` (`:710-727`) gives "Sophie", "Sophie and Maria", or "Sophie and N others" (N = actorCount − 1), through the translatable strings `:name and :other` and `:name and :count others`.
- The same text appears in toasts, pushes and digests (`REF/docs/notification-center/sending-notifications.md:234-248`).

**Realtime and counts**
- A collapse broadcasts the arrival **with counts**, so the client counts the row once (`RecordsNotifications.php:430-434`).
- The client keeps the newest copy by `createdAt` and then `total` (`REF/js/inbox.ts:360-370`), and reads the counts from the message.

**Client**
- `stackedActors` returns the 3 newest (`REF/js/inbox.ts:2184`).
- `actorsText(labels, item)` returns `undefined` for fewer than 2 actors (`:2190-2202`).
- `NotificationItem` shows the stacked avatars plus the text (`REF/react/src/NotificationItem.tsx:166-176`).
- Labels `inbox_actors_and_other` and `inbox_actors_and_others` (`REF/js/translations.ts:87-88`).
- Grouping in the client (G1, "Show N more") is separate and already done in our Stage 2 (`src/client/react/item_group.tsx`).

**Edges**
- No collapse into an archived or snoozed row, or across contexts.
- After the window, a new row.
- Each collapsed delivery still sends its other channels.
- Import never collapses.
- An actor that is not a model is keyed by name.

**Tests**
- `REF/tests/CollapseTest.php:28,50,65,82,105,123,138,166,176,195,206,220,232,257,273,282,295,316,363,396,400,409,418,427,437`.
- `REF/js/collapse.test.ts:58,64,71,82,88,101,111,121`.

### B. What we have

- Reserved columns `collapses_until` and `collapsed` (`stub:32-33`, `model:144-151`). `collapsed` is typed `unknown`.
- `InboxMessage.actor()` stores `{name, avatar}` only, with **no identity** (`src/inbox/inbox_message.ts:7-8`, `:87-91`). An object with `toInboxActor()` is accepted.
- `group()` exists.
- `InboxData.actor` is in the wire (`src/wire.ts:108`), and `InboxItem.actor` too (`:135`).
- Server translation: ICU through `translate(text, values, translator)`, with the `{name}` syntax (`src/i18n.ts:46-60`).
- Arrival: `#announce` always sends fresh absolute counts (`inbox_manager.ts:839-866`), so a collapse cannot be counted twice on the client.
- No collapse index.

### C. What is missing

**Message API**
- `collapse(minutes = 60)` and `getCollapseMinutes()`.
- `actor({ name, avatar?, key? })`, plus `toInboxActor()` returning `key`. The key falls back to `name:<name>`.
- `store()` throws `E_INBOX_INVALID_MESSAGE` (new) when collapsing without a group, or together with `key` or `once`.

**Schema**
- Index `inbox_notifications_collapse` on `(notifiable_type, notifiable_id, tenant_id, group_key, collapses_until)`. On MySQL: (100+100+100+255) × 4 + 5 = 2,225 bytes, which is OK.

**`collapsed` JSON shape (ours)**
- `{ v: 1, actors: [{key, name, avatar}] (≤5, newest first), actorKeys: string[], total: number, ids?: string[] }`.
- `actorKeys` is short hashes (sha1 → 16 chars) so the JSON stays small. It is uncapped inside one window, as in the reference.
- `ids` holds the previous row ids from re-keying (cap ~20). It is not for retry dedupe; see D.
- For keyed rows (§5) the same column holds `{ v: 1, keyed: true, once: string[], ids?: string[] }`. The two shapes never mix, since collapse refuses keys.
- Reading and writing happen in JS after a locked `SELECT`. **No JSON SQL functions are needed**, which avoids every dialect difference.

**Manager `store()` for a collapsing message.** In a transaction:
1. `SELECT … WHERE owner AND group_key = ? AND collapses_until > ? AND archived_at IS NULL AND (snoozed_until IS NULL OR snoozed_until <= ?) ORDER BY collapses_until DESC LIMIT 1`, `FOR UPDATE` except on SQLite.
2. If a row is found: `UPDATE` with a new id (re-key), type, category, data, quiet, `throttled`, `result = null`, `read_at = null`, `seen_at = null`, `created_at = now`, and the `collapsed` merge. Then announce `{ id: new, replaces: old }`.
3. Otherwise: insert with `collapses_until = now + minutes` and `collapsed = { actors: [a], actorKeys: [k], total: 1 }`.

**Serializer**
- `actors: {name, avatar}[]`, `actorCount: number`, `total: number`.
- For a plain row: `actors = actor ? [actor] : []`, `actorCount = actor ? 1 : 0`, `total = 1`.
- Inject `actors` into `titleValues` (and `bodyValues`) as the localized text, unless the message set `actors` itself.

**Server text for `{actors}`**
- Translation keys `inbox.actors_one`, `inbox.actors_two` and `inbox.actors_many`, with English ICU fallbacks when the translator lacks them (or is `null`):
  - `{name}`;
  - `{name} and {other}`;
  - `{name} and {count, plural, one {# other} other {# others}}`.
- Use `formatRawMessage` on the fallback.

**Wire.** `InboxItem.actors`, `actorCount`, `total`. Always present, so old clients keep working and the client needs no defaulting.

**Client**
- Port `stackedActors` and `actorsText` (`REF/js/inbox.ts:2184-2202`) into `src/client/ui/inbox_item.ts`.
- `NotificationItem` actors line: stacked avatars, or initials through the existing `initials()` (`inbox_item.ts:177`).
- Labels `inbox_actors_and_other` and `inbox_actors_and_others`.
- Store: the arrival with `replaces` (shared with §2). Nothing else, because counts are absolute.

### D. Risks and decisions

1. **Retry and multi-channel dedupe.**
   - The reference dedupes by Laravel's notification id, which every channel and retry shares.
   - Facteur has no such id on `ChannelSendParams` or on the `Notification` type (`dist/types/notifications.d.mts:13-32`).
   - Only one channel (`inbox`) writes the row, so there is no multi-channel dedupe problem.
   - A **retried job** would collapse twice: `total` +1 and the actor already present. Accept and document. Alternatively let apps pass `.once()`, but the reference forbids collapse + once.
   - Recommendation: accept.
2. **The first-send race.**
   - Two concurrent first deliveries both find no open row and both insert. The reference has the same gap, since it only locks existing rows.
   - Without a unique "open window" constraint, which would need a partial unique index and so does not work on MySQL, accept it.
3. **`created_at = now` plus the new id on collapse**: the row moves to the top, matching the reference. A focused item jumps, which the Stage 2 `keepFocus` handles, because the old id leaves.
4. **Actor identity is new API.** The kit's actors are users; recommend `toInboxActor()` on the kit's `User` returning `{ key: String(id), name, avatar }`.

---

## 5. `key` + `once` together (N3)

### A. Reference

**Builder**
- `key()` and `once()` are **separate fields** (`REF/src/InboxMessage.php:103-108`, `:308-327`).
- The row stores `unique_key = key ?? once` (`RecordsNotifications.php:45`). A keyed row records that it is keyed and lists every `once` that replaced it in `collapsed = {ids, once}` (`fillReplacement`, `REF/src/Models/InboxNotification.php:379-401`).
- `isKeyed()` = `collapsed.once` is set (`:460-463`).

**Rules**
- `acceptsReplacement(id, message)` (`:412-423`):
  - only a message with `key()` replaces;
  - only a row that is keyed is replaced, never a row stored with `once()` alone;
  - never the same notification id twice;
  - never when the message's `once` key is already in `collapsed.once`.
- A refused replacement **skips every channel** of that notification (`keyBelongsToAnotherNotification`, `REF/src/Listeners/ApplyDeliveryRules.php:157-176`).
- `fillReplacement` resets everything:
  - it takes type, category, group, context and data;
  - it sets `result = null`, `archived_at = null`, `snoozed_until = null`, `read_at = null`, `seen_at = null`;
  - it sets `created_at = now`, which moves the row to the top.
- The replace path locks the row in a transaction, re-reads the revision, and then applies the throttle and quiet flags (`REF/src/Concerns/ReplacesNotifications.php:22-65`).
- Concurrent first inserts: the loser catches the unique violation inside a savepoint and replaces (`RecordsNotifications.php:197-235`).

**Shared column.** `key` and `once` share `unique_key`:
- a `once`-alone row holds the key against a later `key()` with the same string, and the reverse is also true (`REF/docs/notification-center/sending-notifications.md:210-211`);
- once keys are remembered until retract or prune.

**Tests**
- `REF/tests/DeliveryTest.php:275,313,331,345,358,380,413,426` (the key+once replay test), `:440,467,477,487,502,519,539,570,588`.
- `REF/tests/UpdateAndRetractTest.php:96`.

### B. What we have, and why the two cannot be combined

- `InboxMessage` keeps **one slot**, `#unique: { key, mode: 'key' | 'once' }` (`src/inbox/inbox_message.ts:21`). `key()` and `once()` both overwrite it (`:103-113`), so the last call wins. This is pinned by `tests/inbox/inbox_message.spec.ts:89-96` ("last of key/once wins").
- `store()` (`src/inbox/inbox_manager.ts:170-207`):
  - `once` does a lookup and then `#insertOnce`: an insert with `ON CONFLICT DO NOTHING` / `INSERT IGNORE`, then a read-back by key; the loser returns `null` (`:282-320`);
  - `key` does `#upsertKey`: a **blind** `INSERT … ON CONFLICT (owner, tenant, unique_key) DO UPDATE` (`.merge([...])`, `:220-271`).
- Why `#upsertKey` cannot honour a `once` list:
  - the upsert cannot run the "is this once key already remembered" check;
  - it keeps the id (the row stays in place) and does not reset `snoozed_until` or `collapsed`;
  - it also replaces a row stored with `once()` alone, because the conflict target does not tell the two apart.
- Only the inbox channel is affected. Facteur's other channels still send on a repeated `once`: the channels run in parallel, and nothing skips them.
- Kit tests pin the current behaviour: `KIT/app/notifications/tests/functional/notifications/notifications.spec.ts:126-144`.

### C. What is missing

**Message**
- Separate `#key` and `#once`, with `getKey()` and `getOnce()`.
- Keep `getUniqueKey()` as deprecated compat, returning key-first. Update the spec at `inbox_message.spec.ts:89`.

**Manager**

| Case | Behaviour |
|---|---|
| `once` only | Unchanged (`#insertOnce`). |
| `key` (with or without `once`), first send | Insert-ignore with `collapsed = { v: 1, keyed: true, once: once ? [once] : [] }`; read back; `row.id === newId` means stored. |
| `key`, row exists | Transaction: lock the row by owner and `unique_key`. |

When the row exists, the transaction does this:
- not keyed (a `once` row holds the string) → skip and return `null`;
- `once` already in `collapsed.once` → skip and return `null`;
- else `UPDATE`:
  - new id (§1), type, category, group, data, quiet, `throttled`;
  - `read_at`, `seen_at`, `archived_at`, `snoozed_until` and `result` set to `null`;
  - `created_at = now`;
  - `collapsed.once` gains the once key, and `ids` gains the old id;
  - then announce `{ id: new, replaces: old }`.

The read-back and lock path also replaces the blind upsert, so keyed rows of the first version (with `collapsed = null`) need a rule:
- treat a row with `unique_key` set, `collapsed = null` and a `key` message as keyed. That is only safe if nothing ever stored a `once` row that a `key` should not replace.
- Simpler, since nothing is released: the alter migration sets `collapsed = '{"v":1,"keyed":true,"once":[]}'` on rows that the old code stored with `key()`. That is not distinguishable afterwards, so prefer the first rule with a comment, or drop the distinction for legacy rows.

**Skipping all channels**
- A `null` from `store()` skips only the inbox.
- The `shouldSend` mixin from §3 can pre-check:
  - `once` present (any row with that `unique_key`, or a keyed row of `key` whose `collapsed.once` lists it) → `false`.
  - This has a race window: the check comes before the channel insert, so two concurrent sends may both pass `shouldSend` while only one stores. Document it. The reference has the same check-then-act in its listener, guarded by storing first.

**`update()`, `retract()`, `complete()` by key**: unchanged, except that `update` must not reset state or re-key.

### D. Risks and decisions

1. **Is a key replacement a bump?** The reference moves it to the top as unread; ours keeps its place today, and the client copes (`inbox_store.ts:1300-1305`).
   - Recommendation: bump with re-key, for parity and so the "older than loaded pages" quirk disappears.
   - Open question: some apps may prefer in-place progress updates. They have `inbox.update(key)` for that.
2. **The once list is unbounded**, until retract, or until prune deletes the row (ours prunes only read or archived rows, `inbox_manager.ts:715-723`). An unread keyed row keeps its list forever. Accept it: keys are short, and replays are rare.
3. **MySQL `ON DUPLICATE KEY` fires on any unique key**, including the PK. Insert-ignore with a fresh v7 id cannot collide on the PK, so this is fine.
4. **Postgres aborts the transaction on a unique violation.** Keep `ON CONFLICT DO NOTHING` rather than try/catch, as `#insertOnce` already does (`inbox_manager.ts:273-281`).

---

## 6. Import of old notifications (N9)

### A. Reference

**API.** `Inbox::import(notifiable, uuid, type, message, sentAt, readAt = null)` (`REF/src/Concerns/RecordsNotifications.php:134-158`):
- returns the existing row unchanged when `findStored` finds the same id, or the same `key`/`once` key;
- otherwise saves with `read_at = readAt`, `seen_at = sentAt`, `created_at = sentAt` and `updated_at = readAt ?? sentAt`;
- does **not** go through `record()`, so there is no toast, no arrival broadcast and no push, the throttle is not counted, quiet hours are ignored, and nothing collapses (`collapses_until` stays null even when the message calls `collapse()`);
- mutes are not applied either: there is no `NotificationSending` event.

**Docs.** `REF/docs/notification-center/reading-and-changing.md:147-178`:
- a loop over Laravel's `database` notifications;
- re-running is idempotent and keeps the user's later changes;
- a `once` key the user already has is not imported;
- the context is kept;
- prune deletes old imported rows too.

**Test.** `REF/tests/DeliveryTest.php:741-790`:
- times and states are as given;
- unread 1 and unseen 0;
- no toast, no broadcast, no throttle;
- a second import keeps a later read;
- the next real notification has the full throttle.

### B. What we have

- Nothing: no import method.
- Rows get `v7()` ids at write time (`inbox_manager.ts:192`), and **the id is the sort order**, so an import must give a v7 id for `sentAt`, not for now.
- An obvious source is Facteur's own `database` channel table `notifications`: `id`, `notifiable_id`, `tenant_id`, `type`, `content` json, `status`, `read_at`, `created_at`, `tags` (`node_modules/@facteurjs/core/dist/database/adapters/knex.mjs:22-49`). The kit does not use that channel today; it only has `notification_preferences`.

### C. What is missing

**Manager.** `import(target, message, { sentAt, readAt?, sourceId })` and a chunked `importMany(target, rows)`.
- Id: `v7({ msecs: sentAt.getTime(), random: sha256(sourceId).subarray(0, 16) })`. This is deterministic, so a re-import collides on the PK.
  - The `uuid` v7 options accept `msecs` and `random` (`node_modules/uuid/dist/types.d.ts:17-18`).
  - **Verify** with a unit test that the output is stable.
- Insert with `ON CONFLICT (id) DO NOTHING`. Also honour `once()`/`key()` keys through the existing unique index (an insert-ignore on either conflict, which needs an explicit `onConflict().ignore()` without a target on MySQL, and per-target clauses on Postgres and SQLite).
- `created_at = sentAt`, `seen_at = sentAt`, `read_at = readAt`, `updated_at = readAt ?? sentAt`.
- No `#announce`, no throttle, no mute check, no collapse.
- The `revision` still changes through the row count (`inbox_manager.ts:675-689`), so open clients reload in the background at their next shared-prop read.

**Ace command.** Optional: `inbox:import --from=facteur`, reading Facteur's `notifications` table with a mapper. This is open. The reference ships none, so recommend docs only, plus a small exported helper.

**Kit.** Not needed for the done-when. Optionally add a functional test, or a seeder that imports a few past items for the stories.

### D. Risks

1. **Why the deterministic id is required.** Without it, a re-import duplicates rows. Using `unique_key = 'import:<id>'` instead would steal the column from `key()` and `once()`.
2. **Imported ids sort by `sentAt`.** They land below the loaded pages and never surprise an open list. That is correct.
3. **The tenant comes from the target.** The caller decides it.

---

## 7. Per-category throttle (N12)

### A. Reference

**Config.** `inbox.throttle = { comments: { limit, seconds } }` (`REF/config/inertia-notifications.php:63`; defaults limit 1, seconds 60, `RecordsNotifications.php:267-279`).

**Counting**
- `countAgainstThrottle`: `RateLimiter::hit("inertiaui-notifications:{type}:{id}:{category}", seconds) > limit` (`:288-299`).
- It runs **after** the insert claims the row (`:240-260`), so a lost race or an observer that cancels the insert does not count.
- It runs per delivery: new, replaced (`ReplacesNotifications.php:56`) and collapsed (`CollapsesNotifications.php:49`). Each collapsed delivery counts (`CollapseTest:282`).

**What it drops, not delays**
- The row is **still stored**, with `throttled = true` (`migration:41`).
- `flashToast` skips it (`RecordsNotifications.php:363-365`).
- `broadcastArrival` skips it (`:421-423`).
- Push skips it (`REF/tests/PushNotificationTest.php:227`).
- The bell counts it on the next Inertia visit (`REF/docs/notification-center/real-time-updates.md:128`).
- Laravel's own `broadcast` channel is untouched (`DeliveryTest:667`).
- The row keeps the flags of its **latest** delivery.
- Import does not count (`DeliveryTest:741`).
- The cache must be shared across workers (`real-time-updates.md:130-131`).

**Tests.** `REF/tests/DeliveryTest.php:630,667,678,706,722`, `CollapseTest.php:282`, `PushNotificationTest.php:227`.

### B. What we have

- `quiet` already means "stored, not announced": `if (!message.isQuiet()) await this.#announce(...)` (`inbox_manager.ts:205,269,318`).
- Arrival toasts come only from realtime `arrived` messages on the client (`src/client/core/arrival_toasts.ts`). There is no server-side flash of inbox items, so the only things to drop are the arrival and a future push.
- No limiter dependency in the package (`package.json:97-113`).
- The kit has `@adonisjs/limiter` ^3.1 with database and memory stores (`KIT/config/limiter.ts`), plus redis. The `Limiter` API includes `increment(key)` → `LimiterResponse` (`KIT/node_modules/@adonisjs/limiter/build/src/limiter.d.ts:49`). `limiterManager.use({ requests, duration })` returns a `Limiter` (`limiter_manager.d.ts:83`).

### C. What is missing

**Config**
- `throttle?: Record<categoryKey, { limit: number; seconds: number }>`. `defineConfig` validates it:
  - keys match the `KEY` regex and are configured categories when any are configured;
  - `limit` and `seconds` are positive integers.
- Optionally `throttleStore?: string`, the limiter store name.

**Schema.** `throttled boolean not null default false`, for Stage 5 push and for debugging and tests. With the cross-cutting columns, it goes in the alter migration.

**Manager.** After a successful insert, replace or collapse:
- if the category is throttled: `limiter.use(store, { requests: limit, duration: seconds })`, then `increment('inbox:' + type + ':' + id + ':' + tenant + ':' + category)`;
- `throttled = consumed > limit`. **Verify** the field names on `LimiterResponse`.
- Write `throttled` on the row, and skip `#announce`, or announce quietly (see D).
- Import skips the throttle.

**Optional peer.** `@adonisjs/limiter` resolved lazily from the container (`limiter.manager`; **verify** the binding name). At boot, if `throttle` is configured but no limiter is bound, throw `E_INBOX_INVALID_CONFIG`. This matches the "fail at boot" style of the tab-meta check (`inbox_query.ts:67-74`).

**Wire and client.** None for parity.

**Kit**
- `throttle: { team: { limit: 3, seconds: 60 } }`, or a demo category.
- A functional test: send 3, check that the 3rd stored row is `throttled` and that no arrival happened (a fake broadcaster).

### D. Risks and decisions

1. **Throttled arrivals.**
   - Parity means no `arrived` at all, so other tabs keep stale counts until the next event or visit.
   - Better UX: add `quiet?: true` to `RealtimeMessage.arrived`, meaning "count and list it, no toast or `onArrival`", and use it for `quiet()` messages too. Today those send nothing (`inbox_manager.ts:205`).
   - Recommendation: the quiet arrival, as a deliberate improvement on the reference. Open question for the author, since it also changes what `quiet()` does.
2. **Limiter store.**
   - The memory store is per process, so multi-worker apps over-deliver.
   - Recommend redis or database in docs, as the reference warns about a shared cache.
   - `@adonisjs/limiter` with the database store needs its `rate_limits` table, which the kit has.
3. **Counting happens after the claim**, as in the reference, so the duplicate-insert loser does not count. Our `#insertOnce` read-back already tells winner from loser (`inbox_manager.ts:316`).

---

## 8. Cross-cutting changes

### Migrations

The current stub creates the table (`OURS/stubs/make/migration/inbox_notifications.stub`). The kit has already run its copy (`KIT/app/notifications/database/migrations/1796144913058_create_inbox_notifications_table.ts`).

Recommendation (open question):
1. Update the create stub for new apps: the `throttled` column, the snoozed and collapse indexes, and `inbox_mutes`.
2. Add a second stub, `make/migration/inbox_lifecycle.stub`, with an `alterTable` plus `createTable(inbox_mutes)`.
   - `configure.ts:12-23` publishes it when the create migration exists but this one does not.
   - The kit gets it as a new file.
3. Update the test migration `OURS/tests/migrations/1_create_inbox_notifications_table.ts`.

Since nothing is released, the author could instead fold everything into the create stub and hand-write the kit's alter migration. That is simpler, but leaves early adopters on their own.

Dialect notes for the alter:
- Adding a `boolean not null default false` column is fine on all three dialects.
- SQLite `ALTER TABLE ADD COLUMN` with a default is fine.
- Knex creates indexes with `table.index([...], name)` on all dialects. Keep the names ≤ 64 characters for MySQL and ≤ 63 for Postgres.
- Owner columns are 100 characters wide (already true in the stub, `stub:15-19`). With `group_key`/`unique_key` at 255, every composite key stays ≤ 2,225 bytes on MySQL utf8mb4, under the 3,072 limit.

### Wire (`src/wire.ts`), all additions

| Field | Notes |
|---|---|
| `InboxItem.snoozedUntil: string \| null` | |
| `InboxItem.muted: boolean` | |
| `InboxItem.actors: {name, avatar}[]` | |
| `InboxItem.actorCount: number` | |
| `InboxItem.total: number` | |
| `InboxChange.action` | gains `snooze`, `unsnooze`, `mute`, `unmute` |
| `InboxChange.until?: string` | for snooze |
| `InboxChange.group?: string` | for mute |
| `InboxCounts.wakeAt?: string` | |
| `RealtimeMessage.arrived.replaces?: string` | |
| `RealtimeMessage.arrived.quiet?: true` | if adopted (§7 D1) |
| `ScopeFilter` | gains `snoozed` |
| `NotificationListPageProps.filter` | gains `snoozed` |
| `ListResponse` docs | mention `filter=snoozed` |

`InboxSharedProp` needs no new key: `allowedActions` carries snooze and mute.

### Validation on the client

`isRealtimeMessage` (`src/client/core/realtime.ts:91-99`) and the cross-tab parser must accept the new actions, `group`, `until` and `replaces`, or the messages are silently dropped.

### `MarkAction` and batch

| Location | Change |
|---|---|
| `inbox_manager.ts:41` | add `snooze` and `unsnooze` |
| `validators.ts:350` (`BATCH_ACTIONS`) | add `snooze` and `unsnooze` |
| `validators.ts:430-435` (`batchValidator`) | `until` required when the action is `snooze` (a VineJS conditional or a union) |
| `inbox_store.ts:193` (client `InboxBatchAction`) | add `snooze` and `unsnooze` |

---

## 9. Starter kit changes (done-when)

The done-when: the snooze and mute buttons appear in `NotificationItem`, `NotificationCenter` and `NotificationList`, and they work in the kit.

1. **Migration.** `KIT/app/notifications/database/migrations/<ts>_inbox_lifecycle.ts`, copied from the new stub (Postgres).
2. **Config** (`KIT/config/inbox.ts`):
   - `actions: { snooze: true, mute: true }`, or rely on the defaults;
   - a `throttle` example (comment or demo);
   - `mutesTable` left at its default.
3. **A grouped notification.**
   - Today `UserWelcomeNotification` (`KIT/app/users/notifications/user_welcome_notification.ts`) and the password-reset one have no `.group()`, so **no mute button would ever show**.
   - Add `.group(...)` where it makes sense: for example `password-reset:<userId>`, or a team notification `team:<id>`.
   - Add a demo or test notification with `.group().collapse()` and `actor()`, to exercise "Sophie and 3 others". `KIT/app/notifications/tests/helpers/report_ready_notification.ts` is a candidate for key+once.
   - Give `User` a `toInboxActor()` with `key`.
4. **Texts.**
   - pt/en labels for the new keys through `notificationTexts` (`KIT/app/core/ui/app/notifications.tsx:77`) and `KIT/app/notifications/resources/lang/{en,pt}/notifications.json`.
   - Server translations for `inbox.actors_*` in the same JSON files.
5. **Components.**
   - `KIT/app/core/ui/layouts/{admin,authenticated}.tsx:60-70` (`<NotificationCenter>`) and `KIT/app/notifications/ui/pages/index.tsx:26` (`<NotificationList>`) get the buttons automatically.
   - Optionally pass `snooze={…}` for pt-BR presets.
   - The page controller must accept `?filter=snoozed` through `inbox.page()`.
6. **Tests and stories.**
   - Update `notifications.spec.ts:126-144` (key and once).
   - Add functional specs for the snooze, unsnooze, mute and unmute routes, the snoozed filter, the counts that exclude snoozed items, and a wake-on-read using a past `snoozed_until`.
   - Stories in `apps/storybook/stories/screens/notifications.stories.tsx`: a snoozed item, a muted thread, a collapsed item with actors, the Snoozed tab.
   - Browser scenarios:
     - snooze from the bell, the count drops, the item shows in the Snoozed tab;
     - wake after a short custom `snooze` option (e.g. +1 min, via the `snooze` prop in a story or test page) comes back on top as unread;
     - mute hides the next send of that group;
     - SSR and hydration of `snoozedUntil` (`suppressHydrationWarning` as in `REF NotificationItem.tsx:179`).

---

## 10. Design questions for the author (with recommendations)

| # | Question | Recommendation |
|---|---|---|
| 1 | How "moves to top / back as new" works with id ordering | Re-key (new v7 id) plus `arrived.replaces`; do not switch to `created_at` ordering (§1) |
| 2 | Does a `key()` replace bump (top, unread, new id)? | Yes, for parity; `update(key)` stays in place |
| 3 | Wake from snooze without a scheduler | Lazy wake on read (guarded by `due` from the counts statement), plus a client timer from `counts.wakeAt`; optional `inbox:unsnooze` ace command and kit durable workflow later |
| 4 | Mute scope | Per tenant (deviates from the reference's per-user) |
| 5 | Mute and once on every channel | Inbox channel always; other channels through an opt-in `shouldSend` mixin; `critical` stands in for locked categories until Stage 4 |
| 6 | Throttled (and `quiet()`) arrivals | `arrived { quiet: true }`, so counts update without toast (deviation, UX win); parity alternative: no arrival |
| 7 | Throttle backend | `@adonisjs/limiter` as optional peer, boot error if `throttle` is set without it (binding name and response fields still to verify) |
| 8 | Import idempotency | Deterministic v7 from `(sentAt, sha256(sourceId))`, insert-ignore (determinism still to verify) |
| 9 | Collapse retry dedupe | Not possible without a Facteur notification id; accept double count on retry |
| 10 | Migrations | Updated create stub plus a published alter stub (`inbox_lifecycle`); test migration updated; kit gets the alter |
| 11 | Defaults of `actions.snooze` and `actions.mute` | `true` (the reference's default); requires the migration, which is acceptable pre-release |
| 12 | Snooze horizon | Validator caps `until` at ≤ 366 days (MySQL `TIMESTAMP` 2038 trap) |
| 13 | N8 fan-out | In this stage: `inbox.updateAll(key, msg \| fn)`, `retractAll`, `completeAll`, `revertResult`, grouped broadcasts per owner. Small; otherwise move to the roadmap explicitly |

---

## 11. Suggested task order for the plan

1. Wire, `inbox_scope` and config (`snooze`, `mute`, `throttle`, `mutesTable`), plus validators.
2. Migrations (stub, alter stub, test migration) and the model fields (`throttled`, a typed `collapsed`).
3. The manager's re-key primitive plus `arrived.replaces` on the server and in the client store (a foundation shared by 4, 6 and 7).
4. Snooze on the server: filters, counts (`due`, `wakeAt`), mark and batch, routes, lazy wake, optional ace command.
5. Mute on the server: table, manager, channel check, `mention`, `critical`, serializer `muted`, routes, broadcast, `shouldSend` mixin.
6. Key + once (message split, locked replace path, legacy rows).
7. Collapse plus actors (message, store, serializer, `{actors}` text).
8. Throttle (limiter peer, the `throttled` flag, quiet arrival).
9. Import (`import` / `importMany`).
10. Client store: snooze, mute, filter, wake timer, realtime and cross-tab validation.
11. UI: `inbox_item` controls, snooze options, actors helpers, icons, translations, the H key.
12. React: `NotificationItem`, `SelectionBar`, `NotificationCenter`, `NotificationList` (with the `snooze` prop and a clock in the list).
13. N8 fan-out (if kept).
14. Kit: migration, config, grouped and collapsing notifications, `User.toInboxActor`, texts, specs, stories, browser scenarios.

Port the reference tests as the specification:

| Area | Reference tests |
|---|---|
| Snooze | `REF/tests/InboxTest.php` §2 lines and `REF/js/inbox.test.ts` §2 lines |
| Mute | `REF/tests/MuteTest.php`, `REF/js/mute.test.ts` |
| Collapse | `REF/tests/CollapseTest.php`, `REF/js/collapse.test.ts` |
| Key + once, throttle, import | `REF/tests/DeliveryTest.php:275-790` |

Leave out the ones tied to Laravel-only concepts: queued `unlessReadWithin`, digests, push, and the observer-cancel cases.

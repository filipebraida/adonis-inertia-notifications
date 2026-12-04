# Stage 6 research: digests, notification hours and `unlessReadWithin`

Date: 2026-12-03. Read-only survey of the reference, our package, the installed Facteur, the durable-workflow library of the kit, and the kit. The detailed plan of Stage 6 is built from it.

> **Still unverified.** Nothing below was run against an app, a database, a mail server or a scheduler. What was run, in throwaway `node -e` calls (Node v24.23.0, no file written):
> - Luxon 3.7.2 (`OURS/node_modules/luxon`) on DST edges: `2026-03-29T02:30` in `Europe/Amsterdam` (a time that does not exist) becomes `03:30+02:00`; `2026-03-08T02:30` in `America/New_York` becomes `03:30-04:00`; `2026-11-01T01:30` in `America/New_York` (a time that happens twice) resolves to the **second** one, `-05:00` (`06:30Z`); **(corrected after the Task 2 review, C-1: that was the season the check ran in. Luxon picks a repeated time by the zone's offset at its own current time, `Settings.now()`, so in summer it gives the first, `05:30Z`. `zone_math.ts` resolves it itself, always to the second.)** the next full hour after `15:10Z` in `Asia/Kolkata` is `15:30Z`.
> - Time zone validation: `new Intl.DateTimeFormat('en', { timeZone })` accepts `UTC`, `utc`, `Etc/GMT+3`, `America/Sao_Paulo` **and the offset `+03:00`**, and throws on `Foo/Bar`. `Intl.supportedValuesOf('timeZone')` has 418 names, includes the legacy `Asia/Calcutta` but **not `UTC` nor `Etc/UTC`**, so it cannot be the validation list. Luxon's `IANAZone.isValidZone` says `true` for `UTC` and `+03:00`, `false` for `Foo/Bar`.
> - `typeof Temporal` is `undefined` without a flag on this Node (it is an `object` with `--harmony-temporal`).
> - `node:test`'s `mock.timers.enable({ apis: ['Date'], now: 1000 })` works outside the `node:test` runner: `Date.now()` answered `1000`, and `reset()` restored the real clock.
>
> Read, never run:
> - Facteur 2.3.0 has **no delay and no queued send path**: `queueAdapter` is stored with a throwing default (`FCORE/options.mjs:45-52`) and nothing calls it (a `grep` for `queueAdapter`, `.queue(` and `startQueueProcessor` over both Facteur packages finds only definitions and types); the builder has no delay (`FCORE/notifications/notification_builder.mjs:8-69`).
> - Facteur builds and sends the channels of one recipient **in parallel**: `Promise.all` over the resolved channels, and a channel whose `shouldSend` is off or which has no target is never built (`FCORE/notifications/notification_sender.mjs:277-296`); the builder is called inside `#sendMessage` (`:145-153`) and in `prepareMessage` for driver batching (`:307-312`). `fake()` records a send before `shouldSend()` runs (`FCORE/facteur.mjs:79,92-121`).
> - The durable library of the kit (`@adonis-agora/durable` 1.4.0): schedules with `everyMs` or `cron` (cron needs the optional peer `cron-parser`, which pnpm placed next to it), an idempotent run id per time window (`DURABLE/dist/src/scheduler.js:66-67,138-155`), `overlap: 'skip'` (`:269-272`), and an embedded worker that fires schedules only in the `web` environment (`DURABLE/dist/providers/durable_provider.js:716-748`). Whether the kit's embedded worker really fires a schedule, and whether `createTestEngine()` can advance a schedule or a `ctx.sleepUntil`, was not tried.
> - `@adonisjs/mail` 10.4.1 (kit only; **not installed in our package**): `BaseMail.send()` builds and calls `mailer.sendCompiled(message.toObject())` (`MAIL/build/mail-BEuRksrC.js:766-779,815`), so a built mail is plain data. Not tried.
> - From memory, not checked here: MySQL `TIMESTAMP` ends in 2038 and is converted by the session time zone while `DATETIME` is not; MySQL 8 and Postgres 9.5+ support `SKIP LOCKED`, SQLite does not; knex's `onConflict().ignore()` exists on all three.
>
> **Working tree note.** Both checkouts were read only. The kit was not built or run; no `.env*` file was opened.

Path prefixes:
- `REF/` is the inertiaui clone at `/tmp/claude-1000/-home-filipebraida-Work-workspace-adonis-notifications/028f07db-c272-4cda-9b22-3aca6a8c7b0e/scratchpad/inertiaui-notifications/repo` (commit `e4d1eae`, 2026-11-30).
- `OURS/` is `/home/filipebraida/Work/workspace/adonis-notifications` on branch `feat/kit-adoption` (HEAD `5b49148`).
- `FCORE/` is `OURS/node_modules/@facteurjs/core/dist` (2.3.0), `FADON/` is `OURS/node_modules/@facteurjs/adonisjs/dist` (2.1.1).
- `KIT/` is `/home/filipebraida/Work/workspace/adonisjs-starter-kit/apps/web` on branch `feat/adonis-inertia-notifications` (HEAD `aa2e144`).
- `DURABLE/` is the kit's `node_modules/@adonis-agora/durable` (1.4.0, resolved under `node_modules/.pnpm/@adonis-agora+durable@1.4.0_…`).
- `MAIL/` is the kit's `node_modules/@adonisjs/mail` (10.4.1).

**Read in full:** `REF/docs/preferences/digests.md`, `REF/docs/preferences/notification-hours.md`, `REF/src/Digest.php`, `NotificationHours.php`, `NotificationHoursChange.php`, `DoNotDisturb.php`, `DoNotDisturbSchedule.php`, `Listeners/HoldForDigest.php`, `Listeners/ApplyDeliveryRules.php`, `Models/DigestItem.php`, `Notifications/NotificationDigest.php`, `Console/SendDigestsCommand.php`, `Concerns/ResolvesPreferenceTimezones.php`, `Concerns/InteractsWithInbox.php`, `StoredPreferences.php`, both migrations (digest items, preferences), `resources/views/mail/digest-text.blade.php`. **Read in part:** `REF/resources/views/mail/digest.blade.php` (head and styles), `REF/src/InboxMessage.php` (`unlessReadWithin`, `getReadDelay`), `REF/src/Push.php:170-230`, `REF/src/Concerns/UpdatesPreferences.php`, `PausesNotifications.php`, `ChecksPreferences.php`, `ListsPreferences.php`, `DefinesPreferenceCategories.php`, `RecordsNotifications.php:85-115`, `Models/InboxNotification.php:420-445`, `Testing/InteractsWithNotificationCenter.php:195-322,490-520`, test names of `tests/DigestTest.php`, `NotificationHoursTest.php`, `PauseTest.php`, `DeliveryTest.php` and the bodies of `DigestTest.php:1-140`, `NotificationHoursTest.php:180-205`, `PauseTest.php:255-280`; the React and JS parts of the frequency menu and hours editor (`REF/react/src/NotificationPreferences.tsx`, `REF/js/preferences.ts`, `REF/js/translations.ts`) by `grep` and excerpts. Ours: `src/inbox/with_inbox_rules.ts`, `src/inbox/preferences.ts`, `src/inbox/models/inbox_preference.ts`, `src/inbox/inbox_channel.ts`, `stubs/make/migration/inbox_preferences.stub`, `commands/inbox_unsnooze.ts`, parts of `src/inbox/inbox_manager.ts`, `src/wire.ts`, `src/types.ts`, `src/testing/*`. Facteur's sender, builder, options, resolver and Adonis mail channel. Kit: `AGENTS.md`, `config/durable.ts`, `config/inbox.ts`, `config/notifications.ts`, the invitation workflow, notification and mail, the time zone cookie, the settings page.

---

## 0. Scope: the gap-map IDs of Stage 6

The roadmap row (`OURS/docs/superpowers/roteiro.md:32`) asks for: a digest by hour, day or week in the user's time zone; mails that wait for the allowed hours; `unlessReadWithin`. Done when a digest is sent by a workflow in the kit. It depends on Stage 4.

IDs from the gap map (`OURS/docs/superpowers/notes/2026-12-01-gap-map-inertiaui.md`):

- **P5 digests** (`:64`): hourly/daily/weekly in the user's time zone, the held-items table, `send-digests` every minute, the digest mail, `reschedule`.
- **P6 notification hours** (`:65`): per weekday, ranges over midnight, mails wait, arrivals quiet.
- **N7 `unlessReadWithin(minutes, channels)`** (`:34`): channels sent only if the item is still unread after the wait.
- **P4, the mail half** (`:63`, "holding mail needs P5"): Stage 4 left mail going out during a pause (Stage 4 plan decision 8; seam named at `OURS/src/inbox/inbox_manager.ts:722-729` and `:2406-2408`).
- **P1, the `digest` key** of a category (`:60`) and **P2, the frequency select** (`:61`): reserved as `digest: false` and `frequency: null` on the wire (`OURS/src/wire.ts:642,659`).
- **C1 `send-digests`** (`:81`), **X1 digest and hours assertions** (`:80`), **N10** if anything joins the shared prop (`:37`).
- The gap map's phase plan for Stage 6 (`:244`): "The scheduler is a durable workflow per user (sleep until the next digest) or a repeating queue job, with an ace command for cron users." §6 below argues against the per-user workflow.

Not in Stage 6: announcements (A1, Stage 7), Vue (V1, Stage 8). The reference's demo pages (`REF/demo-app/resources/js/Pages/Digests.tsx`) are not part of the package.

---

## 1. Cross-cutting findings

### 1.1 Facteur cannot delay or hold a channel by itself

Verified by reading (see the block above): no delay, no queue, no hook that runs per channel before a send. The only per-send hook is `shouldSend()`, called once before channels are resolved (`FCORE/facteur.mjs:60`), and a builder that answers `null` skips its channel alone (`FCORE/notifications/notification_sender.mjs:153`). Our mixin already uses exactly these two seams (`OURS/src/inbox/with_inbox_rules.ts:128-145,328-345`). Holding a channel therefore means: decide in `shouldSend()`, then replace that channel's builder by one that **writes the held item and answers `null`**.

### 1.2 Where to write the held item: in the builder, not in `shouldSend()`

`shouldSend()` runs before Facteur resolves the channels, so it cannot see `.via()`, `deliverBy.if` or a missing target (`with_inbox_rules.ts:56-62`). The reference holds per channel that is really being sent (Laravel's `NotificationSending` per channel, `REF/src/Listeners/HoldForDigest.php:26-47`). Facteur calls a builder only for a channel that resolved with `shouldSend` and a target (`notification_sender.mjs:279`). So the replaced `asMailMessage()` is the place that knows the mail would really go out. Writing the row there keeps "held" equal to "would have been sent".

Consequence: the builder runs **in parallel with the inbox channel** (`Promise.all`, `notification_sender.mjs:280-296`). The held row cannot read the inbox row's id at that moment (§1.3).

### 1.3 Linking a held item to its inbox row

The reference links them by Laravel's notification id, which is also the inbox row's id (`REF/src/Digest.php:84-96`), and finds a row that collapsed or was replaced through `collapsed->ids` (`:334-352`).

Ours generates the row id inside `store()`: `row.id = v7()` for a new row (`OURS/src/inbox/inbox_manager.ts:751`), and a new id on every bump (key replace, collapse, wake: `:1120-1127`), plus `:1522` and `:1561`. Previous ids live in `collapsed.ids`, at most `PREVIOUS_IDS = 20` (`:165`), and `findByAnyId` scans the owner's `PREVIOUS_ID_SCAN = 200` newest rows (`:168,2696-2711`).

Options (decision D3):
- (a) **A send id minted by the mixin** (a v7, put on the message with a mark like `MARK_INBOX_VERDICT`, `OURS/src/inbox/internal.ts:28-32`), which `store()` uses as the new row's id or as the bump's new id. Every send's id then is the row's id or one of its previous ids, and the held item stores it. Lookup at send time: one query for `id IN (…)`, then the `collapsed.ids` scan for the rest. A row that took more than 20 sends since loses the oldest ids: the item is then "not found".
- (b) Link by `key`/`once`/`group` instead of id. Cheaper, but a plain send (no key) has nothing to link.
- (c) No link: never leave out a retracted, read or replaced item. Simplest; drops three reference rules (§2.6).

### 1.4 What already decides "quiet", and what Stage 6 adds

`store()` reads the pause once and stores the arrival `quiet` (`inbox_manager.ts:722-729`, `#quietedByPause` at `:2102-2118`). Push is dropped for every quiet arrival (`#pushAfter`, `:900-951`; `#deliverJob` re-reads `quiet`/`throttled`, `:971-985`). So notification hours only need to make more arrivals quiet: one read of the person's settings row gives both the pause and the hours. Push needs no change for hours (Stage 5 survey §0 said so: `2026-12-03-etapa-5-levantamento.md:54`).

### 1.5 What a digest is made of

Our inbox stores untranslated keys and their values and translates at read time (gap map N2, `:29`). A held item that keeps the message's `toData()` can be rendered later in the owner's locale with the same serializer as the wire items (`OURS/src/inbox/serializer.ts`). The reference does the same with `toInboxArray()` (`REF/src/Notifications/NotificationDigest.php:103-124`).

### 1.6 The owner is a reference, not a notifiable

Everything in the package is keyed by `NotifiableRef { type, id, tenantId }` (`OURS/src/inbox/inbox_channel.ts:58-69`). To send a digest through Facteur, the package needs the notifiable back (for `.to()` and its `notificationTargets().mail`). The package has `resolveNotifiableUsing` (request → owner, `inbox_manager.ts:3244`) and `push.ownerOf` (user → owner, `OURS/src/types.ts:283-308`), but nothing that goes from an owner back to a notifiable. The reference has a morph relation (`REF/src/Models/DigestItem.php:60-63`). Decision D5.

---

## 2. Digests (P5)

### A. Reference

**Config** (`REF/docs/preferences/digests.md:58-67`): `table`, `channels` (default `['mail']`), `frequencies` (default hourly, daily, weekly), `time` (`'08:00'`), `weekday` (`'monday'`), `notification` (the class that sends), `inbox_url`, `preferences_url`. A category opts in with `digest: true` (`:12-26`); it gets a frequency only when it is not locked and offers a digest channel (`REF/src/Concerns/DefinesPreferenceCategories.php:97-103`, `digestChannels()` at `:122-128`).

**Frequency** is per category, not per channel, stored in the `settings` JSON of the `(category, '*')` row (`REF/src/Concerns/UpdatesPreferences.php:264-290`), `instant` by default (`REF/src/StoredPreferences.php:39-42`). A category without `digest`, and a frequency no longer offered, read as `instant` (`REF/src/Concerns/ChecksPreferences.php:83-90`; docs `:97`). The update ignores frequencies that are not offered; the HTTP endpoint answers 422 (`UpdatesPreferences.php:157-167`; docs `:97`).

**Data model** (`REF/database/migrations/create_notification_digest_items_table.php:23-47`): `id`, morph `notifiable`, `notification_id` (uuid), `type`, `category` (100), `channel` (100), `data` (json), `unless_read` (bool), `in_inbox` (bool), `digest_at`, `send_at` (indexed), timestamps; unique on `(notifiable_type, notifiable_id, notification_id, channel)`.

**When an item is held** (`REF/src/Listeners/HoldForDigest.php`):
- the notifiable is a model and the send has a category (`:28-36`);
- the channel is not the inbox, maps to a preference channel listed in `digests.channels`, and the category offers it (`:56-67`);
- the frequency is not `instant`, **or** the user is "do not disturb" now (paused or outside the hours) for this category (`:75-84`);
- the message has a `toInbox()` (`REF/src/Digest.php:78-82`), else the channel sends now.
- It runs after the app's own listeners and after the delivery rules (mute, `once`, `unlessReadWithin`): `REF/src/NotificationsServiceProvider.php:166` registers it after boot; a muted or once-repeated send is never held (docs `:73`).
- Holding is idempotent: a retried job hits the unique key inside a savepoint and keeps its place (`Digest.php:98-104`; test `REF/tests/DigestTest.php:638`).
- `digest_at` is the next digest time; `send_at` is `digest_at` moved past a pause and outside hours (`Digest.php:94-95`).

**When digests are due** (`Digest.php:143-171`): hourly at the next full hour in the user's zone; daily at `time`; weekly at `time` on `weekday`; computed with the zone's clock, so `Asia/Kolkata` gets its hour at `:30` UTC (docs `:79`; test `DigestTest.php:587`). Hourly, daily and weekly items due at once go out in one digest (docs `:77`; test `DigestTest.php:608`).

**The sender** (`REF/src/Console/SendDigestsCommand.php:34-41` → `Digest::sendDue`, `Digest.php:261-287`), scheduled `everyMinute()->withoutOverlapping()` (docs `:44-52`):
1. select distinct notifiables with due items (`send_at <= now`, `DigestItem.php:70-73`), eager-load the model; a missing model deletes its items (`Digest.php:273-277,502-508`);
2. per notifiable, if "do not disturb" is active now, push `send_at` to its end and stop (`:298-304,492-497`);
3. load due items oldest first, find their inbox rows (with collapsed and replaced ones, `:334-352`), group by channel (`:315-319`);
4. per channel, leave out (`shouldSend`, `:450-467`): a category now off on that channel (including the channel switch); an item that went to the inbox and is gone (retracted, deleted); one that a later `key()` send superseded (`InboxNotification::supersedes`, `REF/src/Models/InboxNotification.php:429-438`); an `unless_read` item now read. Read items **stay** otherwise (docs `:133`);
5. collapse items of one row into the newest, with the row's current data (`:403-428,477-484`);
6. send one `NotificationDigest` through that channel; on success delete the channel's due items; on failure keep them for the next run, and the other channels and users still go (`:362-392`, `rescue`); when every item was left out, delete them and send nothing (`:373-377`; test `DigestTest.php:467`).

**Double-send protection:** only `withoutOverlapping()` (a cache lock on one scheduler) and delete-after-send. A crash between the send and the delete sends again next minute. No row claim, no lease.

**The digest notification** (`REF/src/Notifications/NotificationDigest.php`): items as plain arrays (`:33`), so it may be queued (docs `:235`); `via()` = the channels that held (`:42-45`); mail subject "You have :count new notifications" (`:81`), a lead "3 in Comments and 2 in Billing" when several categories (`:178-186`), sections in config order, newest first (`:133-148`), each with absolute URLs, avatar or initials, and a time formatted in the user's zone and locale (`:159-171,194-207`); `inbox_url` and `preferences_url` buttons, `null` hides them (`:235-254`); HTML and text views (`REF/resources/views/mail/digest.blade.php`, `digest-text.blade.php:1-30`; the HTML has its own dark-mode CSS). Apps override `buildMailMessage`, `toMail`, `inboxUrl`, `preferencesUrl`, or point `digests.notification` at a subclass (docs `:135-235`).

**Changes after holding:**
- Frequency change: the category's items move to the next digest of the new frequency; back to `instant` → next run (`Digest.php:186-227`; docs `:81`; tests `DigestTest.php:481,515`).
- Time zone change: every item moves (`Digest.php:201-205`); for a resolver-provided zone the app must call `Digest::reschedule(..., timezoneChanged: true)` (docs `:112-123`; test `DigestTest.php:497,536`).
- Pause, resume, hours change: items whose digest came due are released at the end of "do not disturb"; the others wait for their digest moved past it (`Digest.php:235-256`; `REF/src/Concerns/PausesNotifications.php:87,106`; tests `PauseTest.php:219,233,282,308,337,352,368`).
- Mute after holding, snooze, archive: not re-checked.
- User deleted: items deleted by the sender (`Digest.php:273-277`).

### B. What we have

- Category config with preference fields and `locked`/`optIn` (Stage 4 decision 4); no `digest` key.
- `inbox_preferences` with `settings` JSON and rows `(category, '*')` that `StoredPreferences` already skips (`OURS/src/inbox/preferences.ts:56`), so frequency rows fit the table with no migration; the read selects only `category, channel, enabled` (`inbox_manager.ts:2440-2446`) and would add `settings`.
- `channelVerdicts()` (`:2416-2438`) and `switchOff()` (`with_inbox_rules.ts:328-358`) are the place where a mail verdict becomes "hold" instead of "skip".
- The wire reserves `digest: false` and `frequency: null` (`OURS/src/wire.ts:633-660`), set at `OURS/src/inbox/preferences.ts:184,206` and the client store `OURS/src/client/core/preferences_store.ts:106,140`.
- A person's settings row for the pause (`pauseOwner`, `readSettings`, `activePause`: `preferences.ts:249-283`), read and written after a locked select with deadlock retry (`inbox_manager.ts:2589`, `#rewriteSettings`).
- A periodic-sweep precedent: `inbox:unsnooze` → `manager.wakeAll()` (`OURS/commands/inbox_unsnooze.ts:13-22`; `inbox_manager.ts:1845-1847`), documented as optional cron (`OURS/README.md:646-655`).
- A plain-JSON job contract for an app queue: `push.dispatch(send, job)` and `inbox.push.deliver(job)` (`OURS/src/types.ts:264-275,372-390`).
- `localeOf(owner)` exists, but only under `push` (`OURS/src/types.ts:318-321`; `OURS/src/push/push_manager.ts:647-648`).

**Missing:** the held-items table and model; the `digest` key, `digests` config; the frequency on the wire and in saves; holding in the mixin; the send id link (§1.3); the sender, its claim, its command; the digest notification and its mail; owner → notifiable resolution; time zone resolution and digest time math; reschedule on every change; test helpers.

### C. Proposal

- **Table** `inbox_digest_items` (name configurable as `digests.table`, created by the create stub and by an add stub for installed apps, as `inbox_preferences.stub` did): `id` increments; `notifiable_type` 100, `notifiable_id` 100, `tenant_id` 100 `NOT NULL DEFAULT ''`; `send_id` char(36) (the send id of §1.3, or a v7 of its own); `kind` (`digest` | `redeliver` | `push`, see §4); `channel` 100; `category` 100 nullable; `data` json (the message's `toData()`, or the job for `redeliver`/`push`); `unless_read` bool; `in_inbox` bool; `digest_at` and `send_at` (DATETIME, §8.2); `claimed_by` char(36) nullable and `claimed_until` nullable (§8.3); timestamps. Unique `(notifiable_type, notifiable_id, tenant_id, send_id, channel)`, index `(send_at)` and `(notifiable_type, notifiable_id, tenant_id)`.
- **Holding**, in `withInboxRules()` (decision D2): after the verdicts, for each digest channel the owner receives, ask "hold until when?" (frequency, pause, hours); when held, the channel's builder becomes "write the item in the message's transaction, answer `null`".
- **Sender** `inbox.digests.sendDue({ limit? })`: claim due owners, re-check, render, send through Facteur, delete; returns counts. Command `inbox:digests:send`. The app schedules it (§6).
- **Digest notification**: a Facteur class in the package (`InboxDigestNotification`) whose `asMailMessage()` builds a plain HTML + text mail without Edge, with `digests.notification` to swap in the app's subclass (the kit uses its MJML layout). Texts under `inbox.digest_*`, translated in `localeOf(owner)`.

---

## 3. Notification hours (P6)

### A. Reference

- Config `notification_hours: { enabled, days }`, default `07:00-22:00` every day (`REF/docs/preferences/notification-hours.md:19-35,46-49`). Users start with hours **off** (`:38`).
- Ranges `HH:MM-HH:MM`, 24 h (`REF/src/NotificationHours.php:29`); an empty list is a day without hours; a range that ends at or before its start runs past midnight; `00:00-00:00` is the whole day; at least one range in the week (`notification-hours.md:74`; `REF/src/Concerns/UpdatesPreferences.php:100-112`).
- `includes(time, zone)`: the local wall clock against today's ranges plus the tail of yesterday's overnight ranges (`NotificationHours.php:164-199`). `nextStart`: the earliest range start after the time, looking 8 days ahead (`:39,206-233`). DST is handled by the zone-aware clock (test `REF/tests/NotificationHoursTest.php:182-203`: Amsterdam spring, New York fall).
- **Do not disturb** = paused or outside the hours (`REF/src/DoNotDisturbSchedule.php:32-34`), both read from one query (`REF/src/Concerns/PausesNotifications.php:136-155`). `endsAt(t)` = `t` if allowed, else the end of the pause moved to the next hours (`DoNotDisturbSchedule.php:41-48,66-75`).
- **What it silences:** only categories in the preferences config that are not locked (`REF/src/DoNotDisturb.php:30-43`). Arrivals are stored and broadcast with `quiet: true`, no toast, sound, desktop alert or push (`notification-hours.md:78-85`; `REF/src/Concerns/RecordsNotifications.php:97`). Mail waits in the digest table even for `instant` categories and goes out at the next start, merged with any digest due then (`notification-hours.md:81`; `HoldForDigest.php:79`).
- A digest whose time falls outside the hours waits until they start (`Digest.php:94-95`; test `NotificationHoursTest.php:279,295`). Turning hours off releases held mail on the next run (`:326,337`).
- Saving hours locks the settings row and merges, so a concurrent change of another day survives (`UpdatesPreferences.php:330-400`; test `NotificationHoursTest.php:447`). Saving hours saves the browser's zone too (`:415`).

### B. What we have

The pause half: one settings row per person (`pauseOwner`, `preferences.ts:249-251`), quiet arrivals (`inbox_manager.ts:722-729`), push dropped when quiet (`:900-951`), `counts.pausedUntil` (Stage 4 decision 11). Nothing about hours or zones on the server. The client already formats times in a given zone (`OURS/src/client/ui/inbox_item.ts:238-256,515-520`).

### C. Proposal

- Config `notificationHours: false | { days }`. Stored under `settings.notification_hours = { enabled, days }` on the person's `('*','*')` row of tenant `''`, next to `paused_until`, via the existing locked read-modify-write.
- `#quietedByPause` becomes "quiet by do-not-disturb": one read of the settings row answers both; same exemptions as our pause (decision D10).
- Pure, unit-tested functions: `withinHours(hours, zone, at)`, `nextStart(hours, zone, at)`, `endsAt(pause, hours, zone, at)`.

---

## 4. `unlessReadWithin` (N7)

### A. Reference

- `InboxMessage::unlessReadWithin(int $minutes, array $channels)`; the inbox channel cannot wait (`REF/src/InboxMessage.php:378-389`); `getReadDelay($channel)` (`:560-563`).
- Mail and other Laravel channels: the notification must be `ShouldQueue` and use `InteractsWithInbox`, whose `withDelay()` delays those channels' jobs and records whether the inbox was meant to store it (`REF/src/Concerns/InteractsWithInbox.php:40-67`). When the job runs, the channel is **skipped** if the row was read, removed, or superseded by a later `key()` send (`REF/src/Listeners/ApplyDeliveryRules.php:41-58,80-87`), and the app's own `toMail()` runs then. A send without the queue, or without a channel that stores right away, throws (`:184-217`; tests `REF/tests/DeliveryTest.php:201-270`).
- Seeing or archiving does not count as reading (`REF/docs/notification-center/sending-notifications.md:114`).
- Push: `unlessReadWithin(..., ['push'])` delays the push job, which drops it if read, archived or gone (`REF/src/Push.php:170-189`; `REF/docs/notification-center/web-push.md:148-162`).
- With digests: a waiting channel that the digest also holds is held with `unless_read`, and left out of the digest once read (`Digest.php:92,466`; test `DigestTest.php:260`).

### B. What we have

Nothing. Push has the job contract (`PushJob`, `inbox.push.deliver(job)` re-reads the row and drops it if read, archived, gone, quiet or throttled: `inbox_manager.ts:971-985`). The Stage 5 survey proposed a "send at" seam on the push dispatch (`2026-12-03-etapa-5-levantamento.md:53`); it was **not built** (`PushJob` has no time: `OURS/src/types.ts:372-390`).

### C. Proposal

Use the same held-items table and sender as the delay mechanism (decision D7):
- `push` waiting: a held item of `kind = 'push'` whose `data` is the `PushJob`; when due, the sender calls `inbox.push.deliver(job)`, which already drops a read or archived row.
- A Facteur channel (mail) waiting: decision D7 picks between re-sending the class later (faithful: the app's own mail, built when the wait ends) and rendering a one-item digest from the inbox data (simple: same renderer).

---

## 5. Pause and mail (P4, the mail half)

Reference: during a pause, mail waits in the digest table and is sent at the end of the pause moved to the next hours (`REF/docs/preferences/pausing.md:22-36`; `Digest.php:94-95`); a digest due during the pause waits too. Push is dropped, never held (`web-push.md:164-168`).

Ours: mail goes out during a pause (Stage 4 decision 8, README `OURS/README.md:1086-1090`). Stage 6 removes that note: the same "hold until do-not-disturb ends" path serves pause, hours and digest. A class with no inbox message (mail only) cannot be rendered in a digest, so it still mails during a pause, as in the reference (`Digest.php:78-82`) — decision D8.

---

## 6. Scheduler options

| Option | What the app needs | What the kit has | Fit |
|---|---|---|---|
| (a) Ace command `inbox:digests:send`, run every minute by cron | a cron line or a process manager | PM2 and a deploy script (`KIT/../../AGENTS.md` "Gotchas", `deploy.ts`); no cron in the kit | Works everywhere; the package's existing precedent (`inbox:unsnooze`). Needs the claim of §8.3 if two hosts run it. |
| (b) A repeating job that calls `inbox.digests.sendDue()` | any scheduler: a durable `static schedule = { everyMs: 60_000 }` workflow, BullMQ repeatable job, `setInterval` in a worker | durable schedules with an idempotent run id per window and an embedded worker in the web process (`KIT/config/durable.ts:44-46`; `DURABLE/dist/src/scheduler.js:66-67`; `DURABLE/dist/providers/durable_provider.js:716-748`) | Best for the kit: one schedule, one step that calls the package. The run id dedupes windows across PM2 processes; the claim still guards against a slow run overlapping the next window (or use `overlap: 'skip'`, `scheduler.js:269-272`). |
| (c) A durable workflow per user that sleeps until the next digest | durable, and signals on every preference, pause, hours or zone change to wake or cancel the sleeper | `ctx.sleepUntil` exists (`DURABLE/skills/durable-workflows/SKILL.md:161-171`) | Poor: one long-lived run per user, a reschedule is a signal or a cancel-and-restart, held items still need a table for the re-checks, and the package would depend on durable. Not recommended. |
| (d) The package runs its own `setInterval` in the web process | nothing | — | Every web process ticks; no control over deploys; hidden. Not recommended. |

Recommendation (decision D6): the package exposes `inbox.digests.sendDue()` and the command (a); the kit runs it from a durable scheduled workflow (b), which satisfies "a digest is sent by a workflow in the kit". The README gives the cron line and a durable recipe.

Granularity: due times are whole minutes (hours and digests are `HH:MM`), but a zone like `Asia/Kathmandu` (+05:45) makes "hourly" fall at `:15` UTC; a one-minute tick covers every zone.

---

## 7. Time zones

**Where the zone comes from** (decision D4), in order, as the reference (`REF/src/Concerns/ResolvesPreferenceTimezones.php:28-42`):
1. an app hook `timezoneOf(owner)` (the kit has **no** zone column: `KIT/app/auth/database/migrations/1737139066942_create_users_table.ts:13` has `locale` only; `KIT/app/auth/models/user.ts:50`);
2. the browser's zone saved with the user's last frequency or hours change (`REF/js/preferences.ts:427-430,520-524`), in `settings.timezone` on the person's row;
3. a config default (`digests.timezone`, default `'UTC'`; the reference uses the app's zone).

The kit already reads the browser's zone from a `tz` cookie, validated with `Intl` (`KIT/app/core/middleware/inertia_middleware.ts:38,57-67`; written by `KIT/app/core/ui/app/notifications.tsx:146-148`). The package could also take the zone from the request when saving preferences (header or body).

**Validation:** `Intl.DateTimeFormat` with `timeZone` (see the block above). It also accepts fixed offsets like `+03:00`, which have no DST: decide whether to refuse them (recommend: refuse anything without a `/` except `UTC`, or accept and document). `Intl.supportedValuesOf` must not be used (no `UTC`).

**DST edges** (run, see the block above, and the reference's tests `NotificationHoursTest.php:182-203`):
- A daily time inside a spring gap (`02:30` in a zone that jumps 02:00→03:00) does not exist; Luxon moves it to `03:30`. Acceptable; test it.
- A daily time in the fall overlap (`01:30` twice) resolves to the second occurrence with Luxon. Acceptable; test it so a digest is not sent twice (the sender deletes after sending, and the next `digest_at` is computed from "now", so the second `01:30` is already past).
- Hourly digests in the fall-back hour: two local `01:00` hours → two hourly digests an hour apart in UTC; fine.
- Hours ranges are compared on the local wall clock (`HH:MM` strings), as the reference does.

**Luxon availability:** Luxon 3.7.2 is only a dev dependency of the package (`OURS/package.json:216`), on purpose: the runtime avoids importing it (`OURS/src/inbox/inbox_query.ts:95-105`). Lucid lists it as an optional peer (`OURS/node_modules/@adonisjs/lucid/package.json:121,130-131`); any app with Lucid date columns has it (the kit: `KIT/package.json`, `luxon ^3.7.2`). `Temporal` is not available without a flag (block above). Options in decision D9.

---

## 8. Database concerns (SQLite, Postgres, MySQL 8)

### 8.1 Index lengths

MySQL's cap is 3072 bytes per index key (utf8mb4 = 4 bytes per char). The proposed unique key `(type 100, id 100, tenant 100, send_id 36, channel 100)` = 436 chars = 1744 bytes. Same budget rule as `inbox_preferences` (`OURS/stubs/make/migration/inbox_preferences.stub:33-37`). No partial index (not on MySQL), no JSON SQL (the Stage 4 rule, plan "Global Constraints").

### 8.2 Times

- `send_at` / `digest_at` / `claimed_until`: **DATETIME** (`table.dateTime`), as `expires_at` of push (`OURS/stubs/make/migration/inbox_notifications.stub:125-126`), not TIMESTAMP: the pause can end 366 days ahead (Stage 4 decision 15) and a weekly digest adds up to 8 days, so TIMESTAMP's 2038 end is far, but DATETIME also avoids MySQL's session-zone conversion. The reference tests "after 2038" (`REF/tests/PauseTest.php:259`) because its pause is unbounded.
- Every comparison uses a JS-computed time through `sqlDateTime()` (`inbox_query.ts:98-105`), never the database's `NOW()`: it is the convention already, it makes fake clocks work, and SQLite stores strings compared lexically (the `yyyy-MM-dd HH:mm:ss` format sorts).
- `sqlDateTime` writes the **process's local time** on SQLite and MySQL (`inbox_query.ts:95-104`). Two processes with different `TZ` writing and reading the same table would disagree. Existing risk, but the sender is a new reader in another process (a worker); the README should say "same `TZ` for every process", or the new table stores UTC with an explicit conversion.

### 8.3 Concurrency of the sender

The sender may run in several processes at once: PM2 cluster with an embedded durable worker each, cron on two hosts, or a slow run overlapping the next tick.

- **Claim with a lease** (portable): `UPDATE items SET claimed_by = :token, claimed_until = :now+lease WHERE send_at <= :now AND (claimed_until IS NULL OR claimed_until < :now) AND (owner in the next N due owners)`, then `SELECT … WHERE claimed_by = :token`. Works on the three databases without `SKIP LOCKED`. MySQL may deadlock on the range update: retry as the other writers do (`RELOOKUP_ATTEMPTS`, `inbox_manager.ts:337`).
- `SELECT … FOR UPDATE SKIP LOCKED` (PG, MySQL 8): needs the lock held across the send (mail I/O inside a transaction) and a different path for SQLite. Not recommended.
- **Delivery guarantee** (decision D11): delete after a successful send (at-least-once: a crash between send and delete re-sends after the lease) or delete before (at-most-once: a crash loses the digest). The reference is at-least-once (`Digest.php:379-391`).
- **Per-owner grouping:** claim per owner (all of an owner's due items at once) so one digest per owner and tenant per run; batch owners (`limit`) so one run is bounded, like `wakeAll()`'s batches (`inbox_manager.ts:1845-1856`).
- **Holding is idempotent** through the unique key and an insert that ignores the conflict (the `#insertIgnore` pattern, `inbox_manager.ts:1552`).
- **Holding inside the send's transaction:** a rolled-back send must not leave a held item. The builder writes in `message.getTransaction()` when there is one (the mixin already reads there, `with_inbox_rules.ts:118-121,249`). On SQLite's single connection, a write outside that transaction would wait forever (same warning, `:118-121`).

### 8.4 Reschedule writes

Frequency, zone, pause, resume and hours changes update many items of one owner. One `UPDATE … WHERE owner AND category` per category, computed in JS (no SQL date math). Must not touch items currently claimed (or must update the claim's copy too): a reschedule during a send could re-send. Simplest rule: reschedule skips claimed rows; their send is already decided.

---

## 9. Interplay with every existing rule

| Rule | Reference | Proposed for ours |
|---|---|---|
| Preferences (category × channel) | Held only if the channel is on; re-checked at send: off since → left out (`Digest.php:368,452`) | Same. The verdict comes from `channelVerdicts()` at hold time (one read); the sender re-reads once per owner. |
| Channel switch (`('*', channel)`) | Left out at send (docs `:129`) | Same (`StoredPreferences.channelEnabled`, `preferences.ts:74-77`). |
| Locked category | No frequency, never silenced (`DefinesPreferenceCategories.php:100-102`; `DoNotDisturb.php:38-40`) | Same; locked never held. |
| Facteur `critical` | (no such thing) | Never held, like locked (the mixin's exemption, `with_inbox_rules.ts:242`). |
| Pause | Mail held until the end, then next hours (`pausing.md:32`) | Same; ends Stage 4 decision 8. |
| Mute | Muted send never held (`ApplyDeliveryRules.php:37-39`); mute after holding not re-checked | Same at hold (`wouldStore`, `with_inbox_rules.ts:238-241`). Re-check at send is cheap (`mutedGroups`, `inbox_manager.ts:2265`): decision D12. |
| `once()` | Repeated send never held | Same (`wouldStore` returns `false` first). |
| `key()` replacement | Superseded item left out (`InboxNotification.php:429-438`) | Needs the send id link (§1.3, D3). |
| Collapse / grouping | Items of one row shown once, newest, with the row's actors (`Digest.php:403-428`) | Same, via the link; actors line through our `:actors` texts (`OURS/src/i18n.ts:78-82`). |
| Snooze | Not checked | Not checked (D12). |
| Throttle | Not checked (throttle only quiets alerts) | Not checked; a throttled item still appears in the digest. |
| `quiet()` | Only alerts | Mail of a `quiet()` message is not held by that alone. |
| Read | Stays in digest except `unless_read` items (docs `:131-133`) | Same (D12). |
| Retract / delete | Left out when it went to the inbox (`Digest.php:456-458`) | Same, needs the link. |
| Inbox switched off for the category | `in_inbox = false`: a missing row does not mean removed (`Digest.php:123-133`) | Same: the mixin knows the inbox verdict (`MARK_INBOX_VERDICT`, `with_inbox_rules.ts:348-357`). |
| Push | Never held for a digest; dropped when quiet (`HoldForDigest.php:52-56`) | Already so (Stage 5 decision 16). Only `unlessReadWithin(['push'])` delays it (§4). |
| Tenant | No tenant on items | Items per owner and tenant; frequency per owner and tenant; hours, zone, pause per person (D1). |
| Class without the mixin | (Laravel listener sees every send) | Never held: mails at once even during a pause (README). |
| Class without an inbox message | Sent at once (`Digest.php:78-82`) | Same (D8). |

---

## 10. Client and UI

### A. Reference

- Response adds `frequencies` (offered, `instant` first), `notificationHours: { enabled, days } | null`; categories carry `frequency` or `null`; channels carry `digest` (`REF/src/Concerns/ListsPreferences.php:45-58,140-160`; `REF/js/preferences.ts:5-75,169-226`).
- Update takes `frequencies: { [category]: frequency }`, `timezone`, `notificationHours: { enabled?, days? }` (`REF/src/Http/Requests/UpdatePreferencesRequest.php:50-52,100-125`; `REF/js/preferences.ts:131-140`). The browser's zone goes with every frequency or hours change (`:520-524`).
- Table: a **Frequency** column after the channels when any category has one (`REF/react/src/NotificationPreferences.tsx:142-145`), a `<select>` per category named "{category}: frequency", disabled when no digest channel is on for it (`:230-246`; `frequencyApplies`, `REF/js/preferences.ts:273-276`).
- Hours editor below the table (`NotificationPreferences.tsx:324-431`): a switch, a row per weekday with a switch, From/Until time inputs per range, add and remove buttons; the last day with hours cannot be turned off (`isOnlyDayWithHours`, `REF/js/preferences.ts:290-292`); a new day copies the nearest earlier day's first range or 09:00–17:00 (`:294-300`); weekday names from `Intl` in the component's `locale` (`:278-281`).
- Labels (`REF/js/translations.ts:112-117,140-150`): `preferences_frequency`, `preferences_frequency_label`, `…_instant` "Instantly", `…_hourly` "Hourly digest", `…_daily` "Daily digest", `…_weekly` "Weekly digest", `preferences_notification_hours`, `…_description`, `…_start` "From", `…_end` "Until", `…_day` "Notification hours on :day", `…_off` "Notifications wait all day", `…_add` "Add hours", `…_add_label`, `…_remove`, `…_remove_label`.

### B. What we have

`<NotificationPreferences>` (`OURS/src/client/react/notification_preferences.tsx`, 576 lines), its pure table logic (`OURS/src/client/ui/preferences.ts`, 343) and store (`OURS/src/client/core/preferences_store.ts`, 495), with the column logic, the push device control, and an accepted but so far nearly unused `locale` prop (`notification_preferences.tsx:55-58`). Labels in `OURS/src/client/ui/translations.ts:153-177` (`inbox_preferences_*`); the kit gives pt and en through its `notifications.json` (`KIT/app/notifications/resources/lang/en/notifications.json:114-123`).

### C. Proposal

- Wire (`OURS/src/wire.ts`): `channels[].digest: boolean`; `categories[].frequency: InboxDigestFrequency | null`; top level `frequencies: InboxDigestFrequency[]` and `notificationHours: { enabled; days } | null`, **absent** when the feature is off (Stage 5 rule "feature off = key absent"); `PreferencesUpdate` gains `frequencies`, `timezone`, `notificationHours`. Widening `digest: false` / `frequency: null` is source-compatible for readers; a client must accept an older server without the new keys (Stage 4 learning "items from an older server").
- Store: optimistic set and rollback as today; frequency and hours saves carry the browser zone.
- Component: frequency column and hours editor adapted from the reference (credit header). The weekday names and the hours use `locale`; time inputs are `<input type="time">`.
- No shared-prop change is needed for hours: a quiet arrival already carries `quiet` (`wire.ts`, `RealtimeMessage`). Whether the bell says "outside your notification hours" is an open UI point (the reference shows only the paused line).
- Labels: about 15 new keys (`inbox_preferences_frequency*`, `inbox_preferences_hours*`), plus server keys for the mail (`inbox.digest_subject`, `inbox.digest_heading`, `inbox.digest_lead`, `inbox.digest_view_all`, `inbox.digest_footer`, `inbox.digest_manage`), each with an English fallback like `inbox.push_generic_title` (`OURS/src/push/payload.ts:19`). The kit adds pt and en.

---

## 11. Testing

**Time today.** Server tests run on the real clock: the pause tests use `Date.now()` offsets (`OURS/tests/inbox/pause.spec.ts:159`); one validator test overrides `Date.now` by hand (`OURS/tests/http/validators.spec.ts:47-56`); the throttle has a manager clock hook (`setClock`, `OURS/src/inbox/inbox_manager.ts:533,1179-1181`; used at `OURS/tests/inbox/throttle.spec.ts:459-460`). Client tests use fake timers (`OURS/tests/client/browser_alerts.spec.ts` and others).

**For Stage 6:**
- Pure functions (digest times, hours, `endsAt`) take `now` and a zone: no clock needed. Table-driven tests with the reference's cases (`DigestTest.php:587,608`; `NotificationHoursTest.php:101-203`), DST in Amsterdam, New York, São Paulo (no DST since 2019), Kolkata (+05:30), Kathmandu (+05:45), Lord Howe (30-minute DST).
- Holding and sending: `sendDue({ now })` takes an explicit time; holding reads one package clock that tests set. `node:test`'s `mock.timers` with `apis: ['Date']` works standalone (run above), which also moves `sqlDateTime(new Date())`. A Luxon-based module also reads `Settings.now` (not tried).
- Three databases: claims and reschedules under concurrency (two `sendDue` at once send one digest), deadlock retry on MySQL, index size, DATETIME round trip.
- Mail: the package has no `@adonisjs/mail`; the digest is sent through Facteur, so tests use `TestChannel('mail')` (`OURS/src/testing/channel.ts`), which records the built message. The kit tests with `mail.fake()` (`KIT/app/users/tests/unit/workflows/send_welcome_workflow.spec.ts:23`).
- Helpers to add in `./testing` (no `@adonisjs/*` import, `tests/build.spec.ts` guard): `assertHeldForDigest(manager, target, matcher, { times? })`, `assertNothingHeldForDigest`, `assertDigestSent(channel, target, matcher?)`, `assertNoDigestSent`, `assertDigestFrequency(manager, target, category, frequency)`, `assertWithinNotificationHours` / `assertOutsideNotificationHours` (reference: `REF/src/Testing/InteractsWithNotificationCenter.php:195-322,490-520`). Match on the untranslated title key and values as well as the text, as the push fake does (Stage 5 ledger, Task 7 ruling I-1).
- Reference tests as specification: `REF/tests/DigestTest.php` (44 tests), `NotificationHoursTest.php` (26), the digest parts of `PauseTest.php` (lines 67-368), the waiting-channel parts of `DeliveryTest.php` (72-270, 331, 502).

---

## 12. Kit adoption

**What the kit has:**
- Durable workflows for every side effect (`KIT/../../AGENTS.md:42,64`), Postgres store, BullMQ transport, embedded worker in the web process, consumers only in `web` (`KIT/config/durable.ts:15-62`). No schedule yet (no `static schedule`, `@Scheduled` or `schedules` in `app`, `config`, `start`). `cron-parser` 5.10.6 is resolvable next to durable.
- One notice with mail: the invitation, `team` category, `withInboxRules()`, inbox + mail + push, collapsing per hour (`KIT/app/users/notifications/member_invited_notification.ts:26-49`), sent per admin from a workflow step with `.retries(5)` and `.throwOnError(false)` (`KIT/app/users/workflows/notify_member_invited_workflow.ts:21-65`). Its mail is an Edge/MJML template in the admin's locale (`KIT/app/users/mails/member_invited_mail.ts:75-93`; `KIT/app/users/ui/emails/member_invited.edge`; layout `KIT/resources/views/components/email/layout.edge`; module templates copied by `KIT/adonisrc.ts:148-152`).
- Config: `team` offers `inbox`, `mail`, `push`; `account` locked (`KIT/config/inbox.ts:50-61`); `push.localeOf` reads `users.locale` (`:84-88`).
- Users have `locale` (string 8), no zone (§7). The browser zone is in the `tz` cookie (§7).
- Settings page: `<NotificationPreferences>` and `<AllowNotifications>` in a `SettingsSection` when `inbox.preferences` is on (`KIT/app/users/ui/pages/settings.tsx:72-85`).
- Mail tests with `mail.fake()`; Mailpit in compose for browser checks (`AGENTS.md` commands table).

**What the kit would show:** a Frequency column on the `team` row (Instantly, Hourly, Daily, Weekly), the notification hours editor, and a daily digest of invitations: "ten invitations are ten mails until digests" (Stage 5 plan, "Fora desta etapa") becomes one mail.

**Which workflow sends it:** a new `KIT/app/notifications/workflows/send_notification_digests_workflow.ts`, `static schedule = { everyMs: 60_000 }` (and `overlap: 'skip'`), one `ctx.localStep('digests', () => inbox.digests.sendDue())`. Its run records go into the retention policy of mail workflows (`KIT/config/durable.ts:9`). The kit's digest mail: a subclass of the package's digest notification whose `asMailMessage()` renders `notifications::emails/digest` with the MJML layout, in `user.locale`, with links to `/notifications` and `/settings`. `digests.notifiableOf` = `User.find(owner.id)`. Zone: the browser's (no column).

**Kit tests:** the workflow with `createTestEngine()` as in `send_welcome_workflow.spec.ts`, a held invitation, `mail.fake()`, a mocked clock; a functional test that saving "Daily" on `team` then an invitation holds the mail; stories for the frequency column and hours editor (empty, error, long text).

---

## 13. Open decisions

Each: options, recommendation, cost. ⚠ marks what changes what a package user gets or needs the author.

**D1. ⚠ Scope of frequency, hours and zone across tenants.**
- (a) Frequency per owner and tenant (like every preference, Stage 4 decision 2); hours, zone and the pause per person (tenant `''`). One digest per owner **and tenant**, with that tenant's links.
- (b) Everything per person, one digest merging tenants.
- **Recommend (a)**: consistent with Stage 4. Cost: a person in three tenants with daily digests gets three mails a day; the README says so.

**D2. ⚠ Holding only through `withInboxRules()`.**
- (a) The mixin decides in `shouldSend()` and its replaced builder writes the held item (§1.2). A class without the mixin never holds (mails during a pause, ignores frequency).
- (b) Also hold inside the inbox channel for classes without the mixin: impossible, the inbox channel cannot stop the mail channel.
- **Recommend (a)**. Cost: same limit as Stage 4's preferences; documented.

**D3. ⚠ Link from held item to inbox row.** Options in §1.3. **Recommend (a)**, the send id minted by the mixin and used by `store()` as the row id or the bump id. Cost: `store()` changes in four id sites (`inbox_manager.ts:751,1125,1522,1561`); after 20 later sends into one row the oldest held item cannot find its row and must be treated as "found, send it" (never drop mail on a lookup miss), which loses the retract rule for that rare case.

**D4. ⚠ Where the zone comes from.** **Recommend** hook `timezoneOf(owner)` → browser zone saved with frequency/hours saves → `digests.timezone` (default `'UTC'`), and a `inbox.digests.reschedule(target, { timezoneChanged: true })` for apps whose hook's answer changes. Refuse fixed offsets (`+03:00`). Cost: an app without a hook whose user never touched frequency or hours gets digests at 08:00 UTC; the kit relies on the browser zone.

**D5. ⚠ Who builds and sends the digest.**
- (a) The package sends through Facteur with its own `InboxDigestNotification` and an app hook `digests.notifiableOf(owner)` that returns the Facteur notifiable (`null` = forget the items); `digests.notification` swaps in the app's subclass; the default mail is plain HTML + text built in TypeScript (no Edge, no `@adonisjs/mail` import).
- (b) The package only hands the app a list of due digests (`for await (const digest of inbox.digests.due())`) and the app sends and confirms.
- **Recommend (a)** with the hook required when `digests` is configured (boot error otherwise). Cost: one more hook; the default mail looks plain; apps with branded mail write a subclass (the kit does).

**D6. ⚠ Scheduler.** **Recommend** `inbox.digests.sendDue()` + `node ace inbox:digests:send` in the package, the kit runs a durable schedule every minute (§6). No per-user workflow. Cost: apps without a scheduler must add cron; nothing is sent until they do (the README says so, and `inbox:push:check`-style `inbox:digests:check` could report "items overdue by more than 10 minutes").

**D7. ⚠ `unlessReadWithin` on a Facteur channel (mail).**
- (a) Re-send the class later: the held item stores the Facteur notification name, its params (must be JSON) and the channel; when due and still unread, the sender re-sends that class `.via({ mail })` to `notifiableOf(owner)`, marked so the mixin does not hold it again; the app registers its classes (`inbox.digests.register(Class)`) or the package resolves them by Facteur's `static options.name`. Faithful: the app's own mail, built when the wait ends (as Laravel's queued job does).
- (b) Deliver the waiting mail as a one-item digest rendered from the inbox data.
- (c) Store the built mail (`message.toObject()`) and send it compiled through `@adonisjs/mail` later.
- **Recommend (a)**. Cost: params must survive JSON (the kit's already do, `notify_member_invited_workflow.ts:11-15`), a class registry, a send path that bypasses holding; (b) is half the work but changes the mail the user receives; (c) ties the package to `@adonisjs/mail` internals and works for mail only.
- `push` waiting: held item with the `PushJob`, delivered by `inbox.push.deliver(job)` (no decision needed).
- Wait bounds: 1 to 10 080 minutes (a week), validated at build time (`E_INBOX_INVALID_MESSAGE`).

**D8. ⚠ Mail of a class without an inbox message during a pause or outside hours.** (a) Sent at once, as the reference. (b) Held as a "redeliver" item (D7a's machinery). **Recommend (a)** for Stage 6. Cost: a mail-only class mails during a pause; README.

**D9. ⚠ Luxon.** (a) Optional peer dependency, imported lazily only when `digests` or `notificationHours` is configured (boot error naming the package when missing). (b) Our own zone math on `Intl` (wall time → instant needs an offset search, about 60 lines, DST edges ours to get right). (c) Wait for `Temporal`. **Recommend (a)**: every Lucid app has it. Cost: a peer to declare; one more thing in the README.

**D10. ⚠ What notification hours silence.** (a) Like our pause: everything but locked and `critical` (Stage 4 decision 9). (b) Like the reference: only configured, non-locked categories. **Recommend (a)** for one rule. Cost: an uncategorized notice arrives quiet at night (and its mail, if held, waits).

**D11. ⚠ Delivery guarantee.** (a) At-least-once: claim with lease, send, delete; a crash after the send re-sends after the lease (default 10 min). (b) At-most-once: delete inside the claim, then send; a crash or SMTP failure loses it. **Recommend (a)**, the reference's behaviour, with Facteur's `.retries()` on the digest send. Cost: rare duplicate digest.

**D12. What the sender re-checks.** Reference: preference off, removed, superseded, `unless_read` and read. Extra cheap checks: muted since, item snoozed or archived. **Recommend** the reference's set plus "muted since" (one query per owner). Cost: a digest can show items the user already read or archived (as the reference).

**D13. ⚠ Frequency per category or per category × channel.** **Recommend** per category (reference; one select per row). Cost: an app with two digest channels (mail and SMS) cannot set them apart.

**D14. Default digest time and weekday.** `time: '08:00'`, `weekday: 'monday'`, `frequencies: ['hourly','daily','weekly']`, `channels: ['mail']`, as the reference. Validated at boot (`HH:MM`, a weekday name, a non-empty subset).

**D15. Hours limits.** Up to 4 ranges per day, `HH:MM-HH:MM`, at least one range in the week when enabled (reference), default `07:00-22:00` daily, off for every user until they turn it on.

**D16. Held-item hygiene.** Owner deleted: `notifiableOf` → `null` deletes its items; `inbox.digests.forgetOwner(target)` for account deletion (as `push.forgetOwner`, Stage 5 ledger Task 8 ruling m9); `inbox:prune` also deletes held items older than `pruneAfterDays` (a sender that never ran).

**D17. ⚠ Kit scope.** (a) `team` gets `digest: true`, hours on, the workflow, a branded digest mail, pt/en. (b) Digest only, no hours. **Recommend (a)**. Cost: the settings page grows by a column and an editor; stories for both. Also: Stage 4's decision 18 (the invitation also by mail) is still open with the author, and Stage 6's kit proof **depends on it**: without the invitation mail, the kit has no mail to digest.

**D18. Events.** `inbox:digest_sent { target, count, channels }` after a send, like `inbox:paused` (Stage 4 decision 13). Cheap; recommend.

---

## 14. Risks

1. **The link between held items and inbox rows** (D3). Ids change on key, collapse and wake; previous ids are capped at 20 and scanned over 200 rows. A wrong link drops a mail (read as "retracted") or shows the wrong message. Mitigation: a miss never drops; tests for key, collapse, wake, retract and import on the three databases.
2. **Duplicate or lost digests under concurrency** (D11, §8.3). Several web processes each run an embedded durable worker; cron may run beside it; a slow SMTP run overlaps the next tick; reschedules race the sender. Mitigation: claim with token and lease, reschedule skips claimed rows, a two-sender test on each database, deadlock retry on MySQL.
3. **Time correctness** (§7, §8.2). Zone resolution, DST gaps and overlaps, the local-time convention of `sqlDateTime` on SQLite and MySQL across processes, and fake clocks that must move both JS and the stored times. Mitigation: pure functions with table tests, explicit `now` in the sender, one package clock for tests, DATETIME columns, a README line on `TZ`.
4. `unlessReadWithin` re-send (D7a): params that do not survive JSON, a class renamed between hold and send, a send path that must not hold again. Mitigation: validate params at hold (`JSON.parse(JSON.stringify(p))` deep-equal), log and drop with the class name.
5. Holding writes on the send path: one more write per held channel inside the caller's transaction; on SQLite's single connection a write outside it hangs (the existing warning).
6. The kit's proof depends on an open decision (Stage 4 decision 18).
7. Scope: 2.5 weeks in the roadmap for P5 + P6 + N7 + UI. The reference's three test files are 70 tests; the hours editor is the largest UI piece since the toaster.

---

## 15. Inherited items

From the Stage 5 ledger (`OURS/.superpowers/sdd/2026-12-03-etapa-5-alertas-e-push/progress.md`) and plan:
- **"Ten invitations are ten mails until digests"** (Stage 5 plan, "Fora desta etapa"; Stage 5 survey §13 item 8, `2026-12-03-etapa-5-levantamento.md:594`): carried by Stage 6; the kit task must show one daily mail for a burst of invitations.
- **Stage 4 decision 18** still open with the author (ledger lines 5, "Note: Stage 4's decision 18 … stays OPEN"; `OURS/docs/superpowers/roteiro.md:43`). Stage 6's kit proof needs the invitation mail (D17).
- **Push "send at" seam** proposed in the Stage 5 survey (`:53`) was not built (`PushJob` has no time, `OURS/src/types.ts:372-390`): Stage 6 delays the push through the held-items table instead (§4C).
- **`localeOf` lives under `push`** (`OURS/src/types.ts:318-321`): the digest needs the same answer. Promote it to a top-level `localeOf` with `push.localeOf` kept as an alias (Stage 5 ruling m8 in the ledger introduced it for push only).
- **Final-review minors queued for "the final fix pass"** (ledger: "Final: minor (queued for the final fix pass): the refresh's save can move another owner's row … ; a disable() after an endpoint renewal keeps a cookie naming the old row"). Push, not Stage 6, but the ledger does not say they were fixed: check before Stage 6 starts and put them in Task 0 if open.
- **Note for the author:** `apps/web/.env.example` lacks the three VAPID variables (ledger, Task 8). Not Stage 6.
- **Manual half of Stage 5** (a real push service) is pending with the author (`roteiro.md`, "Estado", row 5). Not blocking Stage 6.
- Stage 4 README note "Only the inbox is paused … a later release holds them for a digest" (`OURS/README.md:1086-1090`) must be rewritten.
- The Stage 5 plan's deferred "an item critical that wakes from snooze during the pause arrives quiet" stays as is: hours follow the same rule.

---

## 16. Candidate tasks, in order

Each ends with something testable on its own.

0. **Inherited fixes.** The two push minors if still open; `localeOf` promoted to the top level with the alias. *Deliverable:* tests for both; README.
1. **Contract, config, migration.** `digest` on categories; `digests` (`table`, `channels`, `frequencies`, `time`, `weekday`, `timezone`, `notification`, `notifiableOf`, `inboxUrl`, `preferencesUrl`); `notificationHours` (`days`); boot errors; the `inbox_digest_items` table in the create stub and an add stub; `configure` publishes it; wire types (D1, D13, D14, D15). *Deliverable:* `defineConfig` tests, migration tests on three databases (unique key, index size, DATETIME round trip), type tests.
2. **Time module.** Zone validation and resolution (D4), next digest time, hours `within`/`nextStart`, `endsAt` with a pause; Luxon as lazy optional peer (D9). *Deliverable:* pure table-driven tests, DST cases, the reference's cases.
3. **Preferences server.** Frequency in `preferencesFor`/`setPreferences`; zone and hours saved on the person's settings row with the locked merge; `frequencies` and `notificationHours` in the response; validators; reschedule hook points (no items yet). *Deliverable:* HTTP and manager tests on three databases, concurrent hours saves.
4. **Holding.** Send id minted by the mixin and used by `store()` (D3); the builder that holds (frequency, pause, hours; D2, D8, D10); quiet arrivals outside hours in `store()`; reschedule on frequency, zone, pause, resume and hours changes; `assertHeldForDigest`, `assertNothingHeldForDigest`, `assertDigestFrequency`, `assertWithin/OutsideNotificationHours`. *Deliverable:* tests that a daily category holds mail and stores the inbox row; pause and hours hold an instant category; locked and critical never held; rollback leaves nothing.
5. **Sender.** Claim with lease (D11), per-owner re-checks (D12), render from the inbox data in `localeOf` and zone, `InboxDigestNotification` with the default HTML and text mail, `notifiableOf` (D5), `inbox:digests:send`, `forgetOwner`, prune, `inbox:digest_sent` (D16, D18); `assertDigestSent`, `assertNoDigestSent`. *Deliverable:* end-to-end tests through `TestChannel('mail')` with a mocked clock; two senders at once send one digest on each database; a failing send keeps its items.
6. **`unlessReadWithin`.** `InboxMessage.unlessReadWithin(minutes, channels)`; push delayed through a held `push` item and `push.deliver`; mail re-send per D7. *Deliverable:* read within the wait → nothing sent; unread → sent once; superseded or retracted → nothing; with a daily frequency → held with `unless_read`.
7. **Client.** Store and wire handling (older server tolerated), frequency column, hours editor, labels, browser zone on save. *Deliverable:* store and component tests, keyboard and screen-reader names, RTL.
8. **Documentation.** README sections (digests, hours, `unlessReadWithin`, scheduling recipes for cron and durable, `TZ`, the pause note rewritten), CHANGELOG, NOTICE credits. *Deliverable:* README mirrors compile (`tests/readme_mirrors.spec.ts`).
9. **Kit.** Config (`team` digest, hours on), the scheduled workflow, the branded digest mail in pt and en, `notifiableOf`, settings page, stories, codegen, tests with `createTestEngine` and `mail.fake()` (needs the answer to Stage 4 decision 18). *Deliverable:* kit suite green; a burst of invitations gives one daily digest in the test.
10. **Browser verification in the kit.** A separate worktree; set "Daily", send invitations, advance the clock (or set the digest time a minute ahead), see one mail in Mailpit in pt and en; hours editor round trip; quiet arrival outside hours. *Deliverable:* evidence file, as in Stages 4 and 5.

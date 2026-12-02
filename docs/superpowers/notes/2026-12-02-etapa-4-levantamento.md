# Stage 4 research: preferences (optional per app) and pause

Date: 2026-12-02. Read-only survey of the reference, our package, the installed Facteur and the kit.

> **Still unverified.** Nothing below was run. Items marked "verify" were read in source only:
> - Facteur's knex adapter against MySQL: the published `notification_preferences` stub indexes `text` columns (`user_id`, `tenant_id`, `notification_name`), which MySQL refuses without a key length. Not tried.
> - Facteur's `unique(['user_id','tenant_id','notification_name'])`: with `NULL` in `tenant_id` or `notification_name`, Postgres, SQLite and MySQL all treat the rows as distinct, so duplicates are possible. Reasoned from SQL semantics, not tested.
> - **Per-channel skip by a falsy `as<Channel>Message()`**: read in `notification_sender.mjs:26-40,145-153,304-312`. Not exercised in a test, and not checked on the batching path (`batching_sender.mjs`) beyond its call to `prepareMessage`.
> - That the Adonis container offers no "resolving any class" hook, so a global wrapper through Facteur's `notificationResolver` is not possible without monkey-patching. Not checked in `@adonisjs/fold`.
> - That Facteur's `deliverBy.if` must be synchronous. The resolver calls it inside a sync `invoke()` (`channel_resolver.mjs:41-47`), so a returned Promise would read as truthy. Not tested.
> - Hydration of the paused bell when a pause ends between the server render and hydration.
> - The kit's settings page and stories were read, not rendered.
>
> **Working tree note.** `OURS/src/client/core/inbox_store.ts` and `OURS/tests/client/inbox_snooze.spec.ts` have uncommitted edits by someone else while this was written. Every `inbox_store.ts` line number below is from `HEAD` (`be689c0`), read with `git show HEAD:`.

Path prefixes:
- `REF/` is the inertiaui clone (`.../scratchpad/inertiaui-notifications/repo`).
- `OURS/` is `/home/filipebraida/Work/workspace/adonis-notifications` on branch `feat/kit-adoption`.
- `FCORE/` is `OURS/node_modules/@facteurjs/core/dist` (2.3.0), `FADON/` is `OURS/node_modules/@facteurjs/adonisjs/dist` (2.1.1).
- `KIT/` is `/home/filipebraida/Work/workspace/adonisjs-starter-kit/apps/web` on branch `feat/adonis-inertia-notifications`.

Line numbers are for the files as they were on 2026-12-02.

---

## 0. Scope: the gap-map IDs of Stage 4

The roadmap row (`OURS/docs/superpowers/roteiro.md:30`) asks for: a category × channel table, locked and opt-in categories, "pause for 1 h", `<NotificationPreferences>`. Done when the kit has a preferences screen, turning a category off stops the send, and with no categories in the config nothing shows.

| ID | What | In the roadmap row? |
|---|---|---|
| P1 | Category × channel config (label, description, channels, group, locked, opt_in, digest), channel `via` mapping, `global_switch` | yes |
| P2 | `GET/POST /preferences`, `usePreferences`, `<NotificationPreferences>` | yes |
| P3 | `NotificationPreferencesChanged`, `NotificationsPaused`, `NotificationsResumed` events | **no**: not named, cheap, needed for parity |
| P4 | Pause with presets, Resume line, quiet arrivals, no toast/sound/push | yes |
| N10 | Shared-prop fields: `pause` (and whatever tells the client preferences exist) | implied |
| X1 | Assertions for preferences and pause | **no**: not named; every stage has shipped its helpers |

Out of scope, but the design must leave a seam:
- P5 digests and the `digest` key, frequencies, the digest-held mail of a pause (Stage 6).
- P6 notification hours (Stage 6). The reference treats "pause" and "outside the hours" as one "do not disturb" state (`REF/src/DoNotDisturb.php:199-238`).
- The `push` column and "push needs in-app" rule (Stage 5).
- Announcements skipping disabled categories (Stage 7, `REF/src/Models/InboxAnnouncement.php:461`).

---

## 1. Cross-cutting finding: our hook for per-channel skips

This decides how "turning a category off stops the send" can work on channels other than `inbox`.

**The reference** listens to Laravel's `NotificationSending` once per channel and returns `false` to skip that channel (`REF/src/Listeners/ApplyNotificationPreferences.php:19-24`, registered at `REF/src/NotificationsServiceProvider.php:158`). It sees every notification of the app, with or without its trait.

**Facteur** has no such hook:
- `shouldSend()` is one boolean for the whole send (`FCORE/facteur.mjs:51-61`). Stage 3's `withInboxRules()` uses it, so it can only skip everything (`OURS/src/inbox/with_inbox_rules.ts:60-77`).
- `notificationSending` is only an event emitted after the resolution (`FCORE/notifications/notification_sender.mjs:59-65,276`). Nothing reads a listener's answer.
- `deliverBy.if({ to, params })` is per channel but synchronous (`FCORE/notifications/channel_resolver.mjs:39-51`), so it cannot read the database. The gap map's "ship `deliverBy` helpers" idea (`OURS/docs/superpowers/notes/2026-12-01-gap-map-inertiaui.md:251`) only works with preferences already loaded on the notifiable.
- `.via()` bypasses the resolver entirely: no stored preference, no `critical`, no `deliverBy` (`channel_resolver.mjs:35`).

**What does work per channel:** the sender builds each channel's message with `notification['as' + Capitalized + 'Message'](ctx)` and **skips the channel when it returns a falsy value** (`FCORE/notifications/notification_sender.mjs:26-40`, `:153`, and `:312` for `prepareMessage`). That runs after `shouldSend()` on the same instance (`FCORE/facteur.mjs:51-61`), for `.via()` sends too.

So a mixin can:
1. In `shouldSend()`, read the recipient's preferences and pause once, and decide each channel.
2. Replace each `as<X>Message` on the instance with a wrapper that returns `null` for a channel that is off. `withInboxRules()` already replaces `asInboxMessage` on the instance (`with_inbox_rules.ts:154-158`).

The channel name is the method name with its first letter lowered back (`asMailMessage` → `mail`), the inverse of `capitalizeFirstLetter`. **Verify** this on the batching sender before relying on it.

**Recommended:** extend `withInboxRules()` with the per-channel preference check (one mixin, one read per send). Then the inbox channel's own `store()` applies the `inbox` choice by itself, like mute, so apps without the mixin still get "turning In the app off stops the inbox item".

**Cost:**
- Without the mixin, mail and other channels ignore the preferences. Stage 3 accepted the same for mute (`OURS/docs/superpowers/plans/2026-12-02-etapa-3-ciclo-de-vida.md:25`).
- Facteur's `fake()` records sends without calling `shouldSend()` for recipients (`FCORE/facteur.mjs:96-118`), so tests that fake Facteur never see the preference.

---

## 2. Preference model

### A. Reference

**Config** (`REF/config/inertia-notifications.php:83-99`, docs `REF/docs/preferences/setup.md:29-78`, `REF/docs/preferences/categories.md`)

Channels, under `preferences.channels`. Each one is a column of switches:
- `label` (defaults to the key).
- `via`: the Laravel channels it covers, defaulting to `[key]`. The default config has `inbox → ['inbox','database','broadcast']` and `mail → ['mail']`.
- `global_switch`: defaults to `true`.
- Parsed in `REF/src/Concerns/DefinesPreferenceCategories.php:22-43`. A `push` channel is appended while web push is on, unless one covers `push` (`:53-60`).
- A Laravel channel maps back to its preference channel with `channelFor()` (`:154-159`).

Categories, under `preferences.categories`, parsed at `DefinesPreferenceCategories.php:78-115`:
- `label`, `description`;
- `channels`: a subset of the channel keys, defaulting to all; it is intersected with the configured channels;
- `group`;
- `locked`;
- `opt_in`;
- `digest`: only true when the category is not locked and offers a digest channel.

Groups, under `preferences.groups`, parsed at `:168-185`:
- each has a `label` and a `description`;
- a group that a category names but the config does not list is labeled with its key and shown last.

Rules for keys and labels:
- Keys are at most 100 characters, and `*` is reserved (`setup.md:63`).
- Labels and descriptions go through the translator (`REF/src/Concerns/ListsPreferences.php` via `Toast::translate`).

Rules for categories:
- `locked` wins over `opt_in` (`categories.md:147`).
- Changing `opt_in` later only affects switches that a user never touched (`categories.md:145`), because no row means "default".

**Storage**: one table, `notification_preferences` (`REF/database/migrations/create_notification_preferences_table.php:22-39`).
- Columns:
  - `morphs('notifiable')`;
  - `category varchar(100)`;
  - `channel varchar(100)`;
  - `enabled bool null`;
  - `settings json null`;
  - timestamps.
- Unique key on `(notifiable_type, notifiable_id, category, channel)`.
- **No tenant column.**
- Row kinds (`REF/src/Models/NotificationPreference.php:238-244`, `REF/src/NotificationPreferences.php:31-41`):
  - `(category, channel)` is a choice;
  - `('*', channel)` is the channel's switch for every category;
  - `(category, '*')` holds the digest frequency in `settings`;
  - `('*', '*')` holds the user's own settings: `timezone`, `notification_hours` and **`paused_until`**.
- Every read is one query over the user's rows (`REF/src/NotificationPreferences.php:68-78`).

**How defaults resolve**
- `StoredPreferences::choice()` returns `stored ?? !opt_in`, and `channelEnabled()` returns `stored ?? true` (`REF/src/StoredPreferences.php:209-228`).
- `enabled(user, category, channel)` (`REF/src/Concerns/ChecksPreferences.php:236-251`):
  - true when the category is unknown, locked, or does not offer the channel;
  - false when the channel's global switch is off;
  - otherwise the user's choice.
- `allows(notifiable, notification, laravelChannel)` (`:274-289`) is true when any of these holds:
  - the notifiable is not a model;
  - no categories are configured;
  - no preference channel covers the Laravel channel;
  - the notification has no category.
- The category comes from `notificationCategory()`, and otherwise from the `toInbox` message (`DefinesPreferenceCategories.php:205-214`).
- `disabledCategories(user, channel)` (`ChecksPreferences.php:314-332`) gives the same answer in one read, for digests and announcements.

**What always sends** (`categories.md:222-230`):
- notifications without a category, or with one the config does not list;
- locked categories;
- channels that no preference channel covers;
- channels the category does not offer;
- on-demand notifiables.

A **channel switch only covers configured categories**, so a password reset (no category) still sends while email is off (`categories.md:182`).

**Writes** (`REF/src/Concerns/UpdatesPreferences.php:38-80`)
- The input is filtered first. Locked and unknown categories, unoffered channels (`:120-138`), channels without a switch (`:146-149`) and unoffered frequencies (`:157-166`) are dropped.
- Changes are computed against stored values and defaults (`:175-213`), then upserted on the unique key (`:225-258`).
- Settings (pause, hours, timezone) go through a locked read-modify-write of the `('*','*')` row, retried once for MySQL gap deadlocks (`:389-430`).
- `NotificationPreferencesChanged` is dispatched only when something changed, after commit (`REF/src/Events/NotificationPreferencesChanged.php:14-33`, `UpdatesPreferences.php:76-88`). Its payload is `categories`, `channels`, `frequencies` and `notificationHours`, each holding only the changed values (`REF/docs/preferences/php.md:92-102`).

**Skip per channel and interplay**
- Listener order (`REF/src/NotificationsServiceProvider.php:156-167`):
  1. preferences;
  2. delivery rules (mute, `once`/`key`, `unlessReadWithin`);
  3. digest hold, registered after boot so it sees what the others let through.
- A muted thread still lets through mentions and **locked categories** (`REF/src/Listeners/ApplyDeliveryRules.php:107-120`).
- With In the app off for the category, the inbox row is not stored. The `key()`/`once()` checks then only consult an existing row (`ApplyDeliveryRules.php:126-145`, `:157-180`).

**Tests:** `REF/tests/PreferencesTest.php:73-535` (listing, saving, locked and unknown ignored, global switch, events after commit, validation, skip per channel, `notificationCategory()` first, opt-in, locked, one query, unknown categories always send).

### B. What we have

- `categories` in `config/inbox.ts` is `Record<key, { label }>` (`OURS/src/types.ts:86`, resolved at `OURS/src/define_config.ts:180-218`). It serves the chips, per-category counts and `tabs`. There is nothing about channels.
- A message's category is `InboxMessage.category()`, else Facteur's `static options.category` through `.from(this)` (`OURS/src/inbox/inbox_message.ts:206-220`).
- Facteur's `critical` is read by `.from()` and by the mixin, and passes mute (`inbox_message.ts:209-218`, `with_inbox_rules.ts:146-151`, `OURS/src/inbox/inbox_manager.ts:1597-1606`). Stage 3 named it the stand-in for "locked" until Stage 4 (`.../plans/2026-12-02-etapa-3-ciclo-de-vida.md:25`).
- Owner tables use `tenant_id varchar(100) NOT NULL DEFAULT ''`, so the unique key holds without a tenant (`OURS/stubs/make/migration/inbox_lifecycle.stub:46-55`). That pattern carries over to a preferences table.
- The manager already receives the emitter and does not use it (`inbox_manager.ts:470`). The package emits no events today.

### C. Proposed shape

Config: a new optional block next to `categories`, off by default.

```ts
preferences: {
  channels: {
    inbox: { label: 'notifications.channels.inbox' },                       // via: ['inbox']
    mail:  { label: 'notifications.channels.mail', via: ['mail'], globalSwitch: true },
  },
  groups: { account: { label: '…', description: '…' } },
},
categories: {
  account: { label: '…', locked: true, group: 'account' },
  team:    { label: '…', description: '…', channels: ['inbox'], optIn: false },
},
```

- **Categories stay where they are.** The preference fields (`description`, `channels`, `group`, `locked`, `optIn`) are added to the existing `categories` entries, so a category has one key and one label for chips, counts and preferences.
- `via` names Facteur channel names (the keys of `config/notifications.ts` `channels`).
- `defineConfig` checks the config:
  - `via` and `channels` must name configured preference channels;
  - `*` is reserved;
  - keys are at most 100 characters;
  - `locked` and `optIn` are booleans.
- The table is `inbox_preferences`, not Facteur's (see §3):
  - columns: `notifiable_type`, `notifiable_id`, `tenant_id NOT NULL DEFAULT ''`, `category varchar(100)`, `channel varchar(100)`, `enabled bool null`, `settings json null`, timestamps;
  - unique key on `(type, id, tenant, category, channel)`; on MySQL that is 4 × 100 × 4 bytes + 5 = 1,605 bytes, which fits;
  - the reference's `*` rows carry over: `('*', channel)` is the global switch and `('*','*')` holds settings, including `paused_until`.
- **`settings` as JSON**: we do not query inside it (the Stage 3 rule "no database JSON functions" holds). `paused_until` lives there as an ISO string, as in the reference (`REF/src/Concerns/PausesNotifications.php:85`). This also avoids MySQL's 2038 `TIMESTAMP` cap.
- Check order inside the mixin and `store()` is in §7.

### D. Open decisions

See §11: D1 (storage), D2 (tenant scope), D3 (category key), D4 (config placement), D5 (unlisted categories and the global switch).

---

## 3. Facteur's own preferences

**Config** (`FCORE/options.mjs:15-36`, types `FCORE/types/preferences.d.mts`):
- `preferences.global.channels` defaults to every channel `true`.
- `preferences.categories[cat]` is `boolean | { channels }`. An object is **merged over the global defaults**, so a category default always names every channel (`options.mjs:25-29`).
- `preferences.enabled` is documented as "user preferences will not be taken into account", but **nothing reads it** (the only reference is `options.mjs:32`).
- The kit configures no `preferences` key (`KIT/config/notifications.ts`).

**Resolution** (`FCORE/notifications/channel_resolver.mjs:27-96`):
1. `via` given: only `via` counts (`:35`).
2. `deliverBy` booleans or a sync `if({ to, params })` (`:39-51`). The `preferences` argument in the type (`FCORE/types/options.d.mts:101-106`) is never passed.
3. `critical`: returns the `deliverBy` result and skips everything stored (`:55`).
4. Reads stored rows for `to.id` and the tenant: one query per recipient per send, whenever a database adapter is configured (`:60-64`). The kit configures one (`KIT/config/notifications.ts`).
5. Precedence, first defined wins (`:83-90`):
   1. tenant + identifier;
   2. tenant global;
   3. identifier global;
   4. user global;
   5. **category default (config only)**;
   6. config global.

   A `false` from `deliverBy` is final (`:79-82`).

**Storage** (`FADON/stubs/migrations/preferences.stub`; the kit has it as `KIT/app/notifications/database/migrations/1783197502001_create_notification_preferences_table.ts`, with `jsonb`):
- Columns: `user_id text`, `tenant_id text null`, `notification_name text null`, `channels json`.
- Unique key on `(user_id, tenant_id, notification_name)`.
- A row with `notification_name = null` is the user's global row, and one with a name is per notification identifier.
- No `notifiable_type`.
- No per-category row: the API's "category" scope **fans out at write time** over the identities discovered with that `options.category` (`FCORE/api/handlers/preferences.mjs:67-83`).
- `updatePreferences` **replaces** the row's `channels` JSON, with a read-then-insert inside a transaction and no lock (`FCORE/database/adapters/knex.mjs:101-123`).
- Reads use the adapter's own connection (`getWriteClient()`, `FADON/database.mjs:14-19`), outside any app transaction.
- `getPreferences` builds an empty structure from the **discovered** notifications (`FCORE/database/database.mjs:36-57`). The Adonis provider discovers `./app/**/*_notification.(ts|js)` at boot (`FADON/facteur_provider.mjs:22-25`, `FCORE/notifications/notification_discoverer.mjs`). Notifications living in `node_modules` are never discovered.
- An HTTP API exists (`GET/POST /notifications/notifiable/:id/preferences`, `FCORE/api/handlers/preferences.mjs:15-98`). It speaks in identifiers and Facteur channels, and has no labels, groups, locked or opt-in.

**What it can express**
- Per identifier × channel, and a user global per channel, each per tenant or global.
- `critical` bypasses all of it.

**What it cannot express**, or expresses wrongly for us:
1. **Per category.** A category switch has to be written onto every identifier of the category. A notification class added later starts at the default, so a user who had turned the category off silently receives it.
2. **The reference's global switch semantics.** A Facteur user-global `false` also silences notifications without a category, and tenant global beats a per-notification choice.
3. **Opt-in.** A category default of `false` is beaten by any user-global row that holds `true` for that channel (precedence 4 beats 5). Writing the "channel on" switch as `true` would turn every opt-in category on.
4. **Locked per category.** Only per class (`critical`).
5. **Several notifiable types.** There is only `user_id`.
6. **A unique key that holds.** Global rows with `NULL` columns can duplicate (verify), and the read-then-insert can race.
7. **MySQL.** The stub indexes `text` columns (verify).
8. **`.via()` sends.** They skip preferences entirely.
9. **Pause, settings, timezone.** It has none.

**Recommendation:** our own table is the source of truth, checked by `store()` (for `inbox`) and by the mixin (other channels). **Do not write Facteur's table.**
- Mirroring a category switch into Facteur's per-identifier rows would cover classes without the mixin. But it inherits problems 1, 3, 5 and 6 above, and needs the discoverer at write time.
- Keep it as a possible later "bridge" only if the owner wants mixin-less coverage (decision D1).
- Document that the kit's Facteur `notification_preferences` table is unused by the package. Facteur still queries it on every send.

---

## 4. HTTP and client store

### A. Reference

**Routes:** `GET /preferences` and `POST /preferences` sit in the inbox group, with the same prefix and middleware (`REF/src/NotificationsServiceProvider.php:213-214`, controller `REF/src/Http/Controllers/PreferencesController.php:18-41`).
- The routes **always exist**. With no categories they answer an empty list.
- The pause routes answer 404 while pausing is off (`REF/src/Http/Controllers/InboxController.php:48-49`).

**Payload:** both answer `NotificationPreferences::for(user)` (`REF/src/Concerns/ListsPreferences.php`, docs `REF/docs/preferences/custom-forms.md:369-419`). It holds:
- `channels[]`: `{ key, label, globalSwitch, enabled, digest, inbox, push }`;
- `groups[]`: only groups that have categories, in order;
- `categories[]`: `{ key, label, description, group, locked, channels: { [channel]: bool } (offered only; locked reads true), frequency }`;
- `frequencies`;
- `notificationHours`.

**Validation** (`REF/src/Http/Requests/UpdatePreferencesRequest.php:41-53`):
- one of `preferences`, `channels`, `frequencies` or `notificationHours` is required;
- the values are booleans;
- `timezone` must be a valid zone.

Unknown, locked and unoffered entries are ignored, not refused.

**Shared prop:** no preferences in it. The prop has `pause` (`REF/src/Concerns/SummarizesInbox.php:242-288`). The preferences load client-side when the component mounts.

**Store** (`REF/js/preferences.ts:464-718`, React `REF/react/src/usePreferences.ts:40-65`):
- One store shared by every component. `load()` on mount.
- `status` is `idle | loading | ready | error`.
- **Optimistic per switch:**
  - `wanted` holds the newest choice per cell;
  - `sending` holds at most one request per cell, so the server saves the newest value last;
  - `acknowledged` keeps saves that landed while a `load()` was in flight.
- Each POST carries **only that cell** (`bodyOf`, `:518-526`). The response updates only that cell (`:546-547`), because it can be older than another cell's save.
- On failure the store calls `onFailure`, drops the wanted value and shows the saved one, so the switch flips back (`:549-563`).
- `generation` drops answers for a previous user. `reset()` runs on user change (`:681-697`, wired in `REF/js/toast.ts:276,289`).
- The failure toast is `preferences_save_failed` (`REF/js/translations.ts:155`). A 419 shows only the generic error toast (`REF/docs/preferences/component.md:152-158`).
- Helpers:
  - `receives(cat, ch, channels)`: true for a locked category; otherwise the choice and the channel's switch must both be on, and push also needs in-app (`:262-263`);
  - `isDisabled` (`:270-271`);
  - `frequencyApplies` (`:274-276`).
- Tests: `REF/js/preferences.test.ts:89-560`. They cover order of arrival, undo on failure, sending a switch back to the server's value, keeping saves made during a load, and switching users.

### B. What we have

- The route group is in `OURS/src/http/routes.ts:69-91`, and `#ensureEnabled` gives the 404 pattern for actions that are off (`OURS/src/http/inbox_controller.ts:116-117`).
- `InboxChange` is action-based with `ids` (`OURS/src/wire.ts:234-255`).
- `ChangeResponse` is `{ change, counts }` (`:406-409`). Realtime has `changed` (`:443-445`).
- The client drops unknown actions in `isRealtimeMessage` (`OURS/src/client/core/realtime.ts:80-99`) and in the cross-tab reader (`OURS/src/client/core/cross_tab.ts`).
- Counts carry an `at` stamp and the client keeps the newest (`wire.ts:180-208`). `wakeAt` already rides on counts for a client timer (`:199-207`).
- Action failures become toasts through `action_error_toasts.ts`, with the `inbox_update_failed` text (`OURS/src/client/ui/translations.ts:129`).
- There is no preferences code on either side.

### C. Proposed shape

- `GET /preferences` and `POST /preferences` in the same group, as JSON. **Registered only when `preferences` is configured.** If they are registered anyway, they answer 404 like `#ensureEnabled` (decision D6).
- `PreferencesResponse` in `src/wire.ts` follows the reference's field names, minus `frequency`/`frequencies`/`notificationHours`. Reserve them as optional (`frequency?: null`) so Stage 6 adds them without a wire break.
- `POST` body is `{ preferences?: { [cat]: { [ch]: bool } }, channels?: { [ch]: bool } }`. VineJS: records of booleans, at least one key. Unknown keys are ignored, as in the reference.
- **No realtime for preference changes**, as in the reference: the panel does not show them. A second tab sees the new values on its next `load()`.
- The store goes in `src/client/core/preferences_store.ts`, framework-free and adapted from `REF/js/preferences.ts:464-718`.
- The failure text is a new key, `inbox_preferences_save_failed`, routed through the existing error-toast path.

---

## 5. `<NotificationPreferences>` (React)

### A. Reference (`REF/react/src/NotificationPreferences.tsx`)

**States**
- `status === 'error'`: a message and a Retry button (`:99-110`).
- No categories: an empty text when ready (`renderEmpty` or `preferences_empty`), else a spinner with `role="status"` (`:112-128`). So the component **shows "There are no notification preferences."** when the app has none.

**Table** (`:130-249`):
- `<caption class="sr-only">` holds `title`.
- `thead`: "Category", then one `<th scope="col">` per channel, plus "Frequency" when any category has a digest.
- The **global row** is its own `<tbody data-inbox-preferences-global>`, shown only when some channel has `globalSwitch`. It has a row header "All notifications" with a description, and a switch per channel with a switch.
- **One `<tbody>` per section** (`data-inbox-preference-group`). A group heading is `<th scope="rowgroup" colSpan>` (`:181-199`). Ungrouped categories come first.
- Each category row has:
  - `<th scope="row">` with the label, a locked badge ("Always on") and the description;
  - one cell per channel, empty when the category does not offer it.
- **Switch:** `<button role="switch" aria-checked={receives} aria-disabled={isDisabled || undefined} aria-label="{category}: {channel}">` with `data-inbox-preference="cat.ch"` (`:213-224`).
  - It is `aria-disabled`, not `disabled`, so it stays in the tab order (`REF/docs/preferences/component.md:349`).
  - `togglePreference` does nothing when disabled (`REF/js/preferences.ts:815-819`).
- The **frequency** `<select>`, named "{category}: frequency" and disabled when the frequency does not apply (`:229-246`), is **Stage 6, digest-only**.
- The push device control and device list (`:250+`) are **Stage 5**.
- The notification hours editor is **Stage 6**.

**Props:** `labels`, `classes` (table, head, group, row, label, description, badge, switch, select, time), `locale`, `renderCategory`, `renderGroup`, `renderChannel`, `renderEmpty` (`:26-41`, `component.md:198-243`).

**Translation keys** (`REF/js/translations.ts:106-158`, list at `REF/js/preferences.ts:720-767`). Keep for Stage 4:
- `title`, `category`, `toggle`, `locked`, `global`, `globalDescription`;
- `empty`, `loading`, `error`, `retry`, `save_failed`.

Digest-only, to leave out:
- `frequency`, `frequencyLabel`, `frequencyInstant|Hourly|Daily|Weekly`;
- all `notificationHours*`.

Push-only (Stage 5): all `push*`.

**Browser tests:** `REF/demo-app/tests/Browser/PreferencesTest.php:10-189`. They cover the switch per offered channel, groups, opt-in off, save → reload → the send stops, the keyboard, the global switch keeping per-category choices, and `usePreferences` sharing state with the component.

### B. What we have

- Shared styling pieces: `cn`, `tailwind-merge`, `classes.ts` tokens (`OURS/src/client/react/classes.ts`), and the `Icon` part (`OURS/src/client/react/parts.tsx`).
- Translation placeholders are `{name}` (`OURS/src/client/ui/translations.ts:44,53`), not `:name`.
- There is no switch primitive in the package.

### C. Seams to leave for later stages

- Keep `frequency: null` on categories and `digest` on channels in the payload. Leave the table's column logic (`preferencesTable`, `REF/js/preferences.ts:798-813`) able to add a column.
- Keep `push` and `inbox` flags on channels in the payload, so Stage 5 adds the "push needs in-app" rule (`REF/js/preferences.ts:255-256`) without a wire change.

---

## 6. Pause

### A. Reference

**Config:** `pause.enabled` defaults to `false`, and `pause.presets` defaults to `[30, 60, 120, 'tomorrow']` (`REF/config/inertia-notifications.php:159-162`).
- Presets are positive integer minutes or `'tomorrow'`. Anything else is dropped and duplicates are removed (`REF/src/Concerns/PausesNotifications.php:35-64`).

**Storage:** `settings.paused_until` (ISO, UTC) on the user's `('*','*')` preferences row (`PausesNotifications.php:85`). It is **per user, not per team context**.

**Time zone of "tomorrow":** computed **in the browser** as 08:00 the next day in local time (`REF/js/inbox.ts:1929-1944`, `pauseEnd` at `:1933`). The server only gets an absolute `until`.
- The browser tests cover year end and DST (`REF/js/inbox.test.ts:1635`).
- The menu shows each option's end time from the panel's clock, and a click counts from its own moment (`REF/js/notificationCenter.ts:155-156`).

**Routes:** `POST /pause { until }` and `POST /resume` (`REF/src/NotificationsServiceProvider.php:211-212`, `InboxController.php:355-374`).
- `until` is required, a date, `after:now` (`REF/src/Http/Requests/PauseNotificationsRequest.php:68-73`). There is no upper cap; the reference tests a pause past 2038 (`REF/tests/PauseTest.php:259`).
- Both routes answer `{ counts, change: { kind: 'pause', until|null } }` (`REF/src/Concerns/BroadcastsInboxChanges.php:154-157`, docs `REF/docs/preferences/pausing.md:82-107`). The change is broadcast to the user's other sessions.
- Both 404 while pausing is off.

**Shared prop:** `pause: { until, presets } | null`, where `null` means pausing is off (`SummarizesInbox.php:266,280-288`). The summary is read before the pause, so the client's revision rule never lets an old pause overwrite a newer broadcast (`:252-255`).

**Effect on send**
- `DoNotDisturb::silences(user, category)` is true only for a **configured, not locked** category while paused or outside the hours (`REF/src/DoNotDisturb.php:216-229`). So:
  - a notification without a configured category **is not quieted**;
  - with no categories configured, **a pause quiets nothing**;
  - a mention **is** quieted (no exemption in `silences`).
- The inbox row is still stored and broadcast, with `quiet` set (`REF/src/Concerns/RecordsNotifications.php:97`). There is no toast flash.
- Mail and other digest channels are **held in the digest table** until the pause ends (`REF/src/Listeners/HoldForDigest.php:75-84`, docs `pausing.md:20-28`). This needs Stage 6's table and command.
- Push is dropped while silent (`HoldForDigest.php:52-56`, `REF/src/Push.php:215`).
- Announcements arriving during a pause are fetched with `quiet` (`REF/src/Concerns/ReadsInboxWithSummary.php:59`).

**Effect on the client**
- Bell:
  - `aria-label` is `inbox_bell_paused` ":label, paused", wrapping the count label (`REF/js/notificationCenter.ts:825-831`, `REF/js/translations.ts:42`);
  - `data-paused="true"` and the `paused` icon (`REF/react/src/NotificationCenter.tsx:411-421`).
- Header "More actions" menu:
  - a `role="group"` labelled "Pause notifications", with one `menuitem` per preset showing its end time (`REF/react/src/InboxHeader.tsx:288-316`);
  - the menu exists when archive **or** pause is offered (`:96`).
- Paused line, inside an `aria-live="polite"` wrapper (`InboxHeader.tsx:328-337`):
  - the text is "Notifications paused until {time}";
  - a **Resume** button follows;
  - on resume, focus moves to the menu button or the panel (`:134-139`).
- Time format: today shows the time only, within 6 days the weekday, beyond that the date (`REF/js/inbox.ts:1969-1975`).
- Quiet arrivals: no toast, sound or desktop alert (`REF/js/realtime.ts:276`, `REF/js/browserAlerts.ts:279`).

**Store** (`REF/js/inbox.ts`):
- `pause(until)` and `resume()` are optimistic operations (`:1654-1661`). A pending operation wins over the server value (`:889-894`).
- `learnPause` keeps the newest by revision (`:922-926`).
- `watchPause` sets a timer to the end, capped at the maximum `setTimeout` and re-armed after it (`:897-920`).
- Tests: `REF/js/inbox.test.ts:1468-1671`.

**Expiry without a scheduler:** a past `paused_until` reads as no pause everywhere (`PausesNotifications.php:163-168`). The client timer clears the paused UI, and no job runs.

**Events:**
- `NotificationsPaused(notifiable, until)` fires on pause or on a change of the end.
- `NotificationsResumed(notifiable)` fires only when a pause was active.
- Both are dispatched after commit (`PausesNotifications.php:75-109`, `pausing.md:59-80`).

**PHP API:** `pause`, `resume`, `pausedUntil`, and `DoNotDisturb::active`/`endsAt` (`pausing.md:40-57`).
- `pause` throws for a time that is not in the future.
- A pause can be saved while pausing is off, and is ignored until pausing is on.

**Server tests:** `REF/tests/PauseTest.php:67-691`. Those without digests:
- `:140` locked mail is sent and not quiet;
- `:153` no toast, quiet;
- `:204` an ended pause is ignored;
- `:385` a past time throws;
- `:408` stored as UTC;
- `:443` saved while off;
- `:460` and `:479` events;
- `:491` endpoints;
- `:517` validation;
- `:531` 404 while off;
- `:547` broadcast;
- `:578`, `:592` and `:691` shared prop;
- `:602` revision order.

### B. What we have

- Quiet arrivals exist. `#deliver` sets `opts.quiet` when the send is throttled or `isQuiet()` (`OURS/src/inbox/inbox_manager.ts:658-685`). The broadcaster sends `arrived { quiet: true }` (`OURS/src/types.ts:184-187`, `OURS/src/wire.ts:440-444`). The client skips the toast (`git show HEAD:src/client/core/inbox_store.ts`, line 3463).
- The row has `quiet` and `throttled` columns (`OURS/src/inbox/models/inbox_notification.ts:88-92`).
- A wake timer from counts exists for snooze (`inbox_store.ts@HEAD:2824-2930`), a template for the pause timer.
- The header's "More actions" menu exists only while archive is offered (`OURS/src/client/react/inbox_header.tsx:214-221`, `:365-370`), and holds "Archive all" alone.
- `bellLabel` has no paused variant (`OURS/src/client/ui/notification_center.ts:58-72`).
- There is no `pause`/`paused` icon in `OURS/src/client/ui/icons.ts`.
- The time format for snooze (`snoozeTime`, exported from `OURS/src/client/core/index.ts:89`) can serve the pause line.

### C. Proposed shape

- Config: `pause?: false | { presets?: Array<number | 'tomorrow'> }`, default `false` (off), as in the reference. `actions.*` does not fit, since pausing is not an item action.
- Storage: `settings.paused_until` on our preferences table's `('*','*')` row, in the scope chosen by D2. A pause therefore needs the preferences table, but **not** the preferences config.
- Routes: `POST /pause { until }` and `POST /resume`, both 404 while pausing is off.
  - `until` must be in the future, capped like snooze at 366 days (Stage 3 decision 12). That is moot here because it is JSON, but it keeps the client honest.
  - The answer is `ChangeResponse` with a new `InboxChange.action: 'pause' | 'resume'`, `ids: []` and `until?`, broadcast with `changed`.
- Shared prop: `pause: { until: string | null; presets } | null`.
  - **Alternative:** `counts.pausedUntil`, which reuses the `at` stamp ordering for free, the way `wakeAt` does (decision D9).
- Send:
  - `store()` reads the pause with the preference read and sets `opts.quiet = true` (and `row.quiet`) when paused and the category is not locked or `critical`;
  - other channels: see D7.
- Client:
  - a `pausedUntil` selector and a timer;
  - `pause(until)` and `resume()` as optimistic operations, adapted from `REF/js/inbox.ts:887-926,1654-1661`;
  - `bellLabel(…, { paused })`, a `paused` icon, `data-inbox-paused` on the bell;
  - a paused line with Resume, and a pause group in the menu;
  - new keys `inbox_bell_paused`, `inbox_pause`, `inbox_pause_for`, `inbox_pause_tomorrow`, `inbox_paused_until`, `inbox_resume`, with `{label}`, `{duration}` and `{time}` placeholders.
- **Hydration:** the server renders "paused" from the prop. If the client's `Date.now()` is past `until` at hydration, the first client render differs. Compute "paused" from the prop's value plus a clock that starts at the server's `counts.at` until mount, the way `useMinuteClock` does for snooze (`OURS/src/client/react/notification_center.tsx:248`). Verify.

---

## 7. Where Stage 4 meets Stage 3 in our code

| Place | What changes |
|---|---|
| `src/inbox/inbox_manager.ts` `store()` (`:572-627`) | Right after the mute skip (`:594`): skip when `inbox` is off for the message's category. Before `#deliver`: read the pause. One read of the owner's preference rows covers both. |
| `#skipsAsMuted` (`:1597-1606`) | A **locked** category passes mute too, as in the reference (`ApplyDeliveryRules.php:113-117`). Today only `isMention()` and `isCritical()` pass. |
| `#deliver` (`:658-685`) | `quiet` also when paused, unless locked or critical. The `after('commit')` branch needs the same flag. |
| `wouldStore` (`:1573-1589`) | Unchanged in meaning (mute/once/key). Per-channel preferences are decided next to it in the mixin, not in `wouldStore`. |
| `src/inbox/with_inbox_rules.ts` | In `shouldSend()`, after the mute/once verdict: read the preferences for the owner, decide each channel, wrap each `as<X>Message` on the instance (§1). The owner comes from the inbox targets (`:125-129`). Stamp the decision on the message (like `MARK_CRITICAL`, `:146-151`) so `store()` does not read again. Fail open (`:62-74`). |
| `src/inbox/inbox_channel.ts` | No change. `inboxTargetOf` stays the one source of the owner (`:232-243`). |
| `src/http/routes.ts` | `/preferences` (GET, POST), `/pause`, `/resume`. |
| `src/http/shared_props.ts` (`:33-80`) | `pause`, plus `preferences: boolean` (or a URL) so the kit and the component know whether to render. |
| `src/client/core/inbox_store.ts` | Pause state, timer, operations, the new change actions. `realtime.ts:80-99` and `cross_tab.ts` must accept `pause` and `resume` (a Stage 3 rule, `.../plans/2026-12-02-etapa-3-ciclo-de-vida.md:39`). |
| `src/client/ui/*`, `src/client/react/*` | `inbox_header` (menu shown when archive or pause is on; paused line), `notification_center` (bell label and icon), new `preferences.ts` (ui), `notification_preferences.tsx`, `use_preferences.ts`. |

**The `.via()` limit:**
- The mixin derives the owner from `notificationTargets().inbox`. A send whose inbox target comes only from `.via({ inbox: { … } })` is invisible to it (`with_inbox_rules.ts:47-53`, `:122-130`).
- For preferences, the per-channel wrappers still run, but with no owner they cannot read anything. Such a send keeps every channel except `inbox`, whose `store()` checks on its own.
- A fallback to Facteur's `to.id` with the configured `notifiableType` and the send's tenant would cover the common case. Document whichever is chosen.

**Order of checks:**
1. Base `shouldSend()`. Its `false` wins.
2. **Mute** (whole send). Mention, critical and locked pass.
3. **`once`/`key`** (whole send), as in Stage 3.
4. **Preference per channel**. Critical and locked always send; uncategorized or unlisted categories always send. Fail open.
5. *Inbox channel only:* store → **throttle** → **pause**. The last two only make the arrival quiet; neither skips.
6. *Other channels during a pause:* see D7.

This is the reference's order: preference listener, then delivery rules, then the digest hold. A muted send and a preference-off channel both end skipped, so the order only matters for which check reads the database first.

---

## 8. "Optional per app"

- **Reference:** the preferences routes always exist. With no categories, `allows()` is true at once (`ChecksPreferences.php:276`), and the component renders the empty text (`NotificationPreferences.tsx:112-128`). The pause is separately off by default.
- **Roadmap:** "with no categories in the config, nothing shows."

**Proposal:**
1. Preferences are on only when `preferences` is configured with at least one channel and at least one category offers a channel. `defineConfig` resolves `preferences: null` otherwise.
2. When off, no `/preferences` routes are registered (or they answer 404, D6), the shared prop has `preferences: false`, and **`<NotificationPreferences>` renders `null`**, not an empty text (⚠ D8). The send path does no preference read at all.
3. Pause is independent. It is on only with `pause` configured. It needs the preferences table, but not categories (see D7 for which notifications it quiets).
4. **The kit switches it on:**
   - `preferences: { channels: { inbox: … } }` plus `locked`/`description` on its existing `categories` in `KIT/config/inbox.ts`;
   - `pause: {}`;
   - a migration;
   - the settings section;
   - `withInboxRules()` on its notification classes, though only `inbox` exists there today (§10).

---

## 9. Test helpers

**Reference** (`REF/src/Testing/InteractsWithNotificationCenter.php`):
- `assertPreferenceSet(notifiable, category, channel, enabled)` (`:150-168`) fails for an unknown category or an unoffered channel, so typos fail.
- `assertChannelPreferenceSet` (`:175-195`) fails for a channel without a switch.
- `assertNotificationsPaused(notifiable, until?)` (`:329-355`, to the second) and `assertNotificationsNotPaused` (`:356+`) both fail while pausing is off.
- Docs: `REF/docs/preferences/testing.md`, `REF/docs/preferences/pausing.md:109-137`.

**Ours:**
- `./testing` must not import `@adonisjs/*`. The helpers take a manager-shaped argument (`InboxAssertManager`, `OURS/src/testing/inbox.ts:5-13`), exported from `OURS/src/testing/main.ts`. `OURS/tests/build.spec.ts:102-116` guards that the entry reaches no client code.
- So the new helpers take `Pick<InboxManager, 'preferencesFor' | 'pausedUntil'> & { config: … }`. The names follow the reference: `assertPreferenceSet`, `assertChannelPreferenceSet`, `assertPaused`, `assertNotPaused`. They fail on unknown keys and while pausing is off.
- Facteur's `fake()` skips `shouldSend()`, so app tests of "category off stops mail" must send for real with the channel stubbed. Document it.

---

## 10. Kit

**Where the screen goes**
- `/settings` is `users.settings.index` (`KIT/app/users/routes.ts:38-41`), page `KIT/app/users/ui/pages/settings.tsx`.
- The page stacks `SettingsSection`s (`KIT/app/users/ui/components/settings_section.tsx`) with a `HelpLink` anchor each (`settings.tsx:35-70`, anchors in `KIT/app/help/enums/help_anchors.ts:17`).
- A "Notifications" section there is the smallest change. It renders `<NotificationPreferences>` from `adonis-inertia-notifications/react` (a package, not a module, so `DEPENDENCIES` in `KIT/eslint.config.js:7-15` is not touched). It shows only when the shared prop says preferences are on.
- The pause needs nothing from the kit beyond config: the bell is in both layouts (`KIT/app/core/ui/layouts/authenticated.tsx:60`, `admin.tsx:70`).
- Navigation: the user menu links `/settings` (`KIT/app/core/ui/app/navigation.ts:42-46`), so nothing new.

**Texts**
- The package texts come through `notificationTexts(t)` in `KIT/app/core/ui/app/notifications.tsx`, from `notifications.ui.*` in `KIT/app/notifications/resources/lang/{en,pt}/notifications.json`.
- New keys go there in both locales: the pause, the bell's paused label, and the preferences.
- Channel and category labels and descriptions are translation keys in `KIT/config/inbox.ts`, like `notifications.categories.*` today.

**Tests and stories**
- Functional specs: `KIT/app/notifications/tests/functional/notifications/{notifications,lifecycle,realtime}.spec.ts`.
- Stories: `apps/storybook/stories/screens/settings.stories.tsx` (states Admin, RegularUser, …) and `notifications.stories.tsx`.
- Browser scenarios follow the Stage 3 logs.

**Notifications and channels today**

| Class | Facteur channels | Inbox category | Notes |
|---|---|---|---|
| `PasswordResetRequestedNotification` (`KIT/app/auth/notifications/…:19-37`) | `inbox` | `account` | `key()`; no `critical`; the reset **mail** is sent separately with `mail.send` (`KIT/app/auth/workflows/send_password_reset_workflow.ts:31`) |
| `MemberInvitedNotification` (`KIT/app/users/notifications/member_invited_notification.ts`) | `inbox` | `team` | group, collapse, toast; sent to admins (`notify_member_invited_workflow.ts:27-31`) |
| `UserWelcomeNotification` (`KIT/app/users/notifications/user_welcome_notification.ts`) | `inbox` | `team` | the welcome **mail** is separate (`send_welcome_workflow.ts:32`) |

- `KIT/config/notifications.ts` has only `channels: { inbox }`, a Lucid adapter, and no `preferences`.
- No class sets Facteur `category` or `critical`, and none uses `withInboxRules()`.
- `KIT/config/inbox.ts` has the categories `account` and `team`, `categoryFilter: true`, a `team` tab and a `team` throttle. There is no tenant (`notificationTargets` returns only `notifiableId`, `KIT/app/auth/models/user.ts:77-79`).

**Consequence:** with today's kit, the table has **one column** ("In the app") and two rows: `account` (locked, since it is a security notice) and `team`. "Turning a category off stops the send" is then proven on the inbox alone. A mail column in the kit means moving a mail into Facteur's `mail` channel (D10).

---

## 11. Open decisions

⚠ marks a divergence from the reference.

**D1. Where preferences are stored.**
- (a) Our table `inbox_preferences`, checked by `store()` and the mixin.
- (b) Facteur's `notification_preferences` with a category fan-out.
- (c) Both, ours as truth and Facteur's as a mirror.
- **Recommend (a).** Facteur's table cannot express per-category, opt-in, notifiable type or a holding unique key (§3).
- Cost of being wrong:
  - (a) wrong: apps whose classes lack the mixin keep sending mail for a category turned off. A later bridge to (c) can be added without a migration of our table.
  - (b) wrong: silent sends after a class is added, and opt-ins flipped on.

**D2. ⚠ Tenant scope of preferences and pause.**
- (a) Per owner + tenant, like mute and every inbox read.
- (b) Per owner only, like the reference.
- (c) Preferences per owner, pause per owner + tenant.
- **Recommend (a) for preferences** (Stage 3 decision 4 precedent; the `tenant_id ''` default keeps single-tenant apps simple). **Recommend (b) for the pause**: "pause for 1 h" means the person, and the reference keeps it per user even with teams. (b) means a row with `tenant_id = ''` read in every tenant.
- Cost of being wrong: a user in two tenants sets choices twice, or a pause in one tenant does not quiet the other. Changing the scope later is a data migration.

**D3. Which category the check uses.**
- (a) `InboxMessage.category()`, else Facteur `options.category` (what `.from()` already does).
- (b) A `notificationCategory()` method first, then (a), as the reference does.
- **Recommend (b).** A mail-only class has no `asInboxMessage`, and it costs one optional method.
- Cost of being wrong: low. Mail-only classes are unchecked until the method exists.

**D4. Config placement.**
- (a) Preference fields on the existing `categories` entries, plus a top-level `preferences: { channels, groups }`.
- (b) A separate `preferences.categories`, as the reference does.
- **Recommend (a).** One key and one label per category, already used for chips and counts.
- ⚠ The config shape differs.
- Cost of being wrong: a later split is a config break before 1.0, which is cheap.

**D5. ⚠ What the global channel switch and the checks cover.**
- (a) As the reference: only configured categories. Unlisted categories and uncategorized notifications always send.
- (b) Every notification on that channel except critical.
- **Recommend (a).** Otherwise a password-reset mail could be switched off.
- Cost of being wrong: user surprise ("I turned mail off and still got one"). It is documented in the reference.

**D6. Routes when preferences or pause are off.**
- (a) Not registered.
- (b) Registered and 404, as the reference does for pause.
- **Recommend (b)** for both. One route list keeps codegen in the kit stable whatever the config says, and the reference does it for pause.
- Cost of being wrong: a stale `.adonisjs/` route index in the kit, or a 404 vs "route not found" difference only.

**D7. ⚠ What a pause does to mail and other channels before Stage 6.**
- (a) Send as usual. Only the inbox arrival is quiet.
- (b) Skip them, losing the mail.
- (c) Build a minimal hold now.
- **Recommend (a)**, with the seam named. The reference holds mail in the digest table (Stage 6). The gap map planned "quiet arrivals only at first" (`.../2026-12-01-gap-map-inertiaui.md:242`).
- Cost of being wrong: users get emails during a pause until Stage 6. (b) would lose mail permanently.

**D7b. ⚠ Which notifications a pause quiets.**
- (a) As the reference: only configured, non-locked categories. With no preferences config, nothing.
- (b) Every notification except critical and locked.
- **Recommend (b).** The roadmap makes pause independent of the optional preferences, and under (a) a kit without preferences would have a pause that does nothing.
- Mentions are quieted too, as in the reference. Stage 3's mention exemption is about mute, not alerts.
- Cost of being wrong: an uncategorized "your export is ready" arrives without a toast during a pause, which is arguably the point.

**D8. ⚠ The component without preferences.**
- (a) Render `null`.
- (b) The reference's "There are no notification preferences."
- **Recommend (a)**, because the roadmap says "nothing shows". Keep `renderEmpty` for apps whose choices are all locked.
- Cost of being wrong: trivial.

**D9. Where the pause rides on the wire.**
- (a) `pause` in the shared prop plus a `pause`/`resume` change.
- (b) `counts.pausedUntil`, ordered by the existing `at` stamp, like `wakeAt`.
- **Recommend (b) plus `pause.presets` in the prop.** Every response and realtime message already carries counts, and the newest-wins rule is already tested. The reference needed a revision dance for this (`SummarizesInbox.php:252-255`).
- ⚠ The field location differs.
- Cost of being wrong: the counts type grows a field that is not a count. Moving it later is a wire change.

**D10. A mail column in the kit.**
- (a) Inbox only (one column).
- (b) Move `MemberInvited` (or a new digest-able notice) to also send Facteur `mail`, so the table has two columns and the mixin is proven on mail.
- **Recommend (b), limited to `MemberInvitedNotification`.** The done-when "turning a category off stops the send" is only convincing with a second channel. It is the only kit notice that is not transactional.
- Cost of being wrong: Stage 4 is proven on the inbox only, and a mail regression shows up in Stage 6.

**D11. `account` locked or Facteur `critical`.**
- `locked: true` on the `account` category only affects the inbox config. Facteur `critical: true` on `PasswordResetRequestedNotification` also bypasses Facteur's own table.
- **Recommend both:** `locked` for the UI and the checks, `critical` for the class, since the reset notice must never be skipped.
- Cost of being wrong: none visible.

**D12. ⚠ Preferences on first render (SSR).**
- (a) Load on mount, as the reference does (spinner on the server).
- (b) The kit's settings controller passes `await inbox.preferences(ctx)` as a page prop, and the store hydrates from it.
- **Recommend (b) as an option, with (a) as the default.** The kit renders settings with SSR, and a spinner then a table jumps.
- Cost of being wrong: a layout jump on the settings page.

**D13. Events (P3).**
- `inbox:preferences_changed`, `inbox:paused`, `inbox:resumed` on the Adonis emitter, after commit. These are the package's first events; the emitter is already injected (`inbox_manager.ts:470`).
- **Recommend** shipping them, typed through a `declare module '@adonisjs/core/types'` `EventsList` augmentation in `src/types.ts:149`.
- Cost of being wrong: an event name change is a break.

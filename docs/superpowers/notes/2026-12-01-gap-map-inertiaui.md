# Gap map: adonis-inertia-notifications vs inertiaui/notifications

Paths: `REF/` = the inertiaui clone, `OURS/` = `/home/filipebraida/Work/workspace/adonis-notifications` (branch feat/kit-adoption). Sizes: S ≤ 1 day, M 2–4 days, L 1–2 weeks (one experienced dev).

## 1 + 2. Feature inventory and gap table

Each row says what the reference gives, then what ours has and what closing the gap takes.

### Toasts

| ID | Reference feature (what you get) | Ours | What it takes | Size | Deps |
|---|---|---|---|---|---|
| T1 | Server `Toast`: types default/info/success/warning/error/**loading**, custom types (`deployment`), description, duration/persistent (default 5–12 s, based on text length), `id` replace, `progress` 0–1, `image`, `icon`, `with` data, `dismissible`, `position`, named `toaster`, `configureUsing` defaults, server translation (`docs/toasts/options.md`) | **partial**: 4 types, description, duration/persistent, id, action | Extend `ToastData` in `wire.ts` and `Toast`. Add `Toast.configureUsing`, and translate titles through i18n the way the inbox does | S | – |
| T2 | Flash on redirect/Inertia response, shown once (`docs/toasts/flashing-from-laravel.md`) | **have** (`ctx.toast`, session flash, same-request page) | – | – | – |
| T3 | Toasts from JSON endpoints: middleware header, `withToasts()`, `toast.fromHeaders()` for raw `fetch` | **partial**: header on JSON, read from Inertia HTTP responses | Export `toast.fromHeaders(headers)` on the client and `response.withToasts()` on the server | S | – |
| T4 | `ToastAction`: url/post/put/patch/delete/external/newTab/event, plus `preserveScroll/State/only`, `keepOpen`, `altText`, `result` (`docs/toasts/actions.md`) | **partial**: has the first group, plus `toRoute` | Add visit options, keepOpen, altText, `result` (the result needs S1) | S | S1 |
| T5 | Browser `toast()`: info/success/warning/error/**loading**, `update`, `dismiss`, `promise` (with `unwrap`), `track` (for Inertia visits, with an upload progress bar), close reasons `onClose`/`onRemove`, dedupe counter "×2", `politeness`, `onClick` actions with spinners (`docs/toasts/browser-toasts.md`) | **partial**: show/4 types/dismiss/pause/resume | Toast store: add update, promise, track, dedupe, reasons, pending action state | M | T1 |
| T6 | Queue: `limit`, `overflow` queue/drop-oldest/hide, priority (error > warning, toasts with actions first), `durationScale`, `autoDismiss`, `persistentErrors`, `removeDelay` (`docs/toasts/configuration.md`) | **partial**: `maxToasts`, the oldest leaves first | Queue state (`visible/closing/queued`) in `toast_store.ts` | S | T5 |
| T7 | Error toasts for failed requests (403/419/429/5xx/network, override per status) | **missing** | Inertia `httpException`/`networkError` listeners in `inertia.ts` | S | T5 |
| T8 | `<Toaster>`: 6 positions, named toasters, stacked/expand, swipe, countdown bar, F8 hotkey, `aboveModals`, `components` per type, `renderToast`/`renderIcon`, `classes`, `icons` (`docs/toasts/toaster.md`) | **missing** (hooks only) | React component + DOM controller (see §3) | L | T5, Y1, Y2, I2 |
| T9 | `useToasts()` with `timer(id)`, `pause(reason)`, `state` | **partial** | Expose timer and state | S | T6 |
| T10 | `Toast::fake()`, `assertFlashed`, response `assertToast`/`assertNoToasts` | **missing** | Japa helpers: fake queue + response assertions | S | – |

### Notification center: server

| ID | Feature | Ours | What it takes | Size | Deps |
|---|---|---|---|---|---|
| N1 | `inbox` channel + `InboxMessage` (title, body, url, actions, icon, image, actor, category, group, with, toast) | **have**, plus `toRoute`, `from`, `useTransaction`, `quiet` | – | – | – |
| N2 | Translation in the reader's locale at read time | **have** (ICU via `@adonisjs/i18n`) | – | – | – |
| N3 | `key()` replace (moves to top as unread, unarchives, unsnoozes, clears the result) + `once()`; **key and once combined** (remembers every once key, `docs/notification-center/sending-notifications.md`) | **partial**: key and once each work, but they share one slot, so the last call wins | Store the once keys of a keyed row (JSON column or side table). Reset archive, snooze and result on replace | S | – |
| N4 | Teams/tenants (`for()`, a context resolver, `countsInContext`) | **have** (Facteur `.tenant()` + `resolveContextUsing`) | Optional: counts in another tenant | S | – |
| N5 | **Collapse** (`collapse(minutes)`): later sends update one row, `:actors` → "Sophie and 3 others", `actors`/`actorCount`/`total` | **missing** (columns `collapses_until` and `collapsed` already reserved in the stub) | Upsert on group key within the window, an actors list, the `:actors` placeholder, the wire fields | M | – |
| N6 | `mention()` gets through a muted thread | **missing** | Flag on the message, checked by the mute logic | S | S4 |
| N7 | `unlessReadWithin(minutes, channels)` | **missing** | Facteur has no delay. Use a delayed `@adonisjs/queue` job (or a durable sleep) that re-sends with `.via({mail:true})` if the item is still unread | M | queue |
| N8 | `Inbox::update/retract/complete/revertResult` by key **for every recipient**, or with a per-notifiable closure | **partial**: one target per call | Fan-out by `unique_key` across notifiables, `revertResult` | S | – |
| N9 | `Inbox::import` of past notifications (counted as seen, no alerts) | **missing** | `manager.import()` | S | – |
| N10 | Shared prop also holds `categories` counts, `categoryFilter`, `tabs`, `selectable`, `pause`, `push` | **partial**: counts, latestIds, revision, allowedActions | Extend `InboxSharedProp` as each feature lands | S each | per feature |
| N11 | Custom tabs (category + `data` match) and `category_filter` with per-category unread counts | **partial**: the list route accepts `category` | Config, a `GROUP BY category` count, a JSON `meta` filter (jsonb `@>` on PG, json_extract elsewhere), store support | M | – |
| N12 | Per-category throttle (no toast/arrival/push over the limit) | **missing** | `@adonisjs/limiter` in the channel. Mark the row as throttled (the reference has a `throttled` column) | S | – |
| N13 | Pruning | **have** (`inbox:prune` keeps unread; the reference deletes every old row) | – | – | – |
| N14 | Notifications page props (`Inbox::page`, scroll prop) | **have** (`inbox.page(ctx)`) | – | – | – |

### Item states and actions

| ID | Feature | Ours | What it takes | Size | Deps |
|---|---|---|---|---|---|
| S1 | read/unread, archive/unarchive, delete, complete with a result; the result is **declared per action** and saved automatically on success, plus revert | **partial**: `complete(id, action?, message?)` | `ToastAction.result()`. The client's runAction calls complete on success | S | – |
| S2 | Per-item **seen** (in view ≥ 1 s at ≥ 50%), batched to `POST /seen/items` (`REF/js/notificationCenter.ts` `trackSeen`) | **partial**: `markAllSeen`, batch `seen` | Client helper (IntersectionObserver). Batch already supports `seen` | S | – |
| S3 | **Snooze** (Later today/Tomorrow 9:00/Next week), Snoozed tab, `unsnooze` command brings it back as new | **missing** (`snoozed_until` reserved) | Routes, filters, counts that exclude snoozed rows, batch support. Return: filter at read time (no scheduler) plus an optional delayed queue job per snooze that bumps the row and broadcasts it | M | queue (optional) |
| S4 | **Mute threads** (`inbox_mutes`); muting skips **every channel** unless a mention or a locked category | **missing** | Table + routes. Facteur has no pre-send hook that sees the message, so ship a `deliverBy.*.if` helper (`unlessMuted(group)`) and have the inbox channel skip it | M | – |
| S5 | Mark all read/seen/archive (category-scoped, `before` + `ids`) | **have** | – | – | – |
| S6 | `/batch` ≤ 100 ids: read, unread, seen, archive, unarchive, snooze, unsnooze, delete | **partial**: no snooze/unsnooze | Comes with S3 | S | S3 |
| S7 | `actions` config (snooze/archive/mute/delete → 404) + `selectable` | **partial**: unread/archive/delete/complete flags | Add snooze, mute, selectable | S | S3, S4 |

### Grouping, preferences, announcements, push

| ID | Feature | Ours | What it takes | Size | Deps |
|---|---|---|---|---|---|
| G1 | Client-side grouping by group key ("Show 2 more") | **missing** (`group_key` stored) | Pure function + UI | S | U1 |
| P1 | Category × channel matrix: label, description, `channels`, `group`, **locked**, **opt_in**, `digest`; channels map to several transports (`via`) and have a `global_switch` (`docs/preferences/setup.md`) | **missing**. Facteur stores **global** and **per-notification-identifier** prefs (`notification_preferences`); config category defaults only; `critical` bypasses (`dist/notifications/channel_resolver.mjs`) | Our category config. Writing a category switch updates Facteur rows for every identity of that category (`discoverer.getNotificationIdentities()` returns the `category`). locked → `critical`, opt_in → a config category default of `false`, channel switch → Facteur global | L | – |
| P2 | `GET/POST /preferences`, `usePreferences`, `NotificationPreferences` table (switches, groups, frequency selects) | **missing** | Endpoints + store + component | M | P1, U0 |
| P3 | `NotificationPreferencesChanged`, `NotificationsPaused/Resumed` events | **missing** | Emitter events | S | P1, P4 |
| P4 | **Pause** with presets (30/60/120 min, tomorrow), Resume line, `quiet` arrivals, no toast/sound/push | **missing** | Column/table for `paused_until`, routes, shared prop, quiet on send | M | P1 (holding mail needs P5) |
| P5 | **Digests** hourly/daily/weekly in the user's timezone; held items table; `send-digests` every minute; digest mail; `reschedule` | **missing** | `digest_items` table. A `deliverBy.mail.if` helper that holds instead of sending. A sender as a durable workflow or a repeating queue job. A digest notification via Facteur mail | L | P1, scheduler |
| P6 | **Notification hours** per weekday (ranges over midnight), emails wait, quiet arrivals | **missing** | Store, validator, `within/next` logic, UI rows | M | P5 |
| A1 | **Announcements** (`docs/notification-center/announcements.md`): audiences (closures/classes, checked on every read), expiry, per-user state table, categories/tabs/context, broadcast on a public channel | **missing** | 2 tables. Merge into list/counts (UNION + cursor), state routes, audience registry, Transmit channel | L | N11 |
| W1 | **Web push**: VAPID command, `push_subscriptions`, service worker route, subscribe/unsubscribe/devices, `usePush` reasons (insecure/home-screen/blocked/brave…), device list, logout removal, Declarative Web Push payload, `/{id}/open`, `push()` on the message, check/test commands, `hosts` allowlist, fake (`docs/notification-center/web-push.md`) | **missing**. Facteur ships `webpushChannel` (the `web-push` library; subscriptions come from `notificationTargets`) | Subscription table + routes. Our SW file. `notificationTargets().webpush` reads the stored subscriptions. Payload from the InboxMessage. Push device UI | L | P1 (push column), U0 |
| B1 | Browser alerts: tab title count, app badge, desktop notifications from the last-focused tab, sound | **missing** | Client only. Reuse the cross-tab channel to pick a leader tab | M | – |

### Realtime, i18n, styling, testing, commands

| ID | Feature | Ours | What it takes | Size |
|---|---|---|---|---|
| R1 | Broadcast arrivals + changes to other sessions, cross-tab, polling, refresh on reconnect | **have** (Transmit; better, see §4) | – | – |
| R2 | `arrivalToasts` requested/all/none; opening the panel closes item toasts; one toast id shared by flash and realtime | **missing** (`item.toast` stored, never shown) | Store hooks | S |
| R3 | `onArrival(item)` callback, `inboxStore.onChange` | **partial** (`onChange`) | Add onArrival | S |
| I1 | ~138 client strings, `setTranslations` (placeholders or functions), `labels` prop per component (`REF/js/translations.ts`) | **missing** | Comes with the UI | S |
| Y1 | `theme.css` tokens, dark mode, `shadcn.css`, `classes` + tailwind-merge, `data-*` hooks, CSS vars | **missing** | Comes with the UI | M |
| Y2 | Icons: built-in Heroicons paths, `icons` prop, `setIconResolver(icon, context)` | **missing** | Small module | S |
| X1 | `InteractsWithNotificationCenter`: assertInboxMessage/Missing/MarkedRead/Unread/Archived, preference, digest, pause and push assertions | **missing** (Facteur `fake()` stops every channel) | Japa plugin/helpers per area | M |
| C1 | Commands: install, make:inbox-notification, vapid, check-push, test-push, send-digests, unsnooze | **partial**: configure, make:inbox-notification, inbox:prune | Add with W1, P5, S3 | – |
| V1 | Vue 3 package with the same components | **missing** | Port after React stabilises | L |

## 3. The reference UI, in detail (React, `REF/react/src`)

**Dependencies:** `@inertiaui/vanilla` ^1.7 and `tailwind-merge`. No Radix or Headless UI.

**Popover:** the panel and menus use the native Popover API (`popover="auto"`, which gives light dismiss and Escape).

**Vanilla helpers used:**
- `positionTopLayerPopover`, `autoUpdateTopLayerPopover` and `isRightToLeft` for the panel (`REF/js/notificationCenter.ts:538`).
- `createPopoverController({ menu: true, position: { placement: 'bottom-end', offset: 4 } })` for the "More actions" menu (`InboxHeader.tsx`).
- `createTooltipController`, `animate`, `cancelAnimations` and `prefersReducedMotion` for tooltips (`REF/js/overlay.ts`).
- `createAnnouncer` and `prefersReducedMotion` for toasts (`REF/js/toaster.ts`).
- `replacePlaceholders` for translations.

### Components

**`NotificationCenter.tsx` (518 lines)**
- Wrapper: `<div data-inbox class="inline-flex">`.
- Bell: a `<button popoverTarget aria-haspopup="dialog" aria-expanded aria-controls data-inbox-bell data-paused>`. Its `aria-label` comes from `bellLabel()`, e.g. "Notifications, 3 new, paused". Inside: the `bell`/`paused` icon and an `aria-hidden` badge (count, dot or none; `maxCount` 99 → "99+").
- Panel: `<div popover="auto" role="dialog" aria-labelledby tabIndex=-1 data-inbox-panel onKeyDown={handleListKeydown} onClickCapture>`. Its parts, top to bottom:
  1. `InboxHeader`.
  2. The scroller `[data-inbox-scroller]`, with `role="tabpanel"` when there are tabs and `aria-busy`. It holds an `aria-live` row with the "N new" pill, then the content.
  3. `SelectionBar`.
  4. The footer `Link` "View all" (`href`).
- Content states:
  - loading: `role="status"` with a spinner and sr-only text;
  - error: `role="alert"` text + `[data-inbox-retry]`;
  - empty: `[data-inbox-empty]` icon + text by filter;
  - items: `<ul role="list">` of `ItemGroup`, followed by either a "more failed" retry or an IntersectionObserver sentinel that calls `loadMore`.
- Props: `labels, badge, count ('unseen'|'unread'), maxCount, href, icons, iconResolver, classes, locale, group, snooze(now)→options, placement, open, onOpenChange, onItemClick, onAction`. The two event props can `preventDefault()`.
- Render props: `renderItem(item, now, props)`, `renderEmpty(filter)`, `renderTrigger`, `renderBadge`, `renderHeader`, `renderTab`, `renderLoading`, `renderError({more, retry})`, `renderFooter({href, close})`.
- Mount wiring:
  - `keepFocus` moves focus to the next item when the focused one leaves.
  - `holdArrivals` keeps realtime items behind the pill while the panel is scrolled.
  - `trackSeen`.
  - `createNotificationCenterController` handles placement, focus into the panel on open, close on focus-out, and the end-of-list observer.
  - `router.on('navigate')` closes the panel.
- On narrow screens (<40rem), theme.css sets `--inbox-layout: sheet` and the panel becomes a bottom sheet at 85% of the screen height.
- Selection is cleared during render whenever the `filter|category|open` key changes.

**`InboxHeader.tsx` (394 lines)**, shared by the panel and the page.
- Header row: an `h2` (the panel's `titleId`) and "Mark all as read" (`aria-disabled` at 0).
- "More actions" menu button (`aria-haspopup="menu"`, wrapped in a Tooltip), which opens a `role="menu"` popover. The menu holds:
  - "Archive all" (`role="menuitem"`);
  - a `role="separator"`;
  - a `role="group"` of pause presets, each showing its end time.
- An `aria-live` paused line with Resume. After Resume, focus goes to the menu button.
- Tabs:
  - In the panel: `role="tablist"` / `tab` / `aria-selected` with a roving tabIndex. Arrows, Home and End move between tabs, mirrored for RTL (`tabForKey`).
  - On the page: Inertia `Link`s with `aria-current="page"`.
- Category chips: a `role="group"` of buttons with `aria-pressed` (links on the page), each with its unread count.

**`NotificationItem.tsx` (348 lines)**
- Root: `<div data-read data-archived data-selected>`.
- Leading area (a `label` when the item is selectable): the media (avatar `img`, then the resolved icon, then the actor's initials, then the `notification`/`announcement` icon). Over it, a checkbox (`data-inbox-select aria-keyshortcuts="X"`) that shows on hover. Next to it, an unread dot.
- Body:
  - the title, with sr-only "Unread:" and "Announcement:" prefixes; a link (`data-inbox-link`) when there is a url;
  - body text, image;
  - actors: stacked avatars + text;
  - `<time title=absolute>` with the relative time, or "Snoozed until" (`[data-inbox-snoozed-until]`);
  - a "Thread muted" note;
  - the result (`[data-inbox-result]`), **or** the actions: links or buttons with `aria-busy` and a spinner while running, where the first action is styled as primary;
  - an inline snooze-options group, which takes focus when it opens.
- Controls (each in a `Tooltip` that shows its key):
  - read/unread (U);
  - snooze (H, `aria-expanded`);
  - mute (only when the item has a group);
  - archive (E);
  - delete.
- Each control is named "Archive: {title}", using the `itemControl` label.

**`ItemGroup.tsx` (106 lines)**
- Each item is an `<li tabIndex=-1 data-inbox-item data-inbox-id data-read data-seen data-archived data-announcement>`. It renders `renderItem` or `NotificationItem`.
- A group toggle ("Show N more" / "Show less", `aria-expanded`) reveals a nested `<ul>`.

**`SelectionBar.tsx` (167 lines)**
- `role="group"` labelled "Selection".
- A select-all checkbox (indeterminate when partly selected) and an `aria-live` "N selected" count.
- Icon buttons `[data-inbox-batch=action]` from `selectionActions(filter, allowedActions)`:
  - read, unread;
  - snooze, or unsnooze in the Snoozed tab;
  - archive, or unarchive in the Archived tab;
  - delete.
- A clear button.
- The snooze choices open below the bar and take focus.
- `inboxStore.batch` splits the selection into chunks of 100.

**`NotificationList.tsx` (328 lines)**
- `<div data-inbox-list tabIndex=-1>` with the same keyboard and click capture as the panel, plus the same header, new-arrivals pill and selection bar.
- The list is Inertia `<InfiniteScroll data buffer manual preserveUrl as="ul">`, with an optional "Load more" button.
- Filter and category come from the URL (`listScope`/`listHref`).

**`NotificationPreferences.tsx` (440 lines)**
- `<table>` with an sr-only `<caption>`. `thead` has one column per channel and an optional Frequency column.
- A global `tbody` (`[data-inbox-preferences-global]`), then one `tbody` per group with a `th scope="rowgroup"`.
- Category rows: a `th scope="row"` with the label, an "Always on" badge for locked categories and the description.
- Switches are `<button role="switch" aria-checked aria-disabled>`. They stay focusable when disabled.
- A frequency `<select>`.
- A push device control (`data-state` = off/on/busy/blocked/home-screen/insecure/brave/failed, with an `aria-live` status), the list of other devices, and notification-hours rows (one group per weekday).
- Render props: `renderCategory`, `renderGroup`, `renderChannel`, `renderEmpty`.

**`Toaster.tsx` (328 lines, controller in `REF/js/toaster.ts`, 814 lines)**
- Portal into a host `div` that can move into the topmost modal `<dialog>` or a dialog popover.
- Markup: `<section aria-label="{label} (F8)" tabIndex=-1>`, then one `<ol data-position>` per position, with `<li tabIndex=0 data-toast-id data-type data-state data-dismissible aria-busy>` per toast.
- Toast body:
  - an icon (or an image);
  - the title, with an sr-only type label and a "×N" count;
  - the description;
  - a `role="progressbar"`;
  - actions (link or button);
  - a dismiss button.
- Two sr-only live regions (polite and assertive) feed `createAnnouncer`. Errors are announced assertively.
- The controller handles:
  - stack measurement through CSS vars (`--toast-index/height/before/...`);
  - swipe;
  - timers that pause on hover, on focus and while the tab is hidden, plus at least 1 s after resuming;
  - Escape moves focus to the next toast;
  - the F8 hotkey;
  - reduced motion: fade only.

**Others:**
- `Tooltip.tsx` (49): `popover="manual"`, one tooltip at a time, none on touch, `<kbd>` for the shortcut.
- `parts.tsx` (62): `Icon`/`Spinner`/`renderIcon`.
- `classes.ts` (371): Tailwind strings built on the tokens.
- Hooks: `useNotifications`/`usePreferences`/`usePush`/`useToasts` (33–65 lines each), all thin `useSyncExternalStore` wrappers over the `js/` core.

**Keyboard** (`handleListKeydown`):
- J/K or ↓/↑ move between items.
- On a focused item: U read, E archive, H snooze, X select, Enter open.
- Ignored inside fields, on tabs, and with Ctrl/Alt/Meta held.

**Theming:**
- `theme.css` (410 lines) defines `@theme` tokens: `--color-iui-toast-*` (16), `--color-iui-inbox-*` (15), and `--radius-iui-toast` / `--radius-iui-inbox`.
- Dark values are set under Tailwind's `@variant dark` on the root's parent (`:where(:root:has(> &))`), so any dark selector works.
- `prefers-reduced-motion` blocks are at lines 248 and 355.
- Panel and stack vars: `--inbox-width/max-height/gap/offset/duration` and `--toast-offset/gap/peek/width/duration`.
- `shadcn.css` (37 lines) maps the tokens to `--popover`, `--border`, `--primary`, `--destructive`, `--radius`… under `:where(:root, :host, .dark)`.
- The `classes` prop is merged with tailwind-merge (`REF/js/cn.ts`).

## 4. What ours has that the reference does not (keep)

- **Built-in channel authorization** for Transmit (own channel, own tenant). The reference relies on the app's Echo channel auth.
- **Stamped counts (`at`)** with forward-only merging across page props, responses, realtime, other tabs and history or prefetched pages. The reference uses a microsecond `revision` too, but ours also handles Inertia history and prefetch explicitly.
- **Fallback polling while disconnected** (`fallbackPoll`), and a **lazily loaded Transmit factory** that retries after 5 s and 30 s.
- `resolveNotifiableUsing` (multi-guard notifiables) and a tenant model that is the same on the sending and reading sides.
- `toRoute()` on messages and actions (route names that resolve in workers), `from(this)`, and `useTransaction()` with a post-commit event.
- A browser-safe `wire.ts` contract, and URL sanitization on both server and client (`safe_url.ts`).
- Toasts dropped on unrelated responses. The `once` unique index is safe across tenants (the `''` tenant trick).
- Prune keeps unread rows. An opaque `revision`. SSR-safe imports. The test suite also runs on **Postgres**.
- `key`/`once` differ: ours cannot combine them (N3). That is not an advantage, so fix it.

## 5. Phased roadmap to parity

1. **UI foundation + Toaster** (≈2.5 wks): Y1 theme/shadcn tokens, Y2 icons, I1 translations, T1, T3–T7, T9, then T8 `<Toaster>`. It ships on its own and replaces the sonner bridge. Port the vanilla helpers or depend on `@inertiaui/vanilla` (MIT).
2. **Notification center UI on the current server** (≈3 wks):
   - `NotificationCenter`, `NotificationItem`, `ItemGroup` (G1), `NotificationList` (Inertia InfiniteScroll on `inbox.page`), `SelectionBar`;
   - S2 seen tracking, R2 arrival toasts, R3, keyboard, the "N new" pill;
   - N11 category filter/tabs + category counts, S1 declarative results.
3. **Item lifecycle on the server** (≈2 wks): S3 snooze (filter at read time; an optional `@adonisjs/queue` delayed job to bring rows back as new), S4 mute + N6 mention, N5 collapse/actors, N3 key+once, N8 fan-out, N9 import, N12 throttle (`@adonisjs/limiter`), S6/S7.
4. **Preferences on Facteur** (≈2 wks): P1 category config mapped onto Facteur's per-identifier and global rows (locked → `critical`), P2 endpoints + `usePreferences` + table component, P4 pause (quiet arrivals only at first), P3 events, X1 helpers for inbox and preferences.
5. **Browser alerts + Web push** (≈2 wks): B1, then W1 built on Facteur's `webpushChannel`: our subscriptions table, service worker, `usePush`, device list, VAPID/check/test ace commands. Push uses the preference column from P1.
6. **Digests, notification hours, `unlessReadWithin`** (≈2.5 wks): P5, P6, N7, plus mail holding for P4. The scheduler is a durable workflow per user (sleep until the next digest) or a repeating queue job, with an ace command for cron users.
7. **Announcements** (≈1.5 wks): A1.
8. **Vue port** (≈2 wks): V1.

Run X1 and T10 continuously from phase 1 onward.

**Poor fits and the closest equivalents:**
- **Laravel's `NotificationSending` skip of any channel** (mute, preferences, holding for digests): Facteur's resolver only sees `to` and `params` (`deliverBy.if`), plus stored prefs and `critical`. Ship `deliverBy` helpers and data in Facteur's own prefs table instead of a global interceptor.
- **Per-category user preferences:** Facteur keys user rows by notification identifier, so a category switch fans out over the identities in that category.
- **`Schedule::everyMinute` commands:** durable workflows or queue jobs, with the ace command kept as a fallback.
- **Its own VAPID encryption:** the `web-push` library through Facteur.
- **Removing push devices on Laravel's Login/Logout events:** a documented call in the app's logout, or the auth guard's events.
- **Echo:** Transmit (done).
- **The Laravel Boost skill:** skip.

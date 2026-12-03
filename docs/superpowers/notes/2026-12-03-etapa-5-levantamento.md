# Stage 5 research: browser alerts and web push

Date: 2026-12-03. Read-only survey of the reference, our package, the installed Facteur, the Web Push stack on this machine, and the kit. The detailed plan of Stage 5 is built from it.

> **Still unverified.** Nothing below was run against an app, a browser or a push service. What was run: one Node script that called `node:crypto` (see the last bullet of this list's second group). Everything else was read.
>
> About the push stack:
> - **The `web-push` library is not on this machine** (no `node_modules/web-push` anywhere on disk, checked with `find /`). Its API, its dependencies (`http_ece`, `jws`, `asn1.js`, `https-proxy-agent`, as far as I remember) and its Node support are from memory. Facteur's webpush channel (`FCORE/channels/webpush/channel.mjs`) was read, never run, for the same reason.
> - The protocol facts are from memory and from the reference's code, not from the RFCs on disk: RFC 8291 (`aes128gcm` payload encryption, one 4096-byte record, so 3993 bytes of plaintext at most, `REF/src/WebPush/PayloadEncrypter.php:17-23`), RFC 8292 (VAPID: an ES256 JWT whose `aud` is the endpoint's origin, `exp` at most 24 h, `sub` a `mailto:` or `https:` URL), RFC 8030 (`TTL`, `Urgency`, `Topic` headers).
> - How the push services answer (404/410 for a dead subscription, 413, 429, Apple's `BadJwtToken` for a `localhost` subject) is from the reference's docs (`REF/docs/notification-center/web-push.md:278-302`) and code (`REF/src/WebPush/PushSender.php:27,125-148`), not observed.
> - Browser support (Chrome must be running on desktop; Safari 16.1+ on macOS 13+; iOS/iPadOS 16.4+ only from the Home Screen with a `display: standalone` manifest; Declarative Web Push on iOS 18.4+; Brave's "Google services for push messaging" switch; Firefox lets a worker open a window only within about a second of the click) is from the reference (`REF/docs/notification-center/web-push.md:174-182`, `REF/resources/push/worker.js:13-16`).
> - Web Locks `steal`, the Badging API, `navigator.userActivation`, autoplay rules, `Notification` throwing on Android: from the reference's code and comments (`REF/js/browserAlerts.ts:19-99,193-274`) and memory, not tried.
>
> About testing in a browser:
> - **Headless Chromium and a real push.** The reference says headless Chromium "refuses notifications and cannot reach a push service" and fakes `PushManager` in its browser tests (`REF/demo-app/tests/Browser/PushTest.php:9-52`). I did not try it. The Playwright Chromium binary `~/.cache/ms-playwright/chromium-1247/chrome-linux64/chrome` contains 4 strings starting with `AIza` (the prefix of Google API keys), which suggests but does not prove that it can register with Google's push service.
> - **CDP `ServiceWorker.deliverPushMessage(origin, registrationId, data)`** exists in the protocol types Playwright ships (`playground/node_modules/playwright-core/types/protocol.d.ts:17569-17573`, Playwright 1.65.1). Not called. Unverified: that it works from a CDP session of a page on another origin once every tab of the app is closed; that headless Chromium honours `grantPermissions(['notifications'])` and lists the shown notification in `registration.getNotifications()`.
> - **Firefox.** Playwright's Firefox build 1555 is in `~/.cache/ms-playwright/firefox-1555` and its `playwright.cfg` turns the push service off (`:158-159` `dom.push.serverURL ""`, `:168-169` `dom.push.connection.enabled false`, confirmed by reading). Overriding them with `firefoxUserPrefs` is untried. The installed `playwright-core` copies expect Firefox revisions 1553, 1569 and 1572 (their `browsers.json`), none of them 1555, so whether 1555 launches with any of them is unknown. `ldd` reports no missing library for it.
> - **A headed browser.** This shell has no `DISPLAY` and no Xvfb. A Canonical snap Chromium 158.0.8127.36 is installed (`/snap/bin/chromium`); whether it receives a real push is unknown.
>
> About our code and its neighbours:
> - That a `MutationObserver` on `<head>` keeps the count in the title under Inertia 3.11's head manager: reasoned from `@inertiajs/core/dist/index.js:4470-4590` (it replaces a `<title data-inertia>` that differs from the one it built), as the reference does it; not run.
> - The AdonisJS session guard's events `session_auth:login_succeeded` (`{ ctx, guardName, sessionId, user, rememberMeToken }`) and `session_auth:logged_out` (`{ ctx, guardName, user, sessionId }`) were read in the kit's `@adonisjs/auth` 10.1.1 (`build/modules/session_guard/main.js:188-194,359-364`); not run, and our package's dev tree has no `@adonisjs/auth`.
> - **Confirmed by running** (`scratchpad/s5probe/probe.mjs`, Node v24.22.3): `crypto.createECDH('prime256v1')` gives a 65-byte public and a 32-byte private key; a JWK import of that pair signs ES256 with `dsaEncoding: 'ieee-p1363'` (64-byte signature); `crypto.hkdfSync('sha256', …)` and `aes-128-gcm` work; global `fetch` exists. A whole RFC 8291 encryption was not written or checked against the RFC's example.
>
> **Working tree note.** Both checkouts were clean when read (`git status` empty). The kit was read only; no `.env*` file was opened.

Path prefixes:
- `REF/` is the inertiaui clone at `/tmp/claude-1000/-home-filipebraida-Work-workspace-adonis-notifications/028f07db-c272-4cda-9b22-3aca6a8c7b0e/scratchpad/inertiaui-notifications/repo` (commit `e4d1eae`, 2026-11-30).
- `OURS/` is `/home/filipebraida/Work/workspace/adonis-notifications` on branch `feat/kit-adoption` (HEAD `9bb9653`).
- `FCORE/` is `OURS/node_modules/@facteurjs/core/dist` (2.3.0), `FADON/` is `OURS/node_modules/@facteurjs/adonisjs/dist` (2.1.1).
- `KIT/` is `/home/filipebraida/Work/workspace/adonisjs-starter-kit/apps/web` on branch `feat/adonis-inertia-notifications` (HEAD `55e34b6`).
- `INERTIA/` is `OURS/node_modules/.pnpm/@inertiajs+core@3.11.0/node_modules/@inertiajs/core/dist/index.js`.

**Read in full:** `REF/js/browserAlerts.ts`, `REF/js/push.ts`, `REF/resources/push/worker.js`, `REF/src/Push.php`, `REF/src/WebPush/PushSender.php`, `PushPayload.php`, `REF/src/Jobs/SendPushNotification.php`, `REF/src/Listeners/ForgetPushDevice.php`, `REF/src/Http/Controllers/PushController.php`, `REF/src/Http/Requests/SubscribePushRequest.php`, the push migration, both docs pages, `REF/demo-app/tests/Browser/PushTest.php`; ours: `src/inbox/preferences.ts`, `src/inbox/with_inbox_rules.ts`, `src/inbox/inbox_channel.ts`, `src/client/core/cross_tab.ts`, `src/http/routes.ts`; Facteur's webpush channel and message. **Skimmed** (test names, signatures, the parts cited): the reference's other WebPush classes, commands, test files, `NotificationPreferences.tsx`, `usePush.ts`; ours: `inbox_manager.ts`, `inbox_store.ts`, `init.ts`, `realtime.ts`, `wire.ts`, the README headings; the kit files named in §9.

---

## 0. Scope: the gap-map IDs of Stage 5

The roadmap row (`OURS/docs/superpowers/roteiro.md:31`) asks for: the count in the tab title, a sound, the system notification; push with the tab closed, a list of devices. Done when a push arrives with the app closed, in a test browser. It depends on Stage 4.

| ID | What | Taken? |
|---|---|---|
| B1 | Browser alerts: tab title count, app badge, desktop notifications from the last-focused tab, sound (`OURS/docs/superpowers/notes/2026-12-01-gap-map-inertiaui.md:76`) | **yes**, all of it. The app badge is not in the roadmap row; it is a few lines and the reference ships it with the rest. |
| W1 | Web push: VAPID keys, subscriptions table, service worker route, subscribe/unsubscribe/devices, `usePush` reasons, device list, removal on logout, Declarative Web Push payload, the `open` route, `push()` on the message, check/test commands, `hosts` allowlist, fake (`gap-map:75`) | **yes**, all of it |
| P1 (push part) | The `push` column of the preferences table and the rule "push needs in-app" (`gap-map:68`; Stage 4 left the `push` flag at `false`, `OURS/src/inbox/preferences.ts:146-147`) | **yes** |
| N10 (push part) | `push` in the shared prop (`gap-map:47`) | **yes** |
| C1 (push part) | `vapid`, `check-push`, `test-push` commands (`gap-map:93`) | **yes** |
| X1 (push part) | `fakePush`, `assertPushed`, `assertNotPushed`, `assertNothingPushed`, `createPushSubscription` (`gap-map:91`) | **yes** |
| R3 | `onArrival(item)` (`gap-map:81`) | already **have** (`OURS/src/client/core/inbox_store.ts:422-431`); the alerts build on it |

Left to other stages, with the seam each needs:
- **N7 `unlessReadWithin(minutes, ['push'])`** (`gap-map:41`): the reference delays the push job (`REF/src/Push.php:184-189`). It needs a delayed job, which is Stage 6's scheduler work. Seam: the push dispatch takes a "send at" that Stage 5 always sets to now.
- **P5 digests and P6 notification hours** (`gap-map:72-73`): outside the hours an arrival is quiet, so the push is dropped (`REF/src/Push.php:229-236`). Stage 5 drops the push of every quiet arrival, so Stage 6 only has to make more arrivals quiet. The reference never holds a push for a digest (`REF/docs/notification-center/web-push.md:164-168`).
- **A1 announcements** (Stage 7): the reference never pushes them (`Push::dispatchFor` is called only from `REF/src/Channels/InboxChannel.php:50`). An announcement does fire the browser alerts of an open tab (`REF/js/realtime.ts:88-99`); Stage 7 inherits that for free if it announces through `onArrival`.
- **V1 Vue** (Stage 8): the alerts, the push store, the device control's state machine and the service worker are framework-free; only the React hook and the device control's markup are React.

---

## 1. Cross-cutting findings

### 1.1 Facteur's webpush channel does not fit

Facteur ships one (`FCORE/channels/webpush/channel.mjs`, exported through `FADON/channels.mjs:107-110` as `channels.webpush(config)`), and the gap map planned to build on it (`gap-map:75,239`). Reading it:

- **It needs `web-push`**, an optional peer of Facteur (`OURS/node_modules/@facteurjs/core/package.json:97,124`), which is not installed here.
- **Targets come from `notificationTargets().webpush.subscription`**, read synchronously (`FCORE/notifications/channel_resolver.mjs:31,49`; the type is `notificationTargets?(): NotifiableTargets`, `FCORE/types/notifications.d.mts:54`). A synchronous method cannot read our subscriptions table, so the app would have to preload every device on the model before each send.
- **A dead subscription is not reported in a usable way.** A 410 becomes `new Error('Webpush subscription is no longer valid…')`, a 404 is rethrown as is, and with several subscriptions every failure is folded into one `AggregateError` (`channel.mjs:36-42,59-63`). There is no hook to delete the subscription, and Facteur then marks the whole channel failed (`FCORE/notifications/notification_sender.mjs:172-178`) and retries it with every subscription again when retries are configured (`:44-55`).
- **It knows nothing of the inbox row**: not its id (the tag and the `open` link), not whether the arrival was quiet, throttled or paused, not the "push needs in-app" rule.
- Its payload is plain notification JSON (`FCORE/channels/webpush/message.mjs:214-235`), not Declarative Web Push.

**Conclusion:** push rides the inbox channel, as in the reference (`REF/src/Channels/InboxChannel.php:30-52`: store, then `Push::dispatchFor`). This is decision D8.

### 1.2 Where a push is decided in our code

`InboxManager.store()` (`OURS/src/inbox/inbox_manager.ts:638-715`) already computes everything the reference's `shouldPush` needs (`REF/src/Push.php:197-236`):
- the mute and the inbox preference skip (`:659-670`): a skipped send stores nothing and so pushes nothing, which is the reference's "push needs in-app" on the server side;
- `quiet` from `.quiet()` or a pause (`:678-680`, `#quietedByPause` at `:1836-1853`; critical and locked are never quieted);
- the throttle, decided in `#deliver` (`:747-775`), **after the commit** when the send is in a caller's transaction (`:759-768`).

So the push must be dispatched from `#deliver`, at the point where `opts.quiet` is final: right after `:766` (after commit) and `:772` (no transaction). That also gives "no push for a rolled-back send" for free, as the reference does with `afterCommit()` (`REF/src/Push.php:171-175`).

What `store()` does not know yet: the user's choice for the **push** column. `MARK_INBOX_VERDICT` carries only the inbox verdict (`OURS/src/inbox/with_inbox_rules.ts:345-353`), and `channelVerdicts()` (`inbox_manager.ts:2144`) answers per Facteur channel name. `push` is not a Facteur channel, so it needs its own read, done only when the message asked for a push, push is on, and the owner has at least one subscription.

### 1.3 Arrivals reach every tab separately

- Each tab has its own Transmit subscription; `arrived` is never relayed between tabs: "Transmit delivers each message once and other tabs never relay arrivals" (`OURS/src/client/core/inbox_store.ts:3990-3995`). The cross-tab channel relays only this tab's own actions (`OURS/src/client/core/cross_tab.ts:71-82`).
- So with three tabs open, `onArrival` fires three times, once per tab, each after its own item fetch (`inbox_store.ts:2273-2284`). Playing the sound and showing the desktop notification exactly once needs an election between tabs, which the reference does with a Web Lock (`REF/js/browserAlerts.ts:24-87`).
- `onArrival` never fires for a quiet arrival (`inbox_store.ts:4001-4004`), for an item a page or poll brings, or before the store is ready (`:2274`). So **without realtime there are no alerts** (the polling fallback only shows the "N new" pill). The reference is the same (alerts hang off `onArrival`, `REF/js/browserAlerts.ts:293`).

### 1.4 A paused or quiet user

| What | During a pause, `.quiet()`, or over the throttle | Source |
|---|---|---|
| Item stored and counted | yes | `inbox_manager.ts:673-680` |
| Toast | no | `inbox_store.ts:4001-4004` |
| Tab title count, app badge | **yes**: they follow `counts.unread`, which the quiet item raises | `REF/js/browserAlerts.ts:154-174,193-209` |
| Sound, desktop notification | no: `onArrival` does not fire | `inbox_store.ts:4004`; the reference checks `item.quiet` (`REF/js/browserAlerts.ts:279`) |
| Push | no | `REF/src/Push.php:229-236`, tested at `REF/tests/PushNotificationTest.php:204,227` |
| A locked category or a critical class while paused | not quiet, so toast, sound, desktop and push | `inbox_manager.ts:1841-1842` |

A paused user therefore sees "(3) Dashboard" in the tab but hears nothing. That is the reference's behaviour and the meaning of a pause.

---

## 2. Tab title count and app badge

### A. Reference

- `createBrowserAlerts(store)` (`REF/js/browserAlerts.ts:137-320`), options `titleCount` and `appBadge` (`REF/js/types.ts:220-234`), both off by default; turned on through `initNotifications({ inbox: { titleCount, appBadge } })` (`REF/js/toast.ts:301,312`).
- **Title** (`:154-191`): the count is `counts.unread`, capped "99+" through `badgeText` (`REF/js/inbox.ts:2081-2082`). The format is the translation `inbox_title_count: '(:count) :title'` (`REF/js/translations.ts:103`) with `count`, `number` (uncapped) and `title`.
  - The page's own title is whatever the document says unless it is the title this code wrote last (`:155-159`). That is how it keeps up with Inertia's `<Head>`.
  - A `MutationObserver` on `<head>` (`childList`, `subtree`, `characterData`) re-applies the count after Inertia replaces the `<title>` (`:186-190`). It writes only a new title, so its own write does not loop (`:164-173`).
  - At 0 unread the plain page title comes back.
- **Badge** (`:193-216`): `navigator.setAppBadge(count)` / `clearAppBadge()`, only when the count changed, rejection ignored (non-installed sites). Until the first page brings counts it leaves the previous badge alone; signing out (`url` undefined) clears it (`:197-205`).
- Docs: `REF/docs/notification-center/browser-alerts.md:15-69`. Tests: `REF/js/browserAlerts.test.ts:149-252`; browser `REF/demo-app/tests/Browser/BrowserAlertsTest.php:121-181` (count on arrival, survives a visit that changes the title, follows reads in other tabs, badge from the first page).

### B. What we have

- Counts with the newest-wins rule (`OURS/src/wire.ts:180-235`), `counts.unread` in the store snapshot; the bell's badge text logic is in the UI layer (`OURS/src/client/ui/notification_center.ts`).
- **Who owns `document.title`:** Inertia's head manager. It builds `<title data-inertia>` from the app's `title` callback (`KIT/app/core/ui/app/app.tsx:33`: `` `${title} - ${appName}` ``) and the page's `<Head title>` (`KIT/app/users/ui/pages/settings.tsx:42`), then replaces the element when it differs from what it built (`INERTIA:4495-4515,4553-4583`). The kit's server layout starts with `<title data-inertia>StarterKit</title>` (`KIT/resources/views/inertia_layout.edge`). Writing `document.title` edits that element, so Inertia's next update replaces it and drops the count; hence the observer.
- **SSR:** the server renders the head from `ssr.tsx`; Inertia's `title` callback receives only the title string (`INERTIA:4553,4565-4567`), not the props, so the server cannot add the count without app code. Rendering the count only in the browser is safe: the title is outside React's tree, so it cannot cause a hydration mismatch.

### C. Proposal

- Framework-free module `src/client/core/browser_alerts.ts`, adapted from `REF/js/browserAlerts.ts` (credit line at the top), attached by `initNotifications` and reconfigurable through `configure()` (`OURS/src/client/core/init.ts:76-81,300-320`).
- New `InitOptions.alerts?: { titleCount?: boolean; appBadge?: boolean; desktopNotifications?: boolean; sound?: boolean | string }`, all off by default. (The reference puts them under `inbox`; we have no `inbox` options group, `init.ts:18-74`.)
- Translation `inbox_title_count: '({count}) {title}'` with `{count}` (capped 99+), `{number}`, `{title}` (our placeholders are `{name}`, `OURS/src/client/ui/translations.ts:44,53`).
- Client only (D5). A user switch (identity change) resets the badge like the reference's sign-out.

---

## 3. Sound

### A. Reference

- Option `sound: boolean | string` (`REF/js/types.ts:231-234`): `true` plays a synthesized two-note chime through `AudioContext` (880 Hz then 1320 Hz, 0.4 s each, `REF/js/browserAlerts.ts:106-130`), so the package ships no audio file; a string is the URL of the app's own file, played with one reused `Audio` element from the start (`:254-274`).
- Only the elected tab plays it, **also while visible** (`:276-291`; docs `REF/docs/notification-center/browser-alerts.md:130-155`).
- Skipped for quiet, read or archived items (`:279`).
- Autoplay: nothing is played until `navigator.userActivation.hasBeenActive` (`:255-258`), so a sound never plays late; a blocked `play()` is swallowed (`:272-273`).
- **No throttle:** each arrival plays (ten arrivals within a second are ten restarts of the same file, or ten overlapping chimes).
- **No mute setting** in the package; the app toggles the option.
- Tests: `REF/js/browserAlerts.test.ts:414-496`; browser `BrowserAlertsTest.php:234-262`.

### B. What we have

Nothing for sound. `onArrival` (§1.3) is the hook; our throttle already makes a burst over the category limit quiet (`OURS/src/types.ts:179`, kit `KIT/config/inbox.ts`: `team` at 5 per 60 s), so at most 5 sounds a minute for `team` in the kit, before any client-side throttle.

### C. Proposal

- Same option and chime, adapted.
- **Coalesce sounds** (D3 ⚠): at most one sound per `soundInterval` ms (default 2000) in the elected tab; arrivals inside the window are silent.
- **Mute** (D4): no package-level setting in Stage 5; the app passes `sound: false` from its own toggle through `configure()`. Documented recipe with `localStorage`.

---

## 4. Desktop notification from an open tab

### A. Reference

- Option `desktopNotifications` (`REF/js/types.ts:225-229`). Shown only by the elected tab and only while that tab is **hidden** (`REF/js/browserAlerts.ts:283-286`): since a visible tab steals the election, "elected and hidden" means no tab of the app is visible.
- `new Notification(item.title, { body, icon: actor avatar, tag: inboxToastId(item.id) })`, in `try/catch` because Android only allows service-worker notifications (`:232-252`).
- Click: `window.focus()`, close, `store.open(item)` (marks read and visits) (`:246-251`).
- Permission: `requestNotificationPermission()` exported, resolves `granted|denied|default`, `denied` without the API (`:93-99`); never prompted on load (`browser-alerts.md:93-119`).
- Shares the tag with the push of the same item, so a browser that replaces by tag shows one (`browser-alerts.md:123-124`).
- **The election** (`:24-87`): every tab requests the Web Lock `inertiaui-notifications`; a tab that becomes visible requests it with `steal: true`, and a stolen holder queues again. So the holder is the tab the user looked at last, and the next waiting tab takes over when it closes. Without Web Locks (insecure origin) the visible tab is elected. A tab joins only while sound or desktop is on (`:219-230`).
- Tests: `REF/js/browserAlerts.test.ts:254-412`; browser `BrowserAlertsTest.php:183-232`.

### B. What we have

- `InboxApi.open(item)` already marks read and visits with the action rules (`OURS/src/client/core/inbox_store.ts:415-421`).
- The arrival toast's id is the item's id (`OURS/src/client/core/init.ts:56-64`), which gives the shared tag.
- Nothing for permissions or Web Locks.

### C. Proposal

- Same rules and election, adapted; lock name `adonis-inertia-notifications` (same as `CROSS_TAB_CHANNEL`, `cross_tab.ts:5`).
- Show through the push worker's registration when one is active (`registration.showNotification`, which also works on Android and lets the worker handle the click), else `new Notification` (D6 ⚠).
- Export `requestNotificationPermission()` from `./client` and `./react`.

---

## 5. Web push: server

### A. Reference

**Config** (`REF/config/inertia-notifications.php:175-191`; docs `REF/docs/notification-center/web-push.md:202-237`): `enabled` (false), `public_key`, `private_key`, `subject` (from env), `table` (`push_subscriptions`), `ttl` (86400), `hosts` (`fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`), `icon`, queue `connection` and `queue`.
- While push is enabled and no preference channel covers `push`, a **Push** channel is appended to the preferences (`REF/src/Concerns/DefinesPreferenceCategories.php:39,53-60`); the listing marks it `push: true` (`REF/src/Concerns/ListsPreferences.php:91`).
- Invalid or missing keys make **every Inertia page of a signed-in user fail** (`REF/src/Push.php:323-346`, docs `web-push.md:239-240`), because the shared prop derives the public key.

**Storage** (`REF/database/migrations/create_push_subscriptions_table.php:22-38`): `id`, `morphs('notifiable')`, `endpoint text`, `endpoint_hash char(64) unique` (SHA-256, because endpoints can exceed MySQL's index length), `p256dh`, `auth` (URL-safe base64), `user_agent text null`, `expires_at null`, `vapid_public_key`, timestamps. No tenant/context column.

**Subscribing** (`REF/src/Http/Controllers/PushController.php:45-110`, routes `REF/src/NotificationsServiceProvider.php:215-220`):
- `POST push/subscribe` with `PushSubscription.toJSON()` plus `refresh` (`REF/src/Http/Requests/SubscribePushRequest.php:46-56`). Validates: endpoint ≤ 2048 chars, `https://` on a `hosts` entry, no userinfo (`REF/src/Push.php:288-320`, a guard against making the server call arbitrary hosts); `p256dh` a P-256 point; `auth` 16 bytes; `expirationTime` within a datetime column.
- Stores by `endpoint_hash` with `updateOrCreate`: **an endpoint another user had moves to the current user** (`REF/src/Push.php:383-408`). Deletes this browser's previous endpoint (from the cookie) and keeps at most 20 subscriptions per user (`:42,575-587`).
- **A forever cookie `inertiaui_push_device` holds the endpoint hash** (`:32,492-503`): it tells "this browser" apart for the shared prop's `subscribed` and the device list's `current`.
- `refresh: true` (the page's own check) only saves a device the user still has; otherwise it answers `subscribed: false` and forgets the cookie (`PushController.php:45-60`), so a page loaded before the device was removed elsewhere does not bring it back.
- `POST push/unsubscribe { endpoint }`, `GET push/devices` (browser and platform parsed from the user agent, `REF/src/Models/PushSubscription.php:115-155`; `activeAt` = `updated_at`, `current` by cookie; `REF/src/Push.php:471-487`), `POST push/devices/{id}/delete`.
- All push routes answer 404 while push is off (`PushController.php:31-36`).

**Shared prop** `push: { publicKey, worker, subscribed } | null` (`REF/src/Concerns/SummarizesInbox.php:267`, `REF/src/Push.php:333-346`). `worker` carries `?v=<xxh3 of the file>`, so a new worker file is installed when the package updates (`:361-364`).

**Sending** (`REF/src/Push.php:159-254`):
- Only from the `inbox` channel, only when the message called `push()` (`REF/src/InboxMessage.php:355-367`), push is enabled, the stored row is not quiet, throttled, read or archived, `NotificationPreferences::allows(…, 'push')`, and the user has a subscription (`:197-236`).
- A queued job `SendPushNotification` after commit, optionally delayed by `unlessReadWithin` (`:169-189`). The job re-reads the row and drops the push if it is gone, read, archived, or superseded by a later `key()` send (`REF/src/Jobs/SendPushNotification.php:52-79`).
- Payload (`REF/src/WebPush/PushPayload.php:52-106`): Declarative Web Push `{ web_push: 8030, notification: { title, body, navigate, tag, icon, silent: false, lang, dir: 'auto', timestamp, data: { id, context } }, mutable: true }`. The body is shortened first, then the title, until the JSON fits 3993 bytes (`:52-73`). `navigate` is the absolute URL of `/{id}/open` (`REF/src/Push.php:247`). `tag` is the toast id. `icon` is the actor's avatar if absolute, else `push.icon` (`:259-268`). Topic = base64url(md5(id)) so the push service replaces an undelivered one (`PushPayload.php:78-81`).
- Sender (`REF/src/WebPush/PushSender.php:42-148`): skips (and deletes) expired subscriptions, skips (and keeps) hosts no longer allowed and subscriptions of another VAPID key; sends in parallel with headers `Content-Encoding: aes128gcm`, `TTL`, `Urgency: normal`, `Topic`, `Authorization: vapid t=…, k=…` (`:83-88`), 10 s timeout. **404 or 410 deletes the subscription** (`:27,135-139`); other refusals and unreachable services are logged (`:141-163`).
- Its own encryption and VAPID code, no library (`REF/src/WebPush/*.php`; docs `web-push.md:8`).

**Open route** (`REF/src/Http/Controllers/InboxController.php:117-149`, registered outside any group at `REF/src/NotificationsServiceProvider.php:259-275`): finds the notification **in every context** (team), marks it read, redirects to its URL; `javascript:`-like URLs go to `/`; another origin gets `Inertia::location` so an open tab loads it in full.

**Shared computers** (`REF/src/Listeners/ForgetPushDevice.php:21-52`, registered on Laravel's `Login` and `Logout`, `NotificationsServiceProvider.php:160`): on logout, and on a login of another user, the subscription the cookie points to is deleted and the cookie forgotten. The same user logging in again keeps it.

**Commands** (`REF/src/Console/`): `vapid` (generates the pair and **writes it to `.env`**, `--subject`, `--force` to rotate; `VapidCommand.php:52-57`), `check-push` (each part with its fix, `CheckPushCommand.php:59`), `test-push {user}` (sends and prints each push service's answer, `TestPushCommand.php:49-54`).

**Tests that can serve as specification:** `REF/tests/PushNotificationTest.php:95-567` (34 tests: what pushes, what does not, payload, collapse tag, pause/throttle, read before the job, rollback, open route), `PushSubscriptionTest.php:64-561` (subscribe, validation, moves between users, 20 max, devices, cookie, 404 while off, keys failing the page, logout/login), `PushSenderTest.php:52-268`, `WebPushEncryptionTest.php:10-166` (**the RFC 8291 example as a vector**, `:10,128`), `PushPayloadTest.php`, `PushWorkerRouteTest.php:28-84`, `CheckPushCommandTest.php`, `TestPushCommandTest.php`, `PushFakeTest.php`.

### B. What we have

- **Seams Stage 4 left in the preferences:** `PreferencesResponse.channels[]` has `inbox: boolean` and `push: boolean` (`OURS/src/wire.ts:500-503`); the server always sends `push: false` with the comment "No web push channel before Stage 5" (`OURS/src/inbox/preferences.ts:144-147`) and `inbox: channel.via.includes('inbox')` (`:145`); the client parses both (`OURS/src/client/core/preferences_store.ts:107-108`). Nothing reads `push` yet; `receives()` has no "push needs in-app" rule (`preferences_store.ts:163-170`).
- **Config:** `preferences.channels` entries are `{ label?, via?, globalSwitch? }` (`OURS/src/types.ts:39-46`); `via` names Facteur channels, checked at boot for duplicates (`OURS/src/define_config.ts:288-299`) and warned about when unknown to Facteur's config, with `inbox` added to the known set (`OURS/providers/notifications_provider.ts:91-110`, the set at `:100`). A `via: ['push']` would warn today.
- **The verdict helpers** are per Facteur channel name: `undecided()`, `verdict()` (`preferences.ts:109-128`), `channelVerdicts()` (`inbox_manager.ts:2144`).
- **The `open` route** exists: `GET /:id/open` inside the authenticated group (`OURS/src/http/routes.ts:87`), handler `OURS/src/http/inbox_controller.ts:381-387` (wake, `findByAnyId`, mark read, redirect to `safeUrl(row.data.url)`). It finds the row **in the current tenant only** (`findByAnyId(target, …)`, `inbox_manager.ts:2420`), and by any id the row had before it moved to the top, "a link in an email, a push, an old tab" (`:2413-2419`). Without a user it answers 401 JSON (`inbox_controller.ts:393-410`), but in the kit the route's auth middleware runs first, stores `return_to` and redirects to `/login` (`KIT/app/auth/middleware/auth_middleware.ts:9-27`), and sign-in goes back there (`KIT/app/auth/controllers/sign_in_controller.ts:57`).
- **Row ids move.** A `key()` replace, a collapse and a wake give the row a new id; old ids are kept in `collapsed.ids`, "the newest few" (`OURS/src/inbox/models/inbox_notification.ts:20-46`). The reference keeps the row id on a replace (`REF/src/Push.php:155-157`), so its tag is stable; ours would not be (D12).
- **Owner and tenant:** pause and its settings are per person (`pauseOwner`, tenant `''`, `preferences.ts:200-208`), preferences per owner and tenant.
- **Routes registration** is one group with the app's middleware (`routes.ts:55-102`); there is no route outside it today.
- **Migrations** are published by `configure` from `stubs/make/migration/*.stub` (`OURS/configure.ts:48-125`); tables are configurable (`preferencesTable`, Stage 4 commit `800bb42`).
- **Dependencies:** runtime deps are `@inertiaui/vanilla`, `tailwind-merge`, `uuid` (`OURS/package.json:228-232`); `engines.node >= 24` (`:5-7`). No `web-push`, no `@adonisjs/auth`, no queue package.

### C. Proposal

Config (in `config/inbox.ts`, off by default):

```ts
push: {
  publicKey: env.get('VAPID_PUBLIC_KEY'),
  privateKey: env.get('VAPID_PRIVATE_KEY'),
  subject: env.get('VAPID_SUBJECT'),      // mailto: or https:, not localhost/example.com
  // ttl: 86400, urgency: 'normal', icon: null, url: null (absolute base, D13),
  // hosts: ['fcm.googleapis.com', '*.push.services.mozilla.com', '*.push.apple.com', '*.notify.windows.com'],
},
pushTable: 'inbox_push_subscriptions',
```

- `defineConfig` checks the subject's scheme and the hosts' shape; the provider checks that the keys are one P-256 pair **at boot** (D18).
- Preferences: an app lists `push: { label, via: ['push'] }` itself; `push` becomes a reserved pseudo-channel accepted in `via` only while `push` is configured, and added to the provider's known set (D14 ⚠).
- Table `inbox_push_subscriptions` (published by `configure`, like the others): `id` (uuid v7), `notifiable_type`, `notifiable_id`, **no tenant** (D10), `endpoint text`, `endpoint_hash char(64) unique`, `p256dh`, `auth`, `origin varchar(255)` (D13), `user_agent text null`, `expires_at null`, `vapid_public_key`, `created_at`, `updated_at`.
- Routes, in the inbox group (404 while push is off, like `#ensureEnabled`, `OURS/src/http/inbox_controller.ts:116-117`):
  - `POST /push/subscribe` (body `PushSubscribeRequest`, below), `POST /push/unsubscribe { endpoint }`, `POST /push/release { endpoint }` (D13 ⚠), `GET /push/devices`, `DELETE /push/devices/:id`.
  - `GET /push/worker.js` **outside** the group's middleware (public, no auth: browsers fetch it for updates with nobody signed in), registered by `registerInboxRoutes` at the same prefix (D11).
- The device cookie: a signed, `httpOnly`, `sameSite: lax`, one-year cookie holding the endpoint hash (Adonis `response.cookie`).
- `InboxMessage.push(on = true)`; `#deliver` dispatches after the quiet/throttle decision (§1.2); the sender re-reads nothing (the row is fresh), but checks the push verdict (one preferences read, only when needed).
- Sender in `src/push/` on `node:crypto` and `fetch` (D7 ⚠), ported from `REF/src/WebPush/*` with the RFC 8291 example as its first test.
- Dead subscriptions (404, 410) and expired ones are deleted; other answers logged with the subscription id and the push service's reason.
- The `open` route finds the row across the owner's tenants (D10).
- Events: none required. Optional `inbox:push_subscribed` / `inbox:push_removed` are cheap but the reference has none; leave them out.

Wire (`src/wire.ts`):

```ts
/** The `push` key of the shared prop, while push is on. */
export type InboxPushSettings = {
  publicKey: string      // base64url
  worker: string         // path with ?v=<hash>
  subscribed: boolean    // the cookie points at a subscription of this owner
}
// InboxSharedProp.push?: InboxPushSettings | null   (absent while push is off, as `pause` and `preferences`)

export type PushSubscribeRequest = {
  endpoint: string
  expirationTime: number | null
  keys: { p256dh: string; auth: string }
  refresh?: boolean
}
export type PushSubscribeResponse = { subscribed: boolean }
export type PushDevice = {
  id: string; browser: string | null; platform: string | null; activeAt: string; current: boolean
}
export type PushDevicesResponse = { devices: PushDevice[] }
/** What the service worker receives (Declarative Web Push). */
export type PushPayload = {
  web_push: 8030
  notification: {
    title: string; body?: string; navigate: string; tag: string; icon?: string
    silent: false; lang?: string; dir: 'auto'; timestamp: number
    data: { id: string }
  }
  mutable: true
}
```

`PreferencesResponse.channels[].push` becomes `true` for the channel whose `via` holds `push`. No realtime message changes: device changes are not broadcast (the reference does not either).

---

## 6. Web push: browser

### A. Reference

**The service worker** (`REF/resources/push/worker.js`, 111 lines, plain JS):
- `install` → `skipWaiting()`, `activate` → `clients.claim()` (`:18-20`).
- `push` (`:46-68`): parses Declarative JSON or text; **always** shows a notification (a push that shows nothing gets the subscription limited, and Chrome shows its own "site updated in the background"); `silent` while a window of the app is focused; posts `{ type: SHOWN_MESSAGE, tag }` to every window, so a page that already shows the toast closes the push.
- `notificationclick` (`:88-108`): closes it, picks the focused window, else a visible one, else any; focuses it and posts `VISIT_MESSAGE { url }` over a `MessageChannel`; if no answer within 500 ms (`:16`), `clients.openWindow(url)`.
- **No `pushsubscriptionchange` handler** (`:110-111`): the worker cannot send the CSRF token, so the next page load re-subscribes.
- Served by a package route at `{prefix}/push/worker.js`, registered once outside any group (`REF/src/NotificationsServiceProvider.php:239-254`), `Content-Type: text/javascript`, `Cache-Control: no-cache` (`PushController.php:104-110`). The page registers it with the **narrow scope** of its directory (`REF/js/push.ts:272`), so it never handles the app's requests and coexists with the app's own worker.

**The push store** (`REF/js/push.ts`, 888 lines; hook `REF/react/src/usePush.ts`):
- State `{ available, supported, permission, subscribed, busy, reason, request, devices }` (`:48-66`). Reasons: `insecure`, `unsupported`, `home-screen` (iOS outside the Home Screen), `blocked`, `brave`, `failed` (`:20-32`), detected by `environmentReason()` (`:255-265`).
- `enable()` (`:725-772`): asks permission **first**, while the click still counts as a gesture; then registers the worker, subscribes with `userVisibleOnly: true` and the public key, posts it; undoes a subscription it made when saving fails.
- `disable()` (`:774-815`): server first, then the browser, so a failed request leaves the device on with "Try again".
- **The per-page check** (`:447-505`), once permission is granted: removes a subscription of an older VAPID key and re-subscribes a known device without asking; re-saves a known device's subscription once per page (`refresh: true`), so a replaced subscription reaches the server; **never subscribes a device the server does not know** ("on a shared computer it would receive the pushes of the previous user"); a device removed elsewhere is shown off and its subscription dropped.
- Follows permission changes (`permissions.query` and `visibilitychange`), resets on a user switch (`generation`, `:556-591`).
- Closes pushes when the user reads, archives or deletes in a tab (`closeChanged`, `:665-690`), and when the page shows the item's toast (`onMessage`, `:593-627`).
- Devices: `loadDevices()`, `removeDevice(id)` optimistic with rollback (`:515-554,817-850`).
- **UI:** the device control below the preferences table, `data-state` = `off|on|busy|blocked|home-screen|insecure|brave|failed` with an `aria-live` status and a button (`pushDeviceView`, `REF/js/push.ts:112-148`; markup `REF/react/src/NotificationPreferences.tsx:256-320`), then "Other devices with push notifications" with Remove buttons (`otherPushDevices`, `REF/js/push.ts:865-880`). 22 translation keys (`REF/js/translations.ts:118-139,156`).
- **Push needs in-app** in the table: the push switch is disabled while the category's in-app switch is off (`inboxAllows`, `receives`, `isDisabled`, `REF/js/preferences.ts:251-270`).

**Tests:** `REF/js/push.test.ts:273-1166` (state per environment, enable/disable, the per-page check, devices, sign-out, the page's messages and closing), `REF/js/pushWorker.test.ts:69-185` (the worker against a fake `self`), `REF/js/pushArrivals.test.ts:118-153`; browser `REF/demo-app/tests/Browser/PushTest.php:54-132` with a **fake `PushManager`** in an init script (`:13-52`): it proves the control, the registration of the real worker (`:93-94`), the cookie, key rotation, but **not a delivered push**.

### B. What we have

- `<NotificationPreferences>` with the table and its store (`OURS/src/client/react/notification_preferences.tsx`, 309 lines; `OURS/src/client/ui/preferences.ts`, 321 lines; `preferences_store.ts`); `locale` accepted and unused "until digests" (`notification_preferences.tsx:32-36`).
- The inbox store's `identity` (opaque per owner and tenant, `OURS/src/wire.ts:356-363`, `inbox_store.ts:52-55`) tells a user switch apart; `onInboxReset` exists for stores to reset on it (`init.ts:7`).
- The item fetch and `open(item)` for a visit by id.
- No service worker, no push store, no `requestNotificationPermission`.

### C. Proposal

- `src/push/worker.js` (plain JS, credited to `REF/resources/push/worker.js`), copied into `build/` by the existing copy step (`OURS/package.json` script `copy:templates`), and guarded by a test in `tests/build.spec.ts` (the kit's `c41bb7c` was the same failure mode: a file the build did not carry).
- The worker parses our `PushPayload`, shows the notification, posts `{ type: 'adonis-inertia-notifications:shown', tag }`, and on click asks a window to visit `navigate` with Inertia (`VISIT_MESSAGE`), else opens a window. The URL it opens is the `open` route, which marks read and redirects.
- `src/client/core/push_store.ts`, framework-free, adapted from `REF/js/push.ts` with the same states and the same per-page check, plus the release step (D13).
- `src/client/ui/push_device.ts` (the state → view table, the other-devices list, now using `locale` for "Active 5 minutes ago") and the device control inside `<NotificationPreferences>`; `usePush()` in React.
- `receives()` and the disabled rule gain "push needs in-app" (D15).
- New translation keys `inbox_push_*` (~22) in our naming, plus `inbox_title_count`.

---

## 7. Shared browsers: who receives whose pushes

This is the privacy core of the stage. A push subscription belongs to a **browser profile**, not to a session: once subscribed, the browser receives whatever the server sends to that endpoint, whoever is signed in, and even with nobody signed in. The server decides; the worker cannot refuse a push without showing something (§6.A). So every protection is on the server, plus a page-side check.

| Situation | Reference | Proposal |
|---|---|---|
| A signs out in this browser | Logout listener deletes the cookie's subscription (`ForgetPushDevice.php:21-42`) | Same, on `session_auth:logged_out` (§9 has the kit's guard; event payload has `ctx`, so the cookie is readable) |
| B signs in where A's device was | Login listener deletes it (A's, by cookie) | Same, on `session_auth:login_succeeded` |
| A signs in again | Kept (`ForgetPushDevice.php:45-52`) | Same |
| Impersonation (the kit logs the admin in as the user and back, `KIT/app/users/actions/impersonate_user.ts:30`, `stop_impersonation.ts:29`) | n/a | The login event fires, so the admin's device on that browser is removed; document it |
| A's session **expires** (no logout event), B never signs in | A's pushes keep arriving in a browser where nobody is signed in | Same gap; mitigated only by D13's preview option. Document. |
| The cookie was cleared, the browser kept its subscription | The server no longer knows this browser is A's device; B signs in: no cookie, nothing deleted; A's pushes keep arriving while B uses the browser. The per-page check leaves a browser subscription it does not know alone (`REF/js/push.ts:447-505`, "never subscribes", but it does not remove either) | **Release** (D13 ⚠): on each page, when the browser holds a subscription and the prop says `subscribed: false`, the page posts `POST /push/release { endpoint }`; the server deletes any row with that endpoint hash, whoever owns it (holding the endpoint proves the browser holds it), and the page unsubscribes. Then B can turn push on for itself. |
| B turns push on in the same browser profile | The endpoint is usually the same; `updateOrCreate` by hash moves it to B (`REF/src/Push.php:390-395`) | Same |
| Another device removes this one | The next page's `refresh` save is refused and the page drops the subscription (`PushController.php:45-53`) | Same |
| Someone posts a stolen endpoint with their own keys | The browser cannot decrypt, drops it | Same; the `hosts` allowlist keeps the server from calling other hosts |
| Lock screen shows the title and body | Payload carries them | D13: `push.preview: 'full' | 'generic'`, `'full'` by default |

**Session expiry and the "release" step are the two places where we would diverge from the reference.** The listeners need no `@adonisjs/auth` import: the event names are strings on the app's emitter, and the payload's `ctx` gives the cookie. Apps on another guard (tokens) do not use cookies for pages anyway; document the two events and a manual `inbox.push.forgetDevice(ctx)` for custom flows.

---

## 8. Testing "push arrives with the app closed"

What a real delivery involves: the server encrypts and signs → the browser's push service (FCM for Chromium, Mozilla autopush for Firefox) → the browser process (running, tabs closed) decrypts → the worker's `push` handler → `showNotification` → a click → the `open` route.

### 8.1 What can be proved automatically here

**Scenario P-closed (Chromium, Playwright, this machine):**
1. A throwaway kit server (as in Stage 4: production build on its own port, the e2e Postgres, the `kit-e2e` harness in the scratchpad) with push configured with test VAPID keys (generated by the probe, never in `.env`) and `hosts` extended with the fake push service's host.
2. A fake push service: a small HTTPS (or HTTP, if the test config allows `http` for one host) Node server in the harness. The browser's subscription is replaced by an init script, as the reference does (`REF/demo-app/tests/Browser/PushTest.php:13-52`), except that **the harness generates the p256dh/auth key pair itself**, so the fake push service can verify the VAPID JWT against the public key and **decrypt** the RFC 8291 body. That proves the server half end to end over real HTTP: dispatch rules, encryption, VAPID, headers, dead-subscription cleanup (the fake answers 410 once).
3. The real service worker is registered by the real page from the package route (`registration.active.scriptURL` checked as in `PushTest.php:93-94`).
4. The harness closes every tab of the app, keeps one `about:blank` page, and calls `ServiceWorker.deliverPushMessage(origin, registrationId, decryptedPayload)` over CDP (`protocol.d.ts:17569-17573`; the registration id from `ServiceWorker.workerRegistrationUpdated` events).
5. It reopens one app page and reads `registration.getNotifications()`: one notification, the item's title, body, tag and `data.navigate`. It navigates to `navigate`: the item is read, the redirect lands on the item's URL.
6. With an app tab open and focused, the same delivery shows a `silent` notification and the page closes it once its toast is on screen.

What this proves: everything of ours, with the app closed, in a real Chromium, with the real worker. What it does not: the push service hop and the browser's own decryption (CDP hands the worker the cleartext). The click on the system notification is not drivable either; the worker's click handler is covered by unit tests against a fake `self`, as `REF/js/pushWorker.test.ts:141-178` does.

Unverified (see the box): CDP delivery with every app tab closed; notifications in headless mode. If either fails, fall back to keeping one app tab open but **hidden** (`page.evaluate` cannot fake visibility; a second tab in front makes the first hidden), which proves less.

### 8.2 A real push service

- **Chromium** needs a build with Google API keys, network to `fcm.googleapis.com`, a profile that persists (`launchPersistentContext`), and likely a headed browser. This shell has no display and no Xvfb; installing one needs sudo. The snap Chromium 158 might work headed on the author's desktop session.
- **Firefox** (Playwright 1555) has push off by its own prefs (box); `firefoxUserPrefs: { 'dom.push.serverURL': 'wss://push.services.mozilla.com/', 'dom.push.connection.enabled': true }` might turn it back on; untried, and the build revision matches no installed Playwright.
- **WebKit** cannot run here without system libraries (roadmap, Stage 3 row); Safari push needs macOS.

So **a real push cannot be proved automatically on this machine.**

### 8.3 Manual demonstration (needs the author)

On the author's desktop, Chrome or Firefox, the kit on `http://localhost:3333` (localhost counts as secure), push configured with a real `mailto:` subject on a domain the author owns, the server able to reach the internet:
1. Sign in, Settings → Notifications → "Turn on for this device"; allow.
2. Close every tab of the app (Chrome keeps running in the background).
3. `node ace inbox:push:test <user id>` (prints each push service's status), then an invitation from another account.
4. Both notifications show; clicking one opens the app on the item, which is read.
5. Sign out in the browser, send again: nothing arrives, and `inbox_push_subscriptions` has no row.

Recorded as a checklist with screenshots in the stage's evidence. This is what makes "push arrives with the app closed" true with a real push service; 8.1 makes it repeatable.

---

## 9. Kit

**Mounting today**
- Client: `startNotifications()` (`KIT/app/core/ui/app/notifications.tsx:46-53`) calls `initNotifications({ realtime: transmitAdapter(…), errorToasts, arrivalToasts: 'requested' })`; `app.tsx:26` calls it before `createInertiaApp`. The alerts are one option there: `alerts: { titleCount: true, sound: true, desktopNotifications: true }`.
- Texts come from `notifications.ui.*` for every package key (`notifications.tsx:59-71`), so new keys need entries in `KIT/app/notifications/resources/lang/{en,pt}/notifications.json`.
- Settings: the Notifications section shows `<NotificationPreferences initial={notificationPreferences} />` while `inbox.preferences` (`KIT/app/users/ui/pages/settings.tsx:71-80`). The device control and the other devices render inside that component, so the kit changes nothing in the page; the section's description may mention devices. `/settings` is client-rendered (`config/ssr.ts`; Stage 4 evidence N11a).
- Server: `config/inbox.ts` gets `push: { … }` with env names and a `push` preference channel (`KIT/config/inbox.ts` `preferences.channels`); the category `team` lists `channels: ['inbox', 'mail']`, which must add `'push'` for a push switch; `account` is locked (its push always sends while a device is on). Env validation in `start/env.ts` (not opened here; the author writes the values).
- Routes: `router.notifications({ middleware: [middleware.auth()], as: 'inbox' })` (`KIT/app/notifications/routes.ts:15`). The worker route must not get that middleware (D11).
- Auth: session guard `web`; login points `sign_in_controller.ts:50`, `sign_up_controller.ts:46`, `authenticate_with_social_controller.ts:46`, impersonation (§7); logout `sign_out_controller.ts:17`. The package's listeners cover them all through the guard's events.
- Notices: `MemberInvitedNotification` (team, collapse, toast) is the natural `.push()`; `PasswordResetRequestedNotification` (account, locked, critical) could push too (D21).

**Assets and the production build**
- The worker is served by the package route from the package's own `build/`, so the kit's Vite and `metaFiles` are not involved. `metaFiles` copies `public/**` (`KIT/adonisrc.ts:155-157`), but `public/` holds only Vite's `assets/` and is git-ignored there (`KIT/.gitignore:13`); a worker file published into `public/` would be the first tracked file in it.
- If the author picks D11(b) (a stub in `public/`), the kit's test from `edb3516` (`KIT/app/core/tests/unit/resources/mail_templates.spec.ts`) is the model for a "the build carries the worker" test.
- No web app manifest in `KIT/resources/views/inertia_layout.edge`, so iOS cannot subscribe (it needs a Home Screen app); the control will say so (`home-screen`). Adding a manifest is a kit choice (D22).

**Security headers**
- CSP is off (`KIT/config/shield.ts:4-8`). An app with CSP needs `worker-src 'self'` (or `script-src 'self'`); document it.
- HSTS is on (`:24-27`): production is HTTPS, which push needs.
- CSRF is on for POST (`:10-16`): the push store's POSTs go through the same client as every inbox action, which already passes.

**Stories:** `apps/storybook/stories/screens/settings.stories.tsx` gets device-control states (Off, On with other devices, Blocked, HomeScreen, Insecure, Failed) on the fake preferences server; `notifications.stories.tsx` is unchanged (the alerts have no markup).

**Kit specs:** the push routes and listeners in `app/notifications/tests/functional/notifications/push.spec.ts` with the package's fake; the invitation spec (`app/users/tests/functional/users/member_invited.spec.ts`) asserts one push per admin with the fake, none while paused, none with Team/Push off, none with Team/In the app off.

**Browser scenarios** (Chromium, en and pt-BR where text shows):
- A1 title: an arrival makes "(1) Dashboard - …"; a client visit that changes `<Head>` keeps "(1)"; reading it removes it; another tab's read updates this tab's title.
- A2 sound: an `AudioContext` spy in an init script; one arrival plays once in the elected tab only (two tabs); five arrivals within 2 s play once (D3); a paused user's arrival plays nothing; nothing before a user gesture.
- A3 desktop: permission granted through Playwright; the elected tab hidden (another tab in front) shows one notification (`getNotifications()` or a `Notification` spy); none while an app tab is visible; none for a quiet arrival.
- P1 device control: off → turn on (fake `PushManager` as in the reference) → row and cookie → reload stays on → turn off; blocked; insecure (served on a LAN IP over http); unsupported hidden.
- P2 other devices: two contexts as two devices, remove the other from the list.
- P3 shared browser: sign out removes the row; another user signing in removes it; the same user signing in keeps it; the cookie cleared then release removes it.
- P4 the closed-app delivery of §8.1, including the 410 cleanup.
- P5 open: the `open` link of a push for another tenant's item (not testable in the kit, which has no tenants: package test only).
- Regression: the Stage 1–4 suites (116 + 46).

---

## 10. Test helpers and documentation

**Helpers** in `adonis-inertia-notifications/testing` (no `@adonisjs/*` import, `OURS/tests/build.spec.ts:102-116` guards it):
- `fakePush(manager)` replaces the sender with a recorder and returns it (`recorded()` gives each push with its subscription id and payload); with no keys configured it sets a generated test pair, as the reference's fake does (`REF/src/Push.php:514-536`).
- `assertPushed(fake, target, titleOrPredicate)`, `assertNotPushed(…)`, `assertNothingPushed(fake)`.
- `createPushSubscription(manager, target, overrides?)` stores a device with a generated key pair, so a test can also decrypt.
- Pushes are sent after commit; the fake records synchronously inside the same hook, so a test awaits the send and then asserts (no queue to drain).
- Facteur's `fake()` never reaches the inbox channel, so it never pushes; document it next to the Stage 4 note about `shouldSend()`.

**README:** "Browser alerts" (options, election, autoplay, permission, title under Inertia, pause), "Web push" (quick start, keys and rotation, preferences column, the device control, shared computers, payload and preview, what pushes and what not, browsers table, local development, CSP, troubleshooting table adapted from `REF/docs/notification-center/web-push.md:276-302`), the routes and shared-prop tables, "Testing push". The kit skill (`packages/skills/notifications/SKILL.md`) gets the same in short.

**NOTICE/credits:** each adapted file names its source at the top (`browserAlerts.ts`, `push.ts`, `worker.js`, `PushSender.php`, `PushPayload.php`, `PayloadEncrypter.php`, `Vapid.php`, `KeyPair.php`, `ForgetPushDevice.php`).

---

## 11. Open decisions

⚠ marks a divergence from the reference (or from the roadmap/gap map); the author confirms those before execution.

**D1. Where the alerts live.**
- (a) A framework-free module attached by `initNotifications({ alerts })`, configurable at runtime. (b) A React `<BrowserAlerts />` component.
- **Recommend (a)**, as the reference (`REF/js/toast.ts:301,312`); Vue gets it for free in Stage 8.
- Cost of being wrong: none visible; a component can wrap (a) later.

**D2. Tab election.**
- (a) Web Lock with `steal` on visibility, visible tab without Web Locks (reference). (b) A leader over our `BroadcastChannel`.
- **Recommend (a).** It is browser-native, survives a crashed tab (the lock is released), and is tested in the reference (`REF/js/browserAlerts.test.ts:254-306`).
- Cost of being wrong: a doubled or missing sound in a browser with odd Web Locks support.

**D3. ⚠ Sound for a burst.**
- (a) One sound per arrival (reference). (b) At most one sound per `soundInterval` (2 s) in the elected tab.
- **Recommend (b).** The roadmap names "ten arrivals are one sound" as the expectation; our throttle only quiets bursts past the category limit.
- Cost of being wrong: a user misses the second of two arrivals that came 1 s apart (the title and toast still show it).

**D4. Mute.**
- (a) No package setting; the app passes `sound: false` from its own toggle (reference). (b) A per-device "Sound" switch in `<NotificationPreferences>` stored in `localStorage`. (c) A per-user server preference.
- **Recommend (a)** with a README recipe. (b) is cheap but adds UI the reference does not have; (c) is a Stage 6-sized feature.
- Cost of being wrong: the kit has no mute until it adds one (one switch in its Settings).

**D5. Title count on the server.**
- (a) Client only (reference). (b) The app's SSR title callback adds it from the prop.
- **Recommend (a).** Inertia's title callback has no props (`INERTIA:4553`), the title is outside React's tree, so the browser adds it after load without a mismatch.
- Cost of being wrong: a server-rendered first paint without "(3)" for a fraction of a second.

**D6. ⚠ How an open tab shows a desktop notification.**
- (a) `new Notification(...)` (reference). (b) The push worker's `registration.showNotification` when registered, else (a).
- **Recommend (b).** It works on Android (where (a) throws, `REF/js/browserAlerts.ts:241-243`), and the click is then handled by the worker exactly like a push's.
- Cost of being wrong: a click on a tab-made notification goes through the worker's visit message instead of `store.open(item)`; both mark read and visit.

**D7. ⚠ What sends the push (the dependency question).**
- (a) Our own RFC 8291 + VAPID on `node:crypto` and `fetch`, no dependency (as the reference does in PHP). Node 24 has every primitive (box, confirmed by running).
- (b) `web-push` as an **optional peer**, imported lazily only when `push` is configured (the way Facteur imports it, `FADON/channels.mjs:107-110`). It brings its own dependencies (unverified list in the box).
- (c) Facteur's webpush channel: ruled out by §1.1.
- (d) Leave sending to the app: the package stores devices, builds the payload and calls an app hook.
- **Recommend (a)**, ported from the reference's PHP with the RFC 8291 example and a decrypt round trip as tests, about 300 lines. The roadmap kept server dependencies at zero, and (b) would still need our own handling of 404/410, hosts and payload size.
- Cost of being wrong: (a) is cryptographic code we own (a bug there shows as pushes refused by a push service, not as a leak: the encryption is checked against the RFC vector); (b) costs an install step and a lazy import.

**D8. ⚠ Push rides the inbox channel.**
- (a) `InboxMessage.push()`, dispatched from `#deliver` (reference). (b) A separate Facteur channel `inboxPush()` with `asInboxPushMessage`. (c) Facteur's `webpush` (the gap map's plan, `gap-map:75,239`).
- **Recommend (a).** Only the inbox store knows the row id, the quiet/throttle/pause verdict and the "push needs in-app" rule (§1.2). This departs from the gap map's plan, hence ⚠.
- Cost of being wrong: an app that wants a push without an inbox item cannot have one (the reference accepts the same).

**D9. ⚠ When and how the push is sent.**
- (a) After commit, not awaited: the send runs in the background of the process, errors logged. (b) Awaited inside `#deliver` (the commit hook or the plain path), with a short timeout. (c) A queued job (reference, `REF/src/Push.php:169-175`), which needs a queue package we do not depend on. (d) An app hook `push.dispatch(job)` that defaults to (a).
- **Recommend (d) defaulting to (a).** The kit sends from a durable workflow's step, where (a) is safe; a CLI command that exits right after sending must `await inbox.push.settled()` (a promise of the sends in flight), documented. An app with `@adonisjs/queue` plugs a job in.
- Cost of being wrong: (a) alone loses a push when the process exits mid-send; (b) slows every send by the slowest push service.

**D10. ⚠ Tenancy of devices and of the `open` route.**
- Devices: (a) per person, no tenant (reference has no context column); (b) per person and tenant.
- `open`: (a) find the row across the owner's tenants (reference, `InboxController.php:117-149`); (b) current tenant only (today, `inbox_manager.ts:2420`).
- **Recommend (a) for both.** A device belongs to a person, like the pause (Stage 4 decision 2); a push from tenant B clicked while A is current must open, not 404. Ours today differs, hence ⚠ on the route.
- Cost of being wrong: a user in two tenants cannot keep push on in one only (a later per-tenant column is additive).

**D11. Where the worker file comes from.**
- (a) A package route `{prefix}/push/worker.js?v=<hash>`, public, narrow scope `{prefix}/push/` (reference). (b) A stub `configure` publishes into `public/`. (c) A module the app imports in its own worker.
- **Recommend (a).** Nothing to copy, updates with the package, cannot be left out of a production build (§9); the narrow scope never intercepts the app's requests. (c) as a documented option for apps that already have a worker and want one registration.
- Cost of being wrong: an app with its own root-scoped worker has two registrations; harmless.

**D12. ⚠ The push's tag (one notification per item on the device).**
- Our rows change id on `key()`, collapse and wake (§5.B); the reference's do not.
- (a) The current id (a key replacement shows a second notification). (b) A stable tag: `k:` + hash of `unique_key` for keyed rows, `g:` + hash of `group_key` for collapsing rows, else the id.
- **Recommend (b).** The arrival toast keeps using the id; the push close-on-toast maps tag → id through the payload's `data.id`.
- Cost of being wrong: (b) makes two separate windows of one group share a tag, so the newer replaces the older on the device, which is what a user expects for one thread.

**D13. ⚠ Privacy on shared browsers, and the absolute URL.**
- The listeners on `session_auth:logged_out` and `session_auth:login_succeeded` (reference behaviour): yes.
- **Release** on mismatch (§7): (a) add it; (b) no.
- **Preview**: (a) `push.preview: 'full' | 'generic'`, default `'full'`; (b) always full (reference).
- **Absolute `navigate`** (Declarative Web Push needs one; the reference uses `route()` with `APP_URL`): (a) the origin recorded from the subscribe request's `Origin` header, with `push.url` to override; (b) a required `push.url`.
- **Recommend: listeners, release (a), preview (a), origin (a).** Each is small; together they close the cookie-cleared gap and let an app hide content on lock screens.
- Cost of being wrong: release could remove a device a user meant to keep if the cookie is lost on that browser (they turn it on again with one click).

**D14. ⚠ How push appears in the preferences.**
- (a) Auto-add a "Push" channel while push is on (reference, `DefinesPreferenceCategories.php:53-60`). (b) The app lists `push: { label, via: ['push'] }`; `defineConfig` accepts `push` in `via` only while push is configured; without a channel covering it, pushes follow the inbox verdict alone.
- **Recommend (b).** Stage 4 made every column explicit and translated by the app (`KIT/config/inbox.ts` `preferences.channels`); an invisible column would be the only exception.
- Cost of being wrong: an app forgets the line and has no Push column; README quick start shows it.

**D15. Push needs in-app.**
- Server: a category switched off for the inbox stores nothing, so it pushes nothing (already true, §1.2). Client: the push switch is disabled with a reason while the category's in-app switch is off (reference `REF/js/preferences.ts:251-270`), new key `inbox_preferences_needs_inbox`.
- **Recommend** as the reference.

**D16. Quiet arrivals and the pause.**
- As §1.4: title and badge count them; no sound, desktop or push. Locked and critical are never quiet.
- **Recommend** as the reference. A paused user's push is dropped, not held (`REF/docs/notification-center/web-push.md:166-168`).

**D17. ⚠ The key command.**
- `inbox:push:vapid` generates a pair. (a) Write `.env` like the reference. (b) Print `VAPID_PUBLIC_KEY=…` lines and the `config/inbox.ts`/`start/env.ts` snippet, write nothing.
- **Recommend (b).** The app's `.env` is the app's; printing keeps the command safe to run anywhere. `--force` is then meaningless; rotation is documented.
- Plus `inbox:push:check` and `inbox:push:test <id>` as in the reference.
- Cost of being wrong: one copy-paste.

**D18. ⚠ Bad keys.**
- (a) Every page fails (reference). (b) Boot fails with the fix, like any `defineConfig` error.
- **Recommend (b).** Our config errors already fail at boot (`E_INBOX_INVALID_CONFIG`).
- Cost of being wrong: a worker process that never serves pages also refuses to boot with bad keys; that is what one wants.

**D19. Limits.** 20 devices per person (oldest removed), endpoint ≤ 2048, `hosts` allowlist, TTL 86400, `Urgency: normal`, `Topic` from the tag, payload ≤ 3993 bytes with body then title shortened (reference). **Recommend** as the reference.

**D20. Device names.** Browser and platform parsed from the stored user agent on read (reference `PushSubscription.php:115-155`). **Recommend** as the reference; names in the client's translations.

**D21. Which kit notices push.** (a) `MemberInvitedNotification` only. (b) Also `PasswordResetRequestedNotification` (locked and critical: it would push even during a pause). **Recommend (a)**; (b) is the author's call.

**D22. A manifest in the kit for iOS.** Out of Stage 5; the control says "Home Screen". **Recommend** leaving it.

**D23. The app badge.** In scope although not in the roadmap row (a few lines, the reference ships it). **Recommend** shipping it.

**D24. The done criterion.** §8.1 (automated, CDP, app closed, real worker) plus §8.3 (manual, real push service, by the author). **Recommend** both, and saying plainly in the stage's evidence that the automated run does not cross a real push service.

---

## 12. Risks

- **Real push is proven only by hand.** The automated run stops at the push service (§8.1). A regression in the browser's side of encryption would show only in the manual check. Mitigation: the RFC 8291 vector and a decrypt round trip in unit tests; the fake push service decrypts what the server sends.
- **Own cryptography (D7a).** Mitigation as above; the code is small and has a published vector.
- **Push sent outside a request (D9).** A process that exits right after sending loses it unless it awaits `settled()`.
- **Privacy gaps that remain:** a session that expires without a logout keeps pushing to that browser (§7). Documented; `preview: 'generic'` reduces what shows.
- **Inertia's title handling** may change between versions; the observer approach depends on Inertia replacing `<title data-inertia>` (`INERTIA:4495-4515`). A test on the kit's real head guards it.
- **Web Locks** are missing on insecure origins: every visible tab alerts then (rare: two visible windows side by side on http).
- **Chrome needs the browser running** to receive pushes on desktop; users may expect otherwise (docs).
- **iOS** cannot subscribe in the kit (no manifest).
- **Firefox, WebKit/Safari, a real screen reader, real touch hardware** remain unverified, as in every stage so far; Firefox might become possible in §8.2.
- **MySQL**: `endpoint_hash char(64)` unique is fine; `endpoint text` is not indexed. The kit runs Postgres.
- **CSP** in apps that turn it on needs `worker-src`.
- **The `open` route across tenants** (D10) reads the owner's rows without the tenant filter: it must still filter by owner type and id, or it becomes a cross-user read.

---

## 13. Inherited from Stage 4

The Stage 4 working notes (`.superpowers/sdd/2026-12-02-etapa-4-preferencias-e-pausa/`) will be deleted after the Stage 5 plan is written. Each open item, standing on its own:

1. **The kit's invitation mail has a retry window of about 3 seconds** (`KIT/app/users/workflows/notify_member_invited_workflow.ts:35-36`, `.retries(5).continueOnError()`). Facteur's backoff is fixed at `exponential({ base: 100, max: 5000, jitter: 'full' })` (`FCORE/notifications/notification_sender.mjs:46-54`), so five retries wait about 3.1 s at most; the kit's other mails retry at the workflow step for about 31 s and survive a restart. A mail relay down for ten seconds loses the invitation mail; the run still reports `completed` and only a log line says otherwise. The same holds for the inbox channel (database down a few seconds: the notice is lost and logged). The skill says "retried" without the window. *Carried by:* the kit adoption task (it touches this workflow to add `.push()`): state the window in the skill; a longer window needs Facteur to accept a backoff, or a step of its own for the mail.
2. **That failure log names neither the admin nor, often, the reason** (`notify_member_invited_workflow.ts:38-40`). It logs `{ userId: member.id, errors }`: `userId` is the invitee, Facteur's results carry no recipient, and the `Error` objects inside an array are not serialized by pino's `err` serializer (a plain `Error` prints `{}`). A whole-recipient failure (`shouldSend` throwing) logs an empty list. *Carried by:* the kit adoption task: log one line per failure with `err: one.error`, and name the admin by sending per recipient or by listening to Facteur's `messageFailed` event.
3. **`page()` pays a full counts read where `counts(target)` alone would do** (`OURS/src/inbox/inbox_manager.ts:3066,3070`). It runs `wake(target)` (a probe statement), then `counts(target, { wake: false })`, which also reads the pause while pausing is on and throws that away: one or two extra statements per render of the notifications page. `await this.counts(target)` wakes only when something is due and still takes the marks before `list()`. *Carried by:* own small task (T0).
4. **The shared prop no longer lowers a hydrated list's `visible` when the revision did not move** (`OURS/src/client/core/inbox_store.ts:3655`, `if (stale) lowerVisible(prop.counts.visible)`). Narrow case: another tab archives an item between `page()` and the shared prop on a first load, later the item comes back under its old id (an unarchive) and a poll says the old number; the list does not reload and the item stays missing until the next change. Fix: call `lowerVisible` unconditionally (lowering never hides a reload). *Carried by:* own small task (T0).
5. **When `notificationCategory()` throws, no hidden `once()` row is kept** (`OURS/src/inbox/with_inbox_rules.ts:211-220,241`). The mixin returns before `switchOff`, so the message has no verdict mark; if `store()` then finds the inbox off for the message's category, it keeps nothing, and a mail + inbox class sent once a day mails again each day while the category function keeps throwing (logged each time). This follows the Stage 4 ruling in a fail-open path. *Carried by:* the push sender task, which reads the same verdict for the push column and can decide whether a failed category means "push as the inbox does".
6. **Facteur's mail channel adds the recipient again on every retry attempt** (`FADON/channels/mail.mjs:24,27`, `message.to(targets.email)` before each send). A mail that fails once then succeeds lists the address twice in `To`; nodemailer 10.6.1 deduplicates the SMTP envelope, so it is delivered once; the `resend` transport was not checked. Upstream. *Carried by:* own small task: an issue text for Facteur (set `to` once, or on a copy); no code here.
7. **A manual re-run of the kit's invitation step mails every admin again**, and the collapsed inbox row comes back on top, unread, with its toast. Only after an operator re-runs a completed step or durable recovers a crash mid-step; documented in the kit skill; Facteur mail has no idempotency key. With D21(a) the push would repeat too (same tag, so it replaces on the device). *Carried by:* the kit adoption task (one more sentence in the skill).
8. **Ten invitations are ten mails per admin until digests exist** (Stage 4 final ruling on kit m5, documented in the kit skill). The inbox collapses them; with D12(b) the pushes collapse too (one notification per thread on the device), but the mails do not until Stage 6. *Carried by:* Stage 6; Stage 5 only states the push behaviour in the skill.
9. **`tests/configure.spec.ts` and `tests/build.spec.ts` fail when two test runs share the checkout at the same time.** They write to fixed folders (`OURS/tests/configure.spec.ts:29`, `tests/tmp/configure-app/`; `OURS/tests/build.spec.ts:14,59`, `tests/tmp/build-output/`, removed at the end). Two concurrent runs (a reviewer's and the controller's, or two databases in parallel) overwrite each other; Stage 4 saw `configure.spec.ts` fail in 2 of 4 full runs and MySQL runs collide. Fix: a per-run folder from `fs.mkdtemp`. *Carried by:* own small task (T0), before Stage 5 adds a worker-file check to `build.spec.ts`.
10. **Hydrating rows are kept without comparing revisions** (`OURS/src/client/core/inbox_store.ts:2988-2997`, `judge()`). With the server-side marks an arrival is caught, but a read or archive elsewhere between `page()` and the shared prop shows only after the next change. Predates Stage 4. *Carried by:* own small task (T0), with item 4.
11. **`<NotificationPreferences locale>` is accepted and unused** (`OURS/src/client/react/notification_preferences.tsx:32-36`); the component reloads on the provider's locale, not on this prop. *Carried by:* the push device UI task, whose "Active 5 minutes ago" is the first date the component shows.
12. **Kit decision 18 is still open with the author**: the invitation notice also goes by Facteur `mail` with `withInboxRules()` (`OURS/docs/superpowers/roteiro.md:43`). Stage 5 adds `.push()` to the same class (D21). *Carried by:* no task; ask the author together with the ⚠ decisions.
13. **A woken critical item, or one locked only through `notificationCategory()`, is quiet during a pause**, because the stored row keeps neither fact (documented in Stage 4). Wakes are never pushed (only `store()` dispatches), so push does not widen this. *Carried by:* none; restated so the plan does not "fix" it by pushing wakes.
14. **Not verified anywhere so far:** Firefox, WebKit/Safari, a real screen reader, real touch hardware (and Windows high contrast beyond Chromium's emulation). Stage 5 adds a real push service to the list unless §8.3 is done. *Carried by:* the browser scenarios task (try Firefox per §8.2).

---

## 14. Candidate tasks, in order

Sizes: S ≤ 1 day, M 2–4 days, L about a week (one experienced developer).

| # | Task | Size |
|---|---|---|
| T0 | Inherited fixes in the package: per-run temporary folders in `configure.spec.ts` and `build.spec.ts` (13.9), `page()` counts (13.3), `lowerVisible` (13.4), `judge()` revision (13.10) | S |
| T1 | Browser alerts: `browser_alerts.ts` (title count with the head observer, app badge, Web Lock election, chime/URL sound with the burst window, desktop notification), `alerts` option and `configure()`, `requestNotificationPermission`, translations, unit tests from `REF/js/browserAlerts.test.ts`, README | M |
| T2 | Push foundation on the server: config and boot checks (D17, D18), `push` pseudo-channel in preferences (D14) and its `push: true` flag in the listing, migration stub and `configure`, model, subscribe/unsubscribe/release/devices routes, device cookie, shared prop `push`, worker route (D11) and the worker file in the build, wire types | M |
| T3 | Push sender: VAPID JWT, RFC 8291 encryption (RFC vector first), payload builder with size limit, tag (D12) and absolute URL (D13), `fetch` to allowed hosts, 404/410/expired cleanup, `InboxMessage.push()`, dispatch from `#deliver` with the push verdict and D9's hook and `settled()` (with 13.5) | L |
| T4 | Shared browsers: logout/login listeners, release, `preview` (D13); the `open` route across the owner's tenants (D10) | S |
| T5 | Commands `inbox:push:vapid`, `inbox:push:check`, `inbox:push:test` | S |
| T6 | Client push: the service worker (push, click, visit/shown messages), `push_store.ts` with the per-page check and release, device control and other-devices list in `<NotificationPreferences>` (with 13.11), "push needs in-app" in the table, `usePush()`, translations, unit tests from `REF/js/push.test.ts` and `pushWorker.test.ts` | L |
| T7 | Testing helpers (`fakePush`, `assertPushed`, `assertNotPushed`, `assertNothingPushed`, `createPushSubscription`), README sections, CHANGELOG, NOTICE credits | S |
| T8 | Kit adoption: config and env names, migration, `alerts` in `startNotifications()`, `.push()` on the invitation (D21), Settings copy, en/pt texts, specs, stories, skill (with 13.1, 13.2, 13.7, 13.8) | M |
| T9 | Browser scenarios A1–A3, P1–P4 in Chromium (§9), the CDP closed-app delivery (§8.1), the Stage 1–4 regression suites, a Firefox attempt (§8.2), the manual checklist for the author (§8.3) | M |

About two weeks in total, as the roadmap estimates. T1 is independent of T2–T7 and can run in parallel; T6 needs T2's wire types; T9 needs everything.

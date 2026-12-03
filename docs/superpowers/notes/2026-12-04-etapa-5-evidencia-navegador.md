# Etapa 5 (Task 9) browser validation: evidence

Browser alerts and web push in the starter kit, in a real Chromium. Package `feat/kit-adoption` at `2e86106` for every run (its README was corrected afterwards in `89a25ca`, prose only); kit `feat/adonis-inertia-notifications` at `0090d18` for every run (a skill text corrected afterwards in `aa2e144`, prose only). Keys in this file are redacted; none was ever written to a repository.

## What the automated run proves and what it does not

The run proves, in a real Chromium 155 (Chrome for Testing, new headless mode) against a real kit instance (production build) on PostgreSQL: that a real invitation made in the app makes the kit's server send a real web push over HTTP, which a fake push service accepts only after verifying its VAPID signature against the app's public key and decrypting its body with the device's private key (the harness generated the device's keys, so the bytes on the wire are proven end to end); that the decrypted payload, handed to the **real** service worker registered by the real page while **every tab of the app was closed**, shows one notification with the item's title, body, tag and link; that the link reads the item and lands on its URL; and that the alerts, the device control, the other-devices list and every shared-browser rule behave as the README says in the real browser, with real Web Locks, `BroadcastChannel`, service worker, `getNotifications()` and (in a raw DevTools run) real hidden tabs. **It does not cross a real push service, nor the browser's own decryption:** the subscription is a fake `PushManager` whose keys the harness holds (headless Chromium refuses to subscribe: "AbortError: Registration failed - permission denied"), and the DevTools protocol hands the worker the cleartext. It does not click a real system notification (automation cannot; the worker's click handler ran from a synthetic `notificationclick`). The real-push-service half of the done criterion (decision 24) is the author's manual run below.

## Totals

| Group | Script | Log | Result |
|---|---|---|---|
| Alerts (Playwright; A1 en+pt, A2, A3, the permission button) | `e5-alerts.mjs` | `run-alerts-final.log` | **28/28** |
| Alerts with real tab visibility (raw DevTools, no Playwright on the pages) | `e5-raw.mjs` | `run-raw-final.log` | **8/8** |
| Push: P1 (en+pt), P1h, PA, P2, P3, P4 (en+pt), PF, PC, PC2, PL | `e5-push.mjs` | `run-push-final.log` 42/43; P4 again `run-push-final-p4.log` 12/12 | **43/43** (P4i was a harness bug, below) |
| Push: PO (en+pt), PK, PX, PW | `e5-push2.mjs PO PK PX PW` | `run-push2-final.log` | **9/9** |
| Dev build: H1 hydration (en+pt), H2 hot reload, PI insecure origin (en+pt, push on and off) | `e5-dev.mjs` | `run-dev-final.log` | **7/7** |
| **Browser totals, this stage** | | | alerts **36/36**, push **56/56** (43 + 9 + PI 4), hydration and hot reload **3/3** |
| Firefox | `e5-firefox.mjs` | `run-firefox-1.log` | **0/2: does not launch** (system libraries) |
| Regression, Stages 1–3 | `e2e-earlier.mjs` (from `build.sh`) | `run-earlier.log` 114/116; S8 again `run-earlier-2-s8.log` 2/2 | **116/116** (S8: harness time-of-day assumption, below) |
| Regression, Stage 4 | `e2e-etapa4-new.mjs` | `run-etapa4-new.log` 44/46 | **46/46** (N11b by the diff, as in Stage 4) |

Earlier logs of each group (`run-*-1.log`, `run-push-p*.log`, `run-dev-1..3.log`, `run-raw-1/2.log`) are the development runs; every failure in them is listed under "Harness corrections".

## How the harness was isolated

- **Kit worktree:** `git worktree add --detach scratchpad/kitwt/adonisjs-starter-kit HEAD` (0090d18), its own `pnpm install --prefer-offline`. The kit's dependency `file:../../../adonis-notifications` resolves from the worktree to `scratchpad/kitwt/adonis-notifications`, a **symlink to the real package checkout**; pnpm injected a copy, and `diff -rq` showed the injected `build/` identical to the package's (`bin/` and `tests/` aside, which `files` leaves out). The author's tree, its `pnpm dev` (3333, HMR 24678) and its containers (5432, 6379, 1025, 8025, 5050) were never touched. (`pnpm install` ran the kit's `prepare`, `lefthook install`, which rewrote the shared `.git/hooks` with the same hooks.)
- **Ports:** production build :3344, dev build :3355 (HMR 24699, Vite cache in this folder), fake push service 127.0.0.1:3399, a "another site" page 127.0.0.1:3398, raw Chromium DevTools 9335 (probes 9333), throwaway Mailpit `adonis-notifications-mailpit-tmp` 127.0.0.1:1039/8039.
- **Database:** only `app_test` on 127.0.0.1:5440 (prepared with the kit's own `NODE_ENV=test node ace db:prepare-test`, seeded with `db:seed`, the harness's `e2e:users`), Redis 127.0.0.1:6390. No other database was queried.
- **Environment:** only on the command line (`env.sh`, `env-push.sh`); no `.env*` file was read or written. VAPID pairs from `node ace inbox:push:vapid` in the worktree, kept in `vapid.env` / `vapid2.env` (mode 600, scratchpad only, deleted at the end); `VAPID_SUBJECT=mailto:ops@starter-kit.test`; `APP_URL=http://localhost:3344`.

## Harness-only patches (in the worktree only, never committed; `setup.sh` / `restore.sh`)

1. The Stage 1–4 patches, unchanged: the e2e routes, pages and commands; `E2E_NO_REALTIME`, `E2E_NO_SNOOZE`, `__E2E_REQUEST_TIMEOUT`, Vite `cacheDir` and HMR port.
2. **`config/inbox.ts`:** `hosts: process.env.E2E_PUSH_HOST ? ['fcm.googleapis.com', process.env.E2E_PUSH_HOST] : undefined` in the `push` block (the harness push service `push.e2e.invalid` on `push.hosts`; unset, the defaults).
3. **The push sender's test seam, from the app:** in the e2e routes file, only with `E2E_PUSH_FAKE` and `E2E_PUSH_HOST` set: the inbox manager's push manager is asked for its internal test hooks (the symbol whose description is `adonis-inertia-notifications.testHooks`, found on its prototype, the same hook the package's delivery tests use), and `useFetch` gets a function that refuses every host but `push.e2e.invalid` and sends that request **unchanged** (method, headers, body, `redirect: 'manual'`, deadline) to `http://127.0.0.1:3399` with the same path. **The package's production checks are not weakened:** the endpoint is still checked as `https`, without a port, on `push.hosts`, at subscribe and at send; only the transport of an allowed request is redirected, from inside the harness's own process. No `node_modules` file was patched for this.
4. Harness routes: `GET /_e2e/send` (in-process sends: `push`, `quiet`, `key`, `toast`, `link`, `reset`), `GET /e2e-root-sw.js` (an app's own root service worker, P1h). `e2e:notify` gained `--push` and awaits `inbox.push.settled()`.
5. **`vite.config.ts`** (dev server only, with `E2E_HMR_PORT`): `watch.ignored` drops `'**/tmp/**'`, which matched the whole worktree (it lives under `/tmp`), so a hot reload could be triggered (H2).
6. **PW only:** a comment appended to the injected copy's `build/src/push/worker.js` (a new worker version), restored byte for byte right after (`cmp` with the package's build: identical).
7. **Browser side** (init scripts, `push-lib.mjs`, `e5-lib.mjs`): the fake `PushManager` (`subscribe`, `getSubscription`, `permissionState`) backed by `localStorage`, with the harness's P-256 pair and auth secret per browser context and endpoints `https://push.e2e.invalid/send/<device>-<n>`; spies on `OscillatorNode.start` (the chime's 880 Hz note), `HTMLMediaElement.play`, `Notification` (constructor, `close`, `requestPermission`), `ServiceWorkerRegistration.showNotification`, the `<title>` writes and the worker's messages; and, in the Playwright alerts runs only, an **emulated** `document.visibilityState` (see below).

## Facts about the browser that shaped the harness

- **Headless shell vs full Chromium.** Playwright 1.64.1's default headless shell (156) reports `Notification.permission === 'denied'` even after `grantPermissions(['notifications'])`; the full Chrome for Testing 155 (`chromium-1247`, new headless) honours it. Every run uses the full build. Both refuse `pushManager.subscribe` at once: `AbortError: Registration failed - permission denied` (`probe-push-shell.log`, `probe-push-full.log`). So **real headless Chromium gives no subscription**; the survey's approach (a fake `PushManager` with harness keys) was used.
- **Notifications in headless work:** `registration.showNotification` and `getNotifications()` do (the worker's and the page's), and `new Notification` shows when granted (`probe-p4.log`).
- **CDP delivery with every app tab closed works:** `ServiceWorker.enable` on an `about:blank` page lists the registration (`workerRegistrationUpdated`), and `ServiceWorker.deliverPushMessage(origin, registrationId, data)` runs the real worker's `push` handler with no app tab open. The survey's fallback (a hidden app tab) was not needed.
- **Visibility.** Playwright keeps every page "visible", even a background tab of one window and with focus emulation off (`probe-vis*.mjs`). A raw Chromium driven over the DevTools protocol without Playwright has real hidden background tabs (`probe-vis-raw.mjs`). So: the Playwright alerts runs **emulate** visibility (A3, PA: the page's `visibilityState` is the harness's; locks, channel, notifications are real); `e5-raw.mjs` repeats the election with **real** visibility (R1–R8).
- **User activation.** Playwright's `page.evaluate` runs with `userGesture: true`, which gives the page user activation (`probe-activation.mjs`). A page loaded by `goto` has `hasBeenActive === false`. The "never clicked" checks read through `Runtime.evaluate` with `userGesture: false`.
- **Insecure origin and the production build:** the kit's session cookie is `Secure` in production, so over plain `http://lan-e2e.test` (a non-localhost name mapped to 127.0.0.1 with `--host-resolver-rules`) nobody can sign in to the production build at all. The insecure-origin checks (PI) run on the dev build.

## Results per scenario

### Alerts (`run-alerts-final.log`, `run-raw-final.log`)

| | Scenario | Result | Observed |
|---|---|---|---|
| A1a | an arrival puts "(1) " in front of the title, en/pt | PASS | "AdonisJS Starter Kit" → "(1) AdonisJS Starter Kit" in 8–10 ms |
| A1b | a client visit changing `<Head>` keeps the count, once | PASS | writes during the visit: ["(1) AdonisJS Starter Kit", "(1) Settings - AdonisJS Starter Kit"] (pt "(1) Configurações - …"): one write, no "(1) (1)", no loop |
| A1f | a partial reload (`router.reload({ only: ['inbox'] })`) | PASS | no title write at all |
| A1c | a read made in another tab clears this tab's title | PASS | 4 ms after the read |
| A1d | reading the item in this tab (its row in the bell) | PASS | |
| A1e | signing out clears the count | PASS | "/" → "Home - AdonisJS Starter Kit" / "Início - …" |
| A2a | one arrival plays once, in one tab of three | PASS | `[0,0,1]`, `AudioContext.state` "running" |
| A2b | five arrivals within 2 s play once | PASS | `[0,0,1]` |
| A2c | a paused user's arrival plays nothing; the title counts | PASS | title "(7) …" |
| A2d | during the pause the locked, critical password-reset notice sounds | PASS | one chime |
| A2e | a tab never clicked plays nothing | PASS | `hasBeenActive:false`; the title counts |
| A2f | after one click the next arrival plays | PASS | `AudioContext` "running" |
| A3a | two visible tabs: one sound, no system notification, one lock held, one pending | PASS | `navigator.locks.query()`: held 1, pending 1 |
| A3b | every tab hidden: one arrival, one system notification | PASS | `new Notification` (push not on in that browser), tag = the item's thread |
| A3c | read elsewhere → the notification closes | PASS | |
| A3h | a `key()` replacement closes the old notification and shows the new | PASS | show "A3 key 1" → close "A3 key 1" → show "A3 key again 1", same `k:` tag |
| A3d | an app tab visible: no system notification, the visible tab sounds | PASS | |
| A3e | a quiet arrival (pause), every tab hidden: no system notification | PASS | |
| A3f | the holder goes hidden while another is visible: the visible one takes over | PASS | sound in the visible tab, no notification |
| A3g | the holder closes: the other takes the lock and alerts | PASS | lock held 1, pending 0 |
| R1 | **real** hidden tabs (another site in front): one notification, one sound from the hidden holder | PASS | the hidden elected tab plays the chime too, as the README says |
| R2 | an app tab really in front: no notification, its sound | PASS | |
| R3 | two windows: the holder's window minimized, the other window's tab visible takes over | PASS | |
| R4 | the holder tab closes, every tab hidden: a remaining tab takes the lock and shows the notification | PASS | |
| R5 | a visible window never clicked takes the election: the arrival is silent everywhere (toast and count only) | PASS | the README's caveat, observed |
| R8 | the election moves right after a sound: the new holder stays quiet within 2 s (shared through `localStorage`), then plays | PASS | |
| R6 | the holder **frozen** (`Page.setWebLifecycleState`), every app tab hidden: nothing alerts anywhere; once another app tab comes to the front it takes over and alerts | PASS (observation) | a frozen holder keeps the lock and silences the arrival (CDP forces the freeze; whether Chrome's Memory/Energy Saver freezes a tab that holds a Web Lock was not established) |
| R7 | bfcache | observation | the page is **not** restored from the back/forward cache: `notRestoredReasons: ["BroadcastChannelOnMessage"]`. The package's cross-tab channel (same name, used since Stage 1) has a listener whatever the alerts, so this is not a cost of the alerts alone |
| AP1 | push on: nothing prompts on load, the device control shows, no separate allow button, en/pt | PASS | |

### Push (`run-push-final.log`, `run-push-final-p4.log`, `run-push2-final.log`, `run-dev-final.log`)

| | Scenario | Result | Observed |
|---|---|---|---|
| P1a | Settings: the Push column and the control "Off", nothing asked on load, en/pt | PASS | columns Category / In the app / Email / Push (pt Categoria / No app / E-mail / Push) |
| P1b | Turn on: a row, the device cookie, the real worker at `/_notifications/push/` | PASS | `worker.js?v=3486e8e6f57a9c60`, stored origin `http://localhost:3344`, UA kept |
| P1c | reload: stays on | PASS | one `POST /push/subscribe` (refresh) on load |
| P1d | Turn off: row gone, browser unsubscribed, cookie cleared | PASS | |
| P1e | permission denied (`Browser.setPermission`): "blocked", no button | PASS | |
| P1f | never asked: Turn on asks from the click with transient activation; headless answers "denied" → "blocked" | PASS | the prompt counts as a gesture after the store's synchronous emit |
| P1g | no `PushManager`: no control at all | PASS | |
| P1h | next to an app's root service worker (`/` scope, controlling the page) | PASS | two registrations, ours at its narrow scope with no `Service-Worker-Allowed`, `getRegistration(scope)` finds ours, on after reload |
| PI1 | plain http on `lan-e2e.test` (dev build), push on: "Push notifications need a secure connection…" (pt "As notificações push precisam…"), no button | PASS | `isSecureContext:false`, `Notification.permission` "denied", no `serviceWorker`, no `locks` |
| PI2 | same origin, push off: no allow button | PASS | |
| PO1 | push off (no keys): no Push column, no device control, no registration, worker route 404, the allow button shows, nothing asked on load, en/pt | PASS | |
| PO2 | the allow button asks from the click; headless answered "denied" (button hides) or, in another run, "default" (dismissed: the button stays, correctly) | PASS | `run-push2-2.log` has one "default" |
| PO3 | already granted: no allow button | PASS | |
| P2a–c | two contexts as two devices: each lists the other; A removes B; B's next page releases its subscription and shows Off | PASS | "Chrome on Linux · Active just now · Remove" |
| P3a | A turns push on and signs out: row gone, cookie cleared | PASS | the browser still holds the subscription |
| P3b | B signs in on that browser: the page releases it; a push to A reaches no device | PASS | no request at the fake |
| P3c | A signs in again (session gone, device cookie kept): kept, receives | PASS | 201, decrypted |
| P3d | cookies cleared, subscription kept, B signs in: release deletes A's row | PASS | |
| P3e | the same user after the cookies were cleared: recognised by its endpoint, stays on, cookie written again | PASS | |
| P3f | impersonation: the admin's device on that browser is removed at the impersonation, the page releases the subscription; after stopping, push is off there | PASS | as the README's table says ("on purpose") |
| — | a tenant | n/a | the kit has no tenants (P5 is a package test only) |
| PA | push on, every tab hidden: the tab's alert goes through the worker's registration; `getNotifications()` lists it with `data.id`; the push of the same item replaces it (one entry under its tag); reading closes it | PASS | decision 6 in a real browser |
| P4a | **a real invitation** (the manager invites through `/users/invite`): the kit sends a real push to the fake, VAPID verified (ES256, `aud` `https://push.e2e.invalid`, `exp` in 12 h, `sub` the subject), decrypted (`aes128gcm`, record 4096), 201 | PASS | headers `TTL: 86400`, `Urgency: normal`, a `Topic`; payload `{ web_push: 8030, notification: { title: "Invited to the team: guest…@repo.com", body: "See who was invited in the users list.", navigate: "http://localhost:3344/_notifications/<id>/open", tag: "g:207b…", lang: "en", … }, mutable: true }`; no `icon` (the avatar is not https) |
| P4b | **every app tab closed** (only `about:blank` left): the payload handed to the real worker shows ONE notification with that title, body, tag and link | PASS | read from the worker and from a page of the origin |
| P4c | visiting the link: the item is read, the redirect lands on `/users` | PASS | |
| P4a–c pt | the pt-BR admin: "Convite para a equipe: …", "Veja os convites na lista de usuários.", `lang: "pt"` | PASS | |
| P4d | the fake answers 410 once: the row is deleted | PASS | |
| P4e | a paused admin: no request at the fake | PASS | |
| P4f | Team/Push off: the invitation is in the app, no push | PASS | |
| P4g | ten invitations: 5 pushes (the team throttle makes the rest quiet), all with the one thread tag; delivered, the device keeps ONE notification | PASS | inbox: one collapsed row |
| P4h | an unreadable push: the fallback (title "localhost", fixed tag) | PASS | |
| P4i | `node ace inbox:push:test <id>` | PASS | `[ success ] Chrome on Linux · push.e2e.invalid · 201 · accepted`; "Test push", tag `inbox-push-test`, `data: {}` |
| PF | a push while an app tab is open and focused: the worker shows it `silent: true`, the page (its toast on screen) closes it within ~300 ms | PASS | **`event.source` is filled** for the uncontrolled page: the worker, `…/worker.js?v=…`; `event.origin` the page's origin |
| PC | synthetic `notificationclick` in the real worker, app open: the worker posts `visit`, the page visits with Inertia, the item is read | PASS | not a real click; `waitUntil` on the synthetic event did not throw |
| PC2 | same with no app window: after the wait the worker calls `clients.openWindow(link)` | PASS (as expected) | Chromium: `InvalidAccessError: Not allowed to open a window.` (no user activation from a synthetic event) |
| PL1 | an item on another origin, clicked with the app open: the page has the item and opens it as its row (read, no `/open` request), the whole window goes there | PASS | |
| PL1b | the page's fallback, an Inertia visit of `/open`: **409 with `X-Inertia-Location`**, the window goes to the other origin | PASS | Chromium logs the 409 as a failed resource in the console (expected) |
| PL2 | the same link as a plain navigation: 302 to the other origin | PASS | |
| PK | a key rotation (server restarted with another pair): the next page gets **409 `vapid-key-changed` through Inertia's HTTP client**, unsubscribes, subscribes once with the new key, saves (200), removes the old row; the next page does not churn; a push signed with the new key decrypts | PASS | requests: 409, 200, unsubscribe 200; second load: one refresh 200 |
| PX | what the kit answers the refresh without a session or with a bad CSRF token | PASS | in the browser both are redirects (CSRF fails first: 302 back to `/settings`); from Node with the session gone and a valid-looking token: **401** `{"errors":[{"message":"Sign in to continue."}]}`. Both leave the subscription alone (fix I1) |
| PW | a new worker version (`?v=` changes): the page registers it, it activates in ~230 ms, the subscription and the row stay | PASS | |
| H1 | dev build, en/pt, browser in America/Sao_Paulo: `/notifications` server-rendered with the paused line, `/dashboard`, `/settings` (client-rendered, device section on): **no hydration warning**; titles "(1) …" | PASS | |
| H2 | dev build: an edit of `notifications.tsx` with "(1)" on the title | PASS | Vite sends `js-update` then `full-reload`: the page reloads; one count, the next arrival "(2) …" |

### Regression

- **Stages 1–3:** 114/116 in `run-earlier.log`; the two failures were **S8 en/pt** only: the scenario expected the second snooze time to be "tomorrow", true in the morning (Stage 4 ran it at 10:30 UTC); at 21:06 UTC there is no "later today" time, the list starts at "tomorrow" and the second is "next week". Harness fragility: the assertion now compares with the option Tab reached; **S8 2/2** in `run-earlier-2-s8.log` → **116/116**. The polling scenarios (C1, C7, 12a/12b, the W-series without realtime, the Stage 3 polling ones) passed with no change. The "unexpected" console lines are the same as in Stage 4 (S4's blocked Transmit requests, the known 400 of `switch`).
- **Stage 4:** 44/46; the two are **N11b en/pt** (harness-only SSR of `/settings`), whose one hydration diff is again only the theme picker's `ThemeOption`/`RadioGroupItem` (`aria-checked`/`data-state`), nothing from the preferences table → **46/46**, as in Stage 4. Both regression suites ran with push **off** (the kit keyless, as its CI and dev server are), so N1's two columns hold.

## Harness corrections (development runs → final)

- A2e/A2f (`run-alerts-1.log`): `page.evaluate` itself gave activation; reads moved to `Runtime.evaluate` without a gesture. Then the A2e title assertion expected "(1)" with earlier unread items around (`run-alerts-2-a2.log`).
- R3 (`run-raw-1.log`): hiding a holder alone in its window needs the window minimized, not another tab activated.
- P1e (`run-push-p1-1.log`): `Browser.setPermission` needs the context's `browserContextId`.
- P3 (`run-push-p23-1.log`, `run-push-p3-1/2.log`): the sign-out helper had no wait for the router; then signing out right after a page load races that page's own check: the refresh answered after the sign-out listener removed the device, with `subscribed: false`, so the page released the browser's subscription (benign; a sign-out made after the page settled leaves the subscription for the next user's release, as the README says). The helper now lets the page settle.
- PF/PL (`run-push-pfcl-1.log`, `run-push-pfl-2.log`): the silent flag is read inside the worker; PL2's redirect read without following it; PL1b added for the 409 path.
- PI (`run-push2-1.log`): the production build cannot sign in over plain http (Secure cookie); moved to the dev build. The spy init script threw on an insecure origin (no `ServiceWorkerRegistration`), guarded.
- PO2: headless sometimes dismisses the prompt ("default") instead of denying; both outcomes are asserted correctly.
- P4i (`run-push-final.log`): a synchronous exec blocked the harness process that hosts the fake push service, so the command timed out at 10 s; made asynchronous (`run-push-final-p4.log`).
- H2 (`run-dev-1/2.log`): no hot reload happened because the kit's watcher ignores `**/tmp/**` (harness patch 5).

## The browser-only lists of the reviews, item by item

**task-1 review / report (alerts), after fix rounds 1 and 2**
1. Inertia's head manager: count kept on a `<Head>` visit (A1b), one write per visit, no flicker loop, a partial reload writes nothing (A1f), SSR hydration leaves the title alone (H1: no warning; the server title has no count). **Verified.**
2. `close`/`click` order on a real click, any platform keeping a closed notification clickable: **not exercisable** (automation cannot click a system notification).
3. Real Web Locks + `BroadcastChannel`: three tabs one sound (A2a); holder closes → handover (A3g, R4); minimize the elected window while another is visible → the visible one takes over, no notification (R3, A3f); a hidden older tab vs the visible one (R2/R3: the visible one holds). Frozen tab: R6 (frozen holder silences everything until a tab comes to the front; CDP-forced). Discarded tab: **not exercised**. bfcache: R7 (not restored, `BroadcastChannelOnMessage`).
4. The sound window across tabs through `localStorage`: R8 **verified**. Private window with blocked storage: **not exercised**.
5. `notification.close()` removing the entry from the OS notification centre: **not exercisable** headless (no OS notification centre); the browser's list is cleared (A3c, PA).
6. Autoplay: `userActivation` (A2e/A2f, R5) **verified in Chromium**; Safari's suspended `AudioContext`: **not exercisable** (no WebKit); sound from a hidden holder: R1 **verified**; a visible never-clicked tab that takes over is silent: R5 **verified**.
7. `requestNotificationPermission()` from a click only, never on load: P1f, PO1/PO2, AP1 **verified**; Firefox's callback form: **not exercisable**.
8. `new Notification` on Android: **not exercisable**; replace-by-tag and a `key()` replacement closing the old one: A3h **verified**.
9. `setAppBadge`: **not exercised** (the kit does not turn `appBadge` on; no installed PWA headless).
10. A paused user: no sound, no notification, title counts; locked/critical still sound: A2c, A2d, A3e **verified**.
11. A second copy of the package: in the kit a hot reload is a full page reload (H2), so two copies never coexist there; the title stayed single. The two-bundle case itself: **not exercised**.

**task-6 review, re-review and report (push client), with fix-wave-a additions**
- Permission prompt still a gesture after the synchronous `emit()`: P1f **verified** (transient activation true at the call).
- `message` reaching pages the narrow-scope worker does not control: PF, PC **verified**; `startMessages()` releasing messages queued during load: **not isolated** (messages arrived; queued-during-load not specifically timed).
- Narrow scope next to an app's root worker, no `Service-Worker-Allowed`, `getRegistration(scope)`: P1h **verified**.
- `navigator.locks` across `fetch` with two tabs, a tab closed mid-request: **not exercised**.
- `getNotifications()` listing the worker's and the page's notifications with `data.id`: PA, P4b **verified (desktop Chromium)**; Android, Safari: **not exercisable**.
- Chrome's tag keying for page notifications (M4): A3h shows the replacement and the close by item; deeper keying **not isolated**.
- Inertia and the 409 `X-Inertia-Location` from `open`: PL1b **verified**.
- `openWindow` after 500 ms in Firefox, `client.focus()` on an uncontrolled client: **not exercisable** (synthetic click has no activation; PC2 shows Chromium refusing `openWindow` then; no Firefox).
- `silent` while focused: PF **verified** (`silent: true`); one sound or two on a same-tag replacement: **not exercisable** (no audible OS notifications headless).
- Brave, iOS standalone, Declarative Web Push: **not exercisable**.
- `PushSubscription.options.applicationServerKey` per browser: **not verifiable** (real subscribe refused headless; the fake supplies it); after a 409 replace, the exact new key: only through the fake (PK).
- The permission `change` event: the allow button hides after the prompt's answer (PO2) in Chromium; Firefox/Safari **not exercisable**.
- The worker update path (`?v=`, `skipWaiting`, `claim`, subscription kept): PW **verified**.
- The kit's auth and CSRF answers to the refresh: PX **verified** (302 for CSRF in the browser, 401 JSON without a session).
- A worker stuck in `installing`: **not exercised**.
- A rejected `showNotification` and the fallback: an unreadable push's fallback **verified** (P4h); a refused option (an icon) **not exercised**.
- `event.origin` equals the page's origin: PF **verified**. `MessageEvent.source` for an uncontrolled page: **filled with the worker** (scriptURL with `?v=`) in Chromium — **verified**.
- The 409 through Inertia's HTTP client: PK **verified**; one churn per load, not more: PK **verified** (single server); a multi-node deploy with mismatched keys alternating: **not exercised**.
- The stale-history `null`-prop case (N3) under Inertia's history encryption: **not exercised**.
- `<PushDevices>` and the preferences-off section after hydration: the kit has preferences on; its device section hydrates without warning (H1).

**task-8 review (12 items for the kit)**
1. Title count under visits, back at 0, no loop: A1 **verified**.
2. Sound silent until a click, one per burst, one tab: A2, R5 **verified** (Chromium; Firefox not).
3. System notification only while no tab visible: A3, R1/R2 **verified**; the click focusing and opening: **not exercisable** (synthetic click: PC); with push on it goes through the worker and the push of the same thread replaces it: PA **verified**.
4. Allow button: prompt from the click, hides after an answer, hidden after the device control's Turn on asked (AP1), hidden on plain http (PI2): **verified in Chromium**; Safari/Firefox change events not.
5. Turning push on for real: registration at `/_notifications/push/worker.js?v=…`, scope `/_notifications/push/`, `POST /push/subscribe`, the cookie, Other devices with a second browser, Remove turning it off on the other at its next page: P1b, P2 **verified** (with the fake subscription).
6. `inbox:push:test` and a real invitation reaching a closed browser: link base `APP_URL` + `/open` **verified** (P4a, P4i); avatar only when https: **verified** (no `icon`, the kit's avatars are not https); the pt admin's push in Portuguese (superseded the "English for a pt admin" note: `localeOf` landed) **verified**; one notification per thread after many invitations **verified** (P4g).
7. Shared browser end to end, impersonation: P3 **verified**.
8. A paused admin gets no push and no sound; the reset notice still sounds: P4e, A2c, A2d **verified**.
9. Brave's pt-BR label and its state: **not exercisable**.
10. iPhone: **not exercisable**; without a manifest the control does not render (P1g shows "no PushManager" → no control in Chromium).
11. Stories: `pnpm test:stories` in the kit tree (report).
12. A long serial step within durable's lease: **not exercised**.

**task-3 review (the sender: what only a real push service settles)**
- Real services' acceptance of the exact request (FCM, autopush, Apple, WNS with `Topic`, `Urgency`, the VAPID form, Apple's `sub` rules): **not exercisable here**; the request the kit sends was verified against an RFC-written fake (P4a) — the author's manual run covers FCM (and autopush with Firefox).
- Whether a real service redirects or quotes the token in an error body: **not exercisable** (the package's tests cover the handling).
- Declarative Web Push displayed as sent (iOS 18.4+): **not exercisable**.
- Same-tag replacement re-alerting (no `renotify`): product question; headless gives no audible signal.
- undici's `redirect: 'manual'`, body cancel and timeout under load: the real kit instance's sends (201, 410 with a body) went through Node's `fetch`; load **not exercised** (the package's delivery tests cover the rest).
- The `open` route `navigate` points to: exists and works (P4c, PL).

## Firefox (survey §8.2)

Playwright 1.64.1 expects Firefox build 1555, which is installed. `firefox.launch()` (as installed, and with `firefoxUserPrefs` turning the push service back on: `dom.push.serverURL`, `dom.push.connection.enabled`, `dom.push.enabled`) fails before any page: "Host system is missing dependencies to run browsers" — `libxcursor1`, `libgtk-3-0t64`, `libcairo-gobject2`, `libgdk-pixbuf-2.0-0`; `ldd libxul.so` also shows the system NSS too old (`NSS_3.126` not found). Installing them needs sudo: not attempted. No system Firefox. **Firefox: not exercised.** (Had it launched, the plan was to record the subscription's endpoint host only and send nothing to Mozilla's service, which is the author's manual half.) WebKit: not attempted (system libraries, as in Stage 3).

## Manual checklist for the author: a real push service (survey §8.3, adapted to the kit at the commits above)

This is the second half of the done criterion (decision 24). Only the author can run it: it needs a desktop browser with a display, a real push service (Google's FCM for Chrome, Mozilla's autopush for Firefox) and the author's own `.env`. Nothing here was run by the automated harness.

**Before you start**

1. In `apps/web`, generate a pair: `node ace inbox:push:vapid`. Put the printed `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` lines in `apps/web/.env`, and set `VAPID_SUBJECT=mailto:<an address on a domain you own>` (not `localhost`, not `example.com`). `APP_URL` stays `http://localhost:3333` (localhost counts as secure, so push works there over plain http).
2. Restart `pnpm dev` (the three variables are read at boot). The boot no longer prints "web push is off".
3. `node ace inbox:push:check` (from `apps/web`): every line `[ success ]`, ending with "Web push is ready". The "Links" line shows each device's origin (the kit no longer sets `push.url`; before a device subscribes it says there is nothing to check yet). Exit code 0.
4. Your admin's id, for the commands below: `docker exec adonisjs-starter-kit_pgsql psql -U <your db user> -d <your dev db> -tAc "select id from users where email='admin@repo.com'"` (or pgAdmin on :5050).

**The run (Chrome; then the same in Firefox if you can)**

1. Open `http://localhost:3333/login` in Chrome, sign in as `admin@repo.com` / `123`.
2. Open **Settings** (`/settings`, the avatar menu → Settings) → section **Notifications**. The table has the **Push** column. Under it, **Push notifications on this device** says "Off. Turn them on…". Nothing asked for a permission when the page loaded.
3. Click **Turn on for this device** → Chrome's prompt → **Allow**. The control says "On. This device gets the notices of the categories you chose for push notifications."
   - Check the row: `select id, notifiable_id, split_part(endpoint, '/', 3) as host, created_at from inbox_push_subscriptions;` → one row for the admin, host `fcm.googleapis.com` (Firefox: `updates.push.services.mozilla.com`). Do not copy the endpoint anywhere: it is a bearer secret.
   - DevTools → Application → Service workers: `/_notifications/push/worker.js?v=…`, scope `/_notifications/push/`, activated.
4. **Close every tab of the app.** Keep Chrome running (on Linux and Windows keep another Chrome window open, or Chrome's "continue running background apps" on; on macOS Chrome keeps running without windows).
5. `node ace inbox:push:test <admin id>` (from `apps/web`) → one line `[ success ] Chrome on Linux · fcm.googleapis.com · 201 · accepted` (your browser and system), and a system notification **"Test push"**, "Pushes reach this device. Open it to go to the app." shows. Screenshot it.
   - If the line says 403 `BadJwtToken` or another 400/401/403: the subject (see the README troubleshooting table). If it says `failed`: the machine cannot reach `fcm.googleapis.com`.
6. A real invitation from another account: in a private window (or another browser), sign in as `manager@repo.com` / `123` → **Users** → **Invite** → a new e-mail address → **Invite**. On the admin's machine (app still closed) a notification **"Invited to the team: <that address>"**, "See who was invited in the users list." shows within seconds. Screenshot it.
7. **Click the notification.** A Chrome window opens on `/users`; the bell no longer counts that notice. Check: `select read_at from inbox_notifications where notifiable_id='<admin id>' order by created_at desc limit 1;` is set.
8. Portuguese: in the admin's Settings choose **Português**, close the app again, invite again from the manager's window → the notification reads **"Convite para a equipe: …"**.
9. Three more invitations within the hour → the device shows **one** notification ("New invitations to the team"), each replacing the previous (one thread tag). Past five in a minute the arrivals are quiet and push nothing (the team throttle).
10. **Sign out on the admin's browser** (avatar menu → **Log out**). Check: `select count(*) from inbox_push_subscriptions where notifiable_id='<admin id>';` → `0`. Then `node ace inbox:push:test <admin id>` → `[ error ] users <id> has no device that receives pushes…`, exit 1, and another invitation shows nothing on that machine.
11. Optional, Firefox: the same steps 1–10 (the host is `updates.push.services.mozilla.com`). Optional, a phone: push needs HTTPS there (a LAN address over http shows "Push notifications need a secure connection"), so it needs a tunnel or a deploy.

**Record** the screenshots and the `inbox:push:test` output (endpoint hosts only, never an endpoint) in the stage's notes. With steps 5–7 and 10 done in Chrome, the real-push-service half of the done criterion is met.

**After:** remove the three `VAPID_*` lines from `.env` (or keep them; with them unset push is off again), and `delete from inbox_push_subscriptions;` in the dev database if you want no device left behind.

## Fixes, checks and clean-up

- **No package or kit code defect was found.** Two texts the browser contradicted were corrected:
  - package `89a25ca` (README): "Browser support and what was verified" now says what a real Chromium verified and what still rests on reading; "The click" says Chromium fills `event.source` for an uncontrolled page; the alerts paragraph no longer says they rest on reading; the browser table names the two rows seen in Chromium. Package checks after it: `pnpm test` 2720 passed, 2 skipped (2722) on SQLite (README mirrors included). PostgreSQL and MySQL were not re-run for a prose-only change: their last totals are the previous task's (2720 + 2 skipped on PostgreSQL, 2722 on MySQL 8).
  - kit `aa2e144` (notifications skill): it still said pushes are in the app's default locale; with `push.localeOf` (kit `b8737e5`) a pt admin's push is in Portuguese (P4a pt).
- **Kit checks** (real tree, harness stopped): `pnpm test` 370 passed, 1 failed of 371 (the known "Health probes / readiness"); `pnpm typecheck` and `pnpm lint` clean; `pnpm test:stories` 93/93.
- **Left behind: nothing.** The worktree was restored (`restore.sh`), its `apps/web/build` deleted, then `git worktree remove` and `git worktree prune`; the symlink and `kitwt/` removed; the Mailpit container removed (`docker rm -fv`); no harness process left (the author's `pnpm dev` was never touched); the VAPID files, the Vite cache and the raw Chromium profiles deleted; `app_test` re-prepared with the kit's `db:prepare-test` (10 migrations, no rows); both real trees clean.

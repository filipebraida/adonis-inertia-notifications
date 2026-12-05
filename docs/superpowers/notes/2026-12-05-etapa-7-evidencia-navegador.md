# Etapa 7 (Task 8) browser validation: evidence

Announcements in the starter kit, in a real Chromium. **The browser ran the library at commit `dd819e0`** (`feat/kit-adoption`), built once (`pnpm install --frozen-lockfile`, `pnpm build`) in a detached `git worktree` of that commit, never the live `build/` of the shared tree (another agent was editing it). The kit ran at commit `265f9b5` (`feat/adonis-inertia-notifications`, `announcements: { broadcast: true }`). The copy pnpm injected into the kit worktree was compared with the snapshot's `build/` by `diff -rq`: identical (`bin/` and `tests/` aside, which `files` leaves out).

## What was proved and what was not

Proved, in Chromium 155.0.8059.12 (Chrome for Testing, new headless) against the kit's production build (A1–A4, A6, A7) and its development build (A5), on PostgreSQL and Redis, with a throwaway Mailpit for the invitation mail:

- **The done criterion (A1).** `node ace inbox:announce notifications.announcements.welcome --body notifications.announcements.welcome_body --expires 7d` exits 0, prints the id and ends in 7 days; two existing users (pt-BR and English) and two people invited **after** the publication, through the real Invite form and the mailed reset link (one pt-BR, one English), each see it in the bell's panel and on `/notifications`: `li[data-announcement="true"]`, the megaphone, the title in their language, and in Chromium's accessibility tree "Não lida: Anúncio: Boas-vindas ao app" / "Unread: Announcement: Welcome to the app", the control "Remover: …" / "Remove: …", no mute control.
- **Per-person state (A2)**, **real time (A3)**, **the end and withdrawal (A4)**, **SSR and hydration on the dev build (A5)**, **audiences and tenants (A6)**, **a burst over eight tabs with real hidden tabs (A7)**; see below.
- The regression suites of Stages 1–6 (numbers below).

Not proved here: Firefox and WebKit/Safari (not run in this task; Firefox does not launch here without system libraries, WebKit is not installed), a real screen reader (only Chromium's accessibility tree through Playwright's `ariaSnapshot()`), touch, load (eight tabs of one user is not load), the OS's own notification collapse (headless Chromium has no notification centre; only what the page asked for is recorded), a click on a system notification after its announcement ended (m-6 click path), sleep/resume of the machine, and React StrictMode double mounting (**the kit does not render inside `<StrictMode>`**, `app/core/ui/app/app.tsx:81-82`; not exercisable in the kit as it is).

## How the harness was isolated (as in Stage 6)

- **Library snapshot:** `git worktree add --detach <scratchpad>/kitwt/adonis-notifications dd819e0`, its own install and build.
- **Kit worktree:** `git worktree add --detach <scratchpad>/kitwt/adonisjs-starter-kit 265f9b5`, `pnpm install --prefer-offline --frozen-lockfile`; the kit's `file:../../../adonis-notifications` resolves there to the snapshot worktree; pnpm injected a copy. The shared kit tree, the author's dev server (3333, HMR 24678) and containers were never touched.
- **Ports:** production build :3344, dev build :3355 (HMR 24699, Vite cache in this folder), raw DevTools 9336/9337 (A7) and 9335 (Stage 5's raw suite), Mailpit `adonis-notifications-mailpit-e7` on 127.0.0.1:1039 (SMTP) / 8039 (API), the Stage 5 fake push service :3399 and "other site" :3398.
- **Database:** only `app_test` on 127.0.0.1:5440 (root/root), Redis 127.0.0.1:6390; environment only on the command line (`env.sh`), no `.env*` read or written. Two throwaway VAPID pairs for the Stage 5 push suites (`vapid.env`, `vapid2.env`, mode 600, deleted at the end).

### Harness-only patches (worktree only, never committed; `setup.sh` / `restore.sh`)

1. The Stage 1–6 patches, unchanged.
2. Stage 7: `config/inbox.ts` gains an audience `e2eEmails: (owner, ...emails) => emails.includes(user.email)`, `broadcast` and `spread` from the environment (defaults: `true`, the library's 1000 ms); the harness routes file gains, with `E2E_TENANT=1` only (`start-tenant.sh`), `inbox.resolveContextUsing((ctx) => <the raw e2e_tenant cookie> ?? null)`.
3. Stage 6's D5 runs patch `config/ssr.ts` and, for the second run, take `locale` off the kit's provider; both restored right after.

## Results per scenario

Logs: `run-a1.log` … `run-a7.log`, `run-a6t.log`, `run-a5.log`; raw numbers of A7 in `a7-burst.json`. Scripts: `e7.mjs` (A1–A4, A6, A6T), `e7-dev.mjs` (A5), `e7-burst.mjs` (A7), probes `probe-*.mjs`.

### A1, the done criterion — PASSED 10/10

| Check | pt | en |
|---|---|---|
| A1a the kit's command line: exit 0, `Published announcement <id>`, end = creation + 7 days (6.99999999 d) | PASS | |
| A1b existing user (admin@ / manager@), bell panel: `data-announcement="true"`, megaphone path, title translated, accessibility tree `paragraph: "Não lida: Anúncio: Boas-vindas ao app"` / `"Unread: Announcement: Welcome to the app"`, `button "Remover: …"` / `"Remove: …"`, controls read/snooze/archive/remove, no mute | PASS | PASS |
| A1c the same on `/notifications` | PASS | PASS |
| A1b/A1c a person invited after the publication (Invite form 302, mailed link, password set, user `created_at` after the announcement's) | PASS ×2 | PASS ×2 |
| A1-0 the command **as the brief and the survey write it** (`announcements.welcome`, without the kit's file prefix): exit 0, but the center shows the raw key `announcements.welcome` (the kit's texts are `notifications.announcements.*`). Recorded as a documentation finding (F-4), not a package failure | PASS (as described) | |

The title of an announcement without `--url` is a `<span>` (no link), so "tabbing to the title link" does not apply to the kit's announcement; the prefix sits outside the title element, as designed.

### A2, per-person state — PASSED 6/6 (X = admin@ pt, Y = manager@ en)

| Check | Result |
|---|---|
| A2a X reads it: X's row read; Y's still unread (state rows: X `read_at` set; Y none) | PASS |
| A2b X archives it: out of X's inbox, in X's Archived tab; Y unaffected | PASS |
| A2c X snoozes it from the item's menu ("Amanhã sáb., 09:00" / "Semana que vem seg., 09:00"): out of X's inbox; Y unaffected | PASS |
| A2d a 20 s snooze with the list open: it leaves, and comes back **42 ms after the end, in its own place** (order newer → announcement → older, same id), no reload; Y unaffected | PASS |
| A2e X removes it with "Remover" by keyboard: gone for X (`dismissed_at`), Y still has it | PASS |
| A2f focus after Remove: the next row's `li[data-inbox-item]`, as after a notification's Delete | PASS |

Found while building A2d: an **unsnooze made outside the list's own store** (another tab, another browser, a script) does not bring the item back into an open list — the same for a notification (D-2 below).

### A3, real time — PASSED 5/5

| Check | Result |
|---|---|
| A3a X (pt) and Y (en), one open tab each on `/dashboard`: fetched once 564 / 676 ms after the commit (spread 1 s), title "(1) …" 634 / 737 ms after it, listed in the bell, no reload, **no toast**, one chime each | PASS ×2 |
| A3b a paused person, every tab hidden, notifications allowed: listed and counted ("(1) …"), `GET /:id` answered `quiet: true`, no chime, no system notification, no toast | PASS |
| A3c two hidden tabs of one person, notifications allowed: **one** system notification (the alert election), `tag` = the announcement id | PASS |
| A3d it closes 3 ms after `inbox:announcements:withdraw` | PASS |

### A4, the end and withdrawal — PASSED 4/4

| Check | pt (page) | en (bell panel) |
|---|---|---|
| A4a `--expires 2m`: the row leaves 30 / 32 ms after the end; the title count goes 137 / 85 ms after it (an earlier run: 868 / 763 ms; the counts are read after the spread: 89 / 53 ms, 828 / 707 ms); no list request, no reload | PASS | PASS |
| A4b the system notification of an ending announcement closes 2 ms after its end (`--expires <ISO>` 16 s ahead) | PASS | |
| A4c `inbox:announcements:withdraw a4w`: out of the open page and panel 1–2 ms after the command exits, counts follow, no reload | PASS | PASS |

A4b's first form (a 2-minute end) could not show it: **headless Chromium closes a system notification by itself ~25 s after showing it** (its `close` event, `probe-endclose3.mjs`), and the package then forgets it (`browser_alerts.ts:642`), correctly. With an end 16 s ahead the close at the end is seen (`probe-endclose4.mjs`, and A4b).

### A5, SSR and hydration on the dev build — PASSED 4/4

| Check | pt | en |
|---|---|---|
| Server HTML of `/notifications` has the row (`data-announcement="true"`), the megaphone, the sr-only label (`Anúncio<!-- -->:<!-- --> ` / `Announcement…`) and the title; the hydrated page shows the same; **no hydration message at all** in the console (not even the theme picker's, which shows on `/settings`) | PASS | PASS |
| One Transmit subscription per channel (`notifications/users/<id>`, `notifications/announcements`), one stream; a new announcement fetched once by the tab | PASS | PASS |

### A6, audience and tenant — PASSED 2/2 + 4/4

| Check | Result |
|---|---|
| A6a inside the audience (`--audience e2eEmails:admin@repo.com`): fetched 200, listed | PASS |
| A6b outside the audience, real time on, page and panel open: the tab is told, fetches, gets **404**, shows nothing (no row, no title count, no toast, no error element, no reload). The only trace is Chromium's own console line "Failed to load resource: the server responded with a status of 404" (F-5) | PASS |
| A6T-0 (tenant resolver from a cookie) each tab is given `notifications/announcements` and `notifications/tenants/<its tenant>/announcements` | PASS |
| A6T-a `--tenant t1`: both t1 members get it in real time; the t2 member and **the same admin in t2** are not told (no fetch) and show nothing | PASS |
| A6T-b the admin in t2, after a reload, still does not see it | PASS |
| A6T-c `--tenant t1 --audience e2eEmails:admin@repo.com`: ana (t1, outside) is told, 404, nothing; the admin in t1 has it | PASS |

### A7, burst with real hidden tabs — PASSED 3/3 + a measurement

Eight tabs of one user on `/dashboard`, in **two Chrome processes** (four tabs in one window each; one browser profile cannot hold more than six: F-3), driven over the raw DevTools protocol so that background tabs are really hidden (Chrome's own throttling). Front tab of each process visible (A0, B0), the six others hidden for 15 s before the first round. Three rounds: publish (`--expires` 30 s ahead), then the end. Request times from `Network.requestWillBeSent` (wall clock, same machine as the server).

| Check | Result |
|---|---|
| A7-0 two visible, six hidden, all subscribed | PASS |
| A7a every tab fetches the announcement **exactly once** per publication (24/24) | PASS |
| A7b at the end every tab drops it and reads the counts once, no list read | PASS |

**Measurement (D-1):** ms after the commit (fetch) / after the end (counts):

| Round | visible fetch | hidden fetch (6 tabs) | visible counts | hidden counts (6 tabs) |
|---|---|---|---|---|
| 1 | 130, 782 | 767 ×4, 1768 ×2 | 629, 993 | 1980 ×6 |
| 2 | 984, 993 | 712 ×3, 1712 ×3 | 44, 366 | 1983 ×6 |
| 3 | 529, 401 | 734 ×6 | 561, 714 | 1982 ×6 |

The visible tabs spread as designed. **The hidden tabs do not**: their timers fire at Chrome's aligned one-second wake-ups, and those wake-ups fell on the **same wall-clock instant (…​.979 s) in both Chrome processes** — so on NTP-synced machines everyone's hidden tabs fetch together. Per round, six hidden tabs fetched at 1–2 distinct instants, and re-read the counts after the end at **one** instant (all six within 6 ms). The random spread is defeated for hidden tabs, as the Task 5 review feared.

## Defects and findings

- **D-1 (package, Stage 7): the spread does not spread hidden tabs.** Steps: A7 (`e7-burst.mjs`), several hidden tabs of the app across browsers; publish, then let it end. Expected: fetches and counts re-reads spread over ~`spread` ms. Observed: hidden tabs fire together at Chrome's aligned 1 s wake-ups, on the same wall-clock boundary across processes (table above). Suspected cause: `src/client/core/inbox_store.ts:2389-2401` (`awaitAnnouncements`: one `clock.setTimer(..., floor(random() * spread))`), used for the publication fetch and for the counts re-read after `expire()` (`:2607-2633`); a sub-second random delay is quantized away by Chrome's throttling of hidden pages. (Not fixed here, by instruction.)
- **D-2 (package, pre-existing, not Stage 7): an unsnooze or an unarchive made outside the open list's store never brings the item back into that open list.** Steps: `probe-unsnooze*.mjs`: list open on `/notifications`; in another tab or browser of the same user, `POST /_notifications/:id/snooze` then `/unsnooze` (or snooze before the list loads, then unsnooze). Expected: the item back in the open list (the realtime `changed` message arrives). Observed: the snooze removes it at once; the unsnooze changes nothing, no request, for 8 s and more — **identical for a notification and an announcement**. Suspected cause: `src/client/core/inbox_store.ts:2297-2318` (`applyToView`: a state change is applied only to rows the view holds; nothing fetches a row that re-enters it) together with `:3419-3423` (`hear()` returns while realtime is live, so the `visible` rise never triggers the background reload it triggers without realtime). The unarchive path does the same (`probe-unarchive.mjs`: archived elsewhere, the row leaves at once; unarchived elsewhere, it does not come back in 8 s, no request).
- **F-3 (realtime design, pre-existing, environment): a 7th tab of the app in one browser profile does not load.** Each tab keeps its own Transmit event stream; the production server speaks HTTP/1.1 and Chrome allows 6 connections per host (`probe-tabs.mjs`: tabs 2–6 loaded in ~150 ms, the 7th timed out). Not Stage 7 (announcements add no stream: A5-S); worth a README line (HTTP/2 in front, or one stream shared by the tabs).
- **F-4 (documentation): the brief's and survey's command line** (`announcements.welcome`) shows the raw key in the kit; the kit's skill already gives `notifications.announcements.welcome` (Task 7 noted the same).
- **F-5 (information): a 404 to someone outside the audience** prints Chromium's "Failed to load resource … 404" in the console (the browser's, not the app's), once per announcement told outside the audience.
- **F-6 (harness): headless Chromium dismisses a system notification ~25 s after showing it.**
- **F-7 (minor, pre-existing, seen in the S18 rerun): the pt "Snoozed until" hour has a leading zero with a weekday and none without**: "Adiada até dom., 02:11" becomes "Adiada até 2:11" once it is today (en: "Sun 2:11 AM" → "2:11 AM", consistent). Not investigated further.
- **Time-of-day dependence of the harness (not the package):** S18 (Stage 3) and D2/D4 [pt] (Stage 6) assume a daytime UTC clock; see Regression.

## The "only a real browser can settle" list of the Task 5 review

| Item | Verdict |
|---|---|
| Spread vs hidden-tab timer alignment | **measured: defeated for hidden tabs** (D-1) |
| Owner + global (+ tenant) subscriptions on one connection | **verified** (A5-S, A6T-0) |
| Refused announcement subscription (broadcast off, stale page) | not driven |
| Expiry timer and spread through sleep/resume, `pageshow` | not exercisable (no sleep in headless); hidden tabs did drop the item at the end (A7b) |
| Screen reader: "Unread: Announcement: title", "Remove: title" | Chromium accessibility tree **verified** (A1); real readers not exercisable |
| Focus after Remove | **verified**, as after Delete (A2f) |
| OS alert: one per tab or collapsed by tag | the page asks for **one** (election), `tag` = id (A3c); the OS's own collapse not exercisable |
| Click on an alert after withdrawal/end | not driven |
| Megaphone and `li[data-announcement="true"]` | **verified** present (A1); visual styling not judged |
| StrictMode double mount | **not exercisable**: the kit has no StrictMode; one subscription per channel on the dev build (A5-S) |

## Regression (Stages 1–6), on the library `dd819e0`

`run-regression7.sh` (Stages 1–5, unchanged suites, `app_test` re-prepared first: seed + `e2e:users`), then `run-etapa6-suites.sh` (Stage 6's D2/D4, D3, D5, with Diego and Elisa as extra admins) and D1 by hand around a full hour. No announcement was live during the regression (the tables were empty after the re-prepare).

| Suite | Log | Expected (Stage 6 run) | Now |
|---|---|---|---|
| Stages 1–3 (`e2e-earlier.mjs`) | `run-earlier.log`, `run-earlier-s18.log` | 116/116 | **114/116**, the two S18 checks (en/pt) a clock artifact of the harness, **2/2 when run again after midnight** → 116/116 by the diff. S18 snoozes a row 26 h ahead, moves the clock a day and expects the "Snoozed until" label to change; run at 23:55 UTC the end is "Sun 1:54", still not "today" one day later, so the label rightly keeps its weekday (the panel's relative time did refresh). At 09:11 (Stage 6) and at 00:11 (rerun) it becomes "today" and changes |
| Stage 4 (`e2e-etapa4-new.mjs`) | `run-etapa4-new.log` | 42/46 (4 expected differences) | **42/46, the same four**: N1 en/pt (the table's columns now include "Frequency"/"Frequência", as in Stage 6), N11b en/pt (the kit's theme picker `ThemeOption`/`RadioGroupItem` `aria-checked`/`data-state` hydration diff; nothing of the package) |
| Stage 5 alerts (`e5-alerts.mjs`) | `run-alerts.log` | 28/28 | **28/28** |
| Stage 5 raw visibility (`e5-raw.mjs`) | `run-raw.log` | 8/8 | **8/8** |
| Stage 5 push (`e5-push.mjs`) | `run-push.log` | 43/43 | **43/43** |
| Stage 5 push 2 (`e5-push2.mjs PO PK PX PW`) | `run-push2.log` | 9/9 | **9/9** |
| Stage 5 dev (H1 en/pt, H2, PI ×4) | `run-dev.log` | 3/3 + PI 4/4 (PI alone) | **7/7 in the full run** |
| Stage 6 D3 (`e6-d3.mjs`) | `run-d3.log` | 29/29 (26/27 + X8 1/1 + X10 2/2 after harness fixes) | **29/29** in one run |
| Stage 6 D5 (`e6-d5.mjs`, locale given / omitted) | `run-d5-locale.log`, `run-d5-omitted.log` | 2/2 + 2/2 | **2/2 + 2/2** |
| Stage 6 D2/D4 (`e6-d24.mjs`) | `run-d24.log` | 10/10 | **6/10**: every en check passes; the four pt failures (D2b, D2c, D4a, D4b) are a clock artifact. The suite releases the pt admin's held mail by turning today back on with the default 07:00–22:00 window, "a window that includes now" at 09:00 (Stage 6) but not at 00:11 UTC: the library moved the held item to **today 07:00** (`held after release: 2026-12-05 07:00:00`), the next invitation was rightly quiet, and the pause's mail (D4) rightly waits for 07:00, the later of the pause's end and the hours. Not re-runnable inside 07:00–22:00 UTC within this task |
| Stage 6 D1 (`e6-d1.mjs A`, then `B` after the full hour) | `run-d1a.log`, `run-d1a-manual.log`, `run-d1b.log` | D1a 2/3 + manual check, D1b 5/5 | **D1a 2/3 + the manual check (the same harness query error as in Stage 6), D1b 5/5**: Team hourly set in Settings by admin (pt) and Elisa (en) at 00:20; Diego invited three people; three held `digest/mail/team` items per admin due 01:00:00, only the invitees' welcome mails; at **01:00:00.067 / .087 UTC** one digest per admin ("You have 1 new notification" / "Você tem 1 notificação nova"), links `/users`, `/notifications`, `/settings` open 200, the held items gone |


Totals against Stage 6: every suite at its Stage 6 number except six checks, all explained by the time of day the harness ran (S18 x2, re-run green after midnight; D2/D4 [pt] x4, the default notification hours did not include 00:11 UTC and the library held the mail correctly). Nothing Stage 7 changed broke an earlier stage.

## Clean-up

`cleanup.sh`: `app_test` re-prepared (`db:prepare-test`: empty, migrated); the Mailpit container removed (`docker rm -fv`); the worktree restored (`restore.sh`), its `apps/web/build` deleted, both worktrees removed (`git worktree remove --force`) and pruned in both repositories; the VAPID files and the Vite cache deleted; no harness process left. The author's dev server, containers and the three old test processes were never touched; both real trees left as found (the library tree's uncommitted changes are the other agent's).

## Re-check after the final fixes

Run on 2026-12-06 (01:36–01:39 UTC), targeted at D-1 and D-2 only, with the same harness and isolation as above: the library built from a clean detached worktree of `5ee7deb` (the final code commit; the injected copy in the kit compared with its `build/` by `diff -rq`: identical, `bin/` and `tests/` aside), the kit at `e579a64` in its own detached worktree, production build on :3344, `app_test` on 5440 and Redis 6390, raw DevTools 9336/9337, the throwaway Mailpit on 1039/8039. Logs and raw numbers in the scratchpad: `run-a7-recheck.log`, `a7-burst-recheck.json`, `run-probe-unsnooze*-recheck.log`, `run-probe-unarchive-recheck.log`. Nothing else was re-run.

**D-1, the burst (`e7-burst-recheck.mjs`, 3 rounds; the same script with the hidden-tab bound raised from 2.3 s to 6.3 s and the end window from 4 s to 7.5 s, since a hidden tab now waits up to 5 s).** A7-0, A7a (every tab fetches exactly once, 24/24) and A7b (every tab drops it at the end and reads the counts once, no list read) PASS. ms after the commit (fetch) / after the end (counts):

| Round | visible fetch | hidden fetch (6 tabs) | visible counts | hidden counts (6 tabs) |
|---|---|---|---|---|
| 1 | 994, 432 | 2132 ×2, 3132, 4132, 5132 ×2 | 1003, 349 | 2980, 3979, 4979 ×2, 5980 ×2 |
| 2 | 452, 701 | 1751 ×3, 2751 ×2, 3751 | 38, 541 | 2982, 3983 ×2, 4983 ×2, 5983 |
| 3 | 510, 940 | 1729 ×2, 3729 ×2, 4729 ×2 | 468, 795 | 1983, 2983, 3983, 4983, 5983 ×2 |

Distinct instants among the six hidden tabs, fetch / counts: 4/4, 3/4, 3/5 (before the fix: 1–2 / 1). The hidden tabs still fire on Chrome's aligned one-second wake-ups (…​.979–.983 s), now spread over up to five of them; the visible tabs are unchanged (within 1 s).

**D-2, the unsnooze and unarchive probes.** Each brings the item back into the open `/notifications` list with one list read:

| Probe | notification | announcement |
|---|---|---|
| `probe-unsnooze.mjs` (other tab, same browser) | back in 106 ms, `GET /_notifications` +17 ms | back in 106 ms, +23 ms |
| `probe-unsnooze2.mjs` (another browser context) | 104 ms, +20 ms | 105 ms, +19 ms |
| `probe-unsnooze3.mjs` (snoozed before the list loaded) | 104 ms, +27 ms | 105 ms, +24 ms |
| `probe-unarchive.mjs` (notification only, as before) | back in 104 ms, one `GET /_notifications` | not driven (unit tests only) |

Before the fix every one of these stayed out for 8 s with no request. Clean-up as above: `app_test` re-prepared, Mailpit removed, both worktrees removed and pruned, no `apps/web/build`, no harness process left.

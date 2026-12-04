# Etapa 6 (Task 13) browser validation: evidence

Digests and notification hours in the starter kit, in a real Chromium. Library `feat/kit-adoption`; kit `feat/adonis-inertia-notifications` at `c014ed6` for every browser run (the kit's own Task 13 commits are a retention policy, a story assertion and a skill sentence, none of them on a page the runs load). Library builds: D1 ran on the build of `be49c6f` (Task 12's `f4aee78` plus the first Task 13 commits: (b) in the hook, the async-`if` guard later reverted by `6639c0d`, (d); none of them on the digest path); every other browser run, the regression included, on the build of `b98d2eb` (all the Task 13 and Task 12-review fixes, the digest mail's actors line included). The injected copy was compared with `diff -rq` against the library's `build/` after each re-inject: identical (`bin/` and `tests/` aside, which `files` leaves out).

## What was proved and what was not

Proved, in Chromium 155 (Chrome for Testing, new headless) against the kit's production build on PostgreSQL, with a throwaway Mailpit as the mail collector:

- **The done criterion (decision 26), without the shortcut.** Two admins chose an hourly Team digest in Settings (one in pt-BR, one in English); a third admin invited three people through the real Invite form at 08:47 UTC; no invitation mail reached the collector; at **09:00:00 UTC** the kit's scheduled workflow `notifications.send-digests`, running in the harness's web process (its log line `notification digests sent {owners: 2, sent: 2}` at 09:00:00.092), sent **one** digest mail per admin, which reached the collector in each admin's language, and every link in it opened in the app. `send_at` was never touched: the run waited for the full hour.
- Notification hours, the pause, the frequency column and the hours editor by mouse and by keyboard, phone width, right to left, forced colors, the kit's Tailwind `@source`, a real 422 from the server placed at its control, and server rendering of `/settings` with and without `locale` (dev build).

Not proved here: Firefox (does not launch: system libraries need sudo, as in Stage 5), WebKit/Safari (not installed; Safari's "no focus on button click" could not be checked), a real screen reader (only Chromium's accessibility tree, read through Playwright's `ariaSnapshot()`; that is what it is, not NVDA/JAWS/VoiceOver), touch, a real SMTP server (Mailpit accepts everything), a real 503 from the server (it needs 20 deadlocks in a row on one save; the client's handling of a 503 was checked with a routed answer).

## How the harness was isolated

- **Kit worktree:** `git worktree add --detach <scratchpad>/kitwt/adonisjs-starter-kit HEAD` (`c014ed6`), its own `pnpm install --prefer-offline`; the kit's `file:../../../adonis-notifications` resolves there to `<scratchpad>/kitwt/adonis-notifications`, a symlink to the library checkout; pnpm injected a copy. The author's tree, its `pnpm dev` (3333, HMR 24678) and containers (5432, 6379, 1025, 8025, 5050) were never touched.
- **Ports:** production build :3344, dev build :3355 (HMR 24699, Vite cache in this folder), Mailpit `adonis-notifications-mailpit-tmp` on 127.0.0.1:1039 (SMTP) / 8039 (API), the Stage 5 suites' own fake push service :3399 and "other site" :3398, raw DevTools 9335.
- **Database:** only `app_test` on 127.0.0.1:5440 (the kit's `NODE_ENV=test node ace db:prepare-test`, `db:seed`, the harness's `e2e:users`), Redis 127.0.0.1:6390.
- **Environment:** only on the command line (`env.sh`, `env-push.sh`); no `.env*` file was read or written. Two throwaway VAPID pairs from `node ace inbox:push:vapid` for the Stage 5 push suites, in `vapid.env`/`vapid2.env` (mode 600, deleted at the end).

## Harness-only patches (worktree only, never committed; `setup.sh` / `restore.sh`)

1. The Stage 1–5 patches, unchanged, but one: the push block of `config/inbox.ts` lost its `url` (kit `18b4d39`) and `digests.url` now reads `APP_URL`, so the push hosts line (Stage 5 patch 2) is anchored on `subject: env.get('VAPID_SUBJECT')`.
2. `e2e:users --admins=email:Name,...` makes extra administrators (D1: Diego invites; admin and Elisa receive).
3. D5 only: `users/settings` added to `config/ssr.ts` (the kit renders that page on the client), and, for the second D5 run, `locale` taken off the kit's `<NotificationsProvider>`; both reverted right after (`git diff` showed only the Stage 1–5 patches).
4. Browser side: the Stage 4/5 spies (toasts, the chime's `OscillatorNode.start`, media `play`), Playwright routing for a 500, a 503 and a rewritten POST body (X5, X6).

## Results per scenario

### D1, the done criterion (`e6-d1.mjs`; `run-d1a.log`, `run-d1a-manual.log`, `run-d1b.log`) — PASSED, no shortcut

| Step | Result | Evidence |
|---|---|---|
| D1a admin@repo.com (pt-BR) sets Team to "Resumo de hora em hora" in Settings → Notificações; kept after reload | PASS | POST `{"frequencies":{"team":"hourly"},"timezone":"UTC"}` 200; options "Na hora / Resumo de hora em hora / Resumo diário / Resumo semanal" |
| D1a elisa@repo.com (en) sets Team to "Hourly digest"; kept after reload | PASS | same body, 200; "Instantly / Hourly digest / Daily digest / Weekly digest" |
| D1a a second admin (Diego) invites three people (fabio, gina, hugo) through the real Invite form, 08:47:46–08:47:50 UTC | PASS | three POST `/users/invite` → 302; three users created |
| D1a no invitation mail to either admin in the collector; the three invitees get their welcome mail | PASS (checked by hand: the script's own row query named a wrong column and stopped; `run-d1a-manual.log`) | collector: only three "Welcome!" to the invitees; `inbox_digest_items`: three `digest|mail|team` items per admin, `send_at` 2026-12-04 09:00:00; one collapsed inbox row per admin (`team:invitations`, total 3) |
| D1b at the full hour the scheduled workflow sends **one** digest per admin | PASS | 09:00:00.066 (en) and 09:00:00.087 (pt) in the collector; server log 09:00:00.092 `{"owners":2,"sent":2,"left":0,"failed":0,"moved":0,"msg":"notification digests sent"}` (the workflow's own line) |
| D1b in the admin's language | PASS | pt: "Você tem 1 notificação nova", "Equipe (1)", "Novos convites para a equipe (8:47)"; en: "You have 1 new notification", "Team (1)", "New invitations to the team (8:47 AM)" |
| D1b the links work | PASS | `/users`, `/notifications`, `/settings` (absolute `http://localhost:3344/...`) each opened 200 in the admin's own session |
| D1b the held items are gone | PASS | `inbox_digest_items` empty |

**Decision 26:** the run waited for the full hour (setup 08:47, digest 09:00:00). The `send_at` of the held items was never moved.

**Defect found by D1 (library, fixed):** the three invitations collapse into one row whose title, "New invitations to the team", names nobody; the app shows the row's actors line under it, but the default digest mail left the actors out, so the mail did not say who was invited. Fixed test-first (`b98d2eb`); after the rebuild the digest mails of D2/D4 read "New invitations to the team (9:03 AM) / kai@repo.com and 5 others" and "Novos convites para a equipe (9:03) / kai@repo.com e mais 5" (`d24-digest-texts.txt`). The D1 mails themselves predate the fix. The From is `EMAIL_FROM` (Task 12's global `from`).

### D2, notification hours (`e6-d24.mjs`; `run-d24-1.log`) — PASSED 6/6

Both admins with Team back on "instantly" (D1 left it hourly), hours turned on by the master switch, today (Friday) switched off.

| Check | pt (admin) | en (elisa) |
|---|---|---|
| D2a an invitation by Diego arrives **quiet**: stored `quiet = true`, counted in the collapsed row (total 3 → 4; the bell's badge stays "1": it is the same unread row), no toast, no chime (`OscillatorNode.start` spy, the page activated by a click), no mail; one held item `digest|team` due 2026-12-05 07:00 (Saturday's window) | PASS | PASS |
| D2b release: pt turns Friday back on (a window that includes now, 07:00–22:00 taken from the day before); en turns the hours **off**. The held item moves to now at once; the next run (09:03:00) mails it, as the digest mail, 36 s after the release | PASS | PASS |
| D2c control: the next invitation, inside the hours (pt) / hours off (en), shows its toast and plays the chime (880 Hz, context running) and is mailed at once | PASS | PASS |

### D4, pause (`e6-d24.mjs`; `run-d24-1.log`) — PASSED 4/4

| Check | pt | en |
|---|---|---|
| D4a "Pause notifications → 1 hour" from the bell's "More actions"; Team instantly; an invitation arrives quiet (no toast, `quiet = true`), no mail, one held item due at the pause's end (10:03) | PASS | PASS |
| D4b Resume in the bell's panel: the item moves to now; the next run (09:04:00) mails it, as the digest mail ("Você tem 1 notificação nova" / "You have 1 new notification"), 45 s after Resume | PASS | PASS |

As the Task 12 review's M-5 says (now in the README and the kit's skill): what a pause or the hours held comes out as the library's digest mail, not as `MemberInvitedMail`.

### D3, the frequency column and the hours editor (`e6-d3.mjs`; `run-d3-2.log`, X8 `run-d3-3-x8.log`, X10 `run-d3-5-x10.log`) — PASSED 29/29 (en manager@repo.com, pt carla@repo.com)

| # | Check | en | pt |
|---|---|---|---|
| X1 | Team's Email off: the frequency select is `aria-disabled` (not `disabled`, so it stays in the tab order), described by "Turn on Email to choose how often" / "Ligue "E-mail" para escolher a frequência"; ArrowDown ×2, End, a forced click, Escape: value unchanged, **0 saves**. Accessibility tree: `combobox "Team: frequency" [disabled]` | PASS | PASS |
| X2 | ArrowDown ×3 on the closed select (Linux Chromium): `change` per step, **3 saves** for 3 steps; after reload the server keeps the last (weekly) | PASS | PASS |
| X3 | Keyboard alone: Space on the master switch, Enter on Saturday's switch, Enter on Add (focus on the new range's start, "Monday, range 2: from"), Enter on Remove of the first range (the day keeps one range, which has no Remove, so focus goes to "Add hours on Monday"); reload shows the same week; tab order: master switch → Monday switch → start (4 stops: hour, minute, AM/PM, picker) → end (4) → Add → Tuesday switch… | PASS | PASS |
| X3b | The last day with hours does not turn off by click or Space; no save; "At least one day keeps its hours." / "Pelo menos um dia mantém seu horário." | PASS | PASS |
| X4 | `<input type="time">`: typing 08:30 fires `change` at each complete value: "08:00", "08:03", "08:30" → **3 saves** of intermediate times (the last wins); en-US displays "08:30 AM"/"10:00 PM" with a 24 h value (`d3-time-en.png`), pt-BR 24 h | PASS | PASS |
| X5 | A **real 422** from the server: the harness rewrites the POST body to `wednesday: ['25:00-26:00']`; vine answers `notificationHours.days.wednesday.0`; the client shows "Enter a start and an end time for each range." (`role="alert"`) by Wednesday, both fields of range 1 `aria-invalid`, one toast | PASS | PASS |
| X6a | A day switch answered 500 (routed): the switch goes back on, **exactly one** error toast in the page (one `li.notifications-toast`, one element with the text) | PASS | PASS |
| X6b | A 503 (routed; a real one is not provokable, see above): asked 3 times, then back with the toast | PASS | PASS |
| X7 | Phone 320 and 390 px: page `scrollWidth` = viewport (no sideways page scroll); the table scrolls inside its `overflow-x-auto` box (392/461 px of content); the editor's rows wrap the end time and Add under the start (`d3-phone-*.png`) | PASS ×2 | PASS ×2 |
| X7 | Right to left (`dir="rtl"` on `<html>`): the switches mirror (thumb measured at the start when on, light "on" track); the ranges read start → "–" → end from the right (`d3-rtl-*.png`, `probe-rtl-monday.png`) | PASS | PASS |
| X7 | Forced colors (`forcedColors: 'active'`): select, time fields and switch keep a 1 px visible border (`d3-forced-*.png`) | PASS | PASS |
| X8 | Tailwind `@source`: all 66 classes used by the frequency select and the editor have a rule in the kit's CSS (1494 rules walked, `@layer` blocks included) | PASS | — |
| X9 | Chromium's accessibility tree (`ariaSnapshot`, not a screen reader): group "Notification hours", switch, a group per day, each switch and time field named ("Monday, range 1: from") | PASS | PASS |
| X10 | Re-sort: a range typed before the first keeps its place while the focus stays in the day (focus on the field typed in); moving focus to Friday shows the sorted order, as saved (`["05:00-00:00","07:00-22:00"]`) | PASS | PASS |

Development runs: `run-d3-1-dev.log` (X3b clicked an `aria-disabled` switch without `force`: Playwright waits for "enabled"), X8's first check missed rules nested in `@layer` (harness), X10's first try tabbed through the time field's segments and never left the day (`run-d3-4-x10-dev.log`). None was a product failure.

### D5, SSR and hydration on the dev build (`e6-d5.mjs`; `run-d5-locale.log`, `run-d5-omitted.log`) — PASSED

`/settings` server-rendered through a harness-only `config/ssr.ts` entry, React development build, `timezoneId: America/Sao_Paulo`.

| Run | en | pt |
|---|---|---|
| `locale` given (the kit's provider) | server HTML has the editor and the frequency column; the weekday labels of the server HTML and the hydrated page are identical ("Notification hours on Monday"…); Node and Chromium name the days alike ("Monday"… / "segunda-feira"…). One hydration warning, entirely the kit's theme picker (`ThemeOption`/`RadioGroupItem` `aria-checked`/`data-state`, as in Stages 4 and 5); nothing of the package in its diff | same, "Horário de notificações de segunda-feira"… |
| `locale` omitted | en page: no difference (Node's default and the browser agree) | **mismatch**: the server renders "Horário de notificações de Monday" (Node's default locale), the browser "…de segunda-feira"; React's warning lists `- aria-label="Horário de notificações de Monday"` / `+ …segunda-feira`; after the mount load the page shows Portuguese. So an app that server-renders the editor must pass `locale`, as the README says |

### Regression

The Stage 1–5 suites, unchanged (`run-regression6.sh`), with `app_test` re-prepared as Stage 5 started (seed + `e2e:users`, no extra admins), the push suites with the throwaway VAPID pairs.

| Suite | Log | Result |
|---|---|---|
| Stages 1–3 (`e2e-earlier.mjs`) | `run-earlier.log` | **116/116** |
| Stage 4 (`e2e-etapa4-new.mjs`) | `run-etapa4-new.log` | 42/46 → **46/46 by the diff**: N1 en/pt compare the table's columns exactly, and the table now has the **Frequency** column Stage 6 added (`["In the app","Email","Frequency"]`, every switch as expected); N11b en/pt is the theme picker's `aria-checked`/`data-state` hydration diff, nothing of the package, exactly as in Stages 4 and 5 |
| Stage 5 alerts (`e5-alerts.mjs`, `e5-raw.mjs`) | `run-alerts.log`, `run-raw.log` | 28/28 + 8/8 = **36/36** |
| Stage 5 push (`e5-push.mjs`, `e5-push2.mjs PO PK PX PW`, PI of `e5-dev.mjs`) | `run-push.log`, `run-push2.log`, `run-dev-2-pi.log` | 43/43 + 9/9 + PI 4/4 = **56/56** (in the full run PI2 could not sign in on the second dev server start, `run-dev.log`, and the script stopped; alone, `run-dev-2-pi.log`, PI 4/4) |
| Stage 5 hydration and hot reload (H1 en/pt, H2) | `run-dev.log` | **3/3** |

Nothing the Stage 6 work changed broke an earlier stage: the one behaviour change the suites see is the new column.

## The scheduled sender in the harness's web process (left to the browser by the Task 12 review)

`probe-workflow.sh` → `run-probe-workflow.log` (the script's own run listing printed nothing: `recovery_attempts` is NULL and nulled the concatenation; the rows were read straight from `durable_workflow_runs` afterwards), `probe-crash.sh` → `run-probe-crash.log`.

- **Discovered and fired in the web process:** the boot logs `durable: embedded worker started (interval 1000ms, 1 schedule(s))`; runs `sched:notifications.send-digests:<bucket>` every minute; D1's digest came from the 09:00:00 one.
- **`overlap: 'skip'` takes effect:** with `inbox_digest_items` locked (`LOCK TABLE … ACCESS EXCLUSIVE`, 150 s from 09:43:02), the 09:44:00 run waited until 09:45:32; no 09:45:00 run was started; a run started at 09:45:32, as soon as the long one completed, then 09:46:00 as usual.
- **Crash mid-run:** the 09:55:00 run waiting on a lock (`running`, lease to 09:55:30) was killed with `kill -9` at 09:55:10; the server came back at 09:55:28; durable recovered the run (`recovery_attempts` 1) and it **completed at 09:55:32**, about 32 s after it started (its lease); 09:56:00 and later ran normally. With the process down longer than the lease, recovery waits for the next worker to start.
- **A failing run** (`inbox_digest_items` renamed 09:50:47–09:52:57): runs 09:51:00 and 09:52:00 `failed`, each keeping the SQL text of the owners' query as its error (placeholders only, no values); **nothing in the app's log** at any level; 09:53:00 completed again. Without a retention policy for failures those runs were kept forever; the kit now keeps them a day (`e55f0da`). Whether a failing minute should also log is a choice for the author: durable records it, the app log stays quiet.

## The browser-only list of the Task 10 review, item by item

| Item | Verdict |
|---|---|
| A native select with `aria-disabled` (Chrome, Firefox, Safari; NVDA, JAWS, VoiceOver) | Chromium **verified** (X1: nothing changes, nothing saved, `[disabled]` in the tree, its reason as description); Firefox, Safari, the readers **not exercisable** |
| Arrow keys on a closed select | **verified** on Linux Chromium (X2): one `change`, one save per step |
| `<input type="time">`: `change` per segment, 12-hour display, RTL | **verified** (X4, X7): `change` at each complete value, so intermediate times are saved; "08:30 AM" with a 24 h value; RTL mirrored |
| `focusout`'s `relatedTarget` on Safari | **not exercisable** (no WebKit) |
| Space and Enter on the switches, the real Tab order | **verified** (X3) |
| Focus after Add, Remove and a re-sort | **verified** (X3, X10); Remove with 3+ ranges not driven |
| Escape on an open native select inside a dialog or the panel | **not exercisable**: the kit has no select in a panel, and headless Chromium renders no native popup |
| Screen-reader announcements (refusal + toast, rollbacks) | **not exercisable** with a real reader; Chromium's tree only: the refusal is `role="alert"` by its day plus one toast (X5), a rollback leaves one toast (X6a) |
| Hydration with and without `locale`; Node vs browser weekday names | **verified** (D5) |
| Phone width 320–390 | **verified** (X7) |
| RTL visuals and forced colors | **verified** (X7, screenshots) |
| The kit's `@source` | **verified** (X8) |

From the ledger: vine's error path for an array element **verified with a real 422** (X5); the busy 503 **client side only** (X6b); Node and the browser give the same weekday names **verified** (D5).

## Library and kit items of this task

- **(a) / M-8 double toast: not reproduced.** One toast in the real kit page (X6a en/pt). The story `NotificationHoursSaveFails`, changed to assert exactly one toast (`getByText`), passed alone and in the whole file, on the current library (4 runs alone, then 28/28 in the full file run and 99/99 in the full suite) **and on the Task 12 build** swapped into the worktree (2 runs alone, then the whole file 28/28). The store calls `onFailure` once (unit test `38636d7`). The duplicate Task 12 saw is not reproducible here.
- **(b) / M-9**, **(c) / M-10**, **(d)**, **M-1, M-2, M-3, M-4, M-5, the nit**: see the report (`task-13-report.md`), each with its RED test.
- **Found in the browser (D1):** the digest mail's actors line, `b98d2eb`.

## Clean-up

The worktree restored (`restore.sh`), its `apps/web/build` deleted, `git worktree remove` and `git worktree prune`; the symlink and `kitwt/` removed; the Mailpit and MySQL containers removed (`docker rm -fv`); no harness process left (the author's `pnpm dev`, which restarted itself when `config/durable.ts` was edited in the shared tree, was never touched); the VAPID files, the Vite cache and the Task 12 build copy deleted; `app_test` re-prepared (`db:prepare-test`: 10 migrations, no rows); both real trees clean.

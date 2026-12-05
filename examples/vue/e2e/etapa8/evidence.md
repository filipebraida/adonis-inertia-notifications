# Stage 8 (Task 8) browser validation: evidence

The Vue layer (`adonis-inertia-notifications/vue`) is checked in a real Chromium through the example app `examples/vue`. The React layer gets a regression run on the starter kit, because Tasks 0–1 of this stage moved framework-free logic out of the React files into the core.

**What ran.**
- **Library:** commit `d3fd3f3` (`feat/kit-adoption`), from a detached `git worktree` of that commit, never the shared tree. It was installed and built once there (`pnpm install --frozen-lockfile`, `pnpm build`). The example's tarball came from it (`npm run pack:lib`).
- **Example:** run from that worktree's `examples/vue` (`npm install`, `npm run setup`, `npm run dev`) on :3351, with the Vite HMR on 24691 (see F-3).
- **Kit:** commit `e579a64` (`feat/adonis-inertia-notifications`), in its own detached worktree. Its `file:../../../adonis-notifications` resolved to the snapshot worktree. The copy pnpm injected was compared with the snapshot's `build/` using `diff -rq`, and they are identical.
- **Browser:** Chromium 155.0.8059.12 (Chrome for Testing, new headless), driven by Playwright 1.64.1. For V7's flush and V8 it was driven over the raw DevTools protocol instead.
- **Date:** 2026-12-05, 08:00–09:10 UTC.

The scripts in this folder ran against that snapshot. Their paths default to the scratchpad worktrees and can be overridden with `E2E_EXAMPLE`, `E2E_PLAYWRIGHT`, `E2E_CHROME` and `E2E_BASE`. The `run-*.log` files are their output from the final pass.

## What was proved, and what was not

**Proved in Chromium, on the example's development build (Vite dev server, Vue development build, Inertia SSR on):**
- **V1:** SSR and hydration with no Vue warning, in English and pt-BR.
- **V2:** the panel, its focus and Escape, and the panel following the bell into a `showModal()` dialog. Without the Popover API the bell is a link.
- **V3:** real time between two browser contexts through Transmit's in-memory transport, every item action (pointer and keyboard), and the selection bar.
- **V4:** the list page's address, back/forward, infinite scroll (a real IntersectionObserver), deep links and preserveState visits, with and without history encryption.
- **V5:** the Toaster above a modal dialog, and error toasts.
- **V6:** the language switch without a reload, and dates in the provider's zone.
- **V7:** preferences and notification hours, including segmented typing in a real `<input type="time">` and the flush on a hidden tab and on `pagehide`.
- **V8:** a really hidden tab, through the DevTools protocol.
- **V9:** the kit's Stage 1–7 browser suites were rerun on the snapshot.

**Not proved here:**
- **Firefox and WebKit/Safari:** not run.
- **A real screen reader:** live regions and names were only read from the DOM.
- **Touch, swipe and `prefers-reduced-motion`:** not run.
- **Real native time pickers (iOS/Android):** the "change only" field was a synthetic `change` event.
- **Real web push in Vue:** the example has no VAPID keys, so push is off and no device control renders.
- **The frequency `<select>` right after hydration:** the example configures no digests, so the package renders no `<select>`.
- **KeepAlive'd pages, late hydration with `hydrateOnVisible`, HMR and Volar typing:** the example uses none of these.
- **The example's production build in a browser:** sign-in is a development-only route, so there is no way to sign in there.
- **A toast above an open `popover`, as opposed to a dialog:** not driven, because arrival toasts are held while the panel is open.

## Harness-only changes (snapshot worktree only, never in the tracked example)

- **`inertia/pages/e2e_dialog.vue` and the route `GET /e2e/dialog`:** a page with the layout's bell, a second `<NotificationCenter @item-click.prevent>`, and a `<dialog>` opened with `showModal()`. The dialog holds a third bell, a field and a button that calls `toast.success()`.
- **`POST /e2e/send` (`n`, `toast`, `category`, `group`):** sends `ReplyPosted` *n* times. `app/notifications/reply_posted_notification.ts` reads those params: `.toast(type)` for the arrival toast (the default `arrivalToasts: 'requested'`), `.category()` for the Mentions chip, and `.group()` so a row offers mute.
- **`inertia/app.ts`:** `window.__e2eRouter = router` (Inertia's router, for preserveState visits and `router.reload()`). Init options from the harness: `alerts` (V8's `titleCount`) and `requestTimeout`.
- **`config/inertia.ts`:** `encryptHistory: !!process.env.E2E_ENCRYPT_HISTORY`.
- **Dev server:** started with `VITE_HMR_PORT=24691` (F-3), in its own process group (`ex-start.sh`).
- **Database:** the example's own SQLite file. No other `.env*` was read or written. The example's `npm run setup` generated its own `.env` from `.env.example` inside the worktree.

## Results per scenario (final pass, `run-vue-all.sh`)

| Scenario | Script / log | Passed | Failed | Not exercisable |
|---|---|---|---|---|
| V1 SSR + hydration, en + pt-BR | `v1-ssr-hydration` | 18 | 0 | 0 |
| V2 panel, focus, Escape, dialog, no Popover API | `v2-panel-dialog` | 18 | 0 | 0 |
| V3 real time, actions, keyboard, batch | `v3-realtime-actions` | 26 | 0 | 0 |
| V4 list page (plain history) | `v4-list-page plain` | 8 | **1 (D-1)** | 1 (recorded) |
| V4 list page (history encryption) | `v4-list-page encrypted` | 9 | 0 (D-1 did not hit in this run; it did in an earlier one) | 1 (recorded) |
| V5 Toaster, dialog, error toast, flash | `v5-toaster` | 12 | 0 | 0 |
| V6 language switch, zone | `v6-locale-zone` | 5 | **1 (D-2)** | 0 |
| V7 preferences, hours (Playwright) | `v7-settings` | 12 | 0 | 4 (push off, no `<select>`), en + pt |
| V7 flush on hidden / pagehide, V8 hidden tab (raw DevTools) | `v7-v8-raw` | 5 | 0 | 0 |
| Review-list extras | `v-extra` | 6 | 0 | 0 |

### V1: SSR and hydration (18/18)

For each language: `/`, `/settings/notifications`, `/e2e/dialog` and `/notifications`.
- **Server HTML:** the bell is named "Notifications, 3 new" / "Notificações, 3 novas" and shows its badge. `/notifications` has `data-inbox-page`, the tabs ("All, Unread, Snoozed, Archived" / "Todas, Não lidas, Adiadas, Arquivadas"), the three chips ("All categories" / "Todas as categorias", "Replies", "Mentions") and the first page (3 rows with their titles). Settings has the table and the hours switch.
- **Hydration:** in the browser there was no `[Vue warn]`, no hydration message and no console error. The live bell matches the server's.
- **A first page with no `tz` cookie:** a row at 01:30 UTC three days ago. The server renders it under 2026-12-02 in its zone, and the São Paulo browser moves it to 2026-12-01. There is no warning, because `data-allow-mismatch` covers it.

### V2: panel and dialog (18/18, en + pt-BR)

- **Keyboard:** Enter on the bell opens the panel in the top layer (hit test inside it), and the focus moves into the panel. Escape closes it and the focus is back on the bell.
- **Tabbing:** Tab moves through the panel (35 stops). Once the focus leaves, the panel closes.
- **Opening a modal:** `showModal()` closes the open panel.
- **A bell inside the open modal dialog:** the panel's host moves into the `<dialog>` and draws above it (hit test), with the focus inside. Escape closes only the panel: the dialog stays open and the focus is on that bell. The next Escape closes the dialog.
- **After the dialog:** the header panel opens on `<body>` again.
- **Light dismiss:** a click on the page outside closes the panel.
- **Narrow screen (375 px):** the panel is a full-width sheet (0–375).
- **No Popover API** (`showPopover`, `hidePopover` and `togglePopover` deleted before load): the bell is `<a href="/notifications">` with the same accessible name and no panel, it navigates, and there is no hydration warning.
- **Focus timing:** after a pointer click on the bell, the focus enters the panel one frame later. It is on the button at 0 ms and on the panel at 100 ms.

### V3: real time and actions (26/26, en + pt-BR)

- **Arrival:** Bob sends and Alice's bell says "1 new" 14–22 ms later. The arrival toast ("Info: Bob Silva replied to your post … View") appears 28–40 ms later, with no reload.
- **"N new" on `/notifications`:** with 35 rows loaded and the page scrolled, two arrivals wait behind a visible sticky "2 new" / "2 novas" and are not inserted. A click shows them at the top and scrolls back to the list's top.
- **"N new" in the panel:** the same, with the panel's list scrolled.
- **Panel actions by pointer:** read and unread, archive, and snooze (the times "Later today 11:08 AM / Tomorrow Sun 9:00 AM / Next week Mon 9:00 AM"). Mute and unmute on a grouped row (an `inbox_mutes` row, `data-inbox-muted`). The database follows every action.
- **Panel keyboard:**
  - U reads the row.
  - E archives it, and the focus moves to the next row.
  - H opens the times, with the focus on the first time.
  - Enter on a time snoozes, and the focus moves to the next row.
  - X selects: the bar shows "1 selected" and the focus stays on the row.
- **Selection bar in the panel:** select two, open the bar's snooze times (focus on the first time) and choose one. Both are snoozed, the panel stays open, and the focus lands on the next row. Batch "read" also works.
- **Selection bar on the page, by keyboard:** the bar's times, then ArrowDown and Enter. Both are snoozed and the focus lands on a row of the list.
- **Enter on a row:** opens its link (`/`) and marks it read.

### V4: the list page (plain: 8 + 1 failure; encrypted: 9; one recorded observation each)

- **Address:** the Unread tab writes `?filter=unread`, and the Mentions chip writes `?filter=unread&category=mentions`. The tab and the chip are current and the rows match (5).
- **Back and forward:** back gives Unread (all categories), back again gives All, forward gives Unread, forward again gives Unread + Mentions. Each time the address, the scope and the rows agree.
- **preserveState visit after the address settled:** Unread, wait for the address, then `router.visit('/notifications', { preserveState: true })`. The page shows All, with the address `/notifications`.
- **Infinite scroll:** 20 rows, then scrolling loads the rest (32, no duplicate) with one list request, through the real IntersectionObserver.
- **Deep links:** `?filter=archived` (3 rows), `?category=mentions` (5) and `?filter=unread&category=replies` (first page of 20). Each has the scope in the server HTML, hydrates without a warning and keeps the same scope live.
- **When Inertia writes the address after a tab click (Task 6 m7, `probe-m7.mjs`):** in the page, the address is still the old one at 0–5 ms and is the new one at 16 ms. That holds both with and without history encryption, so encryption made no visible difference at this grain. In those isolated rounds, a preserveState visit at 0, 1, 5, 16, 50, 100 or 300 ms always ended consistent.
- **The failure is D-1 below.** Observed rates:
  - preserveState visit (`probe-m7c.mjs`): 2/5 and 5/5 without encryption, 2/5 and 0/5 with it.
  - `router.reload()` instead of the visit (`probe-m7d.mjs`): 2/8 and 5/8.
  - V4's own check: plain history failed in both runs; encrypted history failed once and passed once.
- **Recorded, not judged (Inertia's own scroll restoration):** a row's link opened from 1900 px down, then back. The store kept the 32 rows, but the window came back at 1280 px, so the clicked row was not in view.

### V5: the Toaster (12/12, en + pt-BR)

- **Flash toast:** Bob's real Send form redirects with `toast.success`, and "Sent to Alice Martin" ("Sucesso: …") shows after the visit.
- **A toast raised inside an open modal dialog:** the toaster host moves into the dialog and the toast draws above it (hit test). Its dismiss button works. When the dialog closes, the host leaves it.
- **A failing read while a modal dialog opens** (`/_notifications/:id/read` answers 500 after 800 ms): one error toast ("Error: The notification could not be updated." / "Erro: …"), inside the dialog and above it. The read rolls back (unread count unchanged in the database).
- **The same failure with the panel open:** the panel's banner says it, and no new error toast appears.

### V6: language and zone (5/6)

- **EN → PT-BR with no reload, the panel open:** the bell's name, the page tabs, "Mark all as read", the relative times, the day headings and the open panel's tabs all switch. An arrival toast after the switch says "Sucesso".
- **A reload after the switch:** the server renders pt-BR, and hydration shows no warning.
- **The provider's zone:** the `tz` prop is Asia/Tokyo and the browser is UTC. A 20:30 UTC row is filed under the Tokyo day (2026-12-03, not 2026-12-02), on the server and after hydration, with no warning.
- **PT-BR → EN without a reload: FAILED (D-2).** The cookie switches to `en` and the relative times return to English. The bell, the tabs, "Marcar todas como lidas", "Hoje" and the panel all stay in Portuguese.

### V7: settings (12 + 4 N/A, and 2 raw)

- **Category switch:** the Replies switch saves off. The reload renders it off on the server and hydrates without a warning.
- **Global switch:** saves off, and the category switches become `aria-disabled` and show off. It turns back on.
- **Segmented typing:** with hours on, typing 0‑9‑3‑0 into Monday's "from" in a real `<input type="time">`. The value moves 09:00 → 09:03 → 09:30. One save goes out with `09:30-22:00` and the browser's zone (`America/Sao_Paulo`), 350–500 ms after the last key, and the field keeps the focus.
- **A field that sends only `change`** (synthetic): it is saved.
- **A day switched off:** saved as an empty day.
- **The flush, with real visibility (raw DevTools):**
  - **Hidden tab:** keys typed into Monday's "until", then another tab activated. The save left 20 ms after the hide, well inside the 500 ms pause, and the server had `07:00-21:15`.
  - **`pagehide`:** keys typed into Tuesday's "until", then the page navigated away at once. The server had `07:00-20:45` within 53 ms. The page was already gone, so no pause timer could have run.

### V8: a hidden tab (raw DevTools protocol; mandatory)

- **Setup:** Alice's tab in a full Chromium, with `alerts.titleCount` on. A second tab of the same window was activated, so Alice's tab was really `hidden`: `document.visibilityState` was checked, and Chrome throttles such a tab.
- **V8a (pass):** Bob sends two notifications while the tab is hidden.
  - The title goes "(1) …" 11–14 ms later and "(2) …" ~320 ms later.
  - The bell reads "Notifications, 2 new" while hidden and on return.
  - The hidden tab sent one request per arrival (`GET /_notifications/:id`, +18 ms and +327 ms).
  - On return it sent nothing: no catch-up burst.
- **V8b (pass):** a "Just now" row, the tab hidden for 70 s.
  - No text change while hidden: the clock is paused.
  - On activation the row reads "1 minute ago" within a few ms (one change).
  - No request.

### Review-list extras (6/6, `v-extra`)

- **`@item-click.prevent` on `<NotificationCenter>` in an SFC:** the handler gets the item, and the package neither visits the item's URL nor marks it read.
- **A middle click on an item's title link:** a new tab opens on the item's URL, the item is marked read, and this tab stays.
- **The item tooltip on keyboard focus:** Tab from the row reaches its first control, and the tooltip shows "Mark as readU" (`popover="manual"`, open).
- **The sticky day heading:** the example's header is static and sets no `--inbox-sticky-top`. While scrolling, the heading sticks at the top (0–39 px).
- **An arrival toast that is hovered** stays for 6 s and leaves once the pointer leaves.
- **Console:** no Vue warning and no console error.

### The "only a real browser can settle" lists (Task 2–6 reviews, Task 7 report)

| Item | Verdict |
|---|---|
| Inertia's real visit order and the delayed/encrypted history write vs the one-task re-read (T5 m2, T6 m7) | **Measured:** the address is written 5–16 ms after the click, with or without encryption. The one-task re-read holds in isolation, but a visit or `router.reload()` that supersedes the list's own write leaves the list and the address disagreeing: **D-1** (core, also React) |
| Back/forward from (encrypted) history | Verified (V4, both modes) |
| KeepAlive (scroll, depth, listeners, announcer) | Not exercisable: the example has no KeepAlive |
| Sticky offsets (`--inbox-sticky-top`, the sticky "N new", the selection bar) | Day heading and "N new" verified sticky in view. No app header offset in the example, so `--inbox-sticky-top` was not exercised |
| Real IntersectionObserver | Verified (V4 infinite scroll, one request) |
| Dev-build hydration with no Vue warning (pages, settings, a pause) | Verified for pages and settings (V1, V7). A pause that ended before hydration was not driven |
| Hydration of a `<select>` | Not exercisable (no digests in the example) |
| `<input type="time">`: segmented typing, the 500 ms pause, change-only | Segmented typing and the pause verified. Change-only only as a synthetic event; native mobile pickers not exercisable |
| The flush on `pagehide` and on a hidden tab | Verified with real visibility (V7 raw) |
| Teleport into a `<dialog>` opened with `showModal()` | Verified (V2, V5) |
| `@item-click.prevent` | Verified (extras) |
| Focus after actions (E, H+Enter, X, batch snooze in the panel and on the page, Escape, Delete) | Verified for all except Delete, which was not driven in Vue |
| `:hover` / `:focus-visible` (toast pause, tooltip on keyboard focus) | Verified (extras) |
| Light dismiss, the sheet on a narrow screen | Verified (V2) |
| The minute clock paused in a hidden tab | Verified (V8b) |
| Toaster above a `popover` | Not driven |
| Screen readers, touch/swipe, reduced motion, HMR, Volar | Not exercisable here |

## Defects and findings

**D-1 (package core, Important): after a tab or chip click, a preserveState visit or `router.reload()` that Inertia runs before it writes the list's address leaves the list on the clicked scope while the address keeps the old one. The tab cannot be clicked out of it.** Affects Vue and React alike.

- **Steps:** `probe-m7c.mjs`, `probe-m7d.mjs`; the kit's `k8-kit.mjs` K1.
  1. On `/notifications` (All), click Unread and wait for `?filter=unread`.
  2. Visit `/notifications` with `preserveState: true` (or use the All tab, as in `probe-m7d.mjs`), and wait for All.
  3. Click Unread, and in the next DevTools round trip call `router.visit('/notifications', { preserveState: true })` or `router.reload()`.
- **Expected:** the address and the list agree, either both on All or both on Unread.
- **Observed:**
  - The address is `/notifications` and `history.state.page.url` is `/notifications`, but the Unread tab is current and the rows are the unread ones (no read row).
  - Clicking Unread again does nothing: no address write.
  - Clicking All recovers.
- **Rate:**
  - Vue preserveState visit: 7/10 plain, 2/10 encrypted, over two runs each.
  - Vue `router.reload()`: 7/16.
  - React on the kit (K1): 2/5 in en and 2/5 in pt.
- **Suspected cause:**
  - `src/client/ui/list_page.ts:141-156`: `pageUrl()` returns `written.href` while `location === written.from`, and `writtenServed()` forgets `written` only once the address *leaves* `from`. When Inertia drops the list's `router.push` because a newer visit superseded it, the address never leaves `from`, so the written URL wins forever.
  - Vue keeps `written` in `src/client/vue/notification_list.ts:232-233,345-353,395-399`. React keeps the same state in its list via the same core helpers.
  - The bindings' `setUrl` (`src/client/core/inertia.ts:421-427`) cannot tell that the push was dropped.
  - It predates Stage 8: React on the Stage 7 library `dd819e0` shows it too (see the comparison).

**D-2 (example and README guidance, Important for the example; an API trap): switching the language back to English without a reload leaves the package's texts in Portuguese.**

- **Steps:** `probe-locale.mjs` and V6. On any page click PT-BR, then EN.
- **Expected:** every package text in English again.
- **Observed:**
  - Texts stay pt-BR: the bell "Notificações", the tabs "Todas…", "Marcar todas como lidas", "Hoje", the panel.
  - Only `Intl`-made texts (relative times) return to English.
  - The cookie is `en`.
  - A reload renders English correctly.
- **Cause:**
  - The example's `inertia/labels.ts` maps `'en'` to `{}`.
  - `inertia/app.ts` runs `watch(locale, (v) => setTranslations(labelsFor(v)))`.
  - `setTranslations` merges (`src/client/ui/translations.ts:309-313`: "keys left out keep their text"), so `setTranslations({})` leaves the Portuguese table global.
  - The provider's `labels` for English is `{}` too, so resolution (component → provider → `setTranslations` → defaults) reaches the stale global Portuguese.
  - The README's advice for client switches ("pass it the same table: `setTranslations(labelsFor(locale))`", README ~6191-6194, and ~3524-3526 pointing at `examples/vue/inertia/root.ts`) has the same hole for any partial table.

**F-1 (example, minor):** the example's pt-BR table is partial, as its comment says. So pt-BR pages mix languages: "Just now", the toast's "View", the whole settings page, the error toast's message and the banner are English, and "1 novas" uses a plural-less `inbox_show_new` (`inertia/labels.ts:67`).

**F-2 (example, minor):** before hydration, the SSR `<Form>` sign-in buttons submit natively without the XSRF header. "Invalid or expired CSRF token" appears in the server log, and the click silently fails. Development-only route.

**F-3 (example, port):**
- `npm run dev` without `VITE_HMR_PORT` listened for Vite's HMR on **24678**, Vite's default and the author's reserved port, not on the 24691 that `vite.config.ts` (`server.hmr.port`) and the Task 7 report state.
- `@adonisjs/vite` creates its dev server in middleware mode and only honours `VITE_HMR_PORT`.
- Every run here set `VITE_HMR_PORT=24691`. The process that took 24678 was stopped within a minute and never collided.
- The example's README or `package.json` `dev` script should set it.

**F-4 (harness, not package):** two adaptations were needed for the kit at `e579a64`.
- The Stage 7 suite read `inbox_announcements.expires_at` as a timestamp. It is epoch milliseconds since kit `d9ec86d`, the package's current migration stub. This gave a script error in the first run (`run-a-1-epoch-harness-error.log`), and `e7.mjs:30` was adapted.
- Stage 6 D1a keeps its known harness query error (columns `n.title` and `n.collapse_key` no longer exist), as in Stages 6 and 7.

## V9: the kit's regression (React), on the library `d3fd3f3`

`run-all8.sh` ran the Stage 1–5 suites (`run-regression7.sh`, `app_test` re-prepared first), then Stage 6 D2/D4, D3 and D5, then Stage 7 A1–A4/A6, A6T, A5 and A7. It ran in parallel with the Vue runs: separate ports and databases.

| Suite | Expected (Stage 7 evidence) | Now |
|---|---|---|
| Stages 1–3 `e2e-earlier.mjs` | 116/116 | **116/116**: S18 passed at 08:xx UTC, so no midnight effect |
| Stage 4 `e2e-etapa4-new.mjs` | 42/46 (N1 en/pt, N11b en/pt) | **40/46**: the same four, plus **X6 en and pt** (below) |
| Stage 5 alerts / raw / push / push2 / dev | 28 / 8 / 43 / 9 / 7 | **28/28, 8/8, 43/43, 9/9, 7/7** |
| Stage 6 D3 | 29/29 | **29/29** |
| Stage 6 D5 (locale given / omitted) | 2/2 + 2/2 | **2/2 + 2/2** |
| Stage 6 D2/D4 | 10/10 in daytime (6/10 outside 07:00–22:00 UTC) | **10/10** at 08:28 UTC |
| Stage 6 D1 | D1a 2/3 + manual, D1b 5/5 | **D1a 2/3 + manual** (same harness query error). The manual check found three held `digest/mail/team` items per admin, due 09:00:00, and only the invitees' welcome mails. **D1b 5/5**: one digest per admin at 09:00:00.079 (pt, "Você tem 1 notificação nova") and 09:00:00.059 (en); links 200; the held items gone |
| Stage 7 A1–A4, A6 (`e7.mjs`) | 10 + 6 + 5 + 4 + 2 = 27 | **27/27**, after the F-4 harness fix |
| Stage 7 A6T | 4/4 | **4/4** |
| Stage 7 A5 (dev build) | 4/4 | **4/4** |
| Stage 7 A7 burst (with the D-1 recheck bounds) | 4/4 | **4/4**: distinct instants among the six hidden tabs, fetch / counts: 4/3, 5/4, 4/4 |

**X6 (the bell menu's roving keyboard, Stage 4):**
- **What fails:** the suite reads `document.activeElement` right after the menu shows, after a pointer click on "More actions". On `d3fd3f3` the focus is still on the button at that moment: `roving[0]` is "More actions", and in Stage 7 it was "For 30 minutes".
- **What still works:** the menu, the arrows, Home/End, Enter and the close.
- **Reproducible:** 4/4 in isolated reruns (`run-etapa4-x6-alone-*.log`). Depending on the run, the first ArrowDown then lands on 30 or on 60, which means the focus enters the first item a moment after the menu becomes visible.
- **Not caused by the Stage 8 diff:** the React `inbox_header.tsx` and the core's popover controller have no behavioural diff `dd819e0..d3fd3f3` (only imports and the announcer).
- **Classification:** a timing change of the focus-into-menu, not a lost feature.
- **Not the library:** see the comparison below.

**Tasks 0–1 under attention (React, kit):**
- **Toast facade:** Stage 1–3 toasts 116/116 and Stage 5 alerts pass.
- **Selection and the snooze times in the item and in the selection bar:** `k8-kit.mjs` K2, 4/4. Select two, open the bar's snooze times (the focus goes to the first time) and choose one.
  - In the panel: both are snoozed, the panel stays open, and the focus lands on a row of the list.
  - On the page, by keyboard (ArrowDown, Enter): the same.
  - The Vue twin behaves identically (V3).
- **List keyboard:** Stage 3 S8 passes.
- **The list page's address, back/forward, scroll hold, infinite scroll:** Stage 3/4 S-series pass, except D-1 (K1: 2/5 en, 2/5 pt).
- **The hours editor's delayed save:** D3 29/29.


### Comparison on the Stage 7 library (`dd819e0`), same kit `e579a64`

To tell Stage 8 changes from earlier ones, `dd819e0` was built in a third detached worktree. Its `build/` replaced the kit worktree's injected copy, and the kit's production build was rebuilt.

`dd819e0` stores an announcement's end as a timestamp, while the kit's current schema has epoch milliseconds. So for this run only, the empty `expires_at` column of `app_test` was switched to `timestamptz` (`kit/prep-cmp.sh`). The injected copy was restored afterwards (`diff -rq` identical), and `app_test` was re-prepared at the end.

- **X6:** fails in the same way on `dd819e0` (2/2 runs, en and pt; `kit/run-cmp-dd819e0-x6-1.log`).
  - **Not caused by Stage 8.** The focus timing comes from the kit's changes since `265f9b5`, or from the environment.
- **D-1 (K1):** also on `dd819e0`, 0/5 in en and 1/5 in pt (`kit/run-cmp-dd819e0-k8.log`).
  - **Predates Stage 8** in React.
  - Task 1 moved this logic into the core unchanged in behaviour, and the Vue list inherits it.
- **K2:** passes on both libraries.

## Clean-up

- **Example:** the dev server and every Chromium were stopped. The example's worktree copy, with its harness edits, its `node_modules` and its SQLite file, went with the worktree.
- **Kit:** `app_test` was re-prepared (`db:prepare-test`: empty, migrated). The Mailpit container `adonis-notifications-mailpit-e8` was removed. The kit worktree was restored (`restore.sh`), its `apps/web/build` deleted, and the worktree removed and pruned.
- **Library:** both library worktrees (`d3fd3f3`, `dd819e0`) were removed and pruned.
- **Scratch files:** the VAPID files, the Vite cache and the raw Chromium profiles were deleted.
- **Shared trees:** nothing of the author's (the dev server on 3333, the containers, the old test processes) was touched. The only change to the shared trees is this folder.

## Re-check after the final fixes

**What ran.** Library commit `6e905a1` (`feat/kit-adoption`: D-1 `9712408`, D-2 `fafd1c0`, m5 `a2c6719`, m3 `b7d58a4`, m1/m4 `10f83d9`, F-1/F-2/F-3 `6e905a1`), from a detached worktree of that commit (`pnpm install --frozen-lockfile`, `pnpm build`), the example from that worktree (`npm run pack:lib`, `npm install`, `npm run setup`) on :3351 with the same harness-only edits as above (`/e2e/send`, `window.__e2eRouter`, the init options, `encryptHistory` from `E2E_ENCRYPT_HISTORY`). Kit `e579a64` in its own detached worktree, the final library injected (`diff -rq` against the worktree's `build/`: identical, apart from `bin/` and `tests/`, which the package does not publish), against `app_test` on 127.0.0.1:5440 and Redis on 6390, settings on the command line. Same Chromium 155 and Playwright 1.64.1. 2026-12-05, 09:28–09:36 UTC. The scripts are the committed ones, run unchanged from a scratch copy; their logs were not kept.

| Check | Before (above) | After the final fixes |
|---|---|---|
| D-1 Vue, preserveState visit right after a tab click (`probe-m7c.mjs`), plain history | 7/10 stuck | **0/15** stuck (5 + 10 rounds); every round ends with the address, `history.state` and the list on All, and Unread clicked again works |
| D-1 Vue, the same with history encryption | 2/10 stuck | **0/10** stuck |
| D-1 Vue, `router.reload()` right after a tab click (`probe-m7d.mjs`) | 7/16 disagree | **0/16** plain, **0/16** encrypted (each round: address and list both on Unread) |
| D-1 React, kit `k8-kit.mjs` K1 | 2/5 en, 2/5 pt | **0/5 en, 0/5 pt** (K1 and K2: 6/6) |
| D-2 pt-BR → en without a reload (`probe-locale.mjs`) | texts stayed pt-BR | **English every time**, on `/notifications` and `/`, two round trips each; no Vue warning |
| V6 (`v6-locale-zone.mjs`) | 5/6 (D-2) | **6/6**; pt-BR now also says "Agora mesmo" and "Ver" (F-1) |
| V4 list page (`v4-list-page.mjs`) | plain 8 + 1 failure, encrypted 9 | **9/9 plain, 9/9 encrypted** (the scroll-restoration observation stays recorded as N/A) |
| V7 flush / V8 hidden tab (`v7-v8-raw.mjs`) | 5/5 | **5/5** |
| F-3 HMR port | 24678 without `VITE_HMR_PORT` | `npm run dev` with `VITE_HMR_PORT` only in `.env` (from `.env.example`, nothing on the command line): Vite listened on **24691**, nothing on 24678 |

**Not re-checked here:** V1–V3, V5, V7 (Playwright part) and the review extras; the kit's Stage 1–7 suites (only `k8-kit.mjs`); F-2 in a browser (a functional test in the example covers it: the server-rendered form carries `_csrf` and signs in without the XSRF header).

**Clean-up:** every server and Chromium stopped; `app_test` re-prepared (`db:prepare-test`); the kit worktree restored, its `apps/web/build` deleted, both worktrees removed and pruned; no container started.

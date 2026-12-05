# Stage 8 research: Vue

Date: 2026-12-05. Read-only survey of our client, the reference's Vue and React packages and the kit. The detailed plan of Stage 8 is built from it.

> **Still unverified.** Nothing below was run: no test, no build, no install, no browser, no database. A test suite was running in the library tree while this was written, so nothing was executed there; the only file written is this one (and the plan built from it).
>
> Read, never run:
> - Every claim about our package comes from reading `feat/kit-adoption` at HEAD `720af2b` (Stage 7 done; its roadmap row not written yet). Line numbers are of that commit.
> - Every claim about the reference (its `vue/`, `react/`, `js/`, `demo-app/`, `scripts/`) comes from reading its source and manifests. Its suites and builds were not run.
> - Sizes are `wc -l` of the files (blank and comment lines included).
>
> From memory, not checked here (the plan's first Vue task checks each before depending on it):
> - Vue 3.5 has `useId()` (stable across server render and hydration), `useTemplateRef()`, `<Teleport defer>`, and the `data-allow-mismatch` attribute that silences a hydration mismatch on one element (the reference uses that attribute, `REF/vue/src/NotificationItem.vue:172,176`, which supports the memory).
> - Vue has no public "is this render a hydration" API; `onMounted` and `onBeforeUnmount` never run during `renderToString`; `watch`/`watchEffect` do not run their effects on the server except with `flush: 'sync'`.
> - Vue reports hydration mismatches with `console.warn('[Vue warn]: Hydration … mismatch')` only in its development build; `import 'vue'` under plain Node resolves to the CommonJS entry, which picks the development build unless `NODE_ENV=production`.
> - `vue` exports `defineComponent`, `h`, `SlotsType` (3.3+) and `PropType`; a component written with `defineComponent` and a render function in a `.ts` file needs no compiler, and plain `tsc` emits its declarations (props, emits and slots types) for `vue-tsc`/Volar in the consumer's editor.
> - `@inertiajs/vue3` 3.x exports `router`, `http` and `usePage` (the reference imports `http, router, socketId` from it, `REF/vue/src/notifications.ts:1`, which supports the memory).
> - SWC (what `@poppinss/ts-exec` uses to run our tests, `OURS/node_modules/@poppinss/ts-exec/build/index.js:55-84`) has no Vue SFC support; a `.vue` import under Japa needs a loader that does not exist in the repo.
> - tsdown can bundle `.vue` files through `unplugin-vue`, and its declarations then need `vue-tsc` instead of `tsc`.
> - happy-dom (our tests' DOM, `OURS/bin/test.ts:2,8`) runs Vue 3's runtime-dom.

Path prefixes:
- `REF/` is the inertiaui clone at `/tmp/claude-1000/-home-filipebraida-Work-workspace-adonis-notifications/028f07db-c272-4cda-9b22-3aca6a8c7b0e/scratchpad/inertiaui-notifications/repo` (commit `e4d1eae`, tag 1.1.0). It is present.
- `OURS/` is `/home/filipebraida/Work/workspace/adonis-notifications` on branch `feat/kit-adoption` (HEAD `720af2b`). `OURS/src/client/react/` is shortened to `R/`, `OURS/src/client/core/` to `C/`, `OURS/src/client/ui/` to `U/`.
- `KIT/` is `/home/filipebraida/Work/workspace/adonisjs-starter-kit/apps/web` on branch `feat/adonis-inertia-notifications` (HEAD `e579a64`).

**Read in full:** `R/index.ts`, `R/client.ts`, `R/use_toasts.ts`, `R/use_push.ts`, `R/use_notifications.ts`, `R/notifications_provider.tsx`, `R/parts.tsx`, `R/tooltip.tsx`, `R/use_selection.ts`, `R/notification_center.tsx`, `R/inbox_list.tsx:1-460`; `OURS/package.json`, `OURS/tsconfig.json`, `OURS/tsconfig.build.json`, `OURS/tsconfig.types.json`, `OURS/tsdown.config.ts`, `OURS/bin/test.ts`, `OURS/docs/superpowers/roteiro.md`, `OURS/docs/superpowers/plans/2026-12-04-etapa-7-anuncios.md`; `REF/vue/package.json`, `REF/react/package.json`, `REF/vue/vite.config.js`, `REF/vue/tsconfig.json`, `REF/vue/src/index.ts`, `REF/react/src/index.ts`, `REF/vue/src/useNotifications.ts`, `REF/react/src/useNotifications.ts`, `REF/vue/src/notifications.ts`, `REF/react/src/notifications.ts`, `REF/vue/src/Tooltip.vue`, `REF/package.json`, `REF/pnpm-workspace.yaml`.
**Read in part:** `R/notification_item.tsx:140-400`, `R/notification_list.tsx:280-600` (its effects), `R/inbox_header.tsx:200-430` (its effects), `R/selection_bar.tsx:110-135`, `R/toaster.tsx:60-130,260-340,450-480`, `R/use_preferences.ts:75-105`, `R/notification_preferences.tsx:145-195,345-360`, `R/notification_hours_editor.tsx:140-220,600-630`, `R/classes.ts:1-60` and its export list, `R/item_group.tsx:75-95`; `C/index.ts:1-40`, `C/inertia.ts:269-281`, `C/inbox_store.ts` (`grep` for view release, `:4033-4070`); the `export` lines of every `U/*.ts`; `OURS/tests/build.spec.ts:1-80,330-470`, `OURS/tests/readme_mirrors.spec.ts:1-60`, `OURS/tests/client/exports.spec.ts:1-60`, `OURS/tests/client/react/ssr.spec.tsx:1-80`, the imports of `OURS/tests/client/react/*.spec.tsx`; `OURS/README.md` (`grep` for Vue, `@source`, the Client and Components sections `:3366-3420,4650-4740`); `OURS/configure.ts:200-250`; `OURS/docs/superpowers/notes/2026-12-01-gap-map-inertiaui.md` (V1, `:82,246`); `OURS/docs/superpowers/notes/2026-12-05-etapa-7-evidencia-navegador.md` (setup and D-1/D-2); `OURS/playground/` (listing, `package.json`, README head; it is git-ignored); `REF/vue/src/NotificationCenter.vue:1-140` and the `slot`/`Teleport`/`defineModel` lines of every `REF/vue/src/*.vue`; `REF/vue/src/useToasts.ts:1-60`; `REF/js/hydration.test.ts` (test names, `:155-170`); `REF/js/notificationCenterSlots.test.ts:1-60`; `REF/scripts/check-package-surface.mjs:1-165`; `REF/demo-app/package.json`, `REF/demo-app/tests/Pest.php:1-60`, `REF/demo-app/resources/js/app.ts:1-50`, the `APP_STACK` lines of `REF/demo-app`; `KIT/app/core/ui/app/notifications.tsx:1-80`, `KIT/package.json` (the package lines).

---

## 0. Scope

The roadmap row (`OURS/docs/superpowers/roteiro.md`, row 8): "Vue — Os mesmos componentes em Vue 3"; done when "um app Vue de exemplo usa a central"; depends on Stages 1 to 7; estimated ~2 weeks. The gap map has one ID, **V1** "Vue 3 package with the same components", "Port after React stabilises", size L (`OURS/docs/superpowers/notes/2026-12-01-gap-map-inertiaui.md:82`). A roadmap rule written at Stage 1 already prepared it: "React primeiro. Os controladores de DOM ficam independentes de framework, para o Vue entrar na etapa 8."

Also in scope because the stage cannot be done well without them: pushing framework-free logic that sits in React files down into the core (§1.3), a parity guard between the two layers (§4.3), and an example Vue app (§5). Not in scope: any server change (no SQL, no wire change, no new route); a Vue kit; Svelte or Solid.

The README already promises it: "The Vue client is coming next" (`OURS/README.md:13`, and "### Coming next — The Vue client", `:7342-7344`).

---

## 1. What `./react` exports today, and how thin it is

### 1.1 How the client is laid out

- `./client` → `C/index.ts` (170 lines of exports): `initNotifications`, `getNotificationsClient`, `createInertiaBindings`, `transmitAdapter`, `runAction(action, bindings)`, `runItemAction`, `createSeenTracker`, errors, `claimActionErrors`, the framework-free pieces of pause, preferences, push and hours (`C/index.ts:6-40`; the README lists them, `OURS/README.md:3374-3391`).
- `./react` → `R/index.ts` (361 lines). It is the **only** file of the client that imports Inertia: `import { http, router } from '@inertiajs/react'` (`R/index.ts:1`), used once, by `initNotifications` (`:253-255`). Every component reaches Inertia through the client's `bindings` (`visit`, `onPage`, `setUrl`), so **no React component imports `@inertiajs/react`**.
- `U/` (5,254 lines) holds the DOM controllers and view models every framework layer uses: `createNotificationCenterController` (`U/notification_center.ts:405`), `createToasterController` (`U/toaster.ts:208`), `createInboxTooltip`, `focusQuietly` (`U/overlay.ts:60,80`), `createSeenTracker` (`U/seen_tracker.ts:90`), `handleListKeydown`, `keepFocus` (`U/notification_center.ts:156,217`), `itemControls`, `runItemControl`, `groupItems`, `snoozeOptions`, `relativeTime` (`U/inbox_item.ts`), `inboxTabs`, `pauseChoices`, `headerMenu`, `listScope`, `listHref`, `fallbackScope`, `toggleSelected` (`U/inbox_header.ts`), `preferencesTable`, `preferencesView` (`U/preferences.ts`), `pushDeviceView` (`U/push_device.ts`), `hoursView` and the range editors (`U/notification_hours.ts`), the translations with `labelsFrom` and `translatorFor` (`U/translations.ts:357,372`), the icons (`U/icons.ts`) and `customIcon` (`U/icon_resolver.ts:32`).
- `C/` (12,771 lines) holds the stores with `subscribe`/`getSnapshot`/`getServerSnapshot` (inbox with its views, toasts, preferences, push), realtime, alerts, actions.
- Sizes: `R/` 7,931 lines, `U/` 5,254, `C/` 12,771. The React tests are 12,320 lines in 11 files with 416 tests (`OURS/tests/client/react/*.spec.tsx`; counts by `grep -c "test("`); the framework-free UI tests are 5,377 lines (`OURS/tests/client/ui/`).

### 1.2 The inventory

Each line: the export, where it lives, its props/arguments of note, and what in it is React-specific versus already in the core.

**Functions (not components)**
- `initNotifications(opts)` — `R/index.ts:253-255`. React-specific: only the `@inertiajs/react` import. Logic: `C/init.ts` + `createInertiaBindings` (`C/inertia.ts:269`). A Vue twin is three lines.
- `runAction(action)` — `R/index.ts:277-289`; `toast` with `show/default/info/success/warning/error/loading/update/dismiss/promise/track/fromHeaders/pause/resume/timer/runAction` — `R/index.ts:291-361`, helper `viaClient` `:261-269`. **Not React at all**: a facade over `getNotificationsClient()` with "warn once before init" behaviour. ~110 lines that a Vue entry would copy word for word. **Push down.**
- Re-exports of core functions and types — `R/index.ts:23-110,146-160,190-246`: `DEFAULT_TRANSLATIONS`, `trans`, `setTranslations`, `setIconResolver`, `resolveIcon`, `groupItems`, `itemControls`, `snoozeOptions`, `batchControls`, `inboxTabs`, `listHref`, `listScope`, `toggleSelected`, the errors, every wire type. Shared as is.

**Provider and labels**
- `NotificationsProvider` — `R/notifications_provider.tsx:201-242`; props `page`, `sharedProp`, `now`, `timeZone`, `labels`, `locale`, `children` (`:124-167`). React-specific: two contexts (`InboxSnapshotContext` `:34`, `LabelsContext` `:62`; plus `ViewInitialContext` `:40` used by the list page), `useState` as a run-once initializer that calls `inbox.hydrate(prop, { rendered: true })` on the browser's first render (`:219-224`), `useStableEntries` (`:102-116`, identity of an inline `labels` object). Framework-free but in the file: `readProp` (`:170-177`, how the page prop is read) and the snapshot shape `{ shared, url, now, timeZone }` (`:19-31,225-229`; `serverSharedState` is already core). **Push down `readProp` and the snapshot builder.**
- `useNotificationLabels()` — `:71-73`; internal `useLabels`, `useLocale`, `useTranslate` (`:81-99`) wrap core `labelsFrom`/`translatorFor`. Thin.

**Hooks**
- `useNotifications({ view, initial })` — `R/use_notifications.ts:163-187` (file lines). React-specific: three `useSyncExternalStore` (shared state with the provider's snapshot as the server one, the view, and a "hydrating" probe `:174`), `view.prime(initial, { hydrating })` during render (`:178`). Framework-free but in the file: `sharedActionsOf` (`:107-135`) and `viewActionsOf` (`:137-156`), WeakMap caches that bind the store's methods into the `InboxSharedActions`/`InboxViewActions` objects (`:22-70`). **Push down the action builders** (Vue needs the same objects; identity caching is harmless there).
- `useToasts(name?)` — `R/use_toasts.ts:41-62`. React: `useSyncExternalStore`, `useLayoutEffect(attachToaster)`. Framework-free: `actionsOf` (`:17-32`). **Push down.**
- `usePush()` — `R/use_push.ts:36-52`. Thin: `useSyncExternalStore` + `pushDeviceState` (core).
- `usePreferences(opts)` — `R/use_preferences.ts:67-122`. React: three effects (hydrate once from `initial`, `loadOnce`, reload when the provider's locale changes, `:80-99`). The rules are small; they stay per framework but are named in the plan.
- `useSelection(view?, { initial })` — `R/use_selection.ts:46-103`. React: state pruned during render, stable callbacks through a "latest" ref. Framework-free but in the file: the selection model (scope key `:34-35`, prune to listed ids, clear on scope change and when `selectable` turns off, `toggle` order rules `:52-80`). **Push down as a small pure model** (`pruneSelection(held, scopeKey, listed, selectable)`).
- Internal `resolveClientStores(held)` — `R/client.ts:43-61` with the inert server stores (`:19-27,48-59`). **Not React**: every framework layer needs exactly this rule (active client wins; keep the last one after `destroy()`; throw in a browser without init; inert stores on a server). **Push down.**

**Components** (12 exported; with their React-only "render props")
- `Toaster` — `R/toaster.tsx:215` (510 lines with the props `:108-147`): `position`, `name`, `expand`, `swipe`, `hotkey`, `aboveModals`, `visibleToasts`, `progress`, `offset`, `labels`, `classes`, `icons`, `components` (per type), `renderToast`, `renderIcon`. React: `createPortal` into a host the controller places (`:266-270,318-326,453`), one ref callback per toast (`:295-336`), `useSyncExternalStore`. Logic in core: `createToasterController` does layout, swipe, hotkey, pausing, top-layer, announcements. In the file but framework-free: `providedTypes` (`:93-106`, the type words of a translation table) and the label keys (`:84-88`). **Push down `providedTypes`.**
- `NotificationCenter` — `R/notification_center.tsx:201-620`; props `:117-179`: `view`, `href`, `badge`, `count`, `maxCount`, `group`, `placement`, `open` + `onOpenChange`, `labels`, `classes`, `icons`, `iconResolver`, `locale`, `onItemClick`, `onAction`, `snooze`, and render props `renderTrigger`, `renderBadge`, `renderHeader`, `renderTab`, `renderFooter`, plus `renderItem`, `renderEmpty`, `renderLoading`, `renderError` from `InboxListRenderProps` (`R/inbox_list.tsx:64-76`). React: hydration probe and Popover API probe by `useSyncExternalStore` (`:234-240`), the host element (`:243-247`), `createPortal` (`:617`), refs. Logic in core: the controller (open/close, placement, focus, modal-dialog following, scroll, sentinel). **In the file but framework-free:** the open/close session (`changeOpen`, `:296-316`: hold arrival toasts with `openPanel`, claim action errors, first load, clear the selection and the action error on close) and the three bell variants (button with `popovertarget`, a link to `href` without the Popover API, a disabled button, `:460-503`). **Push down the session** (`createCenterSession`); the bell variant choice is one function (`bellKind(popover, href)`).
- `NotificationList` — `R/notification_list.tsx:240-668`; props `:88-152`: as the center's list props plus `initial`, `syncUrl`, `pageName`, `scrollRoot`, `loadMore`, `buffer`, `timeZone`, `renderHeader`, `renderTab`. React: eight `useEffect`s and three `useLayoutEffect`s. **Almost all of them are framework-free DOM behaviour:** write the url on a scope change with `bindings.setUrl` or `history` (`:428-442`), follow `popstate` back to the scope (`:450-465`), hold arrivals while scrolled away from the top with a rAF-coalesced scroll check (`:489-525`), the infinite-scroll observer (`:527-540`), the action-error claim (`:583-589`), the "inbox prop missing" warning (`:382-388`), the load of the url's scope (`:408-415`). **Push down as `createListPageController`**, the page's twin of `createNotificationCenterController`.
- `NotificationItem` — `R/notification_item.tsx:202` (739 lines; props `:57-110`): `item`, `now`, `locale`, `allowedActions`, `filter`, `snooze`, `selectable`, `selected`, `onSelect`, `onItemClick`, `onAction`, `labels`, `classes`, `icons`, `iconResolver`. React: `memo`, three `useSyncExternalStore` (its own pending action, allowed actions with the provider's as the server's, the change in flight `:227-239,383-387`), `suppressHydrationWarning` and a `key` swap on the times. **In the file but framework-free:** the snooze-times popup (`:173-179,243-381`: one open at a time on the page through a module-level `openTimes`, focus the first or the clicked time, stale times replaced at a click with a live-region note, Escape, close when focus leaves the row with the row's own `focusout` watched, focus back to the button) and the busy delay (`BUSY_DELAY_MS = 300`, `:145,392-399`). **Push down as `createSnoozeMenu`**, shared with `SelectionBar` (which repeats the same pattern, `R/selection_bar.tsx:110-135`).
- `ItemGroup` — `R/item_group.tsx:77` (205 lines; props `:24-60`): `group`, `selectedIds`, `onSelect`, `renderItem`, `itemRef`, the item props. React: `memo`, the expand state. Thin.
- `InboxHeader` — `R/inbox_header.tsx:180` (734 lines; props `:47-110`): `variant`, `view`, `titleId`, `idPrefix`, `listId`, `open`, `maxCount`, `locale`, `labels`, `classes`, `icons`, `iconResolver`, `onNavigate`, `renderTab`, `renderHeader` (`InboxHeaderRenderProps` `:112`). React: the "More actions" menu through `createPopoverController` of `@inertiaui/vanilla` (`:247-268`), close the menu with the panel (`:273-277`), move to All when the scope is gone (`fallbackScope`, `:285-287`), one "mark all read" at a time with a mounted guard (`:292-302`), a live region that tells pause/resume changes but not the first state (`:384-396`), a warning when `renderHeader` drops `titleId` (`:422-428`). **The live-region rule is duplicated** in `R/notification_preferences.tsx:157-168`: push down as `createAnnouncer()`.
- `SelectionBar` — `R/selection_bar.tsx:90` (297 lines; props `:23-40`): `view`, `selected`, `onChange`, `onDone`, `labels`, `classes`, `icons`, `iconResolver`, `snooze`, `locale`. Its snooze choices repeat the item's popup (above).
- `Tooltip` — `R/tooltip.tsx:36` (98 lines): `text`, `shortcut`, one child element. React: `cloneElement` to add `aria-describedby` or `title` to the child (`:66-70`), Popover probe after hydration. Logic in core: `createInboxTooltip`.
- `NotificationPreferences` and `PushDevices` — `R/notification_preferences.tsx:327,313` (714 lines; props `:46-90`): `renderCategory`, `renderGroup`, `renderChannel`, `renderEmpty`. Logic in core: `preferencesTable`, `preferencesView`, `pushDeviceView`, `otherPushDevices`. In the file: the announcer (above) and a focus-after-remove rule (`:182-195`).
- `NotificationHoursEditor` — `R/notification_hours_editor.tsx:602` (655 lines; internal `HoursEditor` `:79`, `useStandaloneHoursEditor` `:584`). Drafts per day, flush on `pagehide` and on hidden (`:196-208`), focus after add/remove (`:210-230`). Logic in core: `hoursView`, `toggleDay`, `addRange`, `removeRange`, `setRange`, `dayProblem`.

**Internal parts** (not exported, but every component uses them)
- `Icon`, `PathIcon`, `Spinner`, `renderIcon`, `customIconNode`, `ActionControl` — `R/parts.tsx:42-160`. React: `isValidElement`, `$$typeof` probe, JSX. Logic in core: `customIcon`, the SVG paths (`U/icons.ts`), `actionHref`. `ActionControl`'s middle-click rule (`:147-151`) is three lines.
- `InboxListBody`, `ActionErrorBanner` — `R/inbox_list.tsx:508,740`. Rendering only; their state comes from `listState` (core).
- Hooks of `R/inbox_list.tsx`: `createClock` + `useMinuteClock` (`:83-130`, one minute clock for the page) and `usePageVisible` (`:132-146`) — **framework-free stores wrapped in `useSyncExternalStore`: push the stores down**; `useShallowStable`, `useEventHandler` (`:150-190`) — React-only (identity for `memo`), not needed in Vue; `useSeenTracking` (`:197-277`) — mostly React StrictMode bookkeeping of ref callbacks around core `createSeenTracker`; Vue's function refs make it a dozen lines; `useTailVerification` (`:279-~370`) — **an IntersectionObserver plus a rAF scroll fallback, entirely DOM: push down as `createTailVerifier`**; `useListKeyHandlers` (`:382-~458`) — **builds `ListKeyHandlers` from the state with `itemControls` and `runItemControl`: push down as `listKeyHandlers(read: () => {state, selection})`**.
- `R/classes.ts` (557 lines): Tailwind class strings and the `*Classes` types. **No React in it at all.** Move to `U/classes.ts` so both layers import one file (the reference keeps two byte-identical copies and a script that compares them, §2).

### 1.3 How thin is the React layer, and what would be duplicated

The React layer is thin where it matters most: no component imports Inertia, every store and DOM controller is in the core, the translations, icons, view models and class names are framework-free. What is not thin is a set of **behaviours written as React effects** that a Vue port would have to copy line by line. The candidates to push down first, with their approximate size in React files:

| Piece | Where today | Lines (approx.) | Push down to |
|---|---|---|---|
| `toast` facade, `runAction(action)`, `viaClient` | `R/index.ts:257-361` | 105 | `C/facade.ts` |
| Store resolution with inert server stores | `R/client.ts:9-61` | 55 | `C/client_stores.ts` |
| Shared/view action builders, toast actions | `R/use_notifications.ts:22-156`, `R/use_toasts.ts:12-32` | 100 | `C/bound_actions.ts` |
| Page prop reading, provider snapshot | `R/notifications_provider.tsx:19-31,170-177,225-229` | 35 | `C/inbox_snapshot.ts` |
| Class names and their types | `R/classes.ts` | 557 | `U/classes.ts` (move) |
| Minute clock, page visibility source | `R/inbox_list.tsx:80-146` | 65 | `U/clock.ts` |
| Selection model | `R/use_selection.ts:30-80` | 45 | `U/selection.ts` |
| Live-region announcer (header, preferences) | `R/inbox_header.tsx:384-396`, `R/notification_preferences.tsx:157-168` | 25 | `U/announcer.ts` |
| Toast type words of a table | `R/toaster.tsx:84-106` | 25 | `U/toaster.ts` |
| List key handlers | `R/inbox_list.tsx:382-458` | 75 | `U/notification_center.ts` |
| Tail verification | `R/inbox_list.tsx:279-370` | 90 | `U/tail_verifier.ts` |
| Snooze times popup (item and selection bar) | `R/notification_item.tsx:173-381`, `R/selection_bar.tsx:110-200` | 250 | `U/snooze_menu.ts` |
| Center open/close session | `R/notification_center.tsx:291-316` | 30 | `U/notification_center.ts` |
| List page controller (url, popstate, scroll hold, infinite scroll, error claim) | `R/notification_list.tsx:280-590` | 220 | `U/list_page.ts` |

About 1,700 lines, of which ~560 is the class file (a move) and ~1,100 is behaviour. Pushing them down first means each Vue component is rendering plus wiring, and the two layers cannot drift on behaviour, only on markup. The cost is a refactor of React code with 416 React tests as the guard (they must pass unchanged) and a kit regression in the browser (§7).

What legitimately stays per framework: subscriptions (`useSyncExternalStore` vs `shallowRef` + subscribe), hydration probes, portals/Teleport, refs and ref callbacks, props/slots/emits, memo/stable identities (React only), `cloneElement` (React) vs slot wrappers (Vue), the icon renderer (`isValidElement` vs `isVNode`/component), and the effects' lifetimes.

---

## 2. How the reference's Vue layer mirrors its React layer

- **Two npm packages from one repo:** `@inertiaui/notifications-vue` and `@inertiaui/notifications-react`, same version, same `files`, same `exports` shape, the shared `js/` core bundled into each (`REF/vue/package.json`, `REF/react/package.json`; `REF/pnpm-workspace.yaml`). Peers: `vue ^3.5.0` and `@inertiajs/vue3 ^3.11.0` versus `react ^19`, `react-dom ^19`, `@inertiajs/react ^3.11.0`.
- **Build:** Vite library mode with `@vitejs/plugin-vue` and `unplugin-dts` (processor `vue`), `vue-tsc --noEmit` for the typecheck (`REF/vue/vite.config.js`, `REF/vue/package.json` scripts). The React package uses `tsc` for its typecheck. Ours is built by tsdown and `tsc`, with no Vite in the library (`OURS/package.json` scripts, `OURS/tsdown.config.ts`).
- **One file per component, same names:** `Toaster`, `NotificationCenter`, `NotificationList`, `NotificationItem`, `ItemGroup`, `InboxHeader`, `SelectionBar`, `Tooltip`, `NotificationPreferences`, composables `useNotifications`, `useToasts`, `usePreferences`, `usePush`; Vue adds `Icon.vue` (32 lines) where React has `parts.tsx` (62). Sizes: Vue 3,150 lines, React 3,385, shared `js/` 8,671 without tests.
- **Indexes are the same list** (`REF/vue/src/index.ts`, `REF/react/src/index.ts`), both ending in `export * from '../../js/index'`. React exports a few more prop types.
- **SFCs with `<script setup>`**, `defineProps` with `withDefaults`, `defineSlots` replacing every render prop by a slot of the same name minus `render` (`item`, `empty`, `trigger`, `badge`, `header`, `tab`, `loading`, `error`, `footer`; `REF/vue/src/NotificationCenter.vue:96-115`), `defineModel('open')` for the panel (`:117-118`) and `defineModel('selected')` for the selection bar (`REF/vue/src/SelectionBar.vue:43`), `defineEmits` for `itemClick` and `action` with a cancellable `MouseEvent` (`NotificationCenter.vue:120-125`).
- **Composables return one `ComputedRef` per field plus plain action functions** (`REF/vue/src/useNotifications.ts:8-60`): `shallowRef(store.getServerSnapshot())`, subscribe in `onMounted`, unsubscribe in `onBeforeUnmount`. So the first render on the client always equals the server's, and the live state arrives right after mount. `useToasts` takes a `MaybeRefOrGetter` name and attaches in a `watch` (`REF/vue/src/useToasts.ts:28-60`).
- **Teleport** for the Toaster into a host element (`REF/vue/src/Toaster.vue:171`); **`data-allow-mismatch`** on the item's times (`REF/vue/src/NotificationItem.vue:172,176`) where React uses `suppressHydrationWarning`.
- **Tooltip** uses the slot plus `focusin`/`focusout` on the wrapper (`REF/vue/src/Tooltip.vue:34-43`); React uses `cloneElement` and React's bubbling `onFocus`/`onBlur`.
- **Parity guards:** `REF/scripts/check-package-surface.mjs` fails unless both manifests have the same version (`:101`), the same dependency ranges, matching Inertia peer ranges, byte-identical `theme.css`, `shadcn.css` (`:122`) and `classes.ts` (`:130`), and the same exported names apart from an allowlist of React prop types (`:134-165`). `REF/js/hydration.test.ts` and `REF/js/notificationCenterSlots.test.ts` render the React and the Vue component in the same test file and assert the same server markup (e.g. `:49,66,100,114,155`).
- **One demo app, two frontends:** the Laravel demo builds a Vue and a React bundle and picks one with `APP_STACK` (`REF/demo-app/config/demo.php:4`, `REF/demo-app/app/Providers/AppServiceProvider.php:73-80`); every page exists twice (`Home.vue`/`Home.tsx`, 11 pairs); the same Pest browser suite runs once per stack (`REF/demo-app/composer.json:45-46`, `REF/.github/workflows/browser-tests.yml:57`).

What we take: same component names, slots named after the render props, `v-model:open` and `v-model:selected`, emits for the cancellable clicks, `data-allow-mismatch`, `focusin`/`focusout`, an export-parity check and tests that render both frameworks. What we do differently, and why: one package with a `./vue` subpath (our package is one package with `./react` today); render functions instead of SFCs (our build and test runner, §3.6); class names in one shared file instead of two compared copies; behaviour pushed into the core first (the reference duplicates more per framework because its `js/` exposes less, e.g. its Vue `NotificationCenter.vue` is 461 lines against React's 518).

---

## 3. What Vue 3 and `@inertiajs/vue3` need

### 3.1 Provider: provide/inject

React's three contexts become three injection keys (`InjectionKey<InboxSnapshot | null>`, labels, the list's view initial). Two shapes are possible for the app developer:

- **A component** `NotificationsProvider` with the same props, wrapping `App` in the Inertia `setup` of both entries: `createSSRApp({ render: () => h(NotificationsProvider, { page: props.initialPage, labels, locale }, () => h(App, props)) })`. Reactive props: a language switch re-renders the labels, as the React provider does.
- **A plugin** `app.use(notifications, { page, labels: () => …, locale: () => … })` that `app.provide`s the same keys. Shorter, but `labels`/`locale` must be getters or refs to stay reactive.

Either way the run-once browser step (`inbox.hydrate(prop, { rendered: true })` when the store is not ready, `R/notifications_provider.tsx:219-224`) runs in the provider's `setup` in the browser only.

### 3.2 Composables versus hooks: the `useSyncExternalStore` equivalent

Every store already has `subscribe`, `getSnapshot`, `getServerSnapshot` (`C/store.ts`, 36 lines). The Vue equivalent is one internal helper:

```ts
function useExternalStore<T>(store: ExternalStore<T>, first: () => T): Readonly<ShallowRef<T>>
// state = shallowRef(first()); onMounted: subscribe, then state.value = store.getSnapshot();
// onBeforeUnmount: unsubscribe. Nothing runs on the server.
```

- **Hydration:** React distinguishes hydration from a later client mount (`R/use_notifications.ts:174`). Vue has no public signal (from memory). The reference sidesteps it: every component starts from the server snapshot and switches on mount. We need the signal for `view.prime(initial, { hydrating })` (keep the server's rows without a request only on the hydration, `R/use_notifications.ts:178`). Proposal: the Vue provider provides a `firstRender` flag, true during the app's first render (its `setup` until its `onMounted`); a component set up while it is true starts from the provider's snapshot and primes with `hydrating: true`; any later component starts from the live snapshot. For an SSR app this is exactly the hydration; for a client-only app it is its first render, whose rows came with the same page, so keeping them is right. Without a provider, the store's server snapshot until mounted (the reference's rule).
- **View lifetimes:** a view is released when its last subscriber leaves (`C/inbox_store.ts:4057-4070`), counted by `store.subscribe`. Subscribing in `onMounted` and unsubscribing in `onBeforeUnmount` keeps the React semantics (React subscribes after commit too).
- **What a composable returns:** (a) one `Readonly<Ref>` per field plus plain functions (the reference; destructurable, `counts.value.unread` in script, auto-unwrapped in templates only at top level); (b) one `shallowReadonly(reactive)` object (`inbox.counts.unread`, but destructuring loses reactivity); (c) one `Ref<State>` (`state.value.counts`). This changes what the app developer writes (§6, D5).

### 3.3 SSR and hydration with Inertia Vue

- Entries: `createInertiaApp({ setup({ App, props, plugin }) { createSSRApp(...).use(plugin) } })` in the browser and the SSR entry (the reference's client entry uses `createApp`, `REF/demo-app/resources/js/app.ts:41-47`).
- What must match: the bell's count and name, the tabs and chips with the current one, the list page's first page, the times (React's `suppressHydrationWarning` + `key` swap on the snooze line and time, `R/notification_item.tsx`, `R/inbox_list.tsx`; Vue: `data-allow-mismatch="text"` on those elements, then a re-render after mount), Popover API support (read only after mount; React reads it through `useSyncExternalStore` with a server value `true`, `R/notification_center.tsx:240`).
- Ids: `useId()` (Vue 3.5) for the panel, title, tabs; a Vue SSR app gets stable ids as long as both entries render the same tree.
- Testing it: `renderToString` from `vue/server-renderer`, then `createSSRApp(...).mount(container)` over the server's HTML with `console.warn` captured. Whether the warning appears under our runner is in the "from memory" list; the first Vue task checks it with a fixture built to mismatch.

### 3.4 Teleport, popover, transitions, events

- **Teleport:** React portals the panel into a `div` created once and placed by the controller, which moves it into an open modal dialog (`R/notification_center.tsx:241-247,332-346,617`), and the Toaster's host likewise (`R/toaster.tsx:266-270,318-326`). Vue: `h(Teleport, { to: host }, …)` with the same element, rendered only after mount (never on the server; Vue's SSR would otherwise put it in `ssrContext.teleports`). That a Teleport target can be a detached element the controller later moves is from memory: the browser task checks the panel and the toasts inside a `<dialog>` opened with `showModal()`.
- **Popover attributes:** React's `popoverTarget` (`R/notification_center.tsx:465`) is a DOM property name; in a Vue render function use the attribute `popovertarget` (and `popover: 'auto'|'manual'`).
- **Transitions:** none in React; enter/exit, stacking, swipe and progress are the Toaster controller's, which reads `data-state` the component renders (`R/toaster.tsx:474`). Vue's `<Transition>` is not needed.
- **Events that differ** (React synthetic → Vue native, in render functions):
  - `onFocus`/`onBlur` on a wrapper bubble in React (they are `focusin`/`focusout`): `R/tooltip.tsx:79-80`, `R/notification_item.tsx` (`onItemBlur` with `relatedTarget`), `R/notification_hours_editor.tsx` (`onBlur={leaveDay(...)}`). In Vue: `onFocusin`/`onFocusout`.
  - `onAuxClick` (`R/parts.tsx:147`, `R/notification_item.tsx`) → `onAuxclick`.
  - `onChange` on a checkbox (React fires on every toggle) → native `change` (same for checkboxes; for text/time inputs React's `onChange` is native `input`: the hours editor's time fields need `onInput`).
  - `event.nativeEvent` (React) → the event itself.
  - `onMouseDown` with `preventDefault` (`R/notification_item.tsx`) → `onMousedown`.
- **`v-model`:** `NotificationCenter` `open` + `onOpenChange` → `v-model:open` (prop `open`, emit `update:open`); `SelectionBar` `selected` + `onChange` → `v-model:selected`. A one-way `:open` still works.
- **Slots for render props:** each `renderX(props)` becomes a scoped slot `x` with the same props object (§2); `components` (Toaster, per type) stays a prop of components; `children` of `Tooltip` becomes the default slot (Vue cannot `cloneElement`: the tooltip sets `aria-describedby`/`title` on the slotted element after mount, as the reference avoids by requiring the control's name to hold the text).
- **Memo:** `memo`, `useShallowStable`, `useEventHandler` exist for React's re-render model (`R/inbox_list.tsx:150-190`, `R/item_group.tsx:77`, `R/notification_item.tsx:202`). Vue re-renders a child only when a prop changed (shallowly); none of these are ported.

### 3.5 TypeScript for the components

With `defineComponent({ props, emits, slots: Object as SlotsType<…>, setup })` and a render function, `tsc` emits the component's type (`DefineComponent<…>`) into the `.d.ts`; `vue-tsc`/Volar in the app checks props, emits and slot props from it. Props must be declared at runtime (`{ type: Object as PropType<InboxItem>, required: true }`), which is the main verbosity cost of render functions.

### 3.6 Build and ship: SFCs or render functions

Today: `pnpm compile` = `tsdown` (JS, one entry per public subpath, `OURS/tsdown.config.ts:7-28`) + `tsc -p tsconfig.build.json --emitDeclarationOnly` (declarations). `tsconfig.json` sets `"jsx": "react-jsx"` for the whole repo (`OURS/tsconfig.json:6`). Tests run TypeScript through SWC (`@poppinss/ts-exec`, configured from the tsconfig's `jsx`). `tests/build.spec.ts` builds with tsdown in the suite and checks the React entry's surface, its Tailwind classes under `build/src/client` and that it keeps React external (`OURS/tests/build.spec.ts:345-410`), and emits declarations with `tsc` (`:419-460`).

| | SFCs (`.vue`) | `defineComponent` + `h()` in `.ts` | Vue TSX in `.tsx` |
|---|---|---|---|
| tsdown | add `unplugin-vue` | nothing | per-file `@jsxImportSource vue`, or a separate entry config |
| Declarations | `vue-tsc` instead of `tsc` for the whole build (or a second pass) | `tsc` as today | `tsc`, with `jsxImportSource` per file |
| Tests under Japa/SWC | no loader exists: tests import built output or need a custom loader | as today | SWC honors the pragma (from memory); Vue JSX has no `v-model`/slot sugar |
| `tests/types` and README mirrors | `.vue` examples cannot be mirrored by `readme_mirrors.spec.ts` (it matches only ` ```ts`/` ```tsx` blocks, `OURS/tests/readme_mirrors.spec.ts:24`) | mirrors as today | as today |
| Look of the source | templates, like the reference | verbose `h()` | JSX like the React files |

**Recommendation: render functions in `.ts`.** No new build tool, the same test runner, the same declaration emit, the same `@source` rule (the classes come from `U/classes.ts`, so the built Vue files hold no class literals of their own). Cost: the Vue source is less idiomatic for a contributor and runtime prop declarations are verbose; an app developer sees no difference (they import compiled components either way).

Exports and peers: add `"./vue": { types: "./build/src/client/vue/index.d.ts", default: "./build/src/client/vue/index.js" }` beside `./react` (`OURS/package.json` `exports`); tsdown entry `./src/client/vue/index.ts`; `vue` and `@inertiajs/vue3` as **optional** peer dependencies (like `react`, `react-dom`, `@inertiajs/react` today, `peerDependenciesMeta`) and as dev dependencies; `tsconfig.types.json` gets a `paths` entry for `adonis-inertia-notifications/vue`.

### 3.7 Testing Vue components in our Japa setup

The React tests use `@testing-library/react` (`render`, `act`, `fireEvent`, `cleanup`), `react-dom/server`'s `renderToString` and `react-dom/client`'s `hydrateRoot`, on happy-dom registered globally (`OURS/bin/test.ts:2,8`; imports of `OURS/tests/client/react/*.spec.tsx`). `@testing-library/dom` is already a dev dependency. The Vue equivalent needs no testing library: `createApp(Component, props).mount(div)`, `await nextTick()` after events, `renderToString` from `vue/server-renderer`, `createSSRApp(...).mount(container)` for hydration, and `@testing-library/dom` for queries and `fireEvent`. Specs live in `tests/client/vue/*.spec.ts` (picked by the existing glob, `OURS/bin/test.ts:14`).

---

## 4. The central design question: full parity in one stage, or the center first

### 4.1 Sizes

| Group | React files | Lines | Exported components / hooks |
|---|---|---|---|
| Provider, hooks, parts, store resolution | provider, `use_notifications`, `use_selection`, `use_toasts`, `parts`, `client` | 1,055 (with `R/index.ts` 361) | `NotificationsProvider`, `useNotifications`, `useSelection`, `useToasts`, `useNotificationLabels` |
| Toaster | `toaster`, `use_toasts` | 572 | `Toaster` |
| Center and its building blocks | `notification_center`, `inbox_header`, `selection_bar`, `item_group`, `notification_item`, `inbox_list`, `tooltip`, `parts`, provider, `use_notifications`, `use_selection`, `client` | 4,230 | `NotificationCenter`, `InboxHeader`, `SelectionBar`, `ItemGroup`, `NotificationItem`, `Tooltip` |
| List page | `notification_list` | 668 | `NotificationList` |
| Preferences, push, hours | `notification_preferences`, `notification_hours_editor`, `use_preferences`, `use_push` | 1,543 | `NotificationPreferences`, `PushDevices`, `NotificationHoursEditor`, `usePreferences`, `usePush` |
| Classes | `classes.ts` | 557 | types only |

Twelve components, six hooks, three functions. After the push-down of §1.3 the Vue layer should be about the reference's ratio (Vue 0.93× React) of what is left: roughly 5,500 to 6,500 lines, of which the center group is ~3,000.

### 4.2 The two shapes

- **Full parity in one stage** (the roadmap's wording, "os mesmos componentes"): everything above. ~2 weeks per the roadmap estimate, more if the push-down is counted. An app developer can move a React app's notification UI to Vue with the same names.
- **The center first** (the done criterion's wording, "usa a central"): provider, hooks, Toaster (the arrival and error toasts show through it), center with its blocks, and the list page; preferences, push devices and hours later. ~65 % of the work. A Vue app gets the bell, the page and toasts, but its settings page would use `usePreferences`/`usePush` with markup of its own until the rest lands.

Recommendation: **full parity, ordered center-first** with a cut line after the list page: if the stage runs long, the preferences group becomes a follow-up only with the author's say (§6 D1).

### 4.3 Keeping React and Vue from drifting

1. **Behaviour in the core** (§1.3): one implementation of every rule; the framework files render and wire.
2. **One class file** (`U/classes.ts`) imported by both: no copy to compare.
3. **An export-parity test:** the runtime names of `./vue` equal those of `./react` (an allowlist for framework-only names, expected empty), and a type-level file `tests/types/vue_parity.ts` imports every public type name of `./react` from `./vue` (the typecheck fails when one is missing). The reference does both with a script (§2).
4. **A shared scenario suite:** `tests/client/parity/*.spec.ts` drives both frameworks through one small driver interface (`mount(name, props)`, `act`, `renderToString`, `hydrate`, `unmount`) and asserts on the DOM with `@testing-library/dom`: same markup attributes (`data-inbox-*`, roles, names), same requests, same store effects. Each Vue task adds the scenarios of its component; the 416 React tests stay as they are.
5. **A parity checklist in the README:** the table of components with each React prop and its Vue prop, slot or emit. Documentation only: a test that compares prop names across the two type systems would cost more than it catches once items 3 and 4 exist.
6. **Stories:** the kit's Storybook is React (`apps/storybook` in the kit workspace); no shared stories. Not recommended for this stage.

---

## 5. The example Vue app

The kit is a React app (`KIT/package.json`: `@inertiajs/react`, `react`; `KIT/app/core/ui/app/notifications.tsx`); a Vue example cannot replace its pages, and a second frontend inside the kit (the reference's `APP_STACK` trick, §2) would double every kit page and go against "o kit mostra a lib em uso com o mínimo de código".

Options:
- **(a) `examples/vue` inside the library repo, tracked:** a small AdonisJS 7 + Inertia (Vue, SSR) app with SQLite, two seeded users and a dev-only "sign in as" route, Transmit with its in-memory transport, the package installed from a packed tarball of a snapshot build (the git-ignored `OURS/playground/` already does this for React: `"adonis-inertia-notifications": "file:adonis-inertia-notifications-0.0.0.tgz"`). Outside the package (`files` lists only `build`, the css and NOTICE), outside the library's tsconfig, eslint and test globs.
- **(b) A second app in the kit workspace** (`apps/vue-example`): reuses the kit's Postgres/Redis containers, but the kit's `AGENTS.md` rules, its CI and its author's review then cover an app that is not the kit's product.
- **(c) Both stacks in one example**, as the reference: the strongest parity proof, at twice the pages.

Recommendation: **(a)**. Cost: one more app to keep building (no CI here), and its dependencies (`@adonisjs/*`, `vue`, `@inertiajs/vue3`, `@vitejs/plugin-vue`) in its own lockfile.

What "uses the center" must prove in a browser (Chromium, from a snapshot build, a port other than 3333):
- SSR of a page with the bell (count, accessible name) and of `/notifications` (tabs, chips, first page), hydrated in a development build **without a Vue hydration warning**, in English and in pt-BR.
- The panel opens, holds focus, closes with Escape, follows the bell into a `<dialog>` opened with `showModal()`; without the Popover API the bell is a link.
- A notification sent by the other user arrives in real time: badge, arrival toast, "N new" while scrolled; read, archive, snooze (the times popup, keyboard), mute, select and batch; keyboard U/E/H/X/Enter.
- The list page: url follows tabs and chips, back button returns to the previous scope, infinite scroll, deep link.
- The Toaster above a modal dialog; an error toast from a failed request.
- Labels and locale change without a reload.
- Preferences, push devices and hours if their task is in.
- The kit (React) still passes its browser regression after the push-down of §1.3.

---

## 6. Open decisions

Each is phrased as what the library does for an app developer. ⚠ marks the ones that change what an app developer writes.

**D1. ⚠ Scope of the stage.** (a) Every React component and hook gets its Vue twin in Stage 8; (b) the center first (provider, hooks, Toaster, center and its blocks, list page), preferences/push/hours later. **Recommend (a), ordered so (b) lands first** and the preferences group can be cut by the author if the stage runs long. Cost of (a): ~1,500 more Vue lines and their tests; of (b): a Vue app writes its own settings page for a while.

**D2. ⚠ Where Vue ships.** (a) A subpath of the same package, `adonis-inertia-notifications/vue`, with `vue ^3.5.0` and `@inertiajs/vue3 ^3.11.0` as optional peers; (b) a separate package, as the reference. **Recommend (a)**: one version, one install, one `@source` path; the server side and both clients release together. Cost: React and Vue apps both download the other's built files (a few hundred kB unpacked, never bundled).

**D3. ⚠ How a Vue app wires the client.** (a) The same three pieces as React with Vue idioms: `initNotifications()` from `./vue` before `createInertiaApp`, a `NotificationsProvider` component around `App` in both entries (same props: `page`, `sharedProp`, `now`, `timeZone`, `labels`, `locale`), one `<Toaster>`; (b) a plugin, `app.use(notifications, { page, labels: () => …, locale: () => … })`. **Recommend (a)**: the README teaches one shape for both frameworks, props are reactive without getters. Cost: a render-function wrapper in `app.ts`/`ssr.ts`.

**D4. Authoring.** Render functions (`defineComponent` + `h()`) in `.ts`, no SFC (§3.6). **Recommend.** App developers see compiled components either way. Cost: verbose source; no `.vue` contributor ergonomics.

**D5. ⚠ What the composables return.** (a) One readonly ref per field plus plain functions, as the reference (`const { counts, items, read } = useNotifications()`; `counts.value.unread` in script, `counts.unread` in a template); (b) one shallow-readonly reactive object (`inbox.counts.unread`, not destructurable); (c) one ref of the whole state. **Recommend (a)**, the shape VueUse and the reference use. Cost: the README's custom-UI examples differ between React and Vue.

**D6. ⚠ Render props, callbacks and controlled state in Vue.** Each `renderX` becomes a scoped slot `x` with the same slot props (`#item`, `#empty`, `#loading`, `#error`, `#trigger`, `#badge`, `#header`, `#tab`, `#footer`, `#toast`, `#icon`, `#category`, `#group`, `#channel`); `onItemClick`/`onAction` become emits `item-click`/`action`, still cancellable with `event.preventDefault()`; `open` + `onOpenChange` becomes `v-model:open`; `SelectionBar`'s `selected` + `onChange` becomes `v-model:selected`; `ItemGroup`/`NotificationItem` `onSelect` becomes emit `select`; `Toaster`'s `components` stays a prop. **Recommend.** Cost: a table in the README mapping each React prop.

**D7. ⚠ Icons in a Vue app.** `icons` takes Vue components (rendered with the built-in icon's `class` and `aria-hidden`) or VNodes; `iconResolver` and the global `setIconResolver` return the same; a value a Vue layer cannot render (a React component) keeps the built-in icon, as React already does for foreign values (`R/parts.tsx:36-50`). **Recommend.** Cost: an app with both frameworks on one page (rare) needs per-component `icons`.

**D8. ⚠ SSR and hydration contract.** Same as React: inside the provider, the server renders the bell's count, the tabs and the list page's first page, and the browser hydrates the same markup; the first render of the app uses the page's prop and the server's clock, the live store right after mount; times are allowed to differ (`data-allow-mismatch`). **Recommend.** Cost: the provider's "first render" flag (§3.2) instead of a true hydration signal; a test fixture that proves a mismatch is caught.

**D9. Push-down before the port** (§1.3): a behaviour-preserving refactor of the React layer, with the React tests unchanged as its guard, before any Vue component. **Recommend.** Cost: two tasks that ship nothing new, and a kit regression in the browser.

**D10. Parity guards** (§4.3 items 2 to 4): one class file, export parity at runtime and in types, a shared scenario suite. **Recommend.** Cost: a driver layer in the tests.

**D11. ⚠ Where the example app lives, and what "done" means** (§5). **Recommend (a)**, `examples/vue` in the library repo; done = the browser proofs of §5 on that app plus the kit's regression. Cost: the kit no longer closes this stage (the roadmap's rule "cada etapa termina no starter-kit" gets an exception, written in the roadmap).

**D12. Labels and translations.** The same keys, the same `labels` props per component, the same global table (`setTranslations`) and the provider's per-render table. **Recommend.** No cost.

**D13. ⚠ Minimum Vue version: 3.5** (`useId`, `data-allow-mismatch`, `useTemplateRef`). **Recommend**, as the reference. Cost: apps on Vue 3.4 or older cannot use `./vue`.

---

## 7. Risks, and what only a browser can settle

1. **The push-down breaks React in ways the unit tests do not see** (§1.3): url sync with Inertia's own history, the tail verification on a real scroll, the snooze popup's focus in WebKit-like focus rules, StrictMode double effects. The 416 React tests are the first guard; the kit's browser suites of Stages 1 to 7 (116/116, 46/46, 36/36, 56/56 and the Stage 7 scenarios) are the second.
2. **Hydration in Vue** (§3.2, §3.3): the "first render" flag, `useId` across entries, the times. Only a real SSR page in a development build shows Vue's mismatch warnings with their details; the unit fixture proves the harness catches one.
3. **Teleport into a host the controller moves** into a modal `<dialog>` (§3.4): from memory; browser only.
4. **Native events** (§3.4): focus leaving a row, middle click on an action link, `input` versus `change` on time fields; happy-dom approximates focus and `relatedTarget`; Chromium settles them.
5. **Timers in hidden tabs** (Stage 7 D-1: Chrome quantizes sub-second timers in hidden pages to 1 s wake-ups): the minute clock, the busy delay (300 ms), the announcement spread and the toasts' timers behave the same in Vue only if they use the same core timers; a unit test with fake timers cannot see throttling. The browser task re-checks a hidden tab.
6. **Drift after the stage:** a React fix that lands without its Vue twin. The parity suite catches behaviour that the scenarios cover; markup-only changes need the export and scenario lists to grow with each fix (a rule in `CONTRIBUTING.md`).
7. **Scope:** the roadmap's 2 weeks were sized before the push-down; with it, the stage is likely at the upper end.
8. **The example app's backend** (auth, SQLite, Transmit in memory) is new code that only exists to host the center; keep it minimal and out of the package.

---

## 8. Candidate tasks, in order

0. **Core before Vue I:** facade (`toast`, `runAction`), store resolution, bound actions, provider snapshot, classes move, clock and visibility, selection model, announcer, toast type words. *Deliverable:* React tests unchanged and green; new unit tests per helper.
1. **Core before Vue II:** list key handlers, tail verifier, snooze menu, center session, list page controller. *Deliverable:* as above.
2. **Vue foundation and Toaster:** `./vue` entry, peers, build, `useExternalStore`, provider, `useNotifications`/`useToasts`/`useSelection`, parts (icon, action control, tooltip), `Toaster`, test harness with SSR and hydration, export parity, parity driver.
3. **Vue building blocks:** `NotificationItem`, `ItemGroup`, `InboxHeader`, `SelectionBar`.
4. **Vue `NotificationCenter`.**
5. **Vue `NotificationList`.**
6. **Vue preferences, push and hours.**
7. **Example app and documentation** (README Vue section with mirrors, CHANGELOG, NOTICE).
8. **Browser validation** (example app; kit regression).
9. **Roadmap and documents.**

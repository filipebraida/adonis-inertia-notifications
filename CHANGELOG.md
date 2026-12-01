# Changelog

## Unreleased

### Testing

- `adonis-inertia-notifications/testing`: `readToasts`, `assertToast` and
  `assertNoToasts` read the toasts of a response (the `X-Notifications-Toasts`
  header or an Inertia page's flash), for `@japa/api-client` responses and
  plain `{ headers, body }` objects. Malformed headers fail with a clear
  message, toasts found twice are deduplicated by `id`, and `ToastData` and
  `ActionData` are re-exported.

### Fixed

- Server toasts are counted as repeats ("×2") again: the server always sends
  a `data` object, `{}` when the app set none, and the client took that empty
  object for data and showed each repeat as a toast of its own (two identical
  `ctx.toast` calls in one request showed two toasts). Only data with a key
  keeps a toast apart now.
- A toast link with an action in progress ignores every click (modified and
  middle clicks included), and the Toaster prunes its ref callbacks in a
  layout effect instead of during render.

### Client (React)

- `<Toaster>` from `adonis-inertia-notifications/react`, adapted from
  inertiaui/notifications: stacked toasts per position, named Toasters,
  swipe to dismiss, pause on hover, focus and hidden tab, `F8` to reach the
  toasts and `Escape` to dismiss, screen reader announcements (errors
  assertive, others polite), toasts kept usable above modal dialogs, and
  the `position`, `name`, `expand`, `visibleToasts`, `progress`, `swipe`,
  `hotkey`, `aboveModals`, `offset`, `gap`, `labels`, `icons`,
  `iconResolver`, `classes`, `components`, `renderToast` and `renderIcon`
  props. The limit stays an app setting (`initNotifications({ toasts:
{ limit } })`). GET actions with a safe url render as links, so modified
  and middle clicks are left to the browser. An icon from `icons`, a
  resolver or the global resolver that is neither a React element nor a
  component falls back to the built-in icon. Styled with Tailwind v4.1 or
  newer: import `theme.css` (and optionally `shadcn.css`) and add an
  `@source` that reaches the installed package's `build/src/client`.
  Renders nothing on the server.
- `react-dom` `^19` is an optional peer dependency. The `./react` entry
  imports it (the Toaster's portal), so apps using that entry need it
  installed, hooks only included.
- `adonis-inertia-notifications/react`: `initNotifications()` (call once in the
  browser entry, before `createInertiaApp`), `useNotifications()` (counts,
  paginated list, optimistic read/unread/archive/delete/complete, bulk actions,
  `refresh`, bound `runAction`) and `useToasts()` (visible toasts, `dismiss`,
  `pause`/`resume`, bound `runAction`), plus the `toast` and `runAction` helpers
  for code outside components.
- `adonis-inertia-notifications/client`: the framework-agnostic core
  (`initNotifications`, `getNotificationsClient`, `createInertiaBindings`,
  `transmitAdapter`, `runAction`, `InboxHttpError` and their types).
  `transmitAdapter` also takes a promise or a factory for a lazily loaded
  Transmit client; a factory runs on the first subscription only, so a page
  without a channel (logged out) opens no connection.
- Counts carry `at`, the server time they were read at, and the client only
  moves forward: a page rendered before a change was stored, a prefetched
  page, a late realtime message or an out-of-order answer no longer bring
  an older number back. Nothing has to be awaited before navigating. A send
  inside a transaction reads its counts after the commit, so they are never
  stamped before what others committed meanwhile.
- While the realtime connection is down the counts are polled every 30 s
  (`fallbackPoll`; `0`, `false` or `null` turn it off), so the bell keeps
  moving through an outage, including one the browser does not recover from
  and a Transmit client that never loaded.
- The suite also runs on Postgres (`pnpm test:pg`, and in CI).
- Fixed: an action that failed could put back an item deleted elsewhere in
  the meantime.
- Only a page that came from the server carries fresh counts. Client-side
  visits (`router.replace`, `router.push`, `replaceProp`), history entries
  (back/forward) and prefetched pages reuse props rendered earlier, so they
  no longer bring back counts a confirmed change already moved; a history
  or prefetched page asks the server for the counts instead. They still
  hydrate a first page and a change of inbox (another user or tenant).
- Inertia `^3.11.0` is now required (`navigate` tells history visits apart
  from that version on).
- A lazily loaded Transmit client that fails to load (a chunk that did not
  download) is retried after 5s and 30s while something is subscribed, then
  on the next subscription; a factory that throws no longer blocks its
  channel, and a rejected promise never surfaces as an unhandled rejection.
- A `load()` waiting for the shared prop ends, without a request, on a page
  whose props do not carry it.
- A `load()` called before the first page
  is reported (a page's mount effect) waits for the shared prop instead of
  requesting an empty url.
- Realtime through `@adonisjs/transmit`: new items and changes reach every tab
  of the recipient; the tab that made a change is left out via `x-transmit-uid`.
  `realtime: false` (or no adapter) turns it off.
- Cross-tab sync over `BroadcastChannel` (`crossTab`, on by default) and
  optional counts polling (`poll`, paused while the tab is hidden; `0`/`false`/`null`/`undefined` is
  off, `NaN` or a negative value throws).
- SSR-safe: nothing touches the DOM at import time, and the hooks render the
  empty state on the server.
- `client.destroy()` detaches the client; mounted hooks keep the last state
  instead of throwing.
- Error toasts (adapted from inertiaui/notifications), opt-in:
  `InitOptions.errorToasts` is `false` by default. Use `true` for the
  defaults, or an object with a string per status to replace its text and
  `false` per status to leave it to Inertia. The README recommends
  `errorToasts: import.meta.env.PROD`. A failed request through Inertia's
  http client (visits, `useHttp`, the `http` helpers) with 403, 419, 429,
  5xx or no answer (`ERR_NETWORK` only) shows an error toast, and for a
  visit it replaces Inertia's error dialog. 422, other 4xx, Inertia error
  pages and the inbox's own requests never toast. Toasts the server sent
  with the failure replace the error toast. There is one stable id per
  text, so repeats do not stack. `InertiaBindings` gains `onHttpException`
  and `onRequestFailure`.
- **Breaking — full client toast API** (adapted from inertiaui/notifications):
  - `toast(title, opts?)` is callable (type `info`), with `default`, `info`,
    `success`, `warning`, `error`, `loading`, `update`, `dismiss(id?, reason?)`,
    `promise` (returns `{ id, unwrap }`; a function that throws counts as a
    rejection), `track(msgs, visit?)` (Inertia visit options with the
    callbacks filled in, with the upload progress on the loading toast:
    `router.post(url, data, toast.track({ loading: 'Saving…' }))`), `fromHeaders`,
    `pause`/`resume(id?, reason?)`, `timer(id)` and `runToastAction(id, index)`.
    `show` now takes `(title, opts)` instead of a `ToastData`-like object.
  - Options: every `ToastData` field, `action` shorthand, `politeness`,
    `onClose(reason)`, `onRemove()`; browser actions may have an `onClick`
    (a returned promise keeps the action pending).
  - The store's state is `{ toasts: VisibleToast[], queued }`. Toasts carry
    `count`, `revision`, `politeness`, `pendingAction` and `state`
    (`visible`/`closing`); a dismissed toast stays as `closing` for
    `removeDelay` (200 ms) before it leaves.
  - Default duration by length (5 to 12 s; warnings at least 8 s); errors,
    loading toasts and toasts with an action without `altText` stay open.
  - Beyond the limit toasts are queued by priority (error > warning > with
    actions > rest) instead of dropping the oldest; `overflow: 'drop-oldest'`
    or `'hide'` change that. Identical toasts are counted ("×2").
  - `InitOptions.toasts` (`limit`, `overflow`, `defaultDuration`,
    `persistentErrors`, `durationScale`, `autoDismiss`, `removeDelay`,
    `dedupe`); `maxToasts` stays as an alias of `toasts.limit`.
  - `useToasts()` also returns `state`, `update`, `promise`, `track`, `timer`,
    `runToastAction` and the typed helpers.
  - `runAction` honours `preserveScroll`, `preserveState` and `only`. Unset
    (`null`), a POST/PUT/PATCH/DELETE action keeps state and scroll when it
    lands on the current page; GET visits start fresh. Another method than
    GET is always an Inertia visit, even with `external`/`newTab`. An action
    with an `event` and a url now dispatches the event and still runs.
  - Client toasts vet `image` with the same rule as the server, and every
    action field gets its default (hand-made header payloads may omit them);
    an action with nothing to run is dropped.
  - `client.destroy()` removes the toasts at once and leaves no timer behind;
    a promise or visit that settles afterwards, or a later `show()`, does
    nothing.
  - A `defaultDuration` function that returns `undefined`, NaN, a negative or
    an infinite number falls back to the built-in rule; `null` is persistent.
  - A non-string title is coerced (`String(title)`, or the `title` of an
    object) with one warning, instead of being stored as is.
  - **Breaking (wire):** `ToastData` gains `explicitId`, `true` only when the
    app set the id (`.id()` on the server, `id` in the browser). Server toasts
    without one are counted like browser toasts ("×2", actions included when
    they match); the same delivery arriving in the flash and the header still
    shows once, and a dismissed toast does not come back when its delivery
    id arrives again. A payload without the flag counts as explicit.
  - A plain toast is never counted into an open toast with an explicit id:
    the id's owner may replace or dismiss it, which would take the repeat
    along with it.

### Server

- **Breaking (wire):** toasts carry `icon`, `image`, `progress` (0..1,
  clamped), `dismissible` (default `true`), `position`, `toaster` and `data`,
  always present in the JSON. `duration` is left out unless the toast set one
  (`.duration()`, `.persistent()`), so the client picks its default; `null`
  still means persistent. `ToastType` adds `default` and `loading` and accepts
  the app's own types (`Toast.make(title, 'deployment')`).
- `Toast.default()`, `Toast.loading()` (persistent by default) and the same on
  `ctx.toast`; `.icon()`, `.image()`, `.progress()`, `.dismissible()`,
  `.position()`, `.toaster()`, `.with(data)`; `Toast.configureUsing(fn)` for
  defaults applied to every new toast (process-wide, `null` removes it).
- Toast titles and descriptions are translated like inbox items (a
  translation key, or literal text with `{placeholders}`), with `ctx.i18n`
  when the toast is delivered: `.values({ ... })` for the title,
  `.description(text, values)`. `.duration()` ignores negative, NaN and
  infinite values.
- Toast `image` keeps only rooted paths and `http(s)` urls, on the server and
  again in the client; anything else (`data:`, `javascript:`, `//host`)
  becomes `null`.
- **Breaking (wire):** every action (toast or inbox) carries
  `preserveScroll`, `preserveState`, `only`, `keepOpen`, `altText` and
  `result`, set with the `ToastAction` methods of the same names. The two
  preserve flags are `null` when unset, so the client can apply its default
  for the method, and `false` only when set so. Stored actions written before
  get the defaults (`null` / `false`) when read.
- Action texts (label, `altText`, `result`) take placeholder values
  (`ToastAction.make(label, values)`, `.altText(text, values)`,
  `.result(text, values)`) and are translated like titles: a toast's when it
  is delivered, an inbox item's when it is read. Inbox actions are stored
  untranslated with a `values` field that never reaches the client; actions
  stored before it are read as literals.
- Transmit broadcaster set up by the provider when `@adonisjs/transmit` is
  installed, with automatic channel authorization (a user only subscribes to
  their own channel, in their own tenant).
- **Breaking:** the inbox routes are named `inbox.*` by default (they were
  `notifications.*`), which leaves `notifications.*` to the app's own pages.
  `router.notifications({ as })` names them otherwise. The shared prop's `url`
  is read from the registered list route itself, not looked up by name.
- `InboxMessage.toRoute(name, params?, { qs }?)` and `ToastAction.toRoute(...)`
  take a route name instead of a ready link; it is resolved when the message
  is built and stored as a url, in commands and workers too (the routes are
  committed on demand there).
- The published migration uses `jsonb` columns (json or text on databases
  without it).
- `shareInbox()` and `flashToasts()` type their key (`inbox`, `notifications`),
  so the page props know it; with a custom `sharedProp` or `flashKey`, pass the
  key as a type argument (`shareInbox<'myInbox'>(ctx)`).
- `shareInbox()` runs its queries one after another, so a page rendered
  inside a transaction (an app's test suite) never sends a query while
  another runs on the same client (a pg warning today, an error in pg@9).

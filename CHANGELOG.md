# Changelog

## 0.13.2

_January 1, 2027_

### Fixed

- The app opens in a browser that blocks the site's cookies and data. Before,
  the page froze with `sound` or `desktopNotifications` on, and stayed blank in
  Firefox or in a sandboxed iframe. There, every visible tab alerts, as without
  Web Locks, and tabs do not relay changes to each other.

## 0.13.1

_December 30, 2026_

### Fixed

- `transmitRealtime()` closes its event stream once no channel is subscribed,
  such as after a logout or on the login page of an expired session, and the
  next subscription opens another. Before, the stream kept reconnecting there,
  and each refused attempt could replace the page the login returns to, or
  write the old session cookie over the new one. A client passed to
  `transmitAdapter` stays yours to close.

## 0.13.0

_December 29, 2026_

### Added

- `--toast-offset-top`, a CSS variable for the gap above the top toasts, so
  they show below a fixed header. The other edges and the width stay as they
  are, and without it nothing changes. See
  [Keep the top toasts below a fixed header](docs/interface/toaster.md#keep-the-top-toasts-below-a-fixed-header).

### Changed

- Raised the minimum version of `@inertiaui/vanilla` from 1.9.1 to 1.16.0.
  It is installed automatically as a runtime dependency.

## 0.12.0

_December 27, 2026_

### Added

- The npm package ships its documentation (`docs/`) and a skill for coding
  agents, both of the version you installed. One line in your `AGENTS.md` or
  `CLAUDE.md` points an agent to them: see
  [For coding agents](docs/start/coding-agents.md).

### Documentation

- The site has an `llms.txt`, and every page as Markdown.
- The README is shorter: the pages it listed are on the site.

## 0.11.0

_December 27, 2026_

### Added

- `claimRequestFailure(error)`, called in `onNetworkError`, tells
  `errorToasts` that the app shows that failure itself, such as a form with
  an inline notice. Only that failure loses its toast: others still show
  theirs, and an open toast stays. See
  [Show a failure in the form instead](docs/interface/error-toasts.md#show-a-failure-in-the-form-instead).

### Changed

- An error toast opens one task after the request failed, once the callbacks
  of the request have run, instead of right before them.

## 0.10.0

_December 14, 2026_

### Breaking

- `allParts()` leaves out `inbox()` and `preferences()`, which
  the components start when they need them, so a first screen built on
  `allParts()` no longer carries the lists. Code that reads `client.inbox` or
  `client.preferences` outside the components adds the part next to
  `allParts()`. See [0.9 → 0.10](docs/operate/upgrading.md#09--010).

## 0.9.0

_December 13, 2026_

### Deprecated

- From 0.10, `allParts()` leaves out `inbox()` and
  `preferences()`. Reading `client.inbox` or `client.preferences` outside the
  components, with `allParts()` alone, warns once.

### Changed

- The components and hooks of the lists and of the preferences start their
  part when the client lacks it, instead of throwing: `<NotificationList>`,
  `useNotifications`, the center's panel, `<NotificationPreferences>` and
  `usePreferences`. A page with them needs no `inbox()` or `preferences()`
  in `parts`, only `counts()` and `item()`.
- `<NotificationCenter>` fetches its panel on first use: when the user points
  at the bell, focuses it or clicks it. A click before the panel is there
  opens it once it is, and a failed fetch is tried again on the next click.
  The first screen with toasts, realtime and the center's bell is about half
  of what it was. The `Load the panel later` recipe is gone: render
  `<NotificationCenter>` as it is.
- The package is built one file per module, so a bundler splits off the
  parts loaded on demand.
- `npm run size` reports what the first screen downloads; the chunks fetched
  on demand show apart.

## 0.8.1

_December 13, 2026_

### Changed

- `transmitRealtime()` loads `@adonisjs/transmit-client` in a chunk of its
  own, on the first subscription, instead of with the first screen.

### Fixed

- `transmitRealtime()` works over plain http on a LAN address, such as a
  phone on the dev server. Transmit's client id needs `crypto.randomUUID`,
  which browsers only have on https or localhost, so realtime failed there.

### Documentation

- [Your own Transmit client](docs/delivery/realtime.md#your-own-transmit-client):
  each `transmitRealtime()` opens its own connection, so an app with a
  Transmit client of its own passes it to `transmitAdapter` instead.

## 0.8.0

_December 13, 2026_

### Added

- Every built-in text in Brazilian Portuguese:
  `import { ptBR } from 'adonis-inertia-notifications/translations/pt-BR'`,
  then `setTranslations(ptBR, { locale: 'pt-BR' })` or the provider's
  `labels`. See [Portuguese (Brazil)](docs/interface/texts.md#portuguese-brazil),
  and the same page for i18next.
- `transmitRealtime()`, from `adonis-inertia-notifications/client/transmit`,
  is the realtime adapter with a Transmit client of its own, created in the
  browser with the options that keep realtime through an outage and a
  deploy. A setup is now `allParts({ realtime: transmitRealtime() })`, with
  no `new Transmit(...)`. Transmit's options go over its defaults.
  `transmitAdapter(transmit)` stays, for an app with a client of its own.
- The server renders the times and day headings in the browser's time zone,
  with nothing for the app to write. The `counts` part writes the zone to an
  `inbox_tz` cookie, `shareInbox` sends it back as the prop's `timeZone`,
  and the provider uses it when not given a `timeZone`. An app that did this
  by hand can drop its cookie, its shared prop and the provider's
  `timeZone`. See
  [The time zone of the server render](docs/start/app-setup.md#the-time-zone-of-the-server-render).

### Documentation

- [Restarts and outages](docs/operate/production.md#restarts-and-outages) says what
  to do when the event stream itself needs a login.
- [Versioning](docs/operate/upgrading.md#versioning): from 0.8 on, an API is
  deprecated for at least one minor before it is removed or changed.

## 0.7.1

_December 10, 2026_

### Added

- `reconnectingEventSource()` (`./client/realtime`, `./client`, `./react`,
  `./vue`), passed to Transmit as `eventSourceFactory`, opens the event
  stream again after an HTTP error. A proxy's 502 or 503 during a deploy
  made the browser close it for good, and arrivals stopped until a reload.
  The setups in the docs use it. See
  [Restarts and outages](docs/operate/production.md#restarts-and-outages).

### Fixed

- A locale written with an underscore (`pt_BR`) is read as `pt-BR` in
  plurals, dates, times and numbers. It fell back to the browser's locale,
  so 0 took English's "other" form instead of Portuguese's "one", and the
  weekday names of the notification hours threw.

## 0.7.0

_December 10, 2026_

### Added

- Plural forms in the translations, for a JSON table:
  `{ "one": "{count} item", "other": "{count} items" }`, picked by the
  language's plural rules. See [Plurals](docs/interface/texts.md#plurals).
- The React components take `className`, `style`, other HTML attributes,
  event handlers and `ref`, on the same element as a Vue component's
  fallthrough attributes. The component's own attributes keep their values,
  and both handlers run, yours first. See
  [React props and Vue slots and events](docs/interface/components.md#react-props-and-vue-slots-and-events).

### Fixed

- "Yesterday" in a notification's time is the day before today in the
  user's time zone, as in the day headings. It was any time 24 to 36 hours
  ago, so 25 hours before 00:30 read "yesterday" for a day before that.

### Documentation

- Every setup in the docs creates the Transmit client with
  `maxReconnectAttempts: Number.POSITIVE_INFINITY`: its default stops after
  about 15 s, and realtime stayed off until a reload.

## 0.6.1

_December 9, 2026_

### Added

- `openPanel(counts)` (`./client`, `./client/arrival-toasts`, `./react`,
  `./vue`) lets a panel of your own hold the arrival toasts while it is open,
  as `<NotificationCenter>` does. See
  [Hold arrival toasts while your panel is open](docs/interface/arrivals.md#hold-arrival-toasts-while-your-panel-is-open).

### Documentation

- [Load the panel later](docs/interface/bell.md#load-the-panel-later): a bell
  that loads the center, and starts the `inbox` part, on the first click.

## 0.6.0

_December 9, 2026_

### Breaking

- `initNotifications()` takes the parts it starts:
  `toasts`, `counts`, `item`, `realtime`, `arrivalToasts`, `crossTab`,
  `announcements`, `inbox`, `preferences`, `push` and `alerts`, each from
  `adonis-inertia-notifications/client/<part>`. Without `parts` it throws.
  `initNotifications({ parts: allParts() })` keeps the 0.5 behaviour, and
  `allParts()` takes the old options. See [Upgrading](docs/operate/upgrading.md#05--06).
- `initNotifications(opts)` from `/react` and `/vue` requires
  its options, with `parts`.
- The client's `toast`, `counts`, `item`, `inbox`,
  `preferences` and `push` are optional in `NotificationsClient`: each is
  there only with its part. Under `strict`, write `client.inbox!` or check it
  first.
- The options of `initNotifications()` moved to their parts
  (`realtime(adapter, { poll, fallbackPoll })`,
  `counts({ sharedProp, requestTimeout })`, `toasts({ limit, errorToasts })`,
  `arrivalToasts({ mode })`, `alerts(options)`). The `maxToasts` alias is
  gone: use `toasts({ limit })`.
- Cross-tab relaying is the `crossTab()` part: a list of parts
  without it leaves each tab on its own.
- `tailwind-merge` is an optional peer dependency, no longer
  bundled. Apps that render the components install it.
- Each part registers its default texts when it starts, and
  each component when it first renders. `trans()` of a key whose part has not
  started returns the key, in the browser and in a server render without a
  client. `setTranslations()` texts still win, and `DEFAULT_TRANSLATIONS`
  still lists every key.

### Added

- `client.use(part)` starts a part after init, `client.has(name)` tells
  whether one runs, and `client.configure()` warns once for an option whose
  part does not run.
- `useCounts()` (React and Vue) reads the counts alone, for a bell without
  the center.
- Smaller entries for the components: `./react/toaster`, `./react/counts`,
  `./react/inbox` and `./react/preferences`, and the same under `./vue/`.
  `./react`, `./vue` and `./client` still export everything.

### Changed

- A part whose needs are not listed throws at init, naming what to add and
  its entry. A component whose part does not run throws in the browser,
  naming the part; on the server it renders without a client, as before.
  `toast()` without the `toasts` part warns once and does nothing.
- An app that shows only toasts no longer downloads the inbox, the
  preferences or push: each part is imported on its own.

## 0.5.0

_December 9, 2026_

### Breaking

- React: `onItemClick` and `onAction` take the click first,
  as the Vue events do: `onItemClick(event, item)` and
  `onAction(event, item, index)`.

### Changed

- The provider's `timeZone` groups the day headings on the server and while
  hydrating, then the browser's zone takes over, as it already did for the
  items' times. A list's own `timeZone` still wins.

### Fixed

- A subscription the server refuses or fails, at first or when it is sent
  again after a reconnect, now counts as realtime down: the counts are
  polled, and it is retried after 5 s, 30 s, then every minute. After a
  reconnect, the Transmit adapter deletes and creates each subscription
  again, since Transmit's own re-subscription does not tell when it fails.

## 0.4.0

_December 8, 2026_

### Changed

- An inbox request answered 401 signs the inbox out (`signedOut`), as a
  `null` prop does: no error toast, polling and realtime stop, and the next
  page with the prop brings it back.
- The list and the panel are one tab stop: only the focused item (the first
  by default) and its controls are in the tab order. J/K, the arrows or a
  click move it.

### Fixed

- After a reconnect, the inbox refreshes once its channels are subscribed
  again, so a message sent in between is no longer missed.

## 0.3.2

_December 7, 2026_

### Changed

- `tailwindcss` ^4.1 is declared as an optional peer dependency.

### Fixed

- A relative time never rounds up to a whole next unit: "1 hour ago", not
  "60 minutes ago".
- A locale `Intl` rejects (such as `pt_BR`) no longer throws in the bell's
  badge: the default locale is used.
- The toaster's shortcut ignores a press with a modifier it does not name,
  so AltGr (Ctrl+Alt on Windows) no longer triggers an Alt shortcut.

## 0.3.1

_December 7, 2026_

### Changed

- The migrations follow AdonisJS's naming: `create_inbox_preferences_table`,
  `create_inbox_push_subscriptions_table`, `create_inbox_digest_items_table`
  and `create_inbox_announcements_table`.
- `configure` publishes the five create migrations and nothing else: the
  alter migration and the checks for the migrations of earlier releases are
  gone.

## 0.3.0

_December 7, 2026_

### Changed

- `configure` publishes one migration per feature instead of one with every
  table: the inbox and its mutes, preferences, push, digests, announcements.
  Each is written for the database of `config/database.ts`: only MySQL gets
  the collation code. Apps that ran the single migration of 0.1.0 or 0.2.0
  get nothing new. See [Database tables](docs/reference/database.md).
- Shorter JSDoc and comments across the package.

## 0.2.0

_December 6, 2026_

### Added

- `node ace inbox:send [notification] [user]` sends one of the app's
  notifications to a user, through every channel, with the params of its
  class's `static sample(to)`, and prints each channel's result. The user
  comes from the new `findNotifiable` option. See
  [Try a notification out](docs/sending/messages.md#try-a-notification-out).

## 0.1.0

_December 5, 2026_

First release: in-app notifications for AdonisJS 7 apps with Inertia, in
React and Vue 3. See the [README](README.md) for what it does and
[Getting started](docs/start/getting-started.md) to install it.

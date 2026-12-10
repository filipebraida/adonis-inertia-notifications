# Getting started

This page takes you from an empty AdonisJS app to a bell that shows your
first notification. Follow the steps in order. Each step shows the React code
and then the Vue code where the two differ.

You need an AdonisJS 7 app with Inertia, Lucid, the session and
[Facteur](https://facteur.julr.dev) already set up, and a logged-in user.

## Requirements

Required:

- Node.js 24 or newer
- `@adonisjs/core` ^7, `@adonisjs/lucid` ^22, `@adonisjs/session` ^8
- `@adonisjs/inertia` ^5 (the Inertia 3 client)
- `@facteurjs/adonisjs` ^2.1 and `@facteurjs/core` ^2.3, configured
  (`node ace add @facteurjs/adonisjs`)
- `@vinejs/vine` ^4
- A database: PostgreSQL, MySQL 8.0.17 or newer, or SQLite

For the client, one of:

| Client | Packages |
| --- | --- |
| React | `react` ^19, `react-dom` ^19 and `@inertiajs/react` ^3.11 |
| Vue | `vue` ^3.5 and `@inertiajs/vue3` ^3.11 |

These are optional peer dependencies: the server side does not need them.
The ready-made components also need `tailwind-merge` (`npm i tailwind-merge`),
which most Tailwind and shadcn apps already have.
`react-dom` must be installed even if you use only the React hooks, because
the `adonis-inertia-notifications/react` entry imports it for the Toaster's
portal. Every React DOM app already has it. The Vue client needs no build
plugin besides the one your app already has for its own `.vue` files: its
components are render functions shipped as plain JavaScript, with no `.vue`
files.

Optional, for one feature each:

| Feature | What it needs |
| --- | --- |
| The `<Toaster>` and the other components | Tailwind CSS ^4.1 and `tailwind-merge` ^3.7. Your app's Tailwind generates their classes. |
| Translated titles | `@adonisjs/i18n` ^3 |
| [Realtime](./realtime.md) | `@adonisjs/transmit` ^3 and `@adonisjs/transmit-client` ^1.1 |
| The per-category `throttle` ([item lifecycle](./item-lifecycle.md)) | `@adonisjs/limiter` ^3.1 |
| [Digests and notification hours](./digests-and-hours.md) | `luxon` ^3 (an app with Lucid usually has it), and a scheduler that runs `node ace inbox:digests:send` every minute |
| [Web push](./web-push.md) | Nothing to install. HTTPS in production (browsers offer push only on HTTPS and `localhost`), and outgoing HTTPS from the server to the browsers' push services. |

## Install and configure

```sh
node ace add adonis-inertia-notifications
```

`add` installs the package and runs its `configure` hook. The hook:

- publishes `config/inbox.ts` and the migrations, one per feature, written
  for your database (see [Database tables](./reference.md#database-tables));
- registers the provider and the commands in `adonisrc.ts`;
- adds the toast middleware to the **router** stack in `start/kernel.ts`;
- prints the wiring steps of [Set up the server](#set-up-the-server).

The files it changes follow the defaults of the AdonisJS codemods, not your
project style: run your formatter on them.

`configure` imports `config/database.ts` to find your migrations folder, so
run it where the app starts (with its `.env`). If that import fails,
`configure` stops and writes nothing. See
[Where the migration goes](#where-the-migration-goes).

To install by hand, or to install a local tarball (`node ace add` expects a
package name):

```sh
npm i adonis-inertia-notifications   # or: npm i ./adonis-inertia-notifications-x.y.z.tgz
node ace configure adonis-inertia-notifications
```

Then run the migrations:

```sh
node ace migration:run
```

They create these tables, with their default names:
`inbox_notifications`, `inbox_mutes`, `inbox_preferences`,
`inbox_push_subscriptions`, `inbox_digest_items`, `inbox_announcements` and
`inbox_announcement_states`. To use other names, set `table`, `mutesTable`,
`preferencesTable`, `pushTable`, `digestTable`, `announcementsTable` or
`announcementStatesTable` in `config/inbox.ts`, and edit the published
migrations to match **before** you run them.

On MySQL, read [MySQL](#mysql) before you run them.

## Set up the server

Six steps. The first four are the ones `configure` prints.

### 1. Add the channel to Facteur

```ts
// config/notifications.ts
import { inboxChannel } from 'adonis-inertia-notifications'

const config = defineConfig({
  // ...
  channels: {
    inbox: inboxChannel(),
    // mail: channels.mail(), ...
  },
})
```

### 2. Make your User model a recipient

```ts
// app/models/user.ts
import { compose } from '@adonisjs/core/helpers'
import { withInbox } from 'adonis-inertia-notifications'

export default class User extends compose(BaseModel, withAuthFinder(hash), withInbox()) {
  notificationTargets() {
    return { inbox: { notifiableId: String(this.id) } }
  }
}
```

> Facteur **silently skips** the `inbox` channel for a recipient whose
> `notificationTargets()` has no `inbox` entry. If nothing is stored, check
> this first.

### 3. Register the routes

```ts
// start/routes.ts
import router from '@adonisjs/core/services/router'
import { middleware } from '#start/kernel'

router.notifications({ middleware: [middleware.auth()] })
```

These are the JSON routes the bell and the list call. The
[reference](./reference.md#routes) lists them.

### 4. Share the inbox and the toasts

```ts
// app/middleware/inertia_middleware.ts
import { shareInbox, flashToasts } from 'adonis-inertia-notifications'

export default class InertiaMiddleware extends BaseInertiaMiddleware {
  share(ctx: HttpContext) {
    return {
      // ...
      ...shareInbox(ctx),
    }
  }

  flash(ctx: HttpContext) {
    return { ...flashToasts(ctx) }
  }
}
```

`shareInbox` is safe on pages rendered before auth runs (a 404, for example):
the prop is `null` when nobody is logged in.

### 5. Keep the toast middleware after the session middleware

`configure` adds `adonis-inertia-notifications/toast_middleware` at the end of
the `router.use([...])` stack, after `@adonisjs/session/session_middleware`.
Keep it there. A toast that rides a redirect is written to the session flash,
and the flash is only committed when the toast middleware runs inside the
session middleware.

### 6. Create a notification

```sh
node ace make:inbox-notification InvoicePaid
```

This creates `app/notifications/invoice_paid_notification.ts` with
`deliverBy: { inbox: true }` and an `asInboxMessage()` that already calls
`.from(this)`. You send it in
[Send the first notification](#send-the-first-notification).

## Add the styles

The components need Tailwind CSS v4.1 or newer. In the stylesheet that
imports Tailwind, import the package's theme and let Tailwind scan the
package's built client, where the Toaster's classes live. The `@source` path
is relative to that CSS file and must reach the installed package's
`build/src/client`. Both clients, React and Vue, are built there.

In a single app, from `inertia/css/app.css`:

```css
@import 'tailwindcss';
@import 'adonis-inertia-notifications/theme.css';
/* Optional: map the toast tokens to the shadcn/ui variables (--popover, --border, ...). */
@import 'adonis-inertia-notifications/shadcn.css';

@source '../../node_modules/adonis-inertia-notifications/build/src/client';
```

If the toasts render unstyled, the `@source` path does not reach the
package. In a monorepo the path is different: see
[Styles in a monorepo](#styles-in-a-monorepo).

**The Vue starter kit.** The official Vue starter kit
(`npm init adonisjs@latest -- --kit=vue`) has no Tailwind. Add it:

```sh
npm i -D tailwindcss @tailwindcss/vite
```

and add `tailwindcss()` to the plugins in `vite.config.ts`. The kit's own
stylesheet is not in a CSS layer, and unlayered CSS wins over every Tailwind
layer. Its reset (`* { padding: 0 }`, `button { border: none }`) would then
remove the spacing and borders of the package's components. So put it in
the base layer: move the kit's `inertia/css/app.css`, unchanged, to
`inertia/css/starter.css`, and write `app.css` like this:

```css
/* inertia/css/app.css */
@import 'tailwindcss';
@import 'adonis-inertia-notifications/theme.css';
/*
 * The starter kit's own styles, in Tailwind's base layer: unlayered CSS wins
 * over every layer, so its reset (`* { padding: 0 }`, `button { border: none }`)
 * would otherwise remove the spacing and borders of the package's components.
 */
@import './starter.css' layer(base);

/* The starter switches its theme with data-theme on <html>, not with the media query. */
@custom-variant dark (&:where([data-theme='dark'], [data-theme='dark'] *));

@source '../../node_modules/adonis-inertia-notifications/build/src/client';
```

## Set up the app entries

Three things go in your Inertia entries:

1. `initNotifications({ parts })`, in the **browser entry only**, called
   once and **before `createInertiaApp`**. `parts` lists what the client
   runs: the toasts, the counts, the lists, realtime... `allParts()` is all
   of them. Inertia 3 has no getter for the current page. The first page's
   props (the inbox counts, the first toasts) only reach listeners that are
   already attached when Inertia boots. Later calls return the same client
   and ignore their options.
2. One `<Toaster>`, next to `<App>`.
3. `<NotificationsProvider>` around both, given the page the app renders
   first.

With the provider, the server renders the bell's count and name, the tabs and chips
of the list page (as real links, which work before the JavaScript loads and
open in a new tab) and the list's first page. The browser then hydrates the
same markup.

**The server entry must render the same tree at the same position.** A
different tree or a different number of siblings breaks the hydration. In
React it shifts every `useId` under `<App>` (Radix ids, for example).

The examples below start every part with `allParts()` and turn on realtime
through Transmit. Realtime also needs setup on the server: see
[Realtime](./realtime.md). Without Transmit, call
`initNotifications({ parts: allParts() })`: the counts then follow page
visits, or refresh on a timer with `poll` (see
[In the browser](./realtime.md#in-the-browser)). To start fewer parts, see
[Pick the parts](#pick-the-parts). Every part and option is in
[Client options](./reference.md#client-options).

**React**

```tsx
// inertia/app.tsx (browser entry)
import { createInertiaApp } from '@inertiajs/react'
import { hydrateRoot } from 'react-dom/client'
import { Transmit } from '@adonisjs/transmit-client'
import {
  allParts,
  initNotifications,
  NotificationsProvider,
  reconnectingEventSource,
  Toaster,
  transmitAdapter,
} from 'adonis-inertia-notifications/react'

initNotifications({
  parts: allParts({
    realtime: transmitAdapter(
      new Transmit({
        baseUrl: window.location.origin,
        // keep retrying through a network outage (the default gives up after ~15 s)
        maxReconnectAttempts: Number.POSITIVE_INFINITY,
        // A 502 from a proxy during a deploy closes the stream for good: open it again.
        eventSourceFactory: reconnectingEventSource(),
      })
    ),
  }),
})

createInertiaApp({
  /* resolve, title… */
  setup: ({ el, App, props }) =>
    hydrateRoot(
      el,
      <NotificationsProvider page={props.initialPage}>
        <App {...props} />
        <Toaster />
      </NotificationsProvider>
    ),
})
```

```tsx
// inertia/ssr.tsx (server entry): the same tree at the same position,
// and no initNotifications
import { NotificationsProvider, Toaster } from 'adonis-inertia-notifications/react'

createInertiaApp({
  page,
  render: renderToString,
  /* resolve… */
  setup: ({ App, props }) => (
    <NotificationsProvider page={props.initialPage}>
      <App {...props} />
      <Toaster />
    </NotificationsProvider>
  ),
})
```

**Vue**

Import from `adonis-inertia-notifications/vue`. The provider is a component
with the same props as React's and a default slot. Two things differ from
the Vue starter kit:

- The browser entry must **hydrate**, with `createSSRApp`. The kit's
  `createApp(...).mount(el)` throws away the server's markup and renders
  again.
- To turn on SSR in the kit, set `ssr: { enabled: true }` in
  `config/inertia.ts`, and `serverEntryPoints: ['inertia/ssr.ts']` in the
  `adonisjs()` plugin of `vite.config.ts`. Without `serverEntryPoints`,
  `node ace serve` still renders on the server, but the production build has
  no server bundle and every page fails.

The two entries below show only what the package adds. Keep what your
entries already render around `App`. For example, the kit's
`h(TuyauProvider, { client }, () => h(App, props))` stays inside the
provider, because its `<Link route>` and `<Form route>` need it. See
`examples/vue/inertia/root.ts`.

<!-- mirror: tests/types/readme/vue_setup.ts -->

```ts
// inertia/app.ts (browser entry)
import { createSSRApp, h, type DefineComponent } from 'vue'
import { createInertiaApp } from '@inertiajs/vue3'
import { resolvePageComponent } from '@adonisjs/inertia/helpers'
import { Transmit } from '@adonisjs/transmit-client'
import {
  allParts,
  initNotifications,
  NotificationsProvider,
  reconnectingEventSource,
  Toaster,
  transmitAdapter,
} from 'adonis-inertia-notifications/vue'

// Before createInertiaApp, in the browser entry only.
initNotifications({
  parts: allParts({
    realtime: transmitAdapter(
      new Transmit({
        baseUrl: window.location.origin,
        // The default gives up after ~15 s: keep retrying through an outage.
        maxReconnectAttempts: Number.POSITIVE_INFINITY,
        // A 502 from a proxy during a deploy closes the stream for good: open it again.
        eventSourceFactory: reconnectingEventSource(),
      })
    ),
  }),
})

createInertiaApp({
  resolve: (name) =>
    resolvePageComponent(
      `./pages/${name}.vue`,
      import.meta.glob<DefineComponent>('./pages/**/*.vue')
    ),
  setup({ el, App, props, plugin }) {
    // createSSRApp: hydrate the markup the server rendered.
    createSSRApp({
      render: () =>
        h(NotificationsProvider, { page: props.initialPage }, () => [h(App, props), h(Toaster)]),
    })
      .use(plugin)
      .mount(el)
  },
})
```

<!-- mirror: tests/types/readme/vue_ssr.ts -->

```ts
// inertia/ssr.ts (server entry): the same tree at the same position,
// and no initNotifications
import { createSSRApp, h, type DefineComponent } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { createInertiaApp } from '@inertiajs/vue3'
import { resolvePageComponent } from '@adonisjs/inertia/helpers'
import type { Page } from '@inertiajs/core'
import { NotificationsProvider, Toaster } from 'adonis-inertia-notifications/vue'

export default function render(page: Page) {
  return createInertiaApp({
    page,
    render: renderToString,
    resolve: (name) =>
      resolvePageComponent(
        `./pages/${name}.vue`,
        import.meta.glob<DefineComponent>('./pages/**/*.vue', { eager: true })
      ),
    setup: ({ App, props, plugin }) =>
      createSSRApp({
        render: () =>
          h(NotificationsProvider, { page: props.initialPage }, () => [h(App, props), h(Toaster)]),
      }).use(plugin),
  })
}
```

The provider's other props, the time zone and the rules of server rendering
are in [Details and limits](#details-and-limits).

### Pick the parts

`allParts()` is the simple choice, and the right one for an app with the
bell and the notifications page. A screen that uses less can start less, and
download less: each part comes from an entry of its own and brings only the
code it runs. Each part also checks that the parts it needs are listed, and
throws at init naming the missing one. The parts, their entries and their
options are in [Client options](./reference.md#client-options).

The framework layers are split the same way:

| Entry | What it has |
| --- | --- |
| `adonis-inertia-notifications/react/toaster` | `initNotifications`, `<NotificationsProvider>`, `<Toaster>`, `useToasts`, `toast` |
| `adonis-inertia-notifications/react/counts` | `useCounts` |
| `adonis-inertia-notifications/react/inbox` | `<NotificationCenter>`, `<NotificationList>`, the building blocks, `useNotifications`, `useSelection` |
| `adonis-inertia-notifications/react/preferences` | `<NotificationPreferences>`, `<NotificationHoursEditor>`, `usePreferences`, `<PushDevices>`, `usePush` |

Vue has the same four under `adonis-inertia-notifications/vue/`. The
barrels `./react` and `./vue` still export everything, the parts too.

**Toasts only.** The server's toasts and `toast()`, no inbox:

<!-- mirror: tests/types/readme/parts_toast_only.ts -->

```ts
// inertia/app.tsx (browser entry): toasts only
import { toasts } from 'adonis-inertia-notifications/client/toasts'
import { initNotifications } from 'adonis-inertia-notifications/react/toaster'

initNotifications({ parts: [toasts()] })
```

`<NotificationsProvider>` and `<Toaster>` come from the same
`/react/toaster` entry and go where the entries above put them.

**The first screen.** Toasts, a bell with the counts, real time and a toast
for each arrival, but not the list until the user opens it:

<!-- mirror: tests/types/readme/parts_first_screen.ts -->

```ts
// inertia/app.tsx (browser entry): the toasts and a bell, no list
import { Transmit } from '@adonisjs/transmit-client'
import { arrivalToasts } from 'adonis-inertia-notifications/client/arrival-toasts'
import { counts } from 'adonis-inertia-notifications/client/counts'
import { crossTab } from 'adonis-inertia-notifications/client/cross-tab'
import { item } from 'adonis-inertia-notifications/client/item'
import {
  realtime,
  reconnectingEventSource,
  transmitAdapter,
} from 'adonis-inertia-notifications/client/realtime'
import { toasts } from 'adonis-inertia-notifications/client/toasts'
import { initNotifications } from 'adonis-inertia-notifications/react/toaster'

initNotifications({
  parts: [
    toasts(),
    counts(),
    item(),
    realtime(
      transmitAdapter(
        new Transmit({
          baseUrl: window.location.origin,
          // The default gives up after ~15 s: keep retrying through an outage.
          maxReconnectAttempts: Number.POSITIVE_INFINITY,
          // A 502 from a proxy during a deploy closes the stream for good: open it again.
          eventSourceFactory: reconnectingEventSource(),
        })
      )
    ),
    arrivalToasts(),
    crossTab(),
  ],
})
```

The bell is then [`useCounts()`](./components.md#a-bell-of-your-own-usecounts).
`<NotificationCenter>` needs the `inbox` part too. A screen loaded later can
start it with `getNotificationsClient()!.use(inbox())`, from
`adonis-inertia-notifications/client/inbox`: the lists start from the page
the counts already took. [Load the panel later](./components.md#load-the-panel-later)
shows a bell that does it on the first click.

`crossTab()` keeps the tabs in step: list it, as `allParts()` does, unless
you want each tab on its own. In Vue the parts are the same, with
`initNotifications` from `adonis-inertia-notifications/vue/toaster`.

## Send the first notification

Step 6 created this notification:

```ts
// app/notifications/invoice_paid_notification.ts
import { Notification } from '@facteurjs/adonisjs/types'
import { InboxMessage } from 'adonis-inertia-notifications'

export default class InvoicePaidNotification extends Notification {
  static options = {
    name: 'Invoice paid',
    deliverBy: { inbox: true },
  }

  asInboxMessage() {
    return InboxMessage.make('Invoice paid').from(this)
  }
}
```

Send it with Facteur, as any other notification. For a first test, a route
that sends it to the logged-in user is enough:

```ts
// start/routes.ts
import facteur from '@facteurjs/adonisjs/services/main'
import InvoicePaidNotification from '#notifications/invoice_paid_notification'

router
  .post('/notify-me', async ({ auth, response }) => {
    await facteur
      .notification(InvoicePaidNotification)
      .params({})
      .to(auth.getUserOrFail())
      .send()
    return response.redirect().back()
  })
  .use(middleware.auth())
```

The import uses the `#notifications/*` alias of `package.json`. If your app
does not have it, import the file by its relative path.

After the send, the row is in `inbox_notifications`. If it is not, check the
`inbox` entry of `notificationTargets()` (step 2). The body, the link, the
actions, the icon and toasts from controllers are in [Sending](./sending.md).

## Show the bell

Put `<NotificationCenter>` in your layout's header. The `<Toaster>` does not
go here: it already sits next to `<App>`, in the entries.

**React**

```tsx
// inertia/layouts/default.tsx
import type { ReactNode } from 'react'
import { NotificationCenter } from 'adonis-inertia-notifications/react'
import { urlFor } from '~/client'

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <>
      <header>
        <NotificationCenter href={urlFor('notifications')} />
      </header>
      <main>{children}</main>
    </>
  )
}
```

**Vue**

```vue
<!-- inertia/layouts/app.vue -->
<script setup lang="ts">
import { NotificationCenter } from 'adonis-inertia-notifications/vue'
import { urlFor } from '~/client'
</script>

<template>
  <header>
    <NotificationCenter :href="urlFor('notifications')" />
  </header>
  <main>
    <slot />
  </main>
</template>
```

Log in, send the notification, and the bell shows "1". It counts the unseen
notifications. A click opens a panel with the list. With realtime, the count
changes without a reload. Without it, the count changes on the next page
visit (or the next poll).

`href` is the URL of your page with every notification: the panel's footer
links to it. That page is yours to add, with `<NotificationList>` and
`inbox.page(ctx)`, under a route named `notifications`
(`.as('notifications')`). The examples build its URL with `urlFor`, the URL
builder AdonisJS generates for your Inertia app (`inertia/client.ts`), so a
renamed route is a type error instead of a dead link. [Components](./components.md) shows how, and lists every
prop, slot and event of the bell. A complete Vue app is in
[`examples/vue`](../examples/vue) (AdonisJS 7, Inertia with Vue and SSR,
SQLite, Transmit).

## Details and limits

### Where the migration goes

The migrations go into the folder that `config/database.ts` names for the
default connection (`migrations.paths`). So `configure` imports that file,
and the import needs the app's environment (its `.env`) to validate. When
the file exists but cannot be imported (a failed env validation, for
example), `configure` stops with exit code 1, writes nothing, and says why.
Run it again where the app starts. Only an app without `config/database.ts`
gets `database/migrations`.

`configure` publishes each migration only once: it looks in every
migrations folder first, and skips a file that is already there.

The same file tells `configure` your database (the default connection's
`client`). On MySQL the migrations set the collation of every table; on
other databases they carry no MySQL code. Without `config/database.ts`
they check the database when they run.

### MySQL

The owner columns (`notifiable_type`, `notifiable_id`, `tenant_id`) are 100
characters wide. Together with `unique_key` they form one unique index, and
MySQL refuses an index key over 3072 bytes.

**On MySQL every table is binary** (`utf8mb4_0900_bin`, MySQL 8.0.17 or
newer): `configure` writes it into the migrations when `config/database.ts`
uses `mysql2`. If you move an app to MySQL later, add
`table.charset('utf8mb4')` and `table.collate('utf8mb4_0900_bin')` to each
`createTable` before you run them there. MariaDB is not supported for this. With a binary collation, tenants,
owners, keys, groups, categories and audiences compare exactly, as on
PostgreSQL and SQLite. MySQL's default collation (`utf8mb4_0900_ai_ci`)
ignores case and accents. An older `PAD SPACE` collation
(`utf8mb4_general_ci` or `utf8mb4_unicode_ci`, common in databases created
under MySQL 5.7) also ignores trailing spaces. Under those, tenant `Acme`
would read tenant `acme`'s notifications, and `key('Promo')` would replace
`key('promo')`'s row.

The tables, their columns and indexes are listed in
[Database tables](./reference.md#database-tables).

### Styles in a monorepo

Point `@source` at the place where the package is installed for that app.
With the app in `apps/web` and its CSS in `apps/web/inertia/css/app.css`,
the package may sit in the app's own `node_modules` (pnpm) or be hoisted to
the root one:

```css
/* apps/web/inertia/css/app.css, package in apps/web/node_modules */
@source '../../node_modules/adonis-inertia-notifications/build/src/client';
/* or, hoisted to the repository root's node_modules */
@source '../../../../node_modules/adonis-inertia-notifications/build/src/client';
```

The `@import`s resolve from the CSS file that contains them, like any
import. So they belong in the stylesheet of the app that depends on the
package. A shared UI package of the monorepo (a `packages/ui` with the
shadcn `globals.css`) usually does not depend on it. Import that file from
the app's stylesheet first, then the theme. The starter kit does this, with
its stylesheet deeper in the app:

```css
/* apps/web/app/core/ui/css/app.css */
@import 'tailwindcss';
@import '@workspace/ui/globals.css';
@import 'adonis-inertia-notifications/theme.css';
@import 'adonis-inertia-notifications/shadcn.css';

@source '../../../../node_modules/adonis-inertia-notifications/build/src/client';
```

A Storybook (or any other app) that imports this stylesheet gets the theme
and the `@source` with it, since both resolve from the stylesheet's own
folder. A pnpm `injected` dependency is a symlink in `node_modules`, and
Tailwind follows it.

### What `shadcn.css` maps

`shadcn.css` maps the toast and inbox tokens to shadcn's variables. One of
them is not a plain alias: the inbox's small muted text
(`--color-inbox-muted-foreground`: times, the actors line, "Thread muted")
is `--muted-foreground` mixed 15% toward `--foreground`. This keeps it above
4.5:1 on a hovered row or option (`--accent`), where plain
`--muted-foreground` measures about 4.3:1 in shadcn's light theme.

### `initNotifications()` options

`initNotifications()` takes `parts` and `flashKey`. The other options belong
to the parts: `realtime(adapter, { poll, fallbackPoll })`,
`counts({ sharedProp, requestTimeout })`, `toasts({ limit, errorToasts, … })`,
`arrivalToasts({ mode })` and `alerts(options)`. `allParts()` takes them all
in one object. Every part and option, with its default, is in
[Client options](./reference.md#client-options). To load the Transmit client
lazily, see [Realtime](./realtime.md#load-the-transmit-client-lazily).

### Provider props

The props are the same in React and Vue.

| Prop | Description |
| --- | --- |
| `page` | Inertia's page object. The server renders from its inbox prop (`props.inbox`, or the `sharedProp` one) and its `url`. |
| `sharedProp` | The name of the inbox prop, when it is not `inbox`. |
| `now` | The clock of the server render and of the hydration. Defaults to the counts' `at`. |
| `timeZone` | The browser's time zone, when the server knows it. The server render and the hydration use it for the day headings, the paused line's hour, the "Snoozed until" line's and the item time title's. Then the browser's zone takes over. A list's own `timeZone` wins for its headings. |
| `labels` | The package's texts for everything below, by translation key (the shape `setTranslations` takes). See [Translations and icons](./translations-and-icons.md). |
| `locale` | The locale of numbers, dates and relative times for everything below (a component's own `locale` wins). |

`now` defaults to the counts' `at`: the server's clock when it read them.
So relative times and day headings agree on both sides until the browser's
clock takes over. Only the first render reads `page`. In the browser, that
render also feeds the page's prop to the store when Inertia has not done it
yet (its first `navigate` can come late), so no frame after hydration lacks
the tabs or the count.

### The time zone of the server render

Let the browser write its zone to a cookie and pass it back to the provider.
Then only the very first visit can regroup the day headings after
hydration:

```ts
// inertia/app.tsx: the browser tells its zone
document.cookie = `tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}; path=/; max-age=31536000; samesite=lax`

// app/middleware/inertia_middleware.ts, in share(): the browser wrote it,
// so it is a plain (unsigned, unencrypted) cookie; check it is a zone
function timeZoneOf(ctx: HttpContext): string | null {
  const zone = ctx.request.plainCookie('tz', { encoded: false })
  if (typeof zone !== 'string' || zone === '') return null
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: zone })
    return zone
  } catch {
    return null
  }
}
// share: { ...shareInbox(ctx), tz: timeZoneOf(ctx) }

// both entries
<NotificationsProvider
  page={props.initialPage}
  timeZone={(props.initialPage.props.tz as string | null) ?? undefined}
>
```

In Vue, pass the same value as the `timeZone` prop of `h(NotificationsProvider,
...)`, as `examples/vue/inertia/root.ts` does.

The day headings, the paused line ("Notifications paused until 3:30 PM"),
an item's "Snoozed until …" line and the full date in the title of an
item's time take the same `timeZone` on the server and while hydrating. So
they do not move once the page hydrates (when the zone is the browser's).
After that, like the pause and snooze menus, they show the browser's zone.
Without `timeZone`, the server renders the headings in UTC and the rest in
its own zone.

### Rules of server rendering

- The client modules never touch `window`, `document` or `BroadcastChannel`
  at import time.
- Call `initNotifications()` only in the browser entry, never in the server
  entry (`inertia/ssr.tsx` or `inertia/ssr.ts`).
- Without the provider, the hooks and composables render the empty state on
  the server (no counts, no toasts) and fill it in after hydration, so the
  markup still matches. The badge then appears after hydration. In Vue, a
  component the browser mounts later (after a client-side visit) also
  renders the empty server state once before the live one (never painted).
  Wrap the app in the provider to avoid both.
- `<Toaster>` renders nothing on the server and during hydration (its toasts
  appear in an element of their own, appended to `<body>`). It must still
  sit at the same position in both entries.
- Never call `setTranslations()` on the server. Its table is global, shared
  by every request whatever its locale. Texts the server renders come from
  the provider's `labels` (one table per request) or from a component's own
  `labels` prop. See [Translations and icons](./translations-and-icons.md).
- Only times may differ between the server and the browser (an item's time,
  "Snoozed until", the list's day headings). In Vue those elements carry
  `data-allow-mismatch`, so Vue does not warn, and they show the browser's
  zone once mounted.
- Check hydration in a development build, where React and Vue report
  mismatches.

### Changing the language without a reload (Vue)

The provider's `labels` and `locale` are reactive props. Give it values
that change (a `ref` the render function reads), and a language switch
re-renders every text without a reload; `examples/vue/inertia/root.ts` does
this. The server entry builds its own tree per request, so keep that state
in the app (`app.provide`), not in a module.

Texts made outside components (the error toasts, the toast of an arriving
notification) read the global table, not the provider's. So in the browser
entry, also call `setTranslations(labelsFor(locale), { replace: true })`
when the language changes, as `examples/vue/inertia/app.ts` does. `replace`
matters: `setTranslations` merges by default, so a switch to a partial table
(or to `{}` for English) would keep the previous language's texts.

### What the Vue client exports

`adonis-inertia-notifications/vue` exports the same names as `./react` (a
test keeps the two lists equal), apart from the types each framework names
for itself: `VueIconResolver` in place of `ReactIconResolver`, and, in Vue
only, the composables' return types `UseNotifications`, `UseToasts` and
`UseNotificationLabels` and the `item` slot's payload `ItemSlotProps`. So it
has the provider, the `<Toaster>`, the components, the building blocks, the
hooks as **composables** (`useNotifications`, `useCounts`, `useToasts`,
`useSelection`, `usePreferences`, `usePush`, `useNotificationLabels`),
`toast`, `runAction`, the parts and the types. The components render the same markup, classes, ARIA, texts
and keyboard as React's, on the server too. Render props become slots,
callbacks become events, and the controlled props become `v-model`s: see
[Components](./components.md) and [Custom UI](./custom-ui.md).

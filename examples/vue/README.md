# Vue example

A small AdonisJS 7 + Inertia (Vue 3, server-side rendering) app that uses
`adonis-inertia-notifications/vue`: the bell in the layout, the list page,
the preferences page, real time through Transmit, toasts, and the package's
texts in English and Brazilian Portuguese with a switch that does not reload.

It is not part of the published package. It installs the package from a
tarball of this repository's build, as an app would install a release.

## Run it

From this folder (`examples/vue`), with Node.js 24 and pnpm for the library:

```sh
npm run pack:lib   # builds the library and packs it here (adonis-inertia-notifications-0.0.0.tgz)
npm install        # installs the app, the package from that tarball
npm run setup      # .env from .env.example, a fresh APP_KEY, tmp/db.sqlite3 migrated and seeded
npm run dev        # node ace serve --hmr, on http://localhost:3351 (hot reload on 24691)
```

Open http://localhost:3351 and press **Sign in as Alice**. In a second browser
(or a private window) sign in as **Bob** and press **Send a reply to the other
user**: Alice's bell counts it at once, a toast shows it, and it is on
`/notifications`.

After a change to the library, run `npm run pack:lib` and `npm install`
again (and `rm -rf node_modules/.vite` if Vite kept the old copy).

No lockfile is committed (`package-lock.json` is git-ignored): the
tarball's checksum changes at each pack, which a committed lockfile would
refuse. The direct dependencies in `package.json` are exact versions; their
own dependencies resolve at install time, so a later release of one of them
can change what the example runs without a commit here.

- **Ports.** The app listens on 3351 (`PORT` in `.env`) and Vite's hot
  reload on 24691 (`VITE_HMR_PORT` in `.env`), so it runs next to another
  AdonisJS app on 3333 and Vite's default 24678. `@adonisjs/vite` reads only
  that variable for the hot reload's port (`server.hmr.port` in
  `vite.config.ts` is where the browser connects, not where Vite listens),
  so a `.env` made before it was in `.env.example` needs the line
  `VITE_HMR_PORT=24691`, or `VITE_HMR_PORT=24691 npm run dev`.
- **Database.** SQLite, in `tmp/db.sqlite3` (`DB_DATABASE`, joined to
  `tmp/`). The tests use `tmp/test.sqlite3` (`bin/test.ts`). No Postgres,
  Redis or other service.
- **Environment.** `.env` is made by `npm run setup` from `.env.example` and
  is git-ignored. Every variable can also be given on the command line
  (`PORT=3400 npm run dev`).
- **Development sign-in.** `POST /dev/sign-in/alice` and `/dev/sign-in/bob`
  sign in a seeded user without a password. It is for development only
  (`start/dev_sign_in.ts`): it is registered in development and in the tests
  only, so in production (`NODE_ENV=production`) there is no such route, and
  the home page hides the buttons.
- **Real time.** `@adonisjs/transmit` with its default in-memory transport
  (one process). Without it the counts would follow page visits, or `poll`.

## Check it

```sh
npm run typecheck   # tsc for the server, vue-tsc for inertia/
npm test            # node ace test: Alice sends, Bob's /notifications page (server-rendered) shows it
npm run build       # node ace build: the production build in build/
```

To try the production build here (its dependencies resolve from this
folder's `node_modules`; `npm ci` inside `build/` would not find the
tarball), give it the environment on the command line:

```sh
cd build && mkdir -p tmp
export NODE_ENV=production PORT=3351 HOST=localhost LOG_LEVEL=info SESSION_DRIVER=cookie \
  DB_DATABASE=db.sqlite3 APP_KEY="$(grep '^APP_KEY=' ../.env | cut -d= -f2-)"
node ace migration:run --force && node bin/server.js
```

There the development sign-in is not registered (a 404) and the home page
has no sign-in buttons.

## What to look at

| File                                     | What it shows                                                                                   |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `inertia/app.ts`, `inertia/ssr.ts`       | `initNotifications()` with Transmit (browser only), the same tree in both entries               |
| `inertia/root.ts`                        | `<NotificationsProvider>` around the app and `<Toaster>`, with the labels and locale of a ref    |
| `inertia/labels.ts`                      | The pt-BR texts; `inertia/components/locale_switch.vue` switches without a reload                |
| `inertia/layouts/app.vue`                | `<NotificationCenter :href="urlFor('notifications')">`                                                  |
| `inertia/components/peek_center.vue`     | A second bell: slots `#trigger` and `#item`, `@item-click.prevent`, `@action`, `v-model:open`   |
| `inertia/pages/notifications.vue`        | `<NotificationList :initial>` from `inbox.page(ctx)`                                             |
| `inertia/pages/settings/notifications.vue` | `<NotificationPreferences>` and `<NotificationHoursEditor>`                                     |
| `app/middleware/inertia_middleware.ts`   | `shareInbox(ctx)`, `flashToasts(ctx)`, the locale and time zone cookies                          |
| `start/routes.ts`                        | `router.notifications()`, Transmit's routes behind auth, the send, the pages, the dev sign-in     |
| `start/dev_sign_in.ts`                   | The development sign-in, registered outside production only                                     |
| `config/inbox.ts`, `config/notifications.ts` | Categories, selection, preferences, pause, notification hours; Facteur's `inbox` channel   |
| `app/notifications/reply_posted_notification.ts` | The notification Alice and Bob send each other                                          |

The app started from the official starter (`npm init adonisjs@3.4.1 -- --kit=vue`),
then followed the package's [Getting started](../../docs/getting-started.md): Facteur, `npm i ./adonis-inertia-notifications-0.0.0.tgz`
and `node ace configure adonis-inertia-notifications`, Transmit, Tailwind.
`.adonisjs/` is generated by `node ace serve` and committed, as in the
starter (the route registry the typed links read). Nothing checks it against
`start/routes.ts`: after changing a route, run `node ace serve` (or
`node ace build`) once and commit what it regenerated there.

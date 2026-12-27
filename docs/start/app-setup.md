---
title: App setup in detail
description: Styles in a monorepo, client and provider options, time zones and the rules of server rendering.
---

# App setup in detail

The details behind [Getting started](./getting-started.md): styles in a
monorepo, the options of the client and the provider, and the rules of server
rendering. Come here when a step there needs more than its defaults.

## Styles in a monorepo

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

## What `shadcn.css` maps

`shadcn.css` maps the toast and inbox tokens to shadcn's variables. One of
them is not a plain alias: the inbox's small muted text
(`--color-inbox-muted-foreground`: times, the actors line, "Thread muted")
is `--muted-foreground` mixed 15% toward `--foreground`. This keeps it above
4.5:1 on a hovered row or option (`--accent`), where plain
`--muted-foreground` measures about 4.3:1 in shadcn's light theme.

## `initNotifications()` options

`initNotifications()` takes `parts` and `flashKey`. The other options belong
to the parts: `realtime(adapter, { poll, fallbackPoll })`,
`counts({ sharedProp, requestTimeout })`, `toasts({ limit, errorToasts, … })`,
`arrivalToasts({ mode })` and `alerts(options)`. `allParts()` takes them all
in one object. Every part and option, with its default, is in
[Client options](../reference/client-options.md). To load the Transmit client
lazily, see [Realtime](../delivery/realtime.md#load-the-transmit-client-lazily).

## Provider props

The props are the same in React and Vue.

| Prop | Description |
| --- | --- |
| `page` | Inertia's page object. The server renders from its inbox prop (`props.inbox`, or the `sharedProp` one) and its `url`. |
| `sharedProp` | The name of the inbox prop, when it is not `inbox`. |
| `now` | The clock of the server render and of the hydration. Defaults to the counts' `at`. |
| `timeZone` | The browser's time zone. Defaults to the one the browser wrote to its cookie (see below). The server render and the hydration use it for the day headings, the paused line's hour, the "Snoozed until" line's and the item time title's. Then the browser's zone takes over. A list's own `timeZone` wins for its headings. |
| `labels` | The package's texts for everything below, by translation key (the shape `setTranslations` takes). See [Texts and languages](../interface/texts.md). |
| `locale` | The locale of numbers, dates and relative times for everything below (a component's own `locale` wins). |

`now` defaults to the counts' `at`: the server's clock when it read them.
So relative times and day headings agree on both sides until the browser's
clock takes over. Only the first render reads `page`. In the browser, that
render also feeds the page's prop to the store when Inertia has not done it
yet (its first `navigate` can come late), so no frame after hydration lacks
the tabs or the count.

## The time zone of the server render

Nothing to do. The `counts` part writes the browser's zone to a cookie
(`inbox_tz`), and `shareInbox` sends it back in the inbox prop. The
provider uses it when you do not pass `timeZone`. So only the very first
visit, before the cookie exists, can regroup the day headings after
hydration.

The cookie is plain (the browser writes it), lasts a year, and holds a zone
name such as `America/Sao_Paulo`. The server keeps it only when it knows the
zone. A `timeZone` prop on the provider wins over it.

The day headings, the paused line ("Notifications paused until 3:30 PM"),
an item's "Snoozed until …" line and the full date in the title of an
item's time take the same `timeZone` on the server and while hydrating. So
they do not move once the page hydrates (when the zone is the browser's).
After that, like the pause and snooze menus, they show the browser's zone.
Without a zone (the first visit, or a client without the `counts` part),
the server renders the headings in UTC and the rest in its own zone.

## Rules of server rendering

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
  `labels` prop. See [Texts and languages](../interface/texts.md).
- Only times may differ between the server and the browser (an item's time,
  "Snoozed until", the list's day headings). In Vue those elements carry
  `data-allow-mismatch`, so Vue does not warn, and they show the browser's
  zone once mounted.
- Check hydration in a development build, where React and Vue report
  mismatches.

## Changing the language without a reload (Vue)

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

## What the Vue client exports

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
[React props and Vue slots and events](../interface/components.md#react-props-and-vue-slots-and-events) and [How the Vue composables differ](../interface/build-your-own.md#how-the-vue-composables-differ).

## Entries and parts

The client is made of parts, which `initNotifications({ parts })` starts
([Pick the parts](./getting-started.md#pick-the-parts)). Each component reads
one, and comes from the entry of its group. Import from these entries, or
from the `./react` and `./vue` barrels: both give the same components.

| Component or hook | Entry (`/react/…` or `/vue/…`) | Part |
| --- | --- | --- |
| `<Toaster>`, `useToasts` | `toaster` | `toasts` |
| `<NotificationsProvider>`, `initNotifications`, `toast` | `toaster` | none |
| `useCounts` | `counts` | `counts` |
| `<NotificationCenter>`, `<NotificationList>`, `<NotificationItem>`, `<ItemGroup>`, `<InboxHeader>`, `<SelectionBar>`, `useNotifications` | `inbox` | `inbox` |
| `<NotificationPreferences>`, `<NotificationHoursEditor>`, `usePreferences` | `preferences` | `preferences` |
| `<PushDevices>`, `usePush` | `preferences` | `push` |

An app that shows the inbox and no toasts still imports `initNotifications`
and `<NotificationsProvider>` from the `toaster` entry: a `<Toaster>` it never
renders is left out of the bundle.

The components and hooks of the `inbox` and `preferences` parts start their
part themselves when the client lacks it, so a page that shows them needs
nothing in `parts` for them: `<NotificationList>` and `useNotifications`
start `inbox`, `<NotificationPreferences>` and `usePreferences` start
`preferences`. The center starts `inbox` with its panel, once hydrated. Both
parts need `counts`, and `inbox` needs `item` too.

Any other component whose part was not started throws in the browser,
naming the part and its entry:

```
[adonis-inertia-notifications] NotificationCenter needs the "counts" part: add counts() from 'adonis-inertia-notifications/client/counts'
```

On the server, where no client runs, the components render without one (see
[Rules of server rendering](#rules-of-server-rendering)).
`toast()` without the `toasts` part warns once and does nothing.

`<NotificationPreferences>` shows the device control only with the `push`
part.

---
title: The notifications page
description: "The NotificationList component: every notification on a page of its own, with filters and infinite scroll."
---

# The notifications page: `<NotificationList>`

Every notification on a page of its own. It has the header (tabs and category
chips as real links, "Mark all as read", "Archive all"), the list with day
headings and infinite scroll, a "N new" button for arrivals while the page is
scrolled down, and a selection bar that stays at the bottom of the window.

<!-- react -->

**React**

```tsx
// inertia/pages/notifications.tsx
import { NotificationList } from 'adonis-inertia-notifications/react'

export default function Notifications() {
  return (
    <main>
      <h1>Notifications</h1>
      <NotificationList />
    </main>
  )
}
```

<!-- vue -->

**Vue**

```vue
<!-- inertia/pages/notifications.vue -->
<script setup lang="ts">
import { NotificationList } from 'adonis-inertia-notifications/vue'
</script>

<template>
  <main>
    <h1>Notifications</h1>
    <NotificationList />
  </main>
</template>
```

<!-- /framework -->

To render the first page of rows on the server too, see
[Render the first page on the server](#render-the-first-page-on-the-server).

## What the list page does

- **Data.** The list comes from the client's store (the inbox's JSON routes,
  view `'page'`), not from an Inertia scroll prop. Actions are optimistic and
  real-time changes show at once.
- **The url.** The scope lives in `?filter=`, `?tab=` and `?category=`. The
  links come from `listHref`: they keep the page's other parameters and drop
  `pageName` (`cursor`). A direct link opens on its tab.
- **A scope the app does not offer** (a removed tab, the archive without
  archiving, a dropped category) falls back to every item, as the header
  does, in one request. The address is replaced with the scope shown.
- **Tabs and history.** A click on a tab or chip switches in place and
  **adds a history entry**, without a request. It uses Inertia's client-side
  `router.push`, which keeps the props, the state and the scroll. Back and
  forward come back to it. Other changes of scope (the fallback, a custom
  header's `load`) replace the entry. `syncUrl={false}` leaves the url alone.
- **Day headings** (`groupByDay`, on by default): Today, Yesterday, then the
  date (keys `inbox_today` and `inbox_yesterday`; the date has the year when
  it is not this year). Each heading is an `h2` that names the list of its
  day. J/K walk across days.
- **The time zone of the days.** Days are taken in `timeZone` when given.
  Otherwise they are taken in the provider's `timeZone` (else UTC) on the
  server and during hydration, then in the browser's time zone. Without the
  provider's, the headings may move once, right after hydration.
- **More rows.** `loadMore="scroll"` (the default) loads the next page when
  the end of the list comes within `buffer` pixels (250) of the bottom of the
  window, or of the box that scrolls the list. `loadMore="button"` shows a
  "Load more" button (`inbox_load_more`). A failed next page keeps the rows
  and shows its own "Try again".
- **Arrivals** wait behind "N new" while the top of the list is scrolled out
  of view. The button shows them, scrolls back to the list and focuses the
  first item. Items count as seen once they were in the window for one
  second. As in inertiaui/notifications, the page does not hold arrival
  toasts.
- **Snoozed.** `?filter=snoozed` opens the Snoozed tab. With snoozing off it
  shows every item, and the url follows. Snoozed rows show when they come
  back ("Snoozed until …", in the browser's time zone). The list's minute
  clock runs only while the page is visible.
- **Selection, keyboard and failed actions** work as in the panel. See
  [Keyboard](./components.md#keyboard): J/K, U/E, H, X, Enter; Escape does nothing here. The
  failed-action message is cleared when the page unmounts.

## NotificationList props

| Prop                                                                     | Default         | Description                                                                                                                |
| ------------------------------------------------------------------------ | --------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `view`                                                                   | `'page'`        | The store view the page reads.                                                                                             |
| `syncUrl`                                                                | `true`          | Reads and writes the scope in the url.                                                                                     |
| `pageName`                                                               | `'cursor'`      | The cursor parameter dropped from the links.                                                                               |
| `loadMore`                                                               | `'scroll'`      | `'scroll'` or `'button'`.                                                                                                  |
| `buffer`                                                                 | `250`           | Pixels below the window where the next page starts loading.                                                                |
| `scrollRoot`                                                             | found           | `() => HTMLElement \| null`: what scrolls the list (`null`: the window), in place of the nearest scrolling ancestor. See [Pick what scrolls](#pick-what-scrolls). |
| `groupByDay`                                                             | `true`          | Day headings.                                                                                                              |
| `timeZone`                                                               | the browser's   | The time zone of the days (until hydrated, the provider's `timeZone`, else UTC).                                          |
| `initial`                                                                |                 | The first page from `inbox.page()`, with `nextCursor`. See [Render the first page on the server](#render-the-first-page-on-the-server). |
| `group`, `maxCount`, `locale`                                            | `true`, `99`    | As on `<NotificationCenter>`.                                                                                              |
| `labels`                                                                 |                 | `NotificationListLabels`: the center's labels without `bell`, `bellNew` and `viewAll`, plus `loadMore`, `today`, `yesterday`. |
| `snooze`                                                                 | `snoozeOptions` | As on `<NotificationCenter>`.                                                                                              |
| `classes`                                                                |                 | `NotificationListClasses`: the item and header parts, plus `page`, `list`, `day`, `dayHeading`.                            |
| `icons`, `iconResolver`                                                  |                 | As on `<NotificationCenter>`.                                                                                              |
| `onItemClick`, `onAction`                                                |                 | As on `<NotificationCenter>`. Vue: events `item-click`, `action`.                                                          |
| `renderItem`, `renderEmpty`, `renderLoading`, `renderError`, `renderTab` |                 | As on `<NotificationCenter>`. Vue: slots.                                                                                  |
| `renderHeader`                                                           |                 | Replaces the bulk actions next to the tabs (`InboxHeaderRenderProps`); the tabs stay. Vue: slot `#header`.                 |

## Render the first page on the server

Return `inbox.page(ctx)` from the route and hand its props to the list as
they are. Without `initial`, the server renders only the header and the
loading state.

```ts
// start/routes.ts
import inbox from 'adonis-inertia-notifications/services/main'

router
  .get('/notifications', async (ctx) => {
    return ctx.inertia.render('notifications', await inbox.page(ctx))
  })
  .as('notifications')
  .use(middleware.auth())
```

The options and props of `inbox.page()` are in
[A full notifications page](../reference/inbox-manager.md#a-full-notifications-page).

<!-- react -->

**React**

```tsx
// The page's props as the browser gets them (`notifications` is `{ data }`).
// JSON-shaped, so the page types AdonisJS generates accept `inbox.page()`.
import type { NotificationListPageProps } from 'adonis-inertia-notifications/react'

export default function Notifications(props: NotificationListPageProps) {
  return <NotificationList initial={props} />
}
```

<!-- vue -->

**Vue**

<!-- mirror: examples/vue/inertia/pages/notifications.vue -->

```vue
<script setup lang="ts">
import { NotificationList, type NotificationListPageProps } from 'adonis-inertia-notifications/vue'
import AppLayout from '~/layouts/app.vue'

defineOptions({ layout: AppLayout })
// The props of `inbox.page(ctx)`, as the route returned them.
const props = defineProps<NotificationListPageProps>()
</script>

<template>
  <div class="page">
    <h1 class="page__title">Notifications</h1>
    <NotificationList :initial="props" />
  </div>
</template>
```

<!-- /framework -->

- `inbox.page(ctx, { perPage: 30 })` sets the size of that first page.
- Server-rendered rows and relative times need the provider (its `now`).
  Without the provider the list falls back to the store's counts.
- The list takes the rows when their scope is the url's and the url has no
  cursor. It shows them without a request and continues from `nextCursor`.
  A `?cursor=` points into the list, not at its top: the list then loads its
  first page and drops the cursor from the url.

How `inbox.page()` and the reuse of its rows work in detail is in
[What `inbox.page()` returns](#what-inboxpage-returns-and-when-its-rows-are-reused).

## Pick what scrolls

The list follows the window, or the nearest ancestor that really scrolls: one
that clips (`overflow-y: auto | scroll`) **and** has more content than
height.

- An app shell with a fixed header and its content in a scrolling box works
  as is.
- A wrapper that only hides horizontal overflow (`overflow-x: hidden`, which
  computes `overflow-y: auto`) grows with its content, so it is not taken for
  a scroller.
- "Scrolled down", the infinite scroll and the scroll back to the top all
  follow the same element. It is found again each time, because a box starts
  to scroll when the list outgrows it.

When the list cannot tell, name the element with `scrollRoot`: a function
that returns the element, or `null` for the window.

```tsx
scrollRoot={() => document.querySelector('#content')}
```

## Keep sticky parts below your header

The day headings, the "N new" button and the selection bar stick to the
window, or to the box that scrolls the list. Set `--inbox-sticky-top` and
`--inbox-sticky-bottom` (both `0px` by default) to the height of the app's own
sticky header and footer. Set them on the page or on any ancestor of the list.

Sticky positioning is the browser's: it sticks to the nearest ancestor with a
non-visible overflow, even one that does not scroll. So an
`overflow-x: hidden` wrapper around the list stops these parts from sticking.
Use `overflow-x: clip` on it instead: it clips without becoming a scroll
container.

## Pages without the inbox prop

A page without the inbox shared prop (a guest page, or `shareInbox` not
wired) or a logged-out page (the prop is `null`) shows the empty list instead
of loading forever.

Only the missing prop logs a warning, once: "inbox prop missing: wire
shareInbox(ctx) or check auth". A `null` prop is the server saying nobody is
signed in, not a wiring mistake. `inboxAbsent` is true in both cases;
`signedOut` only for `null`.

An inbox request answered 401 (the session expired) counts as a `null`
prop: the inbox is signed out, with no error toast, and polling and the
realtime channel stop. The next page that shares the prop brings it back.

## Find the page's parts in tests

The page's parts are `[data-inbox-page]`, `[data-inbox-day]`,
`[data-inbox-list]` (one per day), `[data-inbox-load-more]` and
`[data-inbox-sentinel]`, plus the
[panel's parts](./bell.md#find-the-bells-parts-in-tests).

## Vue: address changes and `<KeepAlive>`

- A Vue `<NotificationList>` follows Inertia visits and back/forward. It does
  not see an address change the app makes itself with
  `history.pushState`/`replaceState` until the next Inertia visit or
  popstate. Change the list's address through Inertia (`router.visit`,
  `router.push`).
- Under `<KeepAlive>`, the components stop listening while deactivated and
  catch up when activated. A list page whose view was released while away
  comes back like a fresh mount: it loads its scope's first page again and
  starts at the top. The pages loaded before and the scroll position are not
  kept. The hours editor sends what waits for a save when deactivated.

## Staying in place on background reloads

A background reload asks for the first page only. Reasons for one: the
stream reconnected, an action moved the inbox's revision, a page was restored
from history. With several pages loaded, the first page is merged instead of
replacing the list:

- its rows replace their copies;
- a listed row within its range that it lacks leaves;
- new rows enter on top (behind "N new" while scrolled);
- the rows below, with the cursor of the next page, stay.

So a reader sixty rows deep keeps the rows and the scroll position. A tab
change or `load()` still starts from the top.

## What `inbox.page()` returns and when its rows are reused

`inbox.page()` reads `?filter=`, `?tab=` and `?category=` like the list and
returns `{ filter, tab, category, notifications, nextCursor, revision,
latest, visible }`.

`latest` and `visible` are the inbox's arrival marks (see `counts.latest` and
`counts.visible` in the [shared prop](../reference/shared-prop.md#counts)), read before the rows.
Without realtime, the list compares later counts with these marks. So an
arrival while the server read the page (after the rows, before the shared
prop) reloads the list once instead of being missed. Rows from a server that
sends no marks reload once on the first counts that carry one.

The rows are kept as they are, with no request, in two cases only:

- on the first page load (the app's hydration);
- on a visit the server just answered, told by the page's inbox prop
  carrying the rows' `revision`.

In every other case the list shows the rows at once and reloads its first
page once in the background:

- a page restored by the browser or Inertia (back, forward, the prefetch
  cache, a back/forward full page load);
- a client-side visit (`router.push`);
- rows without a `revision`;
- a list mounted with no page event at all (in a drawer, a lazy panel, an app
  without Inertia's router).

When another user's page arrives, its rows stay on the same condition, and
any other list on screen loads again.

`useNotifications({ view, initial })` is what the list uses: a view nobody
renders yet starts on `initial` (its scope, and `items`/`nextCursor`), and
the server and the hydration render it from there. See
[`useNotifications`](./use-notifications.md).

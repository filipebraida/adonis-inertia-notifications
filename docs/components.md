# Ready-made components

The package ships styled components for the toasts, the bell and the page
with every notification. Use them when you want a working notification UI
without writing your own markup. They are styled with Tailwind and adapted
from [inertiaui/notifications](https://github.com/inertiaui/notifications).

Every component exists in `adonis-inertia-notifications/react` and in
`adonis-inertia-notifications/vue`, with the same names, props and defaults.
Each also has a smaller entry of its own, and reads one part of the client,
which `initNotifications()` must start (see
[Entries and parts](#entries-and-parts)).

| Component                                                    | What it is                                         | Where it is documented                                                              |
| ------------------------------------------------------------ | -------------------------------------------------- | ----------------------------------------------------------------------------------- |
| [`<Toaster>`](#show-toasts-toaster)                          | The toasts. Render one, next to `<App>`.           | This page                                                                           |
| [`<NotificationCenter>`](#add-the-bell-notificationcenter)   | The bell and its panel, in your layout's header.   | This page                                                                           |
| [`<NotificationList>`](#show-every-notification-on-a-page-notificationlist) | Every notification, on a page of its own. | This page                                                                    |
| `<NotificationsProvider>`                                    | Wraps the app in both entries, so the server renders the inbox as the page's props describe it. | [Getting started](./getting-started.md)  |
| `<NotificationPreferences>`                                  | The user's preferences table, on a settings page.  | [Preferences and pause](./preferences-and-pause.md)                                 |
| `<NotificationHoursEditor>`                                  | The editor of the user's notification hours.       | [Digests and notification hours](./digests-and-hours.md)                            |
| `<PushDevices>`                                              | The web push control on its own.                   | [Web push](./web-push.md)                                                           |
| `<NotificationItem>`, `<ItemGroup>`, `<InboxHeader>`, `<SelectionBar>`, `useSelection` | Building blocks for a layout of your own. | [Custom UI](./custom-ui.md)                                               |

How to install the styles and how to write the app entries (React, Vue, SSR)
is in [Getting started](./getting-started.md). Texts, locales and icons are in
[Translations and icons](./translations-and-icons.md).

The components read the client's stores. A notification read in the panel
shows as read on the page, in another tab and on another device at once. For
markup that is entirely your own, use the hooks and composables in
[Custom UI](./custom-ui.md).

They need `tailwind-merge`, a peer dependency most Tailwind and shadcn apps
already have (`npm i tailwind-merge` otherwise).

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
[Rules of server rendering](./getting-started.md#rules-of-server-rendering)).
`toast()` without the `toasts` part warns once and does nothing.

`<NotificationPreferences>` shows the device control only with the `push`
part.

## A bell of your own: `useCounts`

`useCounts()` reads the counts alone, for a bell that does not open the
panel. It needs only the `counts` part, so a screen with this bell does not
load the lists. It returns `counts` (`unread`, `unseen` and their `at`),
`signedOut` (the inbox prop is `null`; the counts are zero) and `ready` (a
page with the prop was seen).

<!-- mirror: tests/types/readme/use_counts_bell.tsx -->

```tsx
// inertia/components/bell.tsx
import { Link } from '@inertiajs/react'
import { useCounts } from 'adonis-inertia-notifications/react/counts'

export function Bell() {
  const { counts, signedOut } = useCounts()
  if (signedOut) return null
  return (
    <Link href="/notifications">
      Notifications
      {counts.unread > 0 && <span className="badge">{counts.unread}</span>}
    </Link>
  )
}
```

In Vue, `useCounts()` from `adonis-inertia-notifications/vue/counts` returns
the same fields as read-only refs. Inside `<NotificationsProvider>`, the
server renders the page's counts, and hydration keeps them.

## The shortest setup

Render one `<Toaster>` next to `<App>` and one `<NotificationCenter>` in your
layout's header.
The entries below show only where the Toaster goes. The full entries, with
`initNotifications()`, `<NotificationsProvider>` and hydration for server
rendering, are in
[Set up the app entries](./getting-started.md#set-up-the-app-entries).

**React**

```tsx
// inertia/app.tsx
import { Toaster } from 'adonis-inertia-notifications/react'

createInertiaApp({
  // ...
  setup({ el, App, props }) {
    createRoot(el).render(
      <>
        <App {...props} />
        <Toaster />
      </>
    )
  },
})
```

```tsx
// inertia/layouts/app.tsx
import type { ReactNode } from 'react'
import { NotificationCenter } from 'adonis-inertia-notifications/react'
import { urlFor } from '~/client'

export default function AppLayout({ children }: { children: ReactNode }) {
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

```ts
// inertia/app.ts
import { createApp, h } from 'vue'
import { Toaster } from 'adonis-inertia-notifications/vue'

createInertiaApp({
  // ...
  setup({ el, App, props, plugin }) {
    createApp({ render: () => [h(App, props), h(Toaster)] })
      .use(plugin)
      .mount(el)
  },
})
```

<!-- mirror: examples/vue/inertia/layouts/app.vue -->

```vue
<script setup lang="ts">
import { NotificationCenter } from 'adonis-inertia-notifications/vue'
import AppNav from '~/components/app_nav.vue'
import { urlFor } from '~/client'
</script>

<template>
  <header class="header header--bar">
    <div class="header__inner">
      <AppNav />
      <NotificationCenter :href="urlFor('notifications')" />
    </div>
  </header>
  <main class="app-main">
    <slot />
  </main>
</template>
```

## React props and Vue slots and events

The props tables on this page use the React names. In Vue, the props are the
same; render props become slots, callbacks become events, and the controlled
props become `v-model`s:

| React                                                                     | Vue                                                                                                                       |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `renderItem(item, now, props)`                                            | slot `#item="{ item, now, props }"`. `props` are the built-in item's props: `h(NotificationItem, props)`.                 |
| `renderTrigger`, `renderBadge`, `renderHeader`, `renderTab`, `renderFooter`, `renderEmpty`, `renderLoading`, `renderError` | slots `#trigger`, `#badge`, `#header` (in the panel, also with `close`), `#tab`, `#footer`, `#empty`, `#loading`, `#error`, with the same argument |
| `renderCategory`, `renderGroup`, `renderChannel`, `renderEmpty` (preferences) | slots `#category`, `#group`, `#channel`, `#empty`                                                                     |
| `<Toaster renderToast={(toast, helpers) => …} renderIcon={(toast) => …}>` | slots `#toast="{ toast, helpers }"` and `#icon="{ toast }"`. `components` stays a prop: Vue components that receive `ToastComponentProps`. |
| `<Tooltip>` children                                                      | default slot                                                                                                              |
| `onItemClick(event, item)`, `onAction(event, item, index)`                | events `item-click` and `action`, same arguments                                                                          |
| `NotificationItem` `onSelect(selected, item)`, `ItemGroup` `onSelect(id, selected)` | event `select`, same arguments                                                                                  |
| `InboxHeader` `onNavigate(scope, href)`, `SelectionBar` `onDone(reason)`  | events `navigate(scope, href)`, `done(reason)`                                                                            |
| `<NotificationCenter open onOpenChange>`                                  | `v-model:open` (or a one-way `:open` with `@update:open`)                                                                 |
| `<SelectionBar selected onChange>`                                        | `v-model:selected`                                                                                                        |

- In `item-click` and `action` the click comes first, so both
  `@item-click.prevent` and `event.preventDefault()` in the handler take
  over the click.
- Call `preventDefault()` before any `await`. An `async` handler that awaits
  first is too late: the package has already handled the click.
- An app's `class` and attributes go on the root element of
  `<NotificationCenter>`, `<NotificationList>`, `<NotificationPreferences>`,
  `<PushDevices>` and `<NotificationHoursEditor>`, on the bar of
  `<SelectionBar>`, and on the region (`<section>`) of `<Toaster>`.
- `@select.once` on `<ItemGroup>` hears the first selection only.

The React components take `className`, `style`, other HTML attributes
(`id`, `data-*`, `aria-*`…), event handlers and `ref`, and put them on the
element where a Vue component puts its fallthrough attributes: the root
element, the bar of `<SelectionBar>`, the region of `<Toaster>`, the row
(`<li>`) of `<ItemGroup>`. An attribute the component sets itself, such as
its `data-inbox-*` markers, `role` or `tabIndex`, keeps the component's
value. Classes are joined, with yours last; your `style` goes over the
component's. When you and the component both handle an event, yours runs
first, then the component's.

In Vue the attributes follow Vue's own fallthrough rules: an attribute you
pass replaces the component's, and a Tailwind class of yours that conflicts
with one of the component's is decided by the stylesheet, not by the order.
To change a part's classes in either framework, use `classes`.

Two more Vue facts are in [Details and limits](#details-and-limits).

## Show toasts: `<Toaster>`

The Toaster shows the toasts of the client's toast store: toasts flashed on
the server by `ctx.toast` (see [Sending](./sending.md)), or made with
`toast()` in the browser. It handles stacking, timers, swiping, the keyboard
and screen readers.

Render exactly one Toaster, in a place that a visit never unmounts. The best
place is next to `<App>` in `createInertiaApp`'s `setup`, as in
[The shortest setup](#the-shortest-setup). Then guest pages and signed-in
pages share it, whatever layout they use.

A persistent layout works too. A layout that each page renders itself is
mounted again on every visit. The toasts survive it, because they live in the
client. But two such layouts on one page would render two Toasters.

On the server and during hydration the Toaster renders nothing. The toasts
appear once the page is hydrated, in an element of their own appended to
`<body>`.

### Toaster props

| Prop            | Default          | Description                                                                                                                                         |
| --------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `position`      | `'bottom-right'` | `top-left`, `top-center`, `top-right`, `bottom-left`, `bottom-center` or `bottom-right`. Used for toasts without a `position` of their own.        |
| `name`          |                  | Shows only the toasts whose `toaster` option has this name. Toasts without a `toaster` option go to the Toaster without a name.                    |
| `expand`        | `false`          | Shows every toast at full height instead of stacking them.                                                                                          |
| `visibleToasts` | `3`              | How many toasts show in the collapsed stack.                                                                                                        |
| `progress`      | `false`          | A bar that counts down the time left on timed toasts.                                                                                               |
| `swipe`         | `true`           | Whether a toast can be swiped away toward its edge.                                                                                                 |
| `hotkey`        | `'F8'`           | The [`KeyboardEvent.code`](https://developer.mozilla.org/en-US/docs/Web/API/UI_Events/Keyboard_event_code_values) that focuses the newest toast, or codes and modifiers such as `['altKey', 'KeyT']`. `false` turns it off. |
| `aboveModals`   | `true`           | Keeps the toasts usable above the modal dialogs of other libraries and above dialog popovers. Open modal `<dialog>`s are followed either way.      |
| `offset`, `gap` | `1rem`, `0.5rem` | Distance from the screen edges, and between expanded toasts. Any CSS length.                                                                       |
| `labels`        |                  | Texts of this Toaster, in place of the translations. See [Toaster labels](#toaster-labels).                                                       |
| `icons`         | `{}`             | Icons by name: for a toast's `icon` option, for a type (`success`, ...), or replacing a built-in icon (`dismiss`, `spinner`). In React, an element or a component; in Vue, a component. A component receives the built-in `className`. |
| `iconResolver`  |                  | `(name, context) => component \| element \| null`, in place of the global `setIconResolver()`.                                                    |
| `classes`       | `{}`             | Classes merged over the built-in ones of each part: `toast`, `icon`, `title`, `description`, `actions`, `action`, `dismiss`, `progress`. A conflicting class wins (`{ toast: 'rounded-none' }`). |
| `components`    | `{}`             | Components that render the toasts of a type, keyed by type, such as `{ invite: InviteToast }`. They receive `toast`, `dismiss` and `runAction(index, event?)`. |
| `renderToast`   |                  | `(toast, { dismiss, runAction }) => node`. Replaces the content of every toast. Vue: slot `#toast`.                                               |
| `renderIcon`    |                  | `(toast) => node`. Replaces the icon of every toast. Vue: slot `#icon`.                                                                             |

The Toaster has no prop for the most toasts shown at once. That limit is set
for the whole app with the `toasts` part: `toasts({ limit })`. The default
is 5 per Toaster; the other toasts wait in the queue. How long a toast stays,
how repeated toasts are counted and how the queue is ordered are on
[Durations, duplicates and the queue](./custom-ui.md#durations-duplicates-and-the-queue).

#### Toaster labels

`labels` holds the texts of one Toaster. Without it, the texts come from the
translations (`setTranslations()`, keys `toaster_label`, `toast_dismiss`,
`toast_count`, `toast_type_*` and `toaster_hotkey_*`; see
[Translations and icons](./translations-and-icons.md)).

| Key       | Default                                         | What it is                                                                       |
| --------- | ----------------------------------------------- | -------------------------------------------------------------------------------- |
| `region`  | `'Notifications'`                               | The region's name. The shortcut is added: `'Notifications (F8)'`.               |
| `dismiss` | `'Dismiss: {title}'`                            | The name of each dismiss button.                                                 |
| `count`   | `'×{count}'`                                    | The counter of a repeated toast.                                                 |
| `types`   | `'Success'`, `'Info'`, `'Warning'`, `'Error'`   | The word announced before the title, by type.                                    |

For example: `{ dismiss: 'Fechar {title}', types: { error: 'Erro' } }`. The
placeholders are `{title}` and `{count}`.

Coming from inertiaui/notifications: `label` is `labels.region`,
`dismissLabel` is `labels.dismiss`, `typeLabels` is `labels.types`, and the
placeholders are `{title}` and `{count}`, not `:title`.

### Change the colors and spacing of the toasts

Colors and the radius are Tailwind theme tokens. Override them in your CSS,
and under `.dark` too:

```css
:root {
  --color-toast-surface: var(--color-white);
  --color-toast-action: var(--color-violet-600);
  --radius-toast: 0.75rem;
}
```

| Tokens                                                                                                                       | What they set                                       |
| ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `--color-toast-` + `surface`, `foreground`, `muted-foreground`, `border`, `icon`, `icon-hover`, `control-hover`, `ring`, `action` | Colors of the toast parts                     |
| `--color-toast-` + `default`, `info`, `success`, `warning`, `error`, `loading`                                               | One color per type                                  |
| `--radius-toast`                                                                                                             | The radius                                          |
| `--toast-offset`, `--toast-gap`, `--toast-peek`, `--toast-width`, `--toast-duration`, `--toast-easing`                       | The stack, read on `.notifications-toast-list`      |

### Render toasts of your own

Use `components` for the toasts of one type, or `renderToast` (Vue: the
`#toast` slot) for every toast. The Toaster still handles stacking, timers,
swiping, the keyboard and announcements.

- Run an action with `runAction(index)`, so the URL rule, the pending state
  and `keepOpen` still apply.
- Pass the click event, `runAction(index, event)`, so modified clicks are
  left to the browser.
- Links, buttons and form fields never start a swipe. Add
  `data-toast-no-swipe` to anything else that should not, such as selectable
  text.

### How toast actions behave

- The first action is the primary one, outlined in the action color. The
  other actions are secondary.
- A GET action with a safe url renders as a link (an `a` element). With
  `newTab` it gets `target="_blank" rel="noopener noreferrer"`. A middle click
  or a click with a modifier key opens it the browser's way: it runs nothing
  and leaves the toast open.
- Other actions render as buttons.
- A plain click runs the action through `runAction` (visits, events, the URL
  rule). The toast closes once the action succeeds, unless the action has
  `keepOpen`.
- While a visit runs, the action shows a spinner and the toast's actions are
  disabled.

### Keyboard and screen readers in the toasts

- Press <kbd>F8</kbd> (the `hotkey`) to move focus to the newest toast.
  <kbd>Tab</kbd> moves through the toasts, their actions and their dismiss
  buttons.
- <kbd>Escape</kbd> on a focused toast dismisses it, not an open modal under
  it. Focus moves to the next toast, or back to where it was.
- New toasts never take focus. Screen readers announce each one as plain
  text: "Error: Payment failed. Your card was declined." plus each action's
  `altText`. Errors go to an assertive live region, the rest to a polite one.
  An updated or repeated toast is announced again.
- The region is named "Notifications (F8)". Each dismiss button is named
  after its toast ("Dismiss: Saved").
- Each type has its own icon shape, so the type does not rely on color.
- Timers stop while the pointer is over the toasts, while a toast has focus,
  while a toast is being swiped, and while the tab is hidden. A resumed toast
  stays at least one more second.
- With reduced motion, toasts fade instead of sliding, and the countdown bar
  shows the time left without moving.
- `progress` (0 to 1) renders a `progressbar` named after the toast.

## Add the bell: `<NotificationCenter>`

A bell that opens a panel with the user's notifications. Render it in your
layout's header, as in [The shortest setup](#the-shortest-setup). The
`<Toaster>` is not in the header: it sits next to `<App>`, in the entries.

### What the bell and the panel do

- **The badge.** The bell counts the unseen notifications. `count="unread"`
  counts the unread ones. The bell's accessible name says the count
  ("Notifications, 3 new", keys `inbox_bell` and `inbox_bell_new`); the badge
  is `aria-hidden`.
- **The panel** is a `popover="auto"` dialog named by its title. It is placed
  next to the bell (`placement`, flipped when there is no room). On screens
  narrower than 40rem it is a sheet at the bottom (theme.css).
- **Closing.** The panel closes on an outside click, on Escape (focus goes
  back to the bell), when focus leaves it, on a visit to another page, and
  when a modal dialog opens over it.
- **Loading.** Opening the panel loads its list once (the view `'center'`, or
  the `view` prop). Arrivals and changes keep the list current while the
  panel is closed, so reopening does not fetch again. A failed first load
  shows "Try again"; reopening after a failed load tries again.
- **Seen.** As in inertiaui/notifications, opening the panel does **not**
  mark everything seen. An item counts as seen once it was in view in the
  panel for one second (`createSeenTracker` rooted at the panel's list).
- **Scrolling.** The list scrolls inside the panel and loads the next page at
  its end. A failed next page keeps the loaded rows and shows its own "Try
  again". Another tab or category starts at the top.
- **New arrivals.** While the list is scrolled away from its top, arrivals
  wait behind a "N new" button (`holdArrivals`). The button shows them,
  scrolls to the top and focuses the first one.
- **The header** is `<InboxHeader variant="panel">`: tabs, category chips,
  "Mark all as read" and "Archive all". The list is the header's `tabpanel`,
  named by the selected tab.
- **A failed action** shows "The notification could not be updated." above
  the list until dismissed (`clearActionError()`). See
  [Failed inbox actions](#failed-inbox-actions).
- **Selection.** The selection bar shows while items are selected
  (`selectable` in the config). Closing the panel clears the selection. After
  a batch, focus goes back to the list.
- **The footer.** `href` adds a "View all notifications" link. A plain click
  on it is an Inertia visit.
- **Without the Popover API** the bell is a plain link to `href`, and the
  page takes the panel's place. Without `href` it is an `aria-disabled`
  button.

See [Keyboard](#keyboard) for the shortcuts and [Accessibility](#accessibility)
for the roles and names.

### NotificationCenter props

| Prop                           | Default         | Description                                                                                                                                                                                                                                              |
| ------------------------------ | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `view`                         | `'center'`      | The store view the panel reads: its list, tab, pages, held arrivals and seen tracking. See [Two bells on one page](#two-bells-on-one-page).                                                                                                              |
| `href`                         |                 | The url of the page with every notification. The footer links to it.                                                                                                                                                                                     |
| `badge`                        | `'count'`       | What the bell shows: `'count'`, `'dot'` or `'none'`.                                                                                                                                                                                                     |
| `count`                        | `'unseen'`      | What the badge counts: `'unseen'` or `'unread'`.                                                                                                                                                                                                         |
| `maxCount`                     | `99`            | The highest count the badge, tabs and chips show. Above it they show "99+".                                                                                                                                                                              |
| `group`                        | `true`          | Shows items with the same `group` key as one, with a "Show N more" toggle.                                                                                                                                                                               |
| `placement`                    | `'bottom-end'`  | Where the panel opens: `top`, `bottom`, `left` or `right`, optionally with `-start` or `-end`.                                                                                                                                                            |
| `open` / `onOpenChange`        |                 | Opens or closes the panel from elsewhere. `onOpenChange(open)` reports every change. Vue: `v-model:open`.                                                                                                                                                |
| `onItemClick(event, item)`     |                 | Runs before an item opens. `event.preventDefault()` handles it instead. Vue: event `item-click(event, item)`.                                                                                                                                            |
| `onAction(event, item, index)` |                 | Runs before an item's action. `event.preventDefault()` handles it instead. Vue: event `action(event, item, index)`.                                                                                                                                      |
| `labels`                       |                 | `NotificationCenterLabels`: the item, header and selection bar labels, plus `bell`, `bellNew`, `bellPaused`, `loading`, `empty`, `emptyUnread`, `emptySnoozed`, `emptyArchived`, `error`, `retry`, `showNew`, `updateFailed`, `dismissError`, `viewAll`. |
| `classes`                      |                 | `NotificationCenterClasses`: the item and header parts, plus `bell`, `badge`, `panel`, `list`, `footer`.                                                                                                                                                 |
| `icons` / `iconResolver`       |                 | Icons by name: the items' `icon`, and the built-in `bell`, `empty`, `spinner`…                                                                                                                                                                           |
| `locale`                       | the browser's   | Relative times and numbers. Defaults to the provider's `locale`, then the browser's.                                                                                                                                                                     |
| `snooze`                       | `snoozeOptions` | `(now: Date) => SnoozeOption[]`: the snooze times of the rows and of the selection bar (`{ key, label, until }`). Keep it stable.                                                                                                                        |
| `render*`                      |                 | Replace one part of the bell or the panel. See [Replace parts of the panel](#replace-parts-of-the-panel). Vue: slots.                                                                                                                                    |

### Two bells on one page

Two `<NotificationCenter>` on the same `view` share one list on purpose. The
same component rendered in two places (a header and a sidebar) loads once,
shows the same tab and scrolls the same pages.

When two bells must not follow each other, give one a view of its own. An
example is a mobile header and a desktop header that are both mounted, one
hidden with CSS:

```tsx
<NotificationCenter href={urlFor('notifications')} />                {/* desktop: view "center" */}
<NotificationCenter href={urlFor('notifications')} view="mobile" />  {/* its own tab, pages and hold */}
```

Actions, counts and real-time changes still reach both bells. Only the list
state is per view.

### Replace parts of the panel

Each render prop replaces one part. In Vue each one is a slot with the same
argument (see [React props and Vue slots and events](#react-props-and-vue-slots-and-events)).

```ts
renderTrigger?: (p: { open: boolean; count: number; counts: InboxCounts }) => ReactNode // bell content
renderBadge?: (p: { count: number; text: string }) => ReactNode   // only while the count is above 0
renderHeader?: (p: NotificationCenterHeaderProps) => ReactNode     // the header row (see below)
renderTab?: (tab: InboxTabProps) => ReactNode
renderItem?: (item: InboxItem, now: number, props: NotificationItemProps) => ReactNode
renderLoading?: () => ReactNode
renderEmpty?: (p: { filter; tab; category }) => ReactNode
renderError?: (p: { more: boolean; error: Error; retry(): void }) => ReactNode // first page, or `more`
renderFooter?: (p: { href: string | undefined; close(): void }) => ReactNode
```

In React, keep `iconResolver` and the render props stable (module functions
or `useCallback`). They are called while rendering and the items are
memoized. A new one takes effect in the same render.

**The header row.** `renderHeader` replaces the title, "Mark all as read" and
the "More actions" menu. The tabs and the category chips stay below it, as in
inertiaui/notifications. It receives:

```
{ titleId, title, filter, tab, category, unread,
  canMarkAllRead, markAllRead(), markAllReadPending, canArchiveAll,
  archiveAll(), allowedActions, load(scope), close(), pauseMenu, pausedUntil,
  pausedText, pause(choice), resume() }
```

- Give your heading `id={titleId}`. It names the panel and its tab list.
- Show your own "Mark all as read" and "Archive all" only while
  `canMarkAllRead` and `canArchiveAll` are true. Neither is offered in the
  Snoozed list. `markAllRead()` and `archiveAll()` do nothing otherwise.
- The pause props are described with `<InboxHeader>` in
  [Custom UI](./custom-ui.md).

### Custom items without click handlers

Markup from `renderItem` (Vue: the `#item` slot) needs no click handlers for
the two things an item does. Mark the link `data-inbox-link` and each action
`data-inbox-action="<index>"`. The list (the panel's and the page's) then
handles the clicks as the built-in item does:

```tsx
renderItem={(item) => (
  <div className="flex gap-3 px-4 py-3">
    <a data-inbox-link href={item.url ?? undefined}>{item.title}</a>
    {item.actions.map((action, index) => (
      <button key={index} type="button" data-inbox-action={index}>{action.label}</button>
    ))}
  </div>
)}
```

- A click on `[data-inbox-link]` opens the item (`open(item, event)`): it
  marks the item read and visits its url through Inertia. A modified click is
  left to the browser (the link opens in a new tab) and still marks the item
  read.
- A click on `[data-inbox-action]` runs that action of `item.actions`
  (`runItemAction`). The action is locked while it runs, so a second click is
  swallowed. Its result is saved once it succeeded.
- `onItemClick` and `onAction` hear those clicks first and may
  `preventDefault()` them, exactly as for built-in items.
- A handler of your own that already dealt with the click is not doubled
  (`open(item, event)` prevents the default). Falling back to
  `<NotificationItem {...props} />` is handled once, by the item.
- The row's other controls stay yours. `data-inbox-toggle-read`,
  `data-inbox-toggle-archive` and `data-inbox-select` are only what the
  keyboard shortcuts look for.

### Take over clicks and the open state

This second bell shows the picked item on the page instead of opening it. It
also notes the last action run, and closes its panel from the page. Unread
items render as a plain link; the rest use the built-in item.

**React**

```tsx
import { useState } from 'react'
import {
  NotificationCenter,
  NotificationItem,
  type InboxItem,
  type NotificationItemProps,
} from 'adonis-inertia-notifications/react'

// A module function: render props stay stable.
function renderItem(item: InboxItem, _now: number, props: NotificationItemProps) {
  return item.readAt === null && item.url ? (
    <a href={item.url} data-inbox-link>
      {item.title}
    </a>
  ) : (
    <NotificationItem {...props} />
  )
}

export function PeekCenter() {
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<InboxItem | null>(null)
  const [lastAction, setLastAction] = useState<string | null>(null)

  return (
    <>
      <NotificationCenter
        view="peek"
        open={open}
        onOpenChange={setOpen}
        onItemClick={(event, item) => {
          event.preventDefault() // shown on this page, not visited
          setPicked(item)
          setOpen(false)
        }}
        onAction={(_event, item, index) => {
          setLastAction(`${item.actions[index]?.label} on “${item.title}”`)
        }}
        renderTrigger={({ count }) => `Peek (${count})`}
        renderItem={renderItem}
      />
      {picked && <p>Picked: {picked.title}</p>}
      {lastAction && <p>Last action: {lastAction}</p>}
    </>
  )
}
```

**Vue**

`ItemSlotProps` types the `item` slot's payload in a component of your own.

<!-- mirror: examples/vue/inertia/components/peek_center.vue -->

```vue
<script setup lang="ts">
import { ref } from 'vue'
import {
  NotificationCenter,
  NotificationItem,
  type InboxItem,
} from 'adonis-inertia-notifications/vue'

// `v-model:open`: the page reads whether the panel is open, and closes it.
const open = ref(false)
const picked = ref<InboxItem | null>(null)
const lastAction = ref<string | null>(null)

// `.prevent` takes the click over: the item is shown on this page, not visited.
function pick(_event: MouseEvent, item: InboxItem) {
  picked.value = item
  open.value = false
}

// Not prevented: the action runs as usual, and the page notes it.
function noted(_event: MouseEvent, item: InboxItem, index: number) {
  lastAction.value = `${item.actions[index]?.label} on “${item.title}”`
}
</script>

<template>
  <NotificationCenter v-model:open="open" view="peek" @item-click.prevent="pick" @action="noted">
    <!-- The bell's content: the count the badge would show. -->
    <template #trigger="{ count }">Peek ({{ count }})</template>
    <!-- Unread items as a plain link (`data-inbox-link` opens them), the rest built in. -->
    <template #item="{ item, props }">
      <a v-if="item.readAt === null && item.url" :href="item.url" data-inbox-link>
        {{ item.title }}
      </a>
      <NotificationItem v-else v-bind="props" />
    </template>
  </NotificationCenter>
  <p v-if="picked">Picked: {{ picked.title }}</p>
  <p v-if="lastAction">Last action: {{ lastAction }}</p>
</template>
```

### Load the panel later

The panel brings the lists, the header and the items: most of what the
inbox weighs. A first screen can show a bell of its own with
[`useCounts`](#a-bell-of-your-own-usecounts) and load the center when the
user points at the bell or clicks it. The module that brings the center
starts the `inbox` part, so the first screen lists `counts` and `item`
without `inbox` (see [Pick the parts](./getting-started.md#pick-the-parts)).

**React**

<!-- mirror: tests/types/readme/lazy_center.ts -->

```ts
// inertia/components/lazy_center.ts
import { getNotificationsClient } from 'adonis-inertia-notifications/client'
import { inbox } from 'adonis-inertia-notifications/client/inbox'

// Starts the lists when this module loads. A later load does nothing.
getNotificationsClient()?.use(inbox())

export { NotificationCenter as default } from 'adonis-inertia-notifications/react/inbox'
```

<!-- mirror: tests/types/readme/lazy_bell.tsx -->

```tsx
// inertia/components/bell.tsx
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useCounts } from 'adonis-inertia-notifications/react/counts'

const loadCenter = () => import('./lazy_center')
const NotificationCenter = lazy(loadCenter)

export function Bell() {
  const { counts, signedOut } = useCounts()
  const [wanted, setWanted] = useState(false)
  const [open, setOpen] = useState(false)
  if (signedOut) return null

  // The center's badge counts the unseen ones by default: show the same.
  const bell = (
    <button
      type="button"
      onPointerEnter={() => void loadCenter()}
      onFocus={() => void loadCenter()}
      onClick={() => {
        setWanted(true)
        setOpen(true)
      }}
    >
      Notifications
      {counts.unseen > 0 && <span className="badge">{counts.unseen}</span>}
    </button>
  )
  if (!wanted) return bell
  return (
    <Suspense fallback={bell}>
      <Center open={open} onOpenChange={setOpen} />
    </Suspense>
  )
}

// Mounts with the module, and puts the focus on the center's own bell: the
// plain one the user pressed is gone.
function Center(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('[data-inbox-bell]')?.focus()
  }, [])
  return (
    <span ref={box} style={{ display: 'contents' }}>
      <NotificationCenter {...props} href="/notifications" />
    </span>
  )
}
```

- Pointing at the bell, or focusing it, loads the module ahead of the click.
- The click mounts the center open. Until the module is there, the plain bell
  shows.
- The plain bell counts what the center's badge counts: `unseen` by default.
  With `count="unread"` on the center, show `counts.unread` in both.
- The center's bell takes the place of the plain one, so the focus moves to
  it (`[data-inbox-bell]`). Without that, a bell opened from the keyboard
  leaves the focus on the page.
- `use()` skips a part already running, so the module can load twice
  (hot reload, two bells).
- On the server `getNotificationsClient()` is `null` and nothing starts. The
  plain bell is what the first paint shows.

**Vue**

```ts
// inertia/components/lazy_center.ts
import { getNotificationsClient } from 'adonis-inertia-notifications/client'
import { inbox } from 'adonis-inertia-notifications/client/inbox'

getNotificationsClient()?.use(inbox())

export { NotificationCenter as default } from 'adonis-inertia-notifications/vue/inbox'
```

```vue
<!-- inertia/components/Bell.vue -->
<script setup lang="ts">
import { nextTick, ref, shallowRef, type Component } from 'vue'
import { useCounts } from 'adonis-inertia-notifications/vue/counts'

const loadCenter = () => import('./lazy_center')

const { counts, signedOut } = useCounts()
const center = shallowRef<Component>()
const open = ref(false)
const box = ref<HTMLElement>()

async function openCenter() {
  center.value = (await loadCenter()).default
  open.value = true
  // The plain bell is gone: the focus goes to the center's own.
  await nextTick()
  box.value?.querySelector<HTMLElement>('[data-inbox-bell]')?.focus()
}
</script>

<template>
  <span v-if="!signedOut" ref="box" style="display: contents">
    <component :is="center" v-if="center" v-model:open="open" href="/notifications" />
    <button
      v-else
      type="button"
      @pointerenter="loadCenter()"
      @focus="loadCenter()"
      @click="openCenter"
    >
      Notifications
      <span v-if="counts.unseen > 0" class="badge">{{ counts.unseen }}</span>
    </button>
  </span>
</template>
```

### Server rendering of the bell

The bell renders on the server. With `<NotificationsProvider>` (see
[Getting started](./getting-started.md)) it renders the page's count and the
counted name there too, so the badge is in the first paint. The panel renders
only in the browser, through a portal into an element of its own. That
element moves into an open modal `<dialog>` around the bell.

### Find the bell's parts in tests

| Selector                                                                  | Part                                                            |
| ------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `[data-inbox-title]`                                                      | An item's title. It starts with a screen-reader-only "Unread:". |
| `[data-inbox-bell]`, `[data-inbox-badge]`                                 | The bell and its badge                                          |
| `[data-inbox-panel]`, `[data-inbox-scroller]`, `[data-inbox-list]`        | The panel, its scrolling box, the list                          |
| `[data-inbox-empty]`, `[data-inbox-error]`, `[data-inbox-retry]`          | The empty state, the error state, "Try again"                   |
| `[data-inbox-more-failed]`                                                | A failed next page                                              |
| `[data-inbox-show-new]`                                                   | The "N new" button                                              |
| `[data-inbox-action-error]`                                               | The failed-action message                                       |
| `[data-inbox-view-all]`                                                   | The footer link                                                 |
| `[data-inbox-snooze]`, `[data-inbox-snooze-options]`, `[data-inbox-snooze-option="tomorrow"]` | An item's snooze button, its times, one time |
| `[data-inbox-snoozed-until]`                                              | When a snoozed item comes back                                  |
| `[data-inbox-snooze-status]`                                              | The live region of the snooze times                             |
| `[data-inbox-mute]`, `[data-inbox-muted]`                                 | The mute button, the muted note                                 |
| `[data-inbox-actors]`                                                     | The actors                                                      |
| `[data-inbox-batch-snooze-options]`, `[data-inbox-batch-snooze-option="<key>"]` | The selection bar's snooze times                          |

## Show every notification on a page: `<NotificationList>`

Every notification on a page of its own. It has the header (tabs and category
chips as real links, "Mark all as read", "Archive all"), the list with day
headings and infinite scroll, a "N new" button for arrivals while the page is
scrolled down, and a selection bar that stays at the bottom of the window.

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

To render the first page of rows on the server too, see
[Render the first page on the server](#render-the-first-page-on-the-server).

### What the list page does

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
  [Keyboard](#keyboard): J/K, U/E, H, X, Enter; Escape does nothing here. The
  failed-action message is cleared when the page unmounts.

### NotificationList props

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

### Render the first page on the server

Return `inbox.page(ctx)` from the route and hand its props to the list as
they are. Without `initial`, the server renders only the header and the
loading state.

**React**

```tsx
// controller
return inertia.render('notifications', await inbox.page(ctx))

// page
// The page's props as the browser gets them (`notifications` is `{ data }`).
// JSON-shaped, so the page types AdonisJS generates accept `inbox.page()`.
import type { NotificationListPageProps } from 'adonis-inertia-notifications/react'

export default function Notifications(props: NotificationListPageProps) {
  return <NotificationList initial={props} />
}
```

**Vue**

The controller is the same.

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

- `inbox.page(ctx, { perPage: 30 })` sets the size of that first page.
- Server-rendered rows and relative times need the provider (its `now`).
  Without the provider the list falls back to the store's counts.
- The list takes the rows when their scope is the url's and the url has no
  cursor. It shows them without a request and continues from `nextCursor`.
  A `?cursor=` points into the list, not at its top: the list then loads its
  first page and drops the cursor from the url.

How `inbox.page()` and the reuse of its rows work in detail is in
[Details and limits](#details-and-limits).

### Pick what scrolls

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

### Keep sticky parts below your header

The day headings, the "N new" button and the selection bar stick to the
window, or to the box that scrolls the list. Set `--inbox-sticky-top` and
`--inbox-sticky-bottom` (both `0px` by default) to the height of the app's own
sticky header and footer. Set them on the page or on any ancestor of the list.

Sticky positioning is the browser's: it sticks to the nearest ancestor with a
non-visible overflow, even one that does not scroll. So an
`overflow-x: hidden` wrapper around the list stops these parts from sticking.
Use `overflow-x: clip` on it instead: it clips without becoming a scroll
container.

### Pages without the inbox prop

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

### Find the page's parts in tests

The page's parts are `[data-inbox-page]`, `[data-inbox-day]`,
`[data-inbox-list]` (one per day), `[data-inbox-load-more]` and
`[data-inbox-sentinel]`, plus the
[panel's parts](#find-the-bells-parts-in-tests).

## Arrival toasts

A notification that arrives in real time shows a toast when its message asked
for one (`InboxMessage.toast('success')`, see [Sending](./sending.md)). This
is the `arrivalToasts` part (`/client/arrival-toasts`, in `allParts()`), and
its `mode` sets which arrivals show a toast: `arrivalToasts({ mode: 'all' })`,
or `allParts({ arrivalToasts: 'all' })`.

| Value                   | Toasts shown                                                          |
| ----------------------- | --------------------------------------------------------------------- |
| `'requested'` (default) | Only for messages that asked for one                                  |
| `'all'`                 | For every unread arrival; a `default` toast when none was asked for   |
| `'none'`                | None                                                                  |

`configure({ arrivalToasts })` changes it at runtime. An item already read or
archived shows no toast.

**What the toast shows.** The item's title, body, icon and actor avatar, and
its actions. Without actions it shows a "View" link to the item's url
(`inbox_toast_view`, with `inbox_toast_view_alt` for screen readers).

**Running an action.**

- Running one marks the item read. An action that declares a `result`
  completes the item once it succeeded, as in the panel.
- A modified or middle click on a link action is the browser's (a new tab).
  It still marks the item read, and completes it when the action has a
  result.
- While an action of the toast runs, the item is locked (`pendingActions`).
  Its row in the panel shows it busy and runs nothing.
- While the row's action runs, the toast shows its actions disabled
  (`toast.locked`, live) and runs nothing.
- The lock is released however the run ends: success, failure, a cancelled
  visit, an error, or the toast closing meanwhile.

**The toast follows its notification.**

- It closes when the notification is deleted or retracted, here, in another
  tab or on the server.
- It takes the new text when the notification is edited.
- It stays when the notification is read or archived, as in
  inertiaui/notifications.
- When the inbox becomes someone else's (a logout, another user or tenant),
  every arrival toast closes. An action still running from one does not
  touch the next user's inbox.

**Toast ids.** The toast's id is the item's id.

- A toast the server flashed for the same notification with that id
  (`ctx.toast.success(...).id(notification.id)`) is kept rather than shown
  twice.
- When the item moves to the top under a new id (a `key()` re-send, a
  collapse, a wake), the old id's toast closes at once and the new one shows.
  A snoozed item's toast closes.

**Server toasts tied to an item.** A toast the server sends with the id of an
item a list shows (`ctx.toast.success(...).id(notification.id)`) is treated as
that notification's toast. Its actions mark the item read and complete it, and
it follows the notification as above. Only ids the inbox already lists count.
Give such a toast the item's own actions: same label, url and method, in the
same order. An action that is not the item's action at its index marks the
item read but never completes it nor locks it. A flashed toast only reaches
the client through a page visit, or a response whose headers it reads
(`fetch`/XHR).

**With the panel open.** While a `<NotificationCenter>` panel is open no
arrival toast shows, because the panel lists the item. Opening the panel
closes the arrival toasts on screen, except one whose action is running.
A panel of your own does the same with `openPanel` (see
[Build your own notification UI](./custom-ui.md#hold-arrival-toasts-while-your-panel-is-open)).

## Failed inbox actions

An inbox action that fails (a read, an archive, an action's result that could
not be saved) lands in `actionError`.

- A list on screen shows it in its banner: a mounted `<NotificationList>`, or
  a `<NotificationCenter>` whose panel is open. The message is
  "The notification could not be updated." until dismissed
  (`clearActionError()`).
- `actionError` belongs to the store, so every list shows the same message.
  Closing the panel clears it.
- When no list is on screen, as with an action run from an arrival toast
  while the panel is closed, the client raises an error toast with the same
  text (`inbox_update_failed`), as inertiaui/notifications does.
- It is one toast: a second failure while it is open replaces it.
- A failure a toast already told is left out of the banner of a list that
  shows up later, so it is never said twice.
- A failed "seen" report raises no toast. The seen tracker sends those on its
  own as rows come into view, so the user did nothing that failed.

A list of your own that renders `actionError` says so with
`claimActionErrors(inbox)`. While the claim is held, no toast is raised. It
is exported from `./react`, `./vue` and `./client`.

**React**

```tsx
const inbox = getNotificationsClient()!.inbox!
useEffect(() => claimActionErrors(inbox), [inbox])
```

**Vue**

```ts
import { onMounted, onUnmounted } from 'vue'
import { claimActionErrors, getNotificationsClient } from 'adonis-inertia-notifications/vue'

let release: (() => void) | undefined
onMounted(() => (release = claimActionErrors(getNotificationsClient()!.inbox!)))
onUnmounted(() => release?.())
```

## Pause in the header and the bell

With `pause` in the config, the header of the panel and of the list page
offers a pause menu, a "Notifications paused until …" line with a **Resume**
button, and the bell is marked paused. Without it, none of this shows. The
menu, the focus, the announcements and the test selectors are on
[The pause on screen](./preferences-and-pause.md#the-pause-on-screen).

## Keyboard

In the panel and on the list page:

| Key                         | Where                          | What it does                                                                                                                                         |
| --------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| <kbd>J</kbd> / <kbd>K</kbd> | the panel, the list, an item   | Next / previous item. Focus moves; it starts at the first item.                                                                                      |
| <kbd>↓</kbd> / <kbd>↑</kbd> | an item                        | Next / previous item.                                                                                                                                |
| <kbd>U</kbd>                | an item                        | Mark read / unread, only when the item shows that control.                                                                                           |
| <kbd>E</kbd>                | an item                        | Archive / move to the inbox, only when shown. Never deletes.                                                                                         |
| <kbd>H</kbd>                | an item                        | Snooze: opens its snooze times, which take the focus. Only while snoozing is allowed. See below.                                                     |
| <kbd>X</kbd>                | an item                        | Check / uncheck it, only while items are selectable.                                                                                                 |
| <kbd>Enter</kbd>            | an item                        | Open it: mark read and visit its url.                                                                                                                |
| <kbd>Escape</kbd>           | the panel                      | Close the panel and put focus back on the bell. It stops there: a modal around the bell stays open, and so does a menu's parent.                    |
| <kbd>Escape</kbd>           | a nested menu ("More actions") | Close the menu only.                                                                                                                                 |
| <kbd>F8</kbd>               | anywhere                       | Focus the newest toast (the Toaster's `hotkey`).                                                                                                     |
| <kbd>Escape</kbd>           | a focused toast                | Dismiss that toast only.                                                                                                                             |

About <kbd>H</kbd>: <kbd>Escape</kbd> closes only the snooze times. One set of
times is open on the page at a time: opening another, or the focus leaving
the row, closes it. In the Snoozed list, or on a snoozed item, <kbd>H</kbd>
unsnoozes at once.

These keys are left alone:

- keys typed into fields, on the tabs or inside a menu;
- keys another listener already handled;
- keys with <kbd>Ctrl</kbd>, <kbd>Alt</kbd> or <kbd>Meta</kbd>.

<kbd>Enter</kbd> and the arrows keep their usual meaning on the buttons and
links inside an item. On the list page <kbd>Escape</kbd> does nothing.

<kbd>Tab</kbd> stops at one item, with its buttons and links: the first
item, or the last one focused. Moving with <kbd>J</kbd>/<kbd>K</kbd>, the
arrows or a click brings the tab stop along, so the rest of the page is one
<kbd>Tab</kbd> past the list however long it is. When that item leaves, the
item now in its place takes the tab stop. This holds for an item drawn with
`renderItem` (a slot in Vue) too.

## Accessibility

- **The bell** is a real `<button>` with `popovertarget`,
  `aria-haspopup="dialog"` and `aria-controls`. Its name carries the count
  ("Notifications, 3 new", `inbox_bell_new`); the badge is `aria-hidden`.
- **The panel** is a `popover="auto"` `role="dialog"` named by its title. It
  takes focus when it opens. The first control is not focused, so a stray
  <kbd>Enter</kbd> does nothing. It gives focus back to the bell when it
  closes with <kbd>Escape</kbd>. It closes when focus leaves it, so a field
  outside it (in a modal around the bell, say) never holds focus while it is
  open. Its list is the `tabpanel` of the selected tab.
- **Items** are focusable rows with real DOM focus (no
  `aria-activedescendant`). An unread one starts with a screen-reader-only
  "Unread:" (`inbox_unread_state`). Each control is named after its action
  and the item ("Archive: Invoice paid"). Tooltips are visual only when the
  control's name already says it.
- **The list page** renders its tabs and chips as links with
  `aria-current="page"`, and each day as an `h2` that names the list of that
  day.
- **Snooze times.** The snooze button (<kbd>H</kbd>) is a disclosure, with
  `aria-expanded` and `aria-controls`. It opens a `role="group"` of buttons,
  named by `inbox_snooze_until`, whose first button takes the focus.
  <kbd>Tab</kbd> moves between the times; the arrow keys are not part of this
  pattern. <kbd>Escape</kbd> closes only the group and puts the focus back on
  the button. One group is open on the page at a time. The selection bar's
  batch times follow the same rules.
- **Stale snooze times.** When a time chosen after the group sat open has
  gone by, fresh times replace the stale ones. A polite live region in the
  group (`[data-inbox-snooze-status]`) says so
  (`inbox_snooze_times_updated`).
- **Busy rows.** A change waiting for the server marks its row, and the
  control that was pressed, `aria-busy` only after 300 ms. So a quick answer
  never makes a screen reader announce a busy state.
- **Muted threads.** The mute button is named after the action and the item
  ("Mute thread: …", "Unmute thread: …"). A muted item shows a text note
  ("Thread muted", `inbox_muted`) with a decorative icon.
- **Actors.** The stacked avatars are `aria-hidden`. Their text alternative
  is the actors line next to them ("Sophie and 3 others",
  `inbox_actors_and_others`).
- **Live regions.** The selection count is polite. Toasts are announced as
  plain text, errors assertively (see
  [Keyboard and screen readers in the toasts](#keyboard-and-screen-readers-in-the-toasts)).
  A failed action shows a `role="alert"` message above the list.
- **Motion.** With reduced motion the panel and the toasts fade instead of
  sliding.
- **Narrow screens** (< 40rem). The panel is a sheet at the bottom. Bottom
  toasts move to the top meanwhile, so they never cover its controls.

## Error toasts for failed requests

With `errorToasts` on, a failed request through Inertia's http client shows
an error toast. For a visit, the toast takes the place of Inertia's error
dialog. This covers Inertia visits (`runAction` visits included: they go to
your app's urls), `useHttp` and the `http` helpers.

Error toasts are off by default, as in inertiaui/notifications. The
recommended setup turns them on in production only:

```ts
toasts({ errorToasts: import.meta.env.PROD }) // or allParts({ errorToasts: import.meta.env.PROD })
```

The reasons:

- In development, Inertia's dialog shows the AdonisJS error page of a 500,
  which a toast would hide.
- An app that turns them on must render the toasts (`useToasts()` or a
  `<Toaster>`). Without a renderer, the failure would disappear silently
  instead of showing the dialog.

You can also switch them at runtime with `configure()`, without creating the
client again (a Storybook story, a settings page). The previous listeners are
removed first:

```ts
getNotificationsClient()!.configure({ errorToasts: true })
```

### Choose the texts and the statuses

The texts come from the `error_toast_` translations (`setTranslations()`, see
[Translations and icons](./translations-and-icons.md)). Every server error
shares the `error_toast_5xx` key and its `error_toast_5xx_description`.

| Key       | Default title                | Covers                                                      |
| --------- | ---------------------------- | ----------------------------------------------------------- |
| `403`     | This action is unauthorized. | 403                                                         |
| `419`     | This page has expired.       | 419 (CSRF token or session expired)                         |
| `429`     | Too many requests.           | 429                                                         |
| `default` | Something went wrong.        | every 5xx (500, 503…) without an entry of its own           |
| `network` | You appear to be offline.    | a request that got no answer at all                         |
| any other | (none)                       | that status, once you give it an entry (`404: 'Not found'`) |

An entry is a title, `{ title, description }`, or `false`. `false` leaves that
status to Inertia, even a 5xx that `default` would cover. As in
inertiaui/notifications, the status's own entry always wins:

```ts
toasts({ errorToasts: true }) // the defaults
toasts({
  errorToasts: {
    419: 'Your session expired. Refresh the page.', // on, with this title
    403: { title: 'Not allowed', description: 'Ask an admin for access.' },
    404: 'This page no longer exists.', // a status not covered by default
    503: false, // leaves 503 to Inertia's dialog
  },
})
```

### What shows an error toast and what does not

- Other statuses without an entry (404, 422, a bare 409) keep Inertia's
  behaviour: validation errors (422) show next to the form fields. A 409
  asset version mismatch is a full reload Inertia does on its own, and never
  toasts.
- An Inertia page answered with an error status (your own error page)
  renders as usual, without a toast.
- `network` means the request got no answer (Inertia's `ERR_NETWORK`). Other
  errors thrown while a visit is handled (a stale chunk after a deploy, a
  throwing `onSuccess`, a render error) do not show it.
- When the server sent toasts with the failure, they take the place of the
  error toast. The dialog still stays away.
- A visit shows one toast. It comes from the http client's failure;
  Inertia's `httpException` event only keeps the dialog away. A visit whose
  own `onHttpException` returns `false` still gets the toast.
- A prefetch that fails shows an error toast too, as in
  inertiaui/notifications.
- Each text has a fixed id, so a failure repeated while its toast is open
  updates that toast instead of stacking another. Error toasts stay open
  until dismissed (`toasts.persistentErrors`).
- The inbox's own requests never toast. See
  [Inbox requests and error toasts](#inbox-requests-and-error-toasts).

## Details and limits

### Vue: address changes and `<KeepAlive>`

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

### Staying in place on background reloads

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

### What `inbox.page()` returns and when its rows are reused

`inbox.page()` reads `?filter=`, `?tab=` and `?category=` like the list and
returns `{ filter, tab, category, notifications, nextCursor, revision,
latest, visible }`.

`latest` and `visible` are the inbox's arrival marks (see `counts.latest` and
`counts.visible` in the [Reference](./reference.md)), read before the rows.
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
[Custom UI](./custom-ui.md).

### Inbox requests and error toasts

The inbox's own requests never show an error toast. The inbox exposes its
failures in `error` (loads, per view) and `actionError` (actions). They are
told apart by the error object Inertia's client throws back to the caller, so
an app request to the same url at the same moment still toasts. While an
inbox request is in flight, any failure waits up to 10 s for it to settle
before it is reported.

Two cases can still let a failure of the inbox show a toast:

- an app `http.onError` handler that throws: the inbox's request then
  rejects with that handler's error, not the original one, so the inbox
  cannot claim it;
- app `http.onError` handlers that take longer than 10 s in total: the wait
  ends and the failure is reported.

A custom http client must rethrow the same error object it passed to
`http.processError()`, as Inertia's XHR and axios clients do. Otherwise
failures of the inbox may toast too.

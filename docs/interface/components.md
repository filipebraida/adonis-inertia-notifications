---
title: Ready-made components
---

# Ready-made components

The package ships styled components for the toasts, the bell and the page
with every notification. Use them when you want a working notification UI
without writing your own markup. They are styled with Tailwind and adapted
from [inertiaui/notifications](https://github.com/inertiaui/notifications).

Every component exists in `adonis-inertia-notifications/react` and in
`adonis-inertia-notifications/vue`, with the same names, props and defaults.
Each also has a smaller entry of its own, and reads one part of the client,
which `initNotifications()` must start (see
[Entries and parts](../start/app-setup.md#entries-and-parts)).

| Component                                                    | What it is                                         | Where it is documented                                                              |
| ------------------------------------------------------------ | -------------------------------------------------- | ----------------------------------------------------------------------------------- |
| [`<Toaster>`](./toaster.md#show-toasts-toaster)                          | The toasts. Render one, next to `<App>`.           | This page                                                                           |
| [`<NotificationCenter>`](./bell.md)   | The bell and its panel, in your layout's header.   | This page                                                                           |
| [`<NotificationList>`](./notifications-page.md#show-every-notification-on-a-page-notificationlist) | Every notification, on a page of its own. | This page                                                                    |
| `<NotificationsProvider>`                                    | Wraps the app in both entries, so the server renders the inbox as the page's props describe it. | [Getting started](../start/getting-started.md)  |
| `<NotificationPreferences>`                                  | The user's preferences table, on a settings page.  | [Preferences and pause](../people/preferences.md)                                 |
| `<NotificationHoursEditor>`                                  | The editor of the user's notification hours.       | [Digests and notification hours](../people/digests.md)                            |
| `<PushDevices>`                                              | The web push control on its own.                   | [Web push](../delivery/web-push.md)                                                           |
| `<NotificationItem>`, `<ItemGroup>`, `<InboxHeader>`, `<SelectionBar>`, `useSelection` | Building blocks for a layout of your own. | [Custom UI](./build-your-own.md)                                               |

How to install the styles and how to write the app entries (React, Vue, SSR)
is in [Getting started](../start/getting-started.md). Texts, locales and icons are in
[Translations and icons](./texts.md).

The components read the client's stores. A notification read in the panel
shows as read on the page, in another tab and on another device at once. For
markup that is entirely your own, use the hooks and composables in
[Custom UI](./build-your-own.md).

They need `tailwind-merge`, a peer dependency most Tailwind and shadcn apps
already have (`npm i tailwind-merge` otherwise).

## The shortest setup

Render one `<Toaster>` next to `<App>` and one `<NotificationCenter>` in your
layout's header.
The entries below show only where the Toaster goes. The full entries, with
`initNotifications()`, `<NotificationsProvider>` and hydration for server
rendering, are in
[Set up the app entries](../start/getting-started.md#set-up-the-app-entries).

<!-- react -->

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

<!-- vue -->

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

<!-- /framework -->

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

Two more Vue facts are in [Vue: address changes and `<KeepAlive>`](./notifications-page.md#vue-address-changes-and-keepalive).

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

## Pause in the header and the bell

With `pause` in the config, the header of the panel and of the list page
offers a pause menu, a "Notifications paused until …" line with a **Resume**
button, and the bell is marked paused. Without it, none of this shows. The
menu, the focus, the announcements and the test selectors are on
[The pause on screen](../people/pause-snooze-mute.md#the-pause-on-screen).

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
  [Keyboard and screen readers in the toasts](./toaster.md#keyboard-and-screen-readers-in-the-toasts)).
  A failed action shows a `role="alert"` message above the list.
- **Motion.** With reduced motion the panel and the toasts fade instead of
  sliding.
- **Narrow screens** (< 40rem). The panel is a sheet at the bottom. Bottom
  toasts move to the top meanwhile, so they never cover its controls.

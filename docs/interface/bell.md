---
title: The bell
description: "The NotificationCenter component: the bell, its panel, its props, and how to replace its parts."
---

# The bell: `<NotificationCenter>`

A bell that opens a panel with the user's notifications. Render it in your
layout's header, as in [The shortest setup](./components.md#the-shortest-setup). The
`<Toaster>` is not in the header: it sits next to `<App>`, in the entries.

## What the bell and the panel do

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
  [Failed inbox actions](./error-toasts.md#failed-inbox-actions).
- **Selection.** The selection bar shows while items are selected
  (`selectable` in the config). Closing the panel clears the selection. After
  a batch, focus goes back to the list.
- **The footer.** `href` adds a "View all notifications" link. A plain click
  on it is an Inertia visit.
- **Without the Popover API** the bell is a plain link to `href`, and the
  page takes the panel's place. Without `href` it is an `aria-disabled`
  button.

See [Keyboard](./components.md#keyboard) for the shortcuts and [Accessibility](./components.md#accessibility)
for the roles and names.

## NotificationCenter props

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

## Two bells on one page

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

## Replace parts of the panel

Each render prop replaces one part. In Vue each one is a slot with the same
argument (see [React props and Vue slots and events](./components.md#react-props-and-vue-slots-and-events)).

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
- The pause props are described with [`<InboxHeader>`](./building-blocks.md#inboxheader).

## Custom items without click handlers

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

## Take over clicks and the open state

This second bell shows the picked item on the page instead of opening it. It
also notes the last action run, and closes its panel from the page. Unread
items render as a plain link; the rest use the built-in item.

<!-- react -->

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

<!-- vue -->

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

<!-- /framework -->

## Load the panel later

The center does it on its own. The bell is in the first screen's bundle; the
panel, with the lists, the header and the items, is a chunk your bundler
splits off. The bell fetches it when the user points at it, focuses it or
clicks it:

- A click before the chunk is there opens the panel once it is, on the same
  bell, which keeps the focus.
- If the fetch fails (a deploy replaced the chunk), the bell stays and the
  next click fetches again.
- `open` set to `true` (`v-model:open` in Vue) fetches it too.
- The `inbox` part starts with the panel: the first screen lists `counts`
  and `item` without `inbox` (see
  [Pick the parts](../start/getting-started.md#pick-the-parts)).

## Server rendering of the bell

The bell renders on the server. With `<NotificationsProvider>` (see
[Getting started](../start/getting-started.md)) it renders the page's count and the
counted name there too, so the badge is in the first paint. The panel renders
only in the browser, through a portal into an element of its own. That
element moves into an open modal `<dialog>` around the bell.

## Find the bell's parts in tests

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

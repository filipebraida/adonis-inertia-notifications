---
title: Building blocks
description: Build a list from NotificationItem, ItemGroup, InboxHeader and SelectionBar.
---

# Build a list from the building blocks

The notification center and the notifications page are built from
`<NotificationItem>`, `<ItemGroup>`, `<InboxHeader>` and `<SelectionBar>`.
Use them in a list of your own. The panel and the page themselves are described in
[The bell](./bell.md) and [The notifications page](./notifications-page.md).
The items come from [`useNotifications`](./use-notifications.md) and the
checkboxes from [`useSelection`](./use-notifications.md#select-items-with-useselection).

## Render items with `<NotificationItem>` and `<ItemGroup>`

<!-- react -->

**React**

```tsx
import { ItemGroup, groupItems, useNotifications } from 'adonis-inertia-notifications/react'

function Inbox({ now }: { now: number }) {
  const { items } = useNotifications({ view: 'page' })
  return (
    <ul data-inbox-list="">
      {groupItems(items).map((group) => (
        <ItemGroup key={group.key} group={group} now={now} />
      ))}
    </ul>
  )
}
```

<!-- vue -->

**Vue**

```vue
<script setup lang="ts">
import { computed } from 'vue'
import { ItemGroup, groupItems, useNotifications } from 'adonis-inertia-notifications/vue'

defineProps<{ now: number }>()
const { items } = useNotifications({ view: 'page' })
// Computed: each call of groupItems builds new groups.
const groups = computed(() => groupItems(items.value))
</script>

<template>
  <ul data-inbox-list="">
    <ItemGroup v-for="group in groups" :key="group.key" :group="group" :now="now" />
  </ul>
</template>
```

<!-- /framework -->

In a real React list, memoize the groups:
`useMemo(() => groupItems(items), [items])`. Each call builds new groups,
which renders every group again.

**What `<NotificationItem item now />` renders**, in order:

- An avatar (a safe `actor.avatar`). Else the item's `icon` from `icons` /
  `iconResolver` / `setIconResolver`. Else the actor's initials. Else a
  bell.
- The title: a link only when `itemHref(item)` accepts its url. It starts
  with a screen-reader-only "Unread:" on unread items, so in tests query
  the title by `[data-inbox-title]`, not by its text.
- The body, and the image (rooted path or http(s) only).
- A `<time>`: relative text, with the full date in `title`. While the item
  is snoozed, "Snoozed until Tue 9:00 AM" takes its place.
- Its actions. Once one completed: `item.result.message`, else
  `inbox_result_done`.
- The controls: read/unread, snooze/unsnooze, mute/unmute,
  archive/unarchive and delete, in that order.

**What `<ItemGroup group now />` renders:** the focusable list item
(`[data-inbox-item][data-inbox-id]`) of an item. For a group from
`groupItems(items)` (items that share `group`, gathered at the place of the
newest one), it puts the others behind a "Show N more" toggle
(`aria-expanded`, `aria-controls`).

Props (React names; in Vue the callbacks are events, see below):

| Prop                                       | On               | Description                                                                                                       |
| ------------------------------------------ | ---------------- | ----------------------------------------------------------------------------------------------------------------- |
| `item`                                     | item             | The `InboxItem`.                                                                                                  |
| `group`                                    | group            | An `InboxGroup` from `groupItems(items)`.                                                                         |
| `now`                                      | both             | The current time in ms. See below.                                                                                |
| `locale`                                   | both             | Sets the `Intl` formats. A locale `Intl` rejects falls back to the default one.                                   |
| `allowedActions`                           | both             | The controls to offer. Default: the inbox state's.                                                                |
| `filter`                                   | both             | The list's filter. In `'snoozed'` the snooze button unsnoozes.                                                    |
| `snooze`                                   | both             | `(now: Date) => SnoozeOption[]`: the times it offers (`snoozeOptions` by default).                                |
| `selectable`, `selected`                   | item             | Add a checkbox named "Select: {title}".                                                                           |
| `selectable`, `selectedIds`                | group            | The checkboxes, with `useSelection().selectedIds`.                                                                |
| `labels`                                   | both             | `InboxItemLabels`: replace the translations (see below).                                                          |
| `classes`                                  | both             | `InboxClasses` (`item`, `media`, `title`, `body`, `actors`, `time`, `action`, `result`, `control`), merged over the built-in classes. |
| `icons`, `iconResolver`                    | both             | Icons by name, or a resolver.                                                                                     |
| `onItemClick(event, item)`                 | both             | Runs before the item opens. See below.                                                                            |
| `onAction(event, item, index)`             | both             | Runs before an action. See below.                                                                                 |
| `onSelect(selected, item)`                 | item             | The checkbox changed.                                                                                             |
| `onSelect(id, selected)`                   | group            | The checkbox of one of its items changed.                                                                         |
| `renderItem(item, now, props)`             | group            | Your own item. It may fall back to the built-in one with `<NotificationItem {...props} />`.                       |
| `itemRef(item)`                            | group            | Hands each list item to the [seen tracker](./arrivals.md#mark-items-seen-as-the-user-scrolls). Return the same callback for an id.                                    |

The signatures and the helpers, for reference:

```ts
// Props of <NotificationItem> (all memo-friendly: keep the objects and callbacks stable)
onItemClick?: (event: MouseEvent, item: InboxItem) => void
onAction?: (event: MouseEvent, item: InboxItem, index: number) => void
onSelect?: (selected: boolean, item: InboxItem) => void

// Props of <ItemGroup>, on top of the item's
selectedIds?: ReadonlySet<string> // useSelection().selectedIds
onSelect?: (id: string, selected: boolean) => void
renderItem?: (item: InboxItem, now: number, props: NotificationItemProps) => ReactNode
itemRef?: (item: InboxItem) => Ref<HTMLLIElement> | undefined

// Props of <NotificationItem> for snoozing
filter?: InboxFilter // the list's: in 'snoozed' the snooze button unsnoozes
snooze?: (now: Date) => SnoozeOption[] // the times it offers (snoozeOptions by default)

// Helpers (./client and ./react)
itemControls(item, allowedActions, { filter?, now }): {
  read: 'read' | 'unread' | null
  snooze: 'snooze' | 'unsnooze' | null // null in the archive or when not allowed
  mute: 'mute' | 'unmute' | null // null without a group or when not allowed
  archive: 'archive' | 'unarchive' | null
  delete: boolean
}
runItemControl(inbox, control, idOrItem, until?): Promise<void> // 'delete' runs remove(); snooze needs until, mute the item
runItemAction(inbox, item, index, bindings, event?): Promise<void>
snoozeOptions(labels, now): SnoozeOption[] // { key, label, until }: later today (if now + 3 h is still today), tomorrow at 9:00, next Monday at 9:00 (not when Monday is tomorrow)
snoozeTime(until, now, locale, timeZone?): string // "9:00 AM" today, "Tue 9:00 AM" otherwise, "Mon, Nov 23, 9:00 AM" on a later day with today's weekday or 6+ calendar days ahead (and the year when not this one), in `timeZone` (its calendar days too) or else the browser's zone
stackedActors(item): InboxActor[] // the 3 newest actors, for stacked avatars
actorsText(labels, item): string | undefined // "Sophie and 3 others"; undefined for fewer than 2 actors
```

**Vue.** The same props exist. The callbacks are events with the same
arguments: `item-click(event, item)` and `action(event, item, index)` on both,
`select(selected, item)` on the item and `select(id, selected)` on the
group. `@item-click.prevent` works like `event.preventDefault()`; either
must happen before the listener's first `await`. `renderItem` is the
group's `#item` slot, which receives `{ item, now, props }`: fall back with
`<NotificationItem v-bind="props" />`. `itemRef` returns a function ref.

How the item behaves:

- **Controls** come strictly from `allowedActions` (the inbox state's, or
  the `allowedActions` prop): what the server does not allow never shows.
  Nothing of snooze or mute renders while `allowedActions` lacks it.
  `itemControls` and `runItemControl` do the same for a custom item.
- **A click on the item** runs `open(item, event)`: it marks the item read
  and visits its url. A modified or middle click on the title link is left
  to the browser and still marks the item read. `onItemClick` runs first;
  its `event.preventDefault()` handles the click instead. A click that ends
  a text selection does not open an item without a link.
- **An action click** runs `runItemAction` with the click. `onAction` runs
  first, under the same rule, except while an action of the item runs:
  then every click is swallowed and `onAction` is not called. The running
  action is `aria-busy` and the others `aria-disabled`. GET actions with a
  safe url are links, as in the Toaster: a modified or middle click opens
  them in the browser and marks the item read, and completes it when the
  action declares a `result`.
- **Time.** `now` (ms) comes from the parent. The item starts no timer, so
  one clock that ticks every minute serves the whole list. A time ahead of
  `now` (a server clock that runs ahead) reads "Just now".
- **Snooze.** The snooze button (<kbd>H</kbd>) opens the item's snooze
  times in the row (a group named "Snooze until"), which take the focus.
  <kbd>Escape</kbd> closes them and gives the focus back to the button,
  without closing the panel. A choice snoozes from the time of the click.
  In the Snoozed list, and on a snoozed item, the button unsnoozes at once.
  The `snooze` prop (also on `<NotificationCenter>`, `<NotificationList>`
  and `<SelectionBar>`) gives the times: a function of the current time
  that returns `{ key, label, until }[]`. The built-in times
  (`snoozeOptions`) are, in the browser's time: later today (in three
  hours, offered only while that is still today), tomorrow at 9:00 and
  next Monday at 9:00 (left out on Sundays, when Monday is tomorrow).
- **Mute.** An item of a thread (with a `group`) has a mute button. A
  muted one shows "Thread muted" and an unmute button.
- **Actors.** An item that later sends collapsed into shows up to three
  stacked avatars (newest on top) and "Sophie and 3 others"
  (`actorsText`).
- **Memoized.** Both components are memoized: an item renders again only
  when its props (or its own running action) change. Keep `labels`,
  `classes`, `icons`, `onItemClick`, `onAction`, `onSelect` and
  `renderItem` stable (module constants, `useMemo`, `useCallback`).
- **Tooltips.** The icon-only controls show a tooltip with their name and
  shortcut (`<Tooltip>`, a `popover="manual"`), or a `title` without the
  Popover API. The control's accessible name already says it, so the
  tooltip is not referred to with `aria-describedby`. It shows on hover and
  on keyboard focus the user moves there, not on the focus a component
  gives back (the snooze times or the "More actions" menu closing,
  Resume). So one Escape then closes the panel.

The `labels` of the item (`InboxItemLabels`): `itemControl`, `markAsRead`,
`markAsUnread`, `archive`, `unarchive`, `delete`, `select`, `unreadState`,
`justNow`, `resultDone`, `showMore`, `showLess`, `snooze`, `unsnooze`,
`snoozeUntil`, `snoozedUntil`, `snoozeLaterToday`, `snoozeTomorrow`,
`snoozeNextWeek`, `snoozeTimesUpdated`, `mute`, `unmute`, `muted`,
`actorsAndOther`, `actorsAndOthers`.

## Add the header and the selection bar

`<InboxHeader>` is the top of the notification center and of the
notifications page. `<SelectionBar>` is the bar shown while items are
selected.

<!-- react -->

**React**

```tsx
import { useRef } from 'react'
import {
  InboxHeader,
  ItemGroup,
  SelectionBar,
  groupItems,
  inboxTabId,
  useNotifications,
  useSelection,
} from 'adonis-inertia-notifications/react'

function Panel({ titleId, now }: { titleId: string; now: number }) {
  const { items, filter, tab, selectable } = useNotifications({ view: 'center' })
  const selection = useSelection('center')
  const list = useRef<HTMLUListElement>(null)
  return (
    <>
      <InboxHeader
        variant="panel"
        view="center"
        titleId={titleId}
        idPrefix="inbox"
        listId="inbox-list"
      />
      <ul
        id="inbox-list"
        ref={list}
        tabIndex={-1}
        role="tabpanel"
        aria-labelledby={inboxTabId('inbox', { filter, tab })}
        data-inbox-selecting={selection.selecting ? '' : undefined}
      >
        {groupItems(items).map((group) => (
          <ItemGroup
            key={group.key}
            group={group}
            now={now}
            selectable={selectable}
            selectedIds={selection.selectedIds}
            onSelect={selection.toggle}
          />
        ))}
      </ul>
      <SelectionBar
        view="center"
        selected={selection.selected}
        onChange={selection.onChange}
        onDone={() => list.current?.focus()}
      />
    </>
  )
}
```

<!-- vue -->

**Vue**

```vue
<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  InboxHeader,
  ItemGroup,
  SelectionBar,
  groupItems,
  inboxTabId,
  useNotifications,
  useSelection,
} from 'adonis-inertia-notifications/vue'

defineProps<{ titleId: string; now: number }>()
const { items, filter, tab, selectable } = useNotifications({ view: 'center' })
const { selected, selectedIds, selecting, toggle } = useSelection('center')
const list = ref<HTMLUListElement | null>(null)
const groups = computed(() => groupItems(items.value))
</script>

<template>
  <InboxHeader
    variant="panel"
    view="center"
    :title-id="titleId"
    id-prefix="inbox"
    list-id="inbox-list"
  />
  <ul
    id="inbox-list"
    ref="list"
    tabindex="-1"
    role="tabpanel"
    :aria-labelledby="inboxTabId('inbox', { filter, tab })"
    :data-inbox-selecting="selecting ? '' : undefined"
  >
    <ItemGroup
      v-for="group in groups"
      :key="group.key"
      :group="group"
      :now="now"
      :selectable="selectable"
      :selected-ids="selectedIds"
      @select="toggle"
    />
  </ul>
  <SelectionBar v-model:selected="selected" view="center" @done="list?.focus()" />
</template>
```

<!-- /framework -->

In Vue, `onNavigate` is the `navigate(scope, href)` event, `renderTab` and
`renderHeader` are the `#tab` and `#header` slots, and the bar's
`onChange` and `onDone` are `v-model:selected` and the `done(reason)`
event.

### `<InboxHeader>`

`<InboxHeader variant view />` reads and changes one view
(`useNotifications({ view })`). It shows:

- In the panel, the title: `<h2 id={titleId}>`, so the panel's
  `aria-labelledby` can point at it.
- "Mark all as read": the view's `markAllRead()`, scoped to its tab and
  category. It is `aria-disabled` when that scope has no unread items. It
  is hidden in the archive and in the Snoozed list, where it would change
  the inbox's items, not the snoozed ones. It ignores clicks
  (`aria-disabled`, `aria-busy`) while one is in flight.
- A "More actions" menu with "Archive all": only while `archive` is
  allowed, in All or a configured tab, and disabled while the view shows
  nothing. With `pause` in the config the menu also holds the pause times,
  and the header shows the paused line with Resume (see
  [The pause on screen](../people/pause-snooze-mute.md#the-pause-on-screen)). The menu exists when it offers "Archive
  all" or the pause.
- The tabs: All, Unread (with the unread count), Snoozed (while snoozing is
  allowed, without a count), Archived (while archiving is allowed), then
  the configured tabs with their counts. A configured tab lists all of its
  items (`load({ filter: 'all', tab })`). A built-in tab leaves the
  configured tab (`tab: null`). Both keep the category, and a chip keeps
  the tab.
- With `categoryFilter`, the category chips: "All categories", then one per
  configured category with its unread count.

When the view's scope is no longer offered (a configured tab removed, the
archive without archiving, a dropped category), the header loads All
(keeping a category that is still valid) instead of leaving the list on a
422.

| Prop                 | Description                                                                                                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `variant`            | `'panel'` or `'page'`. See below.                                                                                                                                                           |
| `view`               | The view it reads and changes.                                                                                                                                                              |
| `titleId`            | The id of the panel's `<h2>`.                                                                                                                                                               |
| `listId`             | For the tabs' `aria-controls`.                                                                                                                                                              |
| `idPrefix`           | So the list can be the `tabpanel` named by `inboxTabId(idPrefix, { filter, tab })` of the view.                                                                                             |
| `open`               | So the menu closes with the panel.                                                                                                                                                          |
| `url`                | Page variant: the page's url (such as `usePage().url`), to keep its other query parameters.                                                                                                |
| `pageName`           | Page variant: names a cursor parameter to drop.                                                                                                                                             |
| `hrefFor(scope)`     | Page variant: builds the links yourself.                                                                                                                                                    |
| `onNavigate(scope, href)` | Page variant: called on a plain click, after the view switched in place.                                                                                                               |
| `labels`             | `InboxHeaderLabels`: `title`, `all`, `unread`, `snoozed`, `archived`, `markAllAsRead`, `archiveAll`, `moreActions`, `categories`, `allCategories`, `pause`, `pauseFor`, `pauseTomorrow`, `pausedUntil`, `resume`, `resumed`. |
| `classes`            | `InboxHeaderClasses`: `header`, `tab`, `category`, `menu`, `control`, `selection`.                                                                                                          |
| `renderTab(tab)`     | Receives `{ key, filter, tab, label, selected, count }`.                                                                                                                                    |
| `renderHeader(props)` | Replaces the header row. See below.                                                                                                                                                        |
| `maxCount`           | Default 99.                                                                                                                                                                                 |
| `locale`             | The formats.                                                                                                                                                                                |

**`variant="panel"`:** `role="tablist"` / `role="tab"` with
`aria-selected` and one tab stop. Left/Right (reversed right to left), Home
and End select and focus a tab. The tab stop falls back to the first tab
when the view's scope matches none. Chips are toggles (`aria-pressed`).

**`variant="page"`:** no title (the page has its heading). The tabs and
chips are links with `aria-current="page"` to `?filter=` (left out for
All), `?tab=` and `?category=`. So they work without JavaScript and open in
a new tab. Pass the page's `url` to keep its other query parameters, or
build the links with `hrefFor(scope)`. A plain click switches the view in
place and calls `onNavigate(scope, href)`. The header does not touch the
address bar, so the list page syncs it there (such as an Inertia visit with
`preserveState`, or `history.replaceState`).

**Server rendering.** On the server, the header renders from the store's
server snapshot, which has no shared prop yet. Only the built-in tabs (All,
Unread) and "Mark all as read" are in the server markup. Archived, the
configured tabs, the chips and the menu appear after hydration, unless the
app renders under `<NotificationsProvider>` (see
[Set up the app entries](../start/getting-started.md#set-up-the-app-entries)). `listScope(url, state)` reads the scope
back from a url, with the header's fallback for what the app does not
offer (with `state.ready: false`: the url as it asks).

**`renderHeader(props)`** replaces the header row only: in the panel, the
title with "Mark all as read" and the menu; on the page, those actions. The
tabs and the chips stay. In the panel, give your heading `id={titleId}`. It
receives:

| Prop                                                   | Description                                                                                                                                        |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `titleId`, `title`                                     | The heading's id and text.                                                                                                                         |
| `filter`, `tab`, `category`, `unread`                  | The view's scope and unread count.                                                                                                                 |
| `canMarkAllRead`, `markAllRead()`, `markAllReadPending` | "Mark all as read".                                                                                                                               |
| `canArchiveAll`, `archiveAll()`                        | "Archive all".                                                                                                                                     |
| `allowedActions`, `load(scope)`                        | From the view.                                                                                                                                     |
| `pauseMenu`                                            | `null` while pausing is off, else `{ label, choices }`. Each choice has `key`, `preset`, `label`, `until`, `time` and `choose()`: an `InboxHeaderPauseChoice` (exported by `./react`), which is the `PauseChoice` that `./client` and `./react` export, plus `choose()`. |
| `pausedUntil`                                          | ISO or `null`.                                                                                                                                     |
| `pausedText`                                           | The paused line's text, or `null`.                                                                                                                 |
| `pause(choice)`                                        | Takes a `PauseChoice`.                                                                                                                             |
| `resume()`                                             | Moves no focus: place it yourself when your row hides its own Resume.                                                                              |

The built-in paused line, with its Resume button, still shows under a
custom row. A row that prints `pausedText` too shows it twice.

### `<SelectionBar>`

`<SelectionBar view selected onChange />` renders nothing until an item the
view lists is selected, and never with `selectable: false`. It has:

- The select-all checkbox: all the view's loaded items. Indeterminate on a
  partial selection.
- "N selected", in a live region.
- A button per batch action from `batchControls(filter, allowedActions)`:
  read, unread, snooze, archive, delete. In the Snoozed list, unsnooze
  takes the place of snooze. In the archive, unarchive and no snooze. Only
  what the server allows. They run through
  `runBatchControl(inbox, control, ids, until?)`.
- A clear button.

Batch snooze opens its times below the bar, from the bar's `snooze` prop:
a group that takes the focus. <kbd>Escape</kbd> closes it and focuses the
button again. The times close with the selection.

A batch clears the selection (`onChange([])`), then calls
`onDone('batch')`. The clear button and unchecking "select all" call
`onDone('clear')`. The bar then unmounts with the focused button, so move
the focus to the list in `onDone`.

| Prop        | Description                                                                                                                                                                                                                                                                         |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `view`      | The view.                                                                                                                                                                                                                                                                           |
| `selected`  | The selected ids (`useSelection().selected`).                                                                                                                                                                                                                                      |
| `onChange`  | `useSelection().onChange`.                                                                                                                                                                                                                                                          |
| `onDone`    | `(reason: 'batch' \| 'clear') => void`.                                                                                                                                                                                                                                             |
| `snooze`    | The batch snooze times.                                                                                                                                                                                                                                                             |
| `labels`    | `SelectionBarLabels`: `selection`, `selectAll`, `selected` (with `{count}`), `readSelected`, `unreadSelected`, `snoozeSelected`, `unsnoozeSelected`, `archiveSelected`, `unarchiveSelected`, `deleteSelected`, `clearSelection`, and the snooze times' `snoozeUntil`, `snoozeLaterToday`, `snoozeTomorrow`, `snoozeNextWeek`, `snoozeTimesUpdated`. |
| `locale`    | The format of the times.                                                                                                                                                                                                                                                            |
| `classes`   | The header's classes, plus `action` (the snooze time buttons).                                                                                                                                                                                                                      |

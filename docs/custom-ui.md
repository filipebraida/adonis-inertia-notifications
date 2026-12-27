# Build your own notification UI

The ready-made components (see [Components](./components.md)) cover most
apps. When you want your own markup, your design system or another toast
library, build the interface yourself. You can start at one of three levels:

1. **Hooks (React) and composables (Vue):** `useNotifications`,
   `useToasts` and `toast`, `usePreferences`, `usePush`, `useSelection` and
   `useNotificationLabels`. They give you the state and the actions; you
   write all the markup. The components are built on them.
2. **Building blocks:** `<NotificationItem>`, `<ItemGroup>`,
   `<InboxHeader>` and `<SelectionBar>`. These are the parts the
   notification center and the list page are made of. Use them in a list or
   panel of your own.
3. **The framework-free core:** `adonis-inertia-notifications/client`. It
   holds the stores and pure helpers for any framework, and lets you plug in
   your own Inertia bindings.

The React layer is `adonis-inertia-notifications/react` and the Vue 3 layer
is `adonis-inertia-notifications/vue`. Both have the same names and the
same behaviour. Each layer exports the components, the hooks, a `toast`
object and a `runAction` helper for code outside components. It also
re-exports the types you render with (`InboxItem`, `InboxCounts`,
`ToastData`, `ActionData`, `InboxFilter`).

The shortest working example is a list of the latest notifications with a
"Mark as read" button:

<!-- react -->

**React**

```tsx
import { useEffect } from 'react'
import { useNotifications } from 'adonis-inertia-notifications/react'

export function UnreadSummary() {
  const { counts, items, loaded, load, read } = useNotifications({ view: 'summary' })
  // A view loads when asked: in the browser, once mounted.
  useEffect(() => void load(), [load])
  return (
    <section>
      <p>{counts.unread} unread</p>
      {loaded && (
        <ul>
          {items.map((item) => (
            <li key={item.id}>
              {item.title}
              {item.readAt === null && (
                <button type="button" onClick={() => void read(item.id)}>
                  Mark as read
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
```

<!-- vue -->

**Vue**

<!-- mirror: examples/vue/inertia/components/unread_summary.vue -->

```vue
<script setup lang="ts">
import { onMounted } from 'vue'
import { SelectionBar, useNotifications, useSelection } from 'adonis-inertia-notifications/vue'

// One read-only ref per field (`counts.value` in the script, `counts` in the
// template) and the actions as plain functions.
const { counts, items, loaded, load, read } = useNotifications({ view: 'summary' })
// `selected` is writable: it is what `v-model:selected` binds.
const { selected, isSelected, toggle } = useSelection('summary')

// A view loads when asked: in the browser, once mounted.
onMounted(() => load())
</script>

<template>
  <section>
    <p>{{ counts.unread }} unread</p>
    <SelectionBar v-model:selected="selected" view="summary" />
    <ul v-if="loaded">
      <li v-for="item in items" :key="item.id">
        <input
          type="checkbox"
          :checked="isSelected(item.id)"
          :aria-label="item.title"
          @change="toggle(item.id, ($event.target as HTMLInputElement).checked)"
        />
        {{ item.title }}
        <button v-if="item.readAt === null" type="button" @click="read(item.id)">
          Mark as read
        </button>
      </li>
    </ul>
  </section>
</template>
```

<!-- /framework -->

## How the Vue composables differ

The composables have the same names and the same fields as the React hooks.
The differences:

- Each composable returns **one read-only ref per field** and the actions
  as plain functions, so you can destructure it. Write
  `counts.value.unread` in the script and `counts.unread` in the template.
- `useSelection().selected` is the one writable ref. It is made for
  `v-model:selected`.
- The return types are exported: `UseNotifications`, `UseToasts`,
  `Selection`, `UsePreferences`, `UsePush` and `UseNotificationLabels`.
- `view` (an option of `useNotifications`, or the first argument of
  `useSelection`) can be a ref or a getter. When it changes, the composable
  switches to the other view.
- `initial` takes a value, a ref or a getter. It is read when a view
  starts.
- Call them in a component's `setup` (or in `<script setup>`, also after an
  `await`). Never call them in a lifecycle hook, an event handler or
  outside a component: they throw there, and the error names the
  composable.
- In the building blocks, render props are slots, and callbacks are events
  with the same arguments: `item-click(event, item)`, `action(event, item,
  index)`.

The same list in a render function:

<!-- mirror: tests/types/readme/vue_composables.ts -->

```ts
import { defineComponent, h } from 'vue'
import { useNotifications, type UseNotifications } from 'adonis-inertia-notifications/vue'

// The same list in a render function: composables run in setup, and only there.
export const LatestUnread = defineComponent({
  setup() {
    const inbox: UseNotifications = useNotifications({ view: 'latest' })
    return () =>
      h(
        'ul',
        inbox.items.value
          .filter((item) => item.readAt === null)
          .map((item) =>
            h('li', { key: item.id }, [
              item.title,
              h('button', { type: 'button', onClick: () => inbox.read(item.id) }, 'Mark as read'),
            ])
          )
      )
  },
})
```

## Read and change the inbox with `useNotifications`

```tsx
const { counts, items, loaded, loading, error, read, load } = useNotifications()
// Another list of the same page (a panel next to a full page, a widget):
const panel = useNotifications({ view: 'panel' })
```

The inbox keeps **one shared state** (counts, config, the last failed
action) and **any number of lists, called views**. Each view has its own
filter, category, tab, pages, loading flag and load error.
`useNotifications()` returns the shared state merged with one view. That
view is `'default'` unless the `view` option names another one. A view is
created on first use.

An action, a realtime message or a reload reaches every view at once. Each
view decides whether an item enters it (see
[Which items a view lists](#which-items-a-view-lists)).

Options:

| Option    | Description                                                                                                                                                           |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `view`    | The name of the view to read. Default `'default'`.                                                                                                                    |
| `initial` | Where the view starts when nothing renders it yet: its scope and, with `items`, the first page the server rendered. The hook calls `prime()` for you (see below). |

### Shared state

The same in every view:

| State                                          | Type                                                                          | Description                                                                                                                                                                                            |
| ---------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ready`                                        | `boolean`                                                                     | The shared prop was seen. `false` on a logged-out page.                                                                                                                                                |
| `counts`                                       | `{ unread; unseen; at; latest?; visible?; pausedUntil?; categories?; tabs? }` | Kept current by page visits, realtime, other tabs and polling.                                                                                                                                         |
| `categories` / `tabs`                          | `{ key; label; unread }[]`                                                    | The configured categories and tabs (`[]` when none).                                                                                                                                                   |
| `selectable`                                   | `boolean`                                                                     | Whether items can be selected for `batch()`. Default `true`.                                                                                                                                           |
| `actionError`                                  | `Error \| null`                                                               | The last action that failed. Its optimistic change was rolled back in every view.                                                                                                                      |
| `pendingActions`                               | `Record<string, number>`                                                      | Item id → index of the action `runItemAction` is running (see [Run an item's action](#run-an-items-action)).                                                                                           |
| `pendingChanges`                               | `Record<string, string>`                                                      | Item id → name of the change asked for by item (read, archive, snooze, mute…; one item or a batch) that still waits for the server's answer. "Seen" reports and the bulk "all" changes are not listed. |
| `pauseOptions`                                 | `{ presets } \| null`                                                         | The pause menu's presets (`30`, `'tomorrow'`…). `null` while the app does not offer pausing. See [Pause from your own UI](#pause-from-your-own-ui).                                                     |
| `pausedUntil`                                  | `string \| null`                                                              | When the user's pause ends (ISO), `null` when not paused. Judged by the store's estimate of the server's clock, and cleared by itself at the end.                                                      |
| `preferences`                                  | `boolean`                                                                     | Whether the app offers preferences (the shared prop's `preferences`).                                                                                                                                  |
| `channel`, `url`, `allowedActions`, `revision` |                                                                               | From the shared prop.                                                                                                                                                                                  |
| `identity`                                     | `string \| null`                                                              | The shared prop's opaque key of whose inbox this is. A change of it (or of `channel` / `url`) means another inbox: every list and count is dropped.                                                    |
| `categoryFilter`, `filterCategories`           | `boolean`, `InboxCategory[]`                                                  | Whether there are category chips, and the chips in order (every category, or the config's subset with its labels).                                                                                     |
| `inboxAbsent`                                  | `boolean`                                                                     | The page has no inbox: its prop was missing before any page shared it (a guest page, `shareInbox` not wired), or the user logged out. A list shows its empty state instead of loading.                 |
| `signedOut`                                    | `boolean`                                                                     | The page's inbox prop is `null`, or an inbox request answered 401: nobody is signed in (as opposed to a missing prop).                                                                                                                   |

### View state

| State        | Type                                           | Description                                                                                                                                                                                  |
| ------------ | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `filter`     | `'all' \| 'unread' \| 'snoozed' \| 'archived'` | The built-in filter of the list. `'all'` when `'snoozed'` was asked for and snoozing is off.                                                                                                 |
| `category`   | `string \| null`                               | The category the list is narrowed to.                                                                                                                                                        |
| `tab`        | `string \| null`                               | A configured tab key.                                                                                                                                                                        |
| `items`      | `InboxItem[]`                                  | The loaded page(s) of the list. Empty until `load()`.                                                                                                                                        |
| `pending`    | `InboxItem[]`                                  | Arrivals held behind a "N new" pill (`holdArrivals`), newest first.                                                                                                                          |
| `loaded`     | `boolean`                                      | `load()` ran at least once for the current filter, category and tab.                                                                                                                         |
| `loading`    | `boolean`                                      | A list request of this view is in flight.                                                                                                                                                    |
| `nextCursor` | `string \| null`                               | Not `null` while there is a next page (`loadMore()`).                                                                                                                                        |
| `moreFailed` | `boolean`                                      | `error` came from `loadMore()`: the loaded rows are still the list.                                                                                                                          |
| `error`      | `Error \| null`                                | The last failed load of this view.                                                                                                                                                           |
| `holding`    | `boolean`                                      | `holdArrivals(true)` is on.                                                                                                                                                                  |
| `verifyFrom` | `string \| null`                               | Rows with an id below it are "to verify": realtime messages may have been lost, and a background reload read only the first page again. See [Verify rows after lost messages](#verify-rows-after-lost-messages). |

### Actions

Every action is bound once per client (view actions once per view), so the
functions keep their identity across renders.

| Action                                 | Description                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `load({ filter?, category?, tab? })`   | Fetch the first page of this view. Omitted fields keep their value, `null` clears. Changing one clears the list while it loads. A new `load()` supersedes a `load` or `loadMore` in flight. `load('unread')` also works. Called before the shared prop arrives, it waits for it.                                                          |
| `loadMore()`                           | Fetch the next page of this view. It never waits for a tail check: when rows are to verify, the check runs in the background once the page has landed.                                                                                                                                                                                   |
| `verify()`                             | Read again every row to verify and merge them. See [Verify rows after lost messages](#verify-rows-after-lost-messages).                                                                                                                                                                                                                  |
| `reload()`                             | Load this view's scope again in the background (also on the hook). The rows stay on screen until the fresh first page lands. With one page loaded it replaces the list. With several it is merged: its rows replace their copies, a listed row within its range that it lacks leaves, new ones enter, the rows below and the next cursor stay. |
| `prime(initial, { hydrating? })`       | Start a view that nothing renders yet on a scope and, with `items`, on a page the server rendered (`useNotifications({ view, initial })` does it). The rows stay only if the server's page event follows with their `revision` (with `hydrating`: the first page load's own event, unless it carries another revision than the rows'). Otherwise the view reloads once in the background. |
| `holdArrivals(hold)` / `showPending()` | While held, new arrivals wait in `pending` instead of entering `items`, so rows stay still under the reader. `showPending()` puts them on top, and so does `holdArrivals(false)`. Counts move either way.                                                                                                                                 |
| `clearError()` / `clearActionError()`  | Clear this view's `error` / the shared `actionError`.                                                                                                                                                                                                                                                                                    |
| `read(id)` / `unread(id)`              | Optimistic in every view. The counts (and the category's) update at once.                                                                                                                                                                                                                                                                |
| `archive(id)` / `unarchive(id)`        | Optimistic. The item leaves one list and enters a loaded archived (or inbox) list where it belongs.                                                                                                                                                                                                                                      |
| `remove(id)`                           | Deletes the item (needs `'delete'` in `allowedActions`).                                                                                                                                                                                                                                                                                 |
| `complete(id, action)`                 | Completes an item with the `result` of its action at that index. When the action declares no result, the server answers 422 and the change is rolled back.                                                                                                                                                                               |
| `markAllRead({ category? })`           | Marks every item read, or one category's, up to the newest row this view shows.                                                                                                                                                                                                                                                          |
| `archiveAll({ category?, onlyRead? })` | Archives every item, or one category's, up to the newest row this view shows. With `onlyRead: true`, only the read ones: the unread stay, and so do the counts. No built-in control calls it with `onlyRead`: wire it to a menu item of your own (`renderHeader`).                                                                        |
| `markAllSeen()`                        | Call it when the panel opens. Silent, like the seen reports of the lists: a failure rolls back and sets no `actionError` (no banner, no toast). The next call or report tries again.                                                                                                                                                     |
| `snooze(id, until)` / `unsnooze(id)`   | Snooze an item until a `Date`, or end its snooze. See [Snooze from your own menu](#snooze-from-your-own-menu).                                                                                                                                                                                                                           |
| `mute(item)` / `unmute(item)`          | Mute or unmute the item's thread (`item.group`). See [Mute a thread](#mute-a-thread).                                                                                                                                                                                                                                                    |
| `mutes()` / `unmuteGroup(group)`       | The muted threads (`GET /mutes`: `{ group, mutedAt }[]`; rejects on failure), and the unmute of one thread by its group, optimistic like `unmute(item)`. For a muted-threads screen.                                                                                                                                                     |
| `pause(until)` / `resume()`            | Pause the user's notifications (a preset, a `Date` or an ISO string), or end the pause. Optimistic. See [Pause from your own UI](#pause-from-your-own-ui).                                                                                                                                                                               |
| `batch(action, ids, { until? })`       | Run `'read' \| 'unread' \| 'seen' \| 'archive' \| 'unarchive' \| 'delete' \| 'snooze' \| 'unsnooze'` on the given ids, in requests of 100, each optimistic with its own rollback. Resolves with the ids of the requests the server took (a seen tracker sends the others again). `'snooze'` needs `until`. `'seen'` always works and fails silently. The others answer 404 (an `actionError`) when `selectable` is off. |
| `open(item, event?)`                   | Marks the item read (not awaited) and visits its `url` like an action: Inertia for this origin, a plain navigation otherwise, unsafe urls refused. A modified click is left to the browser. A prevented click does nothing.                                                                                                              |
| `refresh({ list? })`                   | Refetch the counts, and every loaded view unless `list: false`. With `list: false`, the views still reload when the counts show more unread items than the store knew. A failure shows nothing.                                                                                                                                          |
| `runItemAction(item, index, event?)`   | Run an item's action and save its `result` once it succeeded. See [Run an item's action](#run-an-items-action).                                                                                                                                                                                                                          |
| `runAction(action)`                    | Run any `ActionData`: Inertia visit, external link or DOM event.                                                                                                                                                                                                                                                                         |

The bulk changes (`markAllRead`, `archiveAll`, `markAllSeen`) act on the
list of the hook's view. See [Bulk changes](#bulk-changes) for the exact
scope.

### Show counts on chips and tabs

`unreadCount(state, { category } | { tab })` reads the number for a chip
or a tab. It uses the live `counts.categories` / `counts.tabs`, and falls
back to the prop entry's `unread`. Without a scope it returns
`counts.unread`.

```tsx
import { unreadCount, useNotifications } from 'adonis-inertia-notifications/react'

const inbox = useNotifications({ view: 'panel' })
inbox.categories.map((c) => `${c.label} (${unreadCount(inbox, { category: c.key })})`)
```

In Vue, pass the values of the refs:
`unreadCount({ counts: counts.value, categories: categories.value, tabs: tabs.value }, { category })`.

### Open an item

`open(item, event)` marks the item read and visits its url.
`itemHref(item)` returns the url a row may render as `<a href>`, or
`undefined` when there is none or the url rule refuses it. Render the row
as a link only then. `open(item, event)` leaves modified clicks (new tab
and so on) to the browser.

### Run an item's action

An action declared with `.result('Approved')` on the server (see
[`ToastAction`](./sending.md#add-buttons-toastaction)) replaces the item's actions with that text
once it succeeded. Run item actions with `runItemAction` to get this:

```tsx
const { runItemAction, pendingActions } = useNotifications()

<button
  disabled={pendingActions[item.id] !== undefined}
  aria-busy={pendingActions[item.id] === index}
  onClick={() => runItemAction(item, index)}
>
  {action.label}
</button>
```

Call it synchronously in the click handler. A new tab opened later (after
an `await`) is blocked as a popup. Outside a component,
`runItemAction(client.inbox, item, index, client.bindings)` from
`./client` does the same.

What it does:

1. It marks the item read.
2. It runs the action through `runAction` (url rule, visit defaults,
   `only`, `newTab`).
3. When the action declares a `result` and succeeded, it calls
   `complete(item.id, index)`. The row shows the result at once, in every
   view.

The server stores the index only. It resolves the message from that
action's `result` when the item is read, translated for each reader like
the other action texts. `manager.complete()` with an explicit `message`, on
the server, keeps that message. An item completed without any text
(`result.message === null`) can show the `inbox_result_done` translation
("Done").

What counts as success:

| Action                                                           | Success                                                                                                                       |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Inertia visit (this origin, any method)                          | Its `onSuccess`. A failed visit, one with validation errors (`onError`) or a cancelled one saves nothing.                     |
| A url the browser loads in this tab (`external`, another origin) | Leaving. The result is saved first, and the page leaves once the save answered (1.5 s at most).                               |
| `newTab`                                                         | Opening the tab (nothing more can be known). The save is not waited for. Word its `result` for that ("Opened", not "Paid"). |
| An event only (no url)                                           | Dispatching it.                                                                                                               |
| Refused by the url rule, or a non-GET action without Inertia     | Never.                                                                                                                        |

**Links.** When the action renders as a link (`<a href>`: a GET action with
a safe url), pass the click as the last argument (`event`):

- A plain click is prevented and runs the action.
- A modified or middle click is left to the browser, which opens the link.
  The item is only marked read, and completed when the action declares a
  `result`.
- While the item's action runs, every click is prevented and does nothing.
- Without an event (keyboard shortcuts), the action runs.

**While it runs.** From the click until the action and the save of its
result have settled (for a link that leaves this tab: until it left),
`pendingActions` maps the item's id to the action's index. A component can
then disable that item's actions or show one as busy. Another call for the
item does nothing meanwhile, so a double click runs it once. An item
already completed runs none of its actions. When the action succeeded but
`complete` fails (offline, 422), the row rolls back to its actions and
`actionError` is set, like any failed action. The promise still resolves.

### Snooze from your own menu

A snooze menu of your own takes the built-in times (or your own) and the
hook's `snooze`:

<!-- mirror: tests/types/readme/snooze_menu.tsx -->

```tsx
import { snoozeOptions, useNotifications, type InboxItem } from 'adonis-inertia-notifications/react'

function SnoozeMenu({ item }: { item: InboxItem }) {
  const { snooze, allowedActions } = useNotifications()
  if (!allowedActions.includes('snooze')) return null
  // Computed at render: recompute at the click for a menu left open long.
  return snoozeOptions(undefined, new Date()).map((option) => (
    <button key={option.key} type="button" onClick={() => void snooze(item.id, option.until)}>
      {option.label}
    </button>
  ))
}
```

In Vue, read `allowedActions.value` in the script (or `allowedActions` in
the template); `snoozeOptions` and `snooze` are the same.

- `snooze(id, until)` takes the item out of the inbox lists and counts at
  once, and into a loaded `'snoozed'` list.
- An invalid `until` rejects with a `TypeError`. One that is not in the
  future rejects with a `RangeError`. Both happen before any change or
  request.
- The item comes back by itself, on top and unread: the store refreshes
  when `counts.wakeAt` comes. See [Snoozed items](#snoozed-items).
- `isSnoozed(item, now)` compares with the browser's clock. Use it for
  drawing only.

### Mute a thread

Muting is by thread. `mute(item)` marks every loaded item of `item.group`
as `muted` at once, in every list. No count moves. Nothing is sent for an
item without a group, or for a thread already in that state.

A page or an item fetched around the mute (read before the server had it)
still shows it muted. One read after it shows what the server says.

### Pause from your own UI

With `pause` in the config (see
[Preferences and pause](./preferences-and-pause.md)), `pauseOptions` holds
the menu's presets and `pausedUntil` the end of the user's pause.
`pause()` and `resume()` change it:

<!-- mirror: tests/types/readme/pause_control.tsx -->

```tsx
import { useNotifications } from 'adonis-inertia-notifications/react'

function PauseControl() {
  const { pauseOptions, pausedUntil, pause, resume } = useNotifications()
  if (pauseOptions === null) return null // the app does not offer pausing
  if (pausedUntil !== null) {
    return (
      <button type="button" onClick={() => void resume()}>
        Resume
      </button>
    )
  }
  return pauseOptions.presets.map((preset) => (
    <button key={String(preset)} type="button" onClick={() => void pause(preset)}>
      {preset === 'tomorrow' ? 'Until tomorrow' : `For ${preset} minutes`}
    </button>
  ))
}
```

In Vue, `pauseOptions` and `pausedUntil` are refs; `pause` and `resume`
are the same functions.

- `pause(until)` takes a preset (a number of minutes, or `'tomorrow'`:
  8:00 the next day in the browser's time zone), a `Date` or an ISO
  string. Pass the preset at the click, not a time computed when the menu
  opened. The store counts it from its estimate of the server's clock
  (`inbox.serverNow()`: the newest `counts.at` plus the time since it
  came), so a browser clock that is off does not move the end.
- Both are optimistic: `pausedUntil` changes at once and the answer's
  counts settle it. A failure goes back to what the server last said and
  sets `actionError` (the error toast, or the banner of a list on screen).
  A request without an answer in time reads the counts again before it
  counts as failed.
- `pause()` rejects with a `TypeError`, sending nothing, for an invalid
  date or a preset that is not a positive number of minutes. It does
  nothing while `pauseOptions` is `null`. `resume()` does nothing while not
  paused.
- `pausedUntil` clears by itself when the end comes (a timer, no request).
  It follows other tabs and devices through the counts; the newest `at`
  wins. Counts without `pausedUntil` (pausing off, or an older server) read
  as not paused.
- `./client` exports what the built-in header uses, for a menu of your
  own. Give them the store's clock as `now`:
  `getNotificationsClient()!.inbox!.serverNow()`.

| Function                                                 | Returns                                                                                                      |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `pauseChoices(presets, now, labels?, locale?)`           | Per preset: its `label` (such as "For 30 minutes"), its end `until` and that end's `time` (such as "3:30 PM"). |
| `pausedLine(until, now, labels?, locale?, timeZone?)`    | "Notifications paused until 3:30 PM", in `timeZone` when given.                                              |
| `headerMenu(state, view, now, labels?, locale?)`         | What the "More actions" menu holds, or `null` for no menu.                                                   |
| `pauseEnd(preset, now?)`                                 | The end of a preset.                                                                                         |

### Mark items seen as the user scrolls

**Seen** means the user had the item in view. **Read** means they opened
it or marked it read (reading also marks it seen). The bell counts
`unseen`; the list's unread markers count `unread`. `markAllSeen()` (when a
panel opens) marks every item seen at once. A custom list that wants to
mark only what the user actually saw uses the seen tracker:

```ts
import { createSeenTracker, getNotificationsClient } from 'adonis-inertia-notifications/react'

const tracker = createSeenTracker(getNotificationsClient()!.inbox!, {
  root: listElement, // the scrolling element; default: the viewport
})
// For every rendered row:
const stop = tracker.observe(rowElement, item) // or item.id
// When the list unmounts:
tracker.dispose()
```

| Option                                                                  | Default    | Description                                                                                                    |
| ----------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------- |
| `root`                                                                  | viewport   | The scrolling element.                                                                                         |
| `threshold`                                                             | `0.5`      | How much of the item must be visible. An item taller than the root counts once it fills that share of the root. |
| `dwell`                                                                 | `1000` ms  | How long it must stay visible.                                                                                 |
| `delay`                                                                 | `250` ms   | Items seen within this delay go out in one request.                                                            |
| `IntersectionObserver`, `document`, `now`, `setTimer`, `clearTimer`     |            | Can be passed for tests.                                                                                       |

How it works:

- An item visible enough for the dwell time is marked seen. Items seen
  within the delay go out in one `batch('seen', ids)` (`POST /seen/items`,
  100 per request), which moves `counts.unseen` at once.
- Leaving the viewport before the dwell time is over starts it over. A
  hidden tab pauses it.
- An item already seen (its `seenAt`, or the listed copy's when you pass an
  id) is never watched. Each id is sent once per tracker.
- `observe` returns a function that stops watching that element. Call it
  when a row unmounts or shows another item. A row removed from the
  document is let go on its own once the observer reports it, and a
  detached row is never counted.
- `dispose()` stops everything and clears every timer. Ids whose dwell
  time was over (still waiting for the delay) are sent first, as the
  reference does. An item still timing is dropped.
- Without `IntersectionObserver` (server rendering) the tracker does
  nothing. Nothing touches the DOM at import.

### React to arrivals

`getNotificationsClient()!.inbox!.onArrival(listener)` calls the listener
once per arrival message, with the item. It returns a function that stops
it.

```ts
const stop = getNotificationsClient()!.inbox!.onArrival((item) => playSound(item))
```

- The item is fetched once and shared with every view and listener.
- The listener runs once the views that are not loading a page show the
  item. A view that is loading a page shows it when that page lands.
- Every arrival message counts. The wire carries no message id, so a
  duplicate delivery would be announced twice. Transmit delivers each
  message once, and other tabs never relay arrivals.
- An item that moves to the top (a `key()` re-send, a collapsed send, a
  snooze that ended) arrives under a new id with `replaces: <old id>`. The
  old row leaves every view (and its arrival toast closes) while the new
  one is fetched, placed on top and announced. An action still in flight on
  the old id ends quietly. In a held view the old row stays where the
  reader sees it (an action on it does nothing) until `showPending()` puts
  the new one on top in its place.
- A fetch of an old id that the server answers under the new one
  (`GET /:id` follows previous ids) moves the row the same way. A plain
  fetch of an item that answers 404 takes its row out.
- A quiet arrival (`quiet: true`: a throttled or `.quiet()` delivery) is
  counted and placed but not announced.
- Never announced: an edit (`update`), items a page or `loadMore()`
  brings, replays, and an item deleted (or retracted) before it could be
  fetched (for any pending announcement of that id).
- Each tab gets the realtime message itself. Another tab's actions are
  never announced as arrivals.
- A listener that throws does not stop the others. Its error is rethrown on
  a microtask, so it shows in the console without affecting the inbox.

`inbox.onReceive(listener)` hears every message the inbox received in real
time or from another tab (`arrived` and `changed`: a remote delete, an
edit…), once the views took it, with the same isolation. It returns a
function that stops it.

### Hold arrival toasts while your panel is open

`openPanel(counts)` tells the arrival toasts that a panel listing the inbox is
open, as `<NotificationCenter>` does: the toasts on screen close (except one
whose action is running), and no new one shows until the panel is released.
It returns the release, safe to call more than once. Panels count: the toasts
come back once every open panel was released. It comes from
`adonis-inertia-notifications/client` (or `/client/arrival-toasts`).

<!-- mirror: tests/types/readme/hold_arrival_toasts.ts -->

```ts
// inertia/hooks/use_hold_arrival_toasts.ts
import { useEffect } from 'react'
import { getNotificationsClient, openPanel } from 'adonis-inertia-notifications/client'

/** While `open`, arrival toasts stay closed: the panel lists the item. */
export function useHoldArrivalToasts(open: boolean) {
  useEffect(() => {
    const counts = getNotificationsClient()?.counts
    if (!open || !counts) return
    return openPanel(counts)
  }, [open])
}
```

In Vue:

```ts
watchEffect((onCleanup) => {
  const counts = getNotificationsClient()?.counts
  if (open.value && counts) onCleanup(openPanel(counts))
})
```

### Verify rows after lost messages

Realtime messages may have been lost: after a reconnect that follows a
disconnect, or a moved revision, a snooze wake or an arrival without
realtime (see [Without realtime](#without-realtime)). Then a background
reload reads only the first page again. The rows below it are "to verify":
`verifyFrom` is set, and those rows have a lower id.

`verify()` reads every row to verify again, in one request (`per_page` =
their number, up to 100; more, or a server with a lower `maxPerPage`, in as
few requests as needed), and merges them. A row deleted, archived or
changed elsewhere leaves or updates, nothing is listed twice, and the
cursor stays right. It is silent: no `loading`, no `error`. A second call
joins the running check, and it does nothing while no row is to verify, so
it is cheap to call again.

The built-in lists call `verify()` once the first row to verify scrolls
into view, or is already above the view (the reader is among those rows,
or jumped past them: the End key, a scrollbar drag). A list of your own
does the same:

- Watch that row with an `IntersectionObserver`.
- The observer reports nothing for a row that goes from below the view to
  above it without intersecting. So also check its position once per
  scroll frame while the row is not reached.
- Call `verify()` again on a later scroll while `verifyFrom` stays set (a
  check that failed).

<!-- mirror: tests/types/readme/verify.tsx -->

```tsx
const { items, verifyFrom, verify } = useNotifications({ view: 'page' })
// The newest row to verify: observe its element, and call verify() when it shows.
const firstToVerify = verifyFrom === null ? undefined : items.find((item) => item.id < verifyFrom)
```

## Show toasts with `useToasts` and `toast`

`useToasts(name?)` returns the toasts of the `<Toaster>` with that name, or
of the unnamed Toaster without a name. Use it for toast markup of your own.
Your component then counts as showing those toasts (see
[A Toaster name nobody shows](#a-toaster-name-nobody-shows)).

<!-- react -->

**React**

```tsx
const { toasts, state, show, update, dismiss, pause, resume, timer, runAction } = useToasts()
const sidebar = useToasts('sidebar') // the toasts of <Toaster name="sidebar">
```

<!-- vue -->

**Vue**

```vue
<script setup lang="ts">
import { useToasts } from 'adonis-inertia-notifications/vue'

// `toasts` and `state` are refs; the functions are the same as in React.
const { toasts, dismiss, runAction } = useToasts()
</script>

<template>
  <ol>
    <li v-for="t in toasts" :key="t.id" :data-state="t.state">
      <strong>{{ t.title }}</strong>
      <span v-if="t.count > 1"> ×{{ t.count }}</span>
      <p v-if="t.description">{{ t.description }}</p>
      <button
        v-for="(action, index) in t.actions"
        :key="index"
        type="button"
        @click="runAction(t.id, index, $event)"
      >
        {{ action.label }}
      </button>
      <button v-if="t.dismissible" type="button" @click="dismiss(t.id)">Close</button>
    </li>
  </ol>
</template>
```

<!-- /framework -->

In Vue the name can be a ref or a getter; a change follows the other
Toaster.

It returns:

| Field / function                                                 | Description                                                                                                         |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `toasts`                                                         | The toasts on screen of that Toaster (`VisibleToast[]`), `closing` ones included for exit animations.               |
| `state`                                                          | The whole store: every Toaster's toasts. Toasts beyond the limit wait in a queue and are only counted, in `state.queued`. |
| `show`, `default`, `info`, `success`, `warning`, `error`, `loading` | Add a toast. See [Show a toast from the browser](#show-a-toast-from-the-browser).                                 |
| `update`, `dismiss`, `promise`, `track`, `fromHeaders`           | Change, close or drive toasts.                                                                                      |
| `pause(id?, reason?)` / `resume(id?, reason?)`                   | Stop and restart timers: one toast's, or all without an id, per reason. They run again once every reason is resumed, with at least a second left. |
| `timer(id)`                                                      | `{ duration, remaining, paused }`, or `null`.                                                                       |
| `runAction(id, index, event?)`                                   | Run one action of a toast. See [Toast actions](#toast-actions).                                                     |

These are the same functions as the `toast` helper's. The client-wide
`configure`, `clear` and `destroy` stay on the client
(`getNotificationsClient().toast`).

A `VisibleToast` has the `ToastData` fields (`id`, `type`, `title`,
`description`, `duration`, `actions`, `icon`, `image`, `progress`,
`dismissible`, `position`, `toaster`, `data`) plus:

| Field           | Description                                                                                                                 |
| --------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `duration`      | Already resolved: `null` means it stays open.                                                                               |
| `count`         | How often the same toast was shown again while open ("×2").                                                                 |
| `revision`      | Bumped when the text changes, so it is announced again.                                                                     |
| `politeness`    | `'polite'`, `'assertive'` or `null`.                                                                                        |
| `pendingAction` | The index of the action that is running.                                                                                    |
| `locked`        | The notification this toast shows runs an action elsewhere (its row in the center): every action shows disabled and a click does nothing. |
| `state`         | `visible`, or `closing` while it plays its exit animation (`toasts.removeDelay`, 200 ms).                                   |

### Show a toast from the browser

Toasts arrive from the server's `ctx.toast` (see [Sending](./sending.md)):
the page's flash after a redirect or a navigation, or the
`X-Notifications-Toasts` header on the answers to programmatic requests.
They also come from the client, with `toast` (from `./react` or `./vue`):

```ts
import { toast } from 'adonis-inertia-notifications/react'

toast('Export queued') // info; also toast.default / info / success / warning / error / loading
const id = toast.success('Saved', { description: 'All good.', duration: 4000 })
toast.dismiss(id) // or toast.dismiss() for all

// Change an open toast; omitted fields keep their value. A new title, type,
// description, duration or actions restarts its timer; progress does not.
const upload = toast.loading('Uploading 1 of 3…', { progress: 0, dismissible: false })
toast.update(upload, { title: 'Uploading 2 of 3…', progress: 0.5 })
toast.success('3 files uploaded', { id: upload, dismissible: true }) // replaces it in place

// A loading toast until the promise settles, then success or error in its place.
const report = await toast
  .promise(buildReport(), {
    loading: 'Building report…',
    success: (r) => `${r.name} is ready`,
    error: 'Could not build the report',
  })
  .unwrap()

// An Inertia visit: a loading toast (with the upload progress) while it runs.
router.post('/invoices', data, toast.track({ loading: 'Saving…', error: 'Could not save' }))
// Your own visit options and callbacks go second and keep working.
form.post('/invoices', toast.track({ loading: 'Saving…' }, { onSuccess: () => form.reset() }))

// The toasts header of a response that did not go through Inertia.
toast.fromHeaders((await fetch('/api/copy', { method: 'POST' })).headers)
```

Options (all optional):

| Option                  | Description                                                                 |
| ----------------------- | --------------------------------------------------------------------------- |
| `id`                    | Replace the toast with that id.                                             |
| `type`                  | The toast type.                                                             |
| `description`           | A second line.                                                              |
| `duration`              | In ms. `null` keeps it open. Left out: the default (see below).             |
| `action` / `actions`    | See [Toast actions](#toast-actions).                                        |
| `icon`                  | An icon name, never a url. `false` for no icon at all.                      |
| `image`                 | Rooted paths and http(s) only.                                              |
| `progress`              | 0..1.                                                                       |
| `dismissible`           | Whether the user can close it.                                              |
| `position`, `toaster`   | Where it shows, and on which Toaster.                                       |
| `data`                  | Your own data.                                                              |
| `politeness`            | How screen readers announce it.                                             |
| `onClose(reason)`       | Called when it closes.                                                      |
| `onRemove()`            | Called when it is removed.                                                  |

Close reasons: `timeout`, `dismiss`, `swipe`, `escape`, `action`,
`replaced`, `overflow`, `programmatic` (a `dismiss()` call).

Before `initNotifications()`, or without the `toasts` part, the top-level
helpers do nothing and warn once. `toast.promise` and `toast.track` still run the work and your
callbacks.

### Toast actions

Actions take the fields of `ActionData` (`url`, `method`, `data`,
`external`, `newTab`, `event`, `payload`, `preserveScroll`,
`preserveState`, `only`, `keepOpen`, `altText`). In the browser they also
take `onClick(toast)`: return a promise to keep the toast open, with the
action pending, until it settles. An action with none of `url`, `event` or
`onClick` (or whose url was refused) is dropped, with one console warning.

`runAction(id, index, event?)` runs one:

- The toast closes once the action succeeded, unless `keepOpen`. A failed
  visit leaves it open to try again.
- Pass the click event. A modified click on a link action (ctrl, cmd,
  middle button) is left to the browser, which opens it in a new tab and
  leaves the toast alone. A plain click is prevented and runs the action.
- An action that sends POST, PUT, PATCH or DELETE keeps the page's state
  and scroll when it lands back on the current page (an Undo that
  redirects back). GET visits start fresh. An explicit `preserveScroll` or
  `preserveState` always wins.
- Action urls are vetted again on the client: `javascript:` and `data:`
  urls never run, for toasts made in the browser too.

There are three ways to run an action, one per shape:

| Where                                                         | Signature                      | Runs                                     |
| ------------------------------------------------------------- | ------------------------------ | ---------------------------------------- |
| `toast.runAction`, `useToasts().runAction` (as the reference) | `runAction(id, index, event?)` | action `index` of the toast `id`         |
| `renderToast` / `components` helpers                          | `runAction(index, event?)`     | the same, bound to the toast being drawn |
| `adonis-inertia-notifications/client`                         | `runAction(action, bindings)`  | any `ActionData`, low level, no toast    |

For an inbox item's action, `useNotifications().runAction(action)` and the
top-level `runAction(action)` from `./react` (or `./vue`) run any
`ActionData` through the active client.

### Durations, duplicates and the queue

**Durations.** Without a `duration`, a toast stays 2 s plus 60 ms per
character, between 5 and 12 s. Warnings stay at least 8 s. Errors, loading
toasts and toasts with an action stay open (an action may need time to
reach), unless every action has an `altText` that tells where else to do
the same.

**Duplicates.** The same toast (type, title and description; no id,
actions or data, where an empty `data` object counts as none) shown while
open is counted ("×2", `count`) instead of stacked.

- Server toasts count too, also with actions (as long as they are the
  same), unless the app gave them an id with `.id()`. That id replaces the
  open toast instead (a progress message, say).
- The id the server generates otherwise is only a delivery id
  (`ToastData.explicitId: false`). So one response that carries the same
  toast in the flash and in the header still shows it once. A toast the
  user dismissed does not come back when the same delivery id arrives
  again.
- A plain toast is never counted into an open toast that has an id: it
  shows on its own.

**Queue.** Beyond `limit` per toaster, toasts wait. Errors go first, then
warnings, then toasts with actions, then the rest.

The settings are options of the `toasts` part (or the `toasts` object of
`allParts()`):

```ts
toasts({
  limit: 3, // per toaster; default 5
  overflow: 'queue', // or 'drop-oldest' / 'hide'
  defaultDuration: 6000, // or (toast) => ms | null; unset = by length
  persistentErrors: true, // errors stay open
  durationScale: 1, // multiply every timed toast
  autoDismiss: true, // false keeps every toast open
  removeDelay: 200, // exit animation, ms; 0 removes at once
  dedupe: true,
})
```

### A Toaster name nobody shows

A toast sent to `toaster: 'sidebar'` while no `<Toaster name="sidebar">`
(or `useToasts('sidebar')`) is mounted would never show. The console warns
once per name. The check waits until some Toaster is mounted, so the first
page's toasts, which arrive before the app renders, do not trigger it.

## Build a preferences screen with `usePreferences`

`usePreferences` is the store `<NotificationPreferences>` is built on (see
[Preferences and pause](./preferences-and-pause.md)). Every component shares
it.

<!-- react -->

**React**

<!-- mirror: tests/types/readme/preference_switch.tsx -->

```tsx
import { usePreferences } from 'adonis-inertia-notifications/react'

function MailSwitch({ category }: { category: string }) {
  const { enabled, data, setPreference } = usePreferences()
  const entry = data?.categories.find((candidate) => candidate.key === category)
  // Preferences off, the table not loaded yet, or no mail for this category.
  if (!enabled || !entry || !('mail' in entry.channels)) return null
  const on = entry.channels.mail
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-disabled={entry.locked}
      onClick={() => {
        if (!entry.locked) void setPreference(category, 'mail', !on)
      }}
    >
      Email
    </button>
  )
}
```

<!-- vue -->

**Vue**

```vue
<script setup lang="ts">
import { computed } from 'vue'
import { usePreferences } from 'adonis-inertia-notifications/vue'

const props = defineProps<{ category: string }>()
const { enabled, data, setPreference } = usePreferences()
const entry = computed(() =>
  data.value?.categories.find((candidate) => candidate.key === props.category)
)

function flip() {
  const current = entry.value
  if (current && !current.locked) {
    void setPreference(props.category, 'mail', !current.channels.mail)
  }
}
</script>

<template>
  <!-- Preferences off, the table not loaded yet, or no mail for this category. -->
  <button
    v-if="enabled && entry && 'mail' in entry.channels"
    type="button"
    role="switch"
    :aria-checked="entry.channels.mail"
    :aria-disabled="entry.locked"
    @click="flip"
  >
    Email
  </button>
</template>
```

<!-- /framework -->

`usePreferences({ initial? })` returns:

| Field                                  | Description                                                                                                                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `enabled`                              | Whether the app offers preferences (the shared prop's `preferences`). While `false` nothing loads: the routes answer 404.                                                          |
| `status`                               | `'idle' \| 'loading' \| 'ready' \| 'error'`. `'loading'` only while there is no table yet. A failed reload is `'error'` with `data` kept.                                           |
| `data`                                 | The table (`PreferencesResponse`), or `null`. With `initial`, the table given until the store has its own.                                                                          |
| `reloading`                            | A load runs while a table shows (a retry, the reload after mount).                                                                                                                  |
| `setPreference(category, channel, on)` | Turns a category on or off on a channel, shown at once. One request per switch at a time, the newest value last. A failure puts the saved value back, with the error toast. Never rejects. |
| `setChannel(channel, on)`              | The same for a channel's own switch. Ignored for a channel without one.                                                                                                             |
| `setFrequency(category, frequency)`    | The digest frequency of a category, with the browser's zone. Ignored without `frequencies`, for a category without one, or for a frequency not offered.                             |
| `setNotificationHours(change)`         | `{ enabled?, days? }`: turns the hours on or off and changes the given days, with the browser's zone. Only what differs from the table is sent. Ignored without `notificationHours`. |
| `invalid`                              | What the server refused of the last frequency or hours saves, by control (`frequency:<category>`, `hours:<day>`, `hours`, `timezone`). Absent while nothing is refused.             |
| `reload()`                             | Reads the table again (the retry of an error).                                                                                                                                      |

- It loads the table when it mounts, while `enabled`. Components that mount
  together (the table and a standalone hours editor) share that one load.
- Locked categories, channels a category does not offer and unchanged
  values send nothing.
- A change of user (another identity in the shared prop, a logout) forgets
  the table and drops the answers still on their way.
- Outside a component the same store is
  `getNotificationsClient()!.preferences`: `load()`, `loadOnce()`,
  `hydrate(table)`, `setPreference()`, `setChannel()`, `setFrequency()`,
  `setNotificationHours()`, `getState()`, `subscribe()`.

For a table of your own, `./client` exports the pieces the component
renders:

| Function                               | Returns                                                                                                                                               |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `receives(data, category, channel)`    | Whether that category gets that channel, as the server decides it. A locked category, an unknown category or a channel not offered answer `true`.     |
| `isLocked(data, category)`             | Whether the category is locked.                                                                                                                       |
| `preferencesTable(data, labels?)`      | The columns, the "All notifications" row and the sections with their cells, aligned, each with its accessible name and the reason it is disabled.    |
| `preferencesView(enabled, state, labels?)` | Which of loading, error, empty or the table to show.                                                                                              |

The digest and notification hours helpers are listed in
[The framework-free core](#use-the-framework-free-core).

## Turn on web push from your own control with `usePush`

`usePush()` is the store behind the device control of
`<NotificationPreferences>` (also exported alone as `<PushDevices>`). It
returns whether this device receives pushes and why it cannot, the actions
`enable()`, `disable()`, `loadDevices()` and `removeDevice(id)`, and the
user's other devices. In Vue each field is a read-only ref. The fields, the
examples and the details are in
[Build your own control with `usePush`](./web-push.md#build-your-own-control-with-usepush).

## Select items with `useSelection`

`useSelection(view?, { initial? })` keeps the selection of one view, for
the checkboxes of your list and the `<SelectionBar>`. The Vue example at
the top of this page uses it; the React panel in
[Add the header and the selection bar](#add-the-header-and-the-selection-bar)
uses it too.

| Field                  | Description                                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `selected`             | The selected ids, in the order chosen. Only items the view lists. In Vue a writable ref, for `v-model:selected`.     |
| `selectedIds`          | The same ids as a set. A new set only when the selection changes.                                                    |
| `selecting`            | Whether anything is selected: put `data-inbox-selecting` on the list then.                                           |
| `isSelected(id)`       | Whether an item is selected.                                                                                         |
| `onChange(ids)`        | Replaces the selection (the bar's `onChange`). Ids the view does not list are dropped.                               |
| `select(selected, item)` | `<NotificationItem>`'s `onSelect`.                                                                                 |
| `toggle(id, checked)`  | `<ItemGroup>`'s `onSelect`: a checked item moves to the end, an unchecked one leaves.                                |
| `clear()`              | Empties the selection.                                                                                               |

- The functions keep their identity. With the memoized items, selecting one
  item renders only that item again.
- Items that leave the view leave the selection.
- A change of filter, tab or category, or `selectable` turning off,
  empties it.
- `initial` is the view's (as in `useNotifications`), for a list rendered
  on the server.

## Use the provider's texts with `useNotificationLabels`

`useNotificationLabels()` returns `{ labels, locale }`: the texts and the
locale the nearest `<NotificationsProvider>` was given. Use it in a custom
component that renders the package's strings itself. Both are `undefined`
without a provider. In React the object keeps its identity while neither
changes. In Vue each is a read-only ref, and `labels.value` keeps its
identity while its entries do not change. See
[Translations and icons](./translations-and-icons.md) for the keys.

<!-- react -->

**React**

```tsx
import { trans, useNotificationLabels } from 'adonis-inertia-notifications/react'

function InboxTitle() {
  const { labels } = useNotificationLabels()
  // The provider's text first, else the app's or the built-in one.
  const own = labels?.inbox_title
  return <h2>{typeof own === 'string' ? own : trans('inbox_title')}</h2>
}
```

<!-- vue -->

**Vue**

```vue
<script setup lang="ts">
import { computed } from 'vue'
import { trans, useNotificationLabels } from 'adonis-inertia-notifications/vue'

const { labels } = useNotificationLabels()
// The provider's text first, else the app's or the built-in one.
const title = computed(() => {
  const own = labels.value?.inbox_title
  return typeof own === 'string' ? own : trans('inbox_title')
})
</script>

<template>
  <h2>{{ title }}</h2>
</template>
```

<!-- /framework -->

Pass `locale` to `Intl` for dates and numbers.

## Build a list from the building blocks

The notification center and the notifications page are built from
`<NotificationItem>`, `<ItemGroup>`, `<InboxHeader>` and `<SelectionBar>`.
Use them in a list of your own. The panel and the page themselves are
described in [Components](./components.md).

### Render items with `<NotificationItem>` and `<ItemGroup>`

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
| `itemRef(item)`                            | group            | Hands each list item to the seen tracker. Return the same callback for an id.                                    |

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

### Add the header and the selection bar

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

#### `<InboxHeader>`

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
  [The pause on screen](./preferences-and-pause.md#the-pause-on-screen)). The menu exists when it offers "Archive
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
[Set up the app entries](./getting-started.md#set-up-the-app-entries)). `listScope(url, state)` reads the scope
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

#### `<SelectionBar>`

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

## Use the framework-free core

`adonis-inertia-notifications/client` is the core every layer is built on.
It has no React or Vue code. Use it for another framework, for code
outside components, or for helpers that `./react` and `./vue` do not
re-export. The last column says whether `./react` and `./vue` re-export a
function too.

| Purpose                     | Functions and classes                                                                                                                         | Also in `./react` / `./vue`                                                                                                                                                                                  | Types                                                                                                                                                                  |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start and reach the client  | `initNotifications(bindings, opts)`, `getNotificationsClient()`                                                                               | `getNotificationsClient`. Their `initNotifications(opts)` takes no bindings: it builds them from Inertia.                                                                                                  | `InitOptions`, `RuntimeOptions`, `NotificationsClient`, `NotificationsPart`, `PartName`, `ArrivalToastsOption`                                                                                          |
| Parts                       | `toasts`, `counts`, `item`, `realtime`, `arrivalToasts`, `crossTab`, `announcements`, `inbox`, `preferences`, `push`, `alerts`, `allParts` (each also in `./client/<entry>`) | all | `ToastsOptions`, `CountsOptions`, `RealtimePartOptions`, `ArrivalToastsOptions`, `AllPartsOptions` |
| Inertia and realtime        | `createInertiaBindings(router, http, options?)`, `transmitAdapter`                                                                            | `transmitAdapter`                                                                                                                                                                                            | `InertiaBindings`, `BindingsOptions`, `PageSource`, `RequestFailure`, `VisitOptions`, `RealtimeAdapter`                                                               |
| Actions                     | `runAction(action, bindings)`, `runItemAction(inbox, item, index, bindings, event?)`                                                          | `runItemAction`. Their `runAction(action)` runs through the active client.                                                                                                                                  | `RunnableAction`, `ActionOutcome`, `ActionClick`                                                                                                                       |
| Errors                      | `InboxHttpError`, `InboxTimeoutError`, `InboxAbortedError`, `claimActionErrors(inbox)`, `claimRequestFailure(error)`                                                        | all                                                                                                                                                                                                          | `ErrorToastContent`, `ErrorToastEntry`, `ErrorToastKey`, `ErrorToastMessages`, `ErrorToastsOption`                                                                    |
| Inbox state and items       | `itemHref`, `unreadCount`, `isSnoozed`, `groupItems`, `itemControls`, `runItemControl`, `createSeenTracker`                                   | all                                                                                                                                                                                                          | `InboxApi`, `InboxView`, `InboxViewInitial`, `InboxState`, `InboxSharedState`, `InboxViewState`, `LoadOptions`, `MarkAllScope`, `OpenClick`, `InboxBatchAction`, `InboxFilter`, `InboxGroup`, `ItemControl`, `ItemControls`, `ItemControlActions`, `ItemControlsOptions`, `InboxItemLabels`, `SeenTracker`, `SeenTrackerOptions`, `VisibilitySource` |
| Snooze and actors           | `snoozeOptions`, `snoozeTime`, `stackedActors`, `actorsText`                                                                                  | all                                                                                                                                                                                                          | `SnoozeOption`                                                                                                                                                         |
| Header, tabs and selection  | `inboxTabs`, `inboxTabId`, `listHref`, `listScope`, `tabForKey`, `toggleSelected`, `batchControls`, `runBatchControl`                         | all                                                                                                                                                                                                          | `InboxScope`, `InboxTabProps`, `InboxHeaderLabels`, `SelectionBarLabels`, `BatchControl`, `BatchControlActions`                                                        |
| Pause                       | `pauseEnd`, `pauseChoices`, `pausedLine`, `headerMenu`                                                                                        | none                                                                                                                                                                                                         | `PauseChoice`, `PausePreset`, `HeaderMenu`, `InboxPauseOptions`                                                                                                        |
| Preferences                 | `receives`, `isLocked`, `preferencesTable`, `preferencesView`                                                                                 | none                                                                                                                                                                                                         | `PreferencesState`, `PreferencesStore`, `PreferencesInvalid`, `PreferencesProblem`, `PreferencesTable`, `PreferencesView`, `PreferencesLabels`, `PreferencesColumn`, `PreferencesRow`, `PreferencesSection`, `PreferencesCell`, `PreferencesGlobalCell` |
| Digests and hours           | `frequencyColumn`, `frequencyCell`, `frequencyApplies`, `hoursView`, `toggleDay`, `addRange`, `removeRange`, `setRange`, `dayProblem`, `weekdayName` | none                                                                                                                                                                                                         | `FrequencyCell`, `NotificationHoursChange`, `HoursView`, `HoursViewOptions`, `HoursDays`, `HoursDayView`, `HoursRangeView`, `NotificationHoursLabels`                  |
| Browser alerts and web push | `requestNotificationPermission`, `pushDeviceView`, `otherPushDevices`, `pushTagOf`                                                            | `requestNotificationPermission`. They also export `usePush` and `<PushDevices>`.                                                                                                                            | `AlertsOptions`, `PushState`, `PushStore`, `PushReason`, `PushRequestState`, `PushDeviceState`, `PushDeviceView`, `PushLabels`, `OtherPushDevice`                      |
| Toasts                      | none (use `getNotificationsClient().toast`)                                                                                                   | `toast`                                                                                                                                                                                                      | `ToastApi`, `ToastOptions`, `ToastInput`, `ToastContent`, `ToastUpdate`, `ToastAction`, `ToastActionInput`, `ToastCloseReason`, `ToastSettings`, `ToastState`, `VisibleToast`, `PromiseMessages`, `PromiseToast`, `TrackMessages`, `TrackVisitOptions`, `VisitCallbacks` |
| Texts and icons             | `trans`, `setTranslations`, `DEFAULT_TRANSLATIONS`, `resolveIcon`, `setIconResolver`                                                          | all                                                                                                                                                                                                          | `TranslationKey`, `TranslationOverrideKey`, `TranslationOverrides`, `TranslationParams`, `TranslationValue`, `IconContext`, `IconResolverFn`                           |

The hours and frequency helpers are described with the hours editor in
[Digests and notification hours](./digests-and-hours.md). `claimActionErrors`
is for a custom list that shows `actionError` itself: call it while the
list is on screen (in an effect, returning the release it gives you).
While any claim is held, a failed action raises no toast, because the
banner already says the same thing.

The client returned by `getNotificationsClient()` holds the stores, each
with its part (`client.inbox` with `inbox()`, and so on). Code that reads
`client.inbox` or `client.preferences` outside the components lists the
part itself: `allParts()` leaves both out.

| Member            | Description                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------- |
| `inbox`           | The inbox (`InboxApi`): `view(name)`, `releaseView(name)`, `onArrival`, `onReceive`, `serverNow()` and the actions of `useNotifications`. |
| `toast`           | The toast store, with `configure`, `clear` and `destroy`.                                           |
| `preferences`     | The preferences store (see [usePreferences](#build-a-preferences-screen-with-usepreferences)).      |
| `push`            | The web push store (see [usePush](./web-push.md#build-your-own-control-with-usepush)).               |
| `configure(opts)` | Changes options without creating the client again.                                                  |
| `destroy()`       | Stops the client. See [Views and their lifetime](#views-and-their-lifetime).                        |

Outside React and Vue, run an item's action with
`runItemAction(client.inbox, item, index, client.bindings)`. Call it
synchronously in the click handler.

### Write your own Inertia bindings

`createInertiaBindings(router, http)` connects the core to Inertia's router
and http client; `./react` and `./vue` call it for you. Bindings of your
own (an `InertiaBindings` other than `createInertiaBindings()`'s) have
these members:

| Member                                             | Description                                                                                                                                                                       |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `onFlash(listener)`                                | The page's flash.                                                                                                                                                                 |
| `onPage(listener)`                                 | The page props after every navigation (the first one included) and every successful visit, partial reloads included.                                                            |
| `onHttpResponse(listener)`                         | Every response through Inertia's http client, errors included.                                                                                                                    |
| `onHttpException(listener)`                        | A visit got an answer Inertia would show in its error dialog. Return `false` to cancel the default.                                                                              |
| `onRequestFailure(listener)`                       | A request through Inertia's http client failed (never the inbox's own `request()` calls). `claimRequestFailure()` works with `createInertiaBindings()` only: it reports in the next task, without the claimed failures.                                                                                        |
| `visit(url, opts)`                                 | An Inertia visit.                                                                                                                                                                 |
| `request(method, url, data, headers, { signal })`  | The inbox's own requests, with `'get'`, `'post'` and `'delete'`. `unmuteGroup()` sends `'delete'` with a JSON body (`{ group }`), so send `data` for `'delete'` as for `'post'`. `signal` aborts the request (the inbox's timeout); bindings that cannot abort may ignore it. |
| `setUrl(url, { replace })` (optional)              | Changes the address bar for the list page without a request. Without it, the list uses `history.replaceState`.                                                                    |

When `setUrl` returns a promise, settle it only once the address is written
or the visit dropped (pass Inertia's `onFinish`). An `async setUrl` that
only calls `router.push` settles before Inertia writes the history entry,
and the list goes back to the old tab for a moment.

## Example: a bell with shadcn/ui

This example and the next one are for React.

```tsx
import { useState } from 'react'
import { Bell } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useNotifications } from 'adonis-inertia-notifications/react'
import { useHoldArrivalToasts } from '@/hooks/use_hold_arrival_toasts'

export function NotificationBell() {
  const { counts, items, loaded, nextCursor, load, loadMore, markAllSeen, read, runAction } =
    useNotifications()
  const [open, setOpen] = useState(false)
  // The hook of "Hold arrival toasts while your panel is open".
  useHoldArrivalToasts(open)

  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) return
    if (!loaded) void load()
    if (counts.unseen > 0) void markAllSeen()
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative">
          <Bell className="size-5" />
          {counts.unread > 0 && (
            <span className="absolute -top-1 -right-1 rounded-full bg-red-500 px-1 text-xs text-white">
              {counts.unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 space-y-2">
        {items.map((item) => (
          <div
            key={item.id}
            className={item.readAt ? 'opacity-60' : ''}
            onClick={() => read(item.id)}
          >
            <p className="font-medium">{item.title}</p>
            {item.body && <p className="text-sm text-muted-foreground">{item.body}</p>}
            {item.actions.map((a) => (
              <Button
                key={a.label}
                size="sm"
                variant="link"
                onClick={(e) => {
                  // Keep the row's own click (mark as read) out of it.
                  e.stopPropagation()
                  runAction(a)
                }}
              >
                {a.label}
              </Button>
            ))}
          </div>
        ))}
        {nextCursor && (
          <Button variant="ghost" onClick={() => loadMore()}>
            Load more
          </Button>
        )}
      </PopoverContent>
    </Popover>
  )
}
```

This uses shadcn/ui on Radix. With shadcn/ui on Base UI, the trigger takes
a `render` prop instead of `asChild`:
`<PopoverTrigger render={<Button variant="ghost" size="icon" className="relative" />}>`.

## Example: showing toasts with sonner

```tsx
import { useEffect, useRef } from 'react'
import { toast as sonner } from 'sonner'
import { useToasts } from 'adonis-inertia-notifications/react'

// Sonner has no `default`, `loading` keeps its own spinner, and custom types
// (`'deployment'`) are unknown to it: those use the plain `sonner.message`.
const SONNER_TYPES = ['info', 'success', 'warning', 'error', 'loading'] as const
const show = (type: string) =>
  (SONNER_TYPES as readonly string[]).includes(type)
    ? sonner[type as (typeof SONNER_TYPES)[number]]
    : sonner.message

export function SonnerBridge() {
  const { toasts, dismiss, pause, runAction } = useToasts()
  const shown = useRef(new Set<string>())
  useEffect(() => {
    for (const t of toasts) {
      // Skip toasts on their way out, and each toast after its first time.
      if (t.state !== 'visible' || shown.current.has(t.id)) continue
      shown.current.add(t.id)
      // Sonner times it now; ours stays (paused) until Sonner closes it, so
      // its actions still run through the store (URL rule, keepOpen).
      pause(t.id, 'sonner')
      const close = () => dismiss(t.id)
      const action = t.actions[0]
      show(t.type)(t.title, {
        id: t.id,
        description: t.description ?? undefined,
        duration: t.duration ?? Infinity, // null: stays until dismissed
        action: action && { label: action.label, onClick: () => runAction(t.id, 0) },
        onDismiss: close,
        onAutoClose: close,
      })
    }
  }, [toasts, dismiss, pause, runAction])
  return null
}
```

Render `<SonnerBridge />` next to sonner's `<Toaster />`.

## Details and limits

### Which items a view lists

- **Built-in filters and a category** are decided locally. `all` lists
  what is not archived, `archived` what is, and `unread` what is unread and
  not archived. An item read while listed stays until the next load, so
  rows do not jump. A category matches `item.category`.
- An item older than the pages loaded so far (an id older than the loaded
  pages) is left for `loadMore()` to bring, so the list stays in order.
- **A view on a configured tab** uses the item's `tabs`: the keys of the
  tabs it matches. The server computes them, since a tab's meta stays
  there. The same filter and category rules apply.
- Pages already loaded stay. An arrival or an unarchive is inserted. An
  edit (`update`) that moves an item to another category or tab takes it
  out of one view and into another.
- A message received while a view loads a page is replayed on top of that
  page. Past 20 such messages, the view reloads its first page instead.
- **A background reload** (that one, a moved revision, `refresh()` after a
  reconnect, `reload()`) fetches the first page only. A view with several
  pages loaded merges it, as described for `reload()`, so `items` and
  `nextCursor` beyond the first page survive. A copy read before the
  server stored an own action still takes that action: a row archived a
  moment ago does not come back with the reload. `load()` and a change of
  scope replace the list.

### Views and their lifetime

Views live as long as something renders them:

- A view whose last subscriber leaves (the last
  `useNotifications({ view })` unmounts) stops taking changes at once and
  is released on the next microtask. So StrictMode's unmount and remount,
  and a fast remount, keep it. A later mount gets a fresh view and loads
  it again; names do not pile up.
- A view nobody ever subscribed to (`load()` called directly, a prefetch)
  and the `'default'` view stay. They are reloaded in place in the
  background (revision change, reconnect, more than 20 messages during a
  load).
- `inbox.releaseView(name)` forgets a view at once: answers in flight are
  ignored and its functions do nothing. `view(name)` then creates a new
  one. `releaseView('default')` does nothing: the default view is never
  released.
- `client.destroy()` also stops the inbox. Its requests in flight are
  aborted and their timers cleared; nothing reaches the state, and a
  pending `mutes()` rejects with `InboxAbortedError`. Later calls do
  nothing. Another signed-in user (a new inbox identity) aborts the
  previous inbox's requests the same way.
- Web push has requests of its own, which neither of these aborts.
  Destroying the client closes no push on screen and releases nothing;
  only another person, a sign-out or a release do.

### Bulk changes

The bulk changes of the hook (`markAllRead`, `archiveAll`, `markAllSeen`)
are bound to its view and act on the list on screen:

- They send that view's `tab` and `category`. A `category` given to the
  call wins.
- The `before` bound is the newest row that view shows. When it shows none
  (empty, or the archive), or on the core API without `view`, the bound is
  the newest row of every loaded list outside the archive, then the newest
  id the bell counted.
- Either way, an item a view holds in `pending` was not seen and never
  sets the bound.
- From a tab view, only the rows of that tab change at once, and the
  counts are not zeroed before the answer. The browser cannot count a
  tab's unread items in other categories, so only the rows it changes move
  the badge until the server answers.
- `markAllSeen()` from a view on a category marks that category's items
  only. The unseen count moves by the rows changed, not to zero, until the
  server answers.

### Held views

A held view (`holdArrivals(true)`) also holds what enters it in other
ways: an edit, or an `unread` / `unarchive` made in another list, another
tab or another device, goes to `pending`, not into `items`.

- Items always enter where their id sorts (on top when newest), and
  `showPending()` merges the same way.
- A row that moves to the top under a new id (a `key()` re-send, a
  collapse, a woken snooze) while held keeps its old row in place, inert:
  an action on it sends nothing. The new one waits in `pending`.
  `showPending()` (or `holdArrivals(false)`) swaps them, so the row count
  never drops under the reader.
- When the new one cannot be fetched, the old row stays the same way and
  the view reloads once in the background.

### Items being fetched and failed actions

An item being fetched (an arrival or an edit) keeps the state changes made
around it. Reading, seeing or archiving it while its new content loads, or
just before (an action whose answer has not come), gives the new content
in that state; the last change wins. An older answer never replaces a newer
one: a fetch that a newer event overtook asks again.

A failed action is rolled back in every view, `remove()` included (the row
comes back). When something else touched the item while the action was in
flight (its content was fetched, another action or a message changed it),
the item is fetched once more. So the row shows what the server has, not
the copy from before the action.

### Silent actions

Some actions run without the user asking: the "seen" reports the lists
send as rows come into view, `markAllSeen()` (also when your own code
calls it) and the snooze wake. Their failure rolls back without setting
`actionError`. So neither a list's banner nor a toast says anything, and an
earlier failure of the user's stays on screen. They try again at the next
report, call or wake.

### Snoozed items

- A view on `filter: 'snoozed'` lists the running snoozes. The server
  decides: an item it lists there stays, even when the browser's clock says
  its time passed, until a refresh brings it back.
- With `snooze` not in `allowedActions`, a view asked for `'snoozed'` loads
  `'all'`, as the server does.
- The store arms one timer at the next snooze end (`counts.wakeAt`, or an
  earlier `snoozedUntil` of a loaded item), at most 24 days ahead at a
  time, and then asks the server. Its read brings the item back on top
  under a new id.
- With realtime connected, that is a counts request (the arrivals come as
  messages). Without realtime, `refresh()` reloads the lists too, which is
  what brings the item to an open list (as does a poll that finds more
  unread items than the store knew).
- When a snooze is still due after a wake that brought nothing back, the
  next wake waits 5 s, then twice as long each time, up to 5 minutes. A
  loaded row still due after three wakes stops counting until its data
  changes.
- When the page comes back to the front (a tab in the background, a laptop
  asleep), a timer that slept through its time is armed again.

### Without realtime

Without realtime, two counts tell a list it is out of date:

- `counts.latest`, the newest id on top of the inbox, tells an arrival.
- `counts.visible`, the number of rows in the inbox list, tells a row back
  under its old id.

Each list keeps the mark and the number it was read with. Any answer that
carries counts (a poll, `refresh()`, a write, `mutes()`, a next page, a
tail check, another list's page) with a newer mark or more rows reloads,
once, the lists read with less, with their tail to verify. The pages loaded
stay, merged below the fresh first page.

- The reload waits for the page reads in flight (their marks may already
  show it) and for the own writes in flight: until those writes answer, or
  at the latest until the poll after the answer or poll that first carried
  the mark.
- A list's mark only rises with its own page reads. So a row it learned
  another way (a row that moved to the top, found by an item fetch; an own
  unarchive of an item newer than the mark) costs one background reload,
  never a missed arrival.
- An own action that brings no item back never reloads, whether unread
  rises or not. An own unarchive or unsnooze reloads each loaded list once.
- A reload whose page carries the same mark and number starts no other.
- A reload that fails is tried again on the next answer, since a list is
  raised only by its own page reads.
- With realtime live the messages do this instead. An arrival seen before
  the channel went live reloads the lists then.
- A server that sends no `latest` gets no reload from the counts at all.

---
title: useNotifications
description: Read the inbox and change it from your own React or Vue markup, with views, actions, counts and selection.
---

# The inbox: `useNotifications`

`useNotifications()` is the hook (React) or composable (Vue) that reads the
inbox and changes it. Use it for a list, a bell or a counter with your own
markup:

```tsx
const { counts, items, loaded, loading, error, read, load } = useNotifications()
// Another list of the same page (a panel next to a full page, a widget):
const panel = useNotifications({ view: 'panel' })
```

In Vue, each field is a read-only ref (`counts.value` in the script, `counts`
in the template) and the actions are plain functions. Call it in `setup`. See
[How the Vue composables differ](./build-your-own.md#how-the-vue-composables-differ).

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

## Shared state

The same in every view:

| State                                          | Type                                                                          | Description                                                                                                                                                                                            |
| ---------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ready`                                        | `boolean`                                                                     | The shared prop was seen. `false` on a logged-out page.                                                                                                                                                |
| `counts`                                       | `{ unread; unseen; at; latest?; visible?; pausedUntil?; categories?; tabs? }` | Kept current by page visits, realtime, other tabs and polling.                                                                                                                                         |
| `categories` / `tabs`                          | `{ key; label; unread }[]`                                                    | The configured categories and tabs (`[]` when none).                                                                                                                                                   |
| `selectable`                                   | `boolean`                                                                     | Whether items can be selected for `batch()`. Default `true`.                                                                                                                                           |
| `actionError`                                  | `Error \| null`                                                               | The last action that failed. Its optimistic change was rolled back in every view.                                                                                                                      |
| `pendingActions`                               | `Record<string, number>`                                                      | Item id → index of the action `runItemAction` is running (see [Run an item's action](./item-actions.md#run-an-items-action)).                                                                                           |
| `pendingChanges`                               | `Record<string, string>`                                                      | Item id → name of the change asked for by item (read, archive, snooze, mute…; one item or a batch) that still waits for the server's answer. "Seen" reports and the bulk "all" changes are not listed. |
| `pauseOptions`                                 | `{ presets } \| null`                                                         | The pause menu's presets (`30`, `'tomorrow'`…). `null` while the app does not offer pausing. See [Pause from your own UI](./item-actions.md#pause-from-your-own-ui).                                                     |
| `pausedUntil`                                  | `string \| null`                                                              | When the user's pause ends (ISO), `null` when not paused. Judged by the store's estimate of the server's clock, and cleared by itself at the end.                                                      |
| `preferences`                                  | `boolean`                                                                     | Whether the app offers preferences (the shared prop's `preferences`).                                                                                                                                  |
| `channel`, `url`, `allowedActions`, `revision` |                                                                               | From the shared prop.                                                                                                                                                                                  |
| `identity`                                     | `string \| null`                                                              | The shared prop's opaque key of whose inbox this is. A change of it (or of `channel` / `url`) means another inbox: every list and count is dropped.                                                    |
| `categoryFilter`, `filterCategories`           | `boolean`, `InboxCategory[]`                                                  | Whether there are category chips, and the chips in order (every category, or the config's subset with its labels).                                                                                     |
| `inboxAbsent`                                  | `boolean`                                                                     | The page has no inbox: its prop was missing before any page shared it (a guest page, `shareInbox` not wired), or the user logged out. A list shows its empty state instead of loading.                 |
| `signedOut`                                    | `boolean`                                                                     | The page's inbox prop is `null`, or an inbox request answered 401: nobody is signed in (as opposed to a missing prop).                                                                                                                   |

## View state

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
| `verifyFrom` | `string \| null`                               | Rows with an id below it are "to verify": realtime messages may have been lost, and a background reload read only the first page again. See [Verify rows after lost messages](./arrivals.md#verify-rows-after-lost-messages). |

## Actions

Every action is bound once per client (view actions once per view), so the
functions keep their identity across renders.

| Action                                 | Description                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `load({ filter?, category?, tab? })`   | Fetch the first page of this view. Omitted fields keep their value, `null` clears. Changing one clears the list while it loads. A new `load()` supersedes a `load` or `loadMore` in flight. `load('unread')` also works. Called before the shared prop arrives, it waits for it.                                                          |
| `loadMore()`                           | Fetch the next page of this view. It never waits for a tail check: when rows are to verify, the check runs in the background once the page has landed.                                                                                                                                                                                   |
| `verify()`                             | Read again every row to verify and merge them. See [Verify rows after lost messages](./arrivals.md#verify-rows-after-lost-messages).                                                                                                                                                                                                                  |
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
| `snooze(id, until)` / `unsnooze(id)`   | Snooze an item until a `Date`, or end its snooze. See [Snooze from your own menu](./item-actions.md#snooze-from-your-own-menu).                                                                                                                                                                                                                           |
| `mute(item)` / `unmute(item)`          | Mute or unmute the item's thread (`item.group`). See [Mute a thread](./item-actions.md#mute-a-thread).                                                                                                                                                                                                                                                    |
| `mutes()` / `unmuteGroup(group)`       | The muted threads (`GET /mutes`: `{ group, mutedAt }[]`; rejects on failure), and the unmute of one thread by its group, optimistic like `unmute(item)`. For a muted-threads screen.                                                                                                                                                     |
| `pause(until)` / `resume()`            | Pause the user's notifications (a preset, a `Date` or an ISO string), or end the pause. Optimistic. See [Pause from your own UI](./item-actions.md#pause-from-your-own-ui).                                                                                                                                                                               |
| `batch(action, ids, { until? })`       | Run `'read' \| 'unread' \| 'seen' \| 'archive' \| 'unarchive' \| 'delete' \| 'snooze' \| 'unsnooze'` on the given ids, in requests of 100, each optimistic with its own rollback. Resolves with the ids of the requests the server took (a seen tracker sends the others again). `'snooze'` needs `until`. `'seen'` always works and fails silently. The others answer 404 (an `actionError`) when `selectable` is off. |
| `open(item, event?)`                   | Marks the item read (not awaited) and visits its `url` like an action: Inertia for this origin, a plain navigation otherwise, unsafe urls refused. A modified click is left to the browser. A prevented click does nothing.                                                                                                              |
| `refresh({ list? })`                   | Refetch the counts, and every loaded view unless `list: false`. With `list: false`, the views still reload when the counts show more unread items than the store knew. A failure shows nothing.                                                                                                                                          |
| `runItemAction(item, index, event?)`   | Run an item's action and save its `result` once it succeeded. See [Run an item's action](./item-actions.md#run-an-items-action).                                                                                                                                                                                                                          |
| `runAction(action)`                    | Run any `ActionData`: Inertia visit, external link or DOM event.                                                                                                                                                                                                                                                                         |

The bulk changes (`markAllRead`, `archiveAll`, `markAllSeen`) act on the
list of the hook's view. See [Bulk changes](#bulk-changes) for the exact
scope.

## Show counts on chips and tabs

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

## Which items a view lists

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

## Bulk changes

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

## Silent actions

Some actions run without the user asking: the "seen" reports the lists
send as rows come into view, `markAllSeen()` (also when your own code
calls it) and the snooze wake. Their failure rolls back without setting
`actionError`. So neither a list's banner nor a toast says anything, and an
earlier failure of the user's stays on screen. They try again at the next
report, call or wake.

## Select items with `useSelection`

`useSelection(view?, { initial? })` keeps the selection of one view, for
the checkboxes of your list and the `<SelectionBar>`. The Vue example of
[Build your own notification UI](./build-your-own.md) uses it; the React panel in
[Add the header and the selection bar](./building-blocks.md#add-the-header-and-the-selection-bar)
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

---
title: Arrivals and live lists
description: Mark items seen, react to arrivals and keep a list of your own correct with and without realtime.
---

# Arrivals and live lists

What a list or a bell of your own does as notifications arrive: mark what
the user saw, react to an arrival, and stay correct when a realtime message
is lost. Read [`useNotifications`](./use-notifications.md) first.

## Mark items seen as the user scrolls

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
  time was over (still waiting for the delay) are sent first, as inertiaui/notifications does. An item still timing is dropped.
- Without `IntersectionObserver` (server rendering) the tracker does
  nothing. Nothing touches the DOM at import.

## React to arrivals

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

## Hold arrival toasts while your panel is open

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

## Verify rows after lost messages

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

## Views and their lifetime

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

## Held views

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

## Items being fetched and failed actions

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

## Snoozed items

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

## Without realtime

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

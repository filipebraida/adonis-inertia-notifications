---
title: Item actions in your own UI
description: Open an item, run its action, snooze it, mute its thread and offer the pause from your own markup.
---

# Item actions in your own UI

What a row of your own does when the user opens it, runs its action, snoozes
it or mutes its thread, and how to offer the pause. The actions come from
[`useNotifications`](./use-notifications.md); the helpers (`itemHref`,
`snoozeOptions`…) are exports of the package. In Vue, the state fields are
refs.

## Open an item

`open(item, event)` marks the item read and visits its url.
`itemHref(item)` returns the url a row may render as `<a href>`, or
`undefined` when there is none or the url rule refuses it. Render the row
as a link only then. `open(item, event)` leaves modified clicks (new tab
and so on) to the browser.

## Run an item's action

An action declared with `.result('Approved')` on the server (see
[`ToastAction`](../sending/messages.md#add-buttons-toastaction)) replaces the item's actions with that text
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

## Snooze from your own menu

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
  when `counts.wakeAt` comes. See [Snoozed items](./arrivals.md#snoozed-items).
- `isSnoozed(item, now)` compares with the browser's clock. Use it for
  drawing only.

## Mute a thread

Muting is by thread. `mute(item)` marks every loaded item of `item.group`
as `muted` at once, in every list. No count moves. Nothing is sent for an
item without a group, or for a thread already in that state.

A page or an item fetched around the mute (read before the server had it)
still shows it muted. One read after it shows what the server says.

## Pause from your own UI

With `pause` in the config (see
[Turn pausing on](../people/pause-snooze-mute.md#turn-pausing-on)), `pauseOptions` holds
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

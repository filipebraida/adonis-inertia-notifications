---
title: Toasts on screen
description: "The Toaster component: props, colors, toasts of your own, keyboard, and the toasts of arriving notifications."
---

# Toasts on screen: `<Toaster>`

The Toaster shows the toasts of the client's toast store: toasts flashed on
the server by `ctx.toast` (see
[Show a toast from the server](../sending/toasts.md)), or made with
[`toast()`](./use-toasts.md#show-a-toast-from-the-browser) in the browser. It handles stacking, timers, swiping, the keyboard
and screen readers.

Render exactly one Toaster, in a place that a visit never unmounts. The best
place is next to `<App>` in `createInertiaApp`'s `setup`, as in
[The shortest setup](./components.md#the-shortest-setup). Then guest pages and signed-in
pages share it, whatever layout they use.

A persistent layout works too. A layout that each page renders itself is
mounted again on every visit. The toasts survive it, because they live in the
client. But two such layouts on one page would render two Toasters.

On the server and during hydration the Toaster renders nothing. The toasts
appear once the page is hydrated, in an element of their own appended to
`<body>`.

## Toaster props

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
[Durations, duplicates and the queue](./use-toasts.md#durations-duplicates-and-the-queue).

### Toaster labels

`labels` holds the texts of one Toaster. Without it, the texts come from the
translations (`setTranslations()`, keys `toaster_label`, `toast_dismiss`,
`toast_count`, `toast_type_*` and `toaster_hotkey_*`; see
[All the text keys](../reference/text-keys.md)).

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

## Change the colors and spacing of the toasts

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
| `--toast-offset-top`                                                                                                         | The gap above the top toasts, see [below](#keep-the-top-toasts-below-a-fixed-header) |

## Keep the top toasts below a fixed header

`offset` moves the toasts away from every edge, and makes them narrower on a
phone. To leave room at the top only, set `--toast-offset-top` in your CSS:

```css
:root {
  --toast-offset-top: 5rem;
}

dialog {
  --toast-offset-top: initial;
}
```

- It applies to the `top-*` positions, those of a single toast included.
  There it replaces `offset`. The bottom positions, the sides and the width do
  not change.
- Without it, the top toasts use `offset`, as the other edges do.
- It is the distance from the top of the screen. Any CSS length works, such as
  a `calc()`. On a phone with a notch, the toasts never go above the safe
  area. The two are not added up.
- It is inherited, so set it on `:root` or on `body`, in a media query if only
  some screens need it.
- Toasts move into an open modal `<dialog>` and take the value it has there.
  `initial` brings back `offset`, for a dialog that covers the header. The
  notification center does the same while it is a sheet, on narrow screens.

## Render toasts of your own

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

## How toast actions behave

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

## Keyboard and screen readers in the toasts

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

## Arrival toasts

A notification that arrives in real time shows a toast when its message asked
for one (`InboxMessage.toast('success')`, see [Send inbox messages](../sending/messages.md)). This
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
[Hold arrival toasts while your panel is open](./arrivals.md#hold-arrival-toasts-while-your-panel-is-open)).

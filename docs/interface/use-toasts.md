---
title: useToasts and toast
description: Show toasts from the browser and render them with your own markup, with durations, duplicates and the queue.
---

# Show toasts with `useToasts` and `toast`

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

## Show a toast from the browser

Toasts arrive from the server's `ctx.toast` (see [Show a toast from the server](../sending/toasts.md)):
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

## Toast actions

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
| `toast.runAction`, `useToasts().runAction` (as in inertiaui/notifications) | `runAction(id, index, event?)` | action `index` of the toast `id`         |
| `renderToast` / `components` helpers                          | `runAction(index, event?)`     | the same, bound to the toast being drawn |
| `adonis-inertia-notifications/client`                         | `runAction(action, bindings)`  | any `ActionData`, low level, no toast    |

For an inbox item's action, `useNotifications().runAction(action)` and the
top-level `runAction(action)` from `./react` (or `./vue`) run any
`ActionData` through the active client.

## Durations, duplicates and the queue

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

## A Toaster name nobody shows

A toast sent to `toaster: 'sidebar'` while no `<Toaster name="sidebar">`
(or `useToasts('sidebar')`) is mounted would never show. The console warns
once per name. The check waits until some Toaster is mounted, so the first
page's toasts, which arrive before the app renders, do not trigger it.

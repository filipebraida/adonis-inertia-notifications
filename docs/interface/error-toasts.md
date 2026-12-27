---
title: Error toasts
description: The toasts shown when a request or an inbox action fails, their texts, and how to show a failure in a form instead.
---

# Error toasts

The toasts that tell the user something failed: an action on a notification,
or any request of your app. Read this page to change their texts, or to show
a failure in your own form instead.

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

<!-- react -->

**React**

```tsx
const inbox = getNotificationsClient()!.inbox!
useEffect(() => claimActionErrors(inbox), [inbox])
```

<!-- vue -->

**Vue**

```ts
import { onMounted, onUnmounted } from 'vue'
import { claimActionErrors, getNotificationsClient } from 'adonis-inertia-notifications/vue'

let release: (() => void) | undefined
onMounted(() => (release = claimActionErrors(getNotificationsClient()!.inbox!)))
onUnmounted(() => release?.())
```

<!-- /framework -->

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
[Texts and languages](./texts.md)). Every server error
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

### Show a failure in the form instead

A form that tells the user about a failed connection itself would show it
twice, next to the toast. `claimRequestFailure(error)` says the app shows this
failure, and leaves its toast out. It also comes from `/client/toasts`, for an
app with toasts alone:

<!-- mirror: tests/types/readme/claim_request_failure.tsx -->

```tsx
import { useState } from 'react'
import { useForm } from '@inertiajs/react'
import { claimRequestFailure } from 'adonis-inertia-notifications/react'

export function InviteForm() {
  const form = useForm({ email: '' })
  const [offline, setOffline] = useState(false)

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        form.post('/invites', {
          onStart: () => setOffline(false),
          onNetworkError: (error) => {
            claimRequestFailure(error) // the alert below replaces the toast
            setOffline(true)
            return false // Inertia's own: no `networkError` event, no unhandled rejection
          },
        })
      }}
    >
      <input value={form.data.email} onChange={(e) => form.setData('email', e.target.value)} />
      <button disabled={form.processing}>Invite</button>
      {offline && <p role="alert">No answer from the server. Check your connection.</p>}
    </form>
  )
}
```

`useHttp` hands over the same error, in React and in Vue:

<!-- mirror: tests/types/readme/claim_request_failure_vue.ts -->

```ts
import { ref } from 'vue'
import { useHttp } from '@inertiajs/vue3'
import { claimRequestFailure } from 'adonis-inertia-notifications/vue'

const offline = ref(false)
const search = useHttp({ term: '' })

function submit() {
  offline.value = false
  search
    .post('/search', {
      onNetworkError: (error) => {
        claimRequestFailure(error)
        offline.value = true
      },
    })
    .catch(() => {}) // useHttp also rejects with the failure
}
```

- The claim is for that failure alone. Another request's failure still
  toasts, at the same url too, and a toast already open stays open.
- Without a claim the toast shows, even when `onNetworkError` returns `false`.
- Claim inside the callback, before any `await` and not in an effect. The
  toast waits for the callbacks of the request, and a later claim does not
  close it.
- An `http.onError` handler of your own that awaits a request or a timer makes
  Inertia hold `onNetworkError` back past that wait, so the claim comes too
  late. Start that work without returning its promise.
- For a visit, only a failure without an answer can be claimed: Inertia hands
  `onHttpException` the response, not the error. `useHttp` rejects with the
  error, so a `catch` can claim an error status too.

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
- A failure the app claimed does not toast. See
  [Show a failure in the form instead](#show-a-failure-in-the-form-instead).
- The inbox's own requests never toast. See
  [Inbox requests and error toasts](#inbox-requests-and-error-toasts).

## Inbox requests and error toasts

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

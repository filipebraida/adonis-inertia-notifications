---
title: Devices and shared computers
---

# Devices and shared computers

## Build your own control with `usePush`

`usePush()` gives web push on this device, for a control of your own. The
built-in device control is built on it. Every component shares one store;
outside a component, use `getNotificationsClient().push`.

<!-- react -->

**React**

<!-- mirror: tests/types/readme/use_push.tsx -->

```tsx
import { usePush } from 'adonis-inertia-notifications/react'

// A control of your own, for a page without <NotificationPreferences>.
export function PushOnThisDevice() {
  const push = usePush()
  // null: the app sends no pushes, or this browser has no web push.
  if (push.deviceState === null) return null
  if (push.reason === 'blocked') {
    return <p>Notifications are blocked: allow them in the site settings.</p>
  }
  if (push.reason === 'home-screen' || push.reason === 'insecure') return null
  return (
    <button
      type="button"
      aria-disabled={push.busy}
      // From the click: enable() asks for the permission first.
      onClick={() => void (push.subscribed ? push.disable() : push.enable())}
    >
      {push.subscribed ? 'Turn off on this device' : 'Turn on on this device'}
    </button>
  )
}
```

<!-- vue -->

**Vue**

In Vue, `usePush()` is a composable: each field is a read-only ref. Call it
in `setup`.

```vue
<script setup lang="ts">
import { usePush } from 'adonis-inertia-notifications/vue'

// A control of your own, for a page without <NotificationPreferences>.
const { deviceState, reason, subscribed, busy, enable, disable } = usePush()

// From the click: enable() asks for the permission first.
const toggle = () => void (subscribed.value ? disable() : enable())
</script>

<template>
  <!-- deviceState null: the app sends no pushes, or this browser has no web push. -->
  <template v-if="deviceState !== null">
    <p v-if="reason === 'blocked'">
      Notifications are blocked: allow them in the site settings.
    </p>
    <button
      v-else-if="reason !== 'home-screen' && reason !== 'insecure'"
      type="button"
      :aria-disabled="busy"
      @click="toggle"
    >
      {{ subscribed ? 'Turn off on this device' : 'Turn on on this device' }}
    </button>
  </template>
</template>
```

<!-- /framework -->

| Field              | Description |
| ------------------ | ----------- |
| `available`        | The app sends pushes (the shared prop has `push`). |
| `supported`        | This browser can receive pushes. |
| `permission`       | The browser's notification permission: `'default'`, `'granted'` or `'denied'`. |
| `subscribed`       | This device receives the signed-in user's pushes. |
| `busy`             | Turning push on or off is in progress. |
| `reason`           | Why push cannot turn on here, or why the last request failed (table below), or `null`. |
| `request`          | `{ action: 'subscribe' \| 'unsubscribe', status: 'pending' \| 'brave' \| 'failed' }` while a request runs or after it failed (its retry runs the same action). `null` once it succeeded. |
| `devices`          | The user's devices (`PushDevice[]`, this one marked `current`) once `loadDevices()` ran, else `null`. |
| `deviceState`      | The device control's state: `'off'`, `'on'`, `'busy'`, `'blocked'`, `'home-screen'`, `'insecure'`, `'brave'` or `'failed'`. `null` while the control hides (no push, or a browser without it). |

| `reason`        | Meaning |
| --------------- | ------- |
| `'insecure'`    | The page is not on HTTPS. |
| `'unsupported'` | The browser has no web push. |
| `'home-screen'` | iPhone or iPad outside the Home Screen, on a page that links a web app manifest. Without a manifest: `'unsupported'`. |
| `'blocked'`     | The user blocked notifications. |
| `'brave'`       | Brave, with its Google push setting off. |
| `'failed'`      | The last request failed. |

| Action             | What it does |
| ------------------ | ------------ |
| `enable()`         | Turns push on for this device. Call it from a click: it asks for the permission first (browsers refuse or hide a prompt outside a click). Then it registers the worker, subscribes and saves the subscription. A save answered 409 `vapid-key-changed` subscribes once more with the key the answer carries. Once the new subscription is saved, the row of the one it replaced is removed. This device's own row is only removed by `disable()`. |
| `disable()`        | Turns push off for this device: the server first, then the browser. A failure leaves it on, with `request` failed. |
| `loadDevices()`    | Loads `devices`. |
| `removeDevice(id)` | Removes another device. It leaves `devices` at once, and comes back with the toast `inbox_push_remove_failed` (id `inbox:push-remove-failed`) when the server refuses. Use `disable()` for this device. |

Good to know:

- Nothing asks for the permission on load; only `enable()` does.
- On the server, and while hydrating, the state is "unavailable". The
  browser's state follows after hydration, so the server render matches.
- A browser that lost its subscription (site data cleared, or dropped by
  the browser) shows off and does not subscribe again by itself; the user
  turns it on again. Its old row stays in the user's other devices until a
  push to it is refused (404 or 410) or the user removes it.
- Turning push on waits at most 10 s for the worker to activate, then ends
  in `failed` with a retry.
- A person keeps at most 20 devices: a new one removes the least recently
  active.
- For another framework, `pushDeviceView(state, labels?)` and
  `otherPushDevices(devices, labels, locale, now)` from `./client` give the
  texts and buttons the built-in control shows.
- `pushTagOf(item)` from `./client` is the tag of an item's push and
  system notification (see
  [The tag](./push-behavior.md#the-tag-what-replaces-what-on-a-device)).

## Tenants and the link

A device belongs to the **person**, not to the tenant. The table has no
tenant column: a person who turned push on gets the pushes of every tenant
on that device. You cannot turn push on in one tenant only.

The `open` route finds the item in any tenant of its owner, filtered by the
owner's type and id, never wider: the current tenant first, then the
others. So a push of tenant A opens while tenant B is current, and the read
is announced to tenant A's tabs.

The item's url then opens as a click on its row would:

- a path of the app: an Inertia visit;
- a url on another origin: the whole window. The route answers an Inertia
  request with a 409 and `X-Inertia-Location`.

## Shared computers

A push subscription belongs to the browser, not to the session. Once
subscribed, the browser receives whatever the server sends to it, whoever
is signed in. The server finds "this browser's device" through the device
cookie the browser got when it subscribed: `inbox_push_device`, signed,
`httpOnly`, `sameSite: lax`, for a year.

**Recommended on shared computers:**

- set `push.preview: 'generic'`, so a lock screen and the notification
  centre show "New notification" and nothing of the content. The page's
  own system notification (`alerts.desktopNotifications` in a hidden tab)
  follows it too: the shared prop carries `push.preview` and the title;
- tell users to sign out, or to turn push off for that device before they
  leave;
- a user can remove a device they no longer use from the list of other
  devices, on any other device ("Remove").

The server forgets a browser's device at these points:

| What happens in the browser | Its device |
| --------------------------- | ---------- |
| The user signs out (`session_auth:logged_out`) | **With the device cookie:** removed, whoever owns it, and the cookie is cleared on the sign-out response. **Without it** (cleared, or no longer verifying): nothing is removed. See "Without the device cookie" below. |
| Another user signs in (`session_auth:login_succeeded`) | **With the device cookie:** the previous user's device is removed at once. **Without it:** nothing is removed at the sign-in. Either way the browser still holds the subscription: the new user's next page check releases it (below), and the previous user's notifications on screen close. |
| The same user signs in again | Kept. |
| The same user switches tenant | Kept, and nothing changes in the page: the device, the pushes on screen and the answers in flight are the person's (`push.owner`). |
| A remember-me sign-in on a later request | Nothing changes (that event is not a sign-in). |
| An admin impersonates a user (the guard logs them in) | With the device cookie, the admin's device on that browser is removed, on purpose. |
| The cookie was cleared (or no longer verifies), the subscription kept | The next page of the **same** user keeps it: the server finds the device by its endpoint and writes the cookie again. The next page of **another** user releases it. |
| The session **expires** without a sign-out | Kept: **its pushes keep arriving in that browser** (see the gap below). |

**The sign-in and sign-out listeners.** The package listens to the session
guard's two events by name, without importing `@adonisjs/auth`. It does
nothing with push off. Both listeners find the device through the cookie
that the sign-in or sign-out request carries.

After another user's sign-in, the browser keeps a stale device cookie. It
names a device that is gone, which every route reads as "no device". Only
the routes that own the cookie clear or replace it: subscribe,
unsubscribe, release (when it holds that endpoint's hash), removing this
browser's device, and a sign-out.

**The check of each page** covers what the listeners cannot see (no
cookie, a sign-in the listeners missed). On each page load where
notifications are allowed and the browser holds a subscription of the
package's worker, the page sends it back to the server
(`POST {prefix}/push/subscribe` with `refresh: true`).

- The server saves it, and writes the device cookie again, only when that
  endpoint's device is the signed-in user's. It finds the device by its
  endpoint, whatever the cookie says. When no device has the endpoint,
  it also accepts a cookie that names one of the user's devices: a push
  service renewed the browser's endpoint.
- A device removed elsewhere, or an endpoint that is another owner's
  device, gets `{ subscribed: false }`. A refresh never moves a device from
  one owner to another: only a click does.
- Only that explicit answer makes the page release the subscription:
  `POST {prefix}/push/release` (which removes the row of that exact
  endpoint, whoever owns it: holding the endpoint proves the browser holds
  it), then the browser's own unsubscribe. Every notification of the
  worker on screen closes.
- An error status, no answer, a redirect to a login page, an HTML or empty
  body leave the subscription alone.
- A 409 `vapid-key-changed` (a device the server knows, subscribed with a
  key from before a rotation) replaces the subscription instead, as
  [Keys](./push-operations.md#keys-rotation-and-environments) says.

The page never subscribes by itself: only the user's click does (and a
device the server confirmed whose VAPID key changed gets a new
subscription). Every subscribe, refresh, unsubscribe and release runs under
one Web Lock, `adonis-inertia-notifications:push`, held until the server
answers, so two tabs never interleave them. After a release, the new user
turns push on for themselves with one click.

**Pushes on screen when the person changes.** Each page's shared prop
names the person (`push.owner`, an opaque key). When a page names another
person than the last one this page knew, every notification of the worker
on screen closes. Pages without push in between (such as a signed-out page
from history) do not make it forget. A sign-out page closes them too. The
same person in another tenant closes nothing.

**Without the device cookie.** A browser can hold a subscription without
its cookie: the cookies were cleared but not the site's data, or the
cookie no longer verifies (after an `APP_KEY` change). The sign-out and
sign-in listeners do not see it until a page writes the cookie again. The
next signed-in page does: the same user keeps the device (push stays on,
and the cookie is written again), and another user's page releases it, as
above. A sign-out made before such a page leaves the device receiving.

**The gap that remains: a session that expires.** A session that ends
without a sign-out (it timed out, or the browser was closed with a
session-only cookie) fires no event, and a signed-out page has no inbox
prop, so nothing releases the browser. On a browser nobody else signs in
to, the previous user's pushes keep showing until:

- a send to it fails (the push service answers that the subscription is
  gone, and the device is removed), or
- the device is removed from another browser (the list of other devices,
  "Remove").

Another user's sign-in there removes it (with the device cookie), or that
user's next page releases it. This is why the recommendations above
matter.

### Apps with their own guard or resolver

- **The sign-in compares owners.** On a sign-in, the device stays only
  when it is the signing-in user's. The owner comes from
  `push.ownerOf(user, { guardName })` when set, else from the user's
  `inboxTarget()` (the `withInbox()` mixin), else from `notifiableType`
  and `user.id`. The `type` must be the stored notifiable type exactly,
  and the id is compared as `String(id)`. A user that cannot be named (the
  hook throws or answers `null`, no id) counts as someone else: the device
  goes, and the log says so.
- **An app with `inbox.resolveNotifiableUsing()`** must set
  `push.ownerOf` to give the same owner. Otherwise every sign-in removes
  the user's own device (push turns itself off). Without it, one warning
  is logged when the app is ready (in the `web` process), or at the first
  sign-in for a resolver set later, and `inbox:push:check` shows it.

  <!-- mirror: tests/types/readme/push_owner.ts -->

  ```ts
  // config/inbox.ts, for an app whose admins sign in with their own guard
  // and are their own notifiable type (inbox.resolveNotifiableUsing(...)).
  import { defineConfig } from 'adonis-inertia-notifications'

  export default defineConfig({
    notifiableType: 'users',
    push: {
      publicKey: env.get('VAPID_PUBLIC_KEY'),
      privateKey: env.get('VAPID_PRIVATE_KEY'),
      subject: env.get('VAPID_SUBJECT'),
      // The owner the resolver gives for this user; null when it cannot say
      // (the device of this browser is then removed).
      ownerOf: (user, { guardName }) => {
        const id = (user as { id: number }).id
        return guardName === 'admin' ? { type: 'admins', id } : { type: 'users', id }
      },
    },
  })
  ```

- **Sign-outs the session guard does not see** (an access token, an SSO
  logout, a custom flow): call `inbox.push.forgetDevice(ctx)`. It clears
  the cookie on that response at once and never throws. It resolves once
  the device is removed. A failing delete is tried three times, 25 ms and
  50 ms apart, then logged, so a flow that awaits it may wait for all
  three attempts while the database fails.

  <!-- mirror: tests/types/readme/push_forget_device.ts -->

  ```ts
  import inbox from 'adonis-inertia-notifications/services/main'

  // A sign-out the session guard does not see (an API token, an SSO logout).
  export async function signOut(ctx: HttpContext) {
    // Clears the device cookie on this response and removes the device of
    // this browser; never throws.
    await inbox.push.forgetDevice(ctx)
    await revokeToken(ctx)
    return ctx.response.redirect('/')
  }
  ```

### Delete a user's devices with the account

The devices are kept until a push to them fails. A deleted user receives
nothing more, but their endpoints, browsers and origins stay in the table.
Remove them where you delete the account:

```ts
await user.delete()
await inbox.push.forgetOwner({ type: 'users', id: String(user.id), tenantId: null })
```

## Turn on web push from your own control with `usePush`

`usePush()` is the store behind the device control of
`<NotificationPreferences>` (also exported alone as `<PushDevices>`). It
returns whether this device receives pushes and why it cannot, the actions
`enable()`, `disable()`, `loadDevices()` and `removeDevice(id)`, and the
user's other devices. In Vue each field is a read-only ref. The fields, the
examples and the details are in
[Build your own control with `usePush`](#build-your-own-control-with-usepush).

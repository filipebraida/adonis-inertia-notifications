---
title: Push commands and troubleshooting
description: The commands that create keys, check the setup and send a test push, and fixes for common problems.
---

# Push commands and troubleshooting

The commands that set up, check and test [web push](./web-push.md), and what
to do when a push does not arrive.

## Commands (`inbox:push:*`)

| Command | What it does |
| ------- | ------------ |
| `node ace inbox:push:vapid` | Prints a new key pair as the three env lines, their `start/env.ts` declarations and the `push` block, with a placeholder subject (`mailto:you@example.com`) to replace. It writes no file, so it has no `--force` (inertiaui/notifications writes `.env`). Run it again for a new pair, which makes every device subscribe again. |
| `node ace inbox:push:check` | Checks the push setup, says how to fix each failure, and exits with 1 when a check fails. Fits a deploy step. |
| `node ace inbox:push:test <id>` | Sends a test push to every device of that owner (of `notifiableType`) and prints what became of it on each device. |

### `inbox:push:check`

It boots the app itself, so keys that stop the boot show as a failed
check, with their message. It checks, in order:

1. push is on (when it is off because no key is set, it says so and
   stops);
2. the keys (it shows the public key shortened, never the private one);
3. the subject;
4. the table;
5. the worker route and its file;
6. the push column;
7. the base of the links;
8. `push.ownerOf`.

A subject on `localhost` or `example.com`, no push column, and a resolver
without `push.ownerOf` only warn, and warnings do not change the exit
code. Without `push.url` and with no device yet (a fresh deploy), the base
of the links passes: each device's links will use the origin it subscribes
from, and there is nothing to check until one does.

```text
[ success ] Push configured
[ success ] VAPID keys: BJXpiJ8g…UiqQ (one P-256 pair)
[ success ] VAPID subject: mailto:ops@acme.test
[ success ] Subscriptions table: inbox_push_subscriptions
[ success ] Service worker route: /_notifications/push/worker.js
[ success ] Push preference column: push
[ success ] Links: https://app.acme.test
[ success ] Web push is ready. Send a test push with "node ace inbox:push:test <id>"
```

### `inbox:push:test <id>`

It stores no inbox row, waits for the push, and prints one line per
device: the browser and system, the push service's host (never the
endpoint), the status, and the outcome.

| Outcome | Meaning |
| ------- | ------- |
| `accepted` | The push service took it. |
| `refused: <reason>` | The push service's status and reason. |
| `removed` | 404 or 410, or the subscription expired. |
| `skipped` | Another VAPID key, a host off `push.hosts`, or no base for the link. |
| `failed` | No answer: a network error or a timeout. |

It exits with 1 when the owner has no device or no device accepted it.

```text
[ success ] Chrome on macOS · fcm.googleapis.com · 201 · accepted
[ error ] Firefox on Linux · updates.push.services.mozilla.com · 410 · removed: <reason>
[ info ] 1 of 2 devices accepted the test push; a device that is offline shows it once it is back online
```

The test push says "Test push" / "Pushes reach this device. Open it to go
to the app." (the server texts `inbox.push_test_title` and
`inbox.push_test_body`, in the app's default locale). It opens the app's
root (`push.url` with its path, else the device's origin), carries no item
(`data` is `{}`), and has the tag `inbox-push-test`, so each test replaces
the previous one. `inbox.push.sendTest(target)` is the same send from code.

## Troubleshooting

### The app does not boot, or push is off

| Symptom | Cause | Fix |
| ------- | ----- | --- |
| The boot logs "web push is off: "push" in config/inbox.ts has no keys and no subject", and no control shows. | The three `VAPID_*` variables are empty in this environment. | Set the three (from `node ace inbox:push:vapid`). |
| The app does not boot: `"push.privateKey" must be set …` (or `publicKey`), or `"push.subject" must be a mailto: address or an https:// URL`. | Some of the three are set, not all. | Set all three, or none to keep push off. |
| The app does not boot: "VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not one P-256 pair". | The keys come from two pairs (two environments, two runs of the command). | Copy both from one `inbox:push:vapid` output, or rotate (every device subscribes again). |
| The app does not boot: "Web push needs VAPID_PUBLIC_KEY …" or "… is not a valid P-256 private key". | A key was cut or changed when copied. | Copy both keys again from the same pair. |
| The app does not boot: `channel "push" covers "push", which needs the "push" config`. | A preference column covers `push` and `config/inbox.ts` has no `push` block. | Add the `push` block (its values may be empty), or rename the column. |
| The boot warns that `resolveNotifiableUsing()` is set without `push.ownerOf`, and push turns off at each sign-in. | The sign-in cannot tell the user's own device apart. | Set `push.ownerOf` to give the resolver's owner (see [Apps with their own guard or resolver](./push-devices.md#apps-with-their-own-guard-or-resolver)). |

### The control or the column is missing, or turning on fails

| Symptom | Cause | Fix |
| ------- | ----- | --- |
| No push column in the preferences table. | The app did not declare one, or push is off (the three `VAPID_*` unset): the table then leaves a push-only column out. | Set the keys (`node ace inbox:push:check`). Else add `push: { label: 'Push', via: ['push'] }` to `preferences.channels`, and `'push'` to the `channels` of the categories that list theirs. |
| No device control. | Push is off (no `push` in the shared prop), the component is not on the page, or the browser has no web push. | Run `node ace inbox:push:check`. Render `<NotificationPreferences>` or `<PushDevices>`, or build the control with `usePush()`. |
| The control says push needs a secure connection. | The page is on plain `http://`, not `localhost`. | Serve it over HTTPS. |
| An iPhone says push only works from the Home Screen (the page links a manifest). | Safari on iOS offers push only to a site on the Home Screen. | Add a web app manifest (`"display": "standalone"`). The user adds the site to the Home Screen and opens it from there. |
| Turning push on fails in Brave. | Brave turns off Google's push service. | Turn on "Use Google services for push messaging" in Brave's privacy settings, then try again. |
| "Push notifications could not be turned on" (the control's `failed`). | Saving the subscription failed: its push service is not in `push.hosts` (422), the table is missing (500), the worker did not activate in 10 s, a request failed, or the server answered 409 `vapid-key-changed` again after the one replacement (servers with different keys). | Look at the `POST {prefix}/push/subscribe` answer and the server log. Add the host to `push.hosts`, run the migration, check that the worker route answers. |
| The first `POST {prefix}/push/subscribe` or `GET {prefix}/push/devices` answers 500 (the database says the table does not exist). | Push is on and the migration did not run. | `node ace configure adonis-inertia-notifications`, then `node ace migration:run`. `inbox:push:check` reports it. |
| A new worker version does not reach signed-out browsers. | The worker route is behind an auth middleware of an enclosing group. | Register `router.notifications()` outside that group (see [The service worker](./push-behavior.md#the-service-worker)). |

### `inbox:push:test` reports a problem

| Symptom | Cause | Fix |
| ------- | ----- | --- |
| 403 from `web.push.apple.com`, such as `BadJwtToken`. | Apple refuses the subject (as inertiaui/notifications reports). | Set `VAPID_SUBJECT` to an address or URL on a domain you own, not `localhost` or `example.com`. |
| Another 400, 401 or 403. | The push service refuses the VAPID token: a wrong subject, or a subscription made with another key than the one stored (a browser that does not tell its key is stored with the current one). | Run `node ace inbox:push:check`. Then open the app on that device (the page's check replaces a subscription of an older key), or turn push off and on there. |
| `removed` with 404 or 410. | The user blocked notifications or cleared the site's data, and the push service forgot the subscription. | Nothing: the device was removed. The user can turn push on again. |
| `removed` with "the subscription expired". | The browser gave an expiry time that passed. | Turn push on again in that browser. |
| `skipped` with "another VAPID public key". | The device subscribed before the keys were rotated. | Open the app on that device with notifications allowed. |
| `skipped` with an endpoint "not allowed". | The device's push service left `push.hosts` after it subscribed. | Add the host back, or let the user turn push on in a browser whose push service is listed. |
| `skipped` with "no origin to link to". | No `push.url`, and the device stored no origin. | Set `push.url`. |
| `failed` with "did not answer" or a network error. | The server cannot reach the push service. | Allow outgoing HTTPS from the server to the hosts of `push.hosts`. |
| 429. | The push service limits how many pushes it takes from your server. | Try again later; spread large sends (see [Large sends](./push-operations.md#large-sends)). |
| The push services accept the test push, but nothing shows. | The system silences the browser (Focus, Do Not Disturb), or a desktop Chrome is not running. | Allow notifications for the browser in the system settings; keep the browser running. |

### Pushes do not go out, or go to the wrong place

| Symptom | Cause | Fix |
| ------- | ----- | --- |
| No notification is pushed. | The message does not call `.push()`, or the notification does not go through the `inbox` channel. | Call `.push()` on the `InboxMessage`, and deliver by `inbox`. |
| A notification arrives without a push. | It arrived quietly (a pause, its throttle, `.quiet()`), or the user turned push off for its category. | Nothing. See [What pushes and what does not](./web-push.md#what-pushes-and-what-does-not). |
| A category is never pushed to a user. | The user receives that category only by other channels: a push needs the in-app choice on. | Nothing. The table shows the push switch disabled, "Turn on In the app to use Push". |
| Pushes stop after a deploy, logged as skipped for "another VAPID public key". | The deploy brought other keys. | Deploy the old keys, or let each device subscribe again (see [Keys](./push-operations.md#keys-rotation-and-environments)). |
| A device listed under "Other devices" that no longer exists. | That browser lost its subscription (site data cleared); the server keeps its row until a push to it is refused. | Nothing, or "Remove" it: the row goes at its next push (404 or 410) anyway. |
| The previous user's pushes show on a shared computer. | The session expired without a sign-out, or the browser signed out without its device cookie (and no signed-in page loaded since). | See [Shared computers](./push-devices.md#shared-computers): `preview: 'generic'`, sign out, or remove the device. |

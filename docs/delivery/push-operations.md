---
title: Running web push
description: The push configuration, sends from scripts and to many people, and how to rotate the keys.
---

# Running web push

Running [web push](./web-push.md) in production: its configuration, sends
from scripts and to many people, and the keys.

## Configuration (`push`)

| Key           | Default                       | Description |
| ------------- | ----------------------------- | ----------- |
| `publicKey`   | (required)                    | The VAPID public key: a P-256 point of 65 bytes, URL-safe base64. Padded or standard base64 is read too, and turned into unpadded URL-safe base64. Browsers subscribe with it. |
| `privateKey`  | (required)                    | The VAPID private key: 32 bytes, URL-safe base64 (padded or standard base64 is read too). Signs each push. Kept out of a printed or serialized config. |
| `subject`     | (required)                    | A `mailto:` address or an `https://` URL where a push service can reach you. Apple refuses `localhost` and `example.com` (as inertiaui/notifications reports): use a domain of yours, also locally. |
| `url`         | the subscribing page's origin | The absolute base of the links a push opens, such as `https://app.acme.com`. See the note below. |
| `icon`        | `null`                        | The icon of a push whose actor has no `https` avatar: an absolute `https://` URL without a user name (a boot error otherwise). |
| `preview`     | `'full'`                      | `'generic'` sends "New notification" (`inbox.push_generic_title`) with no body and no avatar, so a lock screen shows nothing of it. See [Shared computers](./push-devices.md#shared-computers). |
| `ttl`         | `86400`                       | Seconds a push service keeps a push for a device that is offline. |
| `urgency`     | `'normal'`                    | `'very-low'`, `'low'`, `'normal'` or `'high'` (the `Urgency` header). |
| `hosts`       | the four below                | The push services the server may call: an exact host, or `*.` and a domain for its subdomains. The default lists Chrome's, Firefox's, Safari's and Edge's: `fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`. |
| `concurrency` | `50`                          | How many sends the default dispatcher runs at once in this process. A send is one notification to all of one person's devices (up to 20 requests). See [Large sends](#large-sends). |
| `dispatch`    | `null`                        | `(send, job) => void \| Promise`: run each push's sending yourself (`send`), or hand its `job` (plain JSON) to a queue whose worker calls `inbox.push.deliver(job)`, in place of the default dispatcher. Return the queue's promise: a rejection is logged. See [Large sends](#large-sends). |
| `ownerOf`     | `null`                        | `(user, { guardName }) => { type, id } \| null`: who a user signing in is, as the inbox names its owner. Set it when you use `inbox.resolveNotifiableUsing()`. See [Apps with their own guard or resolver](./push-devices.md#apps-with-their-own-guard-or-resolver). |
| `localeOf`    | `null`                        | An alias of the top-level `localeOf` (see [Push texts in the user's language](./web-push.md#push-texts-in-the-users-language)). Setting both fails at boot. |

Outside the block, `pushTable` (default `inbox_push_subscriptions`) names
the table. The published migrations create that name: for another one,
edit them before you run them.

**When to set `push.url`.** Without it, each device's links use the origin
it subscribed from, as its request said; a device with neither is skipped
and logged.

| Your app | `push.url` |
| -------- | ---------- |
| Behind a proxy that adds a sub-path the router does not know | Set it, with the path: `https://acme.com/app`. |
| Prefixes its own routes (a group around `router.notifications()`) | Do not set it: the router already puts that prefix in each link, and `push.url`'s path would be added twice. |
| Reached on more than one origin | Leave it unset: the worker opens only links of its own origin and sends any other to the root. |

**Boot checks.** `defineConfig` fails at boot, naming the key, on:

- a subject that is not `mailto:` or `https://`;
- a malformed `hosts` entry (a scheme, a port, a path, a user name, a bare
  `*`, `*.com`);
- an option of the wrong type.

The provider then checks the keys. A pair that is not one P-256 pair stops
the boot with a message naming `VAPID_PUBLIC_KEY` or `VAPID_PRIVATE_KEY`
and the fix (`node ace inbox:push:vapid`), never a key.

**Keys missing.** With `publicKey`, `privateKey` and `subject` all unset or
empty (a machine whose environment has none), push is off and the boot
logs one warning:

```text
web push is off: "push" in config/inbox.ts has no keys and no subject (set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT to turn it on)
```

The app boots, the push column of the preferences is accepted, and nothing
is pushed. The table leaves out a column that covers only `push`: users
are not offered a switch that does nothing, and a save to it is ignored.
Its stored choices stay and apply again once the keys are set. A column
whose `via` also names a Facteur channel still shows.

With only some of the three set, the boot fails, naming what is missing.
So a production deploy that forgot all three runs with push silently off:
watch for that line, and run `node ace inbox:push:check` in the deploy (it
exits with 1 when push is off).

## Send from scripts and transactions

A push goes out after its notification is stored, without making the send
wait: `await facteur.notification(...).send()` resolves before the push is
out. Most of the time that is what you want.

Two cases need `await inbox.push.settled()`. It settles once every push
dispatched so far is done (queued ones included). It never rejects and
never waits for a transaction.

| Case | Why |
| ---- | --- |
| A script, a command or a job that exits after sending | A process that stops loses the pushes still in flight or queued in memory. Await `settled()` before it ends (`node ace inbox:push:test` does). |
| A send in a transaction | A push of a send made with `.useTransaction(trx)` is dispatched when the transaction commits (nothing on a rollback). Call `settled()` **after** the transaction, not inside its callback: inside, the transaction's pushes are not dispatched yet, so it resolves without them. |

A send in a savepoint (a transaction inside a transaction) waits for the
outermost transaction to commit, then pushes only if its row is still
there.

<!-- mirror: tests/types/readme/push_settled.ts -->

```ts
// A script that stores a notification in its own transaction, then exits.
import db from '@adonisjs/lucid/services/db'
import { InboxMessage } from 'adonis-inertia-notifications'
import inbox from 'adonis-inertia-notifications/services/main'

await db.transaction(async (trx) => {
  // ...the script's own writes, with trx
  const message = InboxMessage.make('Import finished').type('import.finished').push()
  await inbox.store(target, message.useTransaction(trx))
  // Here the push is not dispatched yet: settled() would not wait for it.
})
// After the commit: the push is out once this resolves.
await inbox.push.settled()
```

`settled()` also waits for the deletions of the sign-in and sign-out
listeners. Under a test suite's global transaction, see
[Push under a global transaction](../operate/testing-features.md#push-under-a-global-transaction).

## Large sends

The default dispatcher runs at most `push.concurrency` (50) sends at once
in a process. Each send goes to all of one person's devices (up to 20
requests), so up to 1,000 requests can be in flight. Other sends wait in
memory, in order.

- A queue past 10 × `push.concurrency` (500 by default) is logged as a
  warning, again at most once a minute while it stays that long.
- A notification to a thousand users therefore waits in memory for its
  turn, and a process that exits loses what is still queued.
- Each send reads its row again right before it goes out: a row read,
  archived or deleted while it waited (the user read it in an open tab)
  pushes nothing.

For large sends, you have two options.

**Send from your queue's jobs.** Use one job per batch of recipients, and
await `inbox.push.settled()` at the end of each job, so a job ends only
once its pushes are out.

**Hand each push to your queue.** `push.dispatch(send, job)` replaces the
default dispatcher and gets each push in two forms. For each push, call
**either** `send()` in this process **or** `inbox.push.deliver(job)` in a
worker, never both: both push it twice.

| Form | What it is |
| ---- | ---------- |
| `send` | The sending in this process: a function that never rejects (it logs its own failures). `settled()` counts it once it starts. It reads the row again first, as `deliver(job)` does for read, archived and deleted rows. Run it when you want (pace it, hand it to a worker pool in the process). A queue that persists its jobs cannot store it, because it is a function. |
| `job` | The same push as plain JSON (`PushJob`): `{ kind: 'adonis-inertia-notifications:push', owner: { type, id }, tenantId, id, critical }`. The row's owner, tenant and id, and whether the send was critical; nothing secret, no text. Store it in a queue that persists its jobs (Redis, a database), and have its worker, in any process, call `await inbox.push.deliver(job)`. |

<!-- mirror: tests/types/readme/push_queue.ts -->

```ts
// config/inbox.ts: hand each push to the queue as a job (plain JSON).
import env from '#start/env'
import { defineConfig } from 'adonis-inertia-notifications'

export default defineConfig({
  push: {
    publicKey: env.get('VAPID_PUBLIC_KEY'),
    privateKey: env.get('VAPID_PRIVATE_KEY'),
    subject: env.get('VAPID_SUBJECT'),
    dispatch: (_send, job) => queue.add('inbox-push', job),
  },
})

// The queue's worker, in another process: the row is read again there.
import type { PushJob } from 'adonis-inertia-notifications'
import inbox from 'adonis-inertia-notifications/services/main'

queue.process('inbox-push', (data) => inbox.push.deliver(data as PushJob))
```

What `inbox.push.deliver(job)` does:

- It reads the row again. Nothing is pushed for a row that is gone, read
  or archived by then, for one that arrived quietly, or for one whose owner
  turned the push off meanwhile. The exceptions are a locked category
  (read again from your config and the row) and a job that says
  `critical`.
- It reads the devices then, and removes the dead ones as a direct send
  does.
- It never rejects for a failed send (logged), only for something that is
  not such a job (a `TypeError`).
- `settled()` does not count it: the queue awaits it.
- It trusts the job's `critical`: no row stores it, so a job that claims
  it skips the owner's push preference. Keep the queue private, and never
  build a job from a request.

Return the queue's promise, as in the example. A dispatch hook that
throws, or whose returned promise rejects (the queue is down), is logged
and that push is not sent; the notification stays stored. Do not write
`void queue.add(...)`: a promise the hook discards is out of the package's
reach, and its rejection is unhandled, which stops a Node process.
`push.concurrency` does not apply to a dispatch of your own.

## Keys: rotation and environments

A push service accepts a push only when it is signed with the key the
browser subscribed with. So:

- **Use one pair everywhere** that sends to the same devices: every server,
  every worker process. A device subscribed against one environment's key
  does not get the pushes of another's.
- **Rotate only when you must** (a private key that leaked). There is no
  way to move the devices to a new key without each of them subscribing
  again.

**What a rotation does.** Every device must subscribe again. The sender
knows each device's key, skips the devices of the old key, and logs one
warning per send:

```text
N push device(s) skipped: subscribed with another VAPID public key, each must subscribe again
```

A device gets pushes again once its user opens the app on it with
notifications allowed:

1. The page sends the key of its subscription (`applicationServerKey`)
   with each save, where the browser tells it. The server stores the
   device with it.
2. The server answers a key it no longer signs with by a 409 carrying the
   current key. This also covers a page rendered before the deploy (its
   prop has the old key).
3. From that answer on, the page uses the key it was told instead of its
   prop's (the next page brings the new key anyway). So "Turn on" in a page
   rendered before the deploy subscribes with the current key too: its
   save's 409 replaces the subscription once and saves again. A second
   refusal ends in "failed".
4. The server's device and the cookie stay until the new subscription is
   saved, which replaces the old row through the cookie. Once saved, the
   page also removes the old endpoint's row
   (`POST {prefix}/push/unsubscribe`, for a browser without the cookie).
   A failure there is ignored, and the sender skips that row as "another
   VAPID public key".

A browser that does not tell the key of its subscription keeps the old
subscription until the user turns push off and on.

When the save fails (a network error, an expired session), the control
shows "failed" with "Try again". The retry saves the subscription the
browser now holds, without asking for the permission again and without
removing anything on the server; push never turns itself off. The old
subscription cannot come back once replaced (a browser holds one
subscription per worker), so a device whose user never retries stays
skipped until it opens the app again.

**Changing `APP_KEY`** (the app's key, not VAPID's) makes every device
cookie unreadable, because it is signed. Push stays on: each browser's next
page of the same user finds its device by the endpoint and writes the
cookie again. Until that page, the sign-out and sign-in listeners cannot
find the device of that browser (see [Shared computers](./push-devices.md#shared-computers)).

## Local development

- `http://localhost` (any port) counts as secure: push works there. A
  local domain such as `http://acme.test` needs HTTPS.
- Your machine sends each push to the browser's push service: it needs to
  reach the internet, and the push services in `push.hosts`.
- Use a real subject. Apple refuses a subject on `localhost` or
  `example.com` (reported by inertiaui/notifications; not verified here).
  `inbox:push:check` warns about both.
- Without the three `VAPID_*` variables on a machine, push is off there:
  the app boots, with one warning.

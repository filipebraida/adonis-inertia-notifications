# Testing

This page shows how to test the code of your app that uses the package: the
notifications it sends, the toasts it shows, and what users choose. The
helpers come from `adonis-inertia-notifications/testing` and work in a Japa
test.

## Check that a notification reached the inbox

Send for real, then read the user's inbox through the inbox manager. In
this example, `InvoicePaid` is a notification class whose `asInboxMessage()`
returns `InboxMessage.make('Invoice {number} paid', { number: this.params.number })`.

```ts
import facteur from '@facteurjs/adonisjs/services/main'
import inbox from 'adonis-inertia-notifications/services/main'

test('a paid invoice reaches the inbox', async ({ assert }) => {
  // The user's inbox: { type, id, tenantId }.
  const target = { type: 'users', id: String(user.id), tenantId: null }

  await facteur.notification(InvoicePaid).params({ number: 'INV-7' }).to(user).send()

  const { rows } = await inbox.list(target)
  assert.lengthOf(rows, 1)
  assert.equal(rows[0].data.title, 'Invoice {number} paid')
  assert.deepEqual(rows[0].data.titleValues, { number: 'INV-7' })
})
```

The inbox stores for real, so you can assert on the database or on the
manager. `inbox.list()` returns one page, newest first, as `{ rows,
nextCursor }`. Each row's `data.title` is the title as the message gave it
(a translation key or a literal), with its values in `data.titleValues`.
The [reference](./reference.md#inbox-manager) lists every method of the manager and the
shape of a target.

Do not use `facteur.fake()` for this test. It records the send without
running the channels, so the inbox channel never stores the notification.
See [Send for real, not with `facteur.fake()`](#send-for-real-not-with-facteurfake).

## The testing helpers

Everything below is exported by `adonis-inertia-notifications/testing`.

| Helper | What it checks or does | Async | Section |
| --- | --- | --- | --- |
| `readToasts(response, options?)` | Returns the toasts a response delivered. | no | [Toasts](#check-the-toasts-of-a-response) |
| `assertToast(assert, response, matcher, options?)` | Fails unless one toast matches. | no | [Toasts](#check-the-toasts-of-a-response) |
| `assertNoToasts(assert, response, options?)` | Fails if the response delivered any toast. | no | [Toasts](#check-the-toasts-of-a-response) |
| `TestChannel` | A Facteur channel that records each message and sends nothing. | no | [Send for real](#send-for-real-not-with-facteurfake) |
| `assertSnoozed(assert, inbox, target, id)` | Fails unless the item is snoozed. | yes | [Snoozes and mutes](#check-snoozes-and-mutes) |
| `assertNotSnoozed(assert, inbox, target, id)` | Fails unless the item exists and is not snoozed. | yes | [Snoozes and mutes](#check-snoozes-and-mutes) |
| `assertMuted(assert, inbox, target, group)` | Fails unless the group is muted. | yes | [Snoozes and mutes](#check-snoozes-and-mutes) |
| `assertNotMuted(assert, inbox, target, group)` | Fails if the group is muted. | yes | [Snoozes and mutes](#check-snoozes-and-mutes) |
| `assertPreferenceSet(assert, inbox, target, category, channel, on)` | Fails unless the choice for a category on a channel is `on`. | yes | [Preferences and pause](#test-preferences-and-the-pause) |
| `assertChannelPreferenceSet(assert, inbox, target, channel, on)` | Fails unless the switch of a whole channel is `on`. | yes | [Preferences and pause](#test-preferences-and-the-pause) |
| `assertPaused(assert, inbox, target, until?)` | Fails unless the person is paused. | yes | [Preferences and pause](#test-preferences-and-the-pause) |
| `assertNotPaused(assert, inbox, target)` | Fails if the person is paused. | yes | [Preferences and pause](#test-preferences-and-the-pause) |
| `fakePush(inbox)` | Records each push instead of sending it. | no | [Push](#test-push) |
| `createPushSubscription(inbox, target, overrides?)` | Stores a device for the target's person. | yes | [Push](#test-push) |
| `assertPushed(assert, fake, target, titleOrPredicate)` | Fails unless a matching push went to the person. | yes | [Push](#test-push) |
| `assertNotPushed(assert, fake, target, titleOrPredicate)` | Fails if a matching push went to the person. | yes | [Push](#test-push) |
| `assertNothingPushed(assert, fake)` | Fails if anything was pushed to anyone. | yes | [Push](#test-push) |
| `assertHeldForDigest(assert, inbox, target, titleOrPredicate, options?)` | Fails unless a matching mail is held. | yes | [Digests and hours](#test-digests-and-notification-hours) |
| `assertNothingHeldForDigest(assert, inbox, target)` | Fails if anything is held. | yes | [Digests and hours](#test-digests-and-notification-hours) |
| `assertDigestSent(assert, channel, target, titleOrPredicate?)` | Fails unless a `TestChannel` received a matching digest. | no | [Digests and hours](#test-digests-and-notification-hours) |
| `assertNoDigestSent(assert, channel, target?)` | Fails if a `TestChannel` received a digest. | no | [Digests and hours](#test-digests-and-notification-hours) |
| `sendDueDigests(inbox, at)` | Runs the digest sender as of a time. | yes | [Digests and hours](#test-digests-and-notification-hours) |
| `assertDigestFrequency(assert, inbox, target, category, frequency)` | Fails unless the category has that frequency. | yes | [Digests and hours](#test-digests-and-notification-hours) |
| `assertWithinNotificationHours(assert, inbox, target, at?)` | Fails unless a time is within the person's hours. | yes | [Digests and hours](#test-digests-and-notification-hours) |
| `assertOutsideNotificationHours(assert, inbox, target, at?)` | Fails unless a time is outside the person's hours. | yes | [Digests and hours](#test-digests-and-notification-hours) |
| `assertAnnouncementVisible(assert, inbox, target, matcher?)` | Fails unless the target sees a matching announcement. | yes | [Announcements](#test-announcements) |
| `assertAnnouncementHidden(assert, inbox, target, matcher)` | Fails if the target sees a matching announcement. | yes | [Announcements](#test-announcements) |

Await every helper marked "async".

The entry also exports these types: `ReadToastsOptions`, `ToastAssert`,
`ToastMatcher`, `ToastResponse`, `ToastData`, `ActionData`,
`InboxAssertManager`, `InboxPreferencesAssertManager`, `TestChannelSend`,
`PushFake`, `PushMatcher`, `PushSource`, `PushTestDevice`,
`PushTestDeviceOptions`, `PushTestManager`, `RecordedPush`, `PushPayload`,
`DigestAssertManager`, `DigestFrequencyAssertManager`, `DigestMatcher`,
`HeldMatcher`, `NotificationHoursAssertManager`, `InboxDigest`,
`InboxDigestEntry`, `InboxDigestRun`, `InboxHeldItem`,
`AnnouncementAssertManager`, `AnnouncementMatcher` and `AnnouncementRow`.

How the helpers work:

- `assert` comes from the test context. Any object with a `fail(message)`
  method works. If `fail()` does not throw, the helper throws the same
  message itself.
- The helpers that read the database take the inbox manager you hand them:
  the app's, from `adonis-inertia-notifications/services/main`. The entry
  itself imports no AdonisJS module.
- The entry has no dependency on Japa or `@japa/api-client`. It imports no
  AdonisJS, Japa or React code (a build test keeps it so). Importing it in
  production code is harmless.
- A failure message names what was expected and what was found.

## Send for real, not with `facteur.fake()`

`facteur.fake()` records a send to a recipient (`.to(user)`) without running
the notification's `shouldSend()`. An anonymous send (`.via()` without
`.to()`) runs `beforeSend()` and `shouldSend()` first. In both cases the fake
never runs the channel builders (`asMailMessage()`, `asInboxMessage()` and
the others). That is where `withInboxRules()` leaves out a channel that is
switched off.

So a send recorded by the fake tells nothing about what the mixin would
have skipped: a category switched off, a muted thread, a used `once()` key.
The fake also never reaches the inbox channel, so nothing is stored and
nothing is pushed. Test all of this with a real send.

With a real send, the inbox stores for real. For the other channels, put a
`TestChannel` in place of the real channel while testing. It records each
message it gets and sends nothing:

<!-- mirror: tests/types/readme/test_channel.ts -->

```ts
// config/notifications.ts
import app from '@adonisjs/core/services/app'
import { channels, defineConfig } from '@facteurjs/adonisjs'
import { inboxChannel } from 'adonis-inertia-notifications'
import { TestChannel } from 'adonis-inertia-notifications/testing'

// In tests, the mail goes to this channel, which records it and sends nothing.
export const sentMail = new TestChannel('mail')

const config = defineConfig({
  // ...
  channels: {
    inbox: inboxChannel(),
    mail: app.inTest ? sentMail : channels.mail(),
  },
})
```

| Member | What it is |
| --- | --- |
| `name` | The channel's name, as given to the constructor. |
| `sent` | Each send since the last `clear()`, oldest first: `{ message, targets, tenantId, to }`. |
| `clear()` | Forgets every recorded send. |

In each entry of `sent`, `message` is what `as<Channel>Message()` built,
`targets` is the notifiable's `notificationTargets()` entry for this channel
(or `.via()`'s), `tenantId` is the send's tenant (`undefined` without one),
and `to` is the notifiable (`undefined` for an anonymous `.via()` send).

One instance lives as long as the test process, so call `clear()` at the
start of each test. Outside tests the `TestChannel` is created but never
used.

## Check the toasts of a response

`readToasts()`, `assertToast()` and `assertNoToasts()` read the toasts a
response delivered. They take a `@japa/api-client` response or a plain
`{ headers, body, flashMessages? }` object.

```ts
import { assertNoToasts, assertToast, readToasts } from 'adonis-inertia-notifications/testing'

// A JSON call: the toasts ride the X-Notifications-Toasts header. Ask for
// JSON, as fetch-like code does; without any hint the request counts as a
// navigation and the toasts are flashed instead (the helpers read that too,
// with the session plugin).
test('saving shows a toast', async ({ client, assert }) => {
  const response = await client.post('/settings').json({ theme: 'dark' }).accept('json')
  assertToast(assert, response, { type: 'success', title: 'Saved' })
  // A subset of the fields; `actions` and other objects are matched by the
  // keys you list. A predicate works too:
  assertToast(assert, response, (toast) => toast.actions.length === 1)
})

// An Inertia page: ask for the page object, the toasts are in its flash.
test('a failed save shows an error', async ({ client, assert }) => {
  const response = await client.get('/settings').header('X-Inertia', 'true')
  assertToast(assert, response, { type: 'error' })
  assert.lengthOf(readToasts(response), 1)
  assertNoToasts(assert, await client.get('/about').header('X-Inertia', 'true'))
})
```

Where the toasts are:

| Request | Where the toasts are |
| --- | --- |
| A JSON call (`.accept('json')`) | The `X-Notifications-Toasts` header. |
| An Inertia page (`X-Inertia: true`) | The top-level `flash` of the page object. |
| A navigation or a redirect | The session flash. |

With the api-client plugin of `@adonisjs/inertia`,
`client.get('/settings').withInertia()` sends the same `X-Inertia` header.

The helpers read the header, the page flash and the session flash together.
A toast found in more than one of them counts once (by `id`). If the app
changed `flashKey`, pass `{ flashKey }` as the last argument.

### Toasts after a redirect

A toast queued before a redirect is flashed to the session. Register the
Japa session plugin, `sessionApiClient(app)` from
`@adonisjs/session/plugins/api_client`, in `tests/bootstrap.ts`, as the
AdonisJS starter kits do. The helpers then read that flash from the
redirect response itself (`response.flashMessages()`), so you assert where
the action happened:

```ts
test('deleting a role in use explains why', async ({ client, assert }) => {
  const response = await client.delete(`/roles/${role.id}`).redirects(0)
  response.assertStatus(302)
  assertToast(assert, response, { type: 'error', title: 'The role still has 2 members.' })
})
```

Without the plugin, request the next page with the same cookies and assert
on it.

### Matching rules

- A listed field must be equal.
- Arrays (such as `actions`) must match in exact length and order. Each
  element is matched as a subset.
- A key set to `undefined` requires the field to be absent.
- `duration: null` means a persistent toast.
- A toast without `data` reads as `data: {}`, as the client renders it.
- A predicate gets each toast and must return `true` for one of them.

A malformed `X-Notifications-Toasts` header, or a body that looks like JSON
but does not parse, fails with a clear error. It is not read as "no
toasts".

## Check snoozes and mutes

These helpers check snoozes and mutes in the database, through the inbox
manager you hand them.

<!-- mirror: tests/types/readme/testing.ts -->

```ts
import inbox from 'adonis-inertia-notifications/services/main'
import { assertMuted, assertNotSnoozed, assertSnoozed } from 'adonis-inertia-notifications/testing'

test('snoozing until tomorrow', async ({ client, assert }) => {
  // The user's inbox: the target the manager takes (see "Inbox manager").
  const target = { type: 'users', id: String(user.id), tenantId: null }
  const until = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
  const response = await client
    .post(`/_notifications/${id}/snooze`)
    .json({ until })
    .accept('json')
    .loginAs(user)
  response.assertStatus(200)
  await assertSnoozed(assert, inbox, target, id)
})

test('muting the thread of an item', async ({ client, assert }) => {
  const target = { type: 'users', id: String(user.id), tenantId: null }
  await client.post(`/_notifications/${id}/mute`).accept('json').loginAs(user)
  await assertMuted(assert, inbox, target, 'issue:42')
  await assertNotSnoozed(assert, inbox, target, id)
})
```

The "Inbox manager" in the comment is in the [reference](./reference.md#inbox-manager).

| Helper | Fails unless |
| --- | --- |
| `assertSnoozed(assert, inbox, target, id)` | The item exists for that owner and tenant, is not archived, and its snooze ends in the future. A snooze that ended but was not brought back yet is **not** snoozed (the item is in the inbox lists again), and the message says so. |
| `assertNotSnoozed(assert, inbox, target, id)` | The item exists and is not snoozed (it never was, the snooze ended, or it is archived). A missing item fails too. |
| `assertMuted(assert, inbox, target, group)` | The target muted the group in its tenant, as stored (`inbox.isMuted()`). This does not depend on `actions.mute`; when muting is off, the message says so. |
| `assertNotMuted(assert, inbox, target, group)` | The target did not mute the group in its tenant. |

`id` may be an id the item had before it moved to the top (after a wake or a
`key()` re-send). The helpers follow it, like `GET /:id/open`, and the
message names the current id.

The helpers only read: a check never brings a snooze back. A failure names
what was expected and what was found ("it is archived", "it was not found",
"its snooze ended at …").

## Test preferences and the pause

Four helpers check the stored preferences and pause, through the inbox
manager. To test that a switched-off category really skips a channel, send
for real, with a [`TestChannel`](#send-for-real-not-with-facteurfake) in
place of the channel.

<!-- mirror: tests/types/readme/testing_preferences.ts -->

```ts
import facteur from '@facteurjs/adonisjs/services/main'
import inbox from 'adonis-inertia-notifications/services/main'
import {
  assertNotPaused,
  assertPaused,
  assertPreferenceSet,
} from 'adonis-inertia-notifications/testing'
import { sentMail } from '#config/notifications'

// InvoicePaid: a withInboxRules() class of category "billing", with mail in deliverBy and an asMailMessage().
test('a category switched off by mail sends no mail', async ({ client, assert }) => {
  const target = { type: 'users', id: String(user.id), tenantId: null }

  // A real send, not facteur.fake(): the class's withInboxRules() reads the choice.
  // On (the default), the mail reaches the test channel: it is in place.
  sentMail.clear()
  await facteur.notification(InvoicePaid).params({}).to(user).send()
  assert.lengthOf(sentMail.sent, 1)

  await client
    .post('/_notifications/preferences')
    .json({ preferences: { billing: { mail: false } } })
    .accept('json')
    .loginAs(user)
  await assertPreferenceSet(assert, inbox, target, 'billing', 'mail', false)

  // Off, the same send leaves the mail out.
  sentMail.clear()
  await facteur.notification(InvoicePaid).params({}).to(user).send()
  assert.lengthOf(sentMail.sent, 0)
})

test('pausing for an hour', async ({ client, assert }) => {
  const target = { type: 'users', id: String(user.id), tenantId: null }
  const until = new Date(Date.now() + 60 * 60 * 1000)
  await client
    .post('/_notifications/pause')
    .json({ until: until.toISOString() })
    .accept('json')
    .loginAs(user)
  await assertPaused(assert, inbox, target, until)
  await client.post('/_notifications/resume').accept('json').loginAs(user)
  await assertNotPaused(assert, inbox, target)
})
```

| Helper | Fails unless |
| --- | --- |
| `assertPreferenceSet(assert, inbox, target, category, channel, on)` | The target's choice for the category on that channel, in its tenant, is `on`. The choice is what the target saved, else the default: on, or off for an `optIn` category. A locked category is always on. A channel switched off as a whole keeps the choices under it, and this helper reads the category's own choice. |
| `assertChannelPreferenceSet(assert, inbox, target, channel, on)` | The switch of the whole channel, in the target's tenant, is `on`. It is on until the user turns it off. |
| `assertPaused(assert, inbox, target, until?)` | The person is paused now, in any tenant. With `until`, the pause also ends at that time, to the second. |
| `assertNotPaused(assert, inbox, target)` | The person is not paused: never was, resumed, or the end passed. |

So that a typo cannot pass, these helpers also fail:

- for a category that is not in the preferences table;
- for a channel the category does not offer;
- for a channel that is not configured, or has no switch
  (`globalSwitch: false`);
- while the feature they check is off: preferences, or pausing (a stored
  pause then does nothing).

The message names what was expected and what was found ("but it is off",
"but the category "product" does not offer the channel "mail" (it offers:
inbox)").

For how preferences and the pause work, see
[Preferences and pause](./preferences-and-pause.md).

## Test push

`fakePush(inbox)` replaces the sending of pushes with a recorder, through
the inbox manager you hand it, and returns the fake. Send for real (the
inbox channel decides the push), then assert on what was recorded:

<!-- mirror: tests/types/readme/testing_push.ts -->

```ts
import facteur from '@facteurjs/adonisjs/services/main'
import inbox from 'adonis-inertia-notifications/services/main'
import {
  assertNotPushed,
  assertPushed,
  createPushSubscription,
  fakePush,
} from 'adonis-inertia-notifications/testing'

test('a paid invoice is pushed, unless the user turned pushes off for invoices', async ({
  assert,
  cleanup,
}) => {
  const fake = fakePush(inbox)
  cleanup(() => fake.restore())
  const target = { type: 'users', id: String(user.id), tenantId: null }
  await createPushSubscription(inbox, target)
  const [first, second] = await InvoiceFactory.createMany(2)

  // A real send, not facteur.fake(): the inbox channel decides the push.
  await facteur.notification(InvoicePaid).params({ invoice: first }).to(user).send()
  await assertPushed(assert, fake, target, `Invoice ${first.number} paid`)
  await assertPushed(assert, fake, target, (notification) =>
    notification.navigate.endsWith('/open')
  )

  // The push column off for invoices: the same send is stored, not pushed.
  await inbox.setPreferences(target, { preferences: { invoices: { push: false } } })
  await facteur.notification(InvoicePaid).params({ invoice: second }).to(user).send()
  await assertNotPushed(assert, fake, target, `Invoice ${second.number} paid`)
})
```

| Helper | What it does |
| --- | --- |
| `fakePush(inbox)` | Records each push instead of sending it, and returns the fake, with `recorded()` and `restore()` (below). While the fake is installed, a push runs at once, not through `push.dispatch`. Throws while `config/inbox.ts` has no `push` block, and while another fake is installed on the same inbox (await its `restore()` first). |
| `createPushSubscription(inbox, target, overrides?)` | Stores a device of the target's person with a key pair generated for it, as `POST /push/subscribe` does. Returns `{ id, endpoint, keys: { p256dh, auth }, privateKey }`. |
| `assertPushed(assert, fake, target, titleOrPredicate)` | Fails unless a push to the target's person matches a title, or a predicate. The message says what was pushed instead, or that the person has no device. |
| `assertNotPushed(assert, fake, target, titleOrPredicate)` | Fails if a push to the target's person matches (the same matching). The message names it and how many devices got it. |
| `assertNothingPushed(assert, fake)` | Fails if anything was pushed to anyone. The message lists each title and owner. |

The fake returned by `fakePush()`:

| Member | What it does |
| --- | --- |
| `recorded()` | Each push, oldest first, one per device: `{ owner: { type, id }, subscription, payload, source }`. `payload` is the payload as it would be sent. `source` is what the push was built from: `{ id, type, category, title, titleValues, untranslatedTitle }` for an inbox row, `null` for `inbox.push.send()`. |
| `restore()` | Waits for the pushes in flight, then sends for real again. Calling it again does nothing. What was recorded stays. |

The `overrides` of `createPushSubscription()`:

| Option | Default |
| --- | --- |
| `endpoint` | On `fcm.googleapis.com` when `push.hosts` allows it, else on the first host it allows. |
| `userAgent` | None. The device list reads the browser and system from it. |
| `origin` | `http://localhost`. It is the base of the push's links when `push.url` is not set. |
| `expirationTime` | Never expires. In ms since the epoch. |

### What a push matcher matches

A string matches a push when it equals any of three titles:

| Title | Where it comes from | Example |
| --- | --- | --- |
| The title **sent** | `payload.notification.title`, after the translation and `push.preview` | `'New notification'` |
| The title **as the message gave it** | `source.title`: the translation key or the literal | `'Invoice {number} paid'` |
| The title **formatted with its values, untranslated** | `source.untranslatedTitle`, with `{actors}` named as the list names them, as the inbox formats a title without a translator | `'Invoice INV-7 paid'` |

So under `push.preview: 'generic'` (every push sent as "New notification"),
or with a translated title, `assertNotPushed(…, 'Invoice INV-7 paid')` still
fails for a push that was sent. A failure names the message's title and the
title sent when they differ (`"Invoice {number} paid" sent as "New
notification"`), else the title sent alone.

A push that `inbox.push.send()` sent as is has no `source`: only its sent
title matches.

A predicate gets the payload's `notification` (`title`, `body`, `navigate`,
`tag`, `icon`, `data`) and the whole record (with `source`). It matches only
when it returns `true` itself. For anything a title cannot express, use a
predicate on the record: `(_, push) => push.source?.category === 'invoices'`.

### Details of push tests

- **The assertions wait for the pushes in flight** (`inbox.push.settled()`)
  before they look, so `await` them. A push goes out after the send
  resolves. An `assertNotPushed` that did not wait would pass for a push
  still on its way.
- **The real sender's rules still apply to each device.** An expired device
  is removed. A device of another VAPID key, on a host not in `push.hosts`,
  or without a base for its link is skipped. Only the request to the push
  service is not made. The payload is built and encrypted as for a real
  send. A test that wants the bytes can send to a push service of its own
  and decrypt them with the `privateKey` and `keys.auth` of
  `createPushSubscription()`, as RFC 8291 describes.
- **Devices belong to a person.** A target's tenant does not narrow what
  the assertions look at.
- **One fake at a time per inbox.** A second `fakePush()` before the first
  one's `restore()` resolved throws. Calling `restore()` in `cleanup` (as
  above) keeps tests apart.
- **Without keys in the test environment.** When the `push` block's three
  values are unset, `fakePush()` turns push on with a key pair generated
  once per process, and the block's other options (`preview`, `url`...).
  Every fake of the run uses the same pair, so a device stored under an
  earlier fake is still pushed to. `restore()` turns push off again. Call
  `fakePush()` before `createPushSubscription()`, which stores the device
  with the key that push runs with. While push is on, everything works as
  with keys: the push routes answer (subscribe, unsubscribe, release, the
  device list), the worker route serves the worker, the shared prop has its
  `push` key, and the sign-in and sign-out listeners remove devices. Once
  restored, they do nothing again. So a suite needs no keys in its
  environment (CI usually has none).

### Push under a global transaction

Many AdonisJS suites wrap each test in
`testUtils.db().withGlobalTransaction()`. That transaction is rolled back
after the test, so it never commits. The fake records a push when it is
dispatched, which is after the transaction of its send committed:

- A send made outside a transaction of its own (the usual
  `facteur.notification(...).send()`) is dispatched at once and recorded.
- A send made in a transaction of its own (`.useTransaction(trx)`, a
  savepoint of the global one) is dispatched only when the global
  transaction commits. So it is **never pushed nor recorded in that test**:
  `assertNotPushed` passes for it whatever the rules say, and `assertPushed`
  fails, saying that a global transaction is open. Test those sends in a
  group that empties the tables instead (`testUtils.db().truncate()`),
  where the transaction commits for real.
- A global transaction that does commit (`db.commitGlobalTransaction()`)
  pushes them then, once their rows are found committed.

For how push works, see [Web push](./web-push.md).

## Test digests and notification hours

Under `facteur.fake()` nothing is ever held, because the fake never runs the
channel builders. Send for real, with a
[`TestChannel`](#send-for-real-not-with-facteurfake) in place of the mail
channel, and drive the sender with `sendDueDigests()` at the time you want.
The helpers read through the inbox manager you hand them:

<!-- mirror: tests/types/readme/testing_digests.ts -->

```ts
import facteur from '@facteurjs/adonisjs/services/main'
import inbox from 'adonis-inertia-notifications/services/main'
import {
  assertDigestSent,
  assertHeldForDigest,
  assertNoDigestSent,
  assertNothingHeldForDigest,
  sendDueDigests,
} from 'adonis-inertia-notifications/testing'
import { sentMail } from '#config/notifications'

test('a daily billing digest holds the mail and sends it at 08:00; instant mails at once', async ({
  assert,
}) => {
  const target = { type: 'users', id: String(user.id), tenantId: null }
  sentMail.clear()

  // Daily: the send is held for the digest; no digest yet, and nothing mailed at once
  // (assertNoDigestSent sees only digests: the channel's own list sees every mail).
  await inbox.setPreferences(target, { frequencies: { billing: 'daily' } })
  await facteur.notification(InvoicePaid).params({ number: 'INV-8' }).to(user).send()
  await assertHeldForDigest(assert, inbox, target, 'Invoice {number} paid')
  assertNoDigestSent(assert, sentMail, target)
  assert.lengthOf(sentMail.sent, 0)

  // At 08:00 UTC the next day (the zone of a user who saved none), the digest goes.
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
  tomorrow.setUTCHours(8, 0, 0, 0)
  await sendDueDigests(inbox, tomorrow)
  assertDigestSent(assert, sentMail, target, 'Invoice INV-8 paid')
  await assertNothingHeldForDigest(assert, inbox, target)

  // Instant: the same send mails at once, and nothing is held.
  sentMail.clear()
  await inbox.setPreferences(target, { frequencies: { billing: 'instant' } })
  await facteur.notification(InvoicePaid).params({ number: 'INV-9' }).to(user).send()
  assert.lengthOf(sentMail.sent, 1)
  await assertNothingHeldForDigest(assert, inbox, target)
})
```

| Helper | What it does |
| --- | --- |
| `assertHeldForDigest(assert, inbox, target, titleOrPredicate, { channel?, times? })` | Fails unless a mail of the target, in its tenant, is held: for a digest, a pause or the hours. A title matches the title as the notification gave it (`'Invoice {number} paid'`) or formatted with its values (`'Invoice INV-8 paid'`). A predicate gets the held item (`InboxHeldItem`: `category`, `digestAt`, `sendAt`, `data`…). `channel` narrows to one channel. `times` asks for that many sends (not digest lines). The message lists what is held instead. |
| `assertNothingHeldForDigest(assert, inbox, target)` | Fails if anything of the target, in its tenant, is held, and names it. A mail waiting for `unlessReadWithin` is not "held for a digest". |
| `assertDigestSent(assert, channel, target, titleOrPredicate?)` | Fails unless the `TestChannel` received a digest for the target in its tenant. Without a matcher, any digest. With a title, a digest that lists an item whose title (as sent, as given, or formatted) matches. With a predicate, one it accepts; it gets `(entry, digest)`. A mail sent at once is not a digest; the mail of your own digest subclass is one. The message lists the digests and items sent instead. |
| `assertNoDigestSent(assert, channel, target?)` | Fails if the channel received a digest for the target, or, without a target, for anyone. |
| `sendDueDigests(inbox, at)` | Runs the sender as of `at` (`inbox.digests.sendDue({ now: at })`), as the scheduled `inbox:digests:send` would, and returns what it did. It also sends what waits for `unlessReadWithin()`. A `now` behind the server's clock judges what is due; leases always run from the later of the two. Throws while digests are off. |
| `assertDigestFrequency(assert, inbox, target, category, frequency)` | Fails unless the target gets the category with that frequency in its tenant (`instant` until it chose one). |
| `assertWithinNotificationHours(assert, inbox, target, at?)` | Fails unless `at` (now by default) is within the person's hours, in their zone. Hours the person never turned on pass. |
| `assertOutsideNotificationHours(assert, inbox, target, at?)` | Fails unless `at` is outside them. Fails while the person has not turned them on. The message gives the local time and that day's hours. |

So that a misconfigured test cannot pass, these helpers fail while the
feature they check is off (`digests`, or `notificationHours`).
`assertDigestFrequency` also fails for a category that is not in the
preferences table or offers no digest.

### Details of digest tests

- **Held times follow the real clock** in an app test. Hold, then call
  `sendDueDigests()` with a time past the digest: the next full hour, or
  `time` the next day in the person's zone.
- **How a digest is recognised.** In the `TestChannel`, a digest is told
  apart by a mark that the package's digest class puts on each message it
  builds. The mark is there also when your subclass builds the message with
  its own `asMailMessage()` or `renderMail()`, as a method or a class field.
- **`times` counts held sends, not digest lines.** Two sends of one `key()`
  (or of one collapsed thread) are 2 held sends and one line of the digest.
- **Held titles are untranslated.** A held title is matched as the
  notification gave it. An app whose titles are translation keys asserts
  the key (`'users.notifications.member_invited.title'`). In a held item,
  `{actors}` is the one actor the send carried, where `assertDigestSent`
  reads the row's ("Sophie and 2 others").
- **Faked clocks.** The helpers judge by the clock they are given, and the
  sender by the process clock, read at each call. An app test that fakes
  `Date` (sinon's `useFakeTimers({ toFake: ['Date'] })`) drives its own
  scheduler, which calls `sendDue()` without a time.
- **A predicate matches only when it returns `true` itself**, as for
  `assertPushed`. A truthy value (a string, an object) or a Promise is no
  match, so an async predicate can never pass by accident. Return a
  boolean: `(item) => item.category === 'billing'`.

For how digests and hours work, see
[Digests and notification hours](./digests-and-hours.md).

## Test announcements

Two helpers read what a person sees, through the notification center's own
visibility query: audience, tenant, end, switched-off categories and
removal. They read through the inbox manager you hand them:

<!-- mirror: tests/types/readme/testing_announcements.ts -->

```ts
import inbox from 'adonis-inertia-notifications/services/main'
import { InboxMessage } from 'adonis-inertia-notifications'
import {
  assertAnnouncementHidden,
  assertAnnouncementVisible,
} from 'adonis-inertia-notifications/testing'

test('the admins of team 1 see the new terms, nobody else does', async ({ assert }) => {
  await inbox.announcements.publish(InboxMessage.make('announcements.terms'), {
    audience: ['role', 'admin'],
    tenantId: 'team-1',
  })
  const adminIn1 = { type: 'users', id: String(admin.id), tenantId: 'team-1' }
  const memberIn1 = { type: 'users', id: String(member.id), tenantId: 'team-1' }

  // Matched by the title as published (the untranslated key) or by the id.
  await assertAnnouncementVisible(assert, inbox, adminIn1, 'announcements.terms')
  await assertAnnouncementHidden(assert, inbox, memberIn1, 'announcements.terms')
  await assertAnnouncementHidden(
    assert,
    inbox,
    { ...adminIn1, tenantId: 'team-2' },
    'announcements.terms'
  )

  // A function gets the row as that person sees it: values and state.
  await assertAnnouncementVisible(assert, inbox, adminIn1, (row) => row.readAt === null)
})
```

| Helper | What it does |
| --- | --- |
| `assertAnnouncementVisible(assert, inbox, target, matcher?)` | Fails unless the target sees an announcement that matches. A string is its id or its title as published (`'announcements.terms'`, untranslated). A function gets the row (`data.titleValues`, `readAt`, `archivedAt`...). Without a matcher, any announcement matches. The message lists what the target sees. |
| `assertAnnouncementHidden(assert, inbox, target, matcher)` | Fails if the target sees one that matches, and names it. |

Both fail while announcements are off, so a misconfigured test cannot pass.

A function matcher matches only when it returns `true` itself, as for the
other helpers. Return a boolean: an async function never matches.

### Test announcements through the routes

Through the routes, as the notification center reads them, an announcement
is an item with `announcement: true` (see the wire types in the
[reference](./reference.md#wire-types)). Its state changes go through the same routes
as a notification's:

<!-- mirror: tests/types/readme/testing_announcements_http.ts -->

```ts
import inbox from 'adonis-inertia-notifications/services/main'
import { InboxMessage, type ListResponse } from 'adonis-inertia-notifications'

test('a new user lists the welcome announcement and reads it', async ({ client, assert }) => {
  const welcome = await inbox.announcements.publish(InboxMessage.make('announcements.welcome'))

  const list = await client.get('/_notifications').accept('json').loginAs(user)
  list.assertStatus(200)
  const { items, counts } = list.body() as ListResponse
  const item = items.find((entry) => entry.id === welcome.id)
  assert.isTrue(item?.announcement)
  assert.equal(counts.unread, 1)

  // Read for this user only: everyone else still has it unread.
  const read = await client.post(`/_notifications/${welcome.id}/read`).accept('json').loginAs(user)
  read.assertStatus(200)
  assert.equal(read.body().counts.unread, 0)
})
```

### Details of announcement tests

- `inbox.announcements.visibleTo(target)` returns the rows themselves (see
  [Publish, update and withdraw](./announcements.md#publish-update-and-withdraw)).
- Audiences run in the test as in the app: a predicate that loads the user
  needs the user in the database.
- **Ids and a faked clock.** An announcement's id comes from the clock the
  inbox manager reads at publication (`Date.now()`). A notification's id
  comes from `uuid`'s v7, which never goes back once it has seen a later
  time. The merged list sorts by id. So a test that fakes `Date` ahead and
  then back (or a suite where an earlier test did) can store notifications
  whose ids are later than the announcements published after them. Fake
  clocks in the past, or publish and store in the order you assert.
- The realtime message of a publish in a nested transaction is not sent
  under a global test transaction, which never commits. See the real-time
  part of [Announcements](./announcements.md).
- `inbox:announce` and `inbox:announcements:withdraw`, run from a test with
  `ace.exec()`, print their line (`[ success ] Published announcement ...`)
  into the test output. This is harmless. Read `command.exitCode` (and
  `inbox.announcements.find()`) rather than the output.

For how announcements work, see [Announcements](./announcements.md).

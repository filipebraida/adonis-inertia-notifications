---
title: Testing
description: Test the notifications your app sends, the toasts it shows, snoozes, mutes and preferences.
---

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
The [reference](../reference/inbox-manager.md) lists every method of the manager and the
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
| `fakePush(inbox)` | Records each push instead of sending it. | no | [Push](./testing-features.md#test-push) |
| `createPushSubscription(inbox, target, overrides?)` | Stores a device for the target's person. | yes | [Push](./testing-features.md#test-push) |
| `assertPushed(assert, fake, target, titleOrPredicate)` | Fails unless a matching push went to the person. | yes | [Push](./testing-features.md#test-push) |
| `assertNotPushed(assert, fake, target, titleOrPredicate)` | Fails if a matching push went to the person. | yes | [Push](./testing-features.md#test-push) |
| `assertNothingPushed(assert, fake)` | Fails if anything was pushed to anyone. | yes | [Push](./testing-features.md#test-push) |
| `assertHeldForDigest(assert, inbox, target, titleOrPredicate, options?)` | Fails unless a matching mail is held. | yes | [Digests and hours](./testing-features.md#test-digests-and-notification-hours) |
| `assertNothingHeldForDigest(assert, inbox, target)` | Fails if anything is held. | yes | [Digests and hours](./testing-features.md#test-digests-and-notification-hours) |
| `assertDigestSent(assert, channel, target, titleOrPredicate?)` | Fails unless a `TestChannel` received a matching digest. | no | [Digests and hours](./testing-features.md#test-digests-and-notification-hours) |
| `assertNoDigestSent(assert, channel, target?)` | Fails if a `TestChannel` received a digest. | no | [Digests and hours](./testing-features.md#test-digests-and-notification-hours) |
| `sendDueDigests(inbox, at)` | Runs the digest sender as of a time. | yes | [Digests and hours](./testing-features.md#test-digests-and-notification-hours) |
| `assertDigestFrequency(assert, inbox, target, category, frequency)` | Fails unless the category has that frequency. | yes | [Digests and hours](./testing-features.md#test-digests-and-notification-hours) |
| `assertWithinNotificationHours(assert, inbox, target, at?)` | Fails unless a time is within the person's hours. | yes | [Digests and hours](./testing-features.md#test-digests-and-notification-hours) |
| `assertOutsideNotificationHours(assert, inbox, target, at?)` | Fails unless a time is outside the person's hours. | yes | [Digests and hours](./testing-features.md#test-digests-and-notification-hours) |
| `assertAnnouncementVisible(assert, inbox, target, matcher?)` | Fails unless the target sees a matching announcement. | yes | [Announcements](./testing-features.md#test-announcements) |
| `assertAnnouncementHidden(assert, inbox, target, matcher)` | Fails if the target sees a matching announcement. | yes | [Announcements](./testing-features.md#test-announcements) |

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

The "Inbox manager" in the comment is in the [reference](../reference/inbox-manager.md).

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
[Preferences](../people/preferences.md) and
[Pause, snooze and mute](../people/pause-snooze-mute.md).

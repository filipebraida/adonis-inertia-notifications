---
title: Testing push, digests and announcements
description: Test web push, digests, notification hours and announcements in a Japa suite.
---

# Testing push, digests and announcements

How to test the optional features. Start with [Testing](./testing.md) for the
helpers and for how to send in a test.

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

For how push works, see [Web push](../delivery/web-push.md).

## Test digests and notification hours

Under `facteur.fake()` nothing is ever held, because the fake never runs the
channel builders. Send for real, with a
[`TestChannel`](./testing.md#send-for-real-not-with-facteurfake) in place of the mail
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

For how they work, see [Digests](../people/digests.md) and
[Notification hours](../people/notification-hours.md).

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
[reference](../reference/shared-prop.md#wire-types)). Its state changes go through the same routes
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
  [Publish, update and withdraw](../sending/announcements.md#publish-update-and-withdraw)).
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
  under a global test transaction, which never commits. See
[With `broadcast: true`](../sending/announcement-audiences.md#with-broadcast-true).
- `inbox:announce` and `inbox:announcements:withdraw`, run from a test with
  `ace.exec()`, print their line (`[ success ] Published announcement ...`)
  into the test output. This is harmless. Read `command.exitCode` (and
  `inbox.announcements.find()`) rather than the output.

For how announcements work, see [Announcements](../sending/announcements.md).

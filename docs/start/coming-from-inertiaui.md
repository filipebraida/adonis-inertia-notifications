---
title: Coming from inertiaui/notifications
description: Where this package behaves differently from the Laravel package inertiaui/notifications, and what stays the same.
---

# Coming from inertiaui/notifications

This package follows the Laravel package `inertiaui/notifications` (called
"the reference" below). This page lists where it behaves differently, on
purpose. Read it if you know the reference, or if you port an app from it.

## At a glance

| Subject                          | This package                                                                                     | The reference                                                         |
| -------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| Item moved to the top            | Gets a **new id**; `arrived` carries `replaces: <old id>`. The list sorts by id.                 | Changes `created_at`.                                                 |
| Ended snoozes                    | Come back on the user's own reads, and an open tab reads at `counts.wakeAt`. No scheduler needed. |                                                                       |
| Mutes                            | Per tenant.                                                                                      | For the user, in every tenant.                                        |
| Quiet arrivals                   | Announced as `arrived { quiet: true }`: counted and listed by every open tab.                    | Not announced, so other tabs keep stale counts.                       |
| Bulk actions in the Snoozed list | Hidden.                                                                                          |                                                                       |
| Mutes and `once()` on mail and other channels | Only through `withInboxRules()` on the notification class (Facteur has no global hook). |                                                     |
| Preference fields                | On the `categories` entries; channels and groups in `preferences: { channels, groups }`. Stored in the package's table `inbox_preferences`, not in Facteur's. | A separate `preferences.categories`. |
| Preferences and pause scope      | Preferences per tenant; the pause per person, in every tenant.                                   | Both for the user as a whole.                                         |
| What the pause quiets            | Everything but locked categories and `critical`, mentions included.                             | Only configured categories.                                           |
| End of the pause                 | Travels in the counts (`counts.pausedUntil`), ordered by `at`.                                   |                                                                       |
| `<NotificationPreferences>` with nothing configured | Renders nothing (with push on: the device section alone).                    | Says there are no preferences.                                        |
| Preferences in other tabs        | No realtime: another tab sees a change when it loads the table again.                           | The same.                                                             |
| Alert sounds                     | At most one per `soundInterval` (2 s by default). Options of their own (`alerts`), not of `inbox`. | One per arrival.                                              |
| Alerting tab                     | A visible window takes over.                                                                     | The election stays in the hidden (or minimized) tab.                  |
| Sending web push                 | By the package itself (`node:crypto`, `fetch`), after the commit, not awaited.                  | A queued job.                                                         |
| How to ask for a push            | `InboxMessage.push()`, on the inbox channel. No push without an inbox item.                     | A `webpush` channel.                                                  |
| Push devices                     | The person's, in every tenant.                                                                   |                                                                       |
| Push tag                         | The thread's (`k:` for a key, `g:` for a collapse).                                              | The id.                                                               |
| Push on shared browsers          | The page never subscribes a browser by itself.                                                   | Subscribes a known device whose browser lost its subscription.        |
| Push column                      | Declared by the app.                                                                             | Added by the package.                                                 |
| `inbox:push:vapid`               | Prints the keys, writes no file. Invalid keys stop the boot.                                    | Writes `.env`. Invalid keys fail each page.                           |
| Sending digests                  | A sender your scheduler calls every minute.                                                      | Laravel's scheduler.                                                  |
| Digest mail                      | Built in TypeScript (`InboxDigestNotification`), no template engine.                            |                                                                       |
| What is held for digests and hours | Only a `withInboxRules()` class with an inbox message (Facteur has no global hook).          |                                                                       |
| What notification hours quiet    | Every category but locked ones and `critical`.                                                   | Only configured categories.                                           |
| `unlessReadWithin`               | Sends your class again through the waiting channel, not a copy of the message kept at send time. |                                                      |
| Item replaced by its `key()` before its digest | Shows its newest content once.                                                     | Removed from the digest.                                              |
| Publishing announcements         | `inbox.announcements.publish()` or `node ace inbox:announce`. Can be edited and withdrawn.     | Cannot be edited or withdrawn.                                        |
| Announcement audiences           | Named predicates in the config, checked at boot.                                                 | Defined at run time with `defineAudience()`.                          |
| Ended announcement in an open tab | Leaves the lists at its end.                                                                   | Waits for the next refresh.                                           |
| Pruning announcements            | `inbox:prune`.                                                                                   | `model:prune`.                                                        |

The sections below give the details.

## Inbox items

**Moving to the top changes the id.** A `key()` replacement, a collapsed send
and a snooze that ended come back on top under a **new id**, with
`arrived { replaces: <old id> }`. The list here sorts by id; the reference
changes `created_at` instead. `inbox.update(target, key, message)` still
edits the item in place.

Through `GET /:id/open` and `GET /:id`, an old id still leads to the item
while both are true:

- the old id is among the item's last 20 ids;
- the item is among the user's 200 newest.

Otherwise the route answers 404. There is no redirect to the list.

**No scheduler needed for snoozes.** The user's own reads bring their ended
snoozes back, and an open tab reads at `counts.wakeAt`.
`node ace inbox:unsnooze` is optional. See
[Snooze an item](../people/pause-snooze-mute.md#snooze-an-item).

**Mutes are per tenant.** Muting a thread in one tenant does not mute it in
another.

**Quiet arrivals.** A throttled delivery, and a `.quiet()` one, is announced
as `arrived { quiet: true }`. Every open tab counts and lists it, without a
toast or `onArrival`.

**No bulk actions in the Snoozed list.** "Mark all as read" and "Archive all"
are hidden there. They would act on the inbox's items, which that list does
not show.

**Other channels.** Mutes and `once()` skip mail and the other channels only
through `withInboxRules()` on the notification class, because Facteur has no
global hook. See [Apply the rules to every channel](../sending/repeats.md#apply-the-rules-to-every-channel-withinboxrules).

## Preferences and pause

**Preferences in the categories.** The preference fields (`description`,
`channels`, `group`, `locked`, `optIn`) go on the `categories` entries, which
the chips and counts already use. The channels and groups go in
`preferences: { channels, groups }`. The choices live in a table of the
package, `inbox_preferences`, not in Facteur's.

**Preferences per tenant, the pause per person.** The choices hold in one
tenant, like mutes. The pause holds in every tenant of the person.

**The pause quiets everything** but locked categories and `critical`,
mentions included, with or without preferences. With `digests` configured,
the mail of a `withInboxRules()` class with an inbox message waits for the end
of the pause and the next notification hours, as in the reference. Without
`digests`, mail and the other channels still go out during a pause.

**The end of the pause travels in the counts** (`counts.pausedUntil`),
ordered by their `at` like everything else in them.

**`<NotificationPreferences>` renders nothing** while the app has no
preferences configured and sends no pushes. With push on, it renders the
device section alone.

**No realtime for preferences**, as in the reference. Another tab sees a
change the next time it loads the table.

See
[Preferences](../people/preferences.md) and
[Pause, snooze and mute](../people/pause-snooze-mute.md).

## Browser alerts and web push

**One sound per burst.** The browser alerts play at most one sound per
`soundInterval` (2 s by default). The alerts are options of their own
(`alerts`), not of `inbox`.

**One alerting tab is a visible one.** An elected tab that goes to the
background keeps the lock and tells the other tabs. A visible window of the
app takes over. (In the reference, the hidden tab keeps the election, and
then shows a system notification while another window is in front, for
example when a window is minimized. Without `BroadcastChannel` the behaviour
is the reference's.) A tab's
system notification goes through the push worker's registration while it is
active; the reference always uses `new Notification`.

**Web push is sent by the package itself**, with `node:crypto` and `fetch`
and no dependency. It is sent after the commit and not awaited, behind
`push.dispatch` and `push.concurrency`.

**The push rides the inbox channel** (`InboxMessage.push()`), not a `webpush`
channel of Facteur. There is no push without an inbox item.

**Devices are the person's**, in every tenant, and `open` finds an item in
any tenant of its owner.

**The tag is the thread's** (`k:` for a key, `g:` for a collapse), not the
id, because ids change when an item moves to the top.

**Shared browsers.** The package forgets the device on a sign-out and when
another user signs in. Besides that:

- a page releases a subscription that the server does not know as the
  signed-in user's;
- `push.preview: 'generic'` hides the content;
- the page never subscribes a browser by itself.

**The push column is declared by the app.**

**`inbox:push:vapid` prints the keys** and writes no file (the reference
writes `.env`), so it has no `--force`. Invalid keys stop the boot (the
reference fails each page). Missing keys turn push off, with a warning.

See
[Browser alerts](../delivery/browser-alerts.md),
[Web push](../delivery/web-push.md) and
[Devices and shared computers](../delivery/push-devices.md).

## Digests and notification hours

**Digests are sent by a sender your scheduler calls** every minute
(`inbox:digests:send` or `inbox.digests.sendDue()`). Each run claims its
items with a token and a lease, so concurrent senders are safe on PostgreSQL,
MySQL and SQLite. The mail is built in TypeScript
(`InboxDigestNotification`), without a template engine.

**Holding is the mixin's.** Only a `withInboxRules()` class with an inbox
message is held, because Facteur has no global hook. A frequency is per
category and tenant (one menu per row, as in the reference). The hours, the
zone and the pause are the person's, in every tenant.

**The notification hours quiet every category** but locked ones and
`critical`, like the pause. A held mail moves to the next opening, then to its
digest. A wall-clock time that happens twice, on the night the clocks go
back, resolves to the later one.

**`unlessReadWithin` sends your class again** through the waiting channel
(registered in `digests.redeliver`). A held push goes through the package's
sender.

**A notification removed before its digest leaves it.** One replaced by its
`key()` shows its newest content once.

See
[Digests](../people/digests.md),
[Notification hours](../people/notification-hours.md) and
[Mail only if unread](../people/held-mail.md).

## Announcements

- Published with `inbox.announcements.publish()` (or
  `node ace inbox:announce`). They can be **edited and withdrawn**
  (`update()`, `withdraw()`).
- Audiences are named predicates in the config. They are given the owner and
  checked at boot. An answer that is not `true` hides the announcement.
- An announcement **leaves the lists at its end** in an open tab.
- It is **never pushed, mailed or toasted**.
- `inbox:prune` deletes the ended ones and those older than
  `pruneAfterDays`.
- Realtime is off by default. It sends only the id, on shared channels.

See [Announcements](../sending/announcements.md).

## What stays the same

Some behaviour follows the reference on purpose. A port can rely on it:

- `translate: false` in `config/inbox.ts` is the reference's `translate`
  switch: texts go out as written, placeholders filled.
- Opening the panel does not mark everything seen: an item counts as seen
  after a second in view.
- The tabs and the category chips stay below a custom panel header.
- Custom items need no click handlers: `data-inbox-link` and
  `data-inbox-action="<index>"` are handled by the list.
- An arrival toast stays when its notification is read or archived, and
  the list page does not hold arrival toasts.
- A failed action with no list on screen raises an error toast with the
  same text (`inbox_update_failed`).
- Error toasts are off by default, a status's own entry always wins, and a
  failed prefetch shows an error toast too.
- `useToasts()` without a name reads the unnamed Toaster, and
  `runAction(id, index, event?)` runs a toast's action.
- The seen tracker's `dispose()` sends the ids whose second was over.
- Announcement audiences should be cheap: cache inside the predicate what
  it fetches.
- A frequency is per category and tenant, one menu per row.
- Apple refuses a VAPID subject on `localhost` or `example.com`, as the
  reference reports. Some browser facts in
  [Browser support and what was verified](../delivery/push-behavior.md#browser-support-and-what-was-verified)
  come from the reference too.

The pages that describe these behaviours: [The bell](../interface/bell.md),
[The notifications page](../interface/notifications-page.md),
[Toasts on screen](../interface/toaster.md),
[Error toasts](../interface/error-toasts.md),
[useToasts and toast](../interface/use-toasts.md),
[Arrivals and live lists](../interface/arrivals.md),
[Audiences and open tabs](../sending/announcement-audiences.md) and
[Running web push](../delivery/push-operations.md).

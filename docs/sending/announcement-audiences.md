---
title: Audiences and open tabs
description: Choose who sees an announcement, what each person can do with it, and how it shows in open tabs.
---

# Audiences and open tabs

Who sees an [announcement](./announcements.md), what each person can do with
it, and how it reaches the tabs already open. It needs `announcements` in
`config/inbox.ts`, as in the [quick start](./announcements.md#quick-start).

## Target an audience

An audience is a predicate in the config. It is called with the **owner**
(`{ type, id, tenantId }`, the person as the inbox knows them) and the
parameters the announcement was published with.

It is not given the request. The counts of a realtime message are read in a
job, a command or another person's request, where there is no request for
that person. So the predicate loads what it needs itself, and imports a
model inside the predicate, as in the config of the
[quick start](./announcements.md#quick-start).

### It fails closed

Only an answer of exactly `true` shows the announcement. It is hidden from
that person when:

- the predicate throws or rejects;
- it does not answer within `audienceTimeout` (1000 ms by default; its late
  answer is dropped);
- it answers anything else (`'true'`, `1`, `undefined`);
- the audience name is no longer in the config.

Each case is logged at `warn` with the audience's name and the owner, never
the parameters, the title or the data. It is logged once an hour for each
audience and each way it failed.

This is the opposite of preferences, which fail open: a preference read that
fails sends the notification. Here, an announcement for the admins shown to
everyone could leak what it says. A hidden announcement is only late.

### It runs on every read

Who sees what is decided when the inbox is read. Someone who joins the
audience sees it from their next read. Someone who leaves stops seeing it,
read or not.

Each read entry point calls each audience of the live announcements once,
not once per announcement. The entry points are: the shared prop, a page,
`GET /:id`, an action, and the counts of a realtime message. Each distinct
name **with its parameters** (`team:42`, `team:43`) is one call. So
parameters per person or per team multiply the calls of every read.

- At most 8 calls run at once. A call that timed out keeps its place, and no
  call starts after the time is up.
- `audienceTimeout` bounds all the calls of one read together. A read never
  waits longer for its audiences. The calls not answered (or not started) by
  then hide their announcements.
- The audiences are called in order of name, so the same ones are hidden on
  every read. Past about `8 × audienceTimeout / per-call latency` distinct
  audiences, the tail is hidden on **every** read. For example: 160
  `team:<id>` audiences at 50 ms each, with the default 1 s.

Keep predicates cheap: one read of the user, not a query per call of a loop,
and nothing slow. Cache inside the predicate what it fetches.

### Predicates and your transactions

The counts sent with a realtime message read the scope too. When a
notification is stored in a nested transaction of yours (`useTransaction()`
with a savepoint), your predicates run while that transaction is open. A
predicate that queries the database takes another connection, which does not
see your uncommitted rows.

On SQLite the pool holds one connection, so the predicate waits for it. At
`audienceTimeout` the announcement is hidden and the timeout is logged. The
predicate's query runs late, once the connection is free, and its answer is
dropped.

## Target a tenant

An announcement without a tenant shows in every tenant, and in an app
without tenants. One with a tenant shows only in that tenant.

The state belongs to the **person**, not the tenant: read in one team means
read in all of them. This differs from preferences and muted threads, which
are per tenant. A change of that state (read, archived, removed) reaches the
person's open tabs in the tenant where they made it at once. A tab open in
another tenant catches up on its next read (counts, list or page).

## What the person can do

A person can read, mark unread, see, archive, unarchive, snooze, unsnooze and
delete an announcement. They can do it one by one, in a batch, with "mark
all" and with `POST /seen/items`. Each action is for that person only.

- **Delete removes it from their center** ("Remove" in the components). The
  others still have it.
- `complete`, `mute` and `unmute` of an announcement answer 404. It has no
  result and no thread.
- An id the person does not see (another tenant, outside the audience,
  ended, withdrawn, removed) answers 404 on every route, whether it exists or
  not.
- Only a definite "no" is a 404. While the read cannot tell, an id that is
  not one of the person's notifications answers **503** on the item routes
  (`GET /:id`, the actions, `open`). This happens when the audience threw or
  did not answer within `audienceTimeout`, or when the action could not read
  the announcements at all. The tab shows a failed action and keeps the row.

### Snooze

A snoozed announcement comes back **in its own place**, under the same id. A
snoozed notification comes back on top as a new item; an announcement does
not. `inbox:unsnooze` and the wake-up done by reads never touch
announcements.

An open tab puts it back at the end of the snooze, by its estimate of the
server's clock. If that estimate is still a little behind at the wake-up, the
tab reloads its open lists once (the counts then show one more row). The
longest snooze is 366 days, as for notifications.

### What reaches the person

- It counts as unread and unseen, in the categories and tabs it matches.
- No arrival toast, ever.
- The [browser alerts](../delivery/browser-alerts.md) play for a new announcement told in
  real time: the title count, the sound and the system notification. Not
  while the person is [paused](../people/pause-snooze-mute.md#pause-notifications) or outside their
  [notification hours](../people/notification-hours.md#set-notification-hours): `GET /:id` answers
  `quiet: true` then, judged at the moment of the fetch.
- The system notification of an announcement closes when it is withdrawn or
  ends, or when an edit told in real time takes it out of the person's
  audience. A person who leaves the audience another way (a role change) is
  told nothing: that system notification stays until it is closed.
- An edit (`updated`) plays nothing.

### Categories and preferences

An announcement with a category is hidden while the person has that category
switched off for the `inbox` channel in the tenant read. It comes back when
they switch it on. Without a category, or with a locked one, it always
shows.

Reading the preferences costs one query per read entry point, and only when
a live announcement has a category the person could switch off.

## Show it in open tabs

### Without real time

`broadcast` is `false` by default: no message tells an announcement. An open
tab shows a new one:

- on its next page;
- or on a counts read whose newest entry it is and which its lists lack. A
  counts read is a poll, an action's answer, or the counts of a
  notification's realtime message. The open lists then reload, with no toast
  and no alert.

An announcement published before a newer notification shows on the next
page.

### With `broadcast: true`

With `broadcast: true` and [Transmit](../delivery/realtime.md), each publication, edit
and withdrawal sends **one** message:

```ts
{ event: 'announcement', id, action }
```

`action` is `published`, `updated` or `withdrawn`. The message has nothing
else: no title, audience, category or counts. It goes on a shared channel:

| Announcement | Channel |
|---|---|
| For every tenant | `notifications/announcements` |
| For one tenant | `notifications/tenants/:tenant/announcements` |

An edit that moves it to another tenant is told on both channels.

In the browser, the `announcements()` part subscribes these channels. It is
in `allParts()`; a list of parts of your own must name it (see
[Your own Transmit client](../delivery/realtime.md#your-own-transmit-client)).

**Who may listen.** Any request whose resolver gives an owner may subscribe
to `notifications/announcements`. The tenant channel accepts only requests
from that tenant. Both are refused while announcements or `broadcast` are
off. Both patterns are registered even then, so their names are never open
channels.

**Whoever listens learns that an announcement exists, and when it is edited
or withdrawn, even outside its audience.** The message carries only the id.
The content is fetched through `GET /:id`, which answers 404 to anyone who
does not see it.

**The spread.** Each open tab of everyone waits a random time up to `spread`
(1 s by default), then fetches the announcement with `GET /:id`, which runs
the audiences for that person. With N open tabs, there are N fetches within
the spread.

- A hidden tab draws its wait over at least 5 s (`max(spread, 5000)`).
  Browsers fire the timers of a background tab on whole-second wake-ups. So
  hidden tabs show it a few seconds later. A tab brought to the front
  meanwhile draws a fresh wait within `spread`.
- Several announcements told within one wait are fetched one after the
  other.
- A 404 means "not for me" and changes nothing.
- A withdrawal takes it out of the lists at once, and the tab reads the
  counts after the wait.

**An action on an announcement the person no longer sees.** It may be
withdrawn, out of the audience, or in a category switched off, and nothing
may have told the tab. The server answers the action with a 404. The tab
reads the item again. If it is gone, it leaves the lists quietly and the
counts are read again, as for a withdrawal. "Remove" of it counts as done,
with no error. Two cases keep the error:

- The server still shows the announcement but refused the action itself
  (`complete`, `mute`).
- The server could not decide (a 503: an audience that failed). The row
  stays in the list.

**After the commit.** In `useTransaction(trx)` the message is sent once the
transaction commits, and not at all on a rollback. In a **nested**
transaction it waits for the outermost commit. So in these cases a nested
publish is **not** broadcast (the tabs still see it on their next read):

- under Lucid's global test transaction (`withGlobalTransaction()`, which
  never commits);
- after a raw `ROLLBACK` statement of the app;
- after the implicit commit of a MySQL DDL statement inside the transaction.

**Arrivals of notifications.** With announcements on, the counts sent with
each notification's realtime message read the announcements' scope too. If
that read fails (the tables are not migrated, an outage), the message of that
arrival is dropped and logged, as for any failed counts read. The item is
stored, and the tabs see it on their next read.

## Clean up

### Prune old announcements

`node ace inbox:prune` (and `inbox.announcements.prune(days?)`) deletes, read
or not, with every person's state of them:

- the announcements that **ended**;
- those **published more than `pruneAfterDays` ago** (90 by default, or
  `--days`).

Unread notifications are kept forever, but an unread announcement goes after
that many days. If one must stay, give it an end or publish it again.

`--days` (or `days`) is a positive number of days, at most 365 000 (about
999 years: the cutoff must stay in the year 1000 or later). It ages the
notifications, the held digest items and the announcements alike. `--days 0`
is refused (exit 1), because it would delete every read notification and
every live announcement.

**With announcements on, an `inbox:prune --days 30` cron deletes every
announcement published more than 30 days ago, even one without an end.** Run
prune daily.

- **Batches.** The states of each announcement are deleted at most 1000 per
  transaction. Each transaction locks the announcement row first and checks
  again that it is still due. The row goes with its last batch. So a
  person's action on another announcement never waits for one delete of
  every state of an announcement read by many people. An announcement edited
  back to life while its states are being deleted keeps those not deleted
  yet.
- **Orphans.** On SQLite, prune also deletes states whose announcement is
  already gone (deleted by hand, where the cascade needs a pragma). This
  costs one scan of the states table per run. PostgreSQL and MySQL keep the
  foreign key, so no state can lose its announcement there, and prune does
  not look for them.

### Delete a person's state

`inbox.announcements.forgetOwner(target)` deletes the person's state of every
announcement, in every tenant (the state is per person). It returns how many
rows went. Call it when you delete an account, with
`inbox.digests.forgetOwner()` and `inbox.push.forgetOwner()`.

While announcements are off it returns 0 without a query, so the call can
stay in your account deletion if you turn them off later.

## Use the scope in a route of your own

`scopeFor(target)` and `scopeForAction(target)` return the
`AnnouncementScope` of one read. It holds:

- `owner`, `tenantId` and `now`;
- the audiences the owner is in;
- the categories the owner switched off;
- `unsure`: the audiences that threw or timed out.

The scope is built once per entry point and passed to `counts()`,
`listEntries()`, `mark()`... Use it in a route of your own.
`scopeForAction` reads on the primary and returns `null` (logged) when the
read fails. A scope built for someone else sees nothing.

## Cost

While announcements are off, they cost nothing: no extra query or key.

While they are on, with nothing live for the person's tenant, each read
entry point costs one more query: the scope (the distinct audiences and
categories of the live announcements). With something live:

| Read | Statements |
|---|---|
| `counts()` | 2: the scope, then one `UNION ALL` of the notifications and the announcements. |
| the shared prop | 5 (3 while off): the scope, the counts, two lists of latest ids, the revision. |
| `inbox.page()` | 5 (3 while off): the scope, the counts, the revision, and one list of each. |
| `GET /:id` of an announcement | The notification lookup (none found), then on the primary the scope, the announcement and the counts. The counts are read once. Also for an id the person does not see: every tab a broadcast reaches reads the primary twice (the scope and the lookup) before its 404. |
| an action (read, archive, ...) | One scope read on the primary (its query and the audiences) on top of the action, also for a notification id. Plus a short shared lock on the announcement rows it writes. |

Add, per entry point, one call of each live audience (with its parameters)
and at most one preferences read.

## When the scope cannot be read

**Run the migration before you turn announcements on.**

- In an action, a failed scope read is logged once an hour, and the action
  goes on for the notifications. An announcement id then answers 503, and
  the tab keeps the row.
- A read fails whole. While the scope cannot be read (the tables are not
  migrated, an outage), the shared prop is `null` on every page (the bell is
  gone) and `GET /` answers 500.

What the logs keep:

- The package logs a failed shared prop and failed realtime counts. For a
  database error it keeps the error's name, codes and the driver's reason
  (`no such table: inbox_announcement_states`) with the stack's frames. It
  never keeps the statement, because its bindings hold the stored audiences.
- Any other error (your resolver's, the transport's) is logged whole. While
  announcements are off, every error is logged whole.
- `GET /`, `GET /:id` and `inbox.page()` throw the error to your app. Your
  exception handler logs it as it logs any error: with the statement and its
  bindings.

---
title: Running it in production
description: "What to check before you deploy: scheduled commands, realtime on several servers, time zones and bundle size."
---

# Running it in production

This page lists what to check before you deploy: scheduled commands,
realtime with several servers or short-lived processes, time zones and the
size of the client. Each item applies only when you use the feature it names.

## Checklist

| You use                         | Do this                                                                                                     |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Realtime, more than one server  | Configure Transmit with its Redis transport.                                                                 |
| Realtime                        | Create the Transmit client as in [Restarts and outages](#restarts-and-outages).                             |
| Scripts or jobs that send       | Shut the app down gracefully; with web push, await `inbox.push.settled()` first.                            |
| Web push                        | Run `node ace inbox:push:check` in the deploy.                                                              |
| Digests or `unlessReadWithin`   | Run `node ace inbox:digests:send` every minute. Run the `inbox_digest_items` migration first.               |
| Digests or notification hours   | Run every process with the same `TZ`, preferably `TZ=UTC` (SQLite and MySQL).                               |
| Announcements                   | Run `node ace inbox:prune` every day.                                                                       |
| The ready-made components       | Install `tailwind-merge`. Start only the parts each screen uses.                                            |

## Realtime

### Short-lived senders

Transmit publishes to its transport without waiting for it. A process that
sends a notification and ends right away (a script, a one-off job) must shut
the app down gracefully, so that the publish goes out. An abrupt
`process.exit()` can drop the realtime event. The item itself is already
stored, so the recipient still sees it on the next visit.

### More than one server

Behind a load balancer, configure Transmit with its Redis transport.
Otherwise a message published on one node never reaches the tabs connected to
another node.

### Restarts and outages

`@adonisjs/transmit-client` stops reconnecting after 5 failed attempts (about
15 seconds), and an Inertia tab never reloads. A proxy that answers the
event stream with an HTTP error (a 502 or 503 while the app restarts) makes
the browser close it for good, and Transmit does not open another.

`transmitRealtime()` handles both: it keeps retrying, and opens the stream
again after an HTTP error, after 1 s, 2 s, 5 s, 10 s, then every 30 s, each
wait shortened at random so the tabs do not all come back at once. A
Transmit client of your own needs `maxReconnectAttempts:
Number.POSITIVE_INFINITY` and `eventSourceFactory: reconnectingEventSource()`
for the same (see [Your own Transmit client](../delivery/realtime.md#your-own-transmit-client)).

Once no channel is subscribed, such as after a logout or on the login page of
an expired session, `transmitRealtime()` closes the stream, and the next
sign-in opens another. A Transmit client of your own stays open: if your app
puts a login on the event stream itself, a signed-out tab tries to open it
again every 30 s. Call `close()` on your client at logout to stop it.

After it reconnects, and once its channels are subscribed again, the inbox
refreshes its counts and its loaded list, so whatever was sent meanwhile
shows up. A subscription the server fails then (a 5xx during a deploy) keeps
realtime down and is retried (see
[Realtime](../delivery/realtime.md#when-a-subscription-is-refused)).

While realtime is down, the counts are polled every 30 s
(`fallbackPoll`).

## Web push

A push is sent after the send resolves. A script, a command or a job that
sends and then ends must await `inbox.push.settled()` first, or the push may
be lost. Large sends have their own advice. Both are explained in
[Running web push](../delivery/push-operations.md).

Run `node ace inbox:push:check` in the deploy. It exits with code 1 when push
is off or a part is missing.

## Digests need a scheduler

With `digests` configured, run `node ace inbox:digests:send` every minute
(cron), or call `inbox.digests.sendDue()` from your own scheduled job. Until
something does, no digest is sent and no `unlessReadWithin` wait ends.
Running several at once is safe.

Run the migration of `inbox_digest_items` first.

See [Digests](../people/digests.md).

## Time zones

With digests or notification hours on SQLite or MySQL, run every process
(web, workers, the scheduler) with the same `TZ`, preferably `TZ=UTC`.
Why, and what fixed-offset zone names such as `EST` do, is explained in
[Time zones](../people/notification-hours.md#time-zones).

## Announcements need a daily prune

With `announcements` configured, run `node ace inbox:prune` every day. It
deletes the ended announcements, and those older than `pruneAfterDays`, with
every person's state. See [Prune old announcements](../sending/announcement-audiences.md#prune-old-announcements).

## The client bundle

The ready-made components need `tailwind-merge`, a peer dependency: a build
without it fails to resolve the import.

The browser downloads the parts `initNotifications({ parts })` lists, and
the components the app renders. `allParts()` brings every part a page runs,
push and browser alerts included; the lists and the preferences come with
their components. A screen that needs only
toasts, or toasts and a bell, can list fewer (see
[Pick the parts](../start/getting-started.md#pick-the-parts)). What the first
screen downloads, gzipped, with the peers left out; the Transmit client and
the center's panel download later, on demand:

| App | React | Vue |
| --- | --- | --- |
| Toasts only | 20.1 KB | 21.1 KB |
| Toasts, a `useCounts` bell, realtime with Transmit, arrival toasts and cross-tab | 35.0 KB | 36.0 KB |
| The same with `<NotificationCenter>` | 37.1 KB | 38.3 KB |

The peers include `tailwind-merge`: an app that does not ship it already
adds it on top. How these are measured, and how to measure them yourself,
is in
[Bundle sizes](./upgrading.md#bundle-sizes).

## Modular apps: where migrations go

`configure` publishes the migrations to the first path in
`migrations.paths` of the default connection in `config/database.ts`
(`database/migrations` when there is none). When the create migration is
already in the app, the others go next to it, wherever that is.

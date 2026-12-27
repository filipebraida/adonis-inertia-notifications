---
title: Pushes on the device
description: Which push replaces which, what a click opens, the service worker and browser support.
---

# Pushes on the device

What the user sees on the device: which push replaces which, what a click
opens, what the service worker does, and which browsers support it. To turn
push on, see [Web push](./web-push.md).

## The tag: what replaces what on a device

A device keeps one notification per tag: a new push with the tag of one on
screen replaces it. The tag is the item's thread, computed by the server
(`InboxItem.tag`; read it with `pushTagOf(item)` from `./client`):

| Item | Tag |
| ---- | --- |
| A `.key()` item | `k:` and a hash of the tenant and the key, so a replacement replaces the previous push. |
| A `.collapse()` item | `g:` and a hash of the tenant and the group, so "Sophie and 2 others commented" replaces "Sophie commented". Two collapse windows of one group share it: the newer one replaces the older on the device. |
| Any other item | Its id. Ids change when an item moves to the top; the two tags above do not. |

The system notification an open tab shows
([Browser alerts](./browser-alerts.md)) uses the same tag, so the push and the
tab's notification of one thread replace each other.

A push closes once its item is read, archived, deleted, retracted, snoozed
or completed in an open tab of the app. It closes by the item it carries,
never by the tag alone: another item of the thread may show under it.

## The click on a push

The service worker shows each push. While a window of the app is focused,
it shows the push silently (that window shows the toast).

A click closes the push and asks a window of the app to open the link: the
focused one, else a visible one, else any. The page opens the item through
the inbox when it has it (the same visit as a click on its row), else it
visits the link with Inertia. With no window, or none that answers within
500 ms, the worker opens a new window on the link.

Safety rules:

- The worker opens only links of its own origin, else the app's root, and
  never a link with a user name or a password in it.
- A page visits a link only when the message comes from the package's
  worker (its script, whatever its version) with the page's origin, and
  only a link of its own origin without credentials.
- The "a push showed" message can only close a push whose toast is open.
  So the page also takes it from a message with no `source`, never from
  another worker. (Chromium fills `source`, with the worker's versioned
  script and the page's origin, for a page the worker does not control;
  other browsers are unverified.)

Other cases:

- A push the worker cannot read shows with the site's hostname as its
  title (the worker has no translations; the hostname needs none), under
  one fixed tag, `adonis-inertia-notifications:fallback`, so repeated
  unreadable pushes replace each other.
- A push the browser refuses to show as sent (an option it rejects) falls
  back to the hostname under the push's own tag.
- An open tab that shows the item's toast closes the push it already
  showed.

## The service worker

The package serves its worker at `GET {prefix}/push/worker.js?v=<hash>`
(the hash of the file, so a new version installs), with the scope
`{prefix}/push/`. The narrow scope means it never handles your app's
requests and lives beside a service worker of your own (a PWA's at `/`):
the browser keeps one registration per scope. It only shows pushes and
opens their links; it caches nothing. It is plain JavaScript served from
memory (read once at boot), with `Cache-Control: no-cache`, and answers
404 while push is off.

**It must stay public.** The browser fetches the worker again for updates,
with nobody signed in. `router.notifications()` registers it outside its
own group, so the `middleware` option (your auth) does not apply to it.
Inside a group of your own whose middleware refuses or redirects a request
(auth, a required tenant, an IP filter), the worker route gets that
middleware too:

- an update check while signed out fails, and a browser keeps its old
  worker until the user next visits signed in;
- a middleware that refuses even signed-in users makes turning push on
  fail.

Register `router.notifications()` outside such groups, and pass your auth
through its `middleware` option.

**Content Security Policy.** With a CSP, allow the worker with
`worker-src 'self'` (without it, browsers use `script-src`).

## Browser support and what was verified

| Browser | What the user gets |
| ------- | ------------------ |
| Chrome and Edge | Desktop and Android. On desktop the browser must be running (in the background is enough) for a push to show. |
| Firefox | Desktop and Android. |
| Safari on macOS | Safari 16.1 and later on macOS 13 and later. |
| Safari on iPhone and iPad | iOS and iPadOS 16.4 and later, only for a site added to the Home Screen and opened from there. That needs a web app manifest with `"display": "standalone"`. See below. |
| Brave | Only with its "Use Google services for push messaging" setting on. Otherwise turning push on shows "brave", with the setting to change and a retry. |
| A site on plain `http://` | No push (only HTTPS and `localhost` are secure). The control says "insecure", with no button. |
| A browser without web push | The control does not render. |

**iPhone and iPad in the browser.** On a page that links a manifest
(`<link rel="manifest">`), the control says so ("home-screen") and offers no
button. Without a manifest it does not render ("unsupported"), as adding
the site to the Home Screen would not help. The store looks once, when the
first page with push arrives. A manifest link added after that (by a
script, an Inertia `<Head>`) is seen only after a full reload; until then
the page is told "unsupported".

The browser facts in this table come from inertiaui/notifications'
documentation, not from tests of this package, except the plain `http://`
row and "a browser without web push", seen in Chromium.

**Run by the package's tests:**

- the server half end to end over real HTTP (Node's `fetch`), against a
  local fake push service that checks the VAPID signature and decrypts
  each push (the RFC 8291 example passes byte for byte);
- what pushes and what does not, on SQLite, PostgreSQL and MySQL;
- the service worker's handlers, run against a fake `self`;
- the client's push store, the release rule and the device control,
  against a fake browser;
- the alerts' election, on fakes and on Node's real Web Locks and
  `BroadcastChannel`.

**Run in a real Chromium** (headless, through automation, in an app that
uses the package):

- a real push sent by the server over HTTP to a fake push service that
  checks the VAPID signature and decrypts it, handed to the real service
  worker with every tab of the app closed (the DevTools protocol), shown
  with its title, body, tag and link, the link opening and reading the
  item. The subscription itself came from a fake `PushManager` with keys
  the test holds, as headless Chromium refuses to subscribe;
- the permission prompt from the button's click, and never on load;
- the narrow scope next to an app's own root worker;
- a new worker version keeping the subscription;
- Web Locks and the election between real tabs and windows (with real
  hidden tabs);
- the sound only after a click in the tab;
- closing notifications from the page (`getNotifications()`);
- a push shown silently and closed by the focused tab;
- the key check after a rotation (the 409 `vapid-key-changed` reaching the
  page through Inertia's HTTP client, one replacement);
- the shared-computer rules;
- a message of the worker to a page it does not control, carrying the
  worker as its `source`.

**Not verified:**

- a real push service (Google's, Mozilla's, Apple's) and the browser's own
  decryption;
- the click on a real system notification. The worker's click handler ran
  only from a synthetic event, so the 500 ms wait before it opens a window
  is not checked against Firefox's limit;
- Firefox, Safari (macOS and iOS), Android and Brave.

These are to be checked by hand; until then they rest on reading.

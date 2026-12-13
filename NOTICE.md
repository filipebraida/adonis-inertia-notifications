# Notice

Parts of this package are adapted from
[inertiaui/notifications](https://github.com/inertiaui/notifications),
copyright (c) Protone Media B.V.:

- the theme, the icons, the translation table and the class merging helper;
- the toasts: the toast store, the Toaster component and its DOM controller,
  the toast actions, the error toasts;
- the notification center: the bell and its panel (`NotificationCenter`), the
  list page (`NotificationList`), the item (`NotificationItem`), the group
  (`ItemGroup`), the header with its tabs and category chips (`InboxHeader`),
  the selection bar (`SelectionBar`) and the tooltip (`Tooltip`), with the DOM
  controllers behind them (the panel and its session, the list's keyboard and
  focus, the list page's url, scroll and infinite scroll, the header's tabs
  and links, the item's controls and snooze times, the tooltip and menu
  overlays);
- the seen tracker, the handling of item and toast actions (running them,
  saving their result), the arrival toasts of notifications received in real
  time, and the toast of a failed inbox action;
- snoozing on the server: the rule that brings an ended snooze back once
  (the reference's `unsnoozeAsNew`, in the inbox manager's wake), the
  `inbox:unsnooze` command, and their tests;
- muting a thread on the server: the delivery rule that skips a send in a
  muted thread (the reference's `ApplyDeliveryRules`, in `withInboxRules()`
  and the inbox manager), and its tests;
- `key()` and `once()` together: the replacement rules of a keyed row
  (the reference's `acceptsReplacement`, `fillReplacement` and
  `ReplacesNotifications`, in the inbox manager), and their tests;
- collapsing with actors: the open-window lookup and the merge of a
  delivery (the reference's `CollapsesNotifications`, `fillCollapsed` and
  `guardCollapse`, in the inbox manager), the `{actors}` text (its
  `actorsText`, in `src/i18n.ts`), and their tests;
- the per-category throttle: counting each stored delivery after the
  write (the reference's `countAgainstThrottle`, in `src/inbox/throttle.ts`
  and the inbox manager), and its tests;
- importing past notifications (the reference's `Inbox::import`) and the
  by-key actions for every recipient (its `update`, `retract`, `complete`
  and `revertResult` without a notifiable, in `ChangesNotifications`), in
  the inbox manager, and their tests;
- snooze, mute and actors in the browser UI (`src/client/ui`): the snooze
  times and their text (the reference's `snoozeOptions` and `snoozeTime`),
  the stacked actors and their text (its `stackedActors` and `actorsText`),
  the item and selection bar controls for snooze, unsnooze, mute and unmute
  (its `selectionActions` order), the Snoozed tab, the snooze, unsnooze,
  mute and unmute icons, and their labels;
- snooze, mute and actors in the React components: the item's snooze
  button and its times, "Snoozed until", the mute button and its note, the
  stacked actors (the reference's `NotificationItem.tsx`), and the snooze
  times below the selection bar (its `SelectionBar.tsx`), with the classes
  of those parts (its `classes.ts`); the opening, focus and closing of both
  snooze times live in `src/client/ui/snooze_menu.ts`;
- the preferences store in the browser (`src/client/core/preferences_store.ts`):
  saving each switch on its own and at once, the newest choice last, keeping
  saves that landed during a load, putting a failed switch back with its
  toast, forgetting the previous user's answers (the reference's
  `createPreferencesStore`), reading the answer (its `parsePreferences`) and
  `receives`;
- the digest frequency and the notification hours in the browser: the
  store's `setFrequency` and `setNotificationHours` with the browser's zone
  (the reference's `setFrequency`, `setNotificationHours`,
  `parseNotificationHours` and `browserTimezone`), the frequency menu and
  when it applies (its `frequencyApplies`), and the hours editor's logic
  in `src/client/ui/notification_hours.ts` (its `weekdayName`,
  `isOnlyDayWithHours`, `rangeForDay`, `nextRange`, `notificationHoursDays`
  and `editNotificationHours`), with their labels;
- the digest frequency and the notification hours in the React components
  (`src/client/react`): the frequency column of `NotificationPreferences`
  and its menus, and the notification hours editor
  (`NotificationHoursEditor`, `notification_hours_editor.tsx`): its switch,
  a row per weekday with its switch, its time fields, its add and remove
  buttons, and the ranges kept as typed while the day has the focus (the
  reference's `NotificationPreferences.tsx`), with their classes;
- the pause in the browser's inbox store (`src/client/core/inbox_store.ts`
  and `inbox_reducers.ts`): pausing and resuming at once, the newest
  operation shown over the server's value, the timer that clears the pause
  at its end in steps below the longest timeout (the reference's
  `pausedUntil` and `watchPause`), and the end of a preset (its `pauseEnd`);
- the pause and the preferences in the browser UI (`src/client/ui`): the
  pause times of the header's menu and their names (the reference's
  `pauseOptions`), the paused line (its `pausedText`), the menu that exists
  with archive or pause (its `InboxHeader.tsx`), the paused bell's name
  (its `bellLabel`) and icon, the sections, rows and switches of the
  preferences table (its `preferencesTable`, `preferenceSections` and
  `NotificationPreferences.tsx`), and their labels;
- the pause and the preferences in the React components (`src/client/react`):
  `NotificationPreferences` and `usePreferences` (the reference's
  `NotificationPreferences.tsx` and `usePreferences.ts`: the table, its
  switches, its states, and their classes), the pause group of the header's
  menu, the paused line with Resume and where focus goes after it (its
  `InboxHeader.tsx`), and the paused bell (its `NotificationCenter.tsx`);
- the browser alerts (`src/client/core/browser_alerts.ts`): the unread
  count in the tab's title kept under the page's own title, the app badge,
  the election of one tab by a Web Lock, the built-in chime, the sound and
  the system notification of an arrival (the reference's `browserAlerts.ts`:
  `createBrowserAlerts`, `electTab`, `requestNotificationPermission`), the
  badge text shared with the bell (`src/client/ui/badge_text.ts`, its
  `badgeText`), and the `inbox_title_count` text;
- the server side of web push subscriptions (`src/push`): storing a
  subscription by the hash of its endpoint and moving it to whoever
  subscribes with it, the most devices kept, the device list and the
  device cookie and the `refresh` rule (`src/push/push_manager.ts`, the
  reference's `Push.php` and `PushController.php`), the browser and
  platform read from the user agent (`src/push/models/push_subscription.ts`,
  its `Models/PushSubscription.php`), the endpoint checks
  (`src/push/endpoint.ts`, its `SubscribePushRequest.php`,
  `Push::allowsEndpoint` and `Push::hostPattern`), and the key checks
  (`src/push/keys.ts`, its `WebPush/KeyPair.php` and `WebPush/Base64Url.php`);
- the sending of web push (`src/push`): the `aes128gcm` payload encryption
  of RFC 8291 (`src/push/encryption.ts`, the reference's
  `WebPush/PayloadEncrypter.php`), the VAPID header of RFC 8292
  (`src/push/vapid.ts`, its `WebPush/Vapid.php`), the Declarative Web Push
  payload shortened to fit one record, and its icon (`src/push/payload.ts`,
  its `WebPush/PushPayload.php`, `Push::payloadOf` and `Push::iconOf`), the
  sender that removes the subscriptions a push service no longer knows and
  skips the ones of another host or VAPID key (`src/push/sender.ts`, its
  `WebPush/PushSender.php`), and when a stored notification is pushed (its
  `Push::shouldPush`, in `InboxManager`);
- the push routes and the `open` route (`src/http/inbox_controller.ts`, the
  reference's `Http/Controllers/PushController.php` and
  `InboxController::open`);
- forgetting the device of a shared browser when its user signs out or
  another user signs in (`src/push/session_listeners.ts`, the reference's
  `Listeners/ForgetPushDevice.php`);
- the push commands (`commands/push_vapid.ts`, `push_check.ts` and
  `push_test.ts`: the reference's `Console/VapidCommand.php`,
  `CheckPushCommand.php` and `TestPushCommand.php`), and the subject
  domains Apple refuses (its `WebPush/Vapid.php`);
- web push in the browser: the service worker (`src/push/worker.js`, the
  reference's `resources/push/worker.js`), the push store
  (`src/client/core/push_store.ts`, its `js/push.ts`: the states and their
  reasons, turning push on and off, the check of each page, the devices,
  the worker's messages), the device control's view model and the other
  devices (`src/client/ui/push_device.ts`, its `pushDeviceView` and
  `otherPushDevices`), `usePush` (`src/client/react/use_push.ts`, its
  `react/src/usePush.ts`), the device control and the other devices in
  `NotificationPreferences` (its `NotificationPreferences.tsx`), the
  `inbox_push_*` texts (its `preferences_push_*`), and the rule that push
  needs the in-app channel (its `inboxAllows`, in `receives` and the
  preferences table);
- the push testing helpers (`src/testing/push.ts`: `fakePush`,
  `createPushSubscription`, `assertPushed`, `assertNotPushed` and
  `assertNothingPushed`, the reference's `Testing/PushFake.php`,
  `Push::fake()` and `Testing/InteractsWithNotificationCenter.php`);
- digests and notification hours on the server: holding a mail for a
  digest, a pause or the hours (`src/digests/hold.ts`, the reference's
  `Listeners/HoldForDigest.php` and `Digest.php`), the sender and its checks
  (`src/digests/digest_manager.ts`, its `Digest.php`), the digest's content
  and mail (`src/digests/render.ts` and `inbox_digest_notification.ts`, its
  `Notifications/NotificationDigest.php` and `resources/views/mail/digest*.blade.php`),
  `unlessReadWithin` (`src/digests/redelivery.ts` and `InboxMessage`, its
  `InboxMessage.php`) and the `inbox:digests:send` command
  (`commands/inbox_digests_send.ts`, its `Console/SendDigestsCommand.php`);
- the digest and notification hours testing helpers
  (`src/testing/digests.ts`: `assertHeldForDigest`,
  `assertNothingHeldForDigest`, `assertDigestSent`, `assertNoDigestSent`,
  `assertDigestFrequency`, `assertWithinNotificationHours` and
  `assertOutsideNotificationHours`, the reference's
  `Testing/InteractsWithNotificationCenter.php`);
- announcements on the server: publishing one and its guards (an audience
  that is not defined, a parameter with a comma, an action with a result)
  and its audiences, checked at each read and never widened by an answer
  that is not a boolean (`src/announcements/announcement_manager.ts` and
  `audiences.ts`, the reference's `Announcement.php`), and who sees which
  announcement: the person's state left joined, not removed, not expired,
  the audience, the tenant and the categories switched off
  (`src/announcements/visibility.ts`, its `Models/InboxAnnouncement.php`);
- the center's reads with the announcements: the list merging both newest
  first after one cursor, the counts adding the announcements' unread and
  unseen by category, and an announcement as the center lists it
  (`InboxManager.listEntries` and `#summary` in
  `src/inbox/inbox_manager.ts`, the reference's
  `Concerns/IncludesAnnouncements.php` and `Concerns/SummarizesInbox.php`;
  `src/announcements/serializer.ts`, its `Models/InboxAnnouncement.php`);
- what a person does to an announcement: each action written into their
  own state of it, `delete` removing it from their center only, in the
  single, batch and "mark all" actions (`applyAnnouncementState` in
  `src/announcements/visibility.ts` and `#applyAnnouncements` in
  `src/inbox/inbox_manager.ts`, the reference's
  `Models/InboxAnnouncementState.php`, `Concerns/RunsBatchActions.php` and
  `Concerns/UpdatesNotificationsInBulk.php`);
- telling the open pages about an announcement: one message with its id,
  on everyone's channel or its tenant's, and those channels authorized
  (`announcementChannel` in `src/realtime/channels.ts` and `announced` in
  `src/realtime/transmit_broadcaster.ts`, the reference's
  `Events/AnnouncementPublished.php` and the channel authorization of
  `NotificationsServiceProvider.php`);
- announcements in the browser: the random wait before each tab fetches
  one told in real time and the silent "not for me" 404, the expiry that
  takes an ended one out of the lists, no arrival toast, and the item's
  megaphone, its screen reader label and `data-announcement`
  (`receiveAnnouncement` and the expiry timer in
  `src/client/core/inbox_store.ts`, `isAnnouncementMessage` in
  `src/client/core/realtime.ts`, `src/client/react/notification_item.tsx`
  and `item_group.tsx`; the reference's `js/realtime.ts`, `js/inbox.ts`,
  `js/icons.ts`, `react/src/NotificationItem.tsx` and `ItemGroup.tsx`);
- the announcement testing helpers (`src/testing/announcements.ts`:
  `assertAnnouncementVisible` and `assertAnnouncementHidden`, after the
  reference's `docs/notification-center/testing.md`);
- the pruning of announcements: the ended ones and those older than the
  configured days, read or not, with each person's state
  (`prune` in `src/announcements/announcement_manager.ts`, called by
  `commands/inbox_prune.ts`; the reference's `model:prune` of
  `Models/InboxAnnouncement.php`, described in
  `docs/notification-center/announcements.md`);
- the Vue 3 components (`src/client/vue`, the `./vue` entry), after the
  reference's Vue package: the store read in `onMounted` and released in
  `onBeforeUnmount` (`use_store.ts`, `use_notifications.ts` and
  `use_toasts.ts`, its `vue/src/useNotifications.ts` and `useToasts.ts`),
  the Toaster through a `Teleport` with its `toast` and `icon` slots
  (`toaster.ts`, its `vue/src/Toaster.vue`), the tooltip with `focusin`
  and `focusout` on its wrapper (`tooltip.ts`, its `vue/src/Tooltip.vue`)
  and the icons as Vue components (`parts.ts`, its `vue/src/Icon.vue` and
  `vue/src/iconResolver.ts`), the notification item with its hours marked
  `data-allow-mismatch` (`notification_item.ts`, its
  `vue/src/NotificationItem.vue`), the group of an item with its `item`
  slot (`item_group.ts`, its `vue/src/ItemGroup.vue`), the header of the
  center with its `tab` and `header` slots (`inbox_header.ts`, its
  `vue/src/InboxHeader.vue`), the selection bar (`selection_bar.ts`,
  its `vue/src/SelectionBar.vue`), the notification center with its
  panel through a `Teleport`, `v-model:open` and the slots of its parts
  (`notification_center.ts` and the list inside it, `inbox_list.ts`, its
  `vue/src/NotificationCenter.vue` and `vue/src/NotificationList.vue`),
  the list page with its url, its day headings and its slots
  (`notification_list.ts`, its `vue/src/NotificationList.vue`), and the
  preferences table with its `category`, `group`, `channel` and `empty`
  slots, the push device section and the notification hours editor with
  its time fields on `input` and `change` (`notification_preferences.ts`,
  `notification_hours_editor.ts`, `use_preferences.ts` and `use_push.ts`,
  its `vue/src/NotificationPreferences.vue`, `usePreferences.ts` and
  `usePush.ts`);
- the tests ported with each of them.

The screen reader announcer of the toasts (`src/client/ui/live_announcer.ts`)
is adapted from [@inertiaui/vanilla](https://github.com/inertiaui/vanilla),
copyright (c) Protone Media B.V., under the same license.

Each adapted file names its source file at the top. The original code is
distributed under the MIT License, reproduced below.

The built-in icon paths come from [Heroicons](https://heroicons.com) (20×20
solid), copyright (c) Tailwind Labs, Inc., also under the MIT License.

---

The MIT License (MIT)

Copyright (c) Protone Media B.V. <pascal@protone.media>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

---

Heroicons — MIT License

Copyright (c) Tailwind Labs, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

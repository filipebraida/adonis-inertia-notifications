# Translations and icons

Every text the components show (buttons, tooltips, empty states, the names
screen readers read) has an English default that you can change. Every icon
is a Heroicons icon that you can replace, for example with Lucide. Read this
page when your app is not in English, when you want other words, or when
your app uses another icon set.

## Change one text

Call `setTranslations()` in the browser entry, with the keys you want to
change. Every other key keeps its English text. The keys are listed in
[All the text keys](#all-the-text-keys).

```ts
// browser entry (app.tsx or app.ts)
import { setTranslations } from 'adonis-inertia-notifications/react' // or '/vue'

setTranslations({ inbox_title: 'Inbox', inbox_mark_all_as_read: 'Read all' })
```

To change a text for one component only, use its `labels` prop. A component
names its labels in its own words (`title`, `markAllAsRead`); the
[components page](./components.md) lists them.

<!-- react -->

**React**

```tsx
<NotificationCenter labels={{ title: 'Inbox' }} />
```

<!-- vue -->

**Vue**

```vue
<NotificationCenter :labels="{ title: 'Inbox' }" />
```

<!-- /framework -->

A value can be a string with `{placeholders}`, plural forms (see
[Plurals](#plurals)), or a function that gets the parameters and returns the
text.

## Plurals

Give the forms by plural category, as `Intl.PluralRules` names them (`zero`,
`one`, `two`, `few`, `many`, `other`). This works in a JSON table:

```json
{
  "inbox_selected": { "one": "{count} selecionada", "other": "{count} selecionadas" }
}
```

- The form follows the `number` parameter where a key has one (the bell's
  name, the tab title: there `{count}` is the text "99+"), else `count`.
- `other` is used for a category the table leaves out, and when there is no
  count.
- The language's rules decide the category: in Brazilian Portuguese 0 takes
  `one`, in English `other`. For `setTranslations`, the rules are those of its
  `locale` option (`setTranslations(table, { locale: 'pt-BR' })`), else of
  `<html lang>`. For the `labels` of `<NotificationsProvider>`, those of its
  `locale`, on the server too.
- A function value still works, for anything the forms cannot say.

## Where a text comes from

Every component (`<Toaster>`, `<NotificationCenter>`, `<NotificationList>`,
`<InboxHeader>`, `<SelectionBar>`, `<NotificationItem>`, `<ItemGroup>`,
their tooltips and the bell's name) looks for a text in this order:

1. the component's own `labels` prop;
2. the `labels` of the nearest `<NotificationsProvider>`;
3. `setTranslations()`, the table for the whole app;
4. the English defaults ([All the text keys](#all-the-text-keys)).

## Portuguese (Brazil)

The package ships every text in Brazilian Portuguese. Give the table to
`setTranslations` with its locale, which picks the plural forms:

```ts
// browser entry (app.tsx or app.ts)
import { setTranslations } from 'adonis-inertia-notifications/react' // or '/vue'
import { ptBR } from 'adonis-inertia-notifications/translations/pt-BR'

setTranslations(ptBR, { locale: 'pt-BR' })
```

In an app rendered on the server, or with more than one language, give it
to the provider instead: `labels={ptBR}` and `locale="pt-BR"` (see the next
section). To reword a few texts, spread it: `{ ...ptBR, inbox_title: 'Avisos' }`.

For another language, start from `DEFAULT_TRANSLATIONS`, which lists every
key with its English text.

## Translate the components into another language

Give the texts to `<NotificationsProvider>` with its `labels` prop. Use this
in an app with more than one language, or in an app rendered on the server.

- `labels` takes the same shape as `setTranslations`: texts by key. A value
  may be plural forms or a function of the parameters.
- It belongs to one render. On the server, each request gets its own
  language. The global table of `setTranslations` is shared by every request
  of the process, so it cannot do this.
- The browser hydrates the same strings when both entries (browser and SSR)
  build the table from the same input.
- Pass `locale` with it. It sets the locale of the numbers, dates and
  relative times. A component's own `locale` prop wins over it. Without any
  `locale`, each side uses its default locale, and a server and a browser
  rarely have the same one.

```ts
// both entries: one table per render, from the page's locale
function labelsFor(locale: string): NotificationLabels {
  const t = messages[locale] // your i18n
  return {
    inbox_title: t.notifications,
    inbox_mark_all_as_read: t.markAllRead,
    // `count` is the text shown ("99+"), `number` the count itself
    inbox_bell_new: ({ count, number }) => (number === 1 ? t.oneNew : t.manyNew(count)),
    toast_type_success: t.success,
    // …
  }
}
```

<!-- react -->

**React**

```tsx
<NotificationsProvider
  page={props.initialPage}
  labels={labelsFor(props.initialPage.props.locale)}
  locale={props.initialPage.props.locale}
>
```

<!-- vue -->

**Vue**

The provider takes the same `labels` and `locale` props. In both entries,
from the root render function:

```ts
// both entries: the provider around the app, with the page's locale
h(
  NotificationsProvider,
  { page, labels: labelsFor(locale.value), locale: locale.value },
  () => [h(App, props), h(Toaster)]
)
```

<!-- /framework -->

**With i18next.** Keep the package's texts as one namespace, in its own
format: `{placeholders}` and plural forms as objects, not i18next's syntax.
Then hand the whole namespace over instead of calling `t()` for each key:

```ts
import { ptBR } from 'adonis-inertia-notifications/translations/pt-BR'

// resources: { 'pt-BR': { notifications: { inbox_title: 'Avisos' } }, en: { notifications: {} } }
const labelsFor = (locale: string): NotificationLabels => ({
  ...(locale === 'pt-BR' ? ptBR : {}),
  ...i18n.getResourceBundle(locale, 'notifications'),
})
```

The bundle holds your rewordings, and the shipped table the rest. Pass the
same function to `setTranslations` in the browser entry (see the next
section).

Build the table once per locale. Memoize it, or keep the function values at
module level. A new object with the same entries re-renders nothing, but a
new function for the same key counts as a new entry.

A language switch on the client is a new `labels`: every text below the
provider re-renders at once.

For a component of your own that prints the package's texts,
`useNotificationLabels()` returns `{ labels, locale }` of the nearest
provider. Both are `undefined` without a provider. In Vue it returns one
read-only ref per field (`labels.value`, `locale.value`).

## Switch the language without a reload

Some texts are made outside the components. They read the global table at
the moment they are created:

- the [error toasts](./components.md#error-toasts-for-failed-requests);
- the toast of a notification that arrives (its "View" link);
- the toast of an inbox action that failed.

They only exist in the browser, so `setTranslations()` in the browser entry
covers them. Pass it the same table as the provider, with `replace: true`:

<!-- react -->

**React**

<!-- mirror: tests/types/readme/language_switch.ts -->

```ts
// browser entry, on each language switch (English included, even as `{}`)
function onLanguageChange(locale: string) {
  setTranslations(labelsFor(locale), { replace: true })
}
```

<!-- vue -->

**Vue**

```ts
// browser entry, in createInertiaApp's setup: `locale` is a ref
watch(locale, (value) => setTranslations(labelsFor(value), { replace: true }), {
  immediate: true,
})
```

<!-- /framework -->

Keep `replace`. Without it, `setTranslations` merges: keys left out keep
their current text. So going back to English (often `{}`) or to a partial
table would leave the previous language's texts in place. With `replace`,
the table starts over from the English defaults, and nothing of an earlier
call stays.

`replace` also drops the keys your app added in an earlier call, such as
`toast_type_*` words or a reworded default. Put them in each language's
table, or set them again after the switch.

## Functions for texts

All of these come from `adonis-inertia-notifications/react` and from
`adonis-inertia-notifications/vue`.

| Function | What it does |
|---|---|
| `setTranslations(table, { locale? })` | Changes built-in texts for the whole app. Keys left out keep their current text. A value may be plural forms or a function of the parameters; `locale` sets the plural rules. Browser only: never call it on a server. |
| `setTranslations(table, { replace: true })` | Starts over from the English defaults, then applies `table`. Nothing of an earlier call stays, the plural `locale` included. |
| `trans(key, params?)` | Returns the text of one key, with its `{placeholders}` filled. A default text is known once its part started (see below). |
| `DEFAULT_TRANSLATIONS` | The English defaults, by key: every key, whichever parts run. |
| `useNotificationLabels()` | The `labels` and `locale` of the nearest `<NotificationsProvider>`. |

Rules for the values:

- A placeholder with no value stays as written (`{name}`), so a typo is easy
  to see. A key with no text at all renders as the key itself.
- An empty string is a text: it shows no word at all, as
  `toast_type_default` does. If your i18n library treats `''` as missing,
  give it a fallback to the default.
- A custom toast type gets the word that screen readers announce before its
  title with a `toast_type_<type>` key:
  `setTranslations({ toast_type_deployment: 'Deployment' })`.
- Each part of the client brings its default texts when it starts, and each
  component when it first renders. Before that, `trans()` of one of their
  keys returns the key: in an app with only the `toasts` part,
  `trans('inbox_title')` is `'inbox_title'`. The same holds in a server
  render without a client. Your `setTranslations()` texts win whenever you
  set them, before or after the part started. For the English text of a part
  your app does not start, read `DEFAULT_TRANSLATIONS`.

### Imports for a custom toast component

A custom toast component (the `components` or `renderToast` props of
`<Toaster>`) finds everything it needs in the same entry, as the same
instances the Toaster reads:

```ts
import {
  setTranslations,
  trans,
  DEFAULT_TRANSLATIONS,
  useNotificationLabels,
  setIconResolver,
  resolveIcon,
  type NotificationLabels,
  type TranslationKey,
  type ToastType,
  type ToastComponentProps,
  type VisibleToast,
} from 'adonis-inertia-notifications/react'
```

In Vue, import the same names from `adonis-inertia-notifications/vue`.

## Translate stored titles and bodies on the server

The titles, bodies and action texts of inbox notifications are stored
untranslated, with their placeholder values. They are translated when they
are read, in the locale of the request that reads them. Toast titles,
descriptions and action texts work the same way. So a text can be a
translation key of your `@adonisjs/i18n` messages:

```ts
InboxMessage.make('notifications.invoice_paid', { number: invoice.number })
  .body('notifications.invoice_paid_body', { amount: invoice.total })
```

- A text is either a translation key or a literal message. A literal may
  carry placeholders too.
- The translator is the request's `ctx.i18n`. It exists only when the app
  installed `@adonisjs/i18n` and its locale middleware. Without it, the
  placeholders are only filled in.
- A malformed message (unbalanced braces, a missing value) does not fail
  the response: the text goes out with its placeholders filled in.
- `translate: false` in the config sends every text as written, only
  filling the `{placeholders}`. Use it when your literal texts could clash
  with a key. It defaults to `true`. See [Reference](./reference.md).
- The labels of the categories, tabs and preference channels in the config
  are translated the same way.

See [Sending](./sending.md) for `InboxMessage` and toasts.

**The names of actors** in a title or body ("Sophie and 2 others", through
`{actors}`) are made on the server, from these keys of your `@adonisjs/i18n`
messages. Without them, English ICU fallbacks are used. See
[Name the actors in the text](./item-lifecycle.md#name-the-actors-in-the-text-actors-and-count)
for `{actors}`, `{count}` and collapsing.

| Key | English fallback |
|---|---|
| `inbox.actors_one` | `{name}` |
| `inbox.actors_two` | `{name} and {other}` |
| `inbox.actors_many` | `{name} and {count, plural, one {# other} other {# others}}` (`count` is the number of actors besides the newest) |

**The texts of a push** are made on the server, from your `@adonisjs/i18n`
messages, and in English without them:

| Key | English text |
|---|---|
| `inbox.push_generic_title` | `New notification` (the title under `push.preview: 'generic'`) |
| `inbox.push_test_title` | `Test push` |
| `inbox.push_test_body` | `Pushes reach this device. Open it to go to the app.` |

A pushed notification is written in the language the config's `localeOf`
hook returns for its person, else in the app's default locale. The test push
always uses the default locale. The service worker's own fallback, for a
push it cannot read, is the site's hostname. See
[Push texts in the user's language](./web-push.md#push-texts-in-the-users-language).

**The digest email's texts** are server keys too (`inbox.digest_*`): see
[Use your own layout for the digest mail](./digests-and-hours.md#use-your-own-layout-for-the-digest-mail).

## All the text keys

The keys `setTranslations`, `trans` and the provider's `labels` take, with
their English defaults:

| Key | Default |
|---|---|
| `toaster_label` | `Notifications` |
| `toaster_label_with_hotkey` | `{label} ({hotkey})` |
| `toaster_hotkey_alt` | `Alt` |
| `toaster_hotkey_ctrl` | `Ctrl` |
| `toaster_hotkey_meta` | `Meta` |
| `toaster_hotkey_shift` | `Shift` |
| `toaster_hotkey_separator` | `+` |
| `toast_dismiss` | `Dismiss: {title}` |
| `toast_count` | `×{count}` |
| `toast_type_default` | (empty: no word) |
| `toast_type_success` | `Success` |
| `toast_type_info` | `Info` |
| `toast_type_warning` | `Warning` |
| `toast_type_error` | `Error` |
| `toast_type_loading` | (empty: no word) |
| `error_toast_403` | `This action is unauthorized.` |
| `error_toast_419` | `This page has expired.` |
| `error_toast_419_description` | `Refresh the page and try again.` |
| `error_toast_429` | `Too many requests.` |
| `error_toast_429_description` | `Wait a moment and try again.` |
| `error_toast_5xx` | `Something went wrong.` |
| `error_toast_5xx_description` | `Try again later.` |
| `error_toast_network` | `You appear to be offline.` |
| `error_toast_network_description` | `Check your connection and try again.` |
| `inbox_bell` | `Notifications` |
| `inbox_bell_new` | `Notifications, {count} new` |
| `inbox_result_done` | `Done` |
| `inbox_item_control` | `{action}: {title}` |
| `inbox_announcement` | `Announcement` (read before an announcement's title by screen readers, followed by `: `) |
| `inbox_announcement_remove` | `Remove` (an announcement's delete control: it leaves this person's center only) |
| `inbox_mark_as_read` | `Mark as read` |
| `inbox_mark_as_unread` | `Mark as unread` |
| `inbox_archive` | `Archive` |
| `inbox_unarchive` | `Move to inbox` |
| `inbox_delete` | `Delete` |
| `inbox_snooze` | `Snooze` |
| `inbox_unsnooze` | `Unsnooze` |
| `inbox_snooze_until` | `Snooze until` |
| `inbox_snoozed_until` | `Snoozed until {time}` |
| `inbox_snooze_later_today` | `Later today` |
| `inbox_snooze_tomorrow` | `Tomorrow` |
| `inbox_snooze_next_week` | `Next week` |
| `inbox_snooze_times_updated` | `The times were updated` |
| `inbox_mute` | `Mute thread` |
| `inbox_unmute` | `Unmute thread` |
| `inbox_muted` | `Thread muted` |
| `inbox_actors_and_other` | `{name} and {other}` |
| `inbox_actors_and_others` | `{name} and {count} others` |
| `inbox_select` | `Select: {title}` |
| `inbox_unread_state` | `Unread` |
| `inbox_just_now` | `Just now` |
| `inbox_show_more` | `Show {count} more` |
| `inbox_show_less` | `Show less` |
| `inbox_title` | `Notifications` |
| `inbox_all` | `All` |
| `inbox_unread` | `Unread` |
| `inbox_snoozed` | `Snoozed` |
| `inbox_archived` | `Archived` |
| `inbox_mark_all_as_read` | `Mark all as read` |
| `inbox_archive_all` | `Archive all` |
| `inbox_more_actions` | `More actions` |
| `inbox_categories` | `Categories` |
| `inbox_all_categories` | `All categories` |
| `inbox_selection` | `Selected notifications` |
| `inbox_select_all` | `Select all` |
| `inbox_selected` | `{count} selected` |
| `inbox_read_selected` | `Mark selected as read` |
| `inbox_unread_selected` | `Mark selected as unread` |
| `inbox_snooze_selected` | `Snooze selected` |
| `inbox_unsnooze_selected` | `Unsnooze selected` |
| `inbox_archive_selected` | `Archive selected` |
| `inbox_unarchive_selected` | `Move selected to inbox` |
| `inbox_delete_selected` | `Delete selected` |
| `inbox_clear_selection` | `Clear selection` |
| `inbox_loading` | `Loading notifications…` |
| `inbox_empty` | `You have no notifications.` |
| `inbox_empty_unread` | `You have no unread notifications.` |
| `inbox_empty_snoozed` | `You have no snoozed notifications.` |
| `inbox_empty_archived` | `You have no archived notifications.` |
| `inbox_error` | `The notifications could not be loaded.` |
| `inbox_retry` | `Try again` |
| `inbox_show_new` | `{count} new` |
| `inbox_view_all` | `View all notifications` |
| `inbox_update_failed` | `The notification could not be updated.` |
| `inbox_dismiss_error` | `Dismiss` |
| `inbox_load_more` | `Load more` |
| `inbox_today` | `Today` |
| `inbox_yesterday` | `Yesterday` |
| `inbox_toast_view` | `View` |
| `inbox_toast_view_alt` | `Also in your notifications.` |
| `inbox_bell_paused` | `{label}, paused` |
| `inbox_pause` | `Pause notifications` |
| `inbox_pause_for` | `For {duration}` |
| `inbox_pause_tomorrow` | `Until tomorrow` |
| `inbox_paused_until` | `Notifications paused until {time}` |
| `inbox_resume` | `Resume` |
| `inbox_resumed` | `Notifications resumed` |
| `inbox_preferences_title` | `Notification preferences` |
| `inbox_preferences_category` | `Category` |
| `inbox_preferences_locked` | `Always on` |
| `inbox_preferences_global` | `All notifications` |
| `inbox_preferences_global_description` | `Turn a channel off for every category, except those that are always on.` |
| `inbox_preferences_toggle` | `{category}: {channel}` |
| `inbox_preferences_toggle_disabled` | `{label}, {reason}` |
| `inbox_preferences_channel_off` | `{channel} is turned off in {global}` |
| `inbox_preferences_empty` | `There are no notification preferences you can change.` |
| `inbox_preferences_loading` | `Loading preferences…` |
| `inbox_preferences_error` | `The preferences could not be loaded.` |
| `inbox_preferences_reload_failed` | `The latest preferences could not be loaded.` |
| `inbox_preferences_retry` | `Try again` |
| `inbox_preferences_save_failed` | `Your preferences could not be saved.` |
| `inbox_preferences_needs_inbox` | `Turn on {inbox} to use {channel}` |
| `inbox_preferences_frequency` | `Frequency` |
| `inbox_preferences_frequency_label` | `{category}: frequency` |
| `inbox_preferences_frequency_instant` | `Instantly` |
| `inbox_preferences_frequency_hourly` | `Hourly digest` |
| `inbox_preferences_frequency_daily` | `Daily digest` |
| `inbox_preferences_frequency_weekly` | `Weekly digest` |
| `inbox_preferences_frequency_needs_digest_channel` | `Turn on {channel} to choose how often` |
| `inbox_preferences_frequency_invalid` | `This frequency is not offered any more.` |
| `inbox_preferences_frequency_unavailable` | `No digest channel is on for this category` |
| `inbox_preferences_frequency_not_offered` | `{frequency} (no longer offered)` |
| `inbox_preferences_zone_refused` | `Your browser’s time zone could not be saved, so your digests keep the zone saved before.` |
| `inbox_preferences_hours` | `Notification hours` |
| `inbox_preferences_hours_description` | `Outside these hours, emails wait and notifications arrive without a toast or a sound. Categories that are always on still send.` |
| `inbox_preferences_hours_start` | `From` |
| `inbox_preferences_hours_end` | `Until` |
| `inbox_preferences_hours_day` | `Notification hours on {day}` |
| `inbox_preferences_hours_off` | `Notifications wait all day` |
| `inbox_preferences_hours_add` | `Add hours` |
| `inbox_preferences_hours_add_label` | `Add hours on {day}` |
| `inbox_preferences_hours_remove` | `Remove` |
| `inbox_preferences_hours_remove_label` | `Remove {start} to {end} on {day}` |
| `inbox_preferences_hours_all_day` | `All day` |
| `inbox_preferences_hours_next_day` | `{time} the next day` |
| `inbox_preferences_hours_invalid` | `Enter a start and an end time for each range.` |
| `inbox_preferences_hours_too_many` | `A day can have at most {max} ranges.` |
| `inbox_preferences_hours_empty_week` | `Keep hours on at least one day while notification hours are on.` |
| `inbox_preferences_hours_not_saved` | `Your notification hours could not be saved.` |
| `inbox_preferences_hours_last_day` | `At least one day keeps its hours.` |
| `inbox_preferences_hours_no_room` | `No room for another range before midnight.` |
| `inbox_preferences_hours_start_label` | `{day}, range {number}: from` |
| `inbox_preferences_hours_end_label` | `{day}, range {number}: until` |
| `inbox_preferences_hours_zone` | `Times in {zone}` |
| `inbox_preferences_hours_zone_refused` | `Your browser’s time zone could not be saved, so these times keep the zone saved before.` |
| `inbox_preferences_hours_off_note` | `These hours apply once notification hours are on.` |
| `inbox_preferences_hours_load_failed` | `Your notification hours could not be loaded.` |
| `inbox_preferences_hours_description_no_digests` | `Outside these hours, notifications arrive without a toast or a sound. Categories that are always on still send.` |
| `inbox_title_count` | `({count}) {title}` |
| `inbox_push_device` | `Push notifications on this device` |
| `inbox_push_off` | `Off. Turn them on to get notifications on this device, even when the app is closed.` |
| `inbox_push_on` | `On. This device gets the categories you chose for push notifications.` |
| `inbox_push_turn_on` | `Turn on for this device` |
| `inbox_push_turn_off` | `Turn off` |
| `inbox_push_turning_on` | `Turning on…` |
| `inbox_push_turning_off` | `Turning off…` |
| `inbox_push_blocked` | `Notifications are blocked for this site. Allow them in your browser's site settings to turn on push notifications.` |
| `inbox_push_home_screen` | `On iPhone and iPad, push notifications only work from the Home Screen. Tap Share, choose Add to Home Screen, and open the app from there.` |
| `inbox_push_insecure` | `Push notifications need a secure connection. Open this site over HTTPS to turn them on.` |
| `inbox_push_brave` | `Brave blocks push notifications until you turn on "Use Google services for push messaging" in its privacy settings. Turn it on, then try again.` |
| `inbox_push_failed` | `Push notifications could not be turned on for this device.` |
| `inbox_push_failed_off` | `Push notifications could not be turned off for this device.` |
| `inbox_push_retry` | `Try again` |
| `inbox_push_devices` | `Other devices with push notifications` |
| `inbox_push_device_name` | `{browser} on {platform}` |
| `inbox_push_device_unknown` | `Unknown browser` |
| `inbox_push_device_active` | `Active {time}` |
| `inbox_push_device_active_now` | `Active just now` |
| `inbox_push_device_remove` | `Remove` |
| `inbox_push_device_remove_label` | `Remove {device}` |
| `inbox_push_remove_failed` | `The device could not be removed.` |

### What the placeholders hold

Most placeholders are plain (`{title}`, `{count}`). These need a word:

| Key | Placeholder |
|---|---|
| `inbox_bell_new` | `{count}` is the text shown ("99+"). A function value also gets `number`, the count itself. |
| `inbox_snoozed_until` | `{time}` is `snoozeTime()`'s text: "9:00 AM" today, "Tue 9:00 AM" within the week, "Mon, Nov 23, 9:00 AM" on a later day (one with today's weekday, or six or more calendar days ahead). The year is added when it is not this one. |
| `inbox_actors_and_others` | `{count}` is the number of the other actors (`actorCount - 1`). Give plural forms for plurals. |
| `inbox_bell_paused` | `{label}` is the bell's name without the pause ("Notifications, 3 new"). |
| `inbox_pause_for` | `{duration}` is the preset in the locale ("30 minutes", "2 hours"). A function value also gets `minutes`. |
| `inbox_paused_until` | `{time}` is the end, as `snoozeTime()` shows it. |
| `inbox_preferences_toggle_disabled` | Names a disabled switch. `{label}` is its `inbox_preferences_toggle` name. `{reason}` is `inbox_preferences_locked` or `inbox_preferences_channel_off`. |
| `inbox_preferences_channel_off` | `{global}` is `inbox_preferences_global`. |
| `inbox_preferences_needs_inbox` | `{channel}` is the push column's label, `{inbox}` the in-app column's label. |
| `inbox_preferences_frequency_label` | `{category}` is the category's label. |
| `inbox_preferences_frequency_needs_digest_channel` | `{channel}` is the label of the first digest channel the category offers. |
| `inbox_preferences_frequency_not_offered` | `{frequency}` is the frequency's text. |
| `inbox_preferences_hours_*` | In the hours editor: `{day}` is the weekday's name in the `locale`. `{number}` counts ranges from 1. `{start}`, `{end}` and `{time}` are `HH:MM`. `{max}` is 4. `{zone}` is the zone the hours run in (the `timezoneOf` hook's, else the one saved for the user). |
| `inbox_push_device_active` | `{time}` is the relative time ("5 minutes ago"). |
| `inbox_push_device_remove_label` | `{device}` is the device's name. |

## Change one icon

Give the component an `icons` prop: icons by name. A name can be a built-in
part (`bell`, `dismiss`...), a toast type, or a name a toast or item carries
(`.icon('cloud')`). See [Icon names](#icon-names).

<!-- react -->

**React**

```tsx
import { Bell, Cloud } from 'lucide-react'

<NotificationCenter icons={{ bell: Bell, cloud: Cloud }} />
```

<!-- vue -->

**Vue**

```vue
<script setup lang="ts">
import { Bell, Cloud } from 'lucide-vue-next'
</script>

<template>
  <NotificationCenter :icons="{ bell: Bell, cloud: Cloud }" />
</template>
```

<!-- /framework -->

These components take `icons`, and also `iconResolver`, a function that
answers for the names `icons` does not have: `<Toaster>`,
`<NotificationCenter>`, `<NotificationList>`, `<InboxHeader>`,
`<SelectionBar>`, `<NotificationItem>` and `<ItemGroup>`. In React, keep
`iconResolver` stable (a module function or `useCallback`): the items are
memoized.

## Use one icon set everywhere

`setIconResolver(fn)` answers the icon of every name, for every component.
`fn(name, context)` returns an icon, or `null`, `undefined` or `false` to
keep the built-in icon (Heroicons). `context` is `toast` or `inbox`.
`setIconResolver(null)` removes it. With Lucide:

<!-- react -->

**React**

```tsx
import { setIconResolver } from 'adonis-inertia-notifications/react'
import { CircleCheck, CircleX, Info, TriangleAlert, X, Loader2, Cloud } from 'lucide-react'

const lucide = {
  success: CircleCheck,
  error: CircleX,
  info: Info,
  warning: TriangleAlert,
  dismiss: X,
  spinner: Loader2,
  cloud: Cloud,
}
setIconResolver((name) => lucide[name as keyof typeof lucide])
```

<!-- vue -->

**Vue**

```ts
import { setIconResolver } from 'adonis-inertia-notifications/vue'
import { CircleCheck, CircleX, Info, TriangleAlert, X, Loader2, Cloud } from 'lucide-vue-next'

const lucide = {
  success: CircleCheck,
  error: CircleX,
  info: Info,
  warning: TriangleAlert,
  dismiss: X,
  spinner: Loader2,
  cloud: Cloud,
}
setIconResolver((name) => lucide[name as keyof typeof lucide])
```

<!-- /framework -->

A component's `icons` prop wins over the resolver. Its `iconResolver` prop
takes the place of the global one.

## Icon names

| Name | Context | Where |
|---|---|---|
| `success`, `info`, `warning`, `error` | `toast` | the icon of each toast type |
| any other toast type (`deployment`) | `toast` | a custom type; without an icon it shows a dot |
| a name a toast or item carries (`.icon('cloud')`) | `toast` or `inbox` | that toast or item |
| `dismiss` | `toast`, `inbox` | a toast's close button; the selection bar's "Clear selection" |
| `spinner` | `toast`, `inbox` | a running action, a `loading` toast |
| `notification` | `inbox` | an item with no avatar, icon or actor |
| `announcement` | `inbox` | the same, for an announcement |
| `read`, `unread`, `snooze`, `unsnooze`, `mute`, `unmute`, `archive`, `unarchive`, `delete` | `inbox` | the item and selection actions |
| `result` | `inbox` | the line that shows an action's result on an item |
| `more` | `inbox` | the "More actions" menu |
| `bell`, `paused` | `inbox` | the bell, and the bell while notifications are paused |
| `empty` | `inbox` | the empty list |

## What an icon can be

| | React | Vue |
|---|---|---|
| A component | Yes. It gets the built-in icon's `className` and `aria-hidden="true"`. | Yes. It gets the built-in icon's `class` and `aria-hidden="true"`. |
| An element | A React element | A VNode |
| Text | A string or a number | A string or a number |
| Resolver type | `ReactIconResolver`: `(name, context) => IconComponent \| ReactElement \| null \| undefined \| false` | `VueIconResolver`: `(name, context) => Component \| VNode \| null \| undefined \| false` |

A value the framework cannot render keeps the built-in icon.

## Details and limits

**Order for a toast's icon.** An image comes first. Then the toast's own
icon name: from `icons` or a resolver, else a built-in icon of that name.
Then the icon for the toast's type, from `icons` or a resolver. Then the
spinner for a `loading` toast, the built-in icon for `success`, `info`,
`warning` and `error`, and a dot for the default type and custom types.

**Order for an item's icon.** The actor's avatar comes first. Then the
item's own icon name, from `icons` or a resolver only (no built-in icon by
that name). Then the actor's initials. Then the `notification` icon, or
`announcement` for an announcement.

**`resolveIcon(name, context)`** returns what the global resolver gives for
a name, else the built-in icon's SVG path, else `null`. It does not read a
component's `icons` or `iconResolver` props.

**One resolver for React and Vue.** In Vue, a React element, or a React
`forwardRef` or `memo` component, keeps the built-in icon. But a plain
React function component cannot be told apart from a Vue functional
component: Vue renders it, as `[object Object]`. So a resolver shared with
React must not give those to Vue.

---
title: Texts and languages
description: Change the built-in texts, use Brazilian Portuguese or another language, and translate stored titles.
---

# Texts and languages

Every text the components show (buttons, tooltips, empty states, the names
screen readers read) has an English default that you can change. Read this
page when your app is not in English, or when you want other words. For the
icons, see [Icons](./icons.md).

## Change one text

Call `setTranslations()` in the browser entry, with the keys you want to
change. Every other key keeps its English text. The keys are listed in
[All the text keys](../reference/text-keys.md).

```ts
// browser entry (app.tsx or app.ts)
import { setTranslations } from 'adonis-inertia-notifications/react' // or '/vue'

setTranslations({ inbox_title: 'Inbox', inbox_mark_all_as_read: 'Read all' })
```

To change a text for one component only, use its `labels` prop. A component
names its labels in its own words (`title`, `markAllAsRead`); each
component's page lists them, such as
[Toaster labels](./toaster.md#toaster-labels).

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
4. the English defaults ([All the text keys](../reference/text-keys.md)).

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

- the [error toasts](./error-toasts.md#error-toasts-for-failed-requests);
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
  with a key. It defaults to `true`. See [Configuration](../reference/configuration.md#general-options).
- The labels of the categories, tabs and preference channels in the config
  are translated the same way.

See
[Send inbox messages](../sending/messages.md) and
[Show a toast from the server](../sending/toasts.md).

**The names of actors** in a title or body ("Sophie and 2 others", through
`{actors}`) are made on the server, from these keys of your `@adonisjs/i18n`
messages. Without them, English ICU fallbacks are used. See
[Name the actors in the text](../sending/repeats.md#name-the-actors-in-the-text-actors-and-count)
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
[Push texts in the user's language](../delivery/web-push.md#push-texts-in-the-users-language).

**The digest email's texts** are server keys too (`inbox.digest_*`): see
[Use your own layout for the digest mail](../people/digests.md#use-your-own-layout-for-the-digest-mail).

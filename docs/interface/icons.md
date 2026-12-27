---
title: Icons
description: Replace one icon or every icon of the components, for example with Lucide.
---

# Icons

Every icon is a [Heroicons](https://heroicons.com) icon that you can replace,
one by one or with a set of your own, such as Lucide.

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

## Which icon shows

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

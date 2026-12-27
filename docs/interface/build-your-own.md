---
title: Build your own notification UI
description: The hooks, composables, building blocks and framework-free core for an interface of your own.
---

# Build your own notification UI

The ready-made components (see [Ready-made components](./components.md)) cover most
apps. When you want your own markup, your design system or another toast
library, build the interface yourself. You can start at one of three levels:

1. **Hooks (React) and composables (Vue):**
   [`useNotifications`](./use-notifications.md) and
   [`useSelection`](./use-notifications.md#select-items-with-useselection),
   [`useToasts` and `toast`](./use-toasts.md),
   [`usePreferences`](../people/preferences-screen.md#build-a-preferences-screen-with-usepreferences),
   [`usePush`](../delivery/push-devices.md#build-your-own-control-with-usepush) and
   [`useNotificationLabels`](#use-the-providers-texts-with-usenotificationlabels).
   They give you the state and the actions; you write all the markup. The
   components are built on them. See also [Item actions](./item-actions.md)
   and [Arrivals and live lists](./arrivals.md).
2. **[Building blocks](./building-blocks.md):** `<NotificationItem>`, `<ItemGroup>`,
   `<InboxHeader>` and `<SelectionBar>`. These are the parts the
   notification center and the list page are made of. Use them in a list or
   panel of your own.
3. **The framework-free core:** `adonis-inertia-notifications/client`. It
   holds the stores and pure helpers for any framework, and lets you plug in
   your own Inertia bindings.

The React layer is `adonis-inertia-notifications/react` and the Vue 3 layer
is `adonis-inertia-notifications/vue`. Both have the same names and the
same behaviour. Each layer exports the components, the hooks, a `toast`
object and a `runAction` helper for code outside components. It also
re-exports the types you render with (`InboxItem`, `InboxCounts`,
`ToastData`, `ActionData`, `InboxFilter`).

The shortest working example is a list of the latest notifications with a
"Mark as read" button:

<!-- react -->

**React**

```tsx
import { useEffect } from 'react'
import { useNotifications } from 'adonis-inertia-notifications/react'

export function UnreadSummary() {
  const { counts, items, loaded, load, read } = useNotifications({ view: 'summary' })
  // A view loads when asked: in the browser, once mounted.
  useEffect(() => void load(), [load])
  return (
    <section>
      <p>{counts.unread} unread</p>
      {loaded && (
        <ul>
          {items.map((item) => (
            <li key={item.id}>
              {item.title}
              {item.readAt === null && (
                <button type="button" onClick={() => void read(item.id)}>
                  Mark as read
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
```

<!-- vue -->

**Vue**

<!-- mirror: examples/vue/inertia/components/unread_summary.vue -->

```vue
<script setup lang="ts">
import { onMounted } from 'vue'
import { SelectionBar, useNotifications, useSelection } from 'adonis-inertia-notifications/vue'

// One read-only ref per field (`counts.value` in the script, `counts` in the
// template) and the actions as plain functions.
const { counts, items, loaded, load, read } = useNotifications({ view: 'summary' })
// `selected` is writable: it is what `v-model:selected` binds.
const { selected, isSelected, toggle } = useSelection('summary')

// A view loads when asked: in the browser, once mounted.
onMounted(() => load())
</script>

<template>
  <section>
    <p>{{ counts.unread }} unread</p>
    <SelectionBar v-model:selected="selected" view="summary" />
    <ul v-if="loaded">
      <li v-for="item in items" :key="item.id">
        <input
          type="checkbox"
          :checked="isSelected(item.id)"
          :aria-label="item.title"
          @change="toggle(item.id, ($event.target as HTMLInputElement).checked)"
        />
        {{ item.title }}
        <button v-if="item.readAt === null" type="button" @click="read(item.id)">
          Mark as read
        </button>
      </li>
    </ul>
  </section>
</template>
```

<!-- /framework -->

## How the Vue composables differ

The composables have the same names and the same fields as the React hooks.
The differences:

- Each composable returns **one read-only ref per field** and the actions
  as plain functions, so you can destructure it. Write
  `counts.value.unread` in the script and `counts.unread` in the template.
- `useSelection().selected` is the one writable ref. It is made for
  `v-model:selected`.
- The return types are exported: `UseNotifications`, `UseToasts`,
  `Selection`, `UsePreferences`, `UsePush` and `UseNotificationLabels`.
- `view` (an option of `useNotifications`, or the first argument of
  `useSelection`) can be a ref or a getter. When it changes, the composable
  switches to the other view.
- `initial` takes a value, a ref or a getter. It is read when a view
  starts.
- Call them in a component's `setup` (or in `<script setup>`, also after an
  `await`). Never call them in a lifecycle hook, an event handler or
  outside a component: they throw there, and the error names the
  composable.
- In the building blocks, render props are slots, and callbacks are events
  with the same arguments: `item-click(event, item)`, `action(event, item,
  index)`.

The same list in a render function:

<!-- mirror: tests/types/readme/vue_composables.ts -->

```ts
import { defineComponent, h } from 'vue'
import { useNotifications, type UseNotifications } from 'adonis-inertia-notifications/vue'

// The same list in a render function: composables run in setup, and only there.
export const LatestUnread = defineComponent({
  setup() {
    const inbox: UseNotifications = useNotifications({ view: 'latest' })
    return () =>
      h(
        'ul',
        inbox.items.value
          .filter((item) => item.readAt === null)
          .map((item) =>
            h('li', { key: item.id }, [
              item.title,
              h('button', { type: 'button', onClick: () => inbox.read(item.id) }, 'Mark as read'),
            ])
          )
      )
  },
})
```

## Use the provider's texts with `useNotificationLabels`

`useNotificationLabels()` returns `{ labels, locale }`: the texts and the
locale the nearest `<NotificationsProvider>` was given. Use it in a custom
component that renders the package's strings itself. Both are `undefined`
without a provider. In React the object keeps its identity while neither
changes. In Vue each is a read-only ref, and `labels.value` keeps its
identity while its entries do not change. See [All the text keys](../reference/text-keys.md).

<!-- react -->

**React**

```tsx
import { trans, useNotificationLabels } from 'adonis-inertia-notifications/react'

function InboxTitle() {
  const { labels } = useNotificationLabels()
  // The provider's text first, else the app's or the built-in one.
  const own = labels?.inbox_title
  return <h2>{typeof own === 'string' ? own : trans('inbox_title')}</h2>
}
```

<!-- vue -->

**Vue**

```vue
<script setup lang="ts">
import { computed } from 'vue'
import { trans, useNotificationLabels } from 'adonis-inertia-notifications/vue'

const { labels } = useNotificationLabels()
// The provider's text first, else the app's or the built-in one.
const title = computed(() => {
  const own = labels.value?.inbox_title
  return typeof own === 'string' ? own : trans('inbox_title')
})
</script>

<template>
  <h2>{{ title }}</h2>
</template>
```

<!-- /framework -->

Pass `locale` to `Intl` for dates and numbers.

## Use the framework-free core

`adonis-inertia-notifications/client` is the core every layer is built on.
It has no React or Vue code. Use it for another framework, for code
outside components, or for helpers that `./react` and `./vue` do not
re-export. The last column says whether `./react` and `./vue` re-export a
function too.

| Purpose                     | Functions and classes                                                                                                                         | Also in `./react` / `./vue`                                                                                                                                                                                  | Types                                                                                                                                                                  |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start and reach the client  | `initNotifications(bindings, opts)`, `getNotificationsClient()`                                                                               | `getNotificationsClient`. Their `initNotifications(opts)` takes no bindings: it builds them from Inertia.                                                                                                  | `InitOptions`, `RuntimeOptions`, `NotificationsClient`, `NotificationsPart`, `PartName`, `ArrivalToastsOption`                                                                                          |
| Parts                       | `toasts`, `counts`, `item`, `realtime`, `arrivalToasts`, `crossTab`, `announcements`, `inbox`, `preferences`, `push`, `alerts`, `allParts` (each also in `./client/<entry>`) | all | `ToastsOptions`, `CountsOptions`, `RealtimePartOptions`, `ArrivalToastsOptions`, `AllPartsOptions` |
| Inertia and realtime        | `createInertiaBindings(router, http, options?)`, `transmitAdapter`                                                                            | `transmitAdapter`                                                                                                                                                                                            | `InertiaBindings`, `BindingsOptions`, `PageSource`, `RequestFailure`, `VisitOptions`, `RealtimeAdapter`                                                               |
| Actions                     | `runAction(action, bindings)`, `runItemAction(inbox, item, index, bindings, event?)`                                                          | `runItemAction`. Their `runAction(action)` runs through the active client.                                                                                                                                  | `RunnableAction`, `ActionOutcome`, `ActionClick`                                                                                                                       |
| Errors                      | `InboxHttpError`, `InboxTimeoutError`, `InboxAbortedError`, `claimActionErrors(inbox)`, `claimRequestFailure(error)`                                                        | all                                                                                                                                                                                                          | `ErrorToastContent`, `ErrorToastEntry`, `ErrorToastKey`, `ErrorToastMessages`, `ErrorToastsOption`                                                                    |
| Inbox state and items       | `itemHref`, `unreadCount`, `isSnoozed`, `groupItems`, `itemControls`, `runItemControl`, `createSeenTracker`                                   | all                                                                                                                                                                                                          | `InboxApi`, `InboxView`, `InboxViewInitial`, `InboxState`, `InboxSharedState`, `InboxViewState`, `LoadOptions`, `MarkAllScope`, `OpenClick`, `InboxBatchAction`, `InboxFilter`, `InboxGroup`, `ItemControl`, `ItemControls`, `ItemControlActions`, `ItemControlsOptions`, `InboxItemLabels`, `SeenTracker`, `SeenTrackerOptions`, `VisibilitySource` |
| Snooze and actors           | `snoozeOptions`, `snoozeTime`, `stackedActors`, `actorsText`                                                                                  | all                                                                                                                                                                                                          | `SnoozeOption`                                                                                                                                                         |
| Header, tabs and selection  | `inboxTabs`, `inboxTabId`, `listHref`, `listScope`, `tabForKey`, `toggleSelected`, `batchControls`, `runBatchControl`                         | all                                                                                                                                                                                                          | `InboxScope`, `InboxTabProps`, `InboxHeaderLabels`, `SelectionBarLabels`, `BatchControl`, `BatchControlActions`                                                        |
| Pause                       | `pauseEnd`, `pauseChoices`, `pausedLine`, `headerMenu`                                                                                        | none                                                                                                                                                                                                         | `PauseChoice`, `PausePreset`, `HeaderMenu`, `InboxPauseOptions`                                                                                                        |
| Preferences                 | `receives`, `isLocked`, `preferencesTable`, `preferencesView`                                                                                 | none                                                                                                                                                                                                         | `PreferencesState`, `PreferencesStore`, `PreferencesInvalid`, `PreferencesProblem`, `PreferencesTable`, `PreferencesView`, `PreferencesLabels`, `PreferencesColumn`, `PreferencesRow`, `PreferencesSection`, `PreferencesCell`, `PreferencesGlobalCell` |
| Digests and hours           | `frequencyColumn`, `frequencyCell`, `frequencyApplies`, `hoursView`, `toggleDay`, `addRange`, `removeRange`, `setRange`, `dayProblem`, `weekdayName` | none                                                                                                                                                                                                         | `FrequencyCell`, `NotificationHoursChange`, `HoursView`, `HoursViewOptions`, `HoursDays`, `HoursDayView`, `HoursRangeView`, `NotificationHoursLabels`                  |
| Browser alerts and web push | `requestNotificationPermission`, `pushDeviceView`, `otherPushDevices`, `pushTagOf`                                                            | `requestNotificationPermission`. They also export `usePush` and `<PushDevices>`.                                                                                                                            | `AlertsOptions`, `PushState`, `PushStore`, `PushReason`, `PushRequestState`, `PushDeviceState`, `PushDeviceView`, `PushLabels`, `OtherPushDevice`                      |
| Toasts                      | none (use `getNotificationsClient().toast`)                                                                                                   | `toast`                                                                                                                                                                                                      | `ToastApi`, `ToastOptions`, `ToastInput`, `ToastContent`, `ToastUpdate`, `ToastAction`, `ToastActionInput`, `ToastCloseReason`, `ToastSettings`, `ToastState`, `VisibleToast`, `PromiseMessages`, `PromiseToast`, `TrackMessages`, `TrackVisitOptions`, `VisitCallbacks` |
| Texts and icons             | `trans`, `setTranslations`, `DEFAULT_TRANSLATIONS`, `resolveIcon`, `setIconResolver`                                                          | all                                                                                                                                                                                                          | `TranslationKey`, `TranslationOverrideKey`, `TranslationOverrides`, `TranslationParams`, `TranslationValue`, `IconContext`, `IconResolverFn`                           |

The hours and frequency helpers are described with the hours editor in
[Notification hours](../people/notification-hours.md). `claimActionErrors`
is for a custom list that shows `actionError` itself: call it while the
list is on screen (in an effect, returning the release it gives you).
While any claim is held, a failed action raises no toast, because the
banner already says the same thing.

The client returned by `getNotificationsClient()` holds the stores, each
with its part (`client.inbox` with `inbox()`, and so on). Code that reads
`client.inbox` or `client.preferences` outside the components lists the
part itself: `allParts()` leaves both out.

| Member            | Description                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------- |
| `inbox`           | The inbox (`InboxApi`): `view(name)`, `releaseView(name)`, `onArrival`, `onReceive`, `serverNow()` and the actions of `useNotifications`. |
| `toast`           | The toast store, with `configure`, `clear` and `destroy`.                                           |
| `preferences`     | The preferences store (see [usePreferences](../people/preferences-screen.md#build-a-preferences-screen-with-usepreferences)).      |
| `push`            | The web push store (see [usePush](../delivery/push-devices.md#build-your-own-control-with-usepush)).               |
| `configure(opts)` | Changes options without creating the client again.                                                  |
| `destroy()`       | Stops the client. See [Views and their lifetime](./arrivals.md#views-and-their-lifetime).                        |

Outside React and Vue, run an item's action with
`runItemAction(client.inbox, item, index, client.bindings)`. Call it
synchronously in the click handler.

### Write your own Inertia bindings

`createInertiaBindings(router, http)` connects the core to Inertia's router
and http client; `./react` and `./vue` call it for you. Bindings of your
own (an `InertiaBindings` other than `createInertiaBindings()`'s) have
these members:

| Member                                             | Description                                                                                                                                                                       |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `onFlash(listener)`                                | The page's flash.                                                                                                                                                                 |
| `onPage(listener)`                                 | The page props after every navigation (the first one included) and every successful visit, partial reloads included.                                                            |
| `onHttpResponse(listener)`                         | Every response through Inertia's http client, errors included.                                                                                                                    |
| `onHttpException(listener)`                        | A visit got an answer Inertia would show in its error dialog. Return `false` to cancel the default.                                                                              |
| `onRequestFailure(listener)`                       | A request through Inertia's http client failed (never the inbox's own `request()` calls). `claimRequestFailure()` works with `createInertiaBindings()` only: it reports in the next task, without the claimed failures.                                                                                        |
| `visit(url, opts)`                                 | An Inertia visit.                                                                                                                                                                 |
| `request(method, url, data, headers, { signal })`  | The inbox's own requests, with `'get'`, `'post'` and `'delete'`. `unmuteGroup()` sends `'delete'` with a JSON body (`{ group }`), so send `data` for `'delete'` as for `'post'`. `signal` aborts the request (the inbox's timeout); bindings that cannot abort may ignore it. |
| `setUrl(url, { replace })` (optional)              | Changes the address bar for the list page without a request. Without it, the list uses `history.replaceState`.                                                                    |

When `setUrl` returns a promise, settle it only once the address is written
or the visit dropped (pass Inertia's `onFinish`). An `async setUrl` that
only calls `router.push` settles before Inertia writes the history entry,
and the list goes back to the old tab for a moment.

## Example: a bell with shadcn/ui

This example and the next one are for React. `useHoldArrivalToasts` is a hook
you add to your app: copy it from
[Hold arrival toasts while your panel is open](./arrivals.md#hold-arrival-toasts-while-your-panel-is-open).

```tsx
import { useState } from 'react'
import { Bell } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useNotifications } from 'adonis-inertia-notifications/react'
import { useHoldArrivalToasts } from '@/hooks/use_hold_arrival_toasts'

export function NotificationBell() {
  const { counts, items, loaded, nextCursor, load, loadMore, markAllSeen, read, runAction } =
    useNotifications()
  const [open, setOpen] = useState(false)
  // The hook of "Hold arrival toasts while your panel is open".
  useHoldArrivalToasts(open)

  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) return
    if (!loaded) void load()
    if (counts.unseen > 0) void markAllSeen()
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative">
          <Bell className="size-5" />
          {counts.unread > 0 && (
            <span className="absolute -top-1 -right-1 rounded-full bg-red-500 px-1 text-xs text-white">
              {counts.unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 space-y-2">
        {items.map((item) => (
          <div
            key={item.id}
            className={item.readAt ? 'opacity-60' : ''}
            onClick={() => read(item.id)}
          >
            <p className="font-medium">{item.title}</p>
            {item.body && <p className="text-sm text-muted-foreground">{item.body}</p>}
            {item.actions.map((a) => (
              <Button
                key={a.label}
                size="sm"
                variant="link"
                onClick={(e) => {
                  // Keep the row's own click (mark as read) out of it.
                  e.stopPropagation()
                  runAction(a)
                }}
              >
                {a.label}
              </Button>
            ))}
          </div>
        ))}
        {nextCursor && (
          <Button variant="ghost" onClick={() => loadMore()}>
            Load more
          </Button>
        )}
      </PopoverContent>
    </Popover>
  )
}
```

This uses shadcn/ui on Radix. With shadcn/ui on Base UI, the trigger takes
a `render` prop instead of `asChild`:
`<PopoverTrigger render={<Button variant="ghost" size="icon" className="relative" />}>`.

## Example: showing toasts with sonner

```tsx
import { useEffect, useRef } from 'react'
import { toast as sonner } from 'sonner'
import { useToasts } from 'adonis-inertia-notifications/react'

// Sonner has no `default`, `loading` keeps its own spinner, and custom types
// (`'deployment'`) are unknown to it: those use the plain `sonner.message`.
const SONNER_TYPES = ['info', 'success', 'warning', 'error', 'loading'] as const
const show = (type: string) =>
  (SONNER_TYPES as readonly string[]).includes(type)
    ? sonner[type as (typeof SONNER_TYPES)[number]]
    : sonner.message

export function SonnerBridge() {
  const { toasts, dismiss, pause, runAction } = useToasts()
  const shown = useRef(new Set<string>())
  useEffect(() => {
    for (const t of toasts) {
      // Skip toasts on their way out, and each toast after its first time.
      if (t.state !== 'visible' || shown.current.has(t.id)) continue
      shown.current.add(t.id)
      // Sonner times it now; ours stays (paused) until Sonner closes it, so
      // its actions still run through the store (URL rule, keepOpen).
      pause(t.id, 'sonner')
      const close = () => dismiss(t.id)
      const action = t.actions[0]
      show(t.type)(t.title, {
        id: t.id,
        description: t.description ?? undefined,
        duration: t.duration ?? Infinity, // null: stays until dismissed
        action: action && { label: action.label, onClick: () => runAction(t.id, 0) },
        onDismiss: close,
        onAutoClose: close,
      })
    }
  }, [toasts, dismiss, pause, runAction])
  return null
}
```

Render `<SonnerBridge />` next to sonner's `<Toaster />`.

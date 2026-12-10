// every prop of a React component has its twin in the
// Vue component (checked by `pnpm typecheck`). Same-named props are the
// rule; this table names every other pair, and nothing else may differ:
// a render prop `renderX` is the slot `x`, `children` the default slot, a
// callback renamed by `v-model` (`onOpenChange` → `onUpdate:open`) its Vue
// handler. A new prop on one side only fails here until it is added to the
// other side, or to this table with the reason.
//
// React's side leaves out the root element's attributes, handlers and `ref`,
// which every component takes as Vue's take fallthrough attributes; a prop
// of that name and another type (`onChange`, `onSelect`, `itemRef`) is its own.
//
// Vue's side is the component's declared props (its runtime `props` and the
// `on*` handlers of its `emits`; `tests/types/vue_props.ts` ties them to the
// exported interface) and the slots of its `SlotsType`.
import type { HTMLAttributes, Ref } from 'react'
import type { AllowedComponentProps, VNodeProps } from 'vue'

import type * as R from 'adonis-inertia-notifications/react'
import type * as V from 'adonis-inertia-notifications/vue'

/** The props a Vue component declares, events' `on*` included, without Vue's own. */
type Declared<C> = C extends abstract new (...args: never) => { $props: infer P }
  ? Omit<P, keyof VNodeProps | keyof AllowedComponentProps | `onVnode${string}`>
  : never

/** The names of a Vue component's slots (none without a `SlotsType`: an index signature). */
type SlotNames<C> = C extends abstract new (...args: never) => { $slots: infer S }
  ? string extends keyof S
    ? never
    : keyof S
  : never

/** What a React component hands to its root element. */
type Inherited = Omit<HTMLAttributes<Element>, 'children' | 'dangerouslySetInnerHTML'> & {
  ref?: Ref<Element>
}

/** The names of a React component's own props. */
type Own<P> = {
  [K in keyof P]-?: K extends keyof Inherited ? (P[K] extends Inherited[K] ? never : K) : K
}[keyof P]

interface Twin {
  /** React render prop (or `children`) → the Vue slot. */
  slots: Record<string, string>
  /** React prop → the Vue prop of another name (a `v-model` handler). */
  renamed: Record<string, string>
  /** Vue props with no React twin, each with its reason. */
  vueOnly: string
}

type Equal<A, B, Label extends string> = [A] extends [B]
  ? [B] extends [A]
    ? true
    : { [K in Label]: { missing: Exclude<B, A> } }
  : { [K in Label]: { unexpected: Exclude<A, B> } }

type Values<T> = T[keyof T]

/**
 * `true` when the React props `P` and the Vue component `C` differ exactly
 * as `M` says; else the names that differ.
 */
type Twins<P, C, M extends Twin> = [
  Equal<
    Exclude<Own<P>, keyof Declared<C>>,
    keyof M['slots'] | keyof M['renamed'],
    'reactOnly (add the Vue twin, or a line in the table)'
  >,
  Equal<
    Exclude<keyof Declared<C>, Own<P>>,
    Values<M['renamed']> | M['vueOnly'],
    'vueOnly (add the React twin, or a line in the table)'
  >,
  Equal<SlotNames<C>, Values<M['slots']>, 'slots (each render prop is one slot)'>,
] extends [true, true, true]
  ? true
  : [
      Equal<Exclude<Own<P>, keyof Declared<C>>, keyof M['slots'] | keyof M['renamed'], 'reactOnly'>,
      Equal<Exclude<keyof Declared<C>, Own<P>>, Values<M['renamed']> | M['vueOnly'], 'vueOnly'>,
      Equal<SlotNames<C>, Values<M['slots']>, 'slots'>,
    ]

const tied = <T extends true>(value: T) => value

/** Nothing but same-named props. */
type Plain = { slots: {}; renamed: {}; vueOnly: never }

export const vueReactProps = [
  tied<
    Twins<
      R.ToasterProps,
      typeof V.Toaster,
      { slots: { renderToast: 'toast'; renderIcon: 'icon' }; renamed: {}; vueOnly: never }
    >
  >(true),
  tied<
    Twins<
      R.TooltipProps,
      typeof V.Tooltip,
      { slots: { children: 'default' }; renamed: {}; vueOnly: never }
    >
  >(true),
  tied<Twins<R.NotificationItemProps, typeof V.NotificationItem, Plain>>(true),
  tied<
    Twins<
      R.ItemGroupProps,
      typeof V.ItemGroup,
      {
        slots: { renderItem: 'item' }
        renamed: {}
        // `@select.once` on the group: `select` is a prop there (handed to
        // each item only when someone listens), so Vue names its `.once` form.
        vueOnly: 'onSelectOnce'
      }
    >
  >(true),
  tied<
    Twins<
      R.InboxHeaderProps,
      typeof V.InboxHeader,
      { slots: { renderTab: 'tab'; renderHeader: 'header' }; renamed: {}; vueOnly: never }
    >
  >(true),
  tied<
    Twins<
      R.SelectionBarProps,
      typeof V.SelectionBar,
      { slots: {}; renamed: { onChange: 'onUpdate:selected' }; vueOnly: never }
    >
  >(true),
  tied<
    Twins<
      R.NotificationCenterProps,
      typeof V.NotificationCenter,
      {
        slots: {
          renderTrigger: 'trigger'
          renderBadge: 'badge'
          renderHeader: 'header'
          renderTab: 'tab'
          renderFooter: 'footer'
          renderItem: 'item'
          renderEmpty: 'empty'
          renderLoading: 'loading'
          renderError: 'error'
        }
        renamed: { onOpenChange: 'onUpdate:open' }
        vueOnly: never
      }
    >
  >(true),
  tied<
    Twins<
      R.NotificationListProps,
      typeof V.NotificationList,
      {
        slots: {
          renderHeader: 'header'
          renderTab: 'tab'
          renderItem: 'item'
          renderEmpty: 'empty'
          renderLoading: 'loading'
          renderError: 'error'
        }
        renamed: {}
        vueOnly: never
      }
    >
  >(true),
  tied<
    Twins<
      R.NotificationPreferencesProps,
      typeof V.NotificationPreferences,
      {
        slots: {
          renderCategory: 'category'
          renderGroup: 'group'
          renderChannel: 'channel'
          renderEmpty: 'empty'
        }
        renamed: {}
        vueOnly: never
      }
    >
  >(true),
  tied<Twins<R.PushDevicesProps, typeof V.PushDevices, Plain>>(true),
  tied<Twins<R.NotificationHoursEditorProps, typeof V.NotificationHoursEditor, Plain>>(true),
  tied<
    Twins<
      R.NotificationsProviderProps,
      typeof V.NotificationsProvider,
      { slots: { children: 'default' }; renamed: {}; vueOnly: never }
    >
  >(true),
]

/** The same keys in both entries' type of that name. */
type SameKeys<A, B, Name extends string> = Equal<keyof A, keyof B, Name>

/**
 * The other shapes an app fills or reads, by name in both entries: texts,
 * classes, options, the payloads of render props and slots, the
 * composables' state. A key in one layer only fails.
 */
export const vueReactShapes = [
  tied<SameKeys<R.ToasterLabels, V.ToasterLabels, 'ToasterLabels'>>(true),
  tied<SameKeys<R.ToastClasses, V.ToastClasses, 'ToastClasses'>>(true),
  tied<SameKeys<R.ToastComponentProps, V.ToastComponentProps, 'ToastComponentProps'>>(true),
  tied<SameKeys<R.InboxItemLabels, V.InboxItemLabels, 'InboxItemLabels'>>(true),
  tied<SameKeys<R.InboxClasses, V.InboxClasses, 'InboxClasses'>>(true),
  tied<SameKeys<R.InboxHeaderClasses, V.InboxHeaderClasses, 'InboxHeaderClasses'>>(true),
  tied<SameKeys<R.InboxHeaderLabels, V.InboxHeaderLabels, 'InboxHeaderLabels'>>(true),
  tied<SameKeys<R.InboxHeaderRenderProps, V.InboxHeaderRenderProps, 'InboxHeaderRenderProps'>>(
    true
  ),
  tied<SameKeys<R.InboxTabProps, V.InboxTabProps, 'InboxTabProps'>>(true),
  tied<SameKeys<R.SelectionBarLabels, V.SelectionBarLabels, 'SelectionBarLabels'>>(true),
  tied<SameKeys<R.Selection, V.Selection, 'Selection'>>(true),
  tied<
    SameKeys<
      R.NotificationCenterBadgeProps,
      V.NotificationCenterBadgeProps,
      'NotificationCenterBadgeProps'
    >
  >(true),
  tied<
    SameKeys<
      R.NotificationCenterEmptyProps,
      V.NotificationCenterEmptyProps,
      'NotificationCenterEmptyProps'
    >
  >(true),
  tied<
    SameKeys<
      R.NotificationCenterErrorProps,
      V.NotificationCenterErrorProps,
      'NotificationCenterErrorProps'
    >
  >(true),
  tied<
    SameKeys<
      R.NotificationCenterFooterProps,
      V.NotificationCenterFooterProps,
      'NotificationCenterFooterProps'
    >
  >(true),
  tied<
    SameKeys<
      R.NotificationCenterHeaderProps,
      V.NotificationCenterHeaderProps,
      'NotificationCenterHeaderProps'
    >
  >(true),
  tied<
    SameKeys<
      R.NotificationCenterTriggerProps,
      V.NotificationCenterTriggerProps,
      'NotificationCenterTriggerProps'
    >
  >(true),
  tied<
    SameKeys<R.NotificationCenterLabels, V.NotificationCenterLabels, 'NotificationCenterLabels'>
  >(true),
  tied<
    SameKeys<R.NotificationCenterClasses, V.NotificationCenterClasses, 'NotificationCenterClasses'>
  >(true),
  tied<
    SameKeys<
      R.NotificationListEmptyProps,
      V.NotificationListEmptyProps,
      'NotificationListEmptyProps'
    >
  >(true),
  tied<
    SameKeys<
      R.NotificationListErrorProps,
      V.NotificationListErrorProps,
      'NotificationListErrorProps'
    >
  >(true),
  tied<SameKeys<R.NotificationListLabels, V.NotificationListLabels, 'NotificationListLabels'>>(
    true
  ),
  tied<SameKeys<R.NotificationListClasses, V.NotificationListClasses, 'NotificationListClasses'>>(
    true
  ),
  tied<
    SameKeys<R.NotificationHoursClasses, V.NotificationHoursClasses, 'NotificationHoursClasses'>
  >(true),
  tied<SameKeys<R.NotificationHoursLabels, V.NotificationHoursLabels, 'NotificationHoursLabels'>>(
    true
  ),
  tied<SameKeys<R.PreferencesClasses, V.PreferencesClasses, 'PreferencesClasses'>>(true),
  tied<SameKeys<R.PreferencesLabels, V.PreferencesLabels, 'PreferencesLabels'>>(true),
  tied<SameKeys<R.PushLabels, V.PushLabels, 'PushLabels'>>(true),
  tied<SameKeys<R.UseNotificationsOptions, V.UseNotificationsOptions, 'UseNotificationsOptions'>>(
    true
  ),
  tied<SameKeys<R.UsePreferencesOptions, V.UsePreferencesOptions, 'UsePreferencesOptions'>>(true),
  tied<SameKeys<R.UsePreferences, V.UsePreferences, 'UsePreferences'>>(true),
  tied<SameKeys<R.UsePush, V.UsePush, 'UsePush'>>(true),
  tied<SameKeys<R.ProvidedLabels, V.ProvidedLabels, 'ProvidedLabels'>>(true),
  // React's hook returns the plain `{ labels, locale }`; Vue's, a ref per field.
  tied<SameKeys<R.ProvidedLabels, V.UseNotificationLabels, 'UseNotificationLabels'>>(true),
]

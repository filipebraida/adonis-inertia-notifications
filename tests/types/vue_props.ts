// Review m9 of Task 2: each Vue component declares its props twice, once
// at runtime (`props: {...}`, what Vue checks and what a template sees) and
// once as the exported interface (what the docs show). This file ties them
// (checked by `pnpm typecheck`): the same names, and the same types both
// ways. A component of Stage 8 adds its line here.
import type { AllowedComponentProps, VNodeProps } from 'vue'

import type {
  InboxHeader,
  InboxHeaderProps,
  ItemGroup,
  ItemGroupProps,
  NotificationCenter,
  NotificationCenterProps,
  NotificationHoursEditor,
  NotificationHoursEditorProps,
  NotificationItem,
  NotificationItemProps,
  NotificationList,
  NotificationListProps,
  NotificationPreferences,
  NotificationPreferencesProps,
  PushDevices,
  PushDevicesProps,
  SelectionBar,
  SelectionBarProps,
  Toaster,
  ToasterProps,
  Tooltip,
  TooltipProps,
} from 'adonis-inertia-notifications/vue'

/** The props a component declares, without Vue's own (`key`, `ref`, `class`, the vnode hooks). */
type Declared<C> = C extends abstract new (...args: never) => { $props: infer P }
  ? Omit<P, keyof VNodeProps | keyof AllowedComponentProps | `onVnode${string}`>
  : never

/** The keys a type requires (review m7 of Task 3: optionality is part of the tie). */
type RequiredKeys<T> = { [K in keyof T]-?: object extends Pick<T, K> ? never : K }[keyof T]

/**
 * `true` when A and B have the same keys, the same required keys, and each
 * value type is assignable both ways.
 */
type Same<A, B> = [keyof A] extends [keyof B]
  ? [keyof B] extends [keyof A]
    ? [RequiredKeys<A>] extends [RequiredKeys<B>]
      ? [RequiredKeys<B>] extends [RequiredKeys<A>]
        ? [Required<A>] extends [Required<B>]
          ? [Required<B>] extends [Required<A>]
            ? true
            : 'interface → runtime'
          : 'runtime → interface'
        : { requiredOnlyInInterface: Exclude<RequiredKeys<B>, RequiredKeys<A>> }
      : { requiredOnlyAtRuntime: Exclude<RequiredKeys<A>, RequiredKeys<B>> }
    : { extra: Exclude<keyof B, keyof A> }
  : { missing: Exclude<keyof A, keyof B> }

const tied = <T extends true>(value: T) => value

export const vueProps = [
  tied<Same<Declared<typeof Toaster>, ToasterProps>>(true),
  tied<Same<Declared<typeof Tooltip>, TooltipProps>>(true),
  tied<Same<Declared<typeof NotificationItem>, NotificationItemProps>>(true),
  tied<Same<Declared<typeof ItemGroup>, ItemGroupProps>>(true),
  tied<Same<Declared<typeof InboxHeader>, InboxHeaderProps>>(true),
  tied<Same<Declared<typeof SelectionBar>, SelectionBarProps>>(true),
  tied<Same<Declared<typeof NotificationCenter>, NotificationCenterProps>>(true),
  tied<Same<Declared<typeof NotificationList>, NotificationListProps>>(true),
  tied<Same<Declared<typeof NotificationPreferences>, NotificationPreferencesProps>>(true),
  tied<Same<Declared<typeof PushDevices>, PushDevicesProps>>(true),
  tied<Same<Declared<typeof NotificationHoursEditor>, NotificationHoursEditorProps>>(true),
]

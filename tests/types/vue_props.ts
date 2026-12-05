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
  NotificationItem,
  NotificationItemProps,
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

/** `true` when A and B have the same keys and each value type is assignable both ways. */
type Same<A, B> = [keyof A] extends [keyof B]
  ? [keyof B] extends [keyof A]
    ? [Required<A>] extends [Required<B>]
      ? [Required<B>] extends [Required<A>]
        ? true
        : 'interface → runtime'
      : 'runtime → interface'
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
]

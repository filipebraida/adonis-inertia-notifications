// Adapted from inertiaui/notifications (js/cn.ts, js/tailwind.ts), MIT, © Protone Media B.V.
import { extendTailwindMerge } from 'tailwind-merge'

// Teaches tailwind-merge our own theme tokens, so a part class such as
// rounded-none replaces the built-in rounded-toast or rounded-inbox. Colors need no entry:
// tailwind-merge takes any name after bg-, text- or border- as a color, so
// bg-toast-surface and bg-toast-error already conflict with each other.
export const tailwindMergeConfig = {
  extend: {
    theme: {
      radius: ['toast', 'inbox'],
    },
  },
}

const twMerge = extendTailwindMerge(tailwindMergeConfig)

/** Joins the classes of a part, so a class from the caller replaces a conflicting built-in one. */
export function cn(...classes: Array<string | false | null | undefined>): string {
  return twMerge(classes.filter(Boolean).join(' '))
}

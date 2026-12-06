// Adapted from inertiaui/notifications (js/cn.ts, js/tailwind.ts), MIT, © Protone Media B.V.
import { extendTailwindMerge } from 'tailwind-merge'

// Teaches tailwind-merge our radius tokens, so rounded-none replaces
// rounded-toast. Colors need no entry: any name after bg-, text- or border- is a color.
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

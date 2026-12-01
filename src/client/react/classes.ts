// Adapted from inertiaui/notifications (react/src/classes.ts), MIT, © Protone Media B.V.
//
// Tailwind classes of the styled Toaster. The application's Tailwind scans
// the package's built client directory (`@source`), so every class here
// must stay a complete literal: a name pieced together at runtime would
// never be generated.

/** Class names added to the parts of each toast, merged over the built-in ones. */
export type ToastClasses = Partial<
  Record<
    'toast' | 'icon' | 'title' | 'description' | 'actions' | 'action' | 'dismiss' | 'progress',
    string
  >
>

export const toasterClass = 'notifications-toaster outline-none'

export const listClass = 'notifications-toast-list'

export const toastClass =
  'notifications-toast rounded-toast border-toast-border bg-toast-surface text-toast-foreground focus-visible:ring-toast-ring border shadow-lg focus-visible:ring-2 focus-visible:outline-hidden'

export const bodyClass = 'flex items-start gap-3 p-4'

export const iconClass = 'flex size-5 shrink-0 items-center justify-center'

/** The color of each built-in type. Custom types use the `default` color. */
export const typeClasses: Readonly<Record<string, string>> = {
  default: 'text-toast-default',
  info: 'text-toast-info',
  success: 'text-toast-success',
  warning: 'text-toast-warning',
  error: 'text-toast-error',
  loading: 'text-toast-loading',
}

export const dotClass = 'bg-toast-default size-2 rounded-full'

/** An image in place of the icon, such as the avatar of the person a toast is about. */
export const imageClass = 'size-5 rounded-full object-cover'

export const typeIconClass = 'size-5'

export const spinnerClass = 'size-5 motion-safe:animate-spin'

export const contentClass = 'min-w-0 flex-1'

export const titleClass = 'text-sm font-medium wrap-break-word'

export const countClass =
  'bg-toast-control-hover text-toast-muted-foreground ms-1.5 inline-block rounded-full px-1.5 text-xs font-medium tabular-nums'

export const descriptionClass = 'text-toast-muted-foreground mt-1 text-sm wrap-break-word'

export const actionsClass = 'mt-3 flex flex-wrap gap-2'

/** The first action of a toast, outlined in the action color, which tints it on hover. */
export const primaryActionClass =
  'rounded-toast focus-visible:ring-toast-ring inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium focus-visible:ring-2 focus-visible:outline-hidden aria-disabled:cursor-default aria-disabled:opacity-60 border-toast-action text-toast-action hover:bg-toast-action/10 border'

export const secondaryActionClass =
  'rounded-toast focus-visible:ring-toast-ring inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium focus-visible:ring-2 focus-visible:outline-hidden aria-disabled:cursor-default aria-disabled:opacity-60 border-toast-border hover:bg-toast-control-hover border'

export const actionSpinnerClass = 'size-3.5 motion-safe:animate-spin'

export const dismissClass =
  'rounded-toast text-toast-icon hover:bg-toast-control-hover hover:text-toast-icon-hover focus-visible:ring-toast-ring -m-1 shrink-0 p-1 focus-visible:ring-2 focus-visible:outline-hidden'

export const dismissIconClass = 'size-4'

export const progressClass = 'notifications-toast-progress'

/** The bar of a toast's `progress`, which fills with the type's color. */
export const progressBarClass = 'bg-toast-control-hover mt-2 h-1.5 overflow-hidden rounded-full'

export const progressBarFillClass =
  'h-full rounded-full bg-current transition-[width] duration-300 motion-reduce:transition-none'

export const srOnlyClass = 'sr-only'

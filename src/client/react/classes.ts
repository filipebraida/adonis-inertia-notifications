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

// The notification center: an item, its group and the tooltips of its controls.

/**
 * Class names added to the parts of the notification center's items, merged
 * over the built-in ones. The panel and the list add their own parts.
 */
export type InboxClasses = Partial<
  Record<'item' | 'media' | 'title' | 'body' | 'time' | 'action' | 'result' | 'control', string>
>

/** A list item, focused by the J and K shortcuts. */
export const listItemClass =
  'focus-visible:ring-inbox-ring focus-visible:ring-2 focus-visible:ring-inset focus-visible:outline-hidden'

/** The button that shows the other items of a group, aligned with the text of the item. */
export const groupToggleClass =
  'text-inbox-muted-foreground hover:text-inbox-foreground focus-visible:ring-inbox-ring ms-15 -mt-2 mb-2.5 rounded-md px-1 py-0.5 text-xs font-medium focus-visible:ring-2 focus-visible:outline-hidden'

export const groupListClass = 'divide-inbox-border border-inbox-border ms-12 divide-y border-s'

export const itemClass =
  'group/item hover:bg-inbox-control-hover/60 data-[selected=true]:bg-inbox-control-hover/60 has-[[data-inbox-link]:focus-visible]:ring-inbox-ring relative flex flex-wrap gap-3 px-4 py-3 has-[[data-inbox-link]:focus-visible]:ring-2 has-[[data-inbox-link]:focus-visible]:ring-inset'

/** The start of an item: its avatar or icon, with the unread dot on its top end. */
export const leadingClass = 'relative flex shrink-0 self-start'

/** The start of an item users may select: a label above the item's link, so a click on the avatar selects it. */
export const selectableLeadingClass = 'z-10 cursor-pointer'

/** The unread dot, a badge half over the avatar's top end, cut out of it by a ring. */
export const unreadDotClass =
  'bg-inbox-unread ring-inbox-surface absolute end-0 top-0 size-2.5 rounded-full ring-2 forced-color-adjust-none forced-colors:bg-[Highlight]'

export const mediaClass =
  'bg-inbox-control-hover text-inbox-icon-hover flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full text-sm font-medium'

export const mediaIconClass = 'size-5'

export const mediaImageClass = 'size-full object-cover'

export const itemContentClass = 'min-w-0 flex-1'

export const itemTitleClass =
  'text-inbox-foreground text-sm wrap-break-word group-data-[read=false]/item:font-semibold'

/** The title's link, stretched over the item so a click anywhere opens it. */
export const linkClass = 'after:absolute after:inset-0 focus-visible:outline-hidden'

export const itemBodyClass =
  'text-inbox-muted-foreground mt-0.5 line-clamp-3 text-sm wrap-break-word'

export const itemImageClass = 'border-inbox-border mt-2 max-h-40 rounded-md border object-cover'

export const timeClass = 'text-inbox-muted-foreground mt-1 block text-xs'

export const itemActionsClass = 'relative z-10 mt-2 flex flex-wrap gap-2'

/** The result of an action that ran, such as "Approved", in place of the actions. */
export const itemResultClass =
  'text-inbox-muted-foreground mt-2 flex items-center gap-1.5 text-xs font-medium'

export const resultIconClass = 'size-3.5'

/** The first action of an item, outlined in the accent color. */
export const itemPrimaryActionClass =
  'rounded-md focus-visible:ring-inbox-ring inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium focus-visible:ring-2 focus-visible:outline-hidden aria-disabled:cursor-default aria-disabled:opacity-60 border-inbox-accent text-inbox-accent hover:bg-inbox-accent-subtle border'

export const itemSecondaryActionClass =
  'rounded-md focus-visible:ring-inbox-ring inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium focus-visible:ring-2 focus-visible:outline-hidden aria-disabled:cursor-default aria-disabled:opacity-60 border-inbox-border bg-inbox-surface hover:bg-inbox-control-hover border'

/**
 * The read, archive and delete buttons, shown on hover and focus. theme.css
 * places them (notifications-inbox-controls): over the item's top end on
 * devices that hover, so the text keeps the full width, and below the text
 * on touch screens, where they always show.
 */
export const controlsClass =
  'notifications-inbox-controls border-inbox-border z-10 flex shrink-0 items-center gap-0.5 rounded-md opacity-0 group-focus-within/item:opacity-100 group-hover/item:opacity-100 [@media(hover:none)]:opacity-100'

export const controlClass =
  'text-inbox-icon hover:bg-inbox-control-hover hover:text-inbox-icon-hover focus-visible:ring-inbox-ring rounded-md p-1.5 focus-visible:ring-2 focus-visible:outline-hidden [@media(hover:hover)]:p-1'

export const controlIconClass = 'size-4'

/**
 * The checkbox that selects an item, in place of its avatar: on hover and
 * keyboard focus, and on every item while some are selected (an ancestor
 * with `data-inbox-selecting`).
 */
export const checkboxOverlayClass =
  'bg-inbox-control-hover absolute inset-0 flex items-center justify-center rounded-full opacity-0 group-hover/item:opacity-100 group-data-[selected=true]/item:opacity-100 in-data-inbox-selecting:opacity-100 has-focus-visible:opacity-100 motion-safe:transition-opacity'

export const checkboxClass = 'accent-inbox-accent size-4 cursor-pointer'

/** The element around a control with a tooltip. */
export const tooltipTriggerClass = 'inline-flex'

export const tooltipClass =
  'bg-inbox-tooltip text-inbox-tooltip-foreground pointer-events-none m-0 flex w-max max-w-xs items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium shadow-md'

/**
 * The keyboard shortcut of a control, after the text of its tooltip, in a
 * square. Its line is trimmed to the capital and centered, as the room the
 * font leaves for descenders would otherwise push the letter up.
 */
export const tooltipShortcutClass =
  'inline-block h-4 min-w-4 content-center rounded border border-current/30 px-1 text-center font-sans text-[0.625rem] leading-none opacity-80 [text-box:trim-both_cap_alphabetic]'

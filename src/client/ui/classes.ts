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

/** A label on its own line (a device's name, a day's name, the hours' title). */
export const blockClass = 'block'

// The notification center: an item, its group and the tooltips of its controls.

/**
 * Class names added to the parts of the notification center's items, merged
 * over the built-in ones. The panel and the list add their own parts.
 */
export type InboxClasses = Partial<
  Record<
    'item' | 'media' | 'title' | 'body' | 'actors' | 'time' | 'action' | 'result' | 'control',
    string
  >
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

/** "Snoozed until …", in place of the relative time of a snoozed item. */
export const snoozedUntilClass = 'text-inbox-muted-foreground mt-1 flex items-center gap-1 text-xs'

/** The note below an item whose thread the user muted. */
export const mutedClass = 'text-inbox-muted-foreground mt-1 flex items-center gap-1 text-xs'

/** The icon of the snoozed and muted notes. */
export const noteIconClass = 'size-3.5 shrink-0'

/** The time a snooze option ends at, after its name. */
export const snoozeTimeClass = 'text-inbox-muted-foreground font-normal'

/** The actors of an item that later ones collapsed into: their stacked avatars, and "Sophie and 3 others". */
export const itemActorsClass =
  'text-inbox-muted-foreground mt-1.5 flex items-center gap-1.5 text-xs'

export const actorStackClass = 'isolate flex'

/** An avatar of the stack, which overlaps the next one (on the inline end), so the newest actor shows on top. */
export const stackedAvatarClass =
  'bg-inbox-control-hover text-inbox-icon-hover ring-inbox-surface relative flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-full text-[0.625rem] font-medium ring-2 not-first:-ms-0.5'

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
 * The read, snooze, mute, archive and delete buttons, shown on hover and focus. theme.css
 * places them (notifications-inbox-controls): over the item's top end on
 * devices that hover, so the text keeps the full width, and below the text
 * on touch screens, where they always show.
 */
export const controlsClass =
  'notifications-inbox-controls border-inbox-border z-10 flex shrink-0 items-center gap-0.5 rounded-md opacity-0 group-focus-within/item:opacity-100 group-hover/item:opacity-100 [@media(hover:none)]:opacity-100'

export const controlClass =
  'text-inbox-icon hover:bg-inbox-control-hover hover:text-inbox-icon-hover focus-visible:ring-inbox-ring rounded-md p-1.5 focus-visible:ring-2 focus-visible:outline-hidden aria-busy:cursor-progress aria-busy:opacity-60 [@media(hover:hover)]:p-1'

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

// The header of the notification center (title, bulk actions, the more
// actions menu, tabs and category chips) and the selection bar.

/**
 * Class names added to the parts of the header and the selection bar,
 * merged over the built-in ones.
 */
export type InboxHeaderClasses = Partial<
  Record<'header' | 'tab' | 'category' | 'menu' | 'control' | 'selection', string>
>

/** It takes focus when Resume leaves with nothing else to go to, without a ring. */
export const headerClass = 'flex shrink-0 flex-col outline-hidden'

export const panelHeaderClass = 'flex items-center justify-between gap-3 px-4 pt-3 pb-1'

/**
 * The top row of a list page, which has the page's heading instead of a
 * title: the tabs, then the bulk actions, which wrap above the tabs on a
 * narrow screen.
 */
export const listToolbarClass =
  'border-inbox-border flex flex-wrap-reverse items-stretch border-b pe-4'

/** The tabs of a list page, whose border lies over the row's, so the selected tab's line sits on it as in the panel. */
export const listTabListClass =
  'notifications-inbox-fade border-inbox-border -mb-px flex min-w-0 flex-auto gap-1 overflow-x-auto border-b ps-2.5 pe-8 [scrollbar-width:none]'

export const listActionsClass = '-me-1.5 flex shrink-0 items-center gap-1 py-2 ps-2.5'

export const panelTitleClass = 'text-inbox-foreground text-base font-semibold'

/** The buttons in the header, whose text lines up with the panel's padding. */
export const panelActionsClass = '-me-1.5 flex items-center gap-1'

export const textButtonClass =
  'text-inbox-muted-foreground hover:text-inbox-foreground focus-visible:ring-inbox-ring rounded-md px-1.5 py-1 text-xs font-medium focus-visible:ring-2 focus-visible:outline-hidden aria-disabled:pointer-events-none aria-disabled:opacity-50'

/** The menu of the header's "More actions" button, with "Archive all". */
export const menuClass =
  'border-inbox-border bg-inbox-surface text-inbox-foreground rounded-inbox m-0 w-max min-w-48 border p-1 shadow-lg'

export const menuItemClass =
  'hover:bg-inbox-control-hover focus-visible:bg-inbox-control-hover flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm outline-hidden aria-disabled:pointer-events-none aria-disabled:opacity-50'

export const menuIconClass = 'text-inbox-icon size-4 shrink-0'

export const menuButtonIconClass = 'size-4'

export const tabListClass =
  'notifications-inbox-fade border-inbox-border flex shrink-0 gap-1 overflow-x-auto border-b ps-2.5 pe-8 [scrollbar-width:none]'

/** A tab: a button of the panel's tab list (`aria-selected`) or a link of a list page (`aria-current`). */
export const tabClass =
  'text-inbox-muted-foreground hover:text-inbox-foreground focus-visible:ring-inbox-ring aria-selected:border-inbox-accent aria-selected:text-inbox-accent aria-[current=page]:border-inbox-accent aria-[current=page]:text-inbox-accent -mb-px inline-flex shrink-0 items-center gap-1.5 rounded-t-md border-b-2 border-transparent px-1.5 py-2 text-sm font-medium focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset'

export const tabCountClass =
  'bg-inbox-accent-subtle text-inbox-accent rounded-full px-1.5 text-xs/5 tabular-nums'

export const categoryListClass =
  'notifications-inbox-fade border-inbox-border flex shrink-0 gap-1.5 overflow-x-auto border-b ps-4 pe-8 py-2 [scrollbar-width:none]'

/** A category chip: a toggle in the panel (`aria-pressed`) or a link of a list page (`aria-current`). */
export const categoryClass =
  'border-inbox-border text-inbox-muted-foreground hover:bg-inbox-control-hover hover:text-inbox-foreground focus-visible:ring-inbox-ring aria-pressed:border-inbox-accent aria-pressed:bg-inbox-accent-subtle aria-pressed:text-inbox-accent aria-[current=page]:border-inbox-accent aria-[current=page]:bg-inbox-accent-subtle aria-[current=page]:text-inbox-accent inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium focus-visible:ring-2 focus-visible:outline-hidden'

export const categoryCountClass = 'text-inbox-accent tabular-nums'

/** The bar below the list while items are selected. */
export const selectionBarClass =
  'border-inbox-border flex shrink-0 items-center justify-between gap-3 border-t px-4 py-1.5'

export const selectAllClass = 'text-inbox-foreground flex items-center gap-2 text-sm font-medium'

export const selectAllCheckboxClass = 'accent-inbox-accent size-4 cursor-pointer'

/** The snooze times of the selection bar, below it. */
export const selectionSnoozeOptionsClass = 'flex shrink-0 flex-wrap gap-2 px-4 pt-1 pb-2'

// The notification center: the bell, the panel and the list inside it.

/**
 * Class names added to the parts of the notification center, merged over
 * the built-in ones: the bell and its badge, the panel, the list, the
 * footer link, plus the parts of its items, header and selection bar.
 */
export type NotificationCenterClasses = InboxClasses &
  InboxHeaderClasses &
  Partial<Record<'bell' | 'badge' | 'panel' | 'list' | 'footer', string>>

/** The center's root: the bell's box (the panel renders elsewhere). */
export const centerClass = 'inline-flex'

export const bellClass =
  'rounded-inbox text-inbox-icon hover:bg-inbox-control-hover hover:text-inbox-icon-hover focus-visible:ring-inbox-ring aria-expanded:bg-inbox-control-hover aria-expanded:text-inbox-icon-hover aria-disabled:cursor-default aria-disabled:opacity-60 relative inline-flex size-9 items-center justify-center focus-visible:ring-2 focus-visible:outline-hidden'

export const bellIconClass = 'size-5'

/** The count on the bell, half over its top end. */
export const badgeClass =
  'bg-inbox-badge text-inbox-badge-foreground absolute -end-0.5 -top-0.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1 text-[0.6875rem] leading-none font-semibold tabular-nums'

/** The bell's dot (`badge="dot"`). */
export const badgeDotClass =
  'bg-inbox-badge absolute end-1.5 top-1.5 size-2 rounded-full forced-color-adjust-none forced-colors:bg-[Highlight]'

/**
 * theme.css shows the panel (`display: none` until it is open) and sets its
 * border width and corners, which change when it is a sheet on narrow
 * screens: no display utility here.
 */
export const panelClass =
  'notifications-inbox-panel border-inbox-border bg-inbox-surface text-inbox-foreground shadow-xl focus-visible:outline-hidden'

/** Everything inside the panel; theme.css caps its height at --inbox-max-height. */
export const panelBodyClass = 'notifications-inbox-panel-body flex min-h-0 flex-1 flex-col'

/** The element that scrolls, rather than the panel. */
export const scrollerClass = 'min-h-0 flex-1 overflow-y-auto overscroll-contain'

/** Keeps the button of the held notifications at the top of the scrolled list, without taking room in it. */
export const newPillRowClass = 'sticky top-0 z-20 flex h-0 justify-center'

export const newPillClass =
  'border-inbox-accent bg-inbox-surface text-inbox-accent focus-visible:ring-inbox-ring mt-2 h-fit rounded-full border px-3 py-1 text-xs font-medium shadow-md focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden'

export const inboxListClass = 'divide-inbox-border divide-y'

/** The spinner, the empty text and the error, centered in the list. */
export const stateClass =
  'text-inbox-muted-foreground flex flex-col items-center gap-3 px-6 py-12 text-center text-sm'

export const stateIconClass = 'text-inbox-icon size-8'

/** The list's spinner while it loads: the state's icon, turning. */
export const stateSpinnerClass = 'text-inbox-icon size-8 motion-safe:animate-spin'

export const loadingMoreClass = 'text-inbox-muted-foreground flex justify-center py-3'

/** The message of a failed action, above the list, with its dismiss button. */
export const actionErrorClass =
  'border-inbox-border text-inbox-foreground flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2 text-sm'

export const footerClass =
  'border-inbox-border text-inbox-accent hover:bg-inbox-control-hover focus-visible:ring-inbox-ring block border-t px-4 py-2.5 text-center text-sm font-medium focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset'

// The list page.

/**
 * Class names added to the parts of the list page, merged over the built-in
 * ones: the page itself, its lists, the day groups and their headings, plus
 * the parts of its items, header and selection bar.
 */
export type NotificationListClasses = InboxClasses &
  InboxHeaderClasses &
  Partial<Record<'page' | 'list' | 'day' | 'dayHeading', string>>

/** The page's root: it takes focus when the focused item leaves, without a ring. */
export const pageClass = 'flex flex-col outline-hidden'

/** A day's heading (Today, Yesterday, the date), which stays at the top while its items scroll. */
export const dayHeadingClass =
  'bg-inbox-surface text-inbox-muted-foreground border-inbox-border sticky top-[var(--inbox-sticky-top,0px)] z-10 border-b px-4 pt-4 pb-1.5 text-xs font-semibold tracking-wide uppercase'

/** The selection bar of the list page, which stays at the bottom of the window while the page scrolls. */
export const listSelectionClass =
  'bg-inbox-surface sticky bottom-[var(--inbox-sticky-bottom,0px)] z-20'

/**
 * The row of the "N new" button on the list page, below the app's own
 * sticky header (`--inbox-sticky-top`). The sticky parts of the page read
 * `--inbox-sticky-top` and `--inbox-sticky-bottom` (0 by default): set them
 * to the height of the app's sticky header and footer.
 */
export const pagePillRowClass =
  'sticky top-[var(--inbox-sticky-top,0px)] z-20 flex h-0 justify-center'

// The pause: its group in the header's "More actions" menu and the line
// shown while paused.

/** The name of the pause times, above them in the menu. */
export const menuLabelClass =
  'text-inbox-muted-foreground flex items-center gap-2 px-2 pt-1.5 pb-1 text-xs font-medium'

/** A pause time in the menu, indented under its name. */
export const menuPresetClass =
  'hover:bg-inbox-control-hover focus-visible:bg-inbox-control-hover flex w-full items-center gap-2 rounded-md px-2 py-1.5 ps-8 text-start text-sm outline-hidden aria-disabled:pointer-events-none aria-disabled:opacity-50'

export const menuSeparatorClass = 'bg-inbox-border -mx-1 my-1 h-px'

/** When a pause time ends, at the end of its item. */
export const pauseTimeClass = 'text-inbox-muted-foreground ms-auto ps-6 tabular-nums'

/** "Notifications paused until …", with its Resume button. */
export const pausedClass =
  'bg-inbox-control-hover text-inbox-foreground mx-4 mt-1 mb-2 flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-xs'

export const pausedIconClass = 'text-inbox-icon size-4 shrink-0'

/** The text of the paused line, which takes the room left of Resume. */
export const pausedTextClass = 'min-w-0 flex-1'

export const resumeClass =
  'text-inbox-foreground hover:bg-inbox-surface focus-visible:ring-inbox-ring -my-1 -me-1.5 shrink-0 rounded-md px-2 py-1 font-semibold focus-visible:ring-2 focus-visible:outline-hidden'

// The preferences table.

/**
 * Class names added to the parts of `NotificationPreferences`, merged over
 * the built-in ones.
 */
export type PreferencesClasses = Partial<
  Record<
    | 'preferences'
    | 'table'
    | 'head'
    | 'group'
    | 'row'
    | 'label'
    | 'description'
    | 'badge'
    | 'switch'
    | 'error'
    | 'push'
    | 'select'
    | 'hours'
    | 'time',
    string
  >
>

export const preferencesClass = 'text-inbox-foreground'

/** Lets the table scroll sideways on a narrow screen. */
export const preferencesTableScrollClass = 'overflow-x-auto'

export const preferencesTableClass = 'w-full border-collapse text-sm'

export const preferencesHeadClass =
  'text-inbox-muted-foreground px-4 py-2.5 text-start text-xs font-medium'

export const preferencesChannelHeadClass =
  'text-inbox-muted-foreground w-20 px-2 py-2.5 text-center text-xs font-medium sm:w-24'

export const preferencesRowClass = 'border-inbox-border border-t'

/** The heading of a group of categories, across the row. */
export const preferencesGroupClass =
  'bg-inbox-control-hover/50 px-4 pt-4 pb-2 text-start font-normal'

export const preferencesGroupLabelClass = 'text-inbox-foreground block font-semibold'

/** The name of a category (and of the global row), wide enough to read on phones, where the table scrolls sideways. */
export const preferencesCategoryClass = 'min-w-36 px-4 py-3 text-start align-top font-normal'

export const preferencesLabelClass = 'text-inbox-foreground font-medium'

export const preferencesCategoryLabelClass = 'text-inbox-foreground me-2 font-medium'

/** The "Always on" badge of a locked category. */
export const preferencesLockedClass =
  'bg-inbox-control-hover text-inbox-muted-foreground inline-block rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap'

export const preferencesDescriptionClass = 'text-inbox-muted-foreground mt-0.5 block'

export const preferencesCellClass = 'px-2 py-3 text-center align-middle'

/** The message above a table kept after a reload failed, with its retry. */
export const preferencesErrorClass =
  'border-inbox-border text-inbox-foreground flex items-center justify-between gap-3 border-b px-4 py-2 text-sm'

/** A switch; the thumb moves to the end when it is on. */
export const switchClass =
  'group/switch bg-inbox-switch aria-checked:bg-inbox-switch-checked focus-visible:ring-inbox-ring focus-visible:ring-offset-inbox-surface relative inline-flex h-5 w-9 shrink-0 items-center rounded-full focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden aria-disabled:cursor-default aria-disabled:opacity-50 forced-colors:border motion-safe:transition-colors'

export const switchThumbClass =
  'bg-inbox-surface ms-0.5 size-4 rounded-full shadow-sm forced-color-adjust-none group-aria-checked/switch:translate-x-4 forced-colors:bg-[ButtonText] forced-colors:group-aria-checked/switch:bg-[Highlight] motion-safe:transition-transform rtl:group-aria-checked/switch:-translate-x-4'

// The frequency column (Stage 6): a menu per category with a frequency.

/** The heading of the frequency column. */
export const preferencesFrequencyHeadClass =
  'text-inbox-muted-foreground px-2 py-2.5 text-start text-xs font-medium'

export const preferencesFrequencyCellClass = 'px-2 py-3 text-start align-middle'

/**
 * A native menu and a time field: the border is the icon token (3:1 and more
 * on the surface, as a control's edge needs), the ring the focus token.
 */
export const preferencesControlClass =
  'border-inbox-icon bg-inbox-surface text-inbox-foreground focus-visible:ring-inbox-ring focus-visible:ring-offset-inbox-surface rounded-inbox border px-2 py-1 text-sm focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:outline-hidden aria-disabled:cursor-default aria-disabled:opacity-60 aria-invalid:border-2'

/** Why a control does nothing, below it. */
export const preferencesReasonClass = 'text-inbox-muted-foreground mt-1 block text-xs'

/** What the server refused, by its control: in the foreground color, as the reload error. */
export const preferencesFieldErrorClass = 'text-inbox-foreground mt-1 block text-xs font-medium'

// The notification hours editor (Stage 6), below the table.

export const hoursClass =
  'border-inbox-border text-inbox-foreground mt-2 border-t px-4 py-3 text-sm'

/** Its name and description, with the switch at the start. */
export const hoursHeaderClass = 'flex items-start gap-3'

export const hoursTextClass = 'min-w-0'

export const hoursDaysClass = 'mt-3 flex flex-col'

/** A day: its switch and name, then its ranges (below them on a narrow screen). */
export const hoursDayClass =
  'border-inbox-border flex flex-col gap-2 border-t py-2 first:border-t-0 sm:flex-row sm:items-start sm:gap-4'

export const hoursDayNameClass = 'flex min-w-40 items-center gap-2 sm:pt-1'

export const hoursRangesClass = 'flex min-w-0 flex-col gap-2'

export const hoursRangeClass = 'flex flex-wrap items-center gap-2'

/** The end of a range past midnight, or of the whole day. */
export const hoursEndTextClass = 'text-inbox-muted-foreground text-xs'

/** "Notifications wait all day", for a day without hours. */
export const hoursOffClass = 'text-inbox-muted-foreground sm:pt-1'

// Web push on this device, below the preferences table.

/** The push control and the user's other devices. */
export const preferencesPushClass =
  'border-inbox-border text-inbox-foreground mt-2 border-t px-4 py-3 text-sm focus:outline-hidden'

/** Its name and text, with the button at the end (below them on a narrow screen). */
export const preferencesPushHeaderClass =
  'flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'

export const preferencesPushTextClass = 'min-w-0'

/** The text that tells the user what to do (blocked, home screen, insecure, Brave, failed). */
export const preferencesPushHintClass = 'text-inbox-foreground mt-0.5 block'

export const preferencesPushButtonClass = 'shrink-0 self-start sm:self-center'

export const preferencesPushDevicesClass = 'border-inbox-border mt-3 border-t pt-3'

export const preferencesPushDevicesHeadingClass = 'text-inbox-muted-foreground text-xs font-medium'

export const preferencesPushDevicesListClass = 'mt-1'

export const preferencesPushDeviceClass = 'flex items-center justify-between gap-3 py-2'

export const preferencesPushBodyClass = 'min-w-0'

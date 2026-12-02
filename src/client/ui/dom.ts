/**
 * `element.matches()` for selectors a browser may not know, such as `:modal`
 * or `:popover-open` in older engines: an unknown one matches nothing
 * instead of throwing inside an observer or event callback.
 */
export function matchesSafely(element: Element, selector: string): boolean {
  try {
    return element.matches(selector)
  } catch {
    return false
  }
}

/**
 * Whether the browser has the Popover API, which shows the notification
 * center panel, its menus and tooltips in the top layer. Without it, hide or
 * replace the bell (for example with a link to the notifications page).
 */
export const supportsPopover = (): boolean =>
  typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype

/** `element.matches()` that returns false for a selector the browser does not know, such as `:modal`, instead of throwing. */
export function matchesSafely(element: Element, selector: string): boolean {
  try {
    return element.matches(selector)
  } catch {
    return false
  }
}

/**
 * Whether the browser has the Popover API, which the panel, menus and tooltips
 * need. Without it, hide the bell or replace it with a link.
 */
export const supportsPopover = (): boolean =>
  typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype

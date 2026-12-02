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

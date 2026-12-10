// Adapted from inertiaui/notifications (js/inbox.ts badgeText), MIT, © Protone Media B.V.
import { intlFor } from './locale.js'

/** The badge text for a count: the count, or the maximum with a plus, such as "99+". */
export function badgeText(count: number, max: number, locale?: string): string {
  const number = intlFor(locale, (tag) => new Intl.NumberFormat(tag))
  return count > max ? `${number.format(max)}+` : number.format(count)
}

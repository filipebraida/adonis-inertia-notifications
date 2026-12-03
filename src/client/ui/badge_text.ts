// Adapted from inertiaui/notifications (js/inbox.ts badgeText), MIT, © Protone Media B.V.

/**
 * The badge text for a count: the count, or the maximum with a plus, such
 * as "99+". On its own (no DOM, no package) so the core's browser alerts
 * share it with the bell without pulling the UI layer in.
 */
export function badgeText(count: number, max: number, locale?: string): string {
  const number = new Intl.NumberFormat(locale)
  return count > max ? `${number.format(max)}+` : number.format(count)
}

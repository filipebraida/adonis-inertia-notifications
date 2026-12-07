// Adapted from inertiaui/notifications (js/inbox.ts badgeText), MIT, © Protone Media B.V.

/** The badge text for a count: the count, or the maximum with a plus, such as "99+". */
export function badgeText(count: number, max: number, locale?: string): string {
  let number: Intl.NumberFormat
  try {
    number = new Intl.NumberFormat(locale)
  } catch {
    // A locale `Intl` rejects (`pt_BR`): the default one.
    number = new Intl.NumberFormat()
  }
  return count > max ? `${number.format(max)}+` : number.format(count)
}

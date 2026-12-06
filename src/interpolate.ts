/**
 * Replaces `{name}` with the matching value. Only own keys count, so
 * placeholders without a value stay intact. Import-free: the testing entry
 * uses it and must reach no AdonisJS module.
 */
export function interpolate(text: string, values: Record<string, unknown>): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : match
  )
}

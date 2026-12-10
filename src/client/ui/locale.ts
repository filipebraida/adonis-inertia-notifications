/**
 * An `Intl` object for a locale. A tag written with underscores (`pt_BR`, as
 * POSIX and some backends write it) is read as `pt-BR`; a tag `Intl` still
 * rejects falls back to the default locale.
 */
export function intlFor<T>(locale: string | undefined, create: (tag: string | undefined) => T): T {
  try {
    return create(locale)
  } catch {}
  if (locale?.includes('_')) {
    try {
      return create(locale.replace(/_/g, '-'))
    } catch {}
  }
  return create(undefined)
}

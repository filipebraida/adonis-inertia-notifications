/**
 * Which list a url asks for, shared by the server (`inbox.page()`) and the
 * browser client (the list page and its header), so both read a stale or
 * hand-edited link the same way and agree on the rows the server rendered.
 * Pure and import-free, so both sides can bundle it.
 */

export type ScopeFilter = 'all' | 'unread' | 'snoozed' | 'archived'

/** What a list shows: a filter, and optionally a configured tab and a category. */
export interface Scope {
  filter: ScopeFilter
  tab: string | null
  category: string | null
}

/**
 * What the app offers: its tab and category keys, and whether the archive
 * and the Snoozed tab exist.
 */
export interface OfferedScopes {
  tabs: readonly string[]
  /** The configured categories; none means any stored category is a valid one. */
  categories: readonly string[]
  archive: boolean
  snooze: boolean
}

/** The longest category the list route accepts (after trimming, as the route does). */
export const MAX_CATEGORY = 255

/** The built-in filters, in the order of their tabs. */
export const INBOX_FILTERS: readonly ScopeFilter[] = ['all', 'unread', 'snoozed', 'archived']

/**
 * The scope a query asks for, as is: a filter that does not exist reads as
 * `all`, an empty tab or category as none.
 */
export function askedScope(query: { filter?: unknown; tab?: unknown; category?: unknown }): Scope {
  // A repeated key is an array on the server: its first value, as
  // `URLSearchParams.get` reads it in the browser.
  const text = (value: unknown) => {
    const first = Array.isArray(value) ? value[0] : value
    return typeof first === 'string' && first !== '' ? first : null
  }
  // Trimmed like the list route trims it; only spaces reads as none.
  const category = text(text(query.category)?.trim())
  const filter = text(query.filter)
  return {
    filter:
      filter !== null && (INBOX_FILTERS as string[]).includes(filter)
        ? (filter as ScopeFilter)
        : 'all',
    tab: text(query.tab),
    // The list route's bound on a category (any stored value is one when none
    // are configured): a longer one would be refused, so it reads as none.
    category: category !== null && category.length <= MAX_CATEGORY ? category : null,
  }
}

/**
 * The scope to show instead when `scope` is not offered (a tab removed from
 * the config, the archive without archiving, the Snoozed tab without
 * snoozing, a category the config dropped): every item, keeping a category
 * that is still valid; a dropped category alone only clears the category.
 * `null` when the scope is fine.
 */
export function scopeFallback(offered: OfferedScopes, scope: Scope): Scope | null {
  const tabGone = scope.tab !== null && !offered.tabs.includes(scope.tab)
  const filterGone =
    (scope.filter === 'archived' && !offered.archive) ||
    (scope.filter === 'snoozed' && !offered.snooze)
  const categoryGone =
    scope.category !== null &&
    offered.categories.length > 0 &&
    !offered.categories.includes(scope.category)
  if (!tabGone && !filterGone && !categoryGone) return null
  return tabGone || filterGone
    ? { filter: 'all', tab: null, category: categoryGone ? null : scope.category }
    : { ...scope, category: null }
}

/** The scope shown for a query: what it asks for, or its fallback. */
export function resolveScope(
  offered: OfferedScopes,
  query: { filter?: unknown; tab?: unknown; category?: unknown }
): Scope {
  const asked = askedScope(query)
  return scopeFallback(offered, asked) ?? asked
}

import type { InboxTabConfig } from '../types.js'

/** What a tab reads of an item: its category and its `.with()` meta. */
export interface TabSubject {
  category: string | null
  data?: { meta?: Record<string, unknown> | null } | null
  meta?: Record<string, unknown> | null
}

function metaOf(subject: TabSubject): Record<string, unknown> {
  return subject.meta ?? subject.data?.meta ?? {}
}

/**
 * Whether an item belongs to a tab, in JS, with the same rules as the SQL
 * `tabCondition` writes: the category is one of the tab's, and each meta
 * value is equal in type and value (`3` is not `'3'`, `1` is not `true`, a
 * missing key never matches). An array or object stored under the key
 * never equals a scalar, as with Postgres containment and SQLite's
 * `json_type` checks. The browser cannot run this (it does not know a tab's
 * meta), so the server sends the result with every item.
 */
export function matchesTab(
  subject: TabSubject,
  tab: Pick<InboxTabConfig, 'category' | 'meta'>
): boolean {
  if (tab.category !== undefined) {
    const categories = Array.isArray(tab.category) ? tab.category : [tab.category]
    if (subject.category === null || !categories.includes(subject.category)) return false
  }
  const meta = metaOf(subject)
  for (const [key, expected] of Object.entries(tab.meta ?? {})) {
    if (!Object.hasOwn(meta, key)) return false
    const actual = meta[key]
    if (typeof actual !== typeof expected || actual !== expected) return false
  }
  return true
}

/** The keys of the configured tabs an item matches, in config order. */
export function matchingTabs(
  subject: TabSubject,
  tabs: Pick<InboxTabConfig, 'key' | 'category' | 'meta'>[]
): string[] {
  return tabs.filter((tab) => matchesTab(subject, tab)).map((tab) => tab.key)
}

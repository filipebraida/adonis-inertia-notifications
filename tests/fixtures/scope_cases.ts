// The urls the server's `inbox.page()` and the browser's `listScope` must
// read the same way (tabs: urgent; categories: billing, security), so the
// rows rendered on the server are the ones the list page keeps.
import type { Scope } from '../../src/inbox_scope.ts'

export interface ScopeCase {
  query: string
  /** Whether the app allows archiving. */
  archive: boolean
  /** Whether the app allows snoozing; left out, it does (the default). */
  snooze?: boolean
  scope: Scope
}

const scope = (filter: Scope['filter'], tab: string | null, category: string | null): Scope => ({
  filter,
  tab,
  category,
})

export const SCOPE_CASES: ScopeCase[] = [
  { query: '', archive: true, scope: scope('all', null, null) },
  { query: 'filter=unread', archive: true, scope: scope('unread', null, null) },
  { query: 'filter=nope', archive: true, scope: scope('all', null, null) },
  { query: 'filter=unread&tab=gone', archive: true, scope: scope('all', null, null) },
  { query: 'filter=archived&tab=x', archive: false, scope: scope('all', null, null) },
  { query: 'filter=archived', archive: false, scope: scope('all', null, null) },
  {
    query: 'filter=archived&category=security',
    archive: true,
    scope: scope('archived', null, 'security'),
  },
  {
    query: 'filter=unread&tab=urgent&category=gone',
    archive: true,
    scope: scope('unread', 'urgent', null),
  },
  { query: 'tab=gone&category=billing', archive: true, scope: scope('all', null, 'billing') },
  {
    query: 'filter=unread&tab=urgent&category=security',
    archive: true,
    scope: scope('unread', 'urgent', 'security'),
  },
  { query: 'tab=&category=', archive: true, scope: scope('all', null, null) },
  // A padded category is trimmed on both sides (and by the list route).
  { query: 'category=%20billing%20', archive: true, scope: scope('all', null, 'billing') },
  { query: 'filter=unread&category=%20%20', archive: true, scope: scope('unread', null, null) },
  // The Snoozed tab exists only while snoozing is allowed (fails if
  // `scopeFallback` stops checking it, or `INBOX_FILTERS` drops it).
  { query: 'filter=snoozed', archive: true, scope: scope('snoozed', null, null) },
  {
    query: 'filter=snoozed&category=billing',
    archive: false,
    scope: scope('snoozed', null, 'billing'),
  },
  { query: 'filter=snoozed', archive: true, snooze: false, scope: scope('all', null, null) },
  {
    query: 'filter=snoozed&category=billing',
    archive: true,
    snooze: false,
    scope: scope('all', null, 'billing'),
  },
  // A repeated key: its first value on both sides.
  {
    query: 'filter=unread&filter=archived&category=billing&category=security',
    archive: true,
    scope: scope('unread', null, 'billing'),
  },
]

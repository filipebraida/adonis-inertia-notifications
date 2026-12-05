// After inertiaui/notifications' testing helpers for announcements
// (docs/notification-center/testing.md), MIT, © Protone Media B.V.
import type { AnnouncementManager } from '../announcements/announcement_manager.js'
import type { AnnouncementRow } from '../announcements/visibility.js'
import type { NotifiableRef } from '../types.js'
import type { ToastAssert } from './toasts.js'

/**
 * The part of the manager the announcement helpers read: any
 * `InboxManager` fits, such as the app's `services/main`. Passed in, not
 * resolved here, so this entry imports no AdonisJS module.
 */
export type AnnouncementAssertManager = {
  config: { announcements: unknown }
  announcements: Pick<AnnouncementManager, 'visibleTo'>
}

/**
 * What an announcement is matched by: a string is its id or its title as
 * published (the untranslated key); a function receives the row as the
 * person sees it (`data.titleValues`, `readAt`...).
 */
export type AnnouncementMatcher = string | ((row: AnnouncementRow) => boolean)

/** `users:1`, or `users:1 in tenant "org-9"`. */
function owner(target: NotifiableRef): string {
  const who = `${target.type}:${target.id}`
  return target.tenantId === null || target.tenantId === undefined || target.tenantId === ''
    ? who
    : `${who} in tenant "${target.tenantId}"`
}

function fail(assert: ToastAssert, message: string): never {
  assert.fail(message)
  throw new Error(message)
}

function describe(matcher: AnnouncementMatcher | undefined): string {
  if (matcher === undefined) return 'an announcement'
  return typeof matcher === 'string'
    ? `an announcement matching "${matcher}"`
    : 'an announcement matching the predicate'
}

function matches(row: AnnouncementRow, matcher: AnnouncementMatcher | undefined): boolean {
  if (matcher === undefined) return true
  if (typeof matcher === 'string') return row.id === matcher || row.data.title === matcher
  return matcher(row) === true
}

/** `<id> "<title key>"` of each row, for a failure message. */
function listed(rows: AnnouncementRow[]): string {
  return rows.map((row) => `${row.id} "${row.data.title}"`).join(', ')
}

const OFF = 'announcements are off (no "announcements" in config/inbox.ts)'

/**
 * Fails unless the target sees an announcement that matches, read by the
 * notification center's own visibility query (its audience, tenant,
 * expiry, switched-off categories and removal); without a matcher,
 * unless it sees any. The failure lists what it sees. Fails while
 * announcements are off.
 *
 *   await assertAnnouncementVisible(assert, inbox, target, 'announcements.maintenance')
 */
export async function assertAnnouncementVisible(
  assert: ToastAssert,
  inbox: AnnouncementAssertManager,
  target: NotifiableRef,
  matcher?: AnnouncementMatcher
): Promise<void> {
  const expected = `Expected ${describe(matcher)} to be visible to ${owner(target)}`
  if (inbox.config.announcements === null) fail(assert, `${expected}, but ${OFF}`)
  const rows = await inbox.announcements.visibleTo(target)
  if (rows.some((row) => matches(row, matcher))) return
  fail(
    assert,
    rows.length === 0
      ? `${expected}, but none is visible`
      : `${expected}, but the visible ones are: ${listed(rows)}`
  )
}

/**
 * Fails if the target sees an announcement that matches (see
 * `assertAnnouncementVisible`), naming it. Fails while announcements are
 * off, as nothing could show then.
 */
export async function assertAnnouncementHidden(
  assert: ToastAssert,
  inbox: AnnouncementAssertManager,
  target: NotifiableRef,
  matcher: AnnouncementMatcher
): Promise<void> {
  const expected = `Expected no ${describe(matcher).slice('an '.length)} to be visible to ${owner(target)}`
  if (inbox.config.announcements === null) fail(assert, `${expected}, but ${OFF}`)
  const rows = await inbox.announcements.visibleTo(target)
  const found = rows.filter((row) => matches(row, matcher))
  if (found.length === 0) return
  fail(assert, `${expected}, but it sees: ${listed(found)}`)
}

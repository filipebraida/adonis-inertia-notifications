/**
 * Compile-only mirror of the documentation's announcements testing example,
 * checked by `pnpm typecheck` (tsconfig.types.json) and kept equal to the
 * documentation block tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import type { Assert } from '@japa/assert'

declare function test(title: string, run: (ctx: { assert: Assert }) => Promise<void>): void
declare const admin: { id: number }
declare const member: { id: number }

// #region readme
import inbox from 'adonis-inertia-notifications/services/main'
import { InboxMessage } from 'adonis-inertia-notifications'
import {
  assertAnnouncementHidden,
  assertAnnouncementVisible,
} from 'adonis-inertia-notifications/testing'

test('the admins of team 1 see the new terms, nobody else does', async ({ assert }) => {
  await inbox.announcements.publish(InboxMessage.make('announcements.terms'), {
    audience: ['role', 'admin'],
    tenantId: 'team-1',
  })
  const adminIn1 = { type: 'users', id: String(admin.id), tenantId: 'team-1' }
  const memberIn1 = { type: 'users', id: String(member.id), tenantId: 'team-1' }

  // Matched by the title as published (the untranslated key) or by the id.
  await assertAnnouncementVisible(assert, inbox, adminIn1, 'announcements.terms')
  await assertAnnouncementHidden(assert, inbox, memberIn1, 'announcements.terms')
  await assertAnnouncementHidden(
    assert,
    inbox,
    { ...adminIn1, tenantId: 'team-2' },
    'announcements.terms'
  )

  // A function gets the row as that person sees it: values and state.
  await assertAnnouncementVisible(assert, inbox, adminIn1, (row) => row.readAt === null)
})
// #endregion

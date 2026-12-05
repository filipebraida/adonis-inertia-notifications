/**
 * Compile-only mirror of the documentation's announcements publishing example,
 * checked by `pnpm typecheck` (tsconfig.types.json) and kept equal to the
 * documentation block tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
declare const team: { id: number }

// #region readme
import inbox from 'adonis-inertia-notifications/services/main'
import { InboxMessage } from 'adonis-inertia-notifications'

const WEEK = 7 * 24 * 60 * 60 * 1000

// Everyone, in every tenant, for a week. Texts are translation keys (or
// plain text), translated in each reader's language when read.
await inbox.announcements.publish(
  InboxMessage.make('announcements.maintenance', { day: 'Sunday' })
    .body('announcements.maintenance_body')
    .url('/status')
    .icon('wrench')
    .category('product'),
  { expiresAt: new Date(Date.now() + WEEK), key: 'maintenance-2027-01' }
)

// The admins of one team. A key is global: put the tenant in it.
const terms = await inbox.announcements.publish(InboxMessage.make('announcements.terms'), {
  audience: ['role', 'admin'],
  tenantId: team.id,
  key: `terms-2027:${team.id}`,
})

// A correction keeps the id and each person's state (read stays read).
// An option left out is kept; null clears it (here: no end any more).
await inbox.announcements.update(terms.id, InboxMessage.make('announcements.terms_fixed'), {
  expiresAt: null,
})

// Gone for everyone, with each person's state; by id or by key.
await inbox.announcements.withdraw('maintenance-2027-01')
// #endregion

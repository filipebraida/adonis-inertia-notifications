/**
 * Compile-only (`pnpm typecheck`, tsconfig.types.json): the announcements
 * options are typed for an app's `config/inbox.ts` without a cast, what
 * they resolve to can be read without one, and the wire types of Stage 7
 * are public from the root entry and `./wire`. It is never executed.
 */
import { defineConfig, errors } from 'adonis-inertia-notifications'
import type {
  AnnouncementMessage,
  InboxAnnouncementSettings,
  InboxAnnouncementsConfig,
  InboxAudience,
  InboxItem,
  ResolvedInboxAnnouncements,
  ResolvedInboxConfig,
} from 'adonis-inertia-notifications'
import type * as wire from 'adonis-inertia-notifications/wire'

declare const User: {
  find(id: string): Promise<{ id: number; role: string; teamIds: string[] } | null>
}

export const config = defineConfig({
  announcements: {
    audiences: {
      admins: async (owner) => {
        const user = await User.find(owner.id)
        return user?.role === 'admin'
      },
      team: async (owner, teamId) => {
        const user = await User.find(owner.id)
        return user?.teamIds.includes(teamId) ?? false
      },
      everyoneInTenant: (owner) => owner.tenantId !== null,
    },
    broadcast: true,
    spread: 500,
  },
  announcementsTable: 'inbox_announcements',
  announcementStatesTable: 'inbox_announcement_states',
})

export const off = defineConfig({ announcements: false })
export const on = defineConfig({ announcements: {} })

export function read(resolved: ResolvedInboxConfig) {
  const announcements: ResolvedInboxAnnouncements | null = resolved.announcements
  const audience: InboxAudience | undefined = announcements?.audiences.admins
  const spread: number | undefined = announcements?.spread
  const broadcast: boolean | undefined = announcements?.broadcast
  const tables: string[] = [resolved.announcementsTable, resolved.announcementStatesTable]
  return { audience, spread, broadcast, tables }
}

export const block: InboxAnnouncementsConfig = { audiences: { staff: () => true } }

export const unknown = new errors.E_INBOX_UNKNOWN_AUDIENCE(['staff'])
export const disabled = new errors.E_INBOX_ANNOUNCEMENTS_OFF()

export const settings: InboxAnnouncementSettings = { channels: [], spread: 1000 }
export const shared: Pick<wire.InboxSharedProp, 'announcements'> = {
  announcements: { channels: ['notifications/announcements'], spread: 1000 },
}
export const message: AnnouncementMessage = {
  event: 'announcement',
  id: '0190a000-0000-7000-8000-000000000001',
  action: 'published',
}
export const item: Pick<InboxItem, 'announcement' | 'expiresAt'> = {
  announcement: true,
  expiresAt: '2027-01-01T00:00:00.000Z',
}
export const counts: wire.InboxCounts = {
  unread: 1,
  unseen: 1,
  at: 0,
  nextExpiry: '2027-01-01T00:00:00.000Z',
}
export const answer: Pick<wire.ItemResponse, 'quiet'> = { quiet: true }

// Task 2: an entry of the center is a notification or an announcement, told apart by `kind`.
export function entryTitle(entry: import('adonis-inertia-notifications').InboxEntry): string {
  return entry.kind === 'announcement' ? entry.row.data.title : entry.row.data.title
}
export async function firstPage(
  inbox: import('adonis-inertia-notifications').InboxManager,
  owner: import('adonis-inertia-notifications').NotifiableRef
): Promise<string[]> {
  const scope = await inbox.announcements.scopeFor(owner)
  const { entries } = await inbox.listEntries(owner, { perPage: 5 }, scope)
  return [...(await inbox.latestIds(owner, 5, scope)), ...entries.map((e) => e.row.id)]
}

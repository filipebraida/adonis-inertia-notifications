import type { InboxManager } from '../inbox/inbox_manager.js'
import type { NotifiableRef } from '../types.js'
import type { ToastAssert } from './toasts.js'

/**
 * The part of the manager the inbox helpers read: any `InboxManager` fits,
 * such as the app's `adonis-inertia-notifications/services/main`. It is
 * passed in, not resolved here, so this entry imports no AdonisJS module
 * (it loads in any Node test process).
 */
export type InboxAssertManager = Pick<InboxManager, 'findByAnyId' | 'isMuted'> & {
  config: { actions: { mute: boolean } }
}

/** `users:1`, or `users:1 in tenant "org-9"`: whose inbox a message talks about. */
function owner(target: NotifiableRef): string {
  const who = `${target.type}:${target.id}`
  return target.tenantId === null || target.tenantId === undefined
    ? who
    : `${who} in tenant "${target.tenantId}"`
}

function fail(assert: ToastAssert, message: string): never {
  assert.fail(message)
  // `assert.fail` of @japa/assert throws; a plain object might not.
  throw new Error(message)
}

type SnoozeState =
  | { state: 'missing' }
  | { state: 'archived'; id: string }
  | { state: 'awake'; id: string }
  | { state: 'ended'; id: string; until: Date }
  | { state: 'snoozed'; id: string; until: Date }

/**
 * What the server would say of the row: snoozed only while it is not
 * archived and its time is still ahead. A snooze whose time passed is not
 * snoozed any more, even before a read brings it back (it is then listed in
 * the inbox again). The read never wakes anything: a wake would move the row
 * under a new id, under the test's feet.
 */
async function snoozeState(
  manager: InboxAssertManager,
  target: NotifiableRef,
  id: string
): Promise<SnoozeState> {
  // By any id: a row that moved to the top (a wake, a key() re-send, a
  // collapse) keeps its previous ids, as `GET /:id/open` follows them.
  const row = await manager.findByAnyId(target, id)
  if (!row) return { state: 'missing' }
  if (row.archivedAt) return { state: 'archived', id: row.id }
  if (!row.snoozedUntil) return { state: 'awake', id: row.id }
  const until = row.snoozedUntil.toJSDate()
  return until.getTime() > Date.now()
    ? { state: 'snoozed', id: row.id, until }
    : { state: 'ended', id: row.id, until }
}

/** What was found, for a failure message: "it is archived", "it was not found"... */
function found(id: string, state: SnoozeState): string {
  const moved =
    'id' in state && state.id !== id ? ` (found as ${state.id}: it moved to the top)` : ''
  switch (state.state) {
    case 'missing':
      return 'it was not found'
    case 'archived':
      return `it is archived${moved}`
    case 'awake':
      return `it is not snoozed (snoozed_until is null)${moved}`
    case 'ended':
      return `its snooze ended at ${state.until.toISOString()} and it was not brought back yet, so it is not snoozed any more${moved}`
    case 'snoozed':
      return `it is snoozed until ${state.until.toISOString()}${moved}`
  }
}

/**
 * Fails unless the target's notification is snoozed: it exists for that
 * owner and tenant, is not archived, and its snooze ends in the future.
 * `id` may also be an id the row had before it moved to the top.
 *
 *   await assertSnoozed(assert, inbox, { type: 'users', id: '1', tenantId: null }, id)
 */
export async function assertSnoozed(
  assert: ToastAssert,
  inbox: InboxAssertManager,
  target: NotifiableRef,
  id: string
): Promise<void> {
  const state = await snoozeState(inbox, target, id)
  if (state.state === 'snoozed') return
  fail(
    assert,
    `Expected notification ${id} to be snoozed for ${owner(target)}, but ${found(id, state)}`
  )
}

/**
 * Fails if the target's notification is snoozed (see `assertSnoozed`), or
 * if it does not exist for that owner and tenant: a missing item is
 * reported, not taken as "not snoozed".
 */
export async function assertNotSnoozed(
  assert: ToastAssert,
  inbox: InboxAssertManager,
  target: NotifiableRef,
  id: string
): Promise<void> {
  const state = await snoozeState(inbox, target, id)
  if (state.state !== 'snoozed' && state.state !== 'missing') return
  fail(
    assert,
    `Expected notification ${id} not to be snoozed for ${owner(target)}, but ${found(id, state)}`
  )
}

/** The note a mute failure adds while muting is off, when the store holds mutes anyway. */
function muteNote(manager: InboxAssertManager): string {
  return manager.config.actions.mute ? '' : ' (actions.mute is off: stored mutes skip nothing)'
}

/**
 * Fails unless the target muted the group (a thread) in its tenant, as
 * stored: like `inbox.isMuted()`, whatever `actions.mute` says.
 */
export async function assertMuted(
  assert: ToastAssert,
  inbox: InboxAssertManager,
  target: NotifiableRef,
  group: string
): Promise<void> {
  if (await inbox.isMuted(target, group)) return
  fail(
    assert,
    `Expected the group "${group}" to be muted for ${owner(target)}, but it is not muted${muteNote(inbox)}`
  )
}

/** Fails if the target muted the group in its tenant (see `assertMuted`). */
export async function assertNotMuted(
  assert: ToastAssert,
  inbox: InboxAssertManager,
  target: NotifiableRef,
  group: string
): Promise<void> {
  if (!(await inbox.isMuted(target, group))) return
  fail(
    assert,
    `Expected the group "${group}" not to be muted for ${owner(target)}, but it is muted${muteNote(inbox)}`
  )
}

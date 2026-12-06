import type { InboxManager } from '../inbox/inbox_manager.js'
import type { NotifiableRef, ResolvedInboxConfig } from '../types.js'
import type { ToastAssert } from './toasts.js'

/**
 * The part of the manager the inbox helpers read: any `InboxManager` fits.
 * Passed in, so this entry imports no AdonisJS module.
 */
export type InboxAssertManager = Pick<InboxManager, 'findByAnyId' | 'isMuted'> & {
  config: { actions: { mute: boolean } }
}

/** `users:1`, or `users:1 in tenant "org-9"`. */
function owner(target: NotifiableRef): string {
  const who = `${target.type}:${target.id}`
  return target.tenantId === null || target.tenantId === undefined
    ? who
    : `${who} in tenant "${target.tenantId}"`
}

function fail(assert: ToastAssert, message: string): never {
  assert.fail(message)
  // A plain assert object may not throw.
  throw new Error(message)
}

type SnoozeState =
  | { state: 'missing' }
  | { state: 'archived'; id: string }
  | { state: 'awake'; id: string }
  | { state: 'ended'; id: string; until: Date }
  | { state: 'snoozed'; id: string; until: Date }

/**
 * The snooze state of the row: snoozed only while it is not archived and its
 * time is ahead. Never wakes the row, as a wake would give it a new id.
 */
async function snoozeState(
  manager: InboxAssertManager,
  target: NotifiableRef,
  id: string
): Promise<SnoozeState> {
  // By any id: a row that moved to the top keeps its previous ids.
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
 * Fails unless the target's notification is snoozed: it exists, is not
 * archived, and its snooze ends in the future. `id` may be a previous id.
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
 * does not exist.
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

/** The note a mute failure adds while muting is off. */
function muteNote(manager: InboxAssertManager): string {
  return manager.config.actions.mute ? '' : ' (actions.mute is off: stored mutes skip nothing)'
}

/** Fails unless the target muted the group in its tenant, as `inbox.isMuted()` reads it. */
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

/** The part of the manager the preference and pause helpers read. */
export type InboxPreferencesAssertManager = Pick<InboxManager, 'preferencesFor' | 'pausedUntil'> & {
  config: Pick<ResolvedInboxConfig, 'preferences' | 'pause'>
}

const onOff = (enabled: boolean) => (enabled ? 'on' : 'off')

const PREFERENCES_OFF =
  'preferences are off (no channel in "preferences.channels" of config/inbox.ts, or no category offers one)'

/**
 * Fails unless the target's choice for the category on the channel, in its
 * tenant, is `enabled` (the saved one, else the default). It reads the
 * category's own choice, not the channel's global switch. Fails for an
 * unknown category or channel, and while preferences are off.
 *
 *   await assertPreferenceSet(assert, inbox, target, 'billing', 'mail', false)
 */
export async function assertPreferenceSet(
  assert: ToastAssert,
  inbox: InboxPreferencesAssertManager,
  target: NotifiableRef,
  category: string,
  channel: string,
  enabled: boolean
): Promise<void> {
  const expected = `Expected "${category}" on "${channel}" to be ${onOff(enabled)} for ${owner(target)}`
  if (!inbox.config.preferences) fail(assert, `${expected}, but ${PREFERENCES_OFF}`)
  const table = await inbox.preferencesFor(target)
  const entry = table.categories.find((candidate) => candidate.key === category)
  if (!entry) {
    const known = table.categories.map((candidate) => candidate.key).join(', ')
    fail(
      assert,
      `${expected}, but the category "${category}" is not in the preferences table (it has: ${known})`
    )
  }
  if (!Object.hasOwn(entry.channels, channel)) {
    fail(
      assert,
      `${expected}, but the category "${category}" does not offer the channel "${channel}" (it offers: ${Object.keys(entry.channels).join(', ')})`
    )
  }
  const actual = entry.channels[channel]
  if (actual === enabled) return
  fail(
    assert,
    `${expected}, but it is ${onOff(actual)}${entry.locked ? ' (the category is locked)' : ''}`
  )
}

/**
 * Fails unless the switch of the whole channel, in the target's tenant, is
 * `enabled`. Fails for an unknown channel or one without a switch, and
 * while preferences are off.
 */
export async function assertChannelPreferenceSet(
  assert: ToastAssert,
  inbox: InboxPreferencesAssertManager,
  target: NotifiableRef,
  channel: string,
  enabled: boolean
): Promise<void> {
  const expected = `Expected the channel "${channel}" to be ${onOff(enabled)} for ${owner(target)}`
  if (!inbox.config.preferences) fail(assert, `${expected}, but ${PREFERENCES_OFF}`)
  const table = await inbox.preferencesFor(target)
  const entry = table.channels.find((candidate) => candidate.key === channel)
  if (!entry) {
    const known = table.channels.map((candidate) => candidate.key).join(', ')
    fail(
      assert,
      `${expected}, but the channel "${channel}" is not in the preferences table (it has: ${known})`
    )
  }
  if (!entry.globalSwitch) {
    fail(assert, `${expected}, but the channel "${channel}" has no switch (globalSwitch: false)`)
  }
  if (entry.enabled === enabled) return
  fail(assert, `${expected}, but it is ${onOff(entry.enabled)}`)
}

const PAUSE_OFF = 'pausing is off (no "pause" in config/inbox.ts)'

/**
 * Fails unless the target is paused now (a pause holds in every tenant);
 * with `until`, unless it ends at that time, to the second. Fails while
 * pausing is off.
 */
export async function assertPaused(
  assert: ToastAssert,
  inbox: InboxPreferencesAssertManager,
  target: NotifiableRef,
  until?: Date
): Promise<void> {
  const expected = `Expected ${owner(target)} to be paused${until ? ` until ${until.toISOString()}` : ''}`
  if (!inbox.config.pause) fail(assert, `${expected}, but ${PAUSE_OFF}`)
  const end = await inbox.pausedUntil(target)
  if (!end) fail(assert, `${expected}, but it is not paused`)
  if (!until) return
  const second = (date: Date) => Math.floor(date.getTime() / 1000)
  if (second(end) === second(until)) return
  fail(assert, `${expected}, but it is paused until ${end.toISOString()}`)
}

/** Fails if the target is paused now (see `assertPaused`). Fails while pausing is off. */
export async function assertNotPaused(
  assert: ToastAssert,
  inbox: InboxPreferencesAssertManager,
  target: NotifiableRef
): Promise<void> {
  const expected = `Expected ${owner(target)} not to be paused`
  if (!inbox.config.pause) fail(assert, `${expected}, but ${PAUSE_OFF}`)
  const end = await inbox.pausedUntil(target)
  if (!end) return
  fail(assert, `${expected}, but it is paused until ${end.toISOString()}`)
}

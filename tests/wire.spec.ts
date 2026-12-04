import { readFile } from 'node:fs/promises'
import { test } from '@japa/runner'

import type * as root from '../index.js'
import type * as types from '../src/types.js'
import type * as wire from '../src/wire.js'
import config from '../tsdown.config.js'
import { BASE_URL } from './helpers.js'

/**
 * Compile-time proof that the root entry and `./types` expose the very
 * same wire types: a drift between two copies would fail the typecheck.
 */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
const checks: Array<true> = [
  true as Same<root.InboxItem, wire.InboxItem>,
  true as Same<types.InboxItem, wire.InboxItem>,
  true as Same<root.InboxSharedProp, wire.InboxSharedProp>,
  true as Same<types.ToastData, wire.ToastData>,
  true as Same<root.ListResponse, wire.ListResponse>,
  true as Same<types.ChangeResponse, wire.ChangeResponse>,
]

/**
 * Compile-time: the lifecycle fields (snooze, mute, collapse, throttle).
 * Each line stops compiling if its field leaves the contract.
 */
const counts: wire.InboxCounts = { unread: 0, unseen: 0, at: 0, wakeAt: '2026-12-03T00:00:00.000Z' }
export const lifecycle = {
  snooze: { action: 'snooze', ids: ['a'], until: counts.wakeAt } satisfies wire.InboxChange,
  unsnooze: { action: 'unsnooze', ids: ['a'] } satisfies wire.InboxChange,
  mute: { action: 'mute', ids: [], group: 'discussion:3' } satisfies wire.InboxChange,
  unmute: { action: 'unmute', ids: [], group: 'discussion:3' } satisfies wire.InboxChange,
  arrived: {
    event: 'arrived',
    id: 'b',
    replaces: 'a',
    quiet: true,
    counts,
  } satisfies wire.RealtimeMessage,
  item: {
    snoozedUntil: null,
    muted: false,
    actors: [{ name: 'Ana', avatar: null }],
    actorCount: 1,
    total: 1,
  } satisfies Pick<wire.InboxItem, 'snoozedUntil' | 'muted' | 'actors' | 'actorCount' | 'total'>,
  filter: 'snoozed' satisfies wire.NotificationListPageProps['filter'],
}

/**
 * Compile-time: preferences and pause. Each line stops compiling if its
 * field leaves the contract or changes shape.
 */
export const preferences = {
  paused: {
    unread: 0,
    unseen: 0,
    at: 0,
    pausedUntil: '2026-12-03T10:00:00.000Z',
  } satisfies wire.InboxCounts,
  notPaused: { unread: 0, unseen: 0, at: 0, pausedUntil: null } satisfies wire.InboxCounts,
  pause: { action: 'pause', ids: [] } satisfies wire.InboxChange,
  resume: { action: 'resume', ids: [] } satisfies wire.InboxChange,
  shared: {
    pause: { presets: [30, 60, 120, 'tomorrow'] },
    preferences: true,
  } satisfies Pick<wire.InboxSharedProp, 'pause' | 'preferences'>,
  response: {
    channels: [
      {
        key: 'mail',
        label: 'Email',
        globalSwitch: true,
        enabled: true,
        digest: false,
        inbox: false,
        push: false,
      },
    ],
    groups: [{ key: 'you', label: 'You', description: null }],
    categories: [
      {
        key: 'account',
        label: 'Account',
        description: null,
        group: 'you',
        locked: true,
        channels: { mail: true },
        frequency: null,
      },
    ],
  } satisfies wire.PreferencesResponse,
  update: {
    preferences: { team: { mail: false } },
    channels: { mail: true },
  } satisfies wire.PreferencesUpdate,
}

/**
 * Compile-time: announcements (Stage 7, decision 15). An item an app built
 * by hand before them (a fixture, a story) still compiles without the new
 * keys; an announcement message is not an owner channel's message, so
 * code that handles `RealtimeMessage` never takes one for it.
 */
const stage6Item: wire.InboxItem = {
  id: 'a',
  type: 'invite',
  category: null,
  group: null,
  title: 'Invite',
  body: null,
  icon: null,
  image: null,
  url: null,
  actions: [],
  actor: null,
  toast: null,
  meta: {},
  tabs: [],
  readAt: null,
  seenAt: null,
  archivedAt: null,
  result: null,
  createdAt: '2026-12-04T00:00:00.000Z',
  snoozedUntil: null,
  muted: false,
  actors: [],
  actorCount: 0,
  total: 1,
}
const announcementMessage: wire.AnnouncementMessage = {
  event: 'announcement',
  id: 'a',
  action: 'withdrawn',
}
// @ts-expect-error an announcement message is not a RealtimeMessage
const notRealtime: wire.RealtimeMessage = announcementMessage
export const announcements = {
  stage6Item,
  notRealtime,
  item: {
    ...stage6Item,
    type: 'announcement',
    announcement: true,
    expiresAt: null,
  } satisfies wire.InboxItem,
  counts: {
    unread: 1,
    unseen: 1,
    at: 0,
    nextExpiry: '2027-01-01T00:00:00.000Z',
  } satisfies wire.InboxCounts,
  shared: {
    announcements: { channels: [], spread: 1000 },
  } satisfies Pick<wire.InboxSharedProp, 'announcements'>,
  answer: {
    item: stage6Item,
    counts: { unread: 0, unseen: 0, at: 0 },
    quiet: true,
  } satisfies wire.ItemResponse,
  actions: ['published', 'updated', 'withdrawn'] satisfies Array<
    wire.AnnouncementMessage['action']
  >,
}

test.group('wire module', () => {
  test('imports and augments nothing, so a browser build can use it', async ({ assert }) => {
    assert.lengthOf(checks, 6)
    const source = await readFile(new URL('src/wire.ts', BASE_URL), 'utf8')
    assert.notMatch(source, /^\s*import\s/m)
    assert.notMatch(source, /declare\s+(module|global)/)
  })

  test('is published as ./wire and built as its own entry', async ({ assert }) => {
    const pkg = JSON.parse(await readFile(new URL('package.json', BASE_URL), 'utf8'))
    assert.deepEqual(pkg.exports['./wire'], {
      types: './build/src/wire.d.ts',
      default: './build/src/wire.js',
    })
    assert.include(config.entry as string[], './src/wire.ts')
  })
})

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

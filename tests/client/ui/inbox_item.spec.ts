// Adapted from inertiaui/notifications (js/inbox.test.ts, js/notificationCenter.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import { icons } from '../../../src/client/ui/icons.ts'
import {
  absoluteTime,
  actorsText,
  controlLabel,
  groupItems,
  initials,
  itemControls,
  relativeTime,
  runBatchControl,
  runItemControl,
  snoozeOptions,
  snoozeTime,
  stackedActors,
} from '../../../src/client/ui/inbox_item.ts'
import type { InboxItem } from '../../../src/wire.ts'
import { item as fixture } from '../inbox_setup.ts'

const item = (id: string, createdAt: string, over: Partial<InboxItem> = {}): InboxItem =>
  fixture(id, { group: null, createdAt, ...over })

/** The list's clock, which `itemControls` always takes. */
const NOW = new Date('2026-11-15T12:00:00Z')

test.group('inbox item helpers', () => {
  test('groups items by key at the place of the newest one', ({ assert }) => {
    const thread = [
      item('a', '2026-11-15T10:00:00Z', { group: 'issue:7' }),
      item('c', '2026-11-15T08:00:00Z', { group: 'issue:7' }),
    ]
    const groups = groupItems([
      thread[0],
      item('b', '2026-11-15T09:00:00Z'),
      thread[1],
      item('d', '2026-11-15T07:00:00Z', { group: 'issue:8' }),
      item('e', '2026-11-15T06:00:00Z'),
    ])
    assert.deepEqual(
      groups.map(({ key, item: first, others }) => [key, first.id, others.map((o) => o.id)]),
      [
        ['group:issue:7', 'a', ['c']],
        ['b', 'b', []],
        ['group:issue:8', 'd', []],
        ['e', 'e', []],
      ]
    )
    // A thread keeps its key when its newest item leaves, and when a newer one arrives.
    assert.deepEqual(
      groupItems([thread[1]]).map(({ key, item: first }) => [key, first.id]),
      [['group:issue:7', 'c']]
    )
    assert.deepEqual(
      groupItems([item('z', '2026-11-15T11:00:00Z', { group: 'issue:7' }), ...thread]).map(
        ({ key, item: first }) => [key, first.id]
      ),
      [['group:issue:7', 'z']]
    )
    // Without grouping, every item stays alone under its id.
    assert.deepEqual(
      groupItems(thread, false).map(({ key, item: first, others }) => [
        key,
        first.id,
        others.length,
      ]),
      [
        ['a', 'a', 0],
        ['c', 'c', 0],
      ]
    )
  })

  test('formats relative times, with the just-now text under a minute', ({ assert }) => {
    const now = Date.parse('2026-11-15T12:00:00Z')
    assert.equal(relativeTime('2026-11-15T11:59:40Z', now, 'en', 'Just now'), 'Just now')
    assert.equal(relativeTime('2026-11-15T12:00:20Z', now, 'en', 'Just now'), 'Just now')
    assert.equal(relativeTime('2026-11-15T11:55:00Z', now, 'en', 'Just now'), '5 minutes ago')
    assert.equal(relativeTime('2026-11-14T12:00:00Z', now, 'en', 'Just now'), 'yesterday')
    assert.equal(relativeTime('2026-11-01T12:00:00Z', now, 'en', 'Just now'), '2 weeks ago')
    assert.equal(relativeTime('2026-11-15T11:55:00Z', now, 'pt-BR', 'agora'), 'há 5 minutos')
    // A date the browser cannot read shows nothing rather than "NaN".
    assert.equal(relativeTime('not a date', now, 'en', 'Just now'), '')
    assert.equal(absoluteTime('not a date', 'en'), '')
    assert.include(absoluteTime('2026-11-15T12:00:00Z', 'en'), '2026')
  })

  // Fails if a count rounds up to a whole next unit ("60 minutes ago").
  test('a time that rounds up to the next unit reads in that unit', ({ assert }) => {
    const now = Date.parse('2026-11-15T12:00:00Z')
    const ago = (seconds: number) =>
      relativeTime(new Date(now - seconds * 1000).toISOString(), now, 'en', 'Just now')
    assert.equal(ago(3580), '1 hour ago')
    assert.equal(ago(3500), '58 minutes ago')
    assert.equal(ago(23.6 * 3600), 'yesterday')
    assert.equal(ago(6.6 * 86_400), 'last week')
    assert.equal(ago(90 * 60), '2 hours ago')
  })

  // Fails if days are counted in blocks of 24 hours instead of by the calendar.
  test('days count by the calendar of the time zone', ({ assert }) => {
    const ago = (from: string, at: string, zone: string) =>
      relativeTime(from, Date.parse(at), 'en', 'Just now', zone)
    // 25 hours before Wednesday 00:30 is Monday 23:30: two days ago, not yesterday.
    assert.equal(ago('2026-11-16T23:30:00Z', '2026-11-18T00:30:00Z', 'UTC'), '2 days ago')
    // 47 hours before Wednesday 23:30 is Monday 00:30: still two days ago.
    assert.equal(ago('2026-11-16T00:30:00Z', '2026-11-18T23:30:00Z', 'UTC'), '2 days ago')
    // 30 hours before Wednesday 23:00 is Tuesday 17:00: yesterday.
    assert.equal(ago('2026-11-17T17:00:00Z', '2026-11-18T23:00:00Z', 'UTC'), 'yesterday')
    // The same instants in São Paulo (UTC-3) fall on other days.
    assert.equal(
      ago('2026-11-16T23:30:00Z', '2026-11-18T00:30:00Z', 'America/Sao_Paulo'),
      'yesterday'
    )
    // Under a day it stays in hours, even across midnight.
    assert.equal(ago('2026-11-17T22:00:00Z', '2026-11-18T07:00:00Z', 'UTC'), '9 hours ago')
    // Seven calendar days or more read in weeks.
    assert.equal(ago('2026-11-11T23:00:00Z', '2026-11-18T01:00:00Z', 'UTC'), 'last week')
    // An unknown zone falls back to the one in effect.
    assert.isNotEmpty(ago('2026-11-16T23:30:00Z', '2026-11-18T00:30:00Z', 'Not/AZone'))
  })

  test('a time ahead of the clock reads as just now; a bad locale falls back', ({ assert }) => {
    const now = Date.parse('2026-11-15T12:00:00Z')
    // The server's clock may run ahead of the browser's.
    assert.equal(relativeTime('2026-11-15T12:05:00Z', now, 'en', 'Just now'), 'Just now')
    assert.equal(relativeTime('2026-11-16T12:00:00Z', now, 'en', 'Just now'), 'Just now')
    // An invalid tag never throws: the default locale is used instead.
    assert.isNotEmpty(relativeTime('2026-11-15T11:55:00Z', now, 'not a locale!', 'Just now'))
    assert.include(absoluteTime('2026-11-15T12:00:00Z', 'not a locale!'), '2026')
  })

  test('shows up to two initials of an actor without an avatar', ({ assert }) => {
    assert.equal(initials('sophie  martin'), 'SM')
    assert.equal(initials('Maria Garcia Smith'), 'MG')
    assert.equal(initials('Émile'), 'É')
    assert.equal(initials('   '), '')
  })

  test('offers only the controls allowedActions names, by the state of the item', ({ assert }) => {
    const all = ['read', 'seen', 'unread', 'archive', 'unarchive', 'delete', 'complete']
    const unread = item('a', '2026-11-15T10:00:00Z', { readAt: null, archivedAt: null })
    const read = { ...unread, readAt: 'x' }
    const archived = { ...unread, archivedAt: 'x' }
    const none = { snooze: null, mute: null }
    assert.deepEqual(itemControls(unread, all, { now: NOW }), {
      read: 'read',
      archive: 'archive',
      delete: true,
      ...none,
    })
    assert.deepEqual(itemControls(read, all, { now: NOW }), {
      read: 'unread',
      archive: 'archive',
      delete: true,
      ...none,
    })
    assert.deepEqual(itemControls(archived, all, { now: NOW }).archive, 'unarchive')
    // Read and seen are the inbox itself; unread, archive and delete follow the config.
    assert.deepEqual(itemControls(read, ['read', 'seen'], { now: NOW }), {
      read: null,
      archive: null,
      delete: false,
      ...none,
    })
    assert.deepEqual(itemControls(archived, ['read', 'archive'], { now: NOW }).archive, null)
  })

  // Fails if snooze shows on an archived item, ignores the Snoozed view or an item's own
  // snooze, or shows when allowedActions does not name it.
  test('snooze: on an item outside the archive, unsnooze in the Snoozed view or while snoozed', ({
    assert,
  }) => {
    const now = new Date('2026-11-15T12:00:00Z')
    const allowed = ['read', 'snooze', 'unsnooze']
    const plain = item('a', '2026-11-15T10:00:00Z', { group: null })
    const snoozed = { ...plain, snoozedUntil: '2026-11-16T09:00:00.000Z' }
    const due = { ...plain, snoozedUntil: '2026-11-15T11:00:00.000Z' }
    const archived = { ...plain, archivedAt: '2026-11-15T11:00:00.000Z' }
    const snooze = (i: typeof plain, options = {}, actions = allowed) =>
      itemControls(i, actions, { now, ...options }).snooze
    assert.equal(snooze(plain), 'snooze')
    assert.equal(snooze(plain, { filter: 'unread' }), 'snooze')
    // An item snoozed until later is unsnoozed, whatever the view.
    assert.equal(snooze(snoozed), 'unsnooze')
    // A snooze that already ended (the server wakes it on its next read) snoozes again.
    assert.equal(snooze(due), 'snooze')
    // The Snoozed view unsnoozes every row it lists.
    assert.equal(snooze(due, { filter: 'snoozed' }), 'unsnooze')
    // No snooze on archived items, also an archived item snoozed long ago.
    assert.isNull(snooze(archived))
    assert.isNull(snooze({ ...archived, snoozedUntil: snoozed.snoozedUntil }))
    assert.isNull(snooze(archived, { filter: 'archived' }))
    // Each name only when the server allows it.
    assert.isNull(snooze(plain, {}, ['read', 'unsnooze']))
    assert.isNull(snooze(snoozed, {}, ['read', 'snooze']))
    // The list's clock decides, never a hidden one: the same snooze, seen from after it ended.
    const after = new Date('2026-11-17T12:00:00Z')
    assert.equal(itemControls(snoozed, allowed, { now: after }).snooze, 'snooze')
  })

  // Fails if mute shows on an item without a group, does not follow `muted`, or ignores allowedActions.
  test('mute: only on an item with a group, unmute once its group is muted', ({ assert }) => {
    const allowed = ['mute', 'unmute']
    const thread = item('a', '2026-11-15T10:00:00Z', { group: 'issue:7', muted: false })
    assert.equal(itemControls(thread, allowed, { now: NOW }).mute, 'mute')
    assert.equal(itemControls({ ...thread, muted: true }, allowed, { now: NOW }).mute, 'unmute')
    assert.isNull(itemControls({ ...thread, group: null }, allowed, { now: NOW }).mute)
    assert.isNull(itemControls(thread, ['unmute'], { now: NOW }).mute)
    assert.isNull(itemControls({ ...thread, muted: true }, ['mute'], { now: NOW }).mute)
    // Mute is the thread's: an archived item of a thread still offers it.
    assert.equal(itemControls({ ...thread, archivedAt: 'x' }, allowed, { now: NOW }).mute, 'mute')
  })

  // Fails if an announcement offers mute (or unmute),
  // or loses a control it has (read, snooze, archive, delete for me).
  test('an announcement: no mute, the other controls as allowed', ({ assert }) => {
    const all = ['read', 'unread', 'snooze', 'unsnooze', 'mute', 'unmute', 'archive', 'delete']
    // A group would never come with an announcement; even then, no mute.
    const ann = item('a', '2026-11-15T10:00:00Z', { announcement: true, group: 'x' })
    assert.deepEqual(itemControls(ann, all, { now: NOW }), {
      read: 'read',
      snooze: 'snooze',
      mute: null,
      archive: 'archive',
      delete: true,
    })
    assert.isNull(itemControls({ ...ann, muted: true }, all, { now: NOW }).mute)
    // A notification with `announcement: false` keeps its mute.
    assert.equal(itemControls({ ...ann, announcement: false }, all, { now: NOW }).mute, 'mute')
  })

  // Fails if the delete control of an announcement says "Delete": it only
  // takes it out of this person's center.
  test("an announcement's delete is named Remove", ({ assert }) => {
    const ann = item('a', '2026-11-15T10:00:00Z', { announcement: true })
    assert.equal(controlLabel(undefined, 'delete', ann), 'Remove')
    assert.equal(controlLabel(undefined, 'delete', { ...ann, announcement: false }), 'Delete')
    assert.equal(controlLabel(undefined, 'delete'), 'Delete')
    assert.equal(controlLabel({ announcementRemove: 'Hide' }, 'delete', ann), 'Hide')
    assert.equal(controlLabel(undefined, 'archive', ann), 'Archive')
  })

  test('names each control, the new ones included', ({ assert }) => {
    assert.equal(controlLabel(undefined, 'snooze'), 'Snooze')
    assert.equal(controlLabel(undefined, 'unsnooze'), 'Unsnooze')
    assert.equal(controlLabel(undefined, 'mute'), 'Mute thread')
    assert.equal(controlLabel(undefined, 'unmute'), 'Unmute thread')
    assert.equal(controlLabel({ snooze: 'Later' }, 'snooze'), 'Later')
  })

  test('runs a control through the inbox, delete through remove()', async ({ assert }) => {
    const calls: string[] = []
    const record = (name: string) => async (id: string) => void calls.push(`${name} ${id}`)
    const api = {
      read: record('read'),
      unread: record('unread'),
      archive: record('archive'),
      unarchive: record('unarchive'),
      remove: record('remove'),
      unsnooze: record('unsnooze'),
      snooze: async (id: string, until: Date) =>
        void calls.push(`snooze ${id} ${until.toISOString()}`),
      mute: async (i: InboxItem) => void calls.push(`mute ${i.group}`),
      unmute: async (i: InboxItem) => void calls.push(`unmute ${i.group}`),
    }
    for (const control of ['read', 'unread', 'archive', 'unarchive', 'delete'] as const) {
      await runItemControl(api, control, 'a')
    }
    assert.deepEqual(calls, ['read a', 'unread a', 'archive a', 'unarchive a', 'remove a'])
  })

  // Fails if snooze runs without its time, or mute without the item (the store needs its group).
  test('runs snooze with its time, unsnooze by id, and mute with the item', async ({ assert }) => {
    const calls: string[] = []
    const record = (name: string) => async (id: string) => void calls.push(`${name} ${id}`)
    const api = {
      read: record('read'),
      unread: record('unread'),
      archive: record('archive'),
      unarchive: record('unarchive'),
      remove: record('remove'),
      unsnooze: record('unsnooze'),
      snooze: async (id: string, until: Date) =>
        void calls.push(`snooze ${id} ${until.toISOString()}`),
      mute: async (i: InboxItem) => void calls.push(`mute ${i.group}`),
      unmute: async (i: InboxItem) => void calls.push(`unmute ${i.group}`),
    }
    const thread = item('a', '2026-11-15T10:00:00Z', { group: 'issue:7' })
    const until = new Date('2026-11-16T09:00:00Z')
    await runItemControl(api, 'snooze', thread, until)
    await runItemControl(api, 'unsnooze', 'a')
    await runItemControl(api, 'mute', thread)
    await runItemControl(api, 'unmute', thread)
    await runItemControl(api, 'read', thread)
    assert.deepEqual(calls, [
      'snooze a 2026-11-16T09:00:00.000Z',
      'unsnooze a',
      'mute issue:7',
      'unmute issue:7',
      'read a',
    ])
    await assert.rejects(() => runItemControl(api, 'snooze', 'a'), TypeError)
    await assert.rejects(() => runItemControl(api, 'mute', 'a'), TypeError)
    assert.lengthOf(calls, 5)
  })

  // Fails if a batch snooze runs without its time, or a batch control does not reach `batch()`
  // with its own name (delete included, as the batch route says it).
  test('runBatchControl: each control through batch(), snooze with its time', async ({
    assert,
  }) => {
    const calls: string[] = []
    const api = {
      batch: async (action: string, ids: string[], opts?: { until?: Date }) => {
        calls.push(`${action} ${ids.join(',')}${opts?.until ? ` ${opts.until.toISOString()}` : ''}`)
        return ids
      },
    }
    const until = new Date('2026-11-16T09:00:00Z')
    await runBatchControl(api, 'snooze', ['a', 'b'], until)
    await runBatchControl(api, 'unsnooze', ['a'])
    await runBatchControl(api, 'delete', ['b'])
    assert.deepEqual(calls, ['snooze a,b 2026-11-16T09:00:00.000Z', 'unsnooze a', 'delete b'])
    await assert.rejects(() => runBatchControl(api, 'snooze', ['a']), TypeError)
    assert.lengthOf(calls, 3)
  })

  // Fails if more than three avatars stack, or not the newest ones.
  test('stacks the avatars of the three newest actors', ({ assert }) => {
    const names = ['A', 'B', 'C', 'D', 'E']
    const many = item('a', '2026-11-15T10:00:00Z', {
      actors: names.map((name) => ({ name, avatar: null })),
      actorCount: 9,
    })
    assert.deepEqual(
      stackedActors(many).map((actor) => actor.name),
      ['A', 'B', 'C']
    )
    assert.deepEqual(stackedActors({ ...many, actors: [] }), [])
  })

  // Fails if one actor gets a text, two say "and 1 others", or more count the shown actors only.
  test('names the newest actor and the others: none for one, the other for two, a count beyond', ({
    assert,
  }) => {
    const actor = (name: string) => ({ name, avatar: null })
    const one = item('a', '2026-11-15T10:00:00Z', { actors: [actor('Sophie')], actorCount: 1 })
    const two = { ...one, actors: [actor('Maria'), actor('Sophie')], actorCount: 2 }
    const six = {
      ...one,
      actors: ['Liam', 'Maria', 'Sophie', 'Ana', 'Rui'].map(actor),
      actorCount: 6,
    }
    assert.isUndefined(actorsText(undefined, one))
    assert.isUndefined(actorsText(undefined, { ...one, actors: [], actorCount: 0 }))
    assert.equal(actorsText(undefined, two), 'Maria and Sophie')
    assert.equal(actorsText(undefined, six), 'Liam and 5 others')
    // Labels given win; a function receives the parameters, for plurals.
    assert.equal(
      actorsText({ actorsAndOthers: ({ name, count }) => `${name} +${count}` }, six),
      'Liam +5'
    )
    assert.equal(actorsText({ actorsAndOther: '{name} & {other}' }, two), 'Maria & Sophie')
    // Unknown names give no text.
    assert.isUndefined(actorsText(undefined, { ...two, actors: [actor(''), actor('Sophie')] }))
    assert.isUndefined(actorsText(undefined, { ...two, actors: [actor('Maria')] }))
  })

  test('the lifecycle controls have icons', ({ assert }) => {
    for (const name of ['snooze', 'unsnooze', 'mute', 'unmute', 'announcement']) {
      assert.isString(icons[name], name)
    }
  })
})

/**
 * The snooze times are the browser's local times. Node applies a change of
 * `process.env.TZ` at once, so each case sets a zone and the assertions are
 * absolute instants, whatever the runner's own zone.
 */
test.group('snooze times, in the local time of the browser', (group) => {
  const zone = process.env.TZ
  const inZone = (tz: string) => {
    process.env.TZ = tz
  }
  group.each.setup(() => inZone('America/New_York'))
  group.each.teardown(() => {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })

  const options = (now: string, labels = undefined) =>
    snoozeOptions(labels, new Date(now)).map(({ key, until }) => [key, until.toISOString()])

  // Fails if "Later today" is not now + 3 h, "Tomorrow" not 09:00, or "Next week" not next Monday 09:00.
  test('later today in three hours, tomorrow at 9:00, next Monday at 9:00', ({ assert }) => {
    // Monday 16 November 2026, 10:00 in New York (UTC−5).
    assert.deepEqual(options('2026-11-16T15:00:00Z'), [
      ['laterToday', '2026-11-16T18:00:00.000Z'],
      ['tomorrow', '2026-11-17T14:00:00.000Z'],
      ['nextWeek', '2026-11-23T14:00:00.000Z'],
    ])
    assert.deepEqual(
      snoozeOptions(undefined, new Date('2026-11-16T15:00:00Z')).map((o) => o.label),
      ['Later today', 'Tomorrow', 'Next week']
    )
    assert.deepEqual(
      snoozeOptions({ snoozeTomorrow: 'In the morning' }, new Date('2026-11-16T15:00:00Z')).map(
        (o) => o.label
      ),
      ['Later today', 'In the morning', 'Next week']
    )
  })

  // Fails if "Later today" is offered when three hours from now is another local day.
  test('no "Later today" from 21:00 on; still at 20:59', ({ assert }) => {
    // 21:00 and 23:30 on Monday in New York: in UTC, already Tuesday.
    assert.deepEqual(options('2026-11-17T02:00:00Z'), [
      ['tomorrow', '2026-11-17T14:00:00.000Z'],
      ['nextWeek', '2026-11-23T14:00:00.000Z'],
    ])
    assert.deepEqual(options('2026-11-17T04:30:00Z'), [
      ['tomorrow', '2026-11-17T14:00:00.000Z'],
      ['nextWeek', '2026-11-23T14:00:00.000Z'],
    ])
    assert.deepEqual(options('2026-11-17T01:59:00Z')[0], ['laterToday', '2026-11-17T04:59:00.000Z'])
  })

  // Fails if "Next week" is offered on Sunday (Monday is tomorrow), or skips a week from Saturday.
  test('no "Next week" on Sunday; from Saturday, the Monday after tomorrow', ({ assert }) => {
    // Sunday 22 November, 10:00.
    assert.deepEqual(options('2026-11-22T15:00:00Z'), [
      ['laterToday', '2026-11-22T18:00:00.000Z'],
      ['tomorrow', '2026-11-23T14:00:00.000Z'],
    ])
    // Saturday 21 November, 10:00.
    assert.deepEqual(options('2026-11-21T15:00:00Z').at(-1), [
      'nextWeek',
      '2026-11-23T14:00:00.000Z',
    ])
  })

  // Fails if days are added as 24 h: across a change of the clocks, 9:00 moves by an hour.
  test('9:00 stays 9:00 across a change of the clocks', ({ assert }) => {
    // Saturday 7 March 2026, 10:00 EST; the clocks go forward on Sunday 8 March.
    assert.deepEqual(options('2026-03-07T15:00:00Z'), [
      ['laterToday', '2026-03-07T18:00:00.000Z'],
      ['tomorrow', '2026-03-08T13:00:00.000Z'],
      ['nextWeek', '2026-03-09T13:00:00.000Z'],
    ])
    // Sunday 8 March, 01:00 EST: three hours later is 05:00 EDT, still today.
    assert.deepEqual(options('2026-03-08T06:00:00Z'), [
      ['laterToday', '2026-03-08T09:00:00.000Z'],
      ['tomorrow', '2026-03-09T13:00:00.000Z'],
    ])
    // Saturday 31 October, 21:00 EDT; the clocks go back on Sunday 1 November.
    assert.deepEqual(options('2026-11-01T01:00:00Z'), [
      ['tomorrow', '2026-11-01T14:00:00.000Z'],
      ['nextWeek', '2026-11-02T14:00:00.000Z'],
    ])
  })

  // Fails if the options follow UTC (or the server's zone) instead of the browser's.
  test('follows the zone of the browser, such as India (UTC+5:30)', ({ assert }) => {
    inZone('Asia/Kolkata')
    // Monday 16 November, 22:00 in India is 16:30 UTC, still afternoon there.
    assert.deepEqual(options('2026-11-16T16:30:00Z'), [
      ['tomorrow', '2026-11-17T03:30:00.000Z'],
      ['nextWeek', '2026-11-23T03:30:00.000Z'],
    ])
  })

  // Fails if any option is not strictly ahead (the store refuses it) or past the server's cap.
  test('every option is ahead of now and within the 366-day cap, in order', ({ assert }) => {
    const start = Date.parse('2026-10-25T00:00:00Z')
    for (let t = start; t < start + 16 * 86_400_000; t += 7 * 60_000) {
      const now = new Date(t)
      const list = snoozeOptions(undefined, now)
      assert.isAtLeast(list.length, 1)
      let previous = t
      for (const option of list) {
        assert.isAbove(option.until.getTime(), previous, now.toISOString())
        assert.isAtMost(option.until.getTime(), t + 366 * 86_400_000)
        previous = option.until.getTime()
      }
    }
  })

  // Fails if a time today shows a weekday, or another day shows the time alone.
  test('a snooze time: the time when it is today, else the weekday and the time', ({ assert }) => {
    const text = (until: string, locale: string) =>
      snoozeTime(until, Date.parse('2026-11-16T15:00:00Z'), locale).replace(/\s/g, ' ')
    assert.equal(text('2026-11-16T18:00:00Z', 'en'), '1:00 PM')
    // 23:30 Monday in New York, though Tuesday in UTC.
    assert.equal(text('2026-11-17T04:30:00Z', 'en'), '11:30 PM')
    assert.equal(text('2026-11-17T14:00:00Z', 'en'), 'Tue 9:00 AM')
    assert.equal(text('2026-11-16T18:00:00Z', 'pt-BR'), '13:00')
    assert.equal(text('2026-11-17T14:00:00Z', 'pt-BR'), 'ter., 09:00')
    // A Date works too; an unreadable time shows nothing.
    assert.equal(
      snoozeTime(new Date('2026-11-16T18:00:00Z'), new Date('2026-11-16T15:00:00Z'), 'en').replace(
        /\s/g,
        ' '
      ),
      '1:00 PM'
    )
    assert.equal(snoozeTime('nope', Date.parse('2026-11-16T15:00:00Z'), 'en'), '')
  })

  // Fails if a 24-hour locale drops the hour's
  // leading zero once the time is today ("Adiada até dom., 02:11" became
  // "Adiada até 2:11"): Intl pads it with a weekday, not alone.
  test('a snooze time keeps one hour format with and without the weekday', ({ assert }) => {
    const text = (until: string, locale: string) =>
      snoozeTime(until, Date.parse('2026-11-16T01:00:00Z'), locale, 'UTC').replace(/\s/g, ' ')
    assert.equal(text('2026-11-16T02:11:00Z', 'pt-BR'), '02:11')
    assert.equal(text('2026-11-17T02:11:00Z', 'pt-BR'), 'ter., 02:11')
    assert.equal(text('2026-11-30T02:11:00Z', 'pt-BR'), 'seg., 30 de nov., 02:11')
    assert.equal(text('2026-11-16T02:11:00Z', 'en'), '2:11 AM')
    assert.equal(text('2026-11-17T02:11:00Z', 'en'), 'Tue 2:11 AM')
    assert.equal(text('2026-11-30T02:11:00Z', 'en'), 'Mon, Nov 30, 2:11 AM')
  })

  // Fails if a snooze on a later day with today's weekday, or six or more calendar days ahead,
  // shows only its weekday ("Mon 9:00 AM" on a Monday reads as today; "Tue 9:00 AM" as this
  // week's), or one in another year leaves the year out. Calendar days, not hours: next Monday
  // 9:00 is 6 days and 23 hours from Monday 10:00.
  test('a snooze time on a later day with this weekday, or 6+ days ahead, adds the date', ({
    assert,
  }) => {
    // Monday 16 Nov 2026, 10:00 in New York.
    const now = Date.parse('2026-11-16T15:00:00Z')
    const text = (until: string, locale: string) =>
      snoozeTime(until, now, locale).replace(/\s/g, ' ')
    // "Next week": next Monday 9:00.
    assert.equal(text('2026-11-23T14:00:00Z', 'en'), 'Mon, Nov 23, 9:00 AM')
    assert.equal(text('2026-11-23T14:00:00Z', 'pt-BR'), 'seg., 23 de nov., 09:00')
    // Sunday, six calendar days ahead: the date; Saturday, five: the weekday alone.
    assert.equal(text('2026-11-22T14:00:00Z', 'en'), 'Sun, Nov 22, 9:00 AM')
    assert.equal(text('2026-11-21T14:00:00Z', 'en'), 'Sat 9:00 AM')
    assert.equal(text('2026-11-21T14:00:00Z', 'pt-BR'), 'sáb., 09:00')
    // Tomorrow: the weekday alone.
    assert.equal(text('2026-11-17T14:00:00Z', 'en'), 'Tue 9:00 AM')
    assert.equal(text('2026-11-24T14:00:00Z', 'en'), 'Tue, Nov 24, 9:00 AM')
    assert.equal(text('2026-11-24T14:00:00Z', 'pt-BR'), 'ter., 24 de nov., 09:00')
    assert.equal(text('2027-01-05T14:00:00Z', 'en'), 'Tue, Jan 5, 2027, 9:00 AM')
    assert.equal(text('2027-01-05T14:00:00Z', 'pt-BR'), 'ter., 5 de jan. de 2027, 09:00')
  })

  // Fails if the formatter of a snooze time is kept from another zone: the time would be
  // the old zone's while "today" follows the new one (test order, or the OS zone changing).
  test('a snooze time follows the zone in effect when it is formatted', ({ assert }) => {
    const now = Date.parse('2026-11-16T15:00:00Z')
    const text = () => snoozeTime('2026-11-16T18:00:00Z', now, 'en').replace(/\s/g, ' ')
    assert.equal(text(), '1:00 PM')
    inZone('Europe/Lisbon')
    assert.equal(text(), '6:00 PM')
    inZone('Asia/Tokyo')
    // Tuesday 03:00 in Tokyo, while "now" is Tuesday 00:00 there: today.
    assert.equal(text(), '3:00 AM')
  })

  // Fails if a given time zone is ignored, for the time or for the calendar
  // day ("today", the weekday, days ahead): a server render in UTC that names
  // the user's zone must show what the user's browser will.
  test('a snooze time in a given time zone, whatever the zone in effect', ({ assert }) => {
    // Monday 16 Nov 2026, 10:00 in New York (the zone in effect), 12:00 in São Paulo.
    const now = Date.parse('2026-11-16T15:00:00Z')
    const text = (until: string, timeZone?: string) =>
      snoozeTime(until, now, 'en', timeZone).replace(/\s/g, ' ')
    assert.equal(text('2026-11-16T18:00:00Z', 'America/Sao_Paulo'), '3:00 PM')
    // 23:30 Monday in New York, but 01:30 Tuesday in São Paulo.
    assert.equal(text('2026-11-17T04:30:00Z'), '11:30 PM')
    assert.equal(text('2026-11-17T04:30:00Z', 'America/Sao_Paulo'), 'Tue 1:30 AM')
    // Next Monday in São Paulo: the date, by the zone's calendar.
    assert.equal(text('2026-11-23T12:00:00Z', 'America/Sao_Paulo'), 'Mon, Nov 23, 9:00 AM')
    // Already Tuesday in Tokyo: a time on Tuesday there is today.
    assert.equal(text('2026-11-17T01:00:00Z', 'Asia/Tokyo'), '10:00 AM')
    // An unknown zone falls back to the zone in effect.
    assert.equal(text('2026-11-16T18:00:00Z', 'Not/AZone'), '1:00 PM')
  })
})

test.group('inbox item helpers | an item from an older server', () => {
  // Fails if `actorsText` or `stackedActors` read `actors` without a default: an item from
  // an older server (no `actors`, no `actorCount`) would throw while every row renders.
  test('the actor helpers do not throw on an item without actors', ({ assert }) => {
    const old = { ...fixture('x') } as Partial<InboxItem>
    delete old.actors
    delete old.actorCount
    assert.isUndefined(actorsText(undefined, old as InboxItem))
    assert.deepEqual(stackedActors(old as InboxItem), [])
  })
})

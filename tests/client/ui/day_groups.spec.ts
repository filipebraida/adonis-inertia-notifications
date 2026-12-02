import { test } from '@japa/runner'

import { dayKey, groupByDay } from '../../../src/client/ui/day_groups.ts'

const at = (iso: string) => ({ createdAt: iso })
const dateOf = (e: { createdAt: string }) => e.createdAt
const labels = { today: 'Today', yesterday: 'Yesterday' }

test.group('day groups', () => {
  test('dayKey is the calendar day in the given time zone', ({ assert }) => {
    assert.equal(dayKey('2026-12-02T01:30:00Z', 'UTC'), '2026-12-02')
    // 01:30 UTC is still the evening before in São Paulo (UTC-3).
    assert.equal(dayKey('2026-12-02T01:30:00Z', 'America/Sao_Paulo'), '2026-12-01')
    assert.equal(dayKey('2026-12-01T23:30:00Z', 'Asia/Tokyo'), '2026-12-02')
    assert.isNull(dayKey('not a date', 'UTC'))
  })

  test('Today, Yesterday, then dates (the year only when not this year), in list order', ({
    assert,
  }) => {
    const now = Date.parse('2026-12-02T12:00:00Z')
    const groups = groupByDay(
      [
        at('2026-12-02T11:00:00Z'),
        at('2026-12-02T00:10:00Z'),
        at('2026-12-01T23:00:00Z'),
        at('2026-11-28T09:00:00Z'),
        at('2025-12-31T09:00:00Z'),
      ],
      dateOf,
      { now, timeZone: 'UTC', locale: 'en-US', labels }
    )
    assert.deepEqual(
      groups.map((g) => [g.key, g.label, g.entries.length]),
      [
        ['2026-12-02', 'Today', 2],
        ['2026-12-01', 'Yesterday', 1],
        ['2026-11-28', 'Saturday, November 28', 1],
        ['2025-12-31', 'Wednesday, December 31, 2025', 1],
      ]
    )
  })

  test('the time zone moves items across days, and "yesterday" survives a DST change', ({
    assert,
  }) => {
    // 02:00 UTC on Dec 2 is Dec 1 in New York: today there is Dec 1.
    const now = Date.parse('2026-12-02T02:00:00Z')
    const items = [at('2026-12-02T01:00:00Z'), at('2026-11-30T20:00:00Z')]
    const ny = groupByDay(items, dateOf, { now, timeZone: 'America/New_York', labels })
    assert.deepEqual(
      ny.map((g) => g.label),
      ['Today', 'Yesterday']
    )
    const utc = groupByDay(items, dateOf, { now, timeZone: 'UTC', labels })
    assert.equal(utc[0].label, 'Today')
    assert.notEqual(utc[1].label, 'Yesterday')
    // The day after the clocks change (New York, Nov 1 2026 back one hour).
    const after = Date.parse('2026-11-02T05:30:00Z')
    const dst = groupByDay([at('2026-11-01T04:30:00Z')], dateOf, {
      now: after,
      timeZone: 'America/New_York',
      labels,
    })
    assert.equal(dst[0].label, 'Yesterday')
  })

  test('an unreadable date stays in the group before it; a bad locale or zone does not throw', ({
    assert,
  }) => {
    const now = Date.parse('2026-12-02T12:00:00Z')
    const groups = groupByDay([at('2026-12-02T11:00:00Z'), at('nope')], dateOf, {
      now,
      timeZone: 'UTC',
      labels,
    })
    assert.lengthOf(groups, 1)
    assert.lengthOf(groups[0].entries, 2)
    const odd = groupByDay([at('2026-11-20T11:00:00Z')], dateOf, {
      now,
      timeZone: 'Nowhere/Nothing',
      locale: 'not a locale!',
      labels,
    })
    assert.lengthOf(odd, 1)
    assert.isString(odd[0].label)
  })
})

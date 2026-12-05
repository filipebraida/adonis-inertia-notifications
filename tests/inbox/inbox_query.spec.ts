import { test } from '@japa/runner'

import { DateTime } from 'luxon'

import { MAX_PRUNE_DAYS } from '../../src/prune_days.js'
import {
  instantColumn,
  parseJson,
  pruneCutoff,
  sqlDateTime,
  tabCondition,
} from '../../src/inbox/inbox_query.js'

/** Only the dialect name is read, so a stub client is enough. */
const client = (name: string) => ({ dialect: { name } }) as any

const tab = {
  category: ['deploys', 'billing'],
  meta: { env: 'prod', size: 3, urgent: true },
}

test.group('tabCondition', () => {
  test('postgres: category IN and one jsonb containment', ({ assert }) => {
    assert.deepEqual(tabCondition(client('postgres'), tab), {
      sql: `category IN (?, ?) AND data->'meta' @> CAST(? AS jsonb)`,
      bindings: ['deploys', 'billing', '{"env":"prod","size":3,"urgent":true}'],
    })
  })

  test('mysql: typed JSON_TYPE / JSON_EXTRACT per key, paths bound (never JSON_CONTAINS)', ({
    assert,
  }) => {
    const { sql, bindings } = tabCondition(client('mysql'), tab)
    assert.equal(
      sql,
      `category IN (?, ?)` +
        ` AND JSON_TYPE(JSON_EXTRACT(data, ?)) = 'STRING' AND JSON_UNQUOTE(JSON_EXTRACT(data, ?)) = ?` +
        ` AND JSON_TYPE(JSON_EXTRACT(data, ?)) IN ('INTEGER', 'UNSIGNED INTEGER', 'DOUBLE', 'DECIMAL')` +
        ` AND JSON_EXTRACT(data, ?) = ?` +
        ` AND JSON_TYPE(JSON_EXTRACT(data, ?)) = 'BOOLEAN' AND JSON_EXTRACT(data, ?) = ?`
    )
    assert.deepEqual(bindings, [
      'deploys',
      'billing',
      '$.meta.env',
      '$.meta.env',
      'prod',
      '$.meta.size',
      '$.meta.size',
      3,
      '$.meta.urgent',
      '$.meta.urgent',
      true,
    ])
    // It would match a scalar inside an array, unlike every other dialect.
    assert.notInclude(sql, 'JSON_CONTAINS')
  })

  test('sqlite: typed json_type / json_extract per key, paths bound', ({ assert }) => {
    for (const name of ['sqlite3', 'better-sqlite3', 'libsql']) {
      assert.deepEqual(tabCondition(client(name), tab), {
        sql:
          `category IN (?, ?)` +
          ` AND json_type(data, ?) = 'text' AND json_extract(data, ?) = ?` +
          ` AND json_type(data, ?) IN ('integer', 'real') AND json_extract(data, ?) = ?` +
          ` AND json_type(data, ?) = ?`,
        bindings: [
          'deploys',
          'billing',
          '$.meta.env',
          '$.meta.env',
          'prod',
          '$.meta.size',
          '$.meta.size',
          3,
          '$.meta.urgent',
          'true',
        ],
      })
    }
  })

  test('a single category is an IN of one', ({ assert }) => {
    assert.deepEqual(tabCondition(client('postgres'), { category: 'deploys' }), {
      sql: 'category IN (?)',
      bindings: ['deploys'],
    })
  })

  test('meta on an unsupported dialect fails clearly; category alone works', ({ assert }) => {
    for (const name of ['mssql', 'oracledb', 'redshift']) {
      assert.throws(
        () => tabCondition(client(name), { meta: { env: 'prod' } }),
        `tab meta is not supported on ${name}`
      )
      assert.deepEqual(tabCondition(client(name), { category: 'deploys' }), {
        sql: 'category IN (?)',
        bindings: ['deploys'],
      })
    }
  })
})

// Task 0 review I-1: the one date-column helper of the held items and the
// announcements (and the one JSON reader of every model).
test.group('instantColumn and parseJson', () => {
  /** A row whose model's query client writes like SQLite. */
  const row = {
    $options: undefined,
    constructor: {
      query: () => ({ client: { dialect: { dateTimeFormat: 'yyyy-MM-dd HH:mm:ss' } } }),
    },
  } as any

  test('passes null, undefined and strings through, and writes a DateTime as its instant', ({
    assert,
  }) => {
    const { prepare } = instantColumn('InboxAnnouncement')
    assert.isNull(prepare(null, 'expiresAt', row))
    assert.isUndefined(prepare(undefined, 'expiresAt', row))
    assert.equal(prepare('2040-01-01 00:00:00', 'expiresAt', row), '2040-01-01 00:00:00')
    const instant = new Date('2040-01-01T00:00:00.000Z')
    const pad = (n: number) => String(n).padStart(2, '0')
    const local =
      `${instant.getFullYear()}-${pad(instant.getMonth() + 1)}-${pad(instant.getDate())} ` +
      `${pad(instant.getHours())}:${pad(instant.getMinutes())}:${pad(instant.getSeconds())}`
    assert.equal(
      prepare(DateTime.fromJSDate(instant).setZone('Asia/Kolkata'), 'expiresAt', row),
      local
    )
  })

  test('refuses a JS Date, a number and an invalid DateTime, naming the model and attribute', ({
    assert,
  }) => {
    const { prepare } = instantColumn('InboxAnnouncement')
    assert.throws(
      () => prepare(new Date(), 'expiresAt', row),
      /InboxAnnouncement\.expiresAt.*luxon DateTime/
    )
    assert.throws(
      () => prepare(5, 'expiresAt', row),
      /InboxAnnouncement\.expiresAt.*luxon DateTime/
    )
    assert.throws(
      () => prepare(DateTime.invalid('nope'), 'expiresAt', row),
      /InboxAnnouncement\.expiresAt: an invalid DateTime/
    )
    assert.throws(
      () => instantColumn('InboxDigestItem').prepare(new Date(), 'sendAt', row),
      /InboxDigestItem\.sendAt/
    )
  })

  test('parseJson reads a JSON string and leaves a parsed value as it is', ({ assert }) => {
    assert.deepEqual(parseJson('{"a":1}'), { a: 1 })
    const value = { a: 1 }
    assert.strictEqual(parseJson(value), value)
    assert.isNull(parseJson(null))
  })
})

// Final re-review I-2. Fails if a cutoff before the year 1000 is taken:
// SQLite and MySQL compare `931-10-07 …` as text, later than every
// `2026-…` row, so `--days 400000` deleted every read notification and
// every announcement; Postgres and MySQL refuse a year 0 or below.
test.group('pruneCutoff and sqlDateTime: four-digit years', () => {
  const DAY = 24 * 3600 * 1000
  const now = Date.parse('2026-12-05T12:00:00.000Z')
  const sqliteClient = { dialect: { dateTimeFormat: 'yyyy-MM-dd HH:mm:ss' } } as any

  test('at most 365 000 days: the bound is taken, one more day is refused', ({ assert }) => {
    assert.equal(MAX_PRUNE_DAYS, 365_000)
    assert.equal(pruneCutoff(now, 365_000).getTime(), now - 365_000 * DAY)
    for (const days of [365_001, 400_000, 740_000, 100_000_000]) {
      assert.throws(() => pruneCutoff(now, days), /positive number of days up to 365000/)
    }
  })

  test('a cutoff before the year 1000 is refused, whatever the clock', ({ assert }) => {
    const early = Date.parse('1500-01-01T00:00:00.000Z')
    assert.throws(() => pruneCutoff(early, 200_000), /before the year 1000/)
    assert.equal(pruneCutoff(early, 100_000).getTime(), early - 100_000 * DAY)
  })

  test('sqlDateTime writes a year below 1000 with four digits', ({ assert }) => {
    const date = new Date(2000, 0, 2, 3, 4, 5)
    date.setFullYear(999)
    assert.equal(sqlDateTime(sqliteClient, date), '0999-01-02 03:04:05')
  })
})

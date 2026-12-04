import { test } from '@japa/runner'

import { DateTime } from 'luxon'

import { instantColumn, parseJson, tabCondition } from '../../src/inbox/inbox_query.js'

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

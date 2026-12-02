import { test } from '@japa/runner'

import { tabCondition } from '../../src/inbox/inbox_query.js'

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

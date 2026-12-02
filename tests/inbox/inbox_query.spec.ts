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

  test('mysql: category IN and JSON_CONTAINS on the meta object', ({ assert }) => {
    assert.deepEqual(tabCondition(client('mysql'), tab), {
      sql: `category IN (?, ?) AND JSON_CONTAINS(data, ?, '$.meta')`,
      bindings: ['deploys', 'billing', '{"env":"prod","size":3,"urgent":true}'],
    })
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

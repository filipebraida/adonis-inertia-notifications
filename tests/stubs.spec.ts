import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { test } from '@japa/runner'
import { compile } from 'tempura'

import { stubsRoot } from '../stubs/main.js'

/** Mirrors how AdonisJS renders a stub: data keys become template props. */
function render(source: string): string {
  const data = {
    app: { migrationsPath: (name: string) => `database/migrations/${name}` },
    time: 1700000000000,
    exports: (value: unknown) => `<!--EXPORT_START-->${JSON.stringify(value)}<!--EXPORT_END-->`,
  }
  return compile(source, { props: Object.keys(data) })(data).trim()
}

test.group('stubs', () => {
  test('migration stub renders its destination and table', async ({ assert }) => {
    const source = await readFile(
      join(stubsRoot, 'make/migration/inbox_notifications.stub'),
      'utf8'
    )
    const output = render(source)
    assert.include(
      output,
      '"to":"database/migrations/1700000000000_create_inbox_notifications_table.ts"'
    )
    assert.include(output, 'inbox_notifications')
    assert.include(output, 'BaseSchema')
  })
})

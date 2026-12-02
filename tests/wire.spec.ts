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

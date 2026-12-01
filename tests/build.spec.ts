import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { test } from '@japa/runner'
import { build } from 'tsdown'

import { BASE_URL } from './helpers.ts'

const OUT_DIR = fileURLToPath(new URL('./tests/tmp/build-output/', BASE_URL))

/**
 * The stubs are copied to build/stubs by "copy:templates", and stubsRoot is
 * computed from import.meta.dirname. Running from source both agree, but the
 * bundler may hoist stubs/main.ts into a shared chunk at the build root, and
 * then "node ace configure" fails with "Unable to find stub". Only a real
 * bundle shows it.
 */
test.group('build output', (group) => {
  group.each.timeout(30_000)
  group.each.teardown(() => rm(OUT_DIR, { recursive: true, force: true }))

  test('stubsRoot points at build/stubs', async ({ assert }) => {
    const pkg = JSON.parse(await readFile(new URL('package.json', BASE_URL), 'utf8'))
    await build({
      ...pkg.tsdown,
      cwd: fileURLToPath(BASE_URL),
      outDir: OUT_DIR,
      config: false,
      logLevel: 'silent',
    })

    const built = await import(pathToFileURL(join(OUT_DIR, 'index.js')).href)
    assert.equal(built.stubsRoot, join(OUT_DIR, 'stubs'))
  })
})

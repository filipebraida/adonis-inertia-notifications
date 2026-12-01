import { readFile, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { test } from '@japa/runner'
import { build } from 'tsdown'

import { BASE_URL } from './helpers.ts'

const OUT_DIR = fileURLToPath(new URL('./tests/tmp/build-output/', BASE_URL))

/**
 * Every built file reachable from `entry` through relative imports, with
 * its source, plus the bare specifiers (packages) they import.
 */
async function reachable(entry: string) {
  const files = new Map<string, string>()
  const packages = new Set<string>()
  const pending = [entry]
  const specifiers =
    /(?:import|export)\s*(?:[^'"]*?\sfrom\s*)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g
  while (pending.length > 0) {
    const file = pending.pop()!
    if (files.has(file)) continue
    const source = await readFile(file, 'utf8')
    files.set(file, source)
    for (const match of source.matchAll(specifiers)) {
      const spec = match[1] ?? match[2]
      if (spec.startsWith('.')) pending.push(resolve(dirname(file), spec))
      else packages.add(spec)
    }
  }
  return { files, packages }
}

/**
 * The stubs are copied to build/stubs by "copy:templates", and stubsRoot is
 * computed from import.meta.dirname. Running from source both agree, but the
 * bundler may hoist stubs/main.ts into a shared chunk at the build root, and
 * then "node ace configure" fails with "Unable to find stub". Only a real
 * bundle shows it.
 */
test.group('build output', (group) => {
  group.each.timeout(30_000)
  group.setup(async () => {
    const pkg = JSON.parse(await readFile(new URL('package.json', BASE_URL), 'utf8'))
    await build({
      ...pkg.tsdown,
      cwd: fileURLToPath(BASE_URL),
      outDir: OUT_DIR,
      config: false,
      logLevel: 'silent',
    })
    return () => rm(OUT_DIR, { recursive: true, force: true })
  })

  test('stubsRoot points at build/stubs', async ({ assert }) => {
    const built = await import(pathToFileURL(join(OUT_DIR, 'index.js')).href)
    assert.equal(built.stubsRoot, join(OUT_DIR, 'stubs'))
  })

  /**
   * The toast middleware runs on every request of the app, so it must not
   * drag the inbox controller and its validators (vine) along. The bundler
   * may inline modules into shared chunks, so the code is checked too, not
   * only the file names.
   */
  test('the toast middleware does not reach the controller or vine', async ({ assert }) => {
    const { files, packages } = await reachable(join(OUT_DIR, 'src/toast/toast_middleware.js'))
    assert.isAbove(files.size, 1)
    for (const [file, source] of files) {
      assert.notInclude(file, 'inbox_controller', file)
      assert.notMatch(source, /\bInboxController\b/, file)
    }
    assert.isFalse(
      [...packages].some((name) => name.startsWith('@vinejs/vine')),
      [...packages].join(', ')
    )
  })

  /**
   * The client entry ships to the browser: it must not pull server code,
   * Node built-ins or AdonisJS packages, even through a shared chunk.
   */
  test('the client entry reaches no server code', async ({ assert }) => {
    const { files, packages } = await reachable(join(OUT_DIR, 'src/client/core/index.js'))
    for (const [file] of files) {
      assert.notMatch(file, /src\/(inbox|http|realtime|toast)\//, file)
    }
    const forbidden = [...packages].filter(
      (name) => name.startsWith('node:') || name.startsWith('@adonisjs/')
    )
    assert.deepEqual(forbidden, [])
  })
})

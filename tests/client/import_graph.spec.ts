import { test } from '@japa/runner'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// What a bundler keeps from a module: the relative value imports it follows.
// `import type`, `export type` and lists made only of `type x` vanish at compile.

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const CORE = resolve(ROOT, 'src/client/core')

function valueImports(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest)
  const specifiers: string[] = []
  for (const node of source.statements) {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause
      if (clause?.isTypeOnly) continue
      const named = clause?.namedBindings
      const onlyTypes =
        clause !== undefined &&
        !clause.name &&
        named !== undefined &&
        ts.isNamedImports(named) &&
        named.elements.length > 0 &&
        named.elements.every((element) => element.isTypeOnly)
      if (onlyTypes) continue
      specifiers.push((node.moduleSpecifier as ts.StringLiteral).text)
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      if (node.isTypeOnly) continue
      const named = node.exportClause
      const onlyTypes =
        named !== undefined &&
        ts.isNamedExports(named) &&
        named.elements.length > 0 &&
        named.elements.every((element) => element.isTypeOnly)
      if (onlyTypes) continue
      specifiers.push((node.moduleSpecifier as ts.StringLiteral).text)
    }
  }
  return specifiers
}

function resolveImport(from: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null
  const base = resolve(dirname(from), specifier).replace(/\.js$/, '')
  for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    if (existsSync(candidate)) return candidate
  }
  throw new Error(`cannot resolve ${specifier} from ${relative(ROOT, from)}`)
}

const edges = new Map<string, string[]>()
function importsOf(file: string): string[] {
  let found = edges.get(file)
  if (!found) {
    found = valueImports(file)
      .map((specifier) => resolveImport(file, specifier))
      .filter((target): target is string => target !== null)
    edges.set(file, found)
  }
  return found
}

/**
 * The shortest import path from `start` to a module `forbidden` matches, or null.
 * The `through` modules are not followed.
 */
function pathTo(
  start: string,
  forbidden: (file: string) => boolean,
  through: string[] = []
): string[] | null {
  const parent = new Map<string, string | null>([[start, null]])
  const queue = [start]
  while (queue.length > 0) {
    const file = queue.shift()!
    if (file !== start && forbidden(file)) {
      const path = [file]
      for (let at = parent.get(file); at; at = parent.get(at)) path.unshift(at)
      return path
    }
    for (const next of importsOf(file)) {
      if (parent.has(next) || through.includes(next)) continue
      parent.set(next, file)
      queue.push(next)
    }
  }
  return null
}

const core = (name: string) => resolve(CORE, `${name}.ts`)
const named =
  (...names: string[]) =>
  (file: string) =>
    names.some((name) => file === core(name))
const show = (path: string[]) => path.map((file) => relative(CORE, file)).join(' → ')

function assertNoPath(
  assert: { fail(message: string): void; isTrue(value: boolean): void },
  start: string,
  forbidden: (file: string) => boolean,
  through: string[] = []
) {
  const path = pathTo(start, forbidden, through)
  if (path) assert.fail(`unexpected import path: ${show(path)}`)
  else assert.isTrue(true)
}

test.group('Import graph', () => {
  test('the counts do not reach the item or the list', ({ assert }) => {
    assertNoPath(assert, core('inbox_counts'), named('inbox_items', 'inbox_list', 'inbox_store'))
  })

  test('the item does not reach the list', ({ assert }) => {
    assertNoPath(assert, core('inbox_items'), named('inbox_list', 'inbox_store'))
  })

  test('the toasts reach no inbox module', ({ assert }) => {
    assertNoPath(assert, core('toast_store'), (file) => relative(CORE, file).startsWith('inbox_'))
  })

  const consumers = [
    'core/arrival_toasts',
    'core/push_store',
    'core/actions',
    'core/cross_tab',
    'core/browser_alerts',
    'core/realtime',
    'core/action_error_toasts',
    'core/inbox_snapshot',
    'core/preferences_store',
    'ui/inbox_header',
  ]
  // `initNotifications` still builds every store: the snapshot reaches the list only
  // through it, until init composes the parts the app passes.
  const throughInit: Record<string, string[]> = { 'core/inbox_snapshot': [core('init')] }

  test('{$self} does not reach the list')
    .with(consumers)
    .run(({ assert }, name) => {
      assertNoPath(
        assert,
        resolve(ROOT, 'src/client', `${name}.ts`),
        named('inbox_list', 'inbox_store'),
        throughInit[name]
      )
    })

  test('the snapshot reaches the list only through init', ({ assert }) => {
    const path = pathTo(resolve(CORE, 'inbox_snapshot.ts'), named('inbox_list', 'inbox_store'))
    assert.deepEqual(
      path?.slice(0, 2).map((file) => relative(CORE, file)),
      ['inbox_snapshot.ts', 'init.ts']
    )
  })
})

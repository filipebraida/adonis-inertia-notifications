import { test } from '@japa/runner'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, relative, resolve } from 'node:path'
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

  test('{$self} does not reach the list')
    .with(consumers)
    .run(({ assert }, name) => {
      assertNoPath(
        assert,
        resolve(ROOT, 'src/client', `${name}.ts`),
        named('inbox_list', 'inbox_store')
      )
    })

  // A toast-only app pays for no inbox, push or preferences code.
  const toastOnly = [
    'react/toaster.tsx',
    'react/use_toasts.ts',
    'vue/toaster.ts',
    'vue/use_toasts.ts',
    'react/notifications_provider.tsx',
    'vue/provider.ts',
  ]
  const otherStores = (file: string) => {
    const name = relative(CORE, file)
    return (
      // The provider reads the page's prop through `inbox_snapshot`, a leaf.
      (name.startsWith('inbox_') && name !== 'inbox_snapshot.ts') ||
      name === 'push_store.ts' ||
      name === 'preferences_store.ts' ||
      (name.startsWith('inert/') && name !== 'inert/toasts.ts')
    )
  }

  test('{$self} reaches no inbox, push or preferences module')
    .with(toastOnly)
    .run(({ assert }, name) => {
      assertNoPath(assert, resolve(ROOT, 'src/client', name), otherStores)
    })

  // The inert copies come from the caller, one module per part: the lookup
  // itself builds nothing.
  test('the part lookup reaches no store', ({ assert }) => {
    assertNoPath(assert, core('part_lookup'), (file) =>
      /(^|\/)(inbox_[a-z_]+|[a-z_]+_store|inert\/.+)\.ts$/.test(relative(CORE, file))
    )
  })

  test('each inert part builds only its own store')
    .with([
      ['toasts', ['inbox_', 'push_store', 'preferences_store']],
      ['preferences', ['inbox_items', 'inbox_list', 'inbox_store', 'push_store', 'toast_store']],
      [
        'counts',
        [
          'inbox_items',
          'inbox_list',
          'inbox_store',
          'push_store',
          'preferences_store',
          'toast_store',
        ],
      ],
      ['push', ['inbox_list', 'inbox_store', 'preferences_store']],
      ['inbox', ['push_store', 'preferences_store']],
    ] as const)
    .run(({ assert }, [part, banned]) => {
      assertNoPath(assert, core(`inert/${part}`), (file) =>
        banned.some((name) => relative(CORE, file).startsWith(name))
      )
    })

  // Without the push part the preferences screen builds no push store; `PushDevices`,
  // which requires it, lives in its own module.
  test('{$self} reaches no push module')
    .with(['react/notification_preferences.tsx', 'vue/notification_preferences.ts'])
    .run(({ assert }, name) => {
      assertNoPath(assert, resolve(ROOT, 'src/client', name), (file) =>
        ['push_store.ts', 'inert/push.ts'].includes(relative(CORE, file))
      )
    })

  // A bell on the counts alone pays for no list, push or preferences code.
  test('{$self} reaches no list, push or preferences module')
    .with(['react/use_counts.ts', 'vue/use_counts.ts'])
    .run(({ assert }, name) => {
      assertNoPath(
        assert,
        resolve(ROOT, 'src/client', name),
        named('inbox_list', 'inbox_store', 'push_store', 'preferences_store')
      )
    })

  // The center's bell reads the counts; its panel, which reads the list, is fetched on first use.
  test('{$self} reaches the list only through its panel, imported on demand')
    .with([
      ['react/notification_center.tsx', 'react/notification_center_panel.tsx'],
      ['vue/notification_center.ts', 'vue/notification_center_panel.ts'],
    ] as const)
    .run(({ assert }, [trigger, panel]) => {
      const start = resolve(ROOT, 'src/client', trigger)
      const through = resolve(ROOT, 'src/client', panel)
      assert.notInclude(importsOf(start), through)
      assert.include(
        readFileSync(start, 'utf8'),
        `import('./${basename(panel).replace(/\.tsx?$/, '.js')}')`
      )
      assert.isNotNull(pathTo(through, named('inbox_list')))
      assertNoPath(assert, start, named('inbox_list', 'inbox_store'))
    })

  // Each component brings the texts of its own part; the union is for the barrels.
  const TEXTS = resolve(ROOT, 'src/client/ui/translations')
  const texts =
    (...names: string[]) =>
    (file: string) =>
      names.some((name) => file === resolve(TEXTS, `${name}.ts`))

  test('{$self} reaches no inbox, preferences or push texts')
    .with([
      ...toastOnly,
      'react/use_counts.ts',
      'vue/use_counts.ts',
      'react/notification_center.tsx',
      'vue/notification_center.ts',
      'parts/toasts.ts',
      'parts/counts.ts',
      'parts/item.ts',
      'parts/arrival_toasts.ts',
      'parts/alerts.ts',
      'parts/realtime.ts',
      'entries/toasts.ts',
      'entries/counts.ts',
      'entries/item.ts',
      'entries/arrival_toasts.ts',
      'entries/alerts.ts',
      'entries/realtime.ts',
    ])
    .run(({ assert }, name) => {
      const start = resolve(ROOT, 'src/client', name)
      const through = [
        resolve(ROOT, 'src/client/react/notification_center_panel.tsx'),
        resolve(ROOT, 'src/client/vue/notification_center_panel.ts'),
      ]
      assertNoPath(assert, start, texts('all', 'inbox', 'preferences', 'push'), through)
    })

  // A toast-only or bell-only app that imports its entry pays for no list, push or preferences.
  test('{$self} reaches no list, push or preferences module or texts')
    .with([
      'react/entries/toaster.ts',
      'react/entries/counts.ts',
      'vue/entries/toaster.ts',
      'vue/entries/counts.ts',
    ])
    .run(({ assert }, name) => {
      const start = resolve(ROOT, 'src/client', name)
      assertNoPath(
        assert,
        start,
        (file) =>
          named('inbox_list', 'inbox_store', 'push_store', 'preferences_store')(file) ||
          texts('all', 'inbox', 'preferences', 'push')(file)
      )
    })

  test('the toasts entry reaches no inbox module', ({ assert }) => {
    assertNoPath(assert, resolve(ROOT, 'src/client/entries/toasts.ts'), (file) =>
      relative(CORE, file).startsWith('inbox_')
    )
  })

  test('only an index imports the union of the texts', ({ assert }) => {
    const union = resolve(TEXTS, 'all.ts')
    const importers = [...walk(resolve(ROOT, 'src/client'))].filter((file) =>
      importsOf(file).includes(union)
    )
    assert.isNotEmpty(importers)
    for (const file of importers) assert.equal(basename(file), 'index.ts', relative(ROOT, file))
  })
})

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name)
    if (entry.isDirectory()) yield* walk(path)
    else if (/\.tsx?$/.test(entry.name)) yield path
  }
}

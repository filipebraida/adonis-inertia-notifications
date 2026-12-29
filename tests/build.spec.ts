import { execFile } from 'node:child_process'
import { readdir, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import { test } from '@japa/runner'
import { build } from 'tsdown'

import config from '../tsdown.config.ts'
import { BASE_URL, scratchDir } from './helpers.ts'

/** The build: a folder of its own per run (see `scratchDir`), made by the group's setup. */
let OUT_DIR: string
/** Where the documentation tells the app's Tailwind to look (`@source`). */
let CLIENT_DIR: string

/**
 * Every built file reachable from `entry` through relative imports, with
 * its source, plus the bare specifiers (packages) they import.
 */
async function reachable(entry: string, { dynamic = true }: { dynamic?: boolean } = {}) {
  const files = new Map<string, string>()
  const packages = new Set<string>()
  const pending = [entry]
  // Without the dynamic ones: only statements, at the start of a line (a
  // string that reads "import x from 'y'" is no import).
  const specifiers = dynamic
    ? /(?:import|export)\s*(?:[^'"]*?\sfrom\s*)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g
    : /^(?:import|export)\s*(?:[^'"]*?\sfrom\s*)?["']([^"']+)["']/gm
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
    OUT_DIR = fileURLToPath(await scratchDir('build-output'))
    CLIENT_DIR = join(OUT_DIR, 'src', 'client') + sep
    const cleanup = () => rm(OUT_DIR, { recursive: true, force: true })
    try {
      await build({
        ...(config as object),
        cwd: fileURLToPath(BASE_URL),
        outDir: OUT_DIR,
        config: false,
        logLevel: 'silent',
      })
    } catch (error) {
      // The cleanup below is only registered once the setup returns.
      await cleanup()
      throw error
    }
    return cleanup
  })

  /**
   * The service worker is plain JavaScript the browser runs as it is: the
   * bundler never sees it, `copy:templates` copies it next to the built
   * sources, and the provider (an entry, so it stays at `providers/`)
   * finds it there. Run here as `pnpm compile` runs it, into this build.
   */
  test('the build carries the service worker where the provider reads it', async ({ assert }) => {
    const pkg = JSON.parse(await readFile(new URL('package.json', BASE_URL), 'utf8'))
    const script: string = pkg.scripts['copy:templates']
    const args = [...script.matchAll(/"([^"]+)"|(\S+)/g)].map((m) => m[1] ?? m[2])
    assert.equal(args[0], 'copyfiles')
    assert.include(args, 'src/push/worker.js')
    assert.equal(args.at(-1), 'build')
    const copyfiles = createRequire(import.meta.url).resolve('copyfiles/copyfiles')
    await promisify(execFile)(process.execPath, [copyfiles, ...args.slice(1, -1), OUT_DIR], {
      cwd: fileURLToPath(BASE_URL),
    })
    const built = await import(
      pathToFileURL(join(OUT_DIR, 'providers/notifications_provider.js')).href
    )
    assert.equal(built.PUSH_WORKER_FILE, join(OUT_DIR, 'src', 'push', 'worker.js'))
    assert.equal(
      await readFile(built.PUSH_WORKER_FILE, 'utf8'),
      await readFile(new URL('src/push/worker.js', BASE_URL), 'utf8')
    )
    // Plain JavaScript, no imports: the browser loads it as a classic worker.
    const source = await readFile(built.PUSH_WORKER_FILE, 'utf8')
    assert.notMatch(source, /^\s*(import|export)\b/m)
    // The stubs are still copied by the same script.
    assert.include(
      await readdir(join(OUT_DIR, 'stubs', 'make', 'migration')),
      'inbox_push_subscriptions.stub'
    )
  })

  /**
   * `node ace list` loads the package's commands through the built index
   * (`./commands`). The check command finds the worker file through the
   * provider's entry, whose `import.meta.url` is right only from its own
   * file: inlined into the command's chunk it would point elsewhere.
   */
  test('the built commands index loads every command, the push ones included', async ({
    assert,
  }) => {
    const index = await import(pathToFileURL(join(OUT_DIR, 'commands/main.js')).href)
    const meta: Array<{ commandName: string }> = await index.getMetaData()
    assert.sameMembers(
      meta.map((item) => item.commandName),
      [
        'inbox:prune',
        'inbox:unsnooze',
        'inbox:send',
        'inbox:digests:send',
        'inbox:announce',
        'inbox:announcements:withdraw',
        'inbox:push:vapid',
        'inbox:push:check',
        'inbox:push:test',
        'make:inbox-notification',
      ]
    )
    for (const item of meta) assert.isNotNull(await index.getCommand(item), item.commandName)
    const check = await readFile(join(OUT_DIR, 'commands/push_check.js'), 'utf8')
    assert.include(check, '"../providers/notifications_provider.js"')
  })

  /**
   * `node ace` imports every command module of the package to list it
   * (`getMetaData()`), on every invocation, even `node ace list`. So what
   * a command module loads with itself must stay light: the inbox, the
   * push layer, the models, vine and Lucid are imported inside `run()`.
   */
  test('the command modules load nothing but @adonisjs/core and node itself', async ({
    assert,
  }) => {
    const dir = join(OUT_DIR, 'commands')
    const listed = await readdir(dir)
    const files = listed.filter((name) => name.endsWith('.js'))
    assert.includeMembers(files, ['push_check.js', 'push_test.js', 'push_vapid.js'])
    for (const name of files) {
      const { packages } = await reachable(join(dir, name), { dynamic: false })
      const heavy = [...packages].filter(
        (spec) => !spec.startsWith('node:') && !spec.startsWith('@adonisjs/core')
      )
      assert.deepEqual(heavy, [], name)
    }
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

  /**
   * The testing entry runs in Node test processes: no DOM client code, no
   * test framework at runtime.
   */
  test('the testing entry is exported and reaches no client code or test frameworks', async ({
    assert,
  }) => {
    const pkg = JSON.parse(await readFile(new URL('package.json', BASE_URL), 'utf8'))
    assert.isTrue(Object.hasOwn(pkg.exports, './testing'))
    const entry = join(OUT_DIR, 'src/testing/main.js')
    const built = await import(pathToFileURL(entry).href)
    for (const name of [
      'readToasts',
      'assertToast',
      'assertNoToasts',
      'assertSnoozed',
      'assertNotSnoozed',
      'assertMuted',
      'assertNotMuted',
      'assertPreferenceSet',
      'assertChannelPreferenceSet',
      'assertPaused',
      'assertNotPaused',
      'TestChannel',
      'fakePush',
      'createPushSubscription',
      'assertPushed',
      'assertNotPushed',
      'assertNothingPushed',
      'assertHeldForDigest',
      'assertNothingHeldForDigest',
      'assertDigestSent',
      'assertNoDigestSent',
      'assertDigestFrequency',
      'assertWithinNotificationHours',
      'assertOutsideNotificationHours',
      'sendDueDigests',
      'assertAnnouncementVisible',
      'assertAnnouncementHidden',
    ]) {
      assert.isFunction(built[name], name)
    }
    // Nothing else: a new helper is added to this list on purpose.
    assert.equal(Object.keys(built).length, 27, Object.keys(built).join(', '))
    // The types are re-exported (declarations come from the sources).
    const main = await readFile(new URL('src/testing/main.ts', BASE_URL), 'utf8')
    assert.match(main, /export type \{[^}]*\bToastData\b[^}]*\}\s*from/)
    assert.match(main, /export type \{[^}]*\bActionData\b[^}]*\}\s*from/)
    const { files, packages } = await reachable(entry)
    for (const [file] of files) {
      assert.notMatch(file, /src\/(client|inbox|http|announcements)\//, file)
    }
    // The push helpers reach the manager through what the app passes in:
    // the sender, the model and Lucid stay out of the entry.
    // So do the digest helpers: the sender, the held items' model and the
    // digest's mail stay out (only the mark a digest's message carries).
    for (const [file, source] of files) {
      assert.notMatch(
        file,
        /digest_manager|inbox_digest_item|inbox_digest_notification|render/,
        file
      )
      assert.notMatch(file, /push_manager|sender|push_subscription/, file)
      assert.notMatch(source, /\bPushSender\b/, file)
    }
    assert.deepEqual(
      [...packages].filter((name) => /^@japa\/|^react|^@adonisjs\//.test(name)),
      []
    )
  })

  // Fails if the testing entry keeps its
  // own copy of the inbox's `{name}` formatting instead of sharing it.
  test('the digest helpers format titles with the inbox’s own interpolate', async ({ assert }) => {
    const helpers = await readFile(new URL('src/testing/digests.ts', BASE_URL), 'utf8')
    const i18n = await readFile(new URL('src/i18n.ts', BASE_URL), 'utf8')
    assert.notMatch(helpers, /function interpolate\(/)
    assert.notMatch(i18n, /function interpolate\(/)
    assert.include(helpers, "import { interpolate } from '../interpolate.js'")
  })

  /**
   * The CSS ships from the package root, outside build/, so `files` and
   * `exports` must name it, and the UI foundation must not leak into the
   * client core entry as server code.
   */
  test('the stylesheets are exported and shipped from the package root', async ({ assert }) => {
    const pkg = JSON.parse(await readFile(new URL('package.json', BASE_URL), 'utf8'))
    assert.equal(pkg.exports['./theme.css'], './theme.css')
    assert.equal(pkg.exports['./shadcn.css'], './shadcn.css')
    assert.include(pkg.files, 'theme.css')
    assert.include(pkg.files, 'shadcn.css')
    assert.include(pkg.files, 'NOTICE.md')
    const theme = await readFile(new URL('theme.css', BASE_URL), 'utf8')
    const shadcn = await readFile(new URL('shadcn.css', BASE_URL), 'utf8')
    assert.include(theme, '--color-toast-surface')
    // An app sets the gap over the top toasts; site/tests/toast_position.test.ts measures it in a browser.
    assert.include(theme, 'var(--toast-offset-top, var(--toast-offset))')
    // The item's controls are placed by the theme (hover devices and touch screens).
    assert.include(theme, '.notifications-inbox-controls {')
    // The tabs and chips fade at their edges (the header).
    assert.include(theme, '.notifications-inbox-fade {')
    // On narrow screens the open panel is a sheet over the bottom of the screen: the bottom
    // toasts move to the top meanwhile, so they never cover its controls.
    assert.match(
      theme,
      /html:has\(\.notifications-inbox-panel:popover-open\)\s+\.notifications-toast-list\[data-position\^='bottom'\]/
    )
    assert.include(shadcn, '--color-toast-surface: var(--popover)')
    // The notification center follows the shadcn variables too.
    assert.include(shadcn, '--color-inbox-surface: var(--popover)')
    assert.include(shadcn, '--radius-inbox:')
    // The preferences' switches have tokens of their own.
    assert.include(theme, '--color-inbox-switch:')
    assert.include(theme, '--color-inbox-switch-checked:')
    assert.include(shadcn, '--color-inbox-switch-checked: var(--primary)')
    assert.notInclude(theme, 'iui-')
  })

  test('the UI foundation is public from the core entry and declares its packages', async ({
    assert,
  }) => {
    const pkg = JSON.parse(await readFile(new URL('package.json', BASE_URL), 'utf8'))
    // A peer: Tailwind apps already bundle it, so components share their copy.
    assert.notProperty(pkg.dependencies, 'tailwind-merge')
    assert.equal(pkg.peerDependencies['tailwind-merge'], '^3.7.1')
    assert.isTrue(pkg.peerDependenciesMeta['tailwind-merge']?.optional)
    assert.property(pkg.devDependencies, 'tailwind-merge')
    assert.property(pkg.dependencies, '@inertiaui/vanilla')
    // The icon resolver and the translations are public from the core entry.
    const core = await import(pathToFileURL(join(OUT_DIR, 'src/client/core/index.js')).href)
    for (const name of ['setTranslations', 'trans', 'setIconResolver', 'resolveIcon']) {
      assert.isFunction(core[name], name)
    }
    const { packages } = await reachable(join(OUT_DIR, 'src/client/core/index.js'))
    assert.isEmpty(
      [...packages].filter((name) => name.startsWith('node:') || name.startsWith('@adonisjs/'))
    )
    // The core (the browser alerts' badge text included) stays free of the
    // UI layer's popover package: only the components need it.
    assert.notInclude([...packages], '@inertiaui/vanilla')
  })

  /**
   * The app's Tailwind scans the built client directory (`@source`
   * `build/src/client`), so the Toaster's classes must be there as complete
   * literals, on our tokens, and the React entry must keep React itself
   * external. Only files under that directory count: a class that moved to
   * a chunk elsewhere (`build/core-*.js`) would never be generated.
   */
  test('the react entry exports the Toaster with its Tailwind classes', async ({ assert }) => {
    // react-dom (createPortal) is the app's own copy: a peer, never bundled.
    const pkg = JSON.parse(await readFile(new URL('package.json', BASE_URL), 'utf8'))
    assert.property(pkg.peerDependencies, 'react-dom')
    const entry = join(OUT_DIR, 'src/client/react/index.js')
    const built = await import(pathToFileURL(entry).href)
    assert.isFunction(built.Toaster)
    // Memoized components: React's memo objects.
    for (const name of ['NotificationItem', 'ItemGroup']) {
      assert.equal(built[name]?.$$typeof, Symbol.for('react.memo'), name)
    }
    assert.isFunction(built.InboxHeader)
    assert.isFunction(built.SelectionBar)
    assert.isFunction(built.useSelection)
    assert.isFunction(built.NotificationCenter)
    assert.isFunction(built.NotificationList)
    assert.isFunction(built.NotificationsProvider)
    assert.isFunction(built.NotificationPreferences)
    assert.isFunction(built.usePreferences)
    const { files, packages } = await reachable(entry)
    const scanned = [...files].filter(([file]) => file.startsWith(CLIENT_DIR))
    const source = scanned.map(([, code]) => code).join('\n')
    // Every client module the entry reaches is where Tailwind looks.
    for (const [file, code] of files) {
      if (file.startsWith(CLIENT_DIR)) continue
      assert.notMatch(code, /^\/\/ src\/client\//m, `client code outside the @source: ${file}`)
    }
    for (const name of [
      'notifications-toast rounded-toast border-toast-border bg-toast-surface',
      'text-toast-error',
      'hover:bg-toast-action/10',
      'notifications-toast-progress',
      'notifications-toast-list',
      // The notification center's items.
      'notifications-inbox-controls border-inbox-border',
      'bg-inbox-unread ring-inbox-surface',
      'border-inbox-accent text-inbox-accent hover:bg-inbox-accent-subtle',
      'bg-inbox-tooltip text-inbox-tooltip-foreground',
      'group-data-[read=false]/item:font-semibold',
      // The header and the selection bar.
      'notifications-inbox-fade border-inbox-border',
      'aria-selected:border-inbox-accent aria-selected:text-inbox-accent',
      'aria-pressed:border-inbox-accent aria-pressed:bg-inbox-accent-subtle',
      'border-inbox-border bg-inbox-surface text-inbox-foreground rounded-inbox',
      'accent-inbox-accent size-4 cursor-pointer',
      // The bell, the panel and its list.
      'bg-inbox-badge text-inbox-badge-foreground',
      'notifications-inbox-panel border-inbox-border bg-inbox-surface',
      'notifications-inbox-panel-body flex min-h-0 flex-1 flex-col',
      'min-h-0 flex-1 overflow-y-auto overscroll-contain',
      'border-inbox-accent bg-inbox-surface text-inbox-accent',
      'divide-inbox-border divide-y',
      // The list page.
      'bg-inbox-surface sticky bottom-[var(--inbox-sticky-bottom,0px)] z-20',
      'border-inbox-border sticky top-[var(--inbox-sticky-top,0px)] z-10',
      'sticky top-[var(--inbox-sticky-top,0px)] z-20 flex h-0 justify-center',
      // The preferences table and the pause.
      'group/switch bg-inbox-switch aria-checked:bg-inbox-switch-checked',
      'group-aria-checked/switch:translate-x-4',
      'bg-inbox-control-hover text-inbox-foreground mx-4 mt-1 mb-2 flex',
    ]) {
      assert.include(source, name)
    }
    assert.notInclude(source, 'iui-')
    for (const name of ['react', 'react-dom', 'react/jsx-runtime']) {
      assert.include([...packages], name)
    }
    assert.isEmpty(
      [...packages].filter((name) => name.startsWith('node:') || name.startsWith('@adonisjs/'))
    )
    for (const [file] of files) {
      assert.notMatch(file, /src\/(inbox|http|realtime|toast)\//, file)
    }
  })

  /**
   * The Vue entry: its own subpath, Vue and its Inertia adapter
   * as optional peers kept external, nothing of React. The core it shares
   * with `./client` and `./react` is one chunk, so `toast` and the stores'
   * facade are one object whichever entry an app imports.
   */
  test('the vue entry keeps Vue external, never reaches React and shares the core', async ({
    assert,
  }) => {
    const pkg = JSON.parse(await readFile(new URL('package.json', BASE_URL), 'utf8'))
    assert.deepEqual(pkg.exports['./vue'], {
      types: './build/src/client/vue/index.d.ts',
      default: './build/src/client/vue/index.js',
    })
    for (const name of ['vue', '@inertiajs/vue3']) {
      assert.property(pkg.peerDependencies, name)
      assert.isTrue(pkg.peerDependenciesMeta[name]?.optional, name)
      assert.property(pkg.devDependencies, name)
    }
    assert.equal(pkg.peerDependencies.vue, '^3.5.0')
    assert.equal(pkg.peerDependencies['@inertiajs/vue3'], '^3.11.0')

    const entry = join(OUT_DIR, 'src/client/vue/index.js')
    const built = await import(pathToFileURL(entry).href)
    assert.isFunction(built.initNotifications)
    assert.isFunction(built.useNotifications)
    // Components made with defineComponent: options objects with a setup.
    for (const name of ['Toaster', 'Tooltip', 'NotificationsProvider']) {
      assert.isFunction(built[name]?.setup, name)
    }
    const react = await import(pathToFileURL(join(OUT_DIR, 'src/client/react/index.js')).href)
    const core = await import(pathToFileURL(join(OUT_DIR, 'src/client/core/index.js')).href)
    assert.strictEqual(built.toast, react.toast)
    assert.strictEqual(built.runAction, react.runAction)
    assert.strictEqual(built.setTranslations, core.setTranslations)
    assert.strictEqual(built.getNotificationsClient, core.getNotificationsClient)

    const { files, packages } = await reachable(entry)
    for (const name of ['vue', '@inertiajs/vue3']) assert.include([...packages], name)
    assert.isEmpty(
      [...packages].filter(
        (name) =>
          /^react($|[-/])|^@inertiajs\/react/.test(name) ||
          name.startsWith('node:') ||
          name.startsWith('@adonisjs/')
      )
    )
    for (const [file, code] of files) {
      if (file.startsWith(CLIENT_DIR)) continue
      assert.notMatch(code, /^\/\/ src\/client\//m, `client code outside the @source: ${file}`)
    }
    // The Toaster's classes come from the one class file, under the @source.
    const source = [...files]
      .filter(([file]) => file.startsWith(CLIENT_DIR))
      .map(([, code]) => code)
      .join('\n')
    assert.include(source, 'notifications-toast rounded-toast border-toast-border bg-toast-surface')
  })

  test('the react entry never reaches Vue, and the client entry neither framework', async ({
    assert,
  }) => {
    const react = await reachable(join(OUT_DIR, 'src/client/react/index.js'))
    assert.isEmpty([...react.packages].filter((name) => /^vue($|\/)|^@inertiajs\/vue3/.test(name)))
    assert.isEmpty(
      [...react.files.keys()].filter((file) => file.includes(`${sep}client${sep}vue${sep}`))
    )
    const client = await reachable(join(OUT_DIR, 'src/client/core/index.js'))
    assert.isEmpty(
      [...client.packages].filter((name) =>
        /^vue($|\/)|^@inertiajs\/(vue3|react)|^react($|[-/])/.test(name)
      )
    )
  })

  /**
   * Tailwind only scans `build/src/client`: a chunk that holds client code
   * anywhere else, the build root above all, takes its classes out of reach.
   */
  test('every client chunk is under build/src/client', async ({ assert }) => {
    const files = await readdir(OUT_DIR, { recursive: true })
    const outside: string[] = []
    for (const name of files.filter((file) => file.endsWith('.js'))) {
      const file = join(OUT_DIR, name)
      if (file.startsWith(CLIENT_DIR)) continue
      if (/^\/\/ src\/client\//m.test(await readFile(file, 'utf8'))) outside.push(name)
    }
    assert.deepEqual(outside, [])
    // And the scan itself sees client code at all.
    const client = await readdir(CLIENT_DIR, { recursive: true })
    assert.include(
      client.map((name) => name.replaceAll('\\', '/')),
      'ui/classes.js'
    )
  })

  test('every exported module is in the build', async ({ assert }) => {
    const pkg = JSON.parse(await readFile(new URL('package.json', BASE_URL), 'utf8'))
    const missing: string[] = []
    for (const [subpath, target] of Object.entries<string | Record<string, string>>(pkg.exports)) {
      const file = typeof target === 'string' ? target : target.default
      if (!file.startsWith('./build/')) continue
      const path = join(OUT_DIR, file.slice('./build/'.length))
      if (!(await readFile(path, 'utf8').catch(() => null))) missing.push(`${subpath}: ${file}`)
    }
    assert.deepEqual(missing, [])
  })

  /**
   * Declarations are emitted by tsc from the sources; a `.ts` specifier
   * there fails to resolve in consumer projects. Emitted here, as
   * `pnpm compile` does, so the check never depends on an earlier build.
   */
  test('emitted declarations of the client import with .js specifiers', async ({ assert }) => {
    const dts = join(OUT_DIR, 'dts')
    const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc')
    await promisify(execFile)(
      process.execPath,
      [tsc, '-p', 'tsconfig.build.json', '--emitDeclarationOnly', '--declaration', '--outDir', dts],
      { cwd: fileURLToPath(BASE_URL) }
    )
    // The build's own config is not part of the package (`pnpm compile` uses
    // the same tsconfig.build.json), neither in the bundle nor in the types.
    for (const dir of [OUT_DIR, dts]) {
      const shipped = await readdir(dir, { recursive: true })
      assert.deepEqual(
        shipped.filter((name) => /(^|[\\/])tsdown\.config\./.test(name)),
        [],
        dir
      )
    }
    const root = join(dts, 'src', 'client')
    const entries = await readdir(root, { recursive: true })
    const declarations = entries.filter((name) => name.endsWith('.d.ts'))
    assert.includeMembers(
      declarations.map((name) => relative(root, join(root, name)).replaceAll('\\', '/')),
      ['core/index.d.ts', 'react/index.d.ts', 'vue/index.d.ts']
    )
    // Every `types` of the exports map is emitted.
    const pkg = JSON.parse(await readFile(new URL('package.json', BASE_URL), 'utf8'))
    const missing: string[] = []
    for (const [subpath, target] of Object.entries<string | Record<string, string>>(pkg.exports)) {
      if (typeof target === 'string' || !target.types) continue
      const path = join(dts, target.types.slice('./build/'.length))
      if (!(await readFile(path, 'utf8').catch(() => null)))
        missing.push(`${subpath}: ${target.types}`)
    }
    assert.deepEqual(missing, [])
    for (const name of declarations) {
      const source = await readFile(join(root, name), 'utf8')
      assert.notMatch(source, /from\s+['"]\.[^'"]*\.ts['"]/, name)
    }
  })
})

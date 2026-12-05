import { createApp, createSSRApp, nextTick, type App, type Component, type VNode } from 'vue'
import { renderToString } from 'vue/server-renderer'

/**
 * How the Vue layer is tested: no testing library of Vue (decision 16).
 * `mountVue` mounts with `createApp`, `renderVueToString` renders as a
 * server would (no `window`, no `document`), `hydrateVue` hydrates that
 * markup with `createSSRApp` and hands back every warning Vue reported.
 * Queries and events come from `@testing-library/dom`.
 */

type Root = Component | (() => VNode | VNode[] | null)

/**
 * happy-dom 16 wraps every `<select>` in a Proxy and keeps the Proxy in its
 * parent's child list, while `nextSibling`/`previousSibling` run on the
 * unwrapped element, which they then cannot find there: a select has no
 * siblings (`undefined`). Browsers have no such thing, and Vue's hydration
 * walks the siblings: a select followed by anything (a `v-if` comment, the
 * frequency menu's reason) would mismatch here only. The two getters find
 * the select by a mark the Proxy passes through (symbols reach the target).
 */
function fixSelectSiblings() {
  const Select = (globalThis as { HTMLSelectElement?: { prototype: object } }).HTMLSelectElement
  if (!Select) return
  const mark = Symbol('select')
  const sibling = (offset: number) =>
    function (this: Node & { [mark]?: object }) {
      const own = (this[mark] ??= {})
      const siblings = [...(this.parentNode?.childNodes ?? [])]
      const index = siblings.findIndex(
        (node) => node === this || (node as { [mark]?: object })[mark] === own
      )
      return index === -1 ? null : (siblings[index + offset] ?? null)
    }
  Object.defineProperty(Select.prototype, 'nextSibling', { configurable: true, get: sibling(1) })
  Object.defineProperty(Select.prototype, 'previousSibling', {
    configurable: true,
    get: sibling(-1),
  })
}
fixSelectSiblings()

/**
 * The DOM globals happy-dom adds that a real Node server has none of: a
 * render that reads one of them passes here only if it is removed.
 */
const DOM_GLOBALS = [
  'window',
  'document',
  'HTMLElement',
  'Element',
  'Node',
  'location',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'IntersectionObserver',
  'MutationObserver',
  'ResizeObserver',
  'getComputedStyle',
  'matchMedia',
  'localStorage',
  'sessionStorage',
] as const

/** Runs `fn` as if on a server: none of the DOM globals (`DOM_GLOBALS`). */
export async function withoutWindow<T>(fn: () => T | Promise<T>): Promise<T> {
  const removed: Array<[string, PropertyDescriptor]> = []
  for (const name of DOM_GLOBALS) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
    if (!descriptor) continue
    removed.push([name, descriptor])
    Reflect.deleteProperty(globalThis, name)
  }
  try {
    if (typeof document !== 'undefined') throw new Error('document is still defined')
    return await fn()
  } finally {
    for (const [name, descriptor] of removed) Object.defineProperty(globalThis, name, descriptor)
  }
}

/**
 * Vue's warnings of one app: a test that expects some takes them
 * (`takeWarnings()`); any left when the app unmounts fails the test.
 */
export interface Warned {
  /** Every warning or error Vue reported, not yet taken. */
  warnings: string[]
  /** Hands the warnings over to the test (which asserts on them) and clears them. */
  takeWarnings(): string[]
}

function warned(): Warned {
  const warnings: string[] = []
  return { warnings, takeWarnings: () => warnings.splice(0) }
}

/** Throws when an app ends with warnings its test did not take. */
export function assertNoWarnings(name: string, warnings: readonly string[]) {
  if (warnings.length > 0) {
    throw new Error(
      `${name} ended with Vue warnings the test did not take:\n${warnings.join('\n')}`
    )
  }
}

function rootOf(root: Root): Component {
  return typeof root === 'function' && !('setup' in root) && !('render' in root)
    ? { render: root as () => VNode }
    : (root as Component)
}

/** Collects Vue's warnings and errors of `app`, and those it logs to the console. */
function collect(app: App, warnings: string[]) {
  app.config.warnHandler = (message) => void warnings.push(message)
  app.config.errorHandler = (error) => void warnings.push(`error: ${String(error)}`)
}

function captureConsole(warnings: string[]) {
  const { error, warn } = console
  console.error = (...args: unknown[]) => void warnings.push(args.map(String).join(' '))
  console.warn = (...args: unknown[]) => void warnings.push(args.map(String).join(' '))
  return () => {
    console.error = error
    console.warn = warn
  }
}

/**
 * The server's markup of `root`, rendered without `window` or `document`.
 * Throws if Vue warned (a server render has no test to hand them to).
 */
export async function renderVueToString(root: Root, setup?: (app: App) => void): Promise<string> {
  return withoutWindow(async () => {
    const app = createSSRApp(rootOf(root))
    const warnings: string[] = []
    app.config.warnHandler = (message) => void warnings.push(message)
    setup?.(app)
    const html = await renderToString(app)
    assertNoWarnings('A server render', warnings)
    return html
  })
}

export interface Hydrated extends Warned {
  container: HTMLElement
  app: App
  /** Unmounts; throws if Vue warned and the test took nothing. */
  unmount(): void
}

const hydrated = new Set<Hydrated>()

/**
 * Hydrates `html` with `root`; Vue's warnings (mismatches included, and
 * what it logs to the console a macrotask later) are collected.
 */
export async function hydrateVue(
  html: string,
  root: Root,
  setup?: (app: App) => void
): Promise<Hydrated> {
  const container = document.createElement('div')
  document.body.append(container)
  container.innerHTML = html
  const record = warned()
  const app = createSSRApp(rootOf(root))
  collect(app, record.warnings)
  setup?.(app)
  const restore = captureConsole(record.warnings)
  try {
    app.mount(container)
    await flush()
  } finally {
    restore()
  }
  const handle: Hydrated = {
    ...record,
    container,
    app,
    unmount() {
      if (!hydrated.delete(handle)) return
      app.unmount()
      container.remove()
      assertNoWarnings('A hydrated app', record.warnings)
    },
  }
  hydrated.add(handle)
  return handle
}

export interface MountedVue extends Warned {
  container: HTMLElement
  app: App
  /** Unmounts; throws if Vue warned and the test took nothing. */
  unmount(): void
}

const mounted = new Set<MountedVue>()

/** Mounts `root` in a fresh container in the document (client side, no hydration). */
export function mountVue(root: Root, setup?: (app: App) => void): MountedVue {
  const container = document.createElement('div')
  document.body.append(container)
  const record = warned()
  const app = createApp(rootOf(root))
  app.config.warnHandler = (message) => void record.warnings.push(message)
  setup?.(app)
  // An error thrown while mounting reaches the test, once Vue is done: taken
  // by an error handler during the mount, thrown after it. Rethrown by Vue
  // itself (its development build does without a handler), a throw in a
  // setup skips the reset of Vue's current instance, which then stays set
  // for every later test (a composable outside a component would pass).
  let failed: { error: unknown } | null = null
  const own = app.config.errorHandler
  if (!own) app.config.errorHandler = (error) => void (failed ??= { error })
  try {
    app.mount(container)
  } catch (error) {
    failed ??= { error }
  }
  if (!own) app.config.errorHandler = undefined
  if (failed) {
    try {
      app.unmount()
    } catch {
      // Only the mount's own error matters.
    }
    container.remove()
    throw (failed as { error: unknown }).error
  }
  const handle: MountedVue = {
    ...record,
    container,
    app,
    unmount() {
      if (!mounted.delete(handle)) return
      app.unmount()
      container.remove()
      assertNoWarnings('A mounted app', record.warnings)
    },
  }
  mounted.add(handle)
  return handle
}

/**
 * Unmounts every app `mountVue` and `hydrateVue` left (a teardown, as
 * testing-library's `cleanup`), then fails the test if any of them ended
 * with Vue warnings the test did not take.
 */
export function cleanupVue() {
  const left: string[] = []
  for (const handle of [...mounted, ...hydrated]) {
    try {
      handle.unmount()
    } catch (error) {
      left.push(String(error))
    }
  }
  if (left.length > 0) throw new Error(left.join('\n'))
}

/** Lets Vue flush: a microtask, the scheduler and a macrotask for timers at 0. */
export async function flush() {
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}

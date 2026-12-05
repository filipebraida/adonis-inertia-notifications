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

/** Runs `fn` as if on a server: no `window` and no `document` globals. */
export async function withoutWindow<T>(fn: () => T | Promise<T>): Promise<T> {
  const names = ['window', 'document'] as const
  const descriptors = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name)!)
  for (const name of names) Reflect.deleteProperty(globalThis, name)
  try {
    if (typeof document !== 'undefined') throw new Error('document is still defined')
    return await fn()
  } finally {
    names.forEach((name, index) => Object.defineProperty(globalThis, name, descriptors[index]))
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

/** The server's markup of `root`, rendered without `window` or `document`. */
export async function renderVueToString(root: Root, setup?: (app: App) => void): Promise<string> {
  return withoutWindow(async () => {
    const app = createSSRApp(rootOf(root))
    setup?.(app)
    return renderToString(app)
  })
}

export interface Hydrated {
  container: HTMLElement
  /** Every warning or error Vue reported while hydrating and right after. */
  warnings: string[]
  app: App
  unmount(): void
}

/** Hydrates `html` with `root`; Vue's warnings (mismatches included) are collected. */
export async function hydrateVue(
  html: string,
  root: Root,
  setup?: (app: App) => void
): Promise<Hydrated> {
  const container = document.createElement('div')
  document.body.append(container)
  container.innerHTML = html
  const warnings: string[] = []
  const app = createSSRApp(rootOf(root))
  collect(app, warnings)
  setup?.(app)
  const restore = captureConsole(warnings)
  try {
    app.mount(container)
    await nextTick()
  } finally {
    restore()
  }
  return {
    container,
    warnings,
    app,
    unmount() {
      app.unmount()
      container.remove()
    },
  }
}

export interface MountedVue {
  container: HTMLElement
  app: App
  /** Warnings Vue reported (its warn handler). */
  warnings: string[]
  unmount(): void
}

const mounted = new Set<MountedVue>()

/** Mounts `root` in a fresh container in the document (client side, no hydration). */
export function mountVue(root: Root, setup?: (app: App) => void): MountedVue {
  const container = document.createElement('div')
  document.body.append(container)
  const warnings: string[] = []
  const app = createApp(rootOf(root))
  // Warnings only: an error thrown while mounting reaches the test (Vue's
  // development build rethrows it without an error handler).
  app.config.warnHandler = (message) => void warnings.push(message)
  setup?.(app)
  try {
    app.mount(container)
  } catch (error) {
    container.remove()
    throw error
  }
  const handle: MountedVue = {
    container,
    app,
    warnings,
    unmount() {
      if (!mounted.delete(handle)) return
      app.unmount()
      container.remove()
    },
  }
  mounted.add(handle)
  return handle
}

/** Unmounts every app `mountVue` mounted (a teardown, as testing-library's `cleanup`). */
export function cleanupVue() {
  for (const handle of [...mounted]) handle.unmount()
}

/** Lets Vue flush: a microtask, the scheduler and a macrotask for timers at 0. */
export async function flush() {
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}

import { act, cleanup, render } from '@testing-library/react'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString as reactToString } from 'react-dom/server'
import {
  createApp,
  createSSRApp,
  defineComponent,
  h,
  shallowRef,
  type App,
  type Component,
} from 'vue'
import { renderToString as vueToString } from 'vue/server-renderer'

import * as reactEntry from '../../../src/client/react/index.ts'
import * as vueEntry from '../../../src/client/vue/index.ts'
import { assertNoWarnings, flush, withoutWindow } from '../vue/harness.ts'

/**
 * One scenario suite, both frameworks (decision 12): a scenario names a
 * component of the public entries (`'Toaster'`) and framework-neutral props
 * (plain data: no elements, no components, no render props), and asserts on
 * the DOM with `@testing-library/dom`. Anything framework-specific (slots,
 * render props, components as props) stays in that framework's own spec.
 *
 * ```ts
 * for (const fw of frameworks) {
 *   test(`${fw.name}: …`, async () => {
 *     const view = await fw.mount('Toaster', { position: 'top-center' })
 *     await fw.act(() => toast('Hi'))
 *     …
 *     await view.unmount()
 *   })
 * }
 * ```
 */

/** The `NotificationsProvider` props a scenario may wrap the component in. */
export interface ProviderProps {
  page?: { url: string; props: Record<string, unknown> } | null
  sharedProp?: string
  now?: number
  timeZone?: string
  labels?: Record<string, unknown>
  locale?: string
}

export interface Mounted {
  /** Where the component was mounted (portaled content, such as the toasts, is elsewhere). */
  container: HTMLElement
  /**
   * Renders the component again with these props (all of them, not a
   * patch), and the provider with `provider` when given (else as mounted).
   */
  update(props: Record<string, unknown>, provider?: ProviderProps): Promise<void>
  unmount(): Promise<void>
}

export interface MountOptions {
  into?: HTMLElement
  after?: () => void
}

export interface Framework {
  name: 'react' | 'vue'
  /**
   * Mounts a component of the entry in the document, inside the provider
   * when given. `into`: an element of the app's layout its container goes
   * into (else the body). `after`: runs in the task of the mount, right
   * after the first render and its effects, before any timer (Inertia
   * fires a visit's page event there).
   */
  mount(
    component: string,
    props: Record<string, unknown>,
    provider?: ProviderProps,
    opts?: MountOptions
  ): Promise<Mounted>
  /** The server's markup, rendered without `window` or `document`. */
  renderToString(
    component: string,
    props: Record<string, unknown>,
    provider?: ProviderProps
  ): Promise<string>
  /** Hydrates `html`; the warnings the framework reported (a mismatch included). */
  hydrate(
    html: string,
    component: string,
    props: Record<string, unknown>,
    provider?: ProviderProps
  ): Promise<{ warnings: string[]; unmount(): void }>
  /** Runs `fn` (a store change, an event) and lets the framework render what follows. */
  act(fn: () => unknown): Promise<void>
}

function reactTree(component: string, props: Record<string, unknown>, provider?: ProviderProps) {
  const Component = (reactEntry as unknown as Record<string, ComponentType<object>>)[component]
  if (!Component) throw new Error(`./react has no ${component}`)
  const node: ReactNode = createElement(Component, props)
  return provider
    ? createElement(
        reactEntry.NotificationsProvider,
        { page: null, ...provider } as reactEntry.NotificationsProviderProps,
        node
      )
    : node
}

/**
 * What React logged to `console.error` while the driver rendered (mount,
 * update, act, unmount): the cleanup fails on it, as on Vue's warnings.
 * Still passed on to whatever `console.error` was, so a test's own spy sees it.
 */
const reactErrors: string[] = []

/**
 * Takes the React-side errors a scenario expects (all of them, or those
 * matching `pattern`) out of what the cleanup checks, and returns them.
 * The rest still fails the cleanup.
 */
export function takeReactErrors(pattern?: RegExp): string[] {
  const taken: string[] = []
  for (let i = 0; i < reactErrors.length;) {
    if (!pattern || pattern.test(reactErrors[i])) taken.push(...reactErrors.splice(i, 1))
    else i++
  }
  return taken
}

async function capturing(fn: () => unknown) {
  const outer = console.error
  console.error = (...args: unknown[]) => {
    reactErrors.push(args.map(String).join(' '))
    outer(...args)
  }
  try {
    await fn()
  } finally {
    console.error = outer
  }
}

const react: Framework = {
  name: 'react',
  async mount(component, props, provider, opts = {}) {
    let view: Pick<ReturnType<typeof render>, 'container' | 'rerender' | 'unmount'> | undefined
    const container = opts.into ? opts.into.appendChild(document.createElement('div')) : undefined
    const draw = () => {
      const tree = reactTree(component, props, provider)
      view = container ? render(tree, { container }) : render(tree)
    }
    const after = opts.after
    await capturing(async () => {
      if (after) {
        // `render` acts on its own (effects included), in this task.
        draw()
        await act(async () => after())
      } else {
        await act(async () => draw())
      }
    })
    return {
      container: view!.container,
      async update(next, nextProvider) {
        if (nextProvider) provider = nextProvider
        await capturing(() => act(async () => view!.rerender(reactTree(component, next, provider))))
      },
      async unmount() {
        await capturing(() => act(async () => view!.unmount()))
        view!.container.remove()
      },
    }
  },
  async renderToString(component, props, provider) {
    return withoutWindow(() => reactToString(reactTree(component, props, provider)))
  },
  async hydrate(html, component, props, provider) {
    const container = document.createElement('div')
    document.body.append(container)
    container.innerHTML = html
    const warnings: string[] = []
    const original = console.error
    console.error = (...args: unknown[]) => void warnings.push(args.map(String).join(' '))
    let root: ReturnType<typeof hydrateRoot> | undefined
    try {
      await act(async () => {
        root = hydrateRoot(container, reactTree(component, props, provider), {
          onRecoverableError: (error) => void warnings.push(String(error)),
        })
      })
    } finally {
      console.error = original
    }
    return {
      warnings,
      unmount() {
        void act(() => root!.unmount())
        container.remove()
      },
    }
  },
  async act(fn) {
    await capturing(() =>
      act(async () => {
        await fn()
      })
    )
  },
}

function vueComponent(component: string): Component {
  const found = (vueEntry as unknown as Record<string, Component>)[component]
  if (!found) throw new Error(`./vue has no ${component}`)
  return found
}

/** A root rendering the component from a props ref, inside the provider when given. */
function vueRoot(component: string, props: Record<string, unknown>, provider?: ProviderProps) {
  const target = vueComponent(component)
  const current = shallowRef(props)
  const wrapper = shallowRef(provider)
  const root = defineComponent({
    setup: () => () => {
      const node = h(target, current.value)
      const providerProps = { page: null, ...wrapper.value } as Record<string, unknown>
      return wrapper.value
        ? h(vueEntry.NotificationsProvider as Component, providerProps, () => node)
        : node
    },
  })
  return { root, current, wrapper }
}

const settle = flush

/** The Vue apps a scenario mounted or hydrated, each with the warnings Vue reported. */
const mountedVue = new Set<{ app: App; container: HTMLElement; warnings: string[] }>()

/** Unmounts one Vue app; throws if it ended with warnings (`warnings` of `hydrate` are the test's). */
function unmountVue(entry: { app: App; container: HTMLElement; warnings: string[] }) {
  if (!mountedVue.delete(entry)) return
  entry.app.unmount()
  entry.container.remove()
  assertNoWarnings('A Vue app of the driver', entry.warnings)
}

const vue: Framework = {
  name: 'vue',
  async mount(component, props, provider, opts = {}) {
    const { root, current, wrapper } = vueRoot(component, props, provider)
    const container = document.createElement('div')
    ;(opts.into ?? document.body).append(container)
    const app = createApp(root)
    const entry = { app, container, warnings: [] as string[] }
    app.config.warnHandler = (message) => void entry.warnings.push(message)
    app.mount(container)
    mountedVue.add(entry)
    opts.after?.()
    await settle()
    return {
      container,
      async update(next, nextProvider) {
        if (nextProvider) wrapper.value = nextProvider
        current.value = next
        await settle()
      },
      async unmount() {
        unmountVue(entry)
        await settle()
      },
    }
  },
  async renderToString(component, props, provider) {
    const { root } = vueRoot(component, props, provider)
    const app = createSSRApp(root)
    const warnings: string[] = []
    app.config.warnHandler = (message) => void warnings.push(message)
    const html = await withoutWindow(() => vueToString(app))
    assertNoWarnings("The driver's Vue server render", warnings)
    return html
  },
  async hydrate(html, component, props, provider) {
    const { root } = vueRoot(component, props, provider)
    const container = document.createElement('div')
    document.body.append(container)
    container.innerHTML = html
    // Handed to the test, which asserts on them: not checked again at unmount.
    const warnings: string[] = []
    const app = createSSRApp(root)
    app.config.warnHandler = (message) => void warnings.push(message)
    app.config.errorHandler = (error) => void warnings.push(`error: ${String(error)}`)
    const { error, warn } = console
    console.error = (...args: unknown[]) => void warnings.push(args.map(String).join(' '))
    console.warn = (...args: unknown[]) => void warnings.push(args.map(String).join(' '))
    try {
      app.mount(container)
      await settle()
    } finally {
      console.error = error
      console.warn = warn
    }
    // Warnings after the hydration (the test's own steps) fail the cleanup.
    const entry = { app, container, warnings: [] as string[] }
    app.config.warnHandler = (message) => void entry.warnings.push(message)
    mountedVue.add(entry)
    return {
      warnings,
      unmount() {
        unmountVue(entry)
      },
    }
  },
  async act(fn) {
    await fn()
    await settle()
  },
}

export const frameworks: Framework[] = [react, vue]

/**
 * Unmounts whatever a scenario left mounted, in both frameworks (a group
 * teardown), then fails the test if a Vue app ended with warnings or React
 * logged an error.
 */
export function cleanupFrameworks() {
  cleanup()
  const left: string[] = []
  if (reactErrors.length > 0) {
    left.push(`React logged errors the test did not take:\n${reactErrors.splice(0).join('\n')}`)
  }
  for (const entry of [...mountedVue]) {
    try {
      unmountVue(entry)
    } catch (error) {
      left.push(String(error))
    }
  }
  if (left.length > 0) throw new Error(left.join('\n'))
}

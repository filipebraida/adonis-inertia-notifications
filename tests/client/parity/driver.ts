import { act, cleanup, render } from '@testing-library/react'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString as reactToString } from 'react-dom/server'
import {
  createApp,
  createSSRApp,
  defineComponent,
  h,
  nextTick,
  shallowRef,
  type App,
  type Component,
} from 'vue'
import { renderToString as vueToString } from 'vue/server-renderer'

import * as reactEntry from '../../../src/client/react/index.ts'
import * as vueEntry from '../../../src/client/vue/index.ts'
import { withoutWindow } from '../vue/harness.ts'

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
  /** Renders the component again with these props (all of them, not a patch). */
  update(props: Record<string, unknown>): Promise<void>
  unmount(): Promise<void>
}

export interface Framework {
  name: 'react' | 'vue'
  /** Mounts a component of the entry in the document, inside the provider when given. */
  mount(
    component: string,
    props: Record<string, unknown>,
    provider?: ProviderProps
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

const react: Framework = {
  name: 'react',
  async mount(component, props, provider) {
    let view: ReturnType<typeof render> | undefined
    await act(async () => {
      view = render(reactTree(component, props, provider))
    })
    return {
      container: view!.container,
      async update(next) {
        await act(async () => view!.rerender(reactTree(component, next, provider)))
      },
      async unmount() {
        await act(async () => view!.unmount())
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
    await act(async () => {
      await fn()
    })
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
  const root = defineComponent({
    setup: () => () => {
      const node = h(target, current.value)
      const providerProps = { page: null, ...provider } as Record<string, unknown>
      return provider
        ? h(vueEntry.NotificationsProvider as Component, providerProps, () => node)
        : node
    },
  })
  return { root, current }
}

async function settle() {
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}

const mountedVue = new Set<{ app: App; container: HTMLElement }>()

const vue: Framework = {
  name: 'vue',
  async mount(component, props, provider) {
    const { root, current } = vueRoot(component, props, provider)
    const container = document.createElement('div')
    document.body.append(container)
    const app = createApp(root)
    app.mount(container)
    const entry = { app, container }
    mountedVue.add(entry)
    await settle()
    return {
      container,
      async update(next) {
        current.value = next
        await settle()
      },
      async unmount() {
        if (!mountedVue.delete(entry)) return
        app.unmount()
        container.remove()
        await settle()
      },
    }
  },
  async renderToString(component, props, provider) {
    const { root } = vueRoot(component, props, provider)
    return withoutWindow(() => vueToString(createSSRApp(root)))
  },
  async hydrate(html, component, props, provider) {
    const { root } = vueRoot(component, props, provider)
    const container = document.createElement('div')
    document.body.append(container)
    container.innerHTML = html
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
    return {
      warnings,
      unmount() {
        app.unmount()
        container.remove()
      },
    }
  },
  async act(fn) {
    await fn()
    await settle()
  },
}

export const frameworks: Framework[] = [react, vue]

/** Unmounts whatever a scenario left mounted, in both frameworks (a group teardown). */
export function cleanupFrameworks() {
  cleanup()
  for (const { app, container } of [...mountedVue]) {
    app.unmount()
    container.remove()
  }
  mountedVue.clear()
}

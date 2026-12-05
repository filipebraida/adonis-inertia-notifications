import { test } from '@japa/runner'
import { fireEvent } from '@testing-library/dom'
import {
  Suspense,
  Teleport,
  createApp,
  defineAsyncComponent,
  defineComponent,
  getCurrentInstance,
  h,
  nextTick,
  onMounted,
  ref,
  useId,
  version,
} from 'vue'

import { NotificationsProvider } from '../../../src/client/vue/index.ts'
import { startsFromServer } from '../../../src/client/vue/provider.ts'
import { hydrateVue, renderVueToString } from './harness.ts'

/**
 * The Vue facts the layer builds on, checked in this runner before any of
 * it depends on them (they came from memory in the survey).
 */
test.group('Vue in this runner', () => {
  test('the runner loads Vue 3.5 or newer, the development build', ({ assert }) => {
    const [major, minor] = version.split('.').map(Number)
    assert.isTrue(major > 3 || (major === 3 && minor >= 5), version)
    // Only the development build reports hydration mismatches in detail.
    assert.notEqual(process.env.NODE_ENV, 'production')
  })

  test('(a) a hydration with different markup warns, and the harness catches it', async ({
    assert,
  }) => {
    const Text = defineComponent({
      props: { word: { type: String, required: true } },
      setup: (props) => () => h('p', props.word),
    })
    const html = await renderVueToString(() => h(Text, { word: 'server' }))
    assert.equal(html, '<p>server</p>')
    const { takeWarnings, container, unmount } = await hydrateVue(html, () =>
      h(Text, { word: 'browser' })
    )
    // The detailed warning, then the console's summary.
    const warnings = takeWarnings()
    assert.lengthOf(warnings, 2)
    assert.match(warnings[0], /Hydration text content mismatch/)
    assert.match(warnings[1], /Hydration completed but contains mismatches/)
    // Vue patches the text to the browser's.
    assert.equal(container.textContent, 'browser')
    unmount()
  })

  test('(b) data-allow-mismatch="text" silences a text mismatch', async ({ assert }) => {
    const Time = defineComponent({
      props: { at: { type: String, required: true } },
      setup: (props) => () => h('time', { 'data-allow-mismatch': 'text' }, props.at),
    })
    const html = await renderVueToString(() => h(Time, { at: '5 min' }))
    const { warnings, container, unmount } = await hydrateVue(html, () => h(Time, { at: '6 min' }))
    assert.deepEqual(warnings, [])
    assert.equal(container.textContent, '6 min')
    unmount()
  })

  test('(c) useId gives the same id on the server and in the hydration', async ({ assert }) => {
    const seen: string[] = []
    const Labelled = defineComponent({
      setup() {
        const id = useId()
        seen.push(id)
        return () => h('div', [h('span', { id }, 'Name'), h('input', { 'aria-labelledby': id })])
      },
    })
    const Twice = () => h('div', [h(Labelled), h(Labelled)])
    const html = await renderVueToString(Twice)
    const { warnings, unmount } = await hydrateVue(html, Twice)
    assert.deepEqual(warnings, [])
    assert.lengthOf(seen, 4)
    assert.deepEqual(seen.slice(0, 2), seen.slice(2))
    assert.notEqual(seen[0], seen[1])
    unmount()
  })

  test('(d) a Teleport into a detached element mounts and follows it to a new parent', async ({
    assert,
  }) => {
    const host = document.createElement('div')
    const shown = ref(false)
    const App = defineComponent({
      setup() {
        onMounted(() => (shown.value = true))
        return () =>
          h('div', [
            h('span', 'in place'),
            shown.value ? h(Teleport, { to: host }, [h('p', { id: 'moved' }, 'teleported')]) : null,
          ])
      },
    })
    const container = document.createElement('div')
    document.body.append(container)
    const app = createApp(App)
    app.mount(container)
    await nextTick()
    assert.equal(host.querySelector('#moved')?.textContent, 'teleported')
    assert.isNull(container.querySelector('#moved'))
    // The host moves under a modal dialog: the teleported content moves with it.
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    dialog.append(host)
    assert.equal(dialog.querySelector('#moved')?.textContent, 'teleported')
    app.unmount()
    assert.isNull(host.querySelector('#moved'))
    container.remove()
    dialog.remove()
  })

  test('(e) createApp(...).mount() under happy-dom receives native events', async ({ assert }) => {
    const events: string[] = []
    const App = defineComponent({
      setup() {
        const count = ref(0)
        return () =>
          h('div', { onFocusin: () => events.push('focusin') }, [
            h(
              'button',
              {
                onClick: (event: MouseEvent) => {
                  events.push(`click:${event.button}:${event instanceof MouseEvent}`)
                  count.value++
                },
                onAuxclick: (event: MouseEvent) => events.push(`auxclick:${event.button}`),
                onKeydown: (event: KeyboardEvent) => events.push(`keydown:${event.key}`),
              },
              String(count.value)
            ),
          ])
      },
    })
    const container = document.createElement('div')
    document.body.append(container)
    const app = createApp(App)
    app.mount(container)
    const button = container.querySelector('button')!
    fireEvent.click(button)
    fireEvent(button, new MouseEvent('auxclick', { bubbles: true, button: 1 }))
    fireEvent.keyDown(button, { key: 'F8' })
    fireEvent.focusIn(button)
    await nextTick()
    assert.deepEqual(events, ['click:0:true', 'auxclick:1', 'keydown:F8', 'focusin'])
    assert.equal(button.textContent, '1')
    app.unmount()
    container.remove()
  })

  // The layer reads "this instance is being hydrated" from it (review I1):
  // a component that hydrates after the provider mounted (Suspense, an async
  // component, lazy hydration) still starts from the server's state.
  test('(f) vnode.el in setup is set exactly while that instance hydrates', async ({ assert }) => {
    const seen: Array<[string, boolean]> = []
    const Probe = defineComponent({
      props: { name: { type: String, required: true } },
      setup(props) {
        const el = getCurrentInstance()?.vnode.el
        seen.push([props.name, el !== null && el !== undefined])
        return () => h('span', props.name)
      },
    })
    const Late = defineComponent({
      async setup() {
        await new Promise((resolve) => setTimeout(resolve, 5))
        return () => h(Probe, { name: 'suspense' })
      },
    })
    const Async = defineAsyncComponent(
      () => new Promise<typeof Probe>((resolve) => setTimeout(() => resolve(Probe), 10))
    )
    const later = ref(false)
    const Tree = () =>
      h('div', [
        h(Probe, { name: 'sync' }),
        h(Suspense, null, { default: () => h(Late) }),
        h(Async, { name: 'async' }),
        later.value ? h(Probe, { name: 'later' }) : null,
      ])
    const html = await renderVueToString(Tree)
    seen.length = 0
    const { warnings, unmount } = await hydrateVue(html, Tree)
    await new Promise((resolve) => setTimeout(resolve, 30))
    later.value = true
    await nextTick()
    const container = document.createElement('div')
    document.body.append(container)
    const app = createApp(() => h(Probe, { name: 'mounted' }))
    app.mount(container)
    assert.deepEqual(warnings, [])
    assert.sameDeepMembers(seen, [
      ['sync', true],
      ['suspense', true],
      ['async', true],
      ['later', false],
      ['mounted', false],
    ])
    app.unmount()
    container.remove()
    unmount()
  })

  // Review m2 of Task 3: fails if a vnode an app keeps and mounts again (a cached `h(Bell)`
  // toggled by `v-if`) counts as hydrating: it carries its old, detached `el` into setup.
  test('(g) a kept vnode mounted again under the provider does not start from the server', async ({
    assert,
  }) => {
    const seen: boolean[] = []
    const Probe = defineComponent({
      setup() {
        seen.push(startsFromServer())
        return () => h('span', 'probe')
      },
    })
    const kept = h(Probe)
    const shown = ref(true)
    const container = document.createElement('div')
    document.body.append(container)
    const app = createApp(() =>
      h(NotificationsProvider, { page: null }, () => h('div', [shown.value ? kept : null]))
    )
    app.mount(container)
    shown.value = false
    await nextTick()
    shown.value = true
    await nextTick()
    // The first: the app's first render, under the provider. The second: a later mount.
    assert.deepEqual(seen, [true, false])
    app.unmount()
    container.remove()
  })

  // Final review B m1: fails if a kept vnode whose ancestor was removed counts as
  // hydrating: its old element still sits in that detached ancestor.
  test('(g) a kept vnode under a removed ancestor, mounted again, does not start from the server', async ({
    assert,
  }) => {
    const seen: boolean[] = []
    const Probe = defineComponent({
      setup() {
        seen.push(startsFromServer())
        return () => h('span', 'probe')
      },
    })
    const kept = h(Probe)
    const shown = ref(true)
    const container = document.createElement('div')
    document.body.append(container)
    const app = createApp(() =>
      h(NotificationsProvider, { page: null }, () => (shown.value ? h('div', [kept]) : null))
    )
    app.mount(container)
    shown.value = false
    await nextTick()
    shown.value = true
    await nextTick()
    assert.deepEqual(seen, [true, false])
    app.unmount()
    container.remove()
  })

  // Review m6 of Task 3: fails if a server render that warns (an invalid prop) passes.
  test('(h) the harness fails a server render that warns', async ({ assert }) => {
    const Strict = defineComponent({
      props: { count: { type: Number, required: true } },
      setup: (props) => () => h('span', String(props.count)),
    })
    await assert.rejects(
      () => renderVueToString(() => h(Strict, { count: 'one' as unknown as number })),
      /server render ended with Vue warnings/
    )
  })
})

import { test } from '@japa/runner'
import { fireEvent, screen } from '@testing-library/dom'
import {
  KeepAlive,
  defineComponent,
  effectScope,
  getCurrentInstance,
  h,
  isReadonly,
  isRef,
  nextTick,
  onBeforeMount,
  onMounted,
  ref,
  type PropType,
} from 'vue'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import { MISSING_INIT } from '../../../src/client/core/client_stores.ts'
import { serverViewState } from '../../../src/client/core/inbox_store.ts'
import {
  NotificationsProvider,
  Toaster,
  initNotifications,
  toast,
  useNotificationLabels,
  useNotifications,
  useSelection,
  useToasts,
} from '../../../src/client/vue/index.ts'
import type { InboxItem } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ID1, ID2, counts, item, ok, prop, tick } from '../inbox_setup.ts'
import { cleanupVue, flush, mountVue, renderVueToString } from './harness.ts'

const CHANNEL = 'notifications/users/1'

/** Every text the bell drew, in order: the first render included. */
const Bell = defineComponent({
  props: { drawn: { type: Array as PropType<string[]>, default: undefined } },
  setup(props) {
    const { counts: c, ready } = useNotifications()
    return () => {
      const text = `${ready.value ? 'ready' : 'idle'}:${c.value.unread}`
      props.drawn?.push(text)
      return h('span', { 'data-testid': 'bell' }, text)
    }
  },
})

const Toasts = defineComponent({
  setup() {
    const { toasts, dismiss } = useToasts()
    return () =>
      h(
        'ul',
        toasts.value
          .filter((t) => t.state === 'visible')
          .map((t) =>
            h('li', { key: t.id }, [
              h('span', t.title),
              h('button', { type: 'button', onClick: () => dismiss(t.id) }, `close ${t.title}`),
            ])
          )
      )
  },
})

function boot() {
  const bindings = fakeBindings()
  bindings.respond((req) =>
    req.url === `${BASE}/counts`
      ? ok({ counts: counts(3, 3) })
      : { status: 404, headers: {}, data: {} }
  )
  const adapter = fakeAdapter()
  const client = initCore(bindings, { realtime: adapter, crossTab: false })
  return { bindings, adapter, client }
}

function captureWarnings() {
  const warnings: unknown[][] = []
  const original = console.warn
  console.warn = (...args: unknown[]) => warnings.push(args)
  return { warnings, restore: () => (console.warn = original) }
}

test.group('Vue composables', (group) => {
  group.each.teardown(() => {
    cleanupVue()
    getNotificationsClient()?.destroy()
  })

  test('useNotifications shows the counts and follows realtime messages', async ({ assert }) => {
    const { bindings, adapter } = boot()
    mountVue(() => h(Bell))
    assert.equal(screen.getByTestId('bell').textContent, 'idle:0')

    bindings.emitPage({ inbox: prop({ channel: CHANNEL, counts: counts(3, 3) }) })
    await flush()
    assert.equal(screen.getByTestId('bell').textContent, 'ready:3')

    await tick()
    adapter.emit(CHANNEL, { event: 'arrived', id: ID1, counts: counts(4, 4) })
    await flush()
    assert.equal(screen.getByTestId('bell').textContent, 'ready:4')
  })

  test('one read-only ref per field and plain functions with a stable identity', async ({
    assert,
  }) => {
    const { bindings } = boot()
    let seen: ReturnType<typeof useNotifications> | undefined
    let other: ReturnType<typeof useNotifications> | undefined
    mountVue(
      defineComponent({
        setup() {
          seen = useNotifications()
          other = useNotifications()
          return () => null
        },
      })
    )
    bindings.emitPage({ inbox: prop({ counts: counts(5, 5) }) })
    await flush()
    assert.equal(seen!.counts.value.unread, 5)
    assert.isTrue(seen!.ready.value)
    assert.equal(seen!.filter.value, 'all')
    assert.deepEqual(seen!.items.value, [])
    // Shared actions are the client's bound functions, one per store.
    assert.strictEqual(seen!.read, other!.read)
    assert.strictEqual(seen!.refresh, other!.refresh)
    for (const name of ['load', 'loadMore', 'reload', 'markAllRead', 'clearError'] as const) {
      assert.isFunction(seen![name])
    }
    assert.notProperty(seen!, 'hydrate')
    assert.notProperty(seen!, 'store')
    // Read-only: writing a field warns and changes nothing.
    const { warnings, restore } = captureWarnings()
    try {
      ;(seen!.ready as { value: boolean }).value = false
    } finally {
      restore()
    }
    assert.isTrue(seen!.ready.value)
    assert.isAtLeast(warnings.length, 1)
  })

  test('under the provider, the first render draws its snapshot, then the live state', async ({
    assert,
  }) => {
    const { bindings } = boot()
    // The store moved on (5) since the page the server rendered (2).
    bindings.emitPage({ inbox: prop({ counts: counts(5, 5) }) })
    await flush()
    const page = { url: BASE, props: { inbox: prop({ counts: counts(2, 2) }) } }
    const drawn: string[] = []
    const later: string[] = []
    const showLater = ref(false)
    mountVue(() =>
      h(NotificationsProvider, { page }, () => [
        h(Bell, { drawn }),
        showLater.value ? h(Bell, { drawn: later }) : null,
      ])
    )
    assert.equal(drawn[0], 'ready:2')
    await flush()
    assert.equal(drawn.at(-1), 'ready:5')
    // Mounted after the app's first render (a visit): the live state at once.
    showLater.value = true
    await flush()
    assert.deepEqual(later, ['ready:5'])
  })

  test('without a provider, the server snapshot until mounted', async ({ assert }) => {
    const { bindings } = boot()
    bindings.emitPage({ inbox: prop({ counts: counts(5, 5) }) })
    await flush()
    const drawn: string[] = []
    mountVue(() => h(Bell, { drawn }))
    assert.equal(drawn[0], 'idle:0')
    await flush()
    assert.equal(drawn.at(-1), 'ready:5')
  })

  test('a view is released on the microtask after its last reader unmounts', async ({ assert }) => {
    const { bindings, client } = boot()
    bindings.emitPage({ inbox: prop({ counts: counts(1, 1) }) })
    const Panel = defineComponent({
      setup() {
        const { items } = useNotifications({ view: 'panel' })
        return () => h('span', { 'data-testid': 'panel' }, items.value.length)
      },
    })
    const shown = ref(true)
    mountVue(() => (shown.value ? h(Panel) : null))
    await flush()
    const panel = client.inbox.view('panel')
    shown.value = false
    await nextTick()
    // Unmounted, then released on the next microtask: the name is free.
    await Promise.resolve()
    assert.notStrictEqual(client.inbox.view('panel'), panel)
  })

  test('a v-if that unmounts and remounts in the same tick keeps the view', async ({ assert }) => {
    const { bindings, client } = boot()
    bindings.emitPage({ inbox: prop({ counts: counts(1, 1) }) })
    const Panel = defineComponent({
      props: { label: { type: String, required: true } },
      setup(props) {
        const { items } = useNotifications({ view: 'panel' })
        return () => h('span', `${props.label}:${items.value.length}`)
      },
    })
    const which = ref<'a' | 'b'>('a')
    mountVue(() =>
      which.value === 'a' ? h(Panel, { key: 'a', label: 'a' }) : h(Panel, { key: 'b', label: 'b' })
    )
    await flush()
    const panel = client.inbox.view('panel')
    which.value = 'b'
    await flush()
    assert.strictEqual(client.inbox.view('panel'), panel)
  })

  test('two readers of one view share its list and its load', async ({ assert }) => {
    const { bindings } = boot()
    bindings.respond((req) =>
      req.url === `${BASE}?filter=unread`
        ? ok({ items: [item(ID1)], nextCursor: null, counts: counts(1, 1) })
        : { status: 404, headers: {}, data: {} }
    )
    bindings.emitPage({ inbox: prop({ counts: counts(1, 1) }) })
    const seen: Array<ReturnType<typeof useNotifications>> = []
    const Reader = defineComponent({
      setup() {
        const state = useNotifications({ view: 'shared' })
        seen.push(state)
        return () => h('i', state.items.value.map((i) => i.id).join(','))
      },
    })
    mountVue(() => [h(Reader), h(Reader)])
    await flush()
    // One reader loads; the other shows the same load and the same rows.
    const loading = seen[0].load({ filter: 'unread' })
    await nextTick()
    assert.isTrue(seen[1].loading.value)
    await loading
    await flush()
    assert.isTrue(seen[1].loaded.value)
    assert.lengthOf(
      bindings.requests.filter((r) => r.url === `${BASE}?filter=unread`),
      1
    )
    assert.deepEqual(
      seen.map((s) => s.items.value.map((i) => i.id)),
      [[ID1], [ID1]]
    )
  })

  test('view as a getter follows the view it names', async ({ assert }) => {
    const { bindings, client } = boot()
    bindings.respond((req) =>
      req.url === `${BASE}?filter=unread`
        ? ok({ items: [item(ID1)], nextCursor: null, counts: counts(1, 1) })
        : { status: 404, headers: {}, data: {} }
    )
    bindings.emitPage({ inbox: prop({ counts: counts(1, 1) }) })
    await client.inbox.view('one').load({ filter: 'unread' })
    const name = ref('two')
    let seen: ReturnType<typeof useNotifications> | undefined
    mountVue(
      defineComponent({
        setup() {
          seen = useNotifications({ view: () => name.value })
          return () => h('i', seen!.items.value.length)
        },
      })
    )
    await flush()
    assert.deepEqual(seen!.items.value, [])
    const two = client.inbox.view('two')
    name.value = 'one'
    await flush()
    assert.deepEqual(
      seen!.items.value.map((i) => i.id),
      [ID1]
    )
    assert.equal(seen!.filter.value, 'unread')
    // The view actions follow it too.
    await seen!.load({ filter: 'all' })
    assert.equal(client.inbox.view('one').store.getSnapshot().filter, 'all')
    // The view it left had no other reader: released.
    await Promise.resolve()
    assert.notStrictEqual(client.inbox.view('two'), two)
  })

  // Final review B m5: fails if `initial` takes no ref or getter, so a `view`
  // getter that changes primes the new view with the old view's rows.
  test('initial as a getter follows the view a getter names', async ({ assert }) => {
    const { bindings } = boot()
    bindings.emitPage({ inbox: prop({ counts: counts(2, 2) }) })
    const name = ref('first')
    const initials: Record<string, { items: ReturnType<typeof item>[]; nextCursor: null }> = {
      first: { items: [item(ID1)], nextCursor: null },
      second: { items: [item(ID2)], nextCursor: null },
    }
    let seen: ReturnType<typeof useNotifications> | undefined
    mountVue(
      defineComponent({
        setup() {
          seen = useNotifications({ view: () => name.value, initial: () => initials[name.value] })
          return () => h('i', seen!.items.value.length)
        },
      })
    )
    await flush()
    assert.deepEqual(
      seen!.items.value.map((i) => i.id),
      [ID1]
    )
    name.value = 'second'
    await flush()
    assert.deepEqual(
      seen!.items.value.map((i) => i.id),
      [ID2]
    )
  })

  // Final review B m8: `useNotifications` and `usePush` make one ref per key of
  // the first snapshot they read. Fails if a state gains a key that one of
  // its snapshots lacks (an optional key): a composable that started from
  // that snapshot would never have the field.
  test('every snapshot a composable may start from has the same keys', ({ assert }) => {
    const { client } = boot()
    const keys = (state: object) => Object.keys(state).sort()
    const view = client.inbox.view('keys')
    const live = keys(view.store.getSnapshot())
    assert.deepEqual(keys(view.store.getServerSnapshot()), live)
    assert.deepEqual(keys(serverViewState({})), live)
    assert.deepEqual(keys(serverViewState({ items: [item(ID1)], nextCursor: null })), live)
    const shared = client.inbox.store
    assert.deepEqual(keys(shared.getServerSnapshot()), keys(shared.getSnapshot()))
    const push = client.push
    assert.deepEqual(keys(push.getServerSnapshot()), keys(push.getSnapshot()))
  })

  test('useToasts lists the toasts and drops a dismissed one', async ({ assert }) => {
    boot()
    mountVue(() => h(Toasts))
    toast.success('Saved', { duration: null })
    toast.error('Failed', { duration: null })
    await flush()
    assert.deepEqual(
      screen.getAllByRole('listitem').map((li) => li.firstChild?.textContent),
      ['Saved', 'Failed']
    )
    fireEvent.click(screen.getByText('close Saved'))
    await flush()
    assert.deepEqual(
      screen.getAllByRole('listitem').map((li) => li.firstChild?.textContent),
      ['Failed']
    )
  })

  test('useToasts(name) keeps that Toaster’s toasts, attaches it, and lets go on unmount', async ({
    assert,
  }) => {
    const { client } = boot()
    const seen: Record<string, string[]> = {}
    const Probe = defineComponent({
      props: { name: { type: String, default: undefined } },
      setup(props) {
        const { toasts } = useToasts(() => props.name)
        return () => {
          seen[props.name ?? 'default'] = toasts.value.map((t) => t.title)
          return null
        }
      },
    })
    const shown = ref(true)
    const { warnings, restore } = captureWarnings()
    try {
      mountVue(() => [h(Probe), shown.value ? h(Probe, { name: 'sidebar' }) : null])
      await flush()
      client.toast.info('main', { duration: null })
      client.toast.info('side', { duration: null, toaster: 'sidebar' })
      await tick(5)
      await flush()
      assert.deepEqual(seen.default, ['main'])
      assert.deepEqual(seen.sidebar, ['side'])
      // The composable counts as showing its toasts: nothing to warn about.
      assert.lengthOf(warnings, 0)
      shown.value = false
      await flush()
      client.toast.info('lost', { duration: null, toaster: 'sidebar' })
      await tick(5)
    } finally {
      restore()
    }
    assert.lengthOf(warnings, 1)
    assert.include(String(warnings[0][0]), 'no <Toaster name="sidebar"> is mounted')
  })

  test('useSelection keeps what the view lists, empties on a new scope, never brings it back', async ({
    assert,
  }) => {
    const { bindings, client } = boot()
    const listed: InboxItem[] = [item(ID1), item(ID2)]
    bindings.respond((req) =>
      req.url.startsWith(BASE)
        ? ok({ items: listed, nextCursor: null, counts: counts(2, 2) })
        : { status: 404, headers: {}, data: {} }
    )
    bindings.emitPage({ inbox: prop({ counts: counts(2, 2) }) })
    await client.inbox.view('sel').load({ filter: 'all' })
    let sel: ReturnType<typeof useSelection> | undefined
    mountVue(
      defineComponent({
        setup() {
          sel = useSelection('sel')
          return () => h('i', sel!.selected.value.join(','))
        },
      })
    )
    await flush()
    sel!.toggle(ID2, true)
    sel!.select(true, item(ID1))
    await flush()
    assert.deepEqual(sel!.selected.value, [ID2, ID1])
    assert.isTrue(sel!.selecting.value)
    assert.isTrue(sel!.isSelected(ID1))
    assert.isTrue(sel!.selectedIds.value.has(ID2))
    sel!.toggle(ID2, false)
    await flush()
    assert.deepEqual(sel!.selected.value, [ID1])
    // Ids the view does not list are dropped.
    sel!.onChange([ID2, 'gone'])
    await flush()
    assert.deepEqual(sel!.selected.value, [ID2])
    // Another filter is another scope: the selection empties, and stays
    // empty when the first scope comes back.
    await client.inbox.view('sel').load({ filter: 'unread' })
    await flush()
    assert.deepEqual(sel!.selected.value, [])
    await client.inbox.view('sel').load({ filter: 'all' })
    await flush()
    assert.deepEqual(sel!.selected.value, [])
    sel!.toggle(ID1, true)
    await flush()
    assert.deepEqual(sel!.selected.value, [ID1])
    sel!.clear()
    await flush()
    assert.isFalse(sel!.selecting.value)
  })

  test('a component still mounted at destroy() shows the last state, now and later', async ({
    assert,
  }) => {
    const { bindings, client } = boot()
    const Both = defineComponent({
      props: { label: { type: String, required: true } },
      setup(props) {
        const { counts: c } = useNotifications()
        const { toasts } = useToasts()
        return () =>
          h(
            'span',
            { 'data-testid': 'both' },
            `${props.label}:${c.value.unread}:${toasts.value.length}`
          )
      },
    })
    const label = ref('a')
    const mounted = mountVue(() => h(Both, { label: label.value }))
    bindings.emitPage({ inbox: prop({ counts: counts(4, 4) }) })
    client.toast.info('hello', { duration: null })
    await flush()
    assert.equal(screen.getByTestId('both').textContent, 'a:4:1')
    client.destroy()
    assert.isNull(getNotificationsClient())
    label.value = 'b'
    await flush()
    assert.equal(screen.getByTestId('both').textContent, 'b:4:0')
    bindings.emitPage({ inbox: prop({ counts: counts(9, 9) }) })
    label.value = 'c'
    await flush()
    assert.equal(screen.getByTestId('both').textContent, 'c:4:0')
    assert.deepEqual(mounted.warnings, [])
  })

  // Fails if a component mounted across destroy() and a new initNotifications() (hot
  // reload) keeps reading, and acting on, the old client until it remounts.
  test('a mounted component follows a client replaced by destroy() and a new init', async ({
    assert,
  }) => {
    const first = boot()
    const Both = defineComponent({
      setup() {
        const { counts: c, refresh } = useNotifications()
        const { toasts, dismiss } = useToasts()
        return () =>
          h('div', [
            h('span', { 'data-testid': 'both' }, `${c.value.unread}:${toasts.value.length}`),
            h('button', { 'data-testid': 'refresh', 'onClick': () => void refresh() }, 'r'),
            h('button', { 'data-testid': 'dismiss', 'onClick': () => dismiss() }, 'd'),
          ])
      },
    })
    const mounted = mountVue(() => [h(Both), h(Toaster)])
    first.bindings.emitPage({ inbox: prop({ counts: counts(4, 4) }) })
    first.client.toast.info('old', { duration: null })
    await flush()
    assert.equal(screen.getByTestId('both').textContent, '4:1')

    first.client.destroy()
    const second = boot()
    await flush()
    assert.equal(screen.getByTestId('both').textContent, '0:0')
    second.bindings.emitPage({ inbox: prop({ counts: counts(7, 7) }) })
    second.client.toast.info('new', { duration: null })
    await flush()
    assert.equal(screen.getByTestId('both').textContent, '7:1')
    // The Toaster draws the new client's toasts.
    assert.include(document.querySelector('section[data-toaster]')?.textContent, 'new')
    // The actions reach the new client.
    fireEvent.click(screen.getByTestId('refresh'))
    await flush()
    assert.isTrue(second.bindings.requests.some((r) => r.url === `${BASE}/counts`))
    assert.isFalse(first.bindings.requests.some((r) => r.url === `${BASE}/counts`))
    fireEvent.click(screen.getByTestId('dismiss'))
    await flush()
    assert.isTrue(
      second.client.toast.store.getSnapshot().toasts.every((t) => t.state !== 'visible')
    )
    assert.deepEqual(mounted.warnings, [])
  })

  // Review m3: fails if a composable called outside setup (a Pinia store, an effectScope,
  // after an await) hands out refs that never update instead of saying so.
  // Review m7: fails if a ref handed to the app can be written at runtime (plain JS).
  test('useToasts().state is read-only at runtime too', async ({ assert }) => {
    const { client } = boot()
    let seen: ReturnType<typeof useToasts> | undefined
    const run = mountVue(
      defineComponent({
        setup() {
          seen = useToasts()
          return () => null
        },
      })
    )
    client.toast.info('hi', { duration: null })
    await flush()
    const before = seen!.state.value
    const { warnings, restore } = captureWarnings()
    try {
      ;(seen!.state as { value: unknown }).value = { toasts: [] }
    } finally {
      restore()
    }
    assert.strictEqual(seen!.state.value, before)
    assert.isAtLeast(warnings.length, 1)
    assert.deepEqual(run.warnings, [])
  })

  // Review m5: fails if a component kept by <KeepAlive> stays subscribed while
  // deactivated (a named view never released), or shows a stale state once back.
  test('under KeepAlive a reader lets go while deactivated and reads again when back', async ({
    assert,
  }) => {
    const { bindings } = boot()
    const drawn: string[] = []
    const shown = ref<'bell' | 'other'>('bell')
    const Other = defineComponent({ setup: () => () => h('i', 'other') })
    mountVue(() => h(KeepAlive, null, [shown.value === 'bell' ? h(Bell, { drawn }) : h(Other)]))
    bindings.emitPage({ inbox: prop({ counts: counts(2, 2) }) })
    await flush()
    assert.equal(drawn.at(-1), 'ready:2')
    shown.value = 'other'
    await flush()
    const before = drawn.length
    bindings.emitPage({ inbox: prop({ counts: counts(5, 5) }) })
    await flush()
    assert.lengthOf(drawn, before)
    shown.value = 'bell'
    await flush()
    assert.equal(screen.getByTestId('bell').textContent, 'ready:5')
  })

  test('a composable outside a component setup throws an error naming it', ({ assert }) => {
    boot()
    const scope = effectScope()
    try {
      const calls: Array<[string, () => unknown]> = [
        ['useNotifications', () => useNotifications()],
        ['useToasts', () => useToasts()],
        ['useSelection', () => useSelection()],
        ['useNotificationLabels', () => useNotificationLabels()],
      ]
      for (const [name, call] of calls) {
        assert.throws(
          () => scope.run(call),
          new RegExp(`${name}\\(\\) must be called in a component's setup`)
        )
      }
    } finally {
      scope.stop()
    }
  })

  // Review m5 of Task 3: fails if a composable called from a lifecycle hook (where Vue's
  // instance is set, but a hook it registers never runs) returns refs that never follow
  // the store, instead of saying where it may be called.
  test('a composable called from a lifecycle hook throws, saying where it may be called', async ({
    assert,
  }) => {
    boot()
    const errors: unknown[] = []
    const Late = defineComponent({
      setup() {
        onMounted(() => {
          try {
            useNotifications()
          } catch (error) {
            errors.push(error)
          }
        })
        return () => h('p')
      },
    })
    mountVue(() => h(Late))
    await flush()
    assert.lengthOf(errors, 1)
    assert.match(
      String(errors[0]),
      /useNotifications\(\) must be called in a component's setup .*not in a lifecycle hook/
    )
  })

  // Review m4 of Task 4: fails if onBeforeMount (where the instance is set and not
  // mounted yet, but the mounted hooks were already taken) lets a composable through.
  test('a composable called from onBeforeMount throws too', async ({ assert }) => {
    boot()
    const errors: unknown[] = []
    const Early = defineComponent({
      setup() {
        onBeforeMount(() => {
          try {
            useNotifications()
          } catch (error) {
            errors.push(error)
          }
        })
        return () => h('p')
      },
    })
    mountVue(() => h(Early))
    await flush()
    assert.lengthOf(errors, 1)
    assert.match(String(errors[0]), /useNotifications\(\) must be called in a component's setup/)
  })

  test('on the server without a provider and without init: the empty state, no throw', async ({
    assert,
  }) => {
    const html = await renderVueToString(() => [h(Bell), h(Toasts)])
    assert.include(html, 'idle:0')
  })

  test('on the server after init: still the server snapshot', async ({ assert }) => {
    const { bindings } = boot()
    bindings.emitPage({ inbox: prop({ counts: counts(8, 8) }) })
    const html = await renderVueToString(() => [h(Bell), h(Toasts)])
    assert.include(html, 'idle:0')
  })

  test('in the browser without initNotifications, a composable throws MISSING_INIT', ({
    assert,
  }) => {
    assert.throws(() => mountVue(() => h(Bell)), MISSING_INIT)
    cleanupVue()
    assert.throws(() => mountVue(() => h(Toasts)), MISSING_INIT)
    // A setup that threw leaves Vue's current instance behind unless the
    // mount handles the error: every later composable call outside a
    // component would then pass for a call in that setup.
    assert.isNull(getCurrentInstance())
  })

  test('initNotifications binds to the Inertia router and http client of Vue', ({ assert }) => {
    const client = initNotifications({ crossTab: false })
    assert.strictEqual(getNotificationsClient(), client)
    assert.strictEqual(initNotifications({ crossTab: false }), client)
    client.destroy()
    assert.isNull(getNotificationsClient())
  })

  // Fails if it returns one ref of `{ labels, locale }` (destructuring gives
  // `undefined` twice) instead of one read-only ref per field, as every other
  // composable (decision 4).
  test('useNotificationLabels: one ref per field, the provider’s texts and locale, reactive; nothing without it', async ({
    assert,
  }) => {
    boot()
    let seen: ReturnType<typeof useNotificationLabels> | undefined
    const Custom = defineComponent({
      setup() {
        seen = useNotificationLabels()
        const { labels, locale } = seen
        return () => h('i', `${String(labels.value?.inbox_bell ?? '-')}|${locale.value ?? '-'}`)
      },
    })
    const labels = ref<Record<string, string>>({ inbox_bell: 'Sino' })
    const { container } = mountVue(() =>
      h(NotificationsProvider, { page: null, labels: labels.value, locale: 'pt-BR' }, () =>
        h(Custom)
      )
    )
    assert.equal(container.textContent, 'Sino|pt-BR')
    assert.isTrue(isReadonly(seen!.labels) && isRef(seen!.labels))
    assert.isTrue(isReadonly(seen!.locale) && isRef(seen!.locale))
    const before = seen!.labels.value
    // A new object with the same entries keeps the identity.
    labels.value = { inbox_bell: 'Sino' }
    await flush()
    assert.strictEqual(seen!.labels.value, before)
    labels.value = { inbox_bell: 'Campainha' }
    await flush()
    assert.equal(container.textContent, 'Campainha|pt-BR')
    cleanupVue()
    mountVue(() => h(Custom))
    assert.isUndefined(seen!.labels.value)
    assert.isUndefined(seen!.locale.value)
  })
})

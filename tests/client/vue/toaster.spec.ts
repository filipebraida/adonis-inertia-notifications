// Adapted from inertiaui/notifications (vue/src/Toaster.vue behaviour), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { fireEvent, screen, within } from '@testing-library/dom'
import { KeepAlive, defineComponent, h, ref, type PropType } from 'vue'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import {
  Toaster,
  toast,
  type ToastComponentProps,
  type ToasterProps,
  type ToastRenderHelpers,
  type VisibleToast,
} from '../../../src/client/vue/index.ts'
import { setIconResolver } from '../../../src/client/ui/icon_resolver.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings } from '../helpers.ts'
import { cleanupVue, flush, mountVue } from './harness.ts'

/**
 * What only Vue has: the `toast` and `icon` slots in place of React's render
 * props, Vue components in `components` and `icons`, VNodes from a resolver.
 * Everything else is in `tests/client/parity/toaster.spec.ts`.
 */

function boot() {
  const bindings = fakeBindings()
  const client = initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
  return { bindings, client }
}

const item = (title: string) => {
  const found = getNotificationsClient()!
    .toast.store.getSnapshot()
    .toasts.findLast((t) => t.title === title)
  if (!found) throw new Error(`no toast titled ${title}`)
  return document.querySelector<HTMLElement>(`li[data-toast-id="${found.id}"]`)!
}

function mount(props: ToasterProps = {}, slots: Record<string, unknown> = {}) {
  return mountVue(() => h(Toaster, props, slots))
}

test.group('Vue Toaster', (group) => {
  group.each.teardown(() => {
    cleanupVue()
    getNotificationsClient()?.destroy()
    setIconResolver(null)
  })

  // Final review B m4: fails if an app's `class` or attribute on `<Toaster>`
  // warns and is dropped (the root is a Teleport) instead of reaching the region.
  test('an app’s class and attributes go on the region', async ({ assert }) => {
    boot()
    mountVue(() => h(Toaster, { 'class': 'my-toasts', 'data-testid': 'toasts', 'hotkey': false }))
    await flush()
    const region = document.querySelector<HTMLElement>('section[data-toaster]')!
    assert.isNotNull(region)
    assert.include(region.className, 'my-toasts')
    assert.equal(region.dataset.testid, 'toasts')
  })

  test('components replace the rendering of their type, with the toast and its helpers', async ({
    assert,
  }) => {
    boot()
    const Invite = defineComponent({
      props: {
        toast: { type: Object as PropType<VisibleToast>, required: true },
        dismiss: { type: Function as PropType<ToastComponentProps['dismiss']>, required: true },
        runAction: { type: Function as PropType<ToastComponentProps['runAction']>, required: true },
      },
      setup: (props) => () =>
        h('div', { 'data-testid': 'invite' }, [
          `${props.toast.title} from ${String(props.toast.data.from)}`,
          h('button', { type: 'button', onClick: () => props.dismiss() }, 'no'),
        ]),
    })
    mount({ components: { invite: Invite } })
    toast.show('Join us', { type: 'invite', data: { from: 'Ana' }, duration: null })
    toast.info('Plain', { duration: null })
    await flush()
    const invite = screen.getByTestId('invite')
    assert.equal(invite.textContent, 'Join us from Anano')
    assert.equal(invite.closest('li')!.dataset.type, 'invite')
    assert.isNotNull(invite.closest('[data-toast-body]'))
    assert.isNull(within(invite.closest('li')!).queryByLabelText('Dismiss: Join us'))
    screen.getByLabelText('Dismiss: Plain')
    fireEvent.click(within(invite).getByText('no'))
    await flush()
    assert.equal(item('Join us').dataset.state, 'closing')
  })

  test('the toast slot receives the toast and its helpers', async ({ assert }) => {
    const { bindings, client } = boot()
    const seen: string[] = []
    mount(
      {},
      {
        toast: ({ toast: t, helpers }: { toast: VisibleToast; helpers: ToastRenderHelpers }) => {
          seen.push(t.title)
          return h('div', [
            h('span', `custom ${t.title}`),
            h('button', { type: 'button', onClick: () => helpers.runAction(0) }, 'go'),
            h('button', { type: 'button', onClick: helpers.dismiss }, 'close'),
          ])
        },
      }
    )
    toast('Mine', { action: { label: 'Open', url: '/open', keepOpen: true }, duration: null })
    await flush()
    assert.include(seen, 'Mine')
    screen.getByText('custom Mine')
    fireEvent.click(screen.getByText('go'))
    await flush()
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/open']
    )
    fireEvent.click(screen.getByText('close'))
    await flush()
    assert.equal(client.toast.store.getSnapshot().toasts[0].state, 'closing')
  })

  test('a slot’s runAction with a modified click event runs nothing', async ({ assert }) => {
    const { bindings } = boot()
    mount(
      {},
      {
        toast: ({ toast: t, helpers }: { toast: VisibleToast; helpers: ToastRenderHelpers }) =>
          h(
            'a',
            { href: '/r', onClick: (event: MouseEvent) => helpers.runAction(0, event) },
            `run ${t.title}`
          ),
      }
    )
    toast('Custom', { action: { label: 'Go', url: '/r' }, duration: null })
    await flush()
    const prevented: boolean[] = []
    const record = (event: Event) => {
      prevented.push(event.defaultPrevented)
      event.preventDefault()
    }
    window.addEventListener('click', record)
    try {
      fireEvent.click(screen.getByText('run Custom'), { ctrlKey: true })
      assert.lengthOf(bindings.visits, 0)
      fireEvent.click(screen.getByText('run Custom'))
      assert.deepEqual(prevented, [false, true])
      assert.lengthOf(bindings.visits, 1)
    } finally {
      window.removeEventListener('click', record)
    }
  })

  test('the icon slot replaces the icon', async ({ assert }) => {
    boot()
    mount(
      {},
      { icon: ({ toast: t }: { toast: VisibleToast }) => h('b', { 'data-testid': 'icon' }, t.type) }
    )
    toast.warning('Careful', { duration: null })
    await flush()
    assert.equal(within(item('Careful')).getByTestId('icon').textContent, 'warning')
  })

  test('icons: Vue components get the class, VNodes as they are, from the prop and resolvers', async ({
    assert,
  }) => {
    boot()
    const Upload = defineComponent({
      setup:
        (_, { attrs }) =>
        () =>
          h('svg', { 'data-testid': 'upload', ...attrs }),
    })
    setIconResolver((name) => (name === 'cloud' ? h('i', { 'data-testid': 'global-cloud' }) : null))
    mount({ icons: { upload: Upload } })
    toast('Named', { icon: 'upload', duration: null })
    toast('Global', { icon: 'cloud', duration: null })
    await flush()
    const upload = within(item('Named')).getByTestId('upload')
    assert.equal(upload.getAttribute('class'), 'size-5')
    assert.equal(upload.getAttribute('aria-hidden'), 'true')
    within(item('Global')).getByTestId('global-cloud')
  })

  // Review m2: fails if a React forwardRef/memo icon (lucide-react's are `{ $$typeof,
  // render }`) from a resolver set for the React side is run by Vue as a component.
  test('a React forwardRef or memo icon from a resolver keeps the built-in icon', async ({
    assert,
  }) => {
    boot()
    let rendered = 0
    const forwardRef = {
      $$typeof: Symbol.for('react.forward_ref'),
      render: () => {
        rendered++
        return null
      },
    }
    setIconResolver(() => forwardRef)
    mount()
    toast.error('Oops', { duration: null })
    await flush()
    const dismiss = within(item('Oops')).getByLabelText('Dismiss: Oops')
    assert.isNotNull(dismiss.querySelector('svg path'))
    assert.equal(rendered, 0)
  })

  // Review m5: fails if a Toaster kept by <KeepAlive> keeps its host, its hotkey and its
  // name while deactivated (the next page's Toaster would show every toast twice).
  test('under KeepAlive a deactivated Toaster leaves the page and comes back', async ({
    assert,
  }) => {
    boot()
    const shown = ref(true)
    const Other = defineComponent({ setup: () => () => h('i', 'other') })
    mountVue(() => h(KeepAlive, null, [shown.value ? h(Toaster) : h(Other)]))
    toast('First', { duration: null })
    await flush()
    assert.lengthOf(document.querySelectorAll('.notifications-toaster-host'), 1)
    shown.value = false
    await flush()
    assert.lengthOf(document.querySelectorAll('.notifications-toaster-host'), 0)
    shown.value = true
    await flush()
    assert.lengthOf(document.querySelectorAll('.notifications-toaster-host'), 1)
    assert.isNotNull(item('First'))
  })

  test('the iconResolver prop takes the place of the global resolver', async ({ assert }) => {
    boot()
    setIconResolver(() => h('i', { 'data-testid': 'global' }))
    mount({
      iconResolver: (name) =>
        name === 'dismiss' ? h('i', { 'data-testid': 'own-dismiss' }) : null,
    })
    toast.error('Oops', { duration: null })
    await flush()
    within(item('Oops')).getByTestId('own-dismiss')
    assert.isNull(within(item('Oops')).queryByTestId('global'))
  })

  test('above a modal dialog: the host moves into it and new toasts render there', async ({
    assert,
  }) => {
    boot()
    // happy-dom has no top layer: `:modal` is emulated for this test.
    const proto = Element.prototype as unknown as { matches(selector: string): boolean }
    const matches = proto.matches
    const modal = new WeakSet<Element>()
    proto.matches = function (this: Element, selector: string) {
      if (selector === ':modal') return modal.has(this) && (this as HTMLDialogElement).open
      return matches.call(this, selector)
    }
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    try {
      mount({ aboveModals: false })
      toast('Before', { duration: null })
      await flush()
      dialog.showModal()
      modal.add(dialog)
      await flush()
      const host = document.querySelector('.notifications-toaster-host')!
      assert.strictEqual(host.parentElement, dialog)
      assert.isNotNull(dialog.querySelector('[data-toaster]'))
      toast('Inside', { duration: null })
      await flush()
      assert.isTrue(dialog.contains(item('Inside')))
      dialog.close()
      modal.delete(dialog)
      await flush()
      assert.strictEqual(host.parentElement, document.body)
      assert.isTrue(document.body.contains(item('Inside')))
    } finally {
      proto.matches = matches
      dialog.remove()
    }
  })
})

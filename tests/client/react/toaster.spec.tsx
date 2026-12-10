// Adapted from inertiaui/notifications (react/src/Toaster.tsx behaviour, docs/toasts/toaster.md), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { StrictMode, createRef } from 'react'
import { renderToString } from 'react-dom/server'

import { getNotificationsClient } from '../../../src/client/core/init.ts'
import {
  Toaster,
  toast,
  type ToastComponentProps,
  type ToasterProps,
} from '../../../src/client/react/index.ts'
import { setToastLocked } from '../../../src/client/core/toast_store.ts'
import { iconClass } from '../../../src/client/ui/classes.ts'
import { setIconResolver } from '../../../src/client/ui/icon_resolver.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings, initAll } from '../helpers.ts'

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

function boot() {
  const bindings = fakeBindings()
  const client = initAll(bindings, { realtime: fakeAdapter(), crossTab: false })
  return { bindings, client }
}

/** Runs `fn` as if on a server: no `window` and no `document` globals. */
function withoutWindow<T>(fn: () => T): T {
  const names = ['window', 'document'] as const
  const descriptors = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name)!)
  for (const name of names) Reflect.deleteProperty(globalThis, name)
  try {
    if (typeof document !== 'undefined') throw new Error('document is still defined')
    return fn()
  } finally {
    names.forEach((name, index) => Object.defineProperty(globalThis, name, descriptors[index]))
  }
}

function mount(props: ToasterProps = {}) {
  const view = render(<Toaster {...props} />)
  const region = () => document.querySelector<HTMLElement>('section[data-toaster]')!
  // The newest open toast with this title, found through the store.
  const item = (title: string) => {
    const found = getNotificationsClient()!
      .toast!.store.getSnapshot()
      .toasts.findLast((t) => t.title === title)
    if (!found) throw new Error(`no toast titled ${title}`)
    return document.querySelector<HTMLElement>(`li[data-toast-id="${found.id}"]`)!
  }
  return { view, region, item }
}

const show = (fn: () => unknown) => act(async () => void fn())

test.group('Toaster', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
    setIconResolver(null)
  })

  test('puts the app’s class, attributes, handlers and ref on the region', async ({ assert }) => {
    boot()
    const ref = createRef<HTMLElement>()
    const keys: string[] = []
    render(
      <Toaster
        className="mt-2"
        style={{ zIndex: 5 }}
        id="toasts"
        data-test="x"
        tabIndex={3}
        onKeyDown={(event) => keys.push(event.key)}
        ref={ref}
      />
    )
    await show(() => toast('Saved', { duration: null }))

    const root = document.querySelector<HTMLElement>('section[data-toaster]')!
    assert.strictEqual(ref.current, root)
    assert.equal(root.id, 'toasts')
    assert.equal(root.dataset.test, 'x')
    assert.equal(root.style.zIndex, '5')
    assert.isTrue(root.classList.contains('mt-2'))
    assert.isTrue(root.classList.contains('notifications-toaster'))
    // Its own attributes stay.
    assert.equal(root.tabIndex, -1)
    assert.equal(root.getAttribute('data-toaster'), '')
    fireEvent.keyDown(root, { key: 'a' })
    assert.deepEqual(keys, ['a'])
  })

  test('shows a toast with its title, description, action and dismiss button', async ({
    assert,
  }) => {
    boot()
    const { view, region, item } = mount()
    await show(() =>
      toast.success('Saved', {
        description: 'Your changes are live.',
        action: { label: 'Undo', event: 'undo' },
        duration: null,
      })
    )

    const li = item('Saved')
    assert.equal(li.dataset.type, 'success')
    assert.equal(li.dataset.state, 'visible')
    assert.equal(li.dataset.dismissible, 'true')
    assert.isTrue(li.hasAttribute('data-toast-id'))
    assert.equal(li.tabIndex, 0)
    assert.isTrue(li.classList.contains('notifications-toast'))
    // The stack rules of theme.css need the toast as a direct child of its list.
    const list = li.parentElement!
    assert.equal(list.tagName, 'OL')
    assert.isTrue(list.classList.contains('notifications-toast-list'))
    assert.equal(list.dataset.position, 'bottom-right')
    assert.isTrue(list.hasAttribute('data-toast-list'))
    assert.equal(list.getAttribute('role'), 'list')

    const body = li.querySelector('[data-toast-body]')!
    assert.include(body.textContent, 'Saved')
    assert.include(body.textContent, 'Your changes are live.')
    // The type is spoken before the title, not shown.
    assert.equal(within(li).getByText('Success:', { exact: false }).className, 'sr-only')
    within(li).getByRole('button', { name: 'Undo' })
    within(li).getByRole('button', { name: 'Dismiss: Saved' })

    // The toasts live in a host of their own on the body, not in the app's tree.
    assert.isNull(view.container.querySelector('[data-toaster]'))
    assert.equal(region().parentElement!.parentElement, document.body)
    assert.equal(region().getAttribute('aria-label'), 'Notifications (F8)')
    assert.equal(region().tabIndex, -1)
    assert.isNotNull(region().querySelector('[data-toaster-live="polite"][role="status"]'))
    assert.isNotNull(
      region().querySelector('[data-toaster-live="assertive"][aria-live="assertive"]')
    )
  })

  test('the dismiss button closes the toast', async ({ assert }) => {
    const { client } = boot()
    const { item } = mount()
    const closed: string[] = []
    await show(() => toast('Bye', { duration: null, onClose: (reason) => closed.push(reason) }))
    await act(async () => fireEvent.click(within(item('Bye')).getByLabelText('Dismiss: Bye')))
    assert.deepEqual(closed, ['dismiss'])
    assert.equal(client.toast.store.getSnapshot().toasts[0].state, 'closing')
  })

  test('an error is announced in the assertive region, others in the polite one', async ({
    assert,
  }) => {
    boot()
    const { region } = mount()
    await show(() => toast.error('Payment failed', { description: 'Card declined.' }))
    await act(() => tick(250))
    const assertive = region().querySelector('[data-toaster-live="assertive"]')!
    const polite = region().querySelector('[data-toaster-live="polite"]')!
    assert.equal(assertive.textContent, 'Error: Payment failed. Card declined.')
    assert.equal(polite.textContent, '')

    await show(() => toast.info('Synced'))
    await act(() => tick(150))
    assert.equal(polite.textContent, 'Info: Synced.')
  })

  test('the live regions stay the same elements across renders', async ({ assert }) => {
    boot()
    const { region, view } = mount()
    const before = [...region().querySelectorAll('[data-toaster-live]')]
    await show(() => toast('One', { duration: null }))
    await show(() => toast('Two', { duration: null, position: 'top-left' }))
    view.rerender(<Toaster expand />)
    const after = [...region().querySelectorAll('[data-toaster-live]')]
    assert.lengthOf(after, 2)
    assert.strictEqual(after[0], before[0])
    assert.strictEqual(after[1], before[1])
  })

  test('components replace the rendering of their type', async ({ assert }) => {
    boot()
    function Invite({ toast: t, dismiss, runAction }: ToastComponentProps) {
      return (
        <div data-testid="invite">
          {t.title} from {String(t.data.from)}
          <button type="button" onClick={dismiss}>
            no
          </button>
          <button type="button" onClick={() => runAction(0)}>
            yes
          </button>
        </div>
      )
    }
    mount({ components: { invite: Invite } })
    await show(() => {
      toast.show('Join us', { type: 'invite', data: { from: 'Ana' }, duration: null })
      toast.info('Plain', { duration: null })
    })
    const invite = screen.getByTestId('invite')
    assert.equal(invite.textContent, 'Join us from Ananoyes')
    // Still a toast of the stack: the custom markup is the body's content.
    assert.equal(invite.closest('li')!.dataset.type, 'invite')
    assert.isNotNull(invite.closest('[data-toast-body]'))
    assert.isNull(within(invite.closest('li')!).queryByLabelText('Dismiss: Join us'))
    screen.getByLabelText('Dismiss: Plain')
  })

  test('renderToast receives the toast and its helpers', async ({ assert }) => {
    const { bindings, client } = boot()
    const seen: string[] = []
    mount({
      renderToast: (t, { dismiss, runAction }) => {
        seen.push(t.title)
        return (
          <div>
            <span>custom {t.title}</span>
            <button type="button" onClick={() => runAction(0)}>
              go
            </button>
            <button type="button" onClick={dismiss}>
              close
            </button>
          </div>
        )
      },
    })
    await show(() =>
      toast('Mine', { action: { label: 'Open', url: '/open', keepOpen: true }, duration: null })
    )
    assert.include(seen, 'Mine')
    screen.getByText('custom Mine')
    await act(async () => fireEvent.click(screen.getByText('go')))
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/open']
    )
    await act(async () => fireEvent.click(screen.getByText('close')))
    assert.equal(client.toast.store.getSnapshot().toasts[0].state, 'closing')
  })

  test('an action runs through runAction and closes the toast unless keepOpen', async ({
    assert,
  }) => {
    const { bindings, client } = boot()
    const { item } = mount()
    let events = 0
    const onEvent = () => events++
    window.addEventListener('toast-event', onEvent)
    try {
      await show(() => {
        toast('Visit', { action: { label: 'Go', url: '/go' }, duration: null })
        toast('Stay', {
          actions: [
            { label: 'Ping', event: 'toast-event', keepOpen: true },
            { label: 'Other', event: 'toast-event' },
          ],
          duration: null,
        })
      })
      // The first action is the primary one; the others are secondary.
      const ping = within(item('Stay')).getByRole('button', { name: 'Ping' })
      const other = within(item('Stay')).getByRole('button', { name: 'Other' })
      assert.include(ping.className, 'text-toast-action')
      assert.notInclude(other.className, 'text-toast-action')
      assert.include(other.className, 'border-toast-border')

      await act(async () =>
        fireEvent.click(within(item('Visit')).getByRole('link', { name: 'Go' }))
      )
      assert.deepEqual(
        bindings.visits.map((v) => v.url),
        ['/go']
      )
      const states = () =>
        Object.fromEntries(client.toast.store.getSnapshot().toasts.map((t) => [t.title, t.state]))
      // A visit keeps the action pending (busy, the others disabled) until it finishes.
      const go = within(item('Visit')).getByRole('link', { name: 'Go' })
      assert.equal(go.getAttribute('aria-busy'), 'true')
      assert.equal(go.getAttribute('aria-disabled'), 'true')
      await act(async () => {
        bindings.visits[0].onSuccess?.({})
        bindings.visits[0].onFinish?.()
      })
      assert.equal(states().Visit, 'closing')

      await act(async () => fireEvent.click(ping))
      assert.equal(events, 1)
      assert.equal(states().Stay, 'visible')
      await act(async () => fireEvent.click(other))
      assert.equal(events, 2)
      assert.equal(states().Stay, 'closing')
    } finally {
      window.removeEventListener('toast-event', onEvent)
    }
  })

  test('an unsafe or non-GET action renders a button, never a link', async ({ assert }) => {
    const { bindings } = boot()
    const { item } = mount()
    await show(() => {
      // The store drops the unsafe url and keeps the event, so the action stays.
      toast('Bad', {
        action: { label: 'Go', url: 'javascript:alert(1)', event: 'bad-event' },
        duration: null,
      })
      toast('Post', { action: { label: 'Send', url: '/send', method: 'post' }, duration: null })
    })
    assert.isNull(item('Bad').querySelector('a'))
    assert.isNull(item('Post').querySelector('a'))
    const bad = within(item('Bad')).getByRole('button', { name: 'Go' })
    await act(async () => fireEvent.click(bad))
    assert.lengthOf(bindings.visits, 0)
    await act(async () =>
      fireEvent.click(within(item('Post')).getByRole('button', { name: 'Send' }))
    )
    assert.deepEqual(
      bindings.visits.map((v) => [v.url, v.method]),
      [['/send', 'post']]
    )
  })

  test('a GET action is a link; a plain click runs it, a modified click is the browser’s', async ({
    assert,
  }) => {
    const { bindings, client } = boot()
    const { item } = mount()
    await show(() => {
      toast('Link', { action: { label: 'Open', url: '/reports/1' }, duration: null })
      toast('Tab', {
        action: { label: 'New', url: 'https://example.com/x', newTab: true },
        duration: null,
      })
    })
    const link = within(item('Link')).getByRole('link', { name: 'Open' })
    assert.equal(link.getAttribute('href'), '/reports/1')
    assert.isNull(link.getAttribute('target'))
    assert.isNull(link.getAttribute('rel'))
    const tab = within(item('Tab')).getByRole('link', { name: 'New' })
    assert.equal(tab.getAttribute('target'), '_blank')
    assert.equal(tab.getAttribute('rel'), 'noopener noreferrer')

    // Records whether the Toaster prevented the click, then stops happy-dom's
    // own navigation so the test page stays put.
    const prevented: boolean[] = []
    const record = (event: Event) => {
      prevented.push(event.defaultPrevented)
      event.preventDefault()
    }
    window.addEventListener('click', record)
    try {
      for (const init of [
        { ctrlKey: true },
        { metaKey: true },
        { shiftKey: true },
        { altKey: true },
        { button: 1 },
      ]) {
        await act(async () => fireEvent.click(link, init))
      }
      assert.deepEqual(prevented, [false, false, false, false, false])
      assert.lengthOf(bindings.visits, 0)
      const state = () => client.toast.store.getSnapshot().toasts.find((t) => t.title === 'Link')!
      assert.equal(state().state, 'visible')
      assert.isNull(state().pendingAction)

      await act(async () => fireEvent.click(link))
      assert.deepEqual(prevented.at(-1), true)
      assert.deepEqual(
        bindings.visits.map((v) => v.url),
        ['/reports/1']
      )
    } finally {
      window.removeEventListener('click', record)
    }
  })

  test('while an action is pending, every click on a link is prevented and runs nothing', async ({
    assert,
  }) => {
    const { bindings } = boot()
    const { item } = mount()
    await show(() =>
      toast('Busy', {
        actions: [
          { label: 'First', url: '/first' },
          { label: 'Second', url: '/second' },
        ],
        duration: null,
      })
    )
    await act(async () =>
      fireEvent.click(within(item('Busy')).getByRole('link', { name: 'First' }))
    )
    assert.lengthOf(bindings.visits, 1)

    const second = within(item('Busy')).getByRole('link', { name: 'Second' })
    assert.equal(second.getAttribute('aria-disabled'), 'true')
    const prevented: boolean[] = []
    const record = (event: Event) => {
      prevented.push(event.defaultPrevented)
      event.preventDefault()
    }
    window.addEventListener('click', record)
    window.addEventListener('auxclick', record)
    try {
      for (const init of [{}, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
        await act(async () => fireEvent.click(second, init))
      }
      await act(async () =>
        fireEvent(
          second,
          new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true })
        )
      )
      assert.deepEqual(prevented, [true, true, true, true, true])
      assert.lengthOf(bindings.visits, 1)
    } finally {
      window.removeEventListener('click', record)
      window.removeEventListener('auxclick', record)
    }
  })

  test('Enter on a link action runs it once; keepOpen keeps the toast', async ({ assert }) => {
    const { bindings, client } = boot()
    const { item } = mount()
    await show(() =>
      toast('Enter', { action: { label: 'Go', url: '/go', keepOpen: true }, duration: null })
    )
    const link = within(item('Enter')).getByRole('link', { name: 'Go' })
    // A browser turns Enter on a focused link into a click; happy-dom does
    // not, so the key press is followed by that click.
    await act(async () => {
      fireEvent.keyDown(link, { key: 'Enter', code: 'Enter' })
      fireEvent.click(link)
    })
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/go']
    )
    await act(async () => {
      bindings.visits[0].onSuccess?.({})
      bindings.visits[0].onFinish?.()
    })
    const state = client.toast.store.getSnapshot().toasts.find((t) => t.title === 'Enter')!
    assert.equal(state.state, 'visible')
    assert.isNull(state.pendingAction)
  })

  test('a plain click on a newTab link opens it exactly once, through window.open', async ({
    assert,
  }) => {
    boot()
    const { item } = mount()
    await show(() =>
      toast('Tab', {
        action: { label: 'New', url: 'https://example.com/x', newTab: true },
        duration: null,
      })
    )
    const realOpen = window.open
    const opened: unknown[][] = []
    window.open = ((...args: unknown[]) => {
      opened.push(args)
      return null
    }) as unknown as typeof window.open
    try {
      await act(async () => fireEvent.click(within(item('Tab')).getByRole('link', { name: 'New' })))
    } finally {
      window.open = realOpen
    }
    assert.deepEqual(opened, [['https://example.com/x', '_blank', 'noopener']])
  })

  test('a modified click on a newTab link while an action is pending opens nothing', async ({
    assert,
  }) => {
    const { bindings } = boot()
    const { item } = mount()
    await show(() =>
      toast('Busy tab', {
        actions: [
          { label: 'Visit', url: '/visit' },
          { label: 'New', url: 'https://example.com/x', newTab: true },
        ],
        duration: null,
      })
    )
    await act(async () =>
      fireEvent.click(within(item('Busy tab')).getByRole('link', { name: 'Visit' }))
    )
    const tab = within(item('Busy tab')).getByRole('link', { name: 'New' })
    const realOpen = window.open
    const opened: unknown[][] = []
    window.open = ((...args: unknown[]) => {
      opened.push(args)
      return null
    }) as unknown as typeof window.open
    const prevented: boolean[] = []
    const record = (event: Event) => {
      prevented.push(event.defaultPrevented)
      event.preventDefault()
    }
    window.addEventListener('click', record)
    try {
      await act(async () => fireEvent.click(tab, { ctrlKey: true }))
      assert.deepEqual(prevented, [true])
      assert.deepEqual(opened, [])
      assert.lengthOf(bindings.visits, 1)
    } finally {
      window.removeEventListener('click', record)
      window.open = realOpen
    }
  })

  test('renderToast runAction with a modified click event runs nothing', async ({ assert }) => {
    const { bindings } = boot()
    mount({
      renderToast: (t, { runAction }) => (
        <a href="/r" onClick={(event) => runAction(0, event)}>
          run {t.title}
        </a>
      ),
    })
    await show(() => toast('Custom', { action: { label: 'Go', url: '/r' }, duration: null }))
    const prevented: boolean[] = []
    const record = (event: Event) => {
      prevented.push(event.defaultPrevented)
      event.preventDefault()
    }
    window.addEventListener('click', record)
    try {
      await act(async () => fireEvent.click(screen.getByText('run Custom'), { ctrlKey: true }))
      assert.lengthOf(bindings.visits, 0)
      await act(async () => fireEvent.click(screen.getByText('run Custom')))
      assert.deepEqual(prevented, [false, true])
      assert.lengthOf(bindings.visits, 1)
    } finally {
      window.removeEventListener('click', record)
    }
  })

  test('a locked toast (its item runs an action elsewhere) shows every action disabled, none busy', async ({
    assert,
  }) => {
    const { client } = boot()
    const { item } = mount()
    await show(() =>
      toast('Approve invoice', {
        id: 'n1',
        duration: null,
        actions: [
          { label: 'Approve', url: '/approve', method: 'post' },
          { label: 'Open', url: '/open' },
        ],
      })
    )
    const actions = () => [...item('Approve invoice').querySelectorAll('[data-toast-action]')]
    assert.deepEqual(
      actions().map((a) => a.getAttribute('aria-disabled')),
      [null, null]
    )
    await show(() => setToastLocked(client.toast, 'n1', true))
    assert.deepEqual(
      actions().map((a) => [a.getAttribute('aria-disabled'), a.getAttribute('aria-busy')]),
      [
        ['true', null],
        ['true', null],
      ]
    )
    await show(() => setToastLocked(client.toast, 'n1', false))
    assert.deepEqual(
      actions().map((a) => a.getAttribute('aria-disabled')),
      [null, null]
    )
  })

  test('an empty name is the unnamed Toaster', async ({ assert }) => {
    boot()
    const { region } = mount({ name: '' })
    await show(() => {
      toast('Default one', { duration: null })
      toast('Upload one', { duration: null, toaster: 'uploads' })
    })
    assert.include(region().textContent, 'Default one')
    assert.notInclude(region().textContent, 'Upload one')
    // The controller treats it as unnamed too: its toasts are announced.
    await act(() => tick(250))
    assert.equal(
      region().querySelector('[data-toaster-live="polite"]')!.textContent,
      'Info: Default one.'
    )
  })

  test('a named Toaster shows only its own toasts', async ({ assert }) => {
    boot()
    render(
      <>
        <Toaster />
        <Toaster name="uploads" position="bottom-left" />
      </>
    )
    await show(() => {
      toast('Default one', { duration: null })
      toast('Upload one', { duration: null, toaster: 'uploads' })
    })
    const regions = [...document.querySelectorAll<HTMLElement>('section[data-toaster]')]
    assert.lengthOf(regions, 2)
    const named = regions.find((r) => r.dataset.toaster === 'uploads')!
    const unnamed = regions.find((r) => r !== named)!
    assert.include(named.textContent, 'Upload one')
    assert.notInclude(named.textContent, 'Default one')
    assert.include(unnamed.textContent, 'Default one')
    assert.notInclude(unnamed.textContent, 'Upload one')
    assert.equal(named.querySelector('ol')!.dataset.position, 'bottom-left')
  })

  test('toasts with a position of their own get a list per position, newest first', async ({
    assert,
  }) => {
    boot()
    const { region } = mount({ position: 'top-center' })
    await show(() => {
      toast('A', { duration: null })
      toast('B', { duration: null })
      toast('C', { duration: null, position: 'bottom-left' })
    })
    const lists = [...region().querySelectorAll<HTMLElement>('ol[data-toast-list]')]
    const titles = new Map(
      getNotificationsClient()!
        .toast!.store.getSnapshot()
        .toasts.map((t) => [t.id, t.title])
    )
    assert.deepEqual(
      lists.map((l) => [
        l.dataset.position,
        [...l.children].map((li) => titles.get((li as HTMLElement).dataset.toastId!)),
      ]),
      [
        ['top-center', ['B', 'A']],
        ['bottom-left', ['C']],
      ]
    )
  })

  test('classes merge over the built-in ones', async ({ assert }) => {
    boot()
    const { item } = mount({
      classes: { toast: 'rounded-none my-toast', title: 'font-bold', dismiss: 'p-2' },
    })
    await show(() => toast('Styled', { duration: null }))
    const li = item('Styled')
    assert.include(li.className, 'my-toast')
    assert.include(li.className, 'rounded-none')
    assert.notInclude(li.className.split(' '), 'rounded-toast')
    assert.include(li.className, 'notifications-toast')
    const title = li.querySelector('[data-toast-body] p')!
    assert.include(title.className.split(' '), 'font-bold')
    assert.notInclude(title.className.split(' '), 'font-medium')
    const dismiss = within(li).getByLabelText('Dismiss: Styled')
    assert.include(dismiss.className.split(' '), 'p-2')
    assert.notInclude(dismiss.className.split(' '), 'p-1')
  })

  test('icons: type icons, names from the icons prop and resolvers, images', async ({ assert }) => {
    boot()
    const Upload = (props: { className?: string }) => (
      <svg data-testid="upload" className={props.className} />
    )
    setIconResolver((name) => (name === 'cloud' ? <i data-testid="global-cloud" /> : null))
    // Six toasts: more than the default limit of 5 would queue one.
    getNotificationsClient()!.toast!.configure({ limit: 10 })
    const { item } = mount({ icons: { upload: Upload } })
    await show(() => {
      toast.success('Typed', { duration: null })
      toast('Named', { icon: 'upload', duration: null })
      toast('Global', { icon: 'cloud', duration: null })
      toast('Avatar', { image: '/avatars/1.png', duration: null })
      toast.show('Custom', { type: 'invite', duration: null })
      toast.loading('Busy')
    })
    const icon = (title: string) => item(title).querySelector('[aria-hidden="true"]')!
    assert.isNotNull(icon('Typed').querySelector('svg path'))
    assert.include(icon('Typed').className, 'text-toast-success')
    assert.equal(within(item('Named')).getByTestId('upload').getAttribute('class'), 'size-5')
    within(item('Global')).getByTestId('global-cloud')
    const img = item('Avatar').querySelector('img')!
    assert.equal(img.getAttribute('src'), '/avatars/1.png')
    assert.equal(img.getAttribute('alt'), '')
    // A custom type without an icon shows a dot in the default color.
    assert.isNotNull(icon('Custom').querySelector('span.rounded-full'))
    assert.include(icon('Custom').className, 'text-toast-default')
    assert.include(icon('Busy').querySelector('svg')!.getAttribute('class')!, 'animate-spin')
    assert.equal(item('Busy').getAttribute('aria-busy'), 'true')
  })

  test('the iconResolver prop takes the place of the global resolver', async ({ assert }) => {
    boot()
    setIconResolver(() => <i data-testid="global" />)
    const { item } = mount({
      iconResolver: (name) => (name === 'dismiss' ? <i data-testid="own-dismiss" /> : null),
    })
    await show(() => toast.error('Oops', { duration: null }))
    within(item('Oops')).getByTestId('own-dismiss')
    assert.isNull(within(item('Oops')).queryByTestId('global'))
  })

  test('icon false renders no icon at all, nor the image', async ({ assert }) => {
    boot()
    const { item } = mount()
    await show(() => {
      toast.success('Bare', { icon: false, image: '/avatars/1.png', duration: null })
      toast.success('Iconic', { duration: null })
    })
    const iconSpan = (title: string) =>
      item(title).querySelector(`span[aria-hidden="true"][class*="${iconClass.split(' ')[0]}"]`)
    assert.isNull(iconSpan('Bare'))
    assert.isNull(item('Bare').querySelector('img'))
    assert.isNotNull(iconSpan('Iconic'))
    // The type is still announced before the title.
    assert.include(item('Bare').textContent, 'Success: Bare')
  })

  test('a toast sent to a Toaster name nobody mounted warns once per name', async ({ assert }) => {
    boot()
    const warnings: string[] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => void warnings.push(args.map(String).join(' '))
    try {
      render(
        <>
          <Toaster />
          <Toaster name="uploads" />
        </>
      )
      await show(() => {
        toast('Seen', { toaster: 'uploads', duration: null })
        toast('Lost', { toaster: 'ghost', duration: null })
        toast('Lost again', { toaster: 'ghost', duration: null })
      })
      await act(() => tick(5))
    } finally {
      console.warn = original
    }
    assert.lengthOf(warnings, 1)
    assert.include(warnings[0], 'no <Toaster name="ghost"> is mounted')
  })

  test('renderIcon replaces the icon', async () => {
    boot()
    const { item } = mount({ renderIcon: (t) => <b data-testid="icon">{t.type}</b> })
    await show(() => toast.warning('Careful', { duration: null }))
    within(item('Careful')).getByTestId('icon')
  })

  test('labels override the translations per Toaster', async ({ assert }) => {
    boot()
    const { region, item } = mount({
      hotkey: ['altKey', 'KeyT'],
      labels: {
        region: 'Avisos',
        dismiss: 'Fechar {title}',
        count: '{count} vezes',
        types: { success: 'Sucesso' },
      },
    })
    await show(() => {
      toast.success('Salvo', { duration: null })
      toast.success('Salvo', { duration: null })
    })
    assert.equal(region().getAttribute('aria-label'), 'Avisos (Alt+T)')
    within(item('Salvo')).getByLabelText('Fechar Salvo')
    within(item('Salvo')).getByText('Sucesso:', { exact: false })
    assert.equal(item('Salvo').querySelector('[data-toast-count]')!.textContent, '2 vezes')
  })

  test('hotkey false leaves the shortcut out of the region name', async ({ assert }) => {
    boot()
    const { region } = mount({ hotkey: false })
    assert.equal(region().getAttribute('aria-label'), 'Notifications')
  })

  test('progress: a countdown bar on timed toasts, a progressbar for work done', async ({
    assert,
  }) => {
    boot()
    const { item } = mount({ progress: true })
    await show(() => {
      toast('Timed', { duration: 5000 })
      toast('Sticky', { duration: null })
      toast.loading('Upload', { progress: 0.42 })
    })
    const bar = item('Timed').querySelector('[data-toast-progress]')!
    assert.isTrue(bar.classList.contains('notifications-toast-progress'))
    assert.equal(bar.getAttribute('aria-hidden'), 'true')
    assert.isNull(item('Sticky').querySelector('[data-toast-progress]'))
    const progressbar = within(item('Upload')).getByRole('progressbar')
    assert.equal(progressbar.getAttribute('aria-valuenow'), '42')
    assert.equal(progressbar.getAttribute('aria-label'), 'Upload')
  })

  test('without the progress prop there is no countdown bar', async ({ assert }) => {
    boot()
    const { item } = mount()
    await show(() => toast('Timed', { duration: 5000 }))
    assert.isNull(item('Timed').querySelector('[data-toast-progress]'))
  })

  test('Escape on a focused toast dismisses it through the controller', async ({ assert }) => {
    const { client } = boot()
    const { item } = mount()
    const closed: string[] = []
    await show(() => toast('Esc', { duration: null, onClose: (reason) => closed.push(reason) }))
    const li = item('Esc')
    li.focus()
    await act(async () => fireEvent.keyDown(li, { key: 'Escape', code: 'Escape' }))
    assert.deepEqual(closed, ['escape'])
    assert.equal(client.toast.store.getSnapshot().toasts[0].state, 'closing')
  })

  test('unmounting removes the host and stops the controller', async ({ assert }) => {
    boot()
    const { view } = mount()
    await show(() => toast('Gone', { duration: null }))
    assert.isNotNull(document.querySelector('[data-toaster]'))
    view.unmount()
    assert.isNull(document.querySelector('[data-toaster]'))
    assert.isNull(document.querySelector('.notifications-toaster-host'))
  })

  test('StrictMode mounts once and leaves a single host', async ({ assert }) => {
    boot()
    const view = render(
      <StrictMode>
        <Toaster />
      </StrictMode>
    )
    await show(() => toast('Strict', { duration: null }))
    assert.lengthOf(document.querySelectorAll('.notifications-toaster-host'), 1)
    assert.lengthOf(document.querySelectorAll('[data-toaster]'), 1)
    view.unmount()
    assert.lengthOf(document.querySelectorAll('.notifications-toaster-host'), 0)
  })

  test('renderToString without window renders nothing and does not throw', ({ assert }) => {
    const html = withoutWindow(() => renderToString(<Toaster />))
    assert.equal(html, '')
  })

  test('renderToString after init with toasts still renders nothing', ({ assert }) => {
    const { client } = boot()
    client.toast.info('Server side', { duration: null })
    const html = withoutWindow(() => renderToString(<Toaster progress />))
    assert.equal(html, '')
  })
})

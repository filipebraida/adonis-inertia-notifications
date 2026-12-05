// Adapted from inertiaui/notifications (react/src/Toaster.tsx behaviour, docs/toasts/toaster.md), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { fireEvent, within } from '@testing-library/dom'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import { setToastLocked } from '../../../src/client/core/toast_store.ts'
import { toast } from '../../../src/client/core/facade.ts'
import { iconClass } from '../../../src/client/ui/classes.ts'
import { setIconResolver } from '../../../src/client/ui/icon_resolver.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, prop } from '../inbox_setup.ts'
import { cleanupFrameworks, frameworks, type Framework } from './driver.ts'

/**
 * The Toaster's scenarios without render props, run once per framework
 * through the driver: what one framework's Toaster does, the other's does,
 * with the same markup.
 */

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

function boot() {
  const bindings = fakeBindings()
  const client = initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
  return { bindings, client }
}

const region = () => document.querySelector<HTMLElement>('section[data-toaster]')!

/** The newest open toast with this title, found through the store. */
const item = (title: string) => {
  const found = getNotificationsClient()!
    .toast.store.getSnapshot()
    .toasts.findLast((t) => t.title === title)
  if (!found) throw new Error(`no toast titled ${title}`)
  return document.querySelector<HTMLElement>(`li[data-toast-id="${found.id}"]`)!
}

/** Records whether the Toaster prevented each event, then stops happy-dom's navigation. */
function recordPrevented(types: string[]) {
  const prevented: boolean[] = []
  const record = (event: Event) => {
    prevented.push(event.defaultPrevented)
    event.preventDefault()
  }
  for (const type of types) window.addEventListener(type, record)
  return {
    prevented,
    stop: () => types.forEach((type) => window.removeEventListener(type, record)),
  }
}

function replaceOpen() {
  const realOpen = window.open
  const opened: unknown[][] = []
  window.open = ((...args: unknown[]) => {
    opened.push(args)
    return null
  }) as unknown as typeof window.open
  return { opened, restore: () => (window.open = realOpen) }
}

/**
 * The markup with the toasts' random ids out, and what each framework
 * writes for nothing: React's text separators, Vue's empty placeholder.
 */
const normalized = (html: string) =>
  html
    .replaceAll(/data-toast-id="[^"]*"/g, 'data-toast-id=""')
    .replaceAll('<!-- -->', '')
    .replaceAll('<!---->', '')

/**
 * An element's markup with its attributes in name order (the frameworks
 * write them in their own order) and the toasts' random ids out.
 */
function canonical(element: Element): string {
  const copy = element.cloneNode(true) as Element
  for (const el of [copy, ...copy.querySelectorAll('*')]) {
    const attributes = [...el.attributes].map((a) => [a.name, a.value] as const)
    for (const [name] of attributes) el.removeAttribute(name)
    for (const [name, value] of attributes.sort(([a], [b]) => a.localeCompare(b))) {
      el.setAttribute(name, value)
    }
  }
  return normalized(copy.outerHTML)
}

function scenarios(fw: Framework) {
  const show = (fn: () => unknown) => fw.act(fn)

  test(`${fw.name}: shows a toast with its title, description, action and dismiss button`, async ({
    assert,
  }) => {
    boot()
    const view = await fw.mount('Toaster', {})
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
    assert.equal(li.tabIndex, 0)
    assert.isTrue(li.classList.contains('notifications-toast'))
    const list = li.parentElement!
    assert.equal(list.tagName, 'OL')
    assert.isTrue(list.classList.contains('notifications-toast-list'))
    assert.equal(list.dataset.position, 'bottom-right')
    assert.equal(list.getAttribute('role'), 'list')
    const body = li.querySelector('[data-toast-body]')!
    assert.include(body.textContent, 'Saved')
    assert.include(body.textContent, 'Your changes are live.')
    assert.equal(within(li).getByText('Success:', { exact: false }).className, 'sr-only')
    within(li).getByRole('button', { name: 'Undo' })
    within(li).getByRole('button', { name: 'Dismiss: Saved' })
    // In a host of its own on the body, not in the app's tree.
    assert.isNull(view.container.querySelector('[data-toaster]'))
    assert.equal(region().parentElement!.parentElement, document.body)
    assert.equal(region().getAttribute('aria-label'), 'Notifications (F8)')
    assert.equal(region().tabIndex, -1)
    assert.isNotNull(region().querySelector('[data-toaster-live="polite"][role="status"]'))
    assert.isNotNull(
      region().querySelector('[data-toaster-live="assertive"][aria-live="assertive"]')
    )
  })

  test(`${fw.name}: the dismiss button closes the toast`, async ({ assert }) => {
    const { client } = boot()
    await fw.mount('Toaster', {})
    const closed: string[] = []
    await show(() => toast('Bye', { duration: null, onClose: (reason) => closed.push(reason) }))
    await show(() => fireEvent.click(within(item('Bye')).getByLabelText('Dismiss: Bye')))
    assert.deepEqual(closed, ['dismiss'])
    assert.equal(client.toast.store.getSnapshot().toasts[0].state, 'closing')
  })

  test(`${fw.name}: an error is announced assertively, others politely`, async ({ assert }) => {
    boot()
    await fw.mount('Toaster', {})
    await show(() => toast.error('Payment failed', { description: 'Card declined.' }))
    await show(() => tick(250))
    const assertive = region().querySelector('[data-toaster-live="assertive"]')!
    const polite = region().querySelector('[data-toaster-live="polite"]')!
    assert.equal(assertive.textContent, 'Error: Payment failed. Card declined.')
    assert.equal(polite.textContent, '')
    await show(() => toast.info('Synced'))
    await show(() => tick(150))
    assert.equal(polite.textContent, 'Info: Synced.')
  })

  test(`${fw.name}: the live regions stay the same elements across renders`, async ({ assert }) => {
    boot()
    const view = await fw.mount('Toaster', {})
    const before = [...region().querySelectorAll('[data-toaster-live]')]
    await show(() => toast('One', { duration: null }))
    await show(() => toast('Two', { duration: null, position: 'top-left' }))
    await view.update({ expand: true })
    const after = [...region().querySelectorAll('[data-toaster-live]')]
    assert.lengthOf(after, 2)
    assert.strictEqual(after[0], before[0])
    assert.strictEqual(after[1], before[1])
  })

  test(`${fw.name}: an action runs through runAction and closes the toast unless keepOpen`, async ({
    assert,
  }) => {
    const { bindings, client } = boot()
    await fw.mount('Toaster', {})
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
      const ping = within(item('Stay')).getByRole('button', { name: 'Ping' })
      const other = within(item('Stay')).getByRole('button', { name: 'Other' })
      assert.include(ping.className, 'text-toast-action')
      assert.notInclude(other.className, 'text-toast-action')
      assert.include(other.className, 'border-toast-border')
      await show(() => fireEvent.click(within(item('Visit')).getByRole('link', { name: 'Go' })))
      assert.deepEqual(
        bindings.visits.map((v) => v.url),
        ['/go']
      )
      const states = () =>
        Object.fromEntries(client.toast.store.getSnapshot().toasts.map((t) => [t.title, t.state]))
      // The spinner shows while the visit runs.
      const go = within(item('Visit')).getByRole('link', { name: 'Go' })
      assert.equal(go.getAttribute('aria-busy'), 'true')
      assert.equal(go.getAttribute('aria-disabled'), 'true')
      assert.isNotNull(go.querySelector('svg.animate-spin, svg[class*="animate-spin"]'))
      await show(() => {
        bindings.visits[0].onSuccess?.({})
        bindings.visits[0].onFinish?.()
      })
      assert.equal(states().Visit, 'closing')
      await show(() => fireEvent.click(ping))
      assert.equal(events, 1)
      assert.equal(states().Stay, 'visible')
      await show(() => fireEvent.click(other))
      assert.equal(events, 2)
      assert.equal(states().Stay, 'closing')
    } finally {
      window.removeEventListener('toast-event', onEvent)
    }
  })

  test(`${fw.name}: an unsafe or non-GET action renders a button, never a link`, async ({
    assert,
  }) => {
    const { bindings } = boot()
    await fw.mount('Toaster', {})
    await show(() => {
      toast('Bad', {
        action: { label: 'Go', url: 'javascript:alert(1)', event: 'bad-event' },
        duration: null,
      })
      toast('Post', { action: { label: 'Send', url: '/send', method: 'post' }, duration: null })
    })
    assert.isNull(item('Bad').querySelector('a'))
    assert.isNull(item('Post').querySelector('a'))
    await show(() => fireEvent.click(within(item('Bad')).getByRole('button', { name: 'Go' })))
    assert.lengthOf(bindings.visits, 0)
    await show(() => fireEvent.click(within(item('Post')).getByRole('button', { name: 'Send' })))
    assert.deepEqual(
      bindings.visits.map((v) => [v.url, v.method]),
      [['/send', 'post']]
    )
  })

  test(`${fw.name}: a GET action is a link; a plain click runs it, a modified one is the browser’s`, async ({
    assert,
  }) => {
    const { bindings, client } = boot()
    await fw.mount('Toaster', {})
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
    const { prevented, stop } = recordPrevented(['click'])
    try {
      for (const init of [
        { ctrlKey: true },
        { metaKey: true },
        { shiftKey: true },
        { altKey: true },
        { button: 1 },
      ]) {
        await show(() => fireEvent.click(link, init))
      }
      assert.deepEqual(prevented, [false, false, false, false, false])
      assert.lengthOf(bindings.visits, 0)
      const state = () => client.toast.store.getSnapshot().toasts.find((t) => t.title === 'Link')!
      assert.equal(state().state, 'visible')
      assert.isNull(state().pendingAction)
      await show(() => fireEvent.click(link))
      assert.deepEqual(prevented.at(-1), true)
      assert.deepEqual(
        bindings.visits.map((v) => v.url),
        ['/reports/1']
      )
    } finally {
      stop()
    }
  })

  test(`${fw.name}: while an action is pending, every click on a link is prevented`, async ({
    assert,
  }) => {
    const { bindings } = boot()
    await fw.mount('Toaster', {})
    await show(() =>
      toast('Busy', {
        actions: [
          { label: 'First', url: '/first' },
          { label: 'Second', url: '/second' },
        ],
        duration: null,
      })
    )
    await show(() => fireEvent.click(within(item('Busy')).getByRole('link', { name: 'First' })))
    assert.lengthOf(bindings.visits, 1)
    const second = within(item('Busy')).getByRole('link', { name: 'Second' })
    assert.equal(second.getAttribute('aria-disabled'), 'true')
    const { prevented, stop } = recordPrevented(['click', 'auxclick'])
    try {
      for (const init of [{}, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
        await show(() => fireEvent.click(second, init))
      }
      await show(() =>
        fireEvent(
          second,
          new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true })
        )
      )
      assert.deepEqual(prevented, [true, true, true, true, true])
      assert.lengthOf(bindings.visits, 1)
    } finally {
      stop()
    }
  })

  test(`${fw.name}: Enter on a link action runs it once; keepOpen keeps the toast`, async ({
    assert,
  }) => {
    const { bindings, client } = boot()
    await fw.mount('Toaster', {})
    await show(() =>
      toast('Enter', { action: { label: 'Go', url: '/go', keepOpen: true }, duration: null })
    )
    const link = within(item('Enter')).getByRole('link', { name: 'Go' })
    await show(() => {
      fireEvent.keyDown(link, { key: 'Enter', code: 'Enter' })
      fireEvent.click(link)
    })
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/go']
    )
    await show(() => {
      bindings.visits[0].onSuccess?.({})
      bindings.visits[0].onFinish?.()
    })
    const state = client.toast.store.getSnapshot().toasts.find((t) => t.title === 'Enter')!
    assert.equal(state.state, 'visible')
    assert.isNull(state.pendingAction)
  })

  test(`${fw.name}: a plain click on a newTab link opens it once, through window.open`, async ({
    assert,
  }) => {
    boot()
    await fw.mount('Toaster', {})
    await show(() =>
      toast('Tab', {
        action: { label: 'New', url: 'https://example.com/x', newTab: true },
        duration: null,
      })
    )
    const { opened, restore } = replaceOpen()
    try {
      await show(() => fireEvent.click(within(item('Tab')).getByRole('link', { name: 'New' })))
    } finally {
      restore()
    }
    assert.deepEqual(opened, [['https://example.com/x', '_blank', 'noopener']])
  })

  test(`${fw.name}: a modified click on a newTab link while an action is pending opens nothing`, async ({
    assert,
  }) => {
    const { bindings } = boot()
    await fw.mount('Toaster', {})
    await show(() =>
      toast('Busy tab', {
        actions: [
          { label: 'Visit', url: '/visit' },
          { label: 'New', url: 'https://example.com/x', newTab: true },
        ],
        duration: null,
      })
    )
    await show(() => fireEvent.click(within(item('Busy tab')).getByRole('link', { name: 'Visit' })))
    const tab = within(item('Busy tab')).getByRole('link', { name: 'New' })
    const { opened, restore } = replaceOpen()
    const { prevented, stop } = recordPrevented(['click'])
    try {
      await show(() => fireEvent.click(tab, { ctrlKey: true }))
      assert.deepEqual(prevented, [true])
      assert.deepEqual(opened, [])
      assert.lengthOf(bindings.visits, 1)
    } finally {
      stop()
      restore()
    }
  })

  test(`${fw.name}: a locked toast shows every action disabled, none busy`, async ({ assert }) => {
    const { client } = boot()
    await fw.mount('Toaster', {})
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

  test(`${fw.name}: an empty name is the unnamed Toaster`, async ({ assert }) => {
    boot()
    await fw.mount('Toaster', { name: '' })
    await show(() => {
      toast('Default one', { duration: null })
      toast('Upload one', { duration: null, toaster: 'uploads' })
    })
    assert.include(region().textContent, 'Default one')
    assert.notInclude(region().textContent, 'Upload one')
    await show(() => tick(250))
    assert.equal(
      region().querySelector('[data-toaster-live="polite"]')!.textContent,
      'Info: Default one.'
    )
  })

  test(`${fw.name}: a named Toaster shows only its own toasts`, async ({ assert }) => {
    boot()
    await fw.mount('Toaster', {})
    await fw.mount('Toaster', { name: 'uploads', position: 'bottom-left' })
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

  test(`${fw.name}: a list per position, newest first`, async ({ assert }) => {
    boot()
    await fw.mount('Toaster', { position: 'top-center' })
    await show(() => {
      toast('A', { duration: null })
      toast('B', { duration: null })
      toast('C', { duration: null, position: 'bottom-left' })
    })
    const lists = [...region().querySelectorAll<HTMLElement>('ol[data-toast-list]')]
    const titles = new Map(
      getNotificationsClient()!
        .toast.store.getSnapshot()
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

  test(`${fw.name}: classes merge over the built-in ones`, async ({ assert }) => {
    boot()
    await fw.mount('Toaster', {
      classes: { toast: 'rounded-none my-toast', title: 'font-bold', dismiss: 'p-2' },
    })
    await show(() => toast('Styled', { duration: null }))
    const li = item('Styled')
    assert.include(li.className, 'my-toast')
    assert.notInclude(li.className.split(' '), 'rounded-toast')
    assert.include(li.className, 'notifications-toast')
    const title = li.querySelector('[data-toast-body] p')!
    assert.include(title.className.split(' '), 'font-bold')
    assert.notInclude(title.className.split(' '), 'font-medium')
    const dismiss = within(li).getByLabelText('Dismiss: Styled')
    assert.include(dismiss.className.split(' '), 'p-2')
    assert.notInclude(dismiss.className.split(' '), 'p-1')
  })

  test(`${fw.name}: type icons, built-in names, images, a dot for custom types, a spinner`, async ({
    assert,
  }) => {
    boot()
    getNotificationsClient()!.toast.configure({ limit: 10 })
    await fw.mount('Toaster', {})
    await show(() => {
      toast.success('Typed', { duration: null })
      toast('Named', { icon: 'dismiss', duration: null })
      toast('Avatar', { image: '/avatars/1.png', duration: null })
      toast.show('Custom', { type: 'invite', duration: null })
      toast.loading('Busy')
    })
    const icon = (title: string) => item(title).querySelector('[aria-hidden="true"]')!
    assert.isNotNull(icon('Typed').querySelector('svg path'))
    assert.include(icon('Typed').className, 'text-toast-success')
    assert.isNotNull(icon('Named').querySelector('svg path'))
    const img = item('Avatar').querySelector('img')!
    assert.equal(img.getAttribute('src'), '/avatars/1.png')
    assert.equal(img.getAttribute('alt'), '')
    assert.isNotNull(icon('Custom').querySelector('span.rounded-full'))
    assert.include(icon('Custom').className, 'text-toast-default')
    assert.include(icon('Busy').querySelector('svg')!.getAttribute('class')!, 'animate-spin')
    assert.equal(item('Busy').getAttribute('aria-busy'), 'true')
  })

  test(`${fw.name}: a resolver value of another framework keeps the built-in icon`, async ({
    assert,
  }) => {
    boot()
    // Neither a component nor an element of this framework.
    setIconResolver(() => ({ some: 'thing' }))
    await fw.mount('Toaster', {})
    await show(() => toast.error('Oops', { duration: null }))
    const dismiss = within(item('Oops')).getByLabelText('Dismiss: Oops')
    assert.isNotNull(dismiss.querySelector('svg path'))
  })

  test(`${fw.name}: icon false renders no icon at all, nor the image`, async ({ assert }) => {
    boot()
    await fw.mount('Toaster', {})
    await show(() => {
      toast.success('Bare', { icon: false, image: '/avatars/1.png', duration: null })
      toast.success('Iconic', { duration: null })
    })
    const iconSpan = (title: string) =>
      item(title).querySelector(`span[aria-hidden="true"][class*="${iconClass.split(' ')[0]}"]`)
    assert.isNull(iconSpan('Bare'))
    assert.isNull(item('Bare').querySelector('img'))
    assert.isNotNull(iconSpan('Iconic'))
    assert.include(item('Bare').textContent, 'Success: Bare')
  })

  test(`${fw.name}: a toast sent to a Toaster name nobody mounted warns once per name`, async ({
    assert,
  }) => {
    boot()
    const warnings: string[] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => void warnings.push(args.map(String).join(' '))
    try {
      await fw.mount('Toaster', {})
      await fw.mount('Toaster', { name: 'uploads' })
      await show(() => {
        toast('Seen', { toaster: 'uploads', duration: null })
        toast('Lost', { toaster: 'ghost', duration: null })
        toast('Lost again', { toaster: 'ghost', duration: null })
      })
      await show(() => tick(5))
    } finally {
      console.warn = original
    }
    assert.lengthOf(warnings, 1)
    assert.include(warnings[0], 'no <Toaster name="ghost"> is mounted')
  })

  test(`${fw.name}: labels override the translations per Toaster`, async ({ assert }) => {
    boot()
    await fw.mount('Toaster', {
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

  test(`${fw.name}: the provider’s labels, and a Toaster’s own still win`, async ({ assert }) => {
    boot()
    const page = { url: BASE, props: { inbox: prop() } }
    const labels = {
      toaster_label: 'Avisos',
      toast_dismiss: 'Fechar: {title}',
      toast_count: '{count} vezes',
      toast_type_success: 'Sucesso',
    }
    const view = await fw.mount('Toaster', { hotkey: false }, { page, labels })
    await show(() => {
      toast.success('Salvo', { duration: null })
      toast.success('Salvo', { duration: null })
    })
    assert.equal(region().getAttribute('aria-label'), 'Avisos')
    assert.isNotNull(item('Salvo').querySelector('[aria-label="Fechar: Salvo"]'))
    assert.include(item('Salvo').textContent, 'Sucesso:')
    assert.equal(item('Salvo').querySelector('[data-toast-count]')!.textContent, '2 vezes')
    await view.update({
      hotkey: false,
      labels: { region: 'Minha região', types: { success: 'Feito' } },
    })
    assert.equal(region().getAttribute('aria-label'), 'Minha região')
    assert.include(item('Salvo').textContent, 'Feito:')
    assert.isNotNull(item('Salvo').querySelector('[aria-label="Fechar: Salvo"]'))
  })

  test(`${fw.name}: hotkey false leaves the shortcut out of the region name`, async ({
    assert,
  }) => {
    boot()
    await fw.mount('Toaster', { hotkey: false })
    assert.equal(region().getAttribute('aria-label'), 'Notifications')
  })

  test(`${fw.name}: progress: a countdown bar on timed toasts, a progressbar for work done`, async ({
    assert,
  }) => {
    boot()
    await fw.mount('Toaster', { progress: true })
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

  test(`${fw.name}: without the progress prop there is no countdown bar`, async ({ assert }) => {
    boot()
    await fw.mount('Toaster', {})
    await show(() => toast('Timed', { duration: 5000 }))
    assert.isNull(item('Timed').querySelector('[data-toast-progress]'))
  })

  test(`${fw.name}: Escape on a focused toast dismisses it through the controller`, async ({
    assert,
  }) => {
    const { client } = boot()
    await fw.mount('Toaster', {})
    const closed: string[] = []
    await show(() => toast('Esc', { duration: null, onClose: (reason) => closed.push(reason) }))
    const li = item('Esc')
    li.focus()
    await show(() => fireEvent.keyDown(li, { key: 'Escape', code: 'Escape' }))
    assert.deepEqual(closed, ['escape'])
    assert.equal(client.toast.store.getSnapshot().toasts[0].state, 'closing')
  })

  test(`${fw.name}: F8 focuses the newest toast and pauses it`, async ({ assert }) => {
    const { client } = boot()
    await fw.mount('Toaster', {})
    await show(() => {
      toast('Older', { duration: 5000 })
      toast('Newer', { duration: 5000 })
    })
    await show(() => fireEvent.keyDown(document, { key: 'F8', code: 'F8' }))
    assert.strictEqual(document.activeElement, item('Newer'))
    const newer = client.toast.store.getSnapshot().toasts.find((t) => t.title === 'Newer')!
    assert.isTrue(client.toast.timer(newer.id)!.paused)
  })

  test(`${fw.name}: hovering the stack pauses it, leaving resumes`, async ({ assert }) => {
    const { client } = boot()
    await fw.mount('Toaster', {})
    await show(() => toast('Saved', { duration: 5000 }))
    const id = client.toast.store.getSnapshot().toasts[0].id
    // happy-dom does not track :hover; the pointer is over the toast here.
    const proto = Element.prototype as unknown as { matches(selector: string): boolean }
    const matches = proto.matches
    let hovering: Element | null = item('Saved')
    proto.matches = function (this: Element, selector: string) {
      if (selector === ':hover') return !!hovering && this.contains(hovering)
      return matches.call(this, selector)
    }
    try {
      await show(() =>
        item('Saved').dispatchEvent(
          new MouseEvent('pointerover', { bubbles: true, ...{ pointerType: 'mouse' } })
        )
      )
      assert.isTrue(client.toast.timer(id)!.paused)
      assert.equal(item('Saved').parentElement!.dataset.expanded, 'true')
      hovering = null
      await show(() => {
        const out = new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body })
        Object.defineProperty(out, 'pointerType', { value: 'mouse' })
        item('Saved').dispatchEvent(out)
      })
      assert.isFalse(client.toast.timer(id)!.paused)
    } finally {
      proto.matches = matches
    }
  })

  test(`${fw.name}: dragging a toast toward its edge dismisses it`, async ({ assert }) => {
    boot()
    await fw.mount('Toaster', {})
    const closed: string[] = []
    await show(() => toast('Swiped', { duration: null, onClose: (reason) => closed.push(reason) }))
    const li = item('Swiped')
    const pointer = (type: string, init: Record<string, unknown>) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init })
      for (const [key, value] of Object.entries(init)) {
        if (!(key in event) || (event as never)[key] !== value) {
          Object.defineProperty(event, key, { value })
        }
      }
      return event
    }
    const base = { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1 }
    await show(() => {
      li.dispatchEvent(pointer('pointerdown', { ...base, clientX: 100 }))
      li.dispatchEvent(pointer('pointermove', { ...base, clientX: 140 }))
      li.dispatchEvent(pointer('pointermove', { ...base, clientX: 180 }))
      li.dispatchEvent(pointer('pointerup', { ...base, buttons: 0, clientX: 180 }))
    })
    assert.deepEqual(closed, ['swipe'])
  })

  test(`${fw.name}: toast.promise turns the loading toast into its outcome`, async ({ assert }) => {
    boot()
    await fw.mount('Toaster', {})
    let resolve!: (value: string) => void
    const work = new Promise<string>((done) => (resolve = done))
    await show(() => {
      void toast.promise(work, {
        loading: 'Saving…',
        success: (value: string) => `Saved ${value}`,
        error: 'Failed',
      })
    })
    assert.equal(item('Saving…').dataset.type, 'loading')
    await show(async () => {
      resolve('draft')
      await work
      await tick()
    })
    assert.equal(item('Saved draft').dataset.type, 'success')
  })

  test(`${fw.name}: unmounting removes the host and stops the controller`, async ({ assert }) => {
    boot()
    const view = await fw.mount('Toaster', {})
    await show(() => toast('Gone', { duration: null }))
    assert.isNotNull(document.querySelector('[data-toaster]'))
    await view.unmount()
    assert.isNull(document.querySelector('[data-toaster]'))
    assert.isNull(document.querySelector('.notifications-toaster-host'))
  })

  test(`${fw.name}: on the server, nothing renders and nothing throws`, async ({ assert }) => {
    assert.equal(normalized(await fw.renderToString('Toaster', {})), '')
    const { client } = boot()
    client.toast.info('Server side', { duration: null })
    assert.equal(normalized(await fw.renderToString('Toaster', { progress: true })), '')
  })
}

test.group('Toaster parity', (group) => {
  group.each.teardown(() => {
    cleanupFrameworks()
    getNotificationsClient()?.destroy()
    setIconResolver(null)
  })

  for (const fw of frameworks) scenarios(fw)

  test('both frameworks render the same markup for the same toasts', async ({ assert }) => {
    const markup: string[] = []
    for (const fw of frameworks) {
      boot()
      const view = await fw.mount('Toaster', { progress: true, classes: { toast: 'my-toast' } })
      await fw.act(() => {
        toast.success('Saved', {
          description: 'Your changes are live.',
          actions: [
            { label: 'Open', url: '/open' },
            { label: 'Undo', event: 'undo' },
          ],
          duration: 5000,
        })
        toast.loading('Upload', { progress: 0.5, position: 'top-left' })
        toast.show('Custom', { type: 'invite', duration: null })
        toast.info('Twice', { duration: null })
        toast.info('Twice', { duration: null })
      })
      // The countdown bar shows the time left at the moment it was read.
      markup.push(canonical(region()).replaceAll(/scaleX\([^)]*\)/g, 'scaleX()'))
      await view.unmount()
      getNotificationsClient()!.destroy()
    }
    assert.equal(markup[1], markup[0])
  })
})

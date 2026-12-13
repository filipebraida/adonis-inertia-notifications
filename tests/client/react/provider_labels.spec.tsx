import { test } from '@japa/runner'
import { act, cleanup, render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'

import { getNotificationsClient } from '../../../src/client/core/init.ts'
import {
  InboxHeader,
  ItemGroup,
  NotificationCenter,
  NotificationItem,
  NotificationList,
  NotificationsProvider,
  SelectionBar,
  Toaster,
  groupItems,
  toast,
  useNotificationLabels,
  type NotificationLabels,
} from '../../../src/client/react/index.ts'
import { loadPanel } from '../../../src/client/react/notification_center.tsx'
import { bellLabel } from '../../../src/client/ui/notification_center.ts'
import {
  setTranslations,
  registerDefaults,
  resetTranslations,
} from '../../../src/client/ui/translations.ts'
import { DEFAULT_TRANSLATIONS } from '../../../src/client/ui/translations/all.ts'
import type { InboxCounts, InboxItem } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings, type RecordedRequest, initAll } from '../helpers.ts'
import { BASE, ID1, ID2, item, ok, prop, tick } from '../inbox_setup.ts'

const CHANNEL = 'notifications/users/1'
const NOON = Date.parse('2026-12-02T12:00:00.000Z')
const ALLOWED = ['read', 'unread', 'archive', 'unarchive', 'delete']

const row = (id: string, over: Partial<InboxItem> = {}) =>
  item(id, { group: null, toast: null, createdAt: '2026-12-02T11:00:00.000Z', ...over })

const countsOf = (unread: number, unseen = unread, at = NOON): InboxCounts => ({
  unread,
  unseen,
  at,
})

/** Every text of the notification center in Portuguese, with plurals as functions. */
const PT: NotificationLabels = {
  inbox_bell: 'Notificações',
  inbox_bell_new: ({ number, count }) =>
    number === 1 ? 'Notificações, 1 nova' : `Notificações, ${String(count)} novas`,
  inbox_title: 'Notificações',
  inbox_all: 'Todas',
  inbox_unread: 'Não lidas',
  inbox_archived: 'Arquivadas',
  inbox_mark_all_as_read: 'Marcar todas como lidas',
  inbox_more_actions: 'Mais ações',
  inbox_archive_all: 'Arquivar todas',
  inbox_categories: 'Categorias',
  inbox_all_categories: 'Todas as categorias',
  inbox_item_control: '{action}: {title}',
  inbox_mark_as_read: 'Marcar como lida',
  inbox_mark_as_unread: 'Marcar como não lida',
  inbox_archive: 'Arquivar',
  inbox_delete: 'Excluir',
  inbox_select: 'Selecionar: {title}',
  inbox_unread_state: 'Não lida',
  inbox_just_now: 'Agora mesmo',
  inbox_show_more: ({ count }) =>
    count === 1 ? 'Mostrar mais 1' : `Mostrar mais ${String(count)}`,
  inbox_selection: 'Notificações selecionadas',
  inbox_select_all: 'Selecionar todas',
  inbox_selected: ({ count }) => (count === 1 ? '1 selecionada' : `${String(count)} selecionadas`),
  inbox_read_selected: 'Marcar selecionadas como lidas',
  inbox_clear_selection: 'Limpar seleção',
  inbox_loading: 'Carregando notificações…',
  inbox_empty: 'Você não tem notificações.',
  inbox_today: 'Hoje',
  inbox_yesterday: 'Ontem',
  inbox_view_all: 'Ver todas as notificações',
  inbox_load_more: 'Carregar mais',
  toaster_label: 'Avisos',
  toaster_hotkey_alt: 'Alt',
  toaster_label_with_hotkey: '{label} (atalho {hotkey})',
  toast_dismiss: 'Fechar: {title}',
  toast_count: '{count} vezes',
  toast_type_success: 'Sucesso',
}

function withoutWindow<T>(fn: () => T): T {
  const names = ['window', 'document'] as const
  const descriptors = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name)!)
  for (const name of names) Reflect.deleteProperty(globalThis, name)
  try {
    return fn()
  } finally {
    names.forEach((name, index) => Object.defineProperty(globalThis, name, descriptors[index]))
  }
}

function visitUrl(url: string) {
  const happy = (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM
  const before = window.location.href
  happy.setURL(`http://localhost${url}`)
  return () => happy.setURL(before)
}

function freezeNow(time: number) {
  const original = Date.now
  Date.now = () => time
  return () => {
    Date.now = original
  }
}

const elementProto = Element.prototype as unknown as Record<string, unknown>

/** Enough of the Popover API for the bell to render as a popover trigger. */
function emulatePopover() {
  const had = Object.getOwnPropertyDescriptor(elementProto, 'showPopover')
  const hadHide = Object.getOwnPropertyDescriptor(elementProto, 'hidePopover')
  const hadToggle = Object.getOwnPropertyDescriptor(elementProto, 'togglePopover')
  elementProto.showPopover = function () {}
  elementProto.hidePopover = function () {}
  elementProto.togglePopover = function () {}
  return () => {
    for (const [name, descriptor] of [
      ['showPopover', had],
      ['hidePopover', hadHide],
      ['togglePopover', hadToggle],
    ] as const) {
      if (descriptor) Object.defineProperty(elementProto, name, descriptor)
      else Reflect.deleteProperty(elementProto, name)
    }
  }
}

function boot(items: InboxItem[] = [row(ID1), row(ID2, { readAt: '2026-12-01T10:01:00.000Z' })]) {
  const bindings = fakeBindings()
  const c = countsOf(5)
  bindings.respond(async (req: RecordedRequest) => {
    if (req.method === 'get' && req.url.split('?')[0] === BASE) {
      return ok({ items, nextCursor: null, counts: c })
    }
    return { status: 404, headers: {}, data: {} }
  })
  initAll(bindings, { realtime: fakeAdapter(), crossTab: false })
  const inboxProp = prop({ counts: c, channel: CHANNEL, allowedActions: ALLOWED, revision: 'r1' })
  const page = { url: '/notifications', props: { inbox: inboxProp } }
  const initial = {
    filter: 'all' as const,
    tab: null,
    category: null,
    notifications: { data: items },
    nextCursor: null,
    revision: 'r1',
  }
  return { bindings, page, initial, inboxProp }
}

const settle = () =>
  act(async () => {
    await tick()
    await tick()
  })

/** Renders on the "server", then hydrates that markup; returns what React complained about. */
async function serverThenHydrate(tree: ReactNode) {
  const html = withoutWindow(() => renderToString(tree))
  const container = document.createElement('div')
  document.body.append(container)
  container.innerHTML = html
  const errors: string[] = []
  const original = console.error
  console.error = (...args: unknown[]) => errors.push(args.map(String).join(' '))
  let root: ReturnType<typeof hydrateRoot> | undefined
  try {
    await act(async () => {
      root = hydrateRoot(container, tree, {
        onRecoverableError: (error) => errors.push(String(error)),
      })
    })
    await settle()
  } finally {
    console.error = original
  }
  return {
    html,
    container,
    errors,
    async dispose() {
      await act(async () => root!.unmount())
      container.remove()
    },
  }
}

test.group('NotificationsProvider | labels and locale', (group) => {
  // The bell fetches its panel on first use: these tests start with it there.
  group.setup(async () => {
    await loadPanel()
  })
  let restore: Array<() => void> = []
  group.each.setup(() => {
    restore = [visitUrl('/notifications'), freezeNow(NOON), emulatePopover()]
  })
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
    // The global table is the app's: back to the defaults.
    resetTranslations()
    registerDefaults(DEFAULT_TRANSLATIONS)
    restore.reverse().forEach((fn) => fn())
  })

  test('the bell and the list page: the server renders the provider’s language and hydration matches', async ({
    assert,
  }) => {
    const { page, initial } = boot()
    const tree = (
      <NotificationsProvider page={page} labels={PT} locale="pt-BR" timeZone="UTC">
        <NotificationCenter href="/notifications" />
        <NotificationList initial={initial} />
      </NotificationsProvider>
    )
    const { html, container, errors, dispose } = await serverThenHydrate(tree)

    // The server's HTML is already Portuguese: the bell's name with its
    // plural, the tabs, the bulk action, the day heading, the item controls.
    for (const text of [
      'aria-label="Notificações, 5 novas"',
      '>Todas<',
      '>Não lidas',
      'Marcar todas como lidas',
      '>Hoje<',
      'Selecionar: ',
      // The screen reader prefix of an unread item (React splits the text nodes).
      'Não lida<!-- -->: ',
    ]) {
      assert.include(html, text)
    }
    for (const english of ['Mark all as read', '>Today<', 'Notifications, 5 new', '>Unread']) {
      assert.notInclude(html, english)
    }
    // No mismatch: the browser rendered the same strings from the same input.
    assert.deepEqual(errors, [])
    assert.equal(
      container.querySelector('[data-inbox-bell]')!.getAttribute('aria-label'),
      'Notificações, 5 novas'
    )
    assert.equal(
      container.querySelector('[data-inbox-read-all]')!.textContent,
      'Marcar todas como lidas'
    )
    assert.equal(container.querySelector('[data-inbox-page] h2')!.textContent, 'Hoje')
    // The item controls come with the store (what the server allows): Portuguese too.
    assert.include(
      container.querySelector('[data-inbox-toggle-read]')!.getAttribute('aria-label'),
      'Marcar como lida: '
    )
    // The panel renders only in the browser, in the same language.
    const panel = document.querySelector<HTMLElement>('[data-inbox-panel]')!
    assert.equal(panel.querySelector('h2')!.textContent, 'Notificações')
    assert.equal(
      panel.querySelector('[data-inbox-view-all]')!.textContent,
      'Ver todas as notificações'
    )
    await dispose()
  })

  test('the provider’s locale formats the numbers and the dates, on the server too', async ({
    assert,
  }) => {
    const older = row(ID2, { createdAt: '2026-11-20T11:00:00.000Z' })
    const { page, initial } = boot([row(ID1), older])
    const tree = (
      <NotificationsProvider page={page} labels={PT} locale="pt-BR" timeZone="UTC">
        <NotificationList initial={initial} />
      </NotificationsProvider>
    )
    const html = withoutWindow(() => renderToString(tree))
    // A date heading in Portuguese ("20 de novembro"), not the server's default locale.
    assert.match(html, /novembro/)
    // A component's own locale wins.
    const own = withoutWindow(() =>
      renderToString(
        <NotificationsProvider page={page} labels={PT} locale="pt-BR" timeZone="UTC">
          <NotificationList initial={initial} locale="en-US" />
        </NotificationsProvider>
      )
    )
    assert.match(own, /November/)
  })

  test('order: the component’s labels, then the provider’s, then setTranslations, then the defaults', async ({
    assert,
  }) => {
    const { page } = boot()
    setTranslations({
      inbox_all: 'Global all',
      inbox_unread: 'Global unread',
      inbox_title: 'Global',
    })
    const view = render(
      <NotificationsProvider
        page={page}
        labels={{ inbox_all: 'Provider all', inbox_title: 'Provider' }}
      >
        <InboxHeader variant="panel" view="center" labels={{ title: 'Own' }} />
      </NotificationsProvider>
    )
    await settle()
    const tab = (key: string) => view.container.querySelector(`[data-inbox-tab="${key}"]`)!
    assert.equal(view.container.querySelector('h2')!.textContent, 'Own')
    assert.include(tab('all').textContent, 'Provider all')
    assert.include(tab('unread').textContent, 'Global unread')
    assert.include(tab('archived').textContent, 'Archived')
  })

  test('every exported part reads the provider: item, group, selection bar, header', async ({
    assert,
  }) => {
    const { page, bindings, inboxProp } = boot()
    const items = [row(ID1, { group: 'g' }), row(ID2, { group: 'g' })]
    const [grouped] = groupItems(items)
    // The selection bar acts on what its view lists.
    await act(async () => bindings.emitPage({ inbox: inboxProp }))
    await act(async () => getNotificationsClient()!.inbox!.view('center').load())
    const view = render(
      <NotificationsProvider page={page} labels={PT}>
        <ul>
          <ItemGroup group={grouped} now={NOON} selectable />
        </ul>
        <div data-alone="">
          <NotificationItem item={row(ID1)} now={NOON} selectable />
        </div>
        <SelectionBar view="center" selected={[ID1]} onChange={() => {}} />
      </NotificationsProvider>
    )
    await settle()
    const root = view.container
    assert.equal(root.querySelector('[data-inbox-group-toggle]')!.textContent, 'Mostrar mais 1')
    assert.equal(
      root.querySelector('[data-alone] [data-inbox-select]')!.getAttribute('aria-label'),
      `Selecionar: ${items[0].title}`
    )
    assert.equal(
      root.querySelector('[data-alone] [data-inbox-toggle-read]')!.getAttribute('aria-label'),
      `Marcar como lida: ${items[0].title}`
    )
    const bar = root.querySelector<HTMLElement>('[data-inbox-selection]')!
    assert.equal(bar.getAttribute('aria-label'), 'Notificações selecionadas')
    assert.include(bar.textContent, '1 selecionada')
  })

  test('the Toaster: region, shortcut words, dismiss, count and type word from the provider', async ({
    assert,
  }) => {
    const { page } = boot()
    render(
      <NotificationsProvider page={page} labels={PT}>
        <Toaster hotkey={['altKey', 'KeyT']} />
      </NotificationsProvider>
    )
    await act(async () => {
      toast.success('Salvo', { duration: null })
      toast.success('Salvo', { duration: null })
    })
    const region = document.querySelector<HTMLElement>('section[data-toaster]')!
    assert.equal(region.getAttribute('aria-label'), 'Avisos (atalho Alt+T)')
    const shown = region.querySelector<HTMLElement>('li[data-toast-id]')!
    assert.isNotNull(shown.querySelector('[aria-label="Fechar: Salvo"]'))
    assert.include(shown.textContent, 'Sucesso:')
    assert.equal(shown.querySelector('[data-toast-count]')!.textContent, '2 vezes')
  })

  test('a Toaster’s own labels still win over the provider', async ({ assert }) => {
    const { page } = boot()
    render(
      <NotificationsProvider page={page} labels={PT}>
        <Toaster hotkey={false} labels={{ region: 'Minha região', types: { success: 'Feito' } }} />
      </NotificationsProvider>
    )
    await act(async () => void toast.success('Salvo', { duration: null }))
    const region = document.querySelector<HTMLElement>('section[data-toaster]')!
    assert.equal(region.getAttribute('aria-label'), 'Minha região')
    assert.include(region.querySelector('li[data-toast-id]')!.textContent, 'Feito:')
    assert.isNotNull(region.querySelector('[aria-label="Fechar: Salvo"]'))
  })

  test('useNotificationLabels gives a custom bell the provider’s texts and locale', async ({
    assert,
  }) => {
    const { page } = boot()
    let seen: ReturnType<typeof useNotificationLabels> | undefined
    const Custom = () => {
      seen = useNotificationLabels()
      return <span>{bellLabel({ unread: 1, unseen: 1 }, { translations: seen.labels })}</span>
    }
    const view = render(
      <NotificationsProvider page={page} labels={PT} locale="pt-BR">
        <Custom />
      </NotificationsProvider>
    )
    assert.equal(view.container.textContent, 'Notificações, 1 nova')
    assert.equal(seen!.locale, 'pt-BR')
    // Without a provider: nothing to add to the global table.
    cleanup()
    render(<Custom />)
    assert.deepEqual(seen, { labels: undefined, locale: undefined })
    assert.equal(
      bellLabel({ unread: 0, unseen: 0 }, { translations: { inbox_bell: 'Sino' } }),
      'Sino'
    )
    // The call's own `labels` still win over the table.
    assert.equal(
      bellLabel({ unread: 0, unseen: 0 }, { labels: { bell: 'Own' }, translations: PT }),
      'Own'
    )
  })

  test('memoization holds: a provider re-rendered with equal labels renders no item again', async ({
    assert,
  }) => {
    const { page, initial } = boot()
    let renders = 0
    const Counting = () => {
      renders++
      return null
    }
    const tree = () => (
      // Inline objects, as an app writes them.
      <NotificationsProvider page={page} labels={{ ...PT }} locale="pt-BR">
        <NotificationList initial={initial} icons={{ receipt: Counting }} />
      </NotificationsProvider>
    )
    const view = render(tree())
    await settle()
    const before = renders
    assert.isAbove(before, 0)
    view.rerender(tree())
    await settle()
    assert.equal(renders, before)
    // A changed text does reach the items.
    view.rerender(
      <NotificationsProvider
        page={page}
        labels={{ ...PT, inbox_mark_as_read: 'Ler' }}
        locale="pt-BR"
      >
        <NotificationList initial={initial} icons={{ receipt: Counting }} />
      </NotificationsProvider>
    )
    await settle()
    assert.isAbove(renders, before)
    assert.include(
      view.container.querySelector('[data-inbox-toggle-read]')!.getAttribute('aria-label'),
      'Ler: '
    )
  })

  test('two requests rendered one after the other never share labels (nothing global is written)', ({
    assert,
  }) => {
    const { page } = boot()
    const bell = (labels?: NotificationLabels) =>
      withoutWindow(() =>
        renderToString(
          <NotificationsProvider page={page} labels={labels}>
            <NotificationCenter />
          </NotificationsProvider>
        )
      )
    assert.include(bell(PT), 'Notificações, 5 novas')
    assert.include(bell(), 'Notifications, 5 new')
    assert.include(bell({ inbox_bell_new: '{count} neue' }), '5 neue')
    assert.include(bell(), 'Notifications, 5 new')
  })
})

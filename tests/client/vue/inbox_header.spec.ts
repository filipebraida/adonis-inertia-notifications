// Adapted from inertiaui/notifications (vue/src/InboxHeader.vue behaviour), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { fireEvent } from '@testing-library/dom'
import { KeepAlive, defineComponent, h, ref } from 'vue'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import {
  InboxHeader,
  snoozeTime,
  type InboxHeaderRenderProps,
  type InboxTabProps,
} from '../../../src/client/vue/index.ts'
import type { InboxCounts, InboxItem, InboxSharedProp } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ID1, item, ok, prop, tick } from '../inbox_setup.ts'
import { cleanupVue, flush, mountVue } from './harness.ts'

/**
 * What only Vue has: the `tab` and `header` slots in place of React's
 * `renderTab` and `renderHeader`. Everything else is in
 * `tests/client/parity/inbox_header.spec.ts`.
 */

const HOUR = 60 * 60 * 1000

const fullCounts = (unread: number, over: Partial<InboxCounts> = {}): InboxCounts => ({
  unread,
  unseen: unread,
  at: 1,
  categories: { billing: unread > 0 ? 1 : 0, security: 0 },
  tabs: { urgent: unread > 0 ? 2 : 0 },
  ...over,
})

async function boot(over: Partial<InboxSharedProp> = {}, items: InboxItem[] = [item(ID1)]) {
  const bindings = fakeBindings()
  const c = over.counts ?? fullCounts(5)
  bindings.respond((req) =>
    req.method === 'get'
      ? ok({ items, nextCursor: null, counts: c })
      : ok({ change: { action: 'read', ids: [] }, counts: c })
  )
  const client = initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
  bindings.emitPage({ inbox: prop({ counts: c, ...over }) })
  await flush()
  const posts = () => bindings.requests.filter((r) => r.method === 'post')
  return { bindings, client, posts }
}

const pausedCounts = (pausedUntil: string | null) => fullCounts(5, { at: Date.now(), pausedUntil })
const answerWith = (bindings: ReturnType<typeof fakeBindings>, pausedUntil: string | null) =>
  bindings.respond((req) =>
    req.method === 'get'
      ? ok({ items: [item(ID1)], nextCursor: null, counts: pausedCounts(pausedUntil) })
      : ok({
          change: { action: req.url.endsWith('/resume') ? 'resume' : 'pause', ids: [] },
          counts: pausedCounts(pausedUntil),
        })
  )

function mount(props: Record<string, unknown> = {}, slots: Record<string, unknown> = {}) {
  return mountVue(() =>
    h(InboxHeader, { variant: 'panel', titleId: 'inbox-title', view: 'center', ...props }, slots)
  )
}

test.group('Vue InboxHeader', (group) => {
  group.each.teardown(() => {
    cleanupVue()
    getNotificationsClient()?.destroy()
  })

  // Review m4 of Task 3: fails if a header kept by `<KeepAlive>` keeps its "More actions"
  // menu (and the controller's document listeners) while deactivated, and comes back open.
  test('under KeepAlive, a deactivated header closes its menu', async ({ assert }) => {
    await boot()
    const shown = ref(true)
    const Other = defineComponent({ setup: () => () => h('p', 'other') })
    const { container } = mountVue(() =>
      h(KeepAlive, null, [
        shown.value
          ? h(InboxHeader, { key: 'header', variant: 'panel', titleId: 't', view: 'center' })
          : h(Other, { key: 'other' }),
      ])
    )
    await flush()
    fireEvent.click(container.querySelector('[data-inbox-menu-button]')!)
    await flush()
    assert.isNotNull(container.querySelector('[data-inbox-menu]'))
    shown.value = false
    await flush()
    shown.value = true
    await flush()
    assert.isNull(container.querySelector('[data-inbox-menu]'))
    assert.equal(
      container.querySelector('[data-inbox-menu-button]')!.getAttribute('aria-expanded'),
      'false'
    )
  })

  // Final review B m2: fails if a header kept by `<KeepAlive>` announces, on its
  // return, a pause that changed while it was away (a remount says nothing).
  test('under KeepAlive, a pause changed while away is not announced on return', async ({
    assert,
  }) => {
    const { bindings } = await boot({ counts: pausedCounts(null), pause: { presets: [30] } })
    const shown = ref(true)
    const Other = defineComponent({ setup: () => () => h('p', 'other') })
    const { container } = mountVue(() =>
      h(KeepAlive, null, [
        shown.value
          ? h(InboxHeader, { key: 'header', variant: 'panel', titleId: 't', view: 'center' })
          : h(Other, { key: 'other' }),
      ])
    )
    await flush()
    const live = () => container.querySelector('[data-inbox-pause-announcer]')
    assert.equal(live()!.textContent, '')
    shown.value = false
    await flush()
    const until = new Date(Date.now() + 2 * HOUR).toISOString()
    bindings.emitPage({ inbox: prop({ counts: pausedCounts(until), pause: { presets: [30] } }) })
    await flush()
    shown.value = true
    await flush()
    assert.isNotNull(container.querySelector('[data-inbox-paused-until]'))
    assert.equal(live()!.textContent, '')
  })

  test('the tab slot replaces each tab content', async ({ assert }) => {
    await boot()
    const { container } = mount(
      { labels: { all: 'Todas' } },
      {
        tab: (t: InboxTabProps) =>
          `${t.label}${t.selected ? '*' : ''}${t.count === null ? '' : ` ${t.count}`}`,
      }
    )
    await flush()
    const tab = (key: string) => container.querySelector(`[data-inbox-tab="${key}"]`)!
    assert.equal(tab('all').textContent, 'Todas*')
    assert.equal(tab('unread').textContent, 'Unread 5')
  })

  test('the header slot replaces the header row only: the tabs and chips stay', async ({
    assert,
  }) => {
    await boot()
    const seen: InboxHeaderRenderProps[] = []
    const { container } = mount(
      {},
      {
        header: (row: InboxHeaderRenderProps) => {
          seen.push(row)
          return h('div', { 'data-custom-row': '' }, [
            h('h3', { id: row.titleId }, `${row.title} (${row.unread})`),
            h(
              'button',
              { 'type': 'button', 'data-custom-read': '', 'onClick': row.markAllRead },
              'read'
            ),
          ])
        },
      }
    )
    await flush()
    assert.isNull(container.querySelector('h2'))
    assert.isNull(container.querySelector('[data-inbox-read-all]'))
    assert.isNull(container.querySelector('[data-inbox-menu-button]'))
    assert.equal(container.querySelector('h3')!.id, 'inbox-title')
    assert.equal(container.querySelector('h3')!.textContent, 'Notifications (5)')
    assert.lengthOf(container.querySelectorAll('[data-inbox-tab]'), 5)
    assert.equal(
      container.querySelector('[role="tablist"]')!.getAttribute('aria-labelledby'),
      'inbox-title'
    )
    assert.isNotNull(container.querySelector('[data-inbox-category="billing"]'))
    assert.include(seen.at(-1)!, {
      titleId: 'inbox-title',
      filter: 'all',
      tab: null,
      category: null,
      canMarkAllRead: true,
      canArchiveAll: true,
      markAllReadPending: false,
    })
  })

  test('a custom row cannot run the bulk actions where they are not offered', async ({
    assert,
  }) => {
    const { client, posts } = await boot({}, [
      item(ID1, { snoozedUntil: '2030-01-01T09:00:00.000Z' }),
    ])
    await client.inbox.view('center').load({ filter: 'snoozed' })
    const flags: Array<[boolean, boolean]> = []
    const { container } = mount(
      {},
      {
        header: (row: InboxHeaderRenderProps) => {
          flags.push([row.canMarkAllRead, row.canArchiveAll])
          return h('div', [
            h('h3', { id: row.titleId }, row.title),
            h(
              'button',
              { 'type': 'button', 'data-custom-read': '', 'onClick': row.markAllRead },
              'r'
            ),
            h(
              'button',
              { 'type': 'button', 'data-custom-archive': '', 'onClick': row.archiveAll },
              'a'
            ),
          ])
        },
      }
    )
    await flush()
    assert.deepEqual(flags.at(-1), [false, false])
    fireEvent.click(container.querySelector('[data-custom-read]')!)
    fireEvent.click(container.querySelector('[data-custom-archive]')!)
    await tick()
    assert.deepEqual(posts(), [])
  })

  test('the header slot on the page replaces the actions, next to the tab links', async ({
    assert,
  }) => {
    await boot()
    const { container } = mount(
      { variant: 'page', view: 'page' },
      {
        header: ({ canArchiveAll, archiveAll }: InboxHeaderRenderProps) =>
          canArchiveAll
            ? h(
                'button',
                { 'type': 'button', 'data-custom-archive': '', 'onClick': archiveAll },
                'a'
              )
            : null,
      }
    )
    await flush()
    assert.isNull(container.querySelector('[data-inbox-read-all]'))
    assert.isNotNull(container.querySelector('[data-custom-archive]'))
    const tabs = container.querySelectorAll('[data-inbox-tab]')
    assert.lengthOf(tabs, 5)
    assert.equal(tabs[0].tagName, 'A')
  })

  test('a panel header slot without the title id warns once', async ({ assert }) => {
    await boot()
    const warnings: unknown[][] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => void warnings.push(args)
    try {
      mount({ titleId: 'nowhere' }, { header: () => h('h3', 'Mine') })
      await flush()
    } finally {
      console.warn = original
    }
    assert.lengthOf(warnings, 1)
    assert.include(String(warnings[0][0]), 'id={titleId} ("nowhere")')
  })

  test('the header slot receives the pause: the choices, the line, pause and resume', async ({
    assert,
  }) => {
    const until = new Date(Date.now() + 2 * HOUR).toISOString()
    const { bindings, posts } = await boot({
      counts: pausedCounts(until),
      pause: { presets: [30, 'tomorrow'] },
    })
    let seen: InboxHeaderRenderProps | null = null
    const { container } = mount(
      {},
      {
        header: (row: InboxHeaderRenderProps) => {
          seen = row
          return h('div', [
            h('h2', { id: row.titleId }, row.title),
            row.pausedText ? h('p', { 'data-own-line': '' }, row.pausedText) : null,
            row.pausedUntil !== null
              ? h('button', { 'type': 'button', 'data-own-resume': '', 'onClick': row.resume }, 'r')
              : null,
            ...(row.pauseMenu?.choices ?? []).map((choice) =>
              h(
                'button',
                {
                  'key': choice.key,
                  'type': 'button',
                  'data-own-pause': choice.key,
                  'onClick': choice.choose,
                },
                `${choice.label} ${choice.time}`
              )
            ),
          ])
        },
      }
    )
    await flush()
    const row = seen as unknown as InboxHeaderRenderProps
    assert.equal(row.pausedUntil, until)
    assert.equal(
      container.querySelector('[data-own-line]')!.textContent,
      `Notifications paused until ${snoozeTime(until, Date.now(), undefined)}`
    )
    assert.equal(row.pauseMenu!.label, 'Pause notifications')
    assert.deepEqual(
      row.pauseMenu!.choices.map((choice) => [choice.key, choice.label]),
      [
        ['30', 'For 30 minutes'],
        ['tomorrow', 'Until tomorrow'],
      ]
    )
    answerWith(bindings, null)
    fireEvent.click(container.querySelector('[data-own-resume]')!)
    await flush()
    assert.equal(posts().at(-1)!.url, `${BASE}/resume`)
    const after = seen as unknown as InboxHeaderRenderProps
    assert.isNull(after.pausedUntil)
    assert.isNull(after.pausedText)
    const tomorrow = after.pauseMenu!.choices[1]
    fireEvent.click(container.querySelector('[data-own-pause="tomorrow"]')!)
    await flush()
    assert.equal((posts().at(-1)!.data as { until: string }).until, tomorrow.until.toISOString())
  })

  test('without pausing, the header slot gets no pause menu and no line', async ({ assert }) => {
    await boot()
    let seen: InboxHeaderRenderProps | null = null
    mount(
      {},
      {
        header: (row: InboxHeaderRenderProps) => {
          seen = row
          return h('h2', { id: row.titleId }, row.title)
        },
      }
    )
    await flush()
    const row = seen as unknown as InboxHeaderRenderProps
    assert.isNull(row.pauseMenu)
    assert.isNull(row.pausedUntil)
    assert.isNull(row.pausedText)
  })

  test('Resume without a menu button focuses the panel, else the header itself', async ({
    assert,
  }) => {
    const until = new Date(Date.now() + 2 * HOUR).toISOString()
    const { bindings } = await boot({ counts: pausedCounts(until), pause: { presets: [30] } })
    const { container } = mountVue(() =>
      h('div', { 'data-inbox-panel': '', 'tabindex': -1 }, [
        h(
          InboxHeader,
          { variant: 'panel', titleId: 'inbox-title', view: 'center' },
          {
            header: ({ titleId }: InboxHeaderRenderProps) => h('h2', { id: titleId }, 'Mine'),
          }
        ),
      ])
    )
    await flush()
    answerWith(bindings, null)
    const resume = container.querySelector<HTMLButtonElement>('[data-inbox-resume]')!
    resume.focus()
    fireEvent.click(resume)
    await flush()
    assert.strictEqual(document.activeElement, container.querySelector('[data-inbox-panel]'))

    cleanupVue()
    getNotificationsClient()!.destroy()
    const again = await boot({ counts: pausedCounts(until), pause: { presets: [30] } })
    const standalone = mount(
      {},
      { header: ({ titleId }: InboxHeaderRenderProps) => h('h2', { id: titleId }, 'Mine') }
    )
    await flush()
    answerWith(again.bindings, null)
    const button = standalone.container.querySelector<HTMLButtonElement>('[data-inbox-resume]')!
    button.focus()
    fireEvent.click(button)
    await flush()
    const header = standalone.container.querySelector<HTMLElement>('[data-inbox-header]')!
    assert.strictEqual(document.activeElement, header)
    assert.equal(header.getAttribute('tabindex'), '-1')
  })
})

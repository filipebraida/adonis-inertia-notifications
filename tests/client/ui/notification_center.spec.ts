// Adapted from inertiaui/notifications (js/notificationCenter.ts behaviour, js/notificationCenter.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import {
  badgeText,
  bellKind,
  bellLabel,
  createCenterSession,
  createNotificationCenterController,
  emptyText,
  handleListKeydown,
  keepFocus,
  listKeyCapabilities,
  listKeyHandlers,
  type KeyListState,
  type ListKeyHandlers,
  type NotificationCenterOptions,
  supportsPopover,
} from '../../../src/client/ui/notification_center.ts'
import { icons } from '../../../src/client/ui/icons.ts'
import {
  setTranslations,
  registerDefaults,
  resetTranslations,
} from '../../../src/client/ui/translations.ts'
import { DEFAULT_TRANSLATIONS } from '../../../src/client/ui/translations/all.ts'
import { getNotificationsClient } from '../../../src/client/core/init.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings, initAll } from '../helpers.ts'
import {
  BASE as INBOX_BASE,
  counts as inboxCounts,
  item as inboxItem,
  ok as okResponse,
  prop as inboxProp,
} from '../inbox_setup.ts'

// Captured before any test swaps the globals: happy-dom's MutationObserver
// delivers records on its own window timer, which these real waits let run.
const realSetTimeout = globalThis.setTimeout
const tick = (ms = 0) => new Promise((resolve) => realSetTimeout(resolve, ms))

const counts = (unseen: number, unread = unseen) => ({ unread, unseen, at: 0 })

/**
 * Replaces the global timers and animation frames the controller uses, so
 * tests advance time instead of waiting for it.
 */
function fakeTimers() {
  const real = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  }
  let next = 1
  const timers = new Map<object, () => void>()
  const frames = new Map<number, () => void>()
  globalThis.setTimeout = ((fn: () => void) => {
    const id = {}
    timers.set(id, fn)
    return id
  }) as never
  globalThis.clearTimeout = ((id: never) => {
    if (!timers.delete(id)) real.clearTimeout(id)
  }) as never
  globalThis.requestAnimationFrame = ((fn: () => void) => {
    const id = next++
    frames.set(id, fn)
    return id
  }) as never
  globalThis.cancelAnimationFrame = ((id: number) => void frames.delete(id)) as never
  return {
    /** Runs the timers and frames that are due, including those they schedule. */
    flush() {
      for (let guard = 0; guard < 100 && (timers.size > 0 || frames.size > 0); guard++) {
        const all = [...timers.entries(), ...frames.entries()]
        timers.clear()
        frames.clear()
        all.forEach(([, fn]) => fn())
      }
    },
    pending: () => timers.size + frames.size,
    restore() {
      globalThis.setTimeout = real.setTimeout
      globalThis.clearTimeout = real.clearTimeout
      globalThis.requestAnimationFrame = real.requestAnimationFrame
      globalThis.cancelAnimationFrame = real.cancelAnimationFrame
    },
  }
}

const elementProto = Element.prototype as unknown as Record<string, unknown> & {
  matches(this: Element, selector: string): boolean
}

/** happy-dom has no top layer: `:modal` and the Popover API are emulated for these tests. */
function emulateTopLayer() {
  const modal = new WeakSet<Element>()
  const open = new WeakSet<Element>()
  const dialog = HTMLDialogElement.prototype
  const element = HTMLElement.prototype as unknown as Record<string, unknown>
  const original = {
    showModal: dialog.showModal,
    close: dialog.close,
    matches: elementProto.matches,
  }
  const calls: string[] = []
  dialog.showModal = function (this: HTMLDialogElement) {
    original.showModal.call(this)
    modal.add(this)
  }
  dialog.close = function (this: HTMLDialogElement, value?: string) {
    modal.delete(this)
    original.close.call(this, value)
  }
  const toggle = (target: HTMLElement, type: string, newState: string) =>
    target.dispatchEvent(Object.assign(new Event(type), { newState }))
  element.showPopover = function (this: HTMLElement) {
    if (!this.hasAttribute('popover') || !this.isConnected) {
      throw new DOMException('not a popover')
    }
    if (open.has(this)) return
    calls.push('show')
    toggle(this, 'beforetoggle', 'open')
    open.add(this)
    toggle(this, 'toggle', 'open')
  }
  element.hidePopover = function (this: HTMLElement) {
    if (!open.has(this)) return
    calls.push('hide')
    toggle(this, 'beforetoggle', 'closed')
    open.delete(this)
    toggle(this, 'toggle', 'closed')
  }
  elementProto.matches = function (this: Element, selector: string) {
    if (selector === ':modal') return modal.has(this) && (this as HTMLDialogElement).open
    if (selector === ':popover-open') return open.has(this)
    return original.matches.call(this, selector)
  }
  return {
    calls,
    restore() {
      dialog.showModal = original.showModal
      dialog.close = original.close
      elementProto.matches = original.matches
      delete element.showPopover
      delete element.hidePopover
    },
  }
}

/** Counts listeners added to and removed from the window, the document and elements. */
function spyListeners(targets: EventTarget[]) {
  const live = new Map<string, number>()
  const restores: Array<() => void> = []
  targets.forEach((target, index) => {
    const add = target.addEventListener
    const remove = target.removeEventListener
    const key = (type: string, capture: unknown) =>
      `${index}:${type}:${typeof capture === 'boolean' ? capture : !!(capture as AddEventListenerOptions)?.capture}`
    target.addEventListener = function (type: string, fn: never, options?: never) {
      live.set(key(type, options), (live.get(key(type, options)) ?? 0) + 1)
      return add.call(this, type, fn, options)
    }
    target.removeEventListener = function (type: string, fn: never, options?: never) {
      live.set(key(type, options), (live.get(key(type, options)) ?? 0) - 1)
      return remove.call(this, type, fn, options)
    }
    restores.push(() => {
      target.addEventListener = add
      target.removeEventListener = remove
    })
  })
  return {
    live: () => [...live.entries()].filter(([, count]) => count !== 0),
    restore: () => restores.forEach((fn) => fn()),
  }
}

/** An IntersectionObserver whose entries a test reports by hand. */
function fakeIntersection() {
  const instances: FakeObserver[] = []
  class FakeObserver {
    observed = new Set<Element>()
    disconnected = false
    constructor(
      public callback: IntersectionObserverCallback,
      public options: IntersectionObserverInit = {}
    ) {
      instances.push(this)
    }
    observe(el: Element) {
      this.disconnected = false
      this.observed.add(el)
    }
    unobserve(el: Element) {
      this.observed.delete(el)
    }
    disconnect() {
      this.disconnected = true
      this.observed.clear()
    }
    takeRecords() {
      return []
    }
    report(el: Element, isIntersecting: boolean) {
      if (!this.observed.has(el)) return
      this.callback(
        [{ target: el, isIntersecting } as unknown as IntersectionObserverEntry],
        this as unknown as IntersectionObserver
      )
    }
  }
  return { Observer: FakeObserver as unknown as typeof IntersectionObserver, instances }
}

const press = (target: EventTarget, init: KeyboardEventInit) => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  return event
}

/** The markup the components render: items with their ids, tabbable rows and controls. */
function buildList(ids: string[]) {
  const list = document.createElement('ul')
  list.setAttribute('data-inbox-list', '')
  for (const id of ids) list.append(buildItem(id))
  return list
}

function buildItem(id: string) {
  const item = document.createElement('li')
  item.setAttribute('data-inbox-item', '')
  item.setAttribute('data-inbox-id', id)
  item.tabIndex = 0
  const button = document.createElement('button')
  button.textContent = `Archive ${id}`
  item.append(button)
  return item
}

/**
 * A model of React's event delegation: handlers registered on elements run
 * from one native listener on the root, from the target up, after every
 * native listener between the target and the root; a synthetic
 * stopPropagation ends the walk.
 */
function frameworkEvents(root: HTMLElement) {
  type Handler = (event: KeyboardEvent, stop: () => void) => void
  const handlers = new Map<Element, Handler[]>()
  root.addEventListener('keydown', (event) => {
    let stopped = false
    for (
      let el = event.target instanceof Element ? event.target : null;
      el && !stopped;
      el = el === root ? null : el.parentElement
    ) {
      for (const handler of handlers.get(el) ?? []) handler(event, () => (stopped = true))
    }
  })
  return {
    on(el: Element, handler: Handler) {
      handlers.set(el, [...(handlers.get(el) ?? []), handler])
    },
  }
}

let cleanups: Array<() => void> = []
const later = (fn: () => void) => cleanups.push(fn)
const runCleanups = () => {
  const all = cleanups.reverse()
  cleanups = []
  all.forEach((fn) => fn())
  document.body.replaceChildren()
}

test.group('notification center: bell label', (group) => {
  group.each.teardown(() => {
    resetTranslations()
    registerDefaults(DEFAULT_TRANSLATIONS)
  })

  test('names the bell with the capped count of new notifications', ({ assert }) => {
    assert.equal(bellLabel(counts(0)), 'Notifications')
    assert.equal(bellLabel(counts(3)), 'Notifications, 3 new')
    assert.equal(bellLabel(counts(140)), 'Notifications, 99+ new')
    assert.equal(bellLabel(counts(140), { max: 200 }), 'Notifications, 140 new')
  })

  test('counts the unseen notifications by default, or the unread ones', ({ assert }) => {
    assert.equal(bellLabel(counts(0, 5)), 'Notifications')
    assert.equal(bellLabel(counts(0, 5), { count: 'unread' }), 'Notifications, 5 new')
  })

  test('pluralises through the translation table, with the capped text and the number', ({
    assert,
  }) => {
    setTranslations({
      inbox_bell_new: ({ count, number }) =>
        number === 1 ? `Notificações, ${count} nova` : `Notificações, ${count} novas`,
    })
    assert.equal(bellLabel(counts(1)), 'Notificações, 1 nova')
    assert.equal(bellLabel(counts(120)), 'Notificações, 99+ novas')
  })

  test('takes labels in place of the translations', ({ assert }) => {
    const labels = { bell: 'Inbox', bellNew: 'Inbox ({count})' }
    assert.equal(bellLabel(counts(0), { labels }), 'Inbox')
    assert.equal(bellLabel(counts(2), { labels }), 'Inbox (2)')
  })

  // Fails if a paused bell does not say so, with or without a count, or the
  // wrapper ignores its label or translation.
  test('while paused, wraps the name with inbox_bell_paused', ({ assert }) => {
    assert.equal(bellLabel(counts(0), { paused: true }), 'Notifications, paused')
    assert.equal(bellLabel(counts(3), { paused: true }), 'Notifications, 3 new, paused')
    assert.equal(bellLabel(counts(3), { paused: false }), 'Notifications, 3 new')
    assert.equal(
      bellLabel(counts(0), { paused: true, labels: { bellPaused: 'Paused: {label}' } }),
      'Paused: Notifications'
    )
    assert.equal(
      bellLabel(counts(2), {
        paused: true,
        translations: { inbox_bell_paused: '{label} (pausado)' },
      }),
      'Notifications, 2 new (pausado)'
    )
    setTranslations({ inbox_bell_paused: '{label} — silenced' })
    assert.equal(bellLabel(counts(0), { paused: true }), 'Notifications — silenced')
  })

  // Fails if the paused bell has no icon of its own.
  test('the paused icon is the bell struck through, as muting a thread', ({ assert }) => {
    assert.isString(icons.paused)
    assert.equal(icons.paused, icons.mute)
  })

  test('formats the badge text with the locale', ({ assert }) => {
    assert.equal(badgeText(3, 99), '3')
    assert.equal(badgeText(100, 99), '99+')
    assert.equal(badgeText(1500, 9999, 'en'), '1,500')
  })

  // Fails if a locale `Intl` rejects (`pt_BR`) throws and takes the bell down.
  test('a bad locale falls back in the badge text', ({ assert }) => {
    assert.equal(badgeText(3, 99, 'pt_BR'), '3')
    assert.equal(badgeText(100, 99, 'not a locale!'), '99+')
  })
})

test.group('notification center: list keys', (group) => {
  group.each.teardown(runCleanups)

  function setup(ids = ['a', 'b', 'c']) {
    const panel = document.createElement('div')
    panel.tabIndex = -1
    const list = buildList(ids)
    panel.append(list)
    document.body.append(panel)
    const calls: string[] = []
    const handlers: ListKeyHandlers = {
      read: (id) => calls.push(`read:${id}`),
      archive: (id) => calls.push(`archive:${id}`),
      select: (id) => calls.push(`select:${id}`),
      open: (id) => calls.push(`open:${id}`),
    }
    const item = (id: string) => panel.querySelector<HTMLElement>(`[data-inbox-id="${id}"]`)!
    const key = (target: HTMLElement, init: KeyboardEventInit, h: ListKeyHandlers = handlers) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
      Object.defineProperty(event, 'target', { value: target })
      handleListKeydown(event, h, panel)
      return event
    }
    return { panel, list, calls, handlers, item, key }
  }

  test('J and K, or the arrow keys on a notification, move between notifications', ({ assert }) => {
    const t = setup()
    t.item('a').focus()
    assert.isTrue(t.key(t.item('a'), { key: 'j' }).defaultPrevented)
    assert.equal(document.activeElement, t.item('b'))
    t.key(t.item('b'), { key: 'ArrowDown' })
    assert.equal(document.activeElement, t.item('c'))
    // Past the last notification, nothing moves and the key is left alone.
    assert.isFalse(t.key(t.item('c'), { key: 'j' }).defaultPrevented)
    assert.equal(document.activeElement, t.item('c'))
    t.key(t.item('c'), { key: 'K' })
    assert.equal(document.activeElement, t.item('b'))
    t.key(t.item('b'), { key: 'ArrowUp' })
    assert.equal(document.activeElement, t.item('a'))
  })

  test('J on the panel moves to the first notification', ({ assert }) => {
    const t = setup()
    t.panel.focus()
    t.key(t.panel, { key: 'j' })
    assert.equal(document.activeElement, t.item('a'))
  })

  test('U, E, X and Enter run the handlers with the focused notification', ({ assert }) => {
    const t = setup()
    for (const key of ['u', 'e', 'x', 'Enter']) {
      assert.isTrue(t.key(t.item('b'), { key }).defaultPrevented)
    }
    assert.deepEqual(t.calls, ['read:b', 'archive:b', 'select:b', 'open:b'])
  })

  test('shortcuts work from a control inside the notification, but Enter and arrows keep their meaning there', ({
    assert,
  }) => {
    const t = setup()
    const button = t.item('b').querySelector('button')!
    t.key(button, { key: 'u' })
    assert.isFalse(t.key(button, { key: 'Enter' }).defaultPrevented)
    assert.isFalse(t.key(button, { key: 'ArrowDown' }).defaultPrevented)
    assert.deepEqual(t.calls, ['read:b'])
    // J still moves on from a control.
    t.key(button, { key: 'j' })
    assert.equal(document.activeElement, t.item('c'))
  })

  test('keys typed into fields, on tabs, and with Ctrl, Alt or Meta are left alone', ({
    assert,
  }) => {
    const t = setup()
    const fields = [
      document.createElement('input'),
      document.createElement('textarea'),
      document.createElement('select'),
    ]
    const editable = document.createElement('div')
    editable.setAttribute('contenteditable', 'true')
    const tab = document.createElement('button')
    tab.setAttribute('role', 'tab')
    for (const el of [...fields, editable, tab]) {
      t.item('b').append(el)
      assert.isFalse(t.key(el, { key: 'u' }).defaultPrevented)
      assert.isFalse(t.key(el, { key: 'j' }).defaultPrevented)
    }
    for (const modifier of ['ctrlKey', 'altKey', 'metaKey']) {
      assert.isFalse(t.key(t.item('b'), { key: 'e', [modifier]: true }).defaultPrevented)
    }
    assert.deepEqual(t.calls, [])
  })

  test('keys in menus, listboxes and comboboxes, and keys composing text, are left alone', ({
    assert,
  }) => {
    const t = setup()
    for (const role of [
      'menu',
      'menuitem',
      'menuitemcheckbox',
      'menuitemradio',
      'listbox',
      'option',
      'combobox',
    ]) {
      const el = document.createElement('div')
      el.setAttribute('role', role)
      t.item('b').append(el)
      assert.isFalse(t.key(el, { key: 'u' }).defaultPrevented, role)
      assert.isFalse(t.key(el, { key: 'j' }).defaultPrevented, role)
    }
    assert.isFalse(t.key(t.item('b'), { key: 'e', isComposing: true }).defaultPrevented)
    assert.deepEqual(t.calls, [])
  })

  test('X on the selection checkbox selects, as checkboxes are not fields', ({ assert }) => {
    const t = setup()
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    t.item('a').append(checkbox)
    t.key(checkbox, { key: 'x' })
    assert.deepEqual(t.calls, ['select:a'])
  })

  test('a key handled elsewhere first, or without a handler, does nothing', ({ assert }) => {
    const t = setup()
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'u' })
    Object.defineProperty(event, 'target', { value: t.item('a') })
    event.preventDefault()
    handleListKeydown(event, t.handlers, t.panel)
    // Without `archive` (the application does not offer it), E does nothing.
    const withoutArchive = { ...t.handlers, archive: undefined }
    assert.isFalse(t.key(t.item('a'), { key: 'e' }, withoutArchive).defaultPrevented)
    assert.deepEqual(t.calls, [])
  })

  // Fails if H stops reporting the snooze intent for the focused item (or acts without a handler).
  test('H reports the snooze intent of the focused item; inert without a snooze handler', ({
    assert,
  }) => {
    const t = setup()
    assert.isFalse(t.key(t.item('a'), { key: 'h' }).defaultPrevented)
    assert.deepEqual(t.calls, [])
    const calls: string[] = []
    t.key(t.item('a'), { key: 'h' }, { ...t.handlers, snooze: (id) => calls.push(id) })
    assert.deepEqual(calls, ['a'])
  })

  test('finds the list from the target when no root is given', ({ assert }) => {
    const t = setup()
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'j' })
    Object.defineProperty(event, 'target', { value: t.item('a') })
    handleListKeydown(event, t.handlers)
    assert.equal(document.activeElement, t.item('b'))
  })

  test('passes the item element to the handler', ({ assert }) => {
    const t = setup()
    let received: HTMLElement | undefined
    t.key(t.item('c'), { key: 'u' }, { read: (_id, el) => (received = el) })
    assert.equal(received, t.item('c'))
  })
})

test.group('notification center: keepFocus', (group) => {
  group.each.teardown(runCleanups)

  function setup(ids = ['a', 'b', 'c']) {
    const panel = document.createElement('div')
    panel.tabIndex = -1
    const list = buildList(ids)
    panel.append(list)
    const outside = document.createElement('button')
    document.body.append(panel, outside)
    const item = (id: string) => panel.querySelector<HTMLElement>(`[data-inbox-id="${id}"]`)
    return { panel, list, outside, item }
  }

  test('moves focus to the next notification when the focused one leaves', async ({ assert }) => {
    const t = setup()
    later(keepFocus(t.panel))
    t.item('b')!.focus()
    t.item('b')!.remove()
    await tick()
    assert.equal(document.activeElement, t.item('c'))
  })

  test('moves to the previous one when the last leaves, then to the fallback', async ({
    assert,
  }) => {
    const t = setup(['a', 'b'])
    const fallback = document.createElement('div')
    fallback.tabIndex = -1
    t.panel.append(fallback)
    later(keepFocus(t.panel, () => fallback))
    t.item('b')!.focus()
    t.item('b')!.remove()
    await tick()
    assert.equal(document.activeElement, t.item('a'))
    t.item('a')!.remove()
    await tick()
    assert.equal(document.activeElement, fallback)
  })

  test('falls back to the list root by default', async ({ assert }) => {
    const t = setup(['a'])
    later(keepFocus(t.panel))
    t.item('a')!.focus()
    t.item('a')!.remove()
    await tick()
    assert.equal(document.activeElement, t.panel)
  })

  test('moves to the same notification when it rendered anew', async ({ assert }) => {
    const t = setup()
    later(keepFocus(t.panel))
    t.item('b')!.focus()
    const fresh = buildItem('b')
    t.item('b')!.replaceWith(fresh)
    await tick()
    assert.equal(document.activeElement, fresh)
  })

  test('moves from a control that left with its notification', async ({ assert }) => {
    const t = setup()
    later(keepFocus(t.panel))
    t.item('a')!.querySelector('button')!.focus()
    t.item('a')!.remove()
    await tick()
    assert.equal(document.activeElement, t.item('b'))
  })

  test('leaves focus elsewhere on the page alone', async ({ assert }) => {
    const t = setup()
    later(keepFocus(t.panel))
    t.item('b')!.focus()
    t.outside.focus()
    await tick()
    t.item('b')!.remove()
    await tick()
    assert.equal(document.activeElement, t.outside)
  })

  test('the disposer stops it', async ({ assert }) => {
    const t = setup()
    const spy = spyListeners([t.panel])
    const stop = keepFocus(t.panel)
    assert.isAbove(spy.live().length, 0)
    t.item('b')!.focus()
    stop()
    assert.deepEqual(spy.live(), [])
    spy.restore()
    t.item('b')!.remove()
    await tick()
    assert.equal(document.activeElement, document.body)
  })
})

test.group('notification center: controller', (group) => {
  group.each.teardown(runCleanups)

  function setup(options: Partial<NotificationCenterOptions> = {}) {
    // Installed here, inside the test body, so Japa's own timeout timer stays real.
    const timers = fakeTimers()
    const top = emulateTopLayer()
    later(() => {
      timers.restore()
      top.restore()
    })
    const trigger = document.createElement('button')
    trigger.textContent = 'Bell'
    const panel = document.createElement('div')
    panel.setAttribute('popover', 'auto')
    panel.setAttribute('data-inbox-panel', '')
    panel.tabIndex = -1
    const scroller = document.createElement('div')
    scroller.setAttribute('data-inbox-scroller', '')
    const list = buildList(['a', 'b'])
    const sentinel = document.createElement('div')
    scroller.append(list, sentinel)
    panel.append(scroller)
    const outside = document.createElement('button')
    // The framework's root (React's root or portal container): its handlers
    // run from one native listener there, after native listeners below it.
    const root = document.createElement('div')
    root.append(trigger, panel, outside)
    document.body.append(root)
    const framework = frameworkEvents(root)

    const io = fakeIntersection()
    const positions: Array<Record<string, unknown>> = []
    const following: string[] = []
    const events: string[] = []
    const reads = { trigger: 0, panel: 0 }
    const controller = createNotificationCenterController({
      trigger: () => (reads.trigger++, trigger),
      panel: () => (reads.panel++, panel),
      onOpenChange: (open) => events.push(open ? 'open' : 'closed'),
      onEnd: () => events.push('end'),
      onScrolledChange: (scrolled) => events.push(scrolled ? 'scrolled' : 'top'),
      IntersectionObserver: io.Observer,
      positioning: {
        position: (_reference, _floating, opts = {}) => {
          positions.push({ ...opts })
          return { x: 0, y: 0, placement: 'top-end' }
        },
        autoUpdate: () => {
          following.push('start')
          return () => following.push('stop')
        },
      },
      ...options,
    })
    return {
      timers,
      top,
      trigger,
      panel,
      scroller,
      list,
      sentinel,
      outside,
      io,
      positions,
      following,
      events,
      reads,
      controller,
      root,
      framework,
      /** What the components do: the framework's keydown on the panel and the bell. */
      wireKeys() {
        for (const el of [panel, trigger]) {
          framework.on(el, (event, stop) => {
            if (controller.handleKeydown(event)) stop()
          })
        }
      },
    }
  }

  test('touches nothing before mount', ({ assert }) => {
    const t = setup()
    assert.deepEqual(t.reads, { trigger: 0, panel: 0 })
    assert.deepEqual(t.top.calls, [])
  })

  test('mounting without the elements does nothing', ({ assert }) => {
    const t = setup({ trigger: () => null })
    const dispose = t.controller.mount()
    t.controller.open()
    assert.deepEqual(t.top.calls, [])
    dispose()
  })

  test('opens the panel next to the bell and moves focus into it', ({ assert }) => {
    const t = setup()
    later(t.controller.mount())
    t.trigger.focus()
    t.controller.open()
    assert.deepEqual(t.top.calls, ['show'])
    assert.isTrue(t.controller.isOpen())
    assert.equal(document.activeElement, t.panel)
    assert.equal(t.trigger.getAttribute('aria-expanded'), 'true')
    assert.deepEqual(t.events, ['open'])
    assert.deepEqual(t.positions[0], {
      placement: 'bottom-end',
      offset: 8,
      viewportMargin: 8,
      anchorPositioning: false,
    })
    assert.equal(t.panel.getAttribute('data-inbox-side'), 'top')
    assert.deepEqual(t.following, ['start'])
  })

  test('reads the placement at each opening', ({ assert }) => {
    let placement: 'bottom-start' | 'left' = 'bottom-start'
    const t = setup({ placement: () => placement })
    later(t.controller.mount())
    t.controller.open()
    t.controller.close()
    placement = 'left'
    t.controller.open()
    assert.deepEqual(
      t.positions.map((p) => p.placement),
      ['bottom-start', 'left']
    )
  })

  test('closes, stops following the bell and reports it', ({ assert }) => {
    const t = setup()
    later(t.controller.mount())
    t.controller.open()
    t.controller.close()
    assert.isFalse(t.controller.isOpen())
    assert.equal(t.trigger.getAttribute('aria-expanded'), 'false')
    assert.deepEqual(t.events, ['open', 'closed'])
    assert.deepEqual(t.following, ['start', 'stop'])
    // Closing a closed panel does nothing.
    t.controller.close()
    assert.deepEqual(t.top.calls, ['show', 'hide'])
  })

  test('toggles', ({ assert }) => {
    const t = setup()
    later(t.controller.mount())
    t.controller.toggle()
    assert.isTrue(t.controller.isOpen())
    t.controller.toggle()
    assert.isFalse(t.controller.isOpen())
  })

  test('also places a panel that the bell opened by itself (popovertarget)', ({ assert }) => {
    const t = setup()
    later(t.controller.mount())
    t.panel.showPopover()
    assert.lengthOf(t.positions, 1)
    assert.deepEqual(t.events, ['open'])
  })

  test('on narrow screens, leaves the panel to the sheet layout of the theme', ({ assert }) => {
    const t = setup()
    later(t.controller.mount())
    t.panel.style.setProperty('--inbox-layout', 'sheet')
    t.panel.style.setProperty('top', '10px')
    t.panel.setAttribute('data-inbox-side', 'bottom')
    t.controller.open()
    assert.lengthOf(t.positions, 0)
    assert.equal(t.panel.style.getPropertyValue('top'), '')
    assert.isFalse(t.panel.hasAttribute('data-inbox-side'))
    assert.deepEqual(t.following, [])
  })

  test('Escape closes the panel, returns focus to the bell, and stops there', ({ assert }) => {
    const t = setup()
    t.wireKeys()
    later(t.controller.mount())
    t.controller.open()
    const item = t.list.querySelector<HTMLElement>('[data-inbox-item]')!
    item.focus()
    let heard = 0
    const listener = () => heard++
    document.addEventListener('keydown', listener)
    later(() => document.removeEventListener('keydown', listener))
    const event = press(item, { key: 'Escape' })
    assert.isTrue(event.defaultPrevented)
    // The modal library's document listener never sees it.
    assert.equal(heard, 0)
    assert.isFalse(t.controller.isOpen())
    assert.equal(document.activeElement, t.trigger)
    assert.deepEqual(t.top.calls, ['show', 'hide'])
  })

  test('handleKeydown: a plain Escape is handled; a prevented one, another key, or a closed panel are not', ({
    assert,
  }) => {
    const t = setup()
    later(t.controller.mount())
    const escape = (init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', { cancelable: true, key: 'Escape', ...init })
      Object.defineProperty(event, 'target', { value: t.panel })
      return event
    }
    assert.isFalse(t.controller.handleKeydown(escape()))
    t.controller.open()
    const prevented = escape()
    prevented.preventDefault()
    assert.isFalse(t.controller.handleKeydown(prevented))
    assert.isFalse(t.controller.handleKeydown(escape({ key: 'Enter' })))
    assert.isFalse(t.controller.handleKeydown(escape({ isComposing: true })))
    assert.isTrue(t.controller.isOpen())
    const plain = escape()
    assert.isTrue(t.controller.handleKeydown(plain))
    assert.isTrue(plain.defaultPrevented)
    assert.isFalse(t.controller.isOpen())
    assert.equal(document.activeElement, t.trigger)
  })

  test('Escape on the bell of an open panel closes it too', ({ assert }) => {
    const t = setup()
    t.wireKeys()
    later(t.controller.mount())
    t.controller.open()
    t.trigger.focus()
    press(t.trigger, { key: 'Escape' })
    assert.isFalse(t.controller.isOpen())
    // A closed panel leaves Escape on the bell to the page, such as a modal around it.
    let heard = 0
    const listener = () => heard++
    document.addEventListener('keydown', listener)
    later(() => document.removeEventListener('keydown', listener))
    assert.isFalse(press(t.trigger, { key: 'Escape' }).defaultPrevented)
    assert.equal(heard, 1)
  })

  test('a menu inside the panel claims Escape first, natively or through the framework', ({
    assert,
  }) => {
    const t = setup()
    t.wireKeys()
    later(t.controller.mount())
    t.controller.open()
    // A native listener on the menu.
    const native = document.createElement('div')
    native.tabIndex = -1
    native.addEventListener('keydown', (event) => event.preventDefault())
    // A framework handler on the menu: it runs before the panel's, being deeper.
    const synthetic = document.createElement('div')
    synthetic.tabIndex = -1
    t.framework.on(synthetic, (event, stop) => {
      event.preventDefault()
      stop()
    })
    t.panel.append(native, synthetic)
    for (const menu of [native, synthetic]) {
      menu.focus()
      press(menu, { key: 'Escape' })
      assert.isTrue(t.controller.isOpen())
    }
    // An open popover inside the panel takes its own Escape (the browser closes it).
    const popover = document.createElement('div')
    popover.setAttribute('popover', 'auto')
    const option = document.createElement('button')
    popover.append(option)
    t.panel.append(popover)
    popover.showPopover()
    option.focus()
    assert.isFalse(press(option, { key: 'Escape' }).defaultPrevented)
    assert.isTrue(t.controller.isOpen())
  })

  test('Escape with focus outside the panel and the bell closes the panel and stops there', ({
    assert,
  }) => {
    const t = setup()
    t.wireKeys()
    later(t.controller.mount())
    t.controller.open()
    let heard = 0
    const listener = () => heard++
    document.addEventListener('keydown', listener)
    later(() => document.removeEventListener('keydown', listener))
    ;(document.activeElement as HTMLElement | null)?.blur()
    const event = press(document.body, { key: 'Escape' })
    assert.isTrue(event.defaultPrevented)
    assert.equal(heard, 0)
    assert.isFalse(t.controller.isOpen())
    assert.equal(document.activeElement, t.trigger)
    // Once closed, Escape belongs to the page again.
    assert.isFalse(press(document.body, { key: 'Escape' }).defaultPrevented)
    assert.equal(heard, 1)
  })

  test('the outside path and handleKeydown never both handle one Escape', ({ assert }) => {
    const t = setup()
    t.wireKeys()
    later(t.controller.mount())
    let handled = 0
    const handle = t.controller.handleKeydown
    t.controller.handleKeydown = (event) => {
      const result = handle(event)
      if (result) handled++
      return result
    }
    t.controller.open()
    const item = t.list.querySelector<HTMLElement>('[data-inbox-item]')!
    item.focus()
    press(item, { key: 'Escape' })
    assert.equal(handled, 1)
    assert.deepEqual(t.top.calls, ['show', 'hide'])
    t.controller.open()
    // Pressed without moving focus there, which would close the panel first.
    press(t.outside, { key: 'Escape' })
    assert.equal(handled, 1)
    assert.deepEqual(t.top.calls, ['show', 'hide', 'show', 'hide'])
  })

  test('Escape in a focused toast or another layer above stays theirs', ({ assert }) => {
    const t = setup()
    t.wireKeys()
    later(t.controller.mount())
    t.controller.open()
    // A toast of a Toaster that is not layered: no popover around it.
    const region = document.createElement('section')
    region.setAttribute('data-toaster', '')
    const toast = document.createElement('li')
    toast.setAttribute('data-toast-id', '1')
    toast.tabIndex = 0
    region.append(toast)
    // A layered Toaster host, a manual popover.
    const host = document.createElement('div')
    host.setAttribute('popover', 'manual')
    const layered = document.createElement('button')
    host.append(layered)
    // A modal opened above (focus would close the panel; Escape alone must not).
    const dialog = document.createElement('dialog')
    const inDialog = document.createElement('button')
    dialog.append(inDialog)
    document.body.append(region, host, dialog)
    host.showPopover()
    dialog.setAttribute('open', '')
    for (const target of [toast, layered, inDialog]) {
      assert.isFalse(press(target, { key: 'Escape' }).defaultPrevented)
      assert.isTrue(t.controller.isOpen())
    }
  })

  test('Escape in the modal around the bell closes the panel, not the modal', async ({
    assert,
  }) => {
    const t = setup()
    t.wireKeys()
    const dialog = document.createElement('dialog')
    const other = document.createElement('button')
    dialog.append(t.trigger, other)
    t.root.append(dialog)
    dialog.showModal()
    later(t.controller.mount())
    t.controller.open()
    await tick()
    let heard = 0
    const listener = () => heard++
    document.addEventListener('keydown', listener)
    later(() => document.removeEventListener('keydown', listener))
    press(other, { key: 'Escape' })
    assert.isFalse(t.controller.isOpen())
    assert.equal(heard, 0)
  })

  test('closes when focus moves on to the rest of the page', ({ assert }) => {
    const t = setup()
    later(t.controller.mount())
    t.controller.open()
    const item = t.list.querySelector<HTMLElement>('[data-inbox-item]')!
    // Within the panel, and back to the bell, it stays open.
    t.panel.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: item }))
    t.panel.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: t.trigger }))
    // Without a related target (a click on nothing focusable), light dismiss decides.
    t.panel.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    assert.isTrue(t.controller.isOpen())
    t.panel.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: t.outside }))
    assert.isFalse(t.controller.isOpen())
  })

  test('closes on a navigation to another page', ({ assert }) => {
    let navigate: (() => void) | undefined
    let href = '/dashboard'
    let unsubscribed = 0
    const t = setup({
      onNavigate: (listener) => {
        navigate = listener
        return () => unsubscribed++
      },
      location: () => href,
    })
    const dispose = t.controller.mount()
    t.controller.open()
    // A reload of the same page, such as a partial reload, keeps it open.
    navigate!()
    assert.isTrue(t.controller.isOpen())
    href = '/invoices/1'
    navigate!()
    assert.isFalse(t.controller.isOpen())
    dispose()
    assert.equal(unsubscribed, 1)
  })

  test('a modal dialog that opens closes the panel', async ({ assert }) => {
    const t = setup()
    later(t.controller.mount())
    t.controller.open()
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    dialog.showModal()
    await tick()
    assert.isFalse(t.controller.isOpen())
  })

  test('a dialog popover that opens closes the panel', ({ assert }) => {
    const t = setup()
    later(t.controller.mount())
    t.controller.open()
    const sheet = document.createElement('div')
    sheet.setAttribute('popover', 'manual')
    sheet.setAttribute('role', 'dialog')
    document.body.append(sheet)
    sheet.showPopover()
    assert.isFalse(t.controller.isOpen())
  })

  test('popovers inside the panel, such as its menus, leave it open', ({ assert }) => {
    const t = setup()
    later(t.controller.mount())
    t.controller.open()
    const menu = document.createElement('div')
    menu.setAttribute('popover', 'auto')
    menu.setAttribute('role', 'dialog')
    t.panel.append(menu)
    menu.showPopover()
    assert.isTrue(t.controller.isOpen())
  })

  test('a bell inside a modal opens its panel above it, in the modal', async ({ assert }) => {
    const host = document.createElement('div')
    const t = setup({ host: () => host })
    host.append(t.panel)
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    dialog.append(t.trigger)
    dialog.showModal()
    later(t.controller.mount())
    // The host starts where the bell is: in the open modal, so the panel is not inert.
    assert.equal(host.parentElement, dialog)
    t.controller.open()
    await tick()
    assert.isTrue(t.controller.isOpen())
    // When the modal closes, the panel closes and its host goes back to the body.
    dialog.close()
    await tick()
    assert.isFalse(t.controller.isOpen())
    assert.equal(host.parentElement, document.body)
  })

  test('the host follows a modal that opens around the bell later', async ({ assert }) => {
    const host = document.createElement('div')
    const t = setup({ host: () => host })
    host.append(t.panel)
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    dialog.append(t.trigger)
    later(t.controller.mount())
    assert.equal(host.parentElement, document.body)
    dialog.showModal()
    await tick()
    assert.equal(host.parentElement, dialog)
  })

  test('reports the end of the list while the panel is open', ({ assert }) => {
    const t = setup()
    later(t.controller.mount())
    t.controller.observe(t.sentinel)
    // A closed panel loads nothing.
    assert.isTrue(t.io.instances.every((o) => o.observed.size === 0))
    t.controller.open()
    const observer = t.io.instances.at(-1)!
    assert.equal(observer.options.root, t.scroller)
    assert.equal(observer.options.rootMargin, '0px 0px 160px 0px')
    observer.report(t.sentinel, false)
    observer.report(t.sentinel, true)
    assert.deepEqual(t.events, ['open', 'end'])
    t.controller.close()
    assert.isTrue(observer.disconnected)
  })

  test('observing again watches the new sentinel, and null stops watching', ({ assert }) => {
    const t = setup()
    later(t.controller.mount())
    t.controller.open()
    t.controller.observe(t.sentinel)
    const other = document.createElement('div')
    t.scroller.append(other)
    t.controller.observe(other)
    const observer = t.io.instances.at(-1)!
    assert.deepEqual([...observer.observed], [other])
    t.controller.observe(null)
    assert.equal(observer.observed.size, 0)
  })

  test('tells whether the list is scrolled away from its top', ({ assert }) => {
    const t = setup()
    later(t.controller.mount())
    t.controller.open()
    assert.isFalse(t.controller.isScrolled())
    t.scroller.scrollTop = 120
    t.scroller.dispatchEvent(new Event('scroll'))
    t.scroller.dispatchEvent(new Event('scroll'))
    assert.isTrue(t.controller.isScrolled())
    t.scroller.scrollTop = 0
    t.scroller.dispatchEvent(new Event('scroll'))
    t.scroller.scrollTop = 40
    t.scroller.dispatchEvent(new Event('scroll'))
    // A closed panel has no scroll position.
    t.controller.close()
    assert.deepEqual(t.events, ['open', 'scrolled', 'top', 'scrolled', 'top', 'closed'])
  })

  test('scrolls the list to its top and focuses the first notification', ({ assert }) => {
    const t = setup()
    later(t.controller.mount())
    t.controller.open()
    t.scroller.scrollTop = 300
    t.controller.scrollToTop({ focusFirst: true })
    assert.equal(t.scroller.scrollTop, 0)
    t.timers.flush()
    assert.equal(document.activeElement, t.list.querySelector('[data-inbox-item]'))
  })

  test('an engine without :popover-open or :modal does not throw', async ({ assert }) => {
    const t = setup()
    const matches = elementProto.matches
    elementProto.matches = function (this: Element, selector: string) {
      if (selector === ':popover-open' || selector === ':modal') {
        throw new DOMException('unknown selector')
      }
      return matches.call(this, selector)
    }
    later(() => (elementProto.matches = matches))
    const dispose = t.controller.mount()
    t.controller.open()
    t.controller.close()
    assert.isFalse(t.controller.isOpen())
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    dialog.showModal()
    await tick()
    dispose()
  })

  test('the disposer removes every listener, observer, frame and auto-update it added', async ({
    assert,
  }) => {
    const host = document.createElement('div')
    const t = setup({ host: () => host, onNavigate: () => () => {} })
    host.append(t.panel)
    const spy = spyListeners([window, document, t.trigger, t.panel, t.scroller])
    later(spy.restore)
    const disconnects: string[] = []
    const mutation = MutationObserver.prototype.disconnect
    const resize = ResizeObserver.prototype.disconnect
    MutationObserver.prototype.disconnect = function () {
      disconnects.push('mutation')
      return mutation.call(this)
    }
    ResizeObserver.prototype.disconnect = function () {
      disconnects.push('resize')
      return resize.call(this)
    }
    later(() => {
      MutationObserver.prototype.disconnect = mutation
      ResizeObserver.prototype.disconnect = resize
    })
    const dispose = t.controller.mount()
    t.controller.open()
    t.controller.observe(t.sentinel)
    t.controller.scrollToTop({ focusFirst: true })
    assert.isAbove(spy.live().length, 0)
    assert.isAbove(t.timers.pending(), 0)
    dispose()
    assert.deepEqual(spy.live(), [])
    assert.includeMembers(disconnects, ['mutation', 'resize'])
    assert.isTrue(t.io.instances.every((o) => o.disconnected))
    assert.deepEqual(t.following, ['start', 'stop'])
    assert.equal(t.timers.pending(), 0)
  })

  test('disposing an open panel hides it and reports it closed and at the top', ({ assert }) => {
    const t = setup()
    const dispose = t.controller.mount()
    t.controller.open()
    t.scroller.scrollTop = 50
    t.scroller.dispatchEvent(new Event('scroll'))
    dispose()
    assert.deepEqual(t.events, ['open', 'scrolled', 'top', 'closed'])
    assert.deepEqual(t.top.calls, ['show', 'hide'])
    assert.equal(t.trigger.getAttribute('aria-expanded'), 'false')
    // A closed panel reports nothing more.
    const again = t.controller.mount()
    again()
    assert.deepEqual(t.events, ['open', 'scrolled', 'top', 'closed'])
  })

  test('a sub-pixel scroll counts as the top', ({ assert }) => {
    const t = setup()
    later(t.controller.mount())
    t.controller.open()
    t.scroller.scrollTop = 0.5
    t.scroller.dispatchEvent(new Event('scroll'))
    assert.isFalse(t.controller.isScrolled())
    t.scroller.scrollTop = 2
    t.scroller.dispatchEvent(new Event('scroll'))
    assert.isTrue(t.controller.isScrolled())
  })

  test('follows a scroller that the framework replaced, from the next opening', ({ assert }) => {
    const observed: Element[] = []
    const unobserved: Element[] = []
    const proto = ResizeObserver.prototype
    const real = { observe: proto.observe, unobserve: proto.unobserve }
    proto.observe = function (this: ResizeObserver, el: Element) {
      observed.push(el)
    }
    proto.unobserve = function (this: ResizeObserver, el: Element) {
      unobserved.push(el)
    }
    later(() => Object.assign(proto, real))
    const t = setup()
    later(t.controller.mount())
    assert.deepEqual(observed, [t.scroller])
    const fresh = document.createElement('div')
    fresh.setAttribute('data-inbox-scroller', '')
    t.scroller.replaceWith(fresh)
    t.controller.open()
    assert.deepEqual(observed, [t.scroller, fresh])
    assert.deepEqual(unobserved, [t.scroller])
    fresh.scrollTop = 30
    fresh.dispatchEvent(new Event('scroll'))
    assert.isTrue(t.controller.isScrolled())
    fresh.scrollTop = 30
    t.controller.scrollToTop()
    assert.equal(fresh.scrollTop, 0)
  })

  test('gives the host display: contents unless it has a display of its own', ({ assert }) => {
    const host = document.createElement('div')
    const t = setup({ host: () => host })
    host.append(t.panel)
    later(t.controller.mount())
    assert.equal(host.style.display, 'contents')
    const other = document.createElement('div')
    other.style.display = 'block'
    const u = setup({ host: () => other })
    later(u.controller.mount())
    assert.equal(other.style.display, 'block')
  })

  test('without the Popover API, open() does nothing and the panel stays closed', ({ assert }) => {
    const t = setup()
    t.top.restore()
    assert.isFalse(supportsPopover())
    later(t.controller.mount())
    t.controller.open()
    t.controller.toggle()
    assert.isFalse(t.controller.isOpen())
    assert.deepEqual(t.events, [])
  })

  test('mounting again (React StrictMode) leaves one set of listeners', ({ assert }) => {
    const t = setup()
    const spy = spyListeners([window, document, t.trigger, t.panel])
    later(spy.restore)
    const first = t.controller.mount()
    const once = spy.live()
    const second = t.controller.mount()
    first()
    assert.deepEqual(spy.live(), once)
    t.controller.open()
    assert.deepEqual(t.events, ['open'])
    second()
    assert.deepEqual(spy.live(), [])
  })
})

test.group('notification center | the empty list', (group) => {
  group.each.teardown(() => {
    resetTranslations()
    registerDefaults(DEFAULT_TRANSLATIONS)
  })

  // Fails if the Snoozed list says the inbox is empty instead of its own text.
  test('each built-in tab has its own empty text; a configured tab shares the inbox one', ({
    assert,
  }) => {
    assert.equal(emptyText('all'), 'You have no notifications.')
    assert.equal(emptyText('unread'), 'You have no unread notifications.')
    assert.equal(emptyText('snoozed'), 'You have no snoozed notifications.')
    assert.equal(emptyText('archived'), 'You have no archived notifications.')
    assert.equal(emptyText('snoozed', { emptySnoozed: 'Nothing for later.' }), 'Nothing for later.')
  })
})

test.group('notification center | list key handlers', () => {
  const ID_A = '0192f1c0-7a3b-7c1e-9d4f-00000000000a'
  const ID_B = '0192f1c0-7a3b-7c1e-9d4f-000000000009'

  function setup(
    over: Partial<KeyListState> = {},
    allowed = ['read', 'unread', 'archive', 'unarchive', 'snooze', 'unsnooze']
  ) {
    const calls: string[] = []
    const record =
      (name: string) =>
      (arg: unknown): Promise<void> => {
        calls.push(`${name}:${typeof arg === 'string' ? arg : (arg as { id: string }).id}`)
        return Promise.resolve()
      }
    let state: KeyListState = {
      items: [inboxItem(ID_A), inboxItem(ID_B, { readAt: '2024-01-01T00:00:00.000Z' })],
      allowedActions: allowed,
      selectable: true,
      filter: 'all',
      read: record('read'),
      unread: record('unread'),
      archive: record('archive'),
      unarchive: record('unarchive'),
      remove: record('remove'),
      open: record('open') as KeyListState['open'],
      snooze: record('snooze') as KeyListState['snooze'],
      unsnooze: record('unsnooze'),
      mute: record('mute') as KeyListState['mute'],
      unmute: record('unmute') as KeyListState['unmute'],
      ...over,
    }
    const selected = new Set<string>()
    const selection = {
      get selectedIds() {
        return selected as ReadonlySet<string>
      },
      toggle: (id: string, checked: boolean) => {
        calls.push(`toggle:${id}:${checked}`)
        if (checked) selected.add(id)
        else selected.delete(id)
      },
    }
    const caps = listKeyCapabilities(state.allowedActions, state.selectable)
    const handlers = listKeyHandlers(() => ({ state, selection }), caps)
    const row = (id: string) => {
      const el = document.createElement('li')
      el.dataset.inboxItem = ''
      el.dataset.inboxId = id
      return el
    }
    return {
      calls,
      handlers,
      caps,
      row,
      set: (next: Partial<KeyListState>) => (state = { ...state, ...next }),
    }
  }

  test('capabilities follow what the server allows and whether items are selectable', ({
    assert,
  }) => {
    assert.deepEqual(listKeyCapabilities(['read'], false), {
      read: true,
      archive: false,
      snooze: false,
      select: false,
    })
    assert.deepEqual(listKeyCapabilities(['unarchive', 'unsnooze'], true), {
      read: false,
      archive: true,
      snooze: true,
      select: true,
    })
  })

  test('U and E run the control the item shows; Enter opens it', ({ assert }) => {
    const t = setup()
    t.handlers.read!(ID_A, t.row(ID_A))
    t.handlers.read!(ID_B, t.row(ID_B))
    t.handlers.archive!(ID_A, t.row(ID_A))
    t.handlers.open!(ID_A, t.row(ID_A))
    // An id the list no longer has does nothing.
    t.handlers.read!('gone', t.row('gone'))
    assert.deepEqual(t.calls, [`read:${ID_A}`, `unread:${ID_B}`, `archive:${ID_A}`, `open:${ID_A}`])
  })

  test('the state is read at the key press', ({ assert }) => {
    const t = setup()
    t.set({ items: [inboxItem(ID_A, { archivedAt: '2024-01-01T00:00:00.000Z' })] })
    t.handlers.archive!(ID_A, t.row(ID_A))
    assert.deepEqual(t.calls, [`unarchive:${ID_A}`])
  })

  test('a key the server does not allow has no handler; a control it does not offer does nothing', ({
    assert,
  }) => {
    const none = setup({}, [])
    assert.isUndefined(none.handlers.read)
    assert.isUndefined(none.handlers.archive)
    assert.isUndefined(none.handlers.snooze)
    assert.isFunction(none.handlers.open)
    // Only `unread` allowed: U on an unread item offers nothing.
    const some = setup({}, ['unread'])
    some.handlers.read!(ID_A, some.row(ID_A))
    assert.deepEqual(some.calls, [])
  })

  test('H presses the row’s own snooze button; without it, unsnoozes what offers that', ({
    assert,
  }) => {
    const t = setup()
    const row = t.row(ID_A)
    const inner = t.row(ID_B)
    const innerButton = document.createElement('button')
    innerButton.dataset.inboxSnooze = ''
    inner.append(innerButton)
    row.append(inner)
    // Only a group's inner row has a button: not this row's.
    t.handlers.snooze!(ID_A, row)
    assert.deepEqual(t.calls, [])
    const button = document.createElement('button')
    button.dataset.inboxSnooze = ''
    button.addEventListener('click', () => t.calls.push('clicked'))
    row.append(button)
    t.handlers.snooze!(ID_A, row)
    assert.deepEqual(t.calls, ['clicked'])

    const snoozed = setup({ filter: 'snoozed' })
    snoozed.handlers.snooze!(ID_A, snoozed.row(ID_A))
    assert.deepEqual(snoozed.calls, [`unsnooze:${ID_A}`])
  })

  test('X toggles the item’s checkbox, only while items are selectable', ({ assert }) => {
    const t = setup()
    t.handlers.select!(ID_A, t.row(ID_A))
    t.handlers.select!(ID_A, t.row(ID_A))
    assert.deepEqual(t.calls, [`toggle:${ID_A}:true`, `toggle:${ID_A}:false`])
    assert.isUndefined(setup({ selectable: false }).handlers.select)
  })
})

test.group('notification center | bellKind', () => {
  test('a button with the Popover API, else a link to href, else a disabled button', ({
    assert,
  }) => {
    assert.equal(bellKind(true, undefined), 'button')
    assert.equal(bellKind(true, '/notifications'), 'button')
    assert.equal(bellKind(false, '/notifications'), 'link')
    assert.equal(bellKind(false, undefined), 'disabled')
  })
})

test.group('notification center | the panel session', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  const CHANNEL = 'notifications/users/1'
  const ID = '0192f1c0-7a3b-7c1e-9d4f-000000000003'

  /** A client whose arrivals show toasts, and whose actions fail. */
  async function boot() {
    const bindings = fakeBindings()
    let current = inboxItem(ID, { toast: 'success' })
    bindings.respond((req) => {
      if (req.method === 'get' && req.url === `${INBOX_BASE}/${ID}`) {
        return okResponse({ item: current })
      }
      if (req.method === 'get') return okResponse({ counts: inboxCounts(1, 1) })
      return { status: 500, headers: {}, data: {} }
    })
    const adapter = fakeAdapter()
    const client = initAll(bindings, { crossTab: false, realtime: adapter })
    bindings.emitPage({ inbox: inboxProp({ channel: CHANNEL }) })
    await tick()
    let at = 1
    const arrive = async (title: string) => {
      current = inboxItem(ID, { toast: 'success', title })
      adapter.emit(CHANNEL, { event: 'arrived', id: ID, counts: inboxCounts(1, 1, at++) })
      await tick()
      await tick()
    }
    const toasts = () =>
      client.toast.store
        .getSnapshot()
        .toasts.filter((t) => t.state !== 'closing')
        .map((t) => t.title)
    const fail = async () => {
      await client.inbox.read(ID)
      return toasts().includes('The notification could not be updated.')
    }
    const calls: string[] = []
    const list = {
      loaded: false,
      loading: false,
      actionError: null as unknown,
      load: async () => void calls.push('load'),
      clearActionError: () => calls.push('clearActionError'),
      clearSelection: () => calls.push('clearSelection'),
      onOpenChange: (open: boolean) => calls.push(`open:${open}`),
    }
    const session = createCenterSession({ inbox: client.inbox, read: () => list })
    return { client, arrive, toasts, fail, calls, list, session }
  }

  test('opening holds arrival toasts, claims failed actions and loads the list once', async ({
    assert,
  }) => {
    const t = await boot()
    t.session.change(true)
    assert.deepEqual(t.calls, ['load', 'open:true'])
    await t.arrive('While open')
    assert.notInclude(t.toasts(), 'While open')
    assert.isFalse(await t.fail())

    t.list.loaded = true
    t.session.change(true)
    assert.deepEqual(t.calls, ['load', 'open:true', 'open:true'])
    t.session.dispose()
  })

  test('closing lets them go, clears the selection, and the error it showed', async ({
    assert,
  }) => {
    const t = await boot()
    t.session.change(true)
    t.session.change(false)
    assert.deepEqual(t.calls, ['load', 'open:true', 'clearSelection', 'open:false'])
    t.list.actionError = new Error('failed')
    t.session.change(false)
    assert.deepEqual(t.calls.slice(4), ['clearSelection', 'clearActionError', 'open:false'])
    await t.arrive('After close')
    assert.include(t.toasts(), 'After close')
    assert.isTrue(await t.fail())
  })

  test('dispose lets go without closing; open, dispose, open again holds once', async ({
    assert,
  }) => {
    const t = await boot()
    t.session.change(true)
    t.session.dispose()
    assert.deepEqual(t.calls, ['load', 'open:true'])
    await t.arrive('After dispose')
    assert.include(t.toasts(), 'After dispose')
    assert.isTrue(await t.fail())

    t.client.toast.clear()
    t.list.loaded = true
    t.session.change(true)
    t.session.change(true)
    t.session.change(false)
    // One hold and one claim, both let go by the one close.
    await t.arrive('After reopen')
    assert.include(t.toasts(), 'After reopen')
    assert.isTrue(await t.fail())
  })

  test('the inbox is read at each opening', async ({ assert }) => {
    const t = await boot()
    const other = await boot()
    let inbox = t.client.inbox
    const session = createCenterSession({
      get inbox() {
        return inbox
      },
      read: () => t.list,
    })
    inbox = other.client.inbox
    session.change(true)
    assert.isFalse(await other.fail())
    session.dispose()
  })
})

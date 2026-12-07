// Adapted from inertiaui/notifications (js/toaster.ts behaviour, js/toaster.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import {
  createToastApi,
  type ToastCloseReason,
  type ToastOptions,
} from '../../../src/client/core/toast_store.ts'
import {
  announcement,
  createToasterController,
  dismissLabel,
  hotkeyLabel,
  regionLabel,
  toastTypeWords,
  toastsByPosition,
  typeLabel,
  type ToasterController,
  type ToasterSettings,
} from '../../../src/client/ui/toaster.ts'
import { formatTranslation, setTranslations } from '../../../src/client/ui/translations.ts'
import { fakeClock } from '../helpers.ts'

// Captured before any test swaps the globals: happy-dom's MutationObserver
// delivers records on its own window timer, which these real waits let run.
const realSetTimeout = globalThis.setTimeout
const tick = (ms = 0) => new Promise((resolve) => realSetTimeout(resolve, ms))

/**
 * Replaces the global `setTimeout`, `clearTimeout` and `Date.now` that the
 * controller's focus check and the vanilla announcer use, so tests advance
 * time instead of waiting for it.
 */
function fakeTimers() {
  const real = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    now: Date.now,
  }
  // A day in the past: advancing never takes the process clock ahead of
  // the real one, where a `v7()` minted meanwhile would keep every later id
  // of the run ahead.
  let time = real.now() - 24 * 60 * 60 * 1000
  let next = 1
  // Handles are objects of their own, so a timer set before the swap (such
  // as Japa's test timeout) is still cleared by the real clearTimeout.
  const timers = new Map<object, { at: number; order: number; fn: () => void }>()
  globalThis.setTimeout = ((fn: () => void, ms = 0) => {
    const id = {}
    timers.set(id, { at: time + ms, order: next++, fn })
    return id
  }) as never
  globalThis.clearTimeout = ((id: never) => {
    if (!timers.delete(id)) real.clearTimeout(id)
  }) as never
  Date.now = () => time
  return {
    advance(ms = 0) {
      const target = time + ms
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= target)
          .sort((a, b) => a[1].at - b[1].at || a[1].order - b[1].order)[0]
        if (!due) break
        timers.delete(due[0])
        time = due[1].at
        due[1].fn()
      }
      time = target
    },
    pending: () => timers.size,
    restore() {
      globalThis.setTimeout = real.setTimeout
      globalThis.clearTimeout = real.clearTimeout
      Date.now = real.now
    },
  }
}

const defaults: ToasterSettings = {
  position: 'bottom-right',
  expand: false,
  swipe: true,
  hotkey: 'F8',
  aboveModals: false,
}

/**
 * A stand-in for the React Toaster: it renders the markup the
 * controller expects into the host, reusing each toast's element so focus
 * survives a render, and calls `update()` afterwards like a layout effect.
 */
let hovering: Element | null = null

/** happy-dom does not track `:hover`; a pointerover from `hover()` sets it. */
const hover = (el: Element, pointerType = 'mouse') => {
  if (pointerType !== 'touch') hovering = el
  el.dispatchEvent(pointer('pointerover', { pointerType }))
}
const leave = (el: Element) => {
  hovering = null
  el.dispatchEvent(pointer('pointerout', { pointerType: 'mouse', relatedTarget: document.body }))
}

/** Prototypes patched by the emulations below, typed loosely so a stub can stand in. */
const elementProto = Element.prototype as unknown as Record<string, unknown> & {
  matches(this: Element, selector: string): boolean
}

function setup(settings: Partial<ToasterSettings> = {}) {
  // Installed here, inside the test body, so Japa's own timeout timer stays real.
  const timers = fakeTimers()
  const matches = elementProto.matches
  elementProto.matches = function (this: Element, selector: string) {
    if (selector === ':hover') return !!hovering?.isConnected && this.contains(hovering)
    return matches.call(this, selector)
  }
  // If anything below throws, the fakes go back before the error leaves:
  // the test's cleanup never runs then, and later tests would inherit them.
  try {
    return build(settings, timers, matches)
  } catch (error) {
    timers.restore()
    elementProto.matches = matches
    hovering = null
    throw error
  }
}

function build(
  settings: Partial<ToasterSettings>,
  timers: ReturnType<typeof fakeTimers>,
  matches: (this: Element, selector: string) => boolean
) {
  const clock = fakeClock()
  const api = createToastApi(clock)
  let current: ToasterSettings = { ...defaults, ...settings }
  const host = document.createElement('div')
  host.className = 'test-toaster-host'
  const region = document.createElement('section')
  region.setAttribute('data-toaster', '')
  region.tabIndex = -1
  const polite = document.createElement('div')
  polite.setAttribute('data-toaster-live', 'polite')
  const assertive = document.createElement('div')
  assertive.setAttribute('data-toaster-live', 'assertive')
  region.append(polite, assertive)
  host.append(region)
  document.body.append(host)

  const controller: ToasterController = createToasterController(
    api,
    () => host,
    () => current
  )
  const elements = new Map<string, HTMLElement>()

  const render = () => {
    const groups = toastsByPosition(
      api.store.getSnapshot().toasts.filter((t) => t.toaster === (current.name ?? null)),
      current.position
    )
    // Like a framework, it keeps elements in place and only moves what changed,
    // as detaching a focused element would blur it.
    const seen = new Set<string>()
    const positions = new Set(groups.map(([position]) => position))
    for (const list of region.querySelectorAll<HTMLElement>('[data-toast-list]')) {
      if (!positions.has(list.dataset.position as never)) list.remove()
    }
    for (const [position, toasts] of groups) {
      let list = region.querySelector<HTMLElement>(`[data-toast-list][data-position="${position}"]`)
      if (!list) {
        list = document.createElement('ol')
        list.setAttribute('data-toast-list', '')
        list.dataset.position = position
        region.insertBefore(list, region.querySelector('[data-toaster-live]'))
      }
      toasts.forEach((toast, index) => {
        seen.add(toast.id)
        let item = elements.get(toast.id)
        if (!item) {
          item = document.createElement('li')
          item.tabIndex = 0
          item.dataset.toastId = toast.id
          const body = document.createElement('div')
          body.setAttribute('data-toast-body', '')
          const close = document.createElement('button')
          close.textContent = 'x'
          const bar = document.createElement('div')
          bar.setAttribute('data-toast-progress', '')
          item.append(body, close, bar)
          elements.set(toast.id, item)
          controller.onToastElement(toast.id, item)
        }
        item.querySelector('[data-toast-body]')!.textContent = toast.title
        item.dataset.state = toast.state
        item.dataset.dismissible = String(toast.dismissible)
        if (list.children[index] !== item) list.insertBefore(item, list.children[index] ?? null)
      })
    }
    for (const [id, item] of elements) {
      if (!seen.has(id)) {
        item.remove()
        elements.delete(id)
        controller.onToastElement(id, null)
      }
    }
    controller.update()
  }

  const unsubscribe = api.store.subscribe(render)
  const show = (title: string, opts: ToastOptions = {}) => api.show(title, opts)
  const item = (id: string) => elements.get(id)!
  const list = () => region.querySelector<HTMLElement>('[data-toast-list]')!

  return {
    clock,
    api,
    host,
    region,
    polite,
    assertive,
    controller,
    show,
    item,
    list,
    render,
    set(changes: Partial<ToasterSettings>) {
      current = { ...current, ...changes }
      render()
    },
    timers,
    cleanup() {
      timers.restore()
      elementProto.matches = matches
      hovering = null
      unsubscribe()
      api.destroy()
      host.remove()
    },
  }
}

type Setup = ReturnType<typeof setup>

const pointer = (type: string, init: Record<string, unknown>) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init })
  for (const [key, value] of Object.entries(init)) {
    if (!(key in event) || (event as never)[key] !== value) {
      Object.defineProperty(event, key, { value })
    }
  }
  return event
}

const press = (target: EventTarget, init: KeyboardEventInit) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))

const paused = (t: Setup, id: string) => t.api.timer(id)!.paused

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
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
  dialog.showModal = function (this: HTMLDialogElement) {
    original.showModal.call(this)
    modal.add(this)
  }
  dialog.close = function (this: HTMLDialogElement, value?: string) {
    modal.delete(this)
    original.close.call(this, value)
  }
  const calls: string[] = []
  element.showPopover = function (this: HTMLElement) {
    if (!this.hasAttribute('popover')) throw new DOMException('not a popover')
    calls.push('show')
    open.add(this)
    this.dispatchEvent(Object.assign(new Event('toggle'), { newState: 'open' }))
  }
  element.hidePopover = function (this: HTMLElement) {
    calls.push('hide')
    this.dispatchEvent(Object.assign(new Event('beforetoggle'), { newState: 'closed' }))
    open.delete(this)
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

/** Counts listeners added to and removed from the window, the document and an element. */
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

test.group('toaster: helpers', () => {
  test('setup restores the fakes when it fails midway', ({ assert }) => {
    const realTimeout = globalThis.setTimeout
    const realNow = Date.now
    const realMatches = elementProto.matches
    const createElement = document.createElement
    document.createElement = (() => {
      throw new Error('boom')
    }) as never
    try {
      assert.throws(() => setup(), 'boom')
    } finally {
      document.createElement = createElement
    }
    assert.strictEqual(globalThis.setTimeout, realTimeout)
    assert.strictEqual(Date.now, realNow)
    assert.strictEqual(elementProto.matches, realMatches)
  })

  test('announces the type, the title as a sentence, the description and alt texts', ({
    assert,
  }) => {
    assert.equal(
      announcement({
        type: 'error',
        title: 'Payment failed',
        description: 'Your card was declined.',
        actions: [{ altText: 'Retry from the billing page' }],
      }),
      'Error: Payment failed. Your card was declined. Retry from the billing page'
    )
    assert.equal(
      announcement({ type: 'default', title: 'Saved!', description: null, actions: [] }),
      'Saved!'
    )
    // A custom type named like an object property is a plain toast, unless the app labels it.
    const custom = { type: 'constructor', title: 'Deployed', description: null, actions: [] }
    assert.equal(announcement(custom), 'Deployed.')
    assert.equal(announcement(custom, { constructor: 'Build' }), 'Build: Deployed.')
    assert.equal(typeLabel('success'), 'Success')
    assert.equal(typeLabel('success', { success: 'Done' }), 'Done')
  })

  test('a custom type is labelled by a toast_type_ translation the app registers', ({ assert }) => {
    assert.equal(typeLabel('deployment'), '')
    setTranslations({ toast_type_deployment: 'Deployment' })
    try {
      assert.equal(typeLabel('deployment'), 'Deployment')
      assert.equal(
        announcement({ type: 'deployment', title: 'Live', description: null, actions: [] }),
        'Deployment: Live.'
      )
      // The Toaster's own labels still win.
      assert.equal(typeLabel('deployment', { deployment: 'Deploy' }), 'Deploy')
      // An inherited name is still not a translation.
      assert.equal(typeLabel('constructor'), '')
    } finally {
      setTranslations({ toast_type_deployment: '' })
    }
  })

  test('labels the dismiss button with the toast title', ({ assert }) => {
    assert.equal(dismissLabel(undefined, { title: 'Saved' }), 'Dismiss: Saved')
    assert.equal(dismissLabel('Close {title}', { title: 'Saved' }), 'Close Saved')
    assert.equal(
      dismissLabel(({ title }) => `× ${title}`, { title: 'Saved' }),
      '× Saved'
    )
  })

  test('labels the region with the shortcut', ({ assert }) => {
    assert.equal(hotkeyLabel(['altKey', 'KeyT']), 'Alt+T')
    assert.equal(regionLabel(undefined, 'F8'), 'Notifications (F8)')
    assert.equal(regionLabel('Alerts', ['ctrlKey', 'Digit1']), 'Alerts (Ctrl+1)')
    assert.equal(regionLabel(undefined, false), 'Notifications')
  })

  test('groups toasts by position, newest first, in a stable order', ({ assert }) => {
    const groups = toastsByPosition(
      [
        { id: 'a', position: null },
        { id: 'b', position: 'top-left' as const },
        { id: 'c', position: null },
      ],
      'bottom-right'
    )
    assert.deepEqual(
      groups.map(([position, toasts]) => [position, toasts.map((t) => t.id)]),
      [
        ['top-left', ['b']],
        ['bottom-right', ['c', 'a']],
      ]
    )
  })
})

test.group('toaster: mount and dispose', (group) => {
  let t: Setup
  group.each.teardown(() => {
    t?.cleanup()
  })

  test('touches no DOM until mount', ({ assert }) => {
    let reads = 0
    const api = createToastApi()
    createToasterController(
      api,
      () => {
        reads++
        return null
      },
      () => defaults
    )
    assert.equal(reads, 0)
    api.destroy()
  })

  test('the disposer removes every listener, observer and timer it added', ({ assert }) => {
    t = setup({ aboveModals: true })
    const top = emulateTopLayer()
    const spy = spyListeners([window, document, t.host, t.region])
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
    try {
      const dispose = t.controller.mount()
      const id = t.show('Saved')
      t.item(id).focus()
      t.item(id).dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      assert.isAbove(spy.live().length, 0)
      // The focusout check and the announcer are waiting.
      assert.isAbove(t.timers.pending(), 0)
      dispose()
      assert.deepEqual(spy.live(), [])
      assert.sameMembers(disconnects, ['mutation', 'resize'])
      assert.isFalse(t.host.hasAttribute('popover'))
      // Nothing it paused stays paused, and no timer of its own is left.
      assert.isFalse(paused(t, id))
      assert.equal(t.timers.pending(), 0)
    } finally {
      MutationObserver.prototype.disconnect = mutation
      ResizeObserver.prototype.disconnect = resize
      spy.restore()
      top.restore()
    }
  })

  test('places the host in the body on mount', ({ assert }) => {
    t = setup()
    t.host.remove()
    const dispose = t.controller.mount()
    assert.equal(t.host.parentElement, document.body)
    dispose()
  })
})

test.group('toaster: pausing', (group) => {
  let t: Setup
  let dispose: () => void
  group.each.teardown(() => {
    dispose?.()
    t?.cleanup()
    setVisibility('visible')
  })

  test('hovering a stack pauses, leaving it resumes; a finger never hovers', ({ assert }) => {
    t = setup()
    dispose = t.controller.mount()
    const id = t.show('Saved', { duration: 5000 })
    hover(t.item(id))
    assert.isTrue(paused(t, id))
    assert.equal(t.list().dataset.expanded, 'true')
    leave(t.item(id))
    assert.isFalse(paused(t, id))
    assert.equal(t.list().dataset.expanded, 'false')
    hover(t.item(id), 'touch')
    assert.isFalse(paused(t, id))
  })

  test('hover and focus pause for distinct reasons', ({ assert }) => {
    t = setup()
    dispose = t.controller.mount()
    const id = t.show('Saved', { duration: 5000 })
    hover(t.item(id))
    t.item(id).focus()
    leave(t.item(id))
    assert.isTrue(paused(t, id), 'focus still holds it')
    t.item(id).blur()
    assert.isTrue(paused(t, id), 'the new focus is only known after the focusout')
    t.timers.advance()
    assert.isFalse(paused(t, id))
  })

  test('a toast removed while hovered releases the hover reason', ({ assert }) => {
    t = setup()
    dispose = t.controller.mount()
    const gone = t.show('Gone', { duration: 5000 })
    hover(t.item(gone))
    assert.isTrue(paused(t, gone))
    t.api.dismiss(gone)
    t.clock.advance(1000)
    const next = t.show('Next', { duration: 5000 })
    assert.isFalse(paused(t, next))
  })

  test('a tab hidden at mount pauses at once, and resumes with at least a second', ({ assert }) => {
    t = setup()
    const id = t.show('Saved', { duration: 5000 })
    t.clock.advance(4900)
    setVisibility('hidden')
    dispose = t.controller.mount()
    assert.isTrue(paused(t, id))
    t.clock.advance(10_000)
    assert.equal(t.api.store.getSnapshot().toasts[0].state, 'visible')
    setVisibility('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    assert.isFalse(paused(t, id))
    assert.isAtLeast(t.api.timer(id)!.remaining, 1000)
  })

  test('hiding the tab later pauses, showing it resumes', ({ assert }) => {
    t = setup()
    dispose = t.controller.mount()
    const id = t.show('Saved', { duration: 5000 })
    setVisibility('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    assert.isTrue(paused(t, id))
    setVisibility('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    assert.isFalse(paused(t, id))
  })
})

test.group('toaster: keyboard and focus', (group) => {
  let t: Setup
  let dispose: () => void
  group.each.teardown(() => {
    dispose?.()
    t?.cleanup()
    document.querySelectorAll('[data-test-button]').forEach((el) => el.remove())
  })

  const button = () => {
    const el = document.createElement('button')
    el.setAttribute('data-test-button', '')
    document.body.append(el)
    el.focus()
    return el
  }

  test('F8 focuses the newest toast; Escape moves on to the next; the last returns focus', ({
    assert,
  }) => {
    t = setup()
    dispose = t.controller.mount()
    const closed: ToastCloseReason[] = []
    const older = t.show('Older', { onClose: (reason) => closed.push(reason) })
    const newer = t.show('Newer', { onClose: (reason) => closed.push(reason) })
    const origin = button()

    press(document, { key: 'F8', code: 'F8' })
    assert.equal(document.activeElement, t.item(newer))
    assert.isTrue(paused(t, newer))

    press(t.item(newer), { key: 'Escape' })
    assert.deepEqual(closed, ['escape'])
    assert.equal(document.activeElement, t.item(older))

    press(t.item(older), { key: 'Escape' })
    assert.deepEqual(closed, ['escape', 'escape'])
    assert.equal(document.activeElement, origin)
  })

  test('Escape that dismisses a toast stays in the toaster, so a modal listening on the document stays open', ({
    assert,
  }) => {
    t = setup()
    dispose = t.controller.mount()
    // Like adonis-inertia-modal: closes on any Escape the document hears, without checking defaultPrevented.
    const heard: string[] = []
    const listener = (event: KeyboardEvent) => {
      if (event.key === 'Escape') heard.push('escape')
    }
    document.addEventListener('keydown', listener)
    try {
      const id = t.show('Saved')
      t.item(id).focus()
      press(t.item(id), { key: 'Escape' })
      assert.equal(t.api.store.getSnapshot().toasts[0].state, 'closing')
      assert.deepEqual(heard, [])

      // Without a focused toast, Escape reaches the page as usual.
      press(button(), { key: 'Escape' })
      assert.deepEqual(heard, ['escape'])

      // A toast that cannot be dismissed does not claim it either.
      const fixed = t.show('Fixed', { dismissible: false })
      t.item(fixed).focus()
      press(t.item(fixed), { key: 'Escape' })
      assert.deepEqual(heard, ['escape', 'escape'])
    } finally {
      document.removeEventListener('keydown', listener)
    }
  })

  test('without toasts, or with the shortcut off, F8 does nothing', ({ assert }) => {
    t = setup()
    dispose = t.controller.mount()
    const origin = button()
    const event = new KeyboardEvent('keydown', { code: 'F8', key: 'F8', cancelable: true })
    document.dispatchEvent(event)
    assert.isFalse(event.defaultPrevented)
    t.show('Saved')
    t.set({ hotkey: false })
    press(document, { key: 'F8', code: 'F8' })
    assert.equal(document.activeElement, origin)
  })

  test('a shortcut with modifiers needs every key', ({ assert }) => {
    t = setup({ hotkey: ['altKey', 'KeyT'] })
    dispose = t.controller.mount()
    const id = t.show('Saved')
    button()
    press(document, { code: 'KeyT', key: 't' })
    assert.notEqual(document.activeElement, t.item(id))
    press(document, { code: 'KeyT', key: 't', altKey: true })
    assert.equal(document.activeElement, t.item(id))
  })

  // Fails if a modifier the shortcut does not name still triggers it: AltGr
  // is Ctrl+Alt on Windows, so typing AltGr+T would jump to the toasts.
  test('a shortcut ignores a press with other modifiers', ({ assert }) => {
    t = setup({ hotkey: ['altKey', 'KeyT'] })
    dispose = t.controller.mount()
    const id = t.show('Saved')
    button()
    const event = new KeyboardEvent('keydown', {
      code: 'KeyT',
      key: 't',
      altKey: true,
      ctrlKey: true,
      cancelable: true,
    })
    document.dispatchEvent(event)
    assert.isFalse(event.defaultPrevented)
    assert.notEqual(document.activeElement, t.item(id))
    t.set({ hotkey: 'F8' })
    press(document, { code: 'F8', key: 'F8', shiftKey: true })
    assert.notEqual(document.activeElement, t.item(id))
  })

  test('Escape leaves a toast that cannot be dismissed open', ({ assert }) => {
    t = setup()
    dispose = t.controller.mount()
    const id = t.show('Saved', { dismissible: false })
    t.item(id).focus()
    press(t.item(id), { key: 'Escape' })
    assert.equal(t.api.store.getSnapshot().toasts[0].state, 'visible')
  })
})

test.group('toaster: swipe', (group) => {
  let t: Setup
  let dispose: () => void
  group.each.teardown(() => {
    dispose?.()
    t?.cleanup()
  })

  const drag = (item: HTMLElement, dx: number) => {
    const base = { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1 }
    item.dispatchEvent(pointer('pointerdown', { ...base, clientX: 100 }))
    item.dispatchEvent(pointer('pointermove', { ...base, clientX: 100 + dx / 2 }))
    item.dispatchEvent(pointer('pointermove', { ...base, clientX: 100 + dx }))
    item.dispatchEvent(pointer('pointerup', { ...base, buttons: 0, clientX: 100 + dx }))
  }

  test('swiping toward the edge dismisses it with reason swipe', ({ assert }) => {
    t = setup()
    dispose = t.controller.mount()
    const closed: ToastCloseReason[] = []
    const id = t.show('Saved', { onClose: (reason) => closed.push(reason) })
    const item = t.item(id)
    drag(item, 80)
    assert.deepEqual(closed, ['swipe'])
    assert.equal(item.dataset.swipeOut, 'right')
  })

  test('the wrong way, a short drag, or swipe off keep it open', ({ assert }) => {
    t = setup()
    dispose = t.controller.mount()
    const id = t.show('Saved')
    drag(t.item(id), -80)
    assert.equal(t.api.store.getSnapshot().toasts[0].state, 'visible')
    assert.equal(t.item(id).style.getPropertyValue('--toast-swipe'), '')
    t.set({ swipe: false })
    drag(t.item(id), 80)
    assert.equal(t.api.store.getSnapshot().toasts[0].state, 'visible')
  })

  test('a drag pauses the timers; pointercancel ends it in place and releases the reason', ({
    assert,
  }) => {
    t = setup()
    dispose = t.controller.mount()
    const id = t.show('Saved', { duration: 5000 })
    const base = { pointerId: 1, pointerType: 'touch', button: 0, buttons: 1 }
    t.item(id).dispatchEvent(pointer('pointerdown', { ...base, clientX: 100 }))
    t.item(id).dispatchEvent(pointer('pointermove', { ...base, clientX: 110 }))
    assert.isTrue(paused(t, id))
    assert.equal(t.item(id).dataset.swiping, 'true')
    assert.equal(t.item(id).style.getPropertyValue('--toast-swipe'), '10px')
    t.item(id).dispatchEvent(pointer('pointercancel', { ...base }))
    assert.isFalse(paused(t, id))
    assert.isUndefined(t.item(id).dataset.swiping)
    assert.equal(t.item(id).style.getPropertyValue('--toast-swipe'), '')
    assert.equal(t.api.store.getSnapshot().toasts[0].state, 'visible')
    // The swipe is over: later moves of that pointer do nothing.
    t.item(id).dispatchEvent(pointer('pointermove', { ...base, clientX: 200 }))
    assert.equal(t.item(id).style.getPropertyValue('--toast-swipe'), '')
  })
})

test.group('toaster: layout and announcements', (group) => {
  let t: Setup
  let dispose: () => void
  group.each.teardown(() => {
    dispose?.()
    t?.cleanup()
  })

  test('publishes the stack variables', ({ assert }) => {
    t = setup({ offset: '2rem', gap: '12px' })
    dispose = t.controller.mount()
    const a = t.show('A')
    const b = t.show('B')
    const list = t.list()
    assert.equal(list.style.getPropertyValue('--toast-count'), '2')
    assert.equal(list.style.getPropertyValue('--toast-offset'), '2rem')
    assert.equal(list.style.getPropertyValue('--toast-gap'), '12px')
    assert.equal(list.dataset.expanded, 'false')
    assert.equal(t.item(b).style.getPropertyValue('--toast-index'), '0')
    assert.equal(t.item(b).dataset.front, 'true')
    assert.equal(t.item(a).style.getPropertyValue('--toast-index'), '1')
    assert.equal(t.item(a).dataset.front, 'false')
    t.set({ expand: true })
    assert.equal(list.dataset.expanded, 'true')
  })

  test('errors are announced assertively, others politely, unless the toast says otherwise', ({
    assert,
  }) => {
    t = setup()
    dispose = t.controller.mount()
    t.show('Payment failed', { type: 'error' })
    t.show('Saved', { type: 'success' })
    t.show('Heads up', { type: 'info', politeness: 'assertive' })
    t.timers.advance(250)
    assert.equal(t.assertive.textContent, 'Error: Payment failed. Info: Heads up.')
    assert.equal(t.polite.textContent, 'Success: Saved.')
  })

  test('a changed text is announced again, a re-render is not', ({ assert }) => {
    t = setup()
    dispose = t.controller.mount()
    const id = t.show('Uploading', { type: 'info' })
    t.render()
    t.timers.advance(250)
    assert.equal(t.polite.textContent, 'Info: Uploading.')
    t.timers.advance(2000)
    assert.equal(t.polite.textContent, '', 'the announcer clears its region')
    t.render()
    t.timers.advance(250)
    assert.equal(t.polite.textContent, '')
    t.api.update(id, { title: 'Uploaded' })
    t.timers.advance(250)
    assert.equal(t.polite.textContent, 'Info: Uploaded.')
  })

  test('a toast rendered before the live regions is announced once they exist', ({ assert }) => {
    t = setup()
    t.polite.remove()
    t.assertive.remove()
    dispose = t.controller.mount()
    t.show('Saved', { type: 'success' })
    t.timers.advance(250)
    t.region.append(t.polite, t.assertive)
    t.render()
    t.timers.advance(250)
    assert.equal(t.polite.textContent, 'Success: Saved.')
  })

  test('a toast element that goes away is no longer observed for its size', ({ assert }) => {
    const observed = new Set<Element>()
    const proto = ResizeObserver.prototype
    const original = { observe: proto.observe, unobserve: proto.unobserve }
    proto.observe = function (target: Element) {
      observed.add(target)
    }
    proto.unobserve = function (target: Element) {
      observed.delete(target)
    }
    try {
      t = setup()
      dispose = t.controller.mount()
      const id = t.show('Saved')
      const body = t.item(id).querySelector('[data-toast-body]')!
      assert.isTrue(observed.has(body))
      t.api.dismiss(id)
      t.clock.advance(1000)
      assert.isFalse(observed.has(body))
    } finally {
      proto.observe = original.observe
      proto.unobserve = original.unobserve
    }
  })

  test('the progress bar animates, but shows the time left without motion', ({ assert }) => {
    const animations: unknown[] = []
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>
    proto.animate = function () {
      const animation = { cancel() {} }
      animations.push(animation)
      return animation
    }
    const media = window.matchMedia
    let reduce = false
    window.matchMedia = ((query: string) => ({
      matches: reduce && query.includes('reduce'),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as never
    try {
      t = setup()
      dispose = t.controller.mount()
      const id = t.show('Saved', { duration: 4000 })
      assert.lengthOf(animations, 1)
      reduce = true
      t.clock.advance(1000)
      t.api.pause(undefined, 'test')
      const bar = t.item(id).querySelector<HTMLElement>('[data-toast-progress]')!
      assert.equal(bar.style.transform, 'scaleX(0.75)')
      assert.lengthOf(animations, 1)
    } finally {
      delete proto.animate
      window.matchMedia = media
    }
  })
})

test.group('toaster: above modals', (group) => {
  let t: Setup
  let dispose: () => void
  let top: ReturnType<typeof emulateTopLayer>
  group.each.setup(() => {
    top = emulateTopLayer()
  })
  group.each.teardown(() => {
    dispose?.()
    t?.cleanup()
    top.restore()
    document.querySelectorAll('dialog, [popover]').forEach((el) => el.remove())
  })

  test('moves into the topmost open modal dialog and back when it closes', async ({ assert }) => {
    t = setup()
    dispose = t.controller.mount()
    const first = document.createElement('dialog')
    const second = document.createElement('dialog')
    document.body.append(first, second)
    first.showModal()
    await tick()
    assert.equal(t.host.parentElement, first)
    second.showModal()
    await tick()
    assert.equal(t.host.parentElement, second)
    second.close()
    await tick()
    assert.equal(t.host.parentElement, first)
    first.close()
    await tick()
    assert.equal(t.host.parentElement, document.body)
  })

  test('a dialog removed while open sends the host back and releases the focus pause', async ({
    assert,
  }) => {
    t = setup()
    dispose = t.controller.mount()
    const id = t.show('Saved', { duration: 5000 })
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    dialog.showModal()
    await tick()
    assert.equal(t.host.parentElement, dialog)
    t.item(id).focus()
    assert.isTrue(paused(t, id))
    // Unmounted by its framework without close(): no focusout reaches the toaster.
    dialog.remove()
    await tick()
    assert.equal(t.host.parentElement, document.body)
    t.timers.advance()
    assert.isFalse(paused(t, id))
  })

  test('a browser without :modal or :popover-open degrades instead of throwing', async ({
    assert,
  }) => {
    const matches = elementProto.matches
    elementProto.matches = function (this: Element, selector: string) {
      if (selector === ':modal' || selector === ':popover-open') {
        throw new SyntaxError(`unknown pseudo-class ${selector}`)
      }
      return matches.call(this, selector)
    }
    const errors: unknown[] = []
    const onError = (event: ErrorEvent) => errors.push(event.error)
    window.addEventListener('error', onError)
    try {
      t = setup({ aboveModals: true })
      dispose = t.controller.mount()
      const dialog = document.createElement('dialog')
      document.body.append(dialog)
      dialog.showModal()
      await tick()
      dialog.close()
      await tick()
      assert.equal(t.host.parentElement, document.body)
      assert.deepEqual(errors, [])
    } finally {
      window.removeEventListener('error', onError)
      elementProto.matches = matches
    }
  })

  test('a dialog opened with show() is not modal, and the host stays', async ({ assert }) => {
    t = setup()
    dispose = t.controller.mount()
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    dialog.show()
    await tick()
    assert.equal(t.host.parentElement, document.body)
  })

  test('finds a modal dialog that was already open at mount', ({ assert }) => {
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    dialog.showModal()
    t = setup()
    dispose = t.controller.mount()
    assert.equal(t.host.parentElement, dialog)
  })

  test('above modals, the host is a manual popover in the top layer, raised again over a new dialog', async ({
    assert,
  }) => {
    t = setup({ aboveModals: true })
    dispose = t.controller.mount()
    assert.equal(t.host.getAttribute('popover'), 'manual')
    assert.isTrue(t.host.matches(':popover-open'))
    assert.equal(t.host.style.getPropertyValue('pointer-events'), 'auto')
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    top.calls.length = 0
    dialog.showModal()
    await tick()
    assert.equal(t.host.parentElement, dialog)
    assert.deepEqual(top.calls, ['hide', 'show'])
  })

  test('above modals, follows an open dialog popover and leaves before it closes', ({ assert }) => {
    t = setup({ aboveModals: true })
    dispose = t.controller.mount()
    const panel = document.createElement('div')
    panel.setAttribute('popover', '')
    panel.setAttribute('role', 'dialog')
    document.body.append(panel)
    panel.showPopover()
    assert.equal(t.host.parentElement, panel)
    panel.hidePopover()
    assert.equal(t.host.parentElement, document.body)
  })

  test('pointer and focus events of the toasts stop at the host above modals', ({ assert }) => {
    t = setup({ aboveModals: true })
    dispose = t.controller.mount()
    const id = t.show('Saved')
    let heard = 0
    const listener = () => heard++
    document.addEventListener('pointerdown', listener)
    t.item(id).dispatchEvent(
      pointer('pointerdown', { pointerType: 'mouse', button: 0, pointerId: 3 })
    )
    document.removeEventListener('pointerdown', listener)
    assert.equal(heard, 0)
  })

  test('turning aboveModals off removes the popover', ({ assert }) => {
    t = setup({ aboveModals: true })
    dispose = t.controller.mount()
    t.set({ aboveModals: false })
    assert.isFalse(t.host.hasAttribute('popover'))
    assert.isFalse(t.host.hasAttribute('aria-live'))
    assert.equal(t.host.style.getPropertyValue('pointer-events'), '')
  })
})

// `v7()` never goes back: an id minted while `Date.now`
// is faked ahead keeps every later id of the process ahead too. Fails if
// the fake clock starts at the real now (an advance then runs ahead of it).
test('the fake timers never run ahead of the real clock', ({ assert }) => {
  const timers = fakeTimers()
  let faked: number
  try {
    timers.advance(60_000)
    faked = Date.now()
  } finally {
    timers.restore()
  }
  assert.isAtMost(faked, Date.now())
})

test.group('toastTypeWords', () => {
  test('the type words of a table, by type; nothing without any', ({ assert }) => {
    assert.isUndefined(toastTypeWords(undefined))
    assert.isUndefined(toastTypeWords({ toast_dismiss: 'Close' }))
    assert.deepEqual(
      toastTypeWords({
        toast_type_success: 'Pronto',
        toast_type_error: 'Erro',
        toast_type_warning: undefined,
        toast_dismiss: 'Fechar',
      }),
      { success: 'Pronto', error: 'Erro' }
    )
  })

  test('a function value is formatted as the table formats it', ({ assert }) => {
    const words = toastTypeWords({ toast_type_info: () => 'Info' })
    assert.deepEqual(words, { info: formatTranslation(() => 'Info', {}) })
  })
})

// Adapted from inertiaui/notifications (react/src/NotificationItem.tsx, react/src/SelectionBar.tsx), MIT, © Protone Media B.V.
//
// The snooze times a snooze button opens: in an item (the reference's
// NotificationItem.tsx, lines 166-193) and below the selection bar. One
// controller for both, so every framework layer opens, focuses, refreshes
// and closes them the same way; the layer draws the times from `state()`.
import type { SnoozeOption } from './inbox_item.js'
import { focusQuietly } from './overlay.js'

/** The times showing (`null` while closed), and whether fresh ones just replaced stale ones. */
export type SnoozeMenuState = { options: SnoozeOption[] | null; updated: boolean }

export interface SnoozeMenuOptions {
  /** The times from a moment: the app's, else the built-in `snoozeOptions`. */
  times: (now: Date) => SnoozeOption[]
  /** The `dataset` name of a time's button, holding its key. */
  optionAttribute: 'inboxSnoozeOption' | 'inboxBatchSnoozeOption'
  /** The button that opens the times. */
  button: () => HTMLElement | null
  /** What takes the focus when the times close and the button left too (the row, the bar). */
  fallback: () => HTMLElement | null
  /** Called with each new state: the framework layer renders it. */
  onState: (state: SnoozeMenuState) => void
  /** A time was chosen (counted again from the click). */
  onChoose: (until: Date) => void
  /** The time source; `new Date()` by default. */
  now?: () => Date
  /**
   * Whether opening these times closes any other exclusive times open on
   * the page (one item's times at a time). `true` by default; the
   * selection bar's are not.
   */
  exclusive?: boolean
  /**
   * Whether a choice gives the focus to the button at once. `true` by
   * default; the selection bar's owner moves the focus itself (`onDone`),
   * so its times leave it alone (closed times then give it to the button
   * after the next render, as any other close, if nothing took it).
   */
  focusOnChoose?: boolean
}

export interface SnoozeMenu {
  /** The current state; the same object until it changes. */
  state(): SnoozeMenuState
  /** The button: opens the times from now, or closes them onto the button. */
  toggle(): void
  /** A time's button. */
  choose(option: SnoozeOption): void
  /** Closes the times (snoozing is no longer offered, the selection left). */
  close(): void
  /**
   * Call after each render, with the element that holds the times' buttons.
   * Acts only when the times changed since the last call: times that show
   * take the focus (the chosen one after a refresh, else the first) and
   * close the other exclusive times; times that closed by another path
   * while their focused button went with them give the focus to the
   * button, or to `fallback`.
   */
  afterRender(container: HTMLElement | null): void
  /** The times' keydown: Escape closes them onto the button and stops there. `true` when handled. */
  onKeyDown(event: KeyboardEvent): boolean
  /**
   * The item's focusout (`element` is the element the handler sits on):
   * focus that leaves the item closes the times, without taking it back.
   */
  onFocusOut(event: FocusEvent, element: Element): void
  /** Lets go of the page and the row it watches; it works again after (a remount). */
  dispose(): void
}

const CLOSED: SnoozeMenuState = { options: null, updated: false }

/**
 * The closer of the exclusive times open on the page. Only set after a
 * render in the browser (`afterRender`), never on the server.
 */
const openMenu: { current: (() => void) | null } = { current: null }

/**
 * The snooze times of a button: opened from the time of the click, closed
 * when chosen, by Escape (onto the button), by focus leaving the item, or
 * when another item opens its own. A choice is counted again from the time
 * of the click: the times may have been open for a while, and one that no
 * longer exists ("Later today" late in the evening) shows the fresh times
 * instead (`updated: true`), so a click is never silently lost. Creating it
 * starts nothing.
 */
export function createSnoozeMenu(opts: SnoozeMenuOptions): SnoozeMenu {
  const now = opts.now ?? (() => new Date())
  const exclusive = opts.exclusive ?? true
  const focusOnChoose = opts.focusOnChoose ?? true
  let state = CLOSED
  // The options `afterRender` last acted on (`undefined`: not yet).
  let rendered: SnoozeOption[] | null | undefined
  // The options shown when disposed: the same ones rendered after a remount
  // take their place on the page back, not the focus.
  let disposedWith: SnoozeOption[] | null | undefined
  // The key of the time to focus when the times show next (the one clicked,
  // when fresh times replaced the stale ones); else the first one.
  let focusKey: string | null = null
  // Closed because the focus left the item (a click on empty page space):
  // the focus is where the user put it, so it is not taken back.
  let closedByBlur = false
  // Opened: the times took the focus. Closed by any other path while the
  // focus was on a time that went with them: the focus goes back.
  let wasOpen = false
  // The row around the item, watched while the focus sits on it.
  let unwatchRow: (() => void) | null = null

  const set = (next: SnoozeMenuState) => {
    state = next
    if (next.options === null) unwatchRow?.()
    opts.onState(state)
  }
  const close = () => {
    // Closed already: the same state again (a layer that lags catches up).
    if (state.options === null) return opts.onState(state)
    set({ options: null, updated: state.updated })
  }
  const release = () => {
    if (openMenu.current === close) openMenu.current = null
  }

  const closeOnLeaving = (next: EventTarget | null, itemElement: Element) => {
    if (next instanceof Node && itemElement.contains(next)) return false
    if (next === null && !document.hasFocus()) return false
    closedByBlur = true
    close()
    return true
  }

  return {
    state: () => state,
    toggle() {
      if (state.options) {
        // From a time (H while one has the focus): the focus goes back to the button.
        focusQuietly(opts.button())
        set({ options: null, updated: state.updated })
        return
      }
      set({ options: opts.times(now()), updated: false })
    },
    choose(option) {
      const at = now()
      const fresh = opts.times(at)
      const until = fresh.find((o) => o.key === option.key)?.until
      if (until === undefined || until.getTime() <= at.getTime()) {
        // Said in the live region; the focus stays on the same choice when
        // the fresh times still have it.
        focusKey = option.key
        set({ options: fresh, updated: true })
        return
      }
      if (focusOnChoose) focusQuietly(opts.button())
      set({ options: null, updated: state.updated })
      opts.onChoose(until)
    },
    close,
    afterRender(container) {
      const options = state.options
      if (options === rendered) return
      rendered = options
      const remounted = options === disposedWith
      disposedWith = undefined
      release()
      if (options) {
        const buttons = [...(container?.querySelectorAll('button') ?? [])]
        const key = focusKey
        focusKey = null
        const target =
          (key === null
            ? undefined
            : buttons.find((b) => b.dataset[opts.optionAttribute] === key)) ?? buttons[0]
        if (!remounted) target?.focus()
        if (exclusive) {
          openMenu.current?.()
          openMenu.current = close
        }
        wasOpen = true
        return
      }
      if (!wasOpen) return
      wasOpen = false
      const blurred = closedByBlur
      closedByBlur = false
      const active = document.activeElement
      if (!blurred && (active === null || active === document.body)) {
        focusQuietly(opts.button() ?? opts.fallback(), { preventScroll: true })
      }
    },
    onKeyDown(event) {
      if (event.key !== 'Escape' || event.isComposing) return false
      event.preventDefault()
      event.stopPropagation()
      focusQuietly(opts.button())
      set({ options: null, updated: state.updated })
      return true
    },
    // Focus that leaves the item closes its times (a click elsewhere, Tab
    // past the row); a window that loses the focus keeps them. The item is
    // the whole row (`[data-inbox-item]`, which `element` sits in): WebKit
    // focuses no button on a click, and the focus may move to the row itself.
    //
    // The focus may also land on the row around `element` (a click on row
    // content that takes no focus). `element` never sees the row's own
    // blur, so the row is watched until the focus leaves it, or the times
    // close by another path.
    onFocusOut(event, element) {
      if (state.options === null) return
      const next = event.relatedTarget
      const itemElement = element.closest('[data-inbox-item]') ?? element
      if (
        next instanceof Node &&
        itemElement !== element &&
        itemElement.contains(next) &&
        !element.contains(next) &&
        unwatchRow === null
      ) {
        const onRowFocusOut = (out: FocusEvent) => {
          if (closeOnLeaving(out.relatedTarget, itemElement)) unwatchRow?.()
        }
        itemElement.addEventListener('focusout', onRowFocusOut as EventListener)
        unwatchRow = () => {
          itemElement.removeEventListener('focusout', onRowFocusOut as EventListener)
          unwatchRow = null
        }
        return
      }
      closeOnLeaving(next, itemElement)
    },
    dispose() {
      unwatchRow?.()
      release()
      if (rendered !== undefined) disposedWith = rendered
      rendered = undefined
    },
  }
}

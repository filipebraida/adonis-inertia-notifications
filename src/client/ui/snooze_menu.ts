// Adapted from inertiaui/notifications (react/src/NotificationItem.tsx,
// react/src/SelectionBar.tsx), MIT, © Protone Media B.V.
//
// The snooze times a snooze button opens, in an item and below the
// selection bar. The layer draws the times from `state()`.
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
  /** What takes focus when the times close and the button is gone. */
  fallback: () => HTMLElement | null
  /** Called with each new state: the framework layer renders it. */
  onState: (state: SnoozeMenuState) => void
  /** A time was chosen (counted again from the click). */
  onChoose: (until: Date) => void
  /** The time source; `new Date()` by default. */
  now?: () => Date
  /** Whether opening these times closes other exclusive ones on the page. `true` by default. */
  exclusive?: boolean
  /** Whether a choice gives focus to the button at once. `true` by default; the selection bar moves focus itself. */
  focusOnChoose?: boolean
}

export interface SnoozeMenu {
  /** The current state; the same object until it changes. */
  state(): SnoozeMenuState
  /** The button: opens the times from now, or closes them onto the button. */
  toggle(): void
  /** A time's button. */
  choose(option: SnoozeOption): void
  /** Closes the times. */
  close(): void
  /**
   * Call after each render, with the element that holds the times' buttons.
   * Acts only when the times changed: shown times take focus and close other
   * exclusive ones; times closed by another path give focus to the button,
   * or to `fallback`.
   */
  afterRender(container: HTMLElement | null): void
  /** The times' keydown: Escape closes them onto the button and stops there. `true` when handled. */
  onKeyDown(event: KeyboardEvent): boolean
  /** The item's focusout (`element` is where the handler sits): focus leaving the item closes the times. */
  onFocusOut(event: FocusEvent, element: Element): void
  /** Releases the page and row it watches; works again after a remount. */
  dispose(): void
}

const CLOSED: SnoozeMenuState = { options: null, updated: false }

/** The closer of the exclusive times open on the page. Set only in the browser. */
const openMenu: { current: (() => void) | null } = { current: null }

/**
 * The snooze times of a button: opened from the time of the click, closed
 * when chosen, by Escape, by focus leaving the item, or when another item
 * opens its own. A choice is recomputed at the click: if its time no longer
 * exists ("Later today" late in the evening), fresh times show instead
 * (`updated: true`) so the click is not lost. Creating it starts nothing.
 */
export function createSnoozeMenu(opts: SnoozeMenuOptions): SnoozeMenu {
  const now = opts.now ?? (() => new Date())
  const exclusive = opts.exclusive ?? true
  const focusOnChoose = opts.focusOnChoose ?? true
  let state = CLOSED
  let rendered: SnoozeOption[] | null | undefined
  // Options shown when disposed: after a remount they do not take focus.
  let disposedWith: SnoozeOption[] | null | undefined
  // The time to focus when the times show next; else the first.
  let focusKey: string | null = null
  // Closed because focus left the item: do not take it back.
  let closedByBlur = false
  // The times took focus when opened, so closing by another path restores it.
  let wasOpen = false
  // The row around the item, watched while focus sits on it.
  let unwatchRow: (() => void) | null = null

  const set = (next: SnoozeMenuState) => {
    state = next
    if (next.options === null) unwatchRow?.()
    opts.onState(state)
  }
  const close = () => {
    // Already closed: repeat the state so a lagging layer catches up.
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
        // Also reached from a time (H while it has focus).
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
        // Announced in the live region; focus stays on the same choice if it survives.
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
    // The item is the whole row (`[data-inbox-item]`). WebKit focuses no
    // button on a click, so focus may land on the row, whose blur `element`
    // never sees: watch the row until focus leaves it. A window losing
    // focus keeps the times open.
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

const ROW = '[data-inbox-item]'

const FOCUSABLE = [
  'a[href]',
  'button',
  'input',
  'select',
  'textarea',
  'summary',
  'iframe',
  '[tabindex]',
  '[contenteditable]:not([contenteditable="false"])',
].join(', ')

/** Holds an element's own `tabindex` (empty for none) while it is taken out of the tab order. */
const SAVED = 'data-inbox-tabindex'

function park(element: HTMLElement): void {
  if (element.hasAttribute(SAVED)) return
  element.setAttribute(SAVED, element.getAttribute('tabindex') ?? '')
  element.setAttribute('tabindex', '-1')
}

function restore(element: HTMLElement): void {
  const saved = element.getAttribute(SAVED)
  if (saved === null) return
  element.removeAttribute(SAVED)
  if (saved === '') element.removeAttribute('tabindex')
  else element.setAttribute('tabindex', saved)
}

/**
 * One tab stop for a list of notifications (`[data-inbox-item]` with
 * `data-inbox-id`): only one row and its controls are in the tab order, the
 * first until focus picks another. J, K and the arrows of
 * `handleListKeydown` move focus, and the tab stop with it. When that row
 * leaves, the row now in its place takes over. Rows and controls rendered
 * later follow. Returns a function that puts every tab stop back.
 */
export function rovingRows(root: HTMLElement): () => void {
  let active: string | null = null
  let index = 0

  const apply = (): void => {
    const rows = Array.from(root.querySelectorAll<HTMLElement>(ROW))
    let current = active === null ? undefined : rows.find((row) => row.dataset.inboxId === active)
    if (!current) current = rows[Math.min(index, rows.length - 1)]
    active = current?.dataset.inboxId ?? null
    index = current ? rows.indexOf(current) : 0
    for (const row of rows) {
      if (row === current) restore(row)
      else park(row)
    }
    for (const element of root.querySelectorAll<HTMLElement>(FOCUSABLE)) {
      if (element.matches(ROW)) continue
      const owner = element.closest<HTMLElement>(ROW)
      if (!owner || !root.contains(owner)) continue
      if (owner === current) restore(element)
      else park(element)
    }
  }

  const onFocusIn = (event: FocusEvent): void => {
    const row = (event.target as Element | null)?.closest?.<HTMLElement>(ROW)
    const id = row && root.contains(row) ? row.dataset.inboxId : undefined
    if (id === undefined || id === active) return
    active = id
    apply()
  }

  const observer = typeof MutationObserver === 'function' ? new MutationObserver(apply) : undefined

  apply()
  root.addEventListener('focusin', onFocusIn)
  observer?.observe(root, { childList: true, subtree: true })

  return () => {
    root.removeEventListener('focusin', onFocusIn)
    observer?.disconnect()
    for (const element of root.querySelectorAll<HTMLElement>(`[${SAVED}]`)) restore(element)
  }
}

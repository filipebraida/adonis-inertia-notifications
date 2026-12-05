/**
 * DOM helpers the parity scenarios of the inbox components share: markup
 * that compares across frameworks, a time zone for a while, and the browser
 * features happy-dom lacks (the Popover API, `:focus-visible`).
 */

/** Attributes that hold an element id, or a list of them. */
const ID_ATTRIBUTES = [
  'id',
  'for',
  'aria-controls',
  'aria-labelledby',
  'aria-describedby',
  'popovertarget',
]

/**
 * An element's markup, comparable between React and Vue: attributes in
 * name order (each framework writes its own order), the generated ids
 * (`useId`) renamed in order of appearance, Vue's `data-allow-mismatch`
 * (a hydration hint React has no attribute for) and each framework's empty
 * placeholders out.
 */
export function canonical(element: Element): string {
  const copy = element.cloneNode(true) as Element
  const ids = new Map<string, string>()
  const rename = (value: string) =>
    value
      .split(' ')
      .map((id) => {
        if (!ids.has(id)) ids.set(id, `id-${ids.size + 1}`)
        return ids.get(id)!
      })
      .join(' ')
  for (const el of [copy, ...copy.querySelectorAll('*')]) {
    const attributes = [...el.attributes]
      .map((a) => [a.name, a.value] as const)
      .filter(([name]) => name !== 'data-allow-mismatch')
    for (const attribute of [...el.attributes]) el.removeAttribute(attribute.name)
    for (const [name, value] of attributes.sort(([a], [b]) => a.localeCompare(b))) {
      el.setAttribute(name, ID_ATTRIBUTES.includes(name) && value !== '' ? rename(value) : value)
    }
  }
  // Every comment: React's text separators, Vue's `v-if` and fragment anchors.
  return copy.outerHTML.replace(/<!--[\s\S]*?-->/g, '')
}

/**
 * An element's markup without what one framework adds on its own: the
 * comments Vue leaves (teleport and `v-if` anchors), a select's `value` and
 * its options' `selected` (see below), and the `checked`
 * attribute Vue writes along with the property (runtime-dom's `patchProp`),
 * where React sets the property alone. The state itself is compared: each
 * checkbox's `checked` and `indeterminate` properties are written into the
 * copy (`data-checked`, `data-indeterminate`), so a box checked in one
 * framework and not in the other differs.
 */
export function markupOf(element: Element): string {
  const copy = element.cloneNode(true) as Element
  // A select's choice is its `value` property: happy-dom writes the
  // attributes `value` (on the select) and `selected` (on an option) when
  // Vue sets those properties, where React's way leaves none. The choice
  // itself is compared (`data-value`).
  const selects = [...element.querySelectorAll('select')]
  copy.querySelectorAll('select').forEach((select, index) => {
    select.removeAttribute('value')
    select.setAttribute('data-value', selects[index].value)
    select.querySelectorAll('option').forEach((option) => option.removeAttribute('selected'))
  })
  const originals = [...element.querySelectorAll('input')]
  copy.querySelectorAll('input').forEach((input, index) => {
    const original = originals[index]
    input.removeAttribute('checked')
    if (original.type === 'checkbox' || original.type === 'radio') {
      input.setAttribute('data-checked', String(original.checked))
      if (original.indeterminate) input.setAttribute('data-indeterminate', 'true')
    }
  })
  const walker = document.createTreeWalker(copy, 128 /* NodeFilter.SHOW_COMMENT */)
  const comments: Node[] = []
  while (walker.nextNode()) comments.push(walker.currentNode)
  comments.forEach((comment) => comment.parentNode?.removeChild(comment))
  return canonical(copy)
}

/** Runs `fn` with `process.env.TZ` set to `zone`, restored after. */
export async function withZone<T>(zone: string, fn: () => T | Promise<T>): Promise<T> {
  const previous = process.env.TZ
  process.env.TZ = zone
  try {
    return await fn()
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
}

/**
 * The Popover API and Web Animations, which happy-dom lacks, for `fn`.
 * `cleanup` runs while the stubs are still there, so tooltips unmount cleanly.
 */
export async function withPopover(fn: () => Promise<void>, cleanup: () => void) {
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>
  proto.showPopover = function () {}
  proto.hidePopover = function () {}
  proto.getAnimations = () => []
  proto.animate = () => ({ finished: Promise.resolve(), cancel() {} })
  try {
    await fn()
  } finally {
    cleanup()
    delete proto.showPopover
    delete proto.hidePopover
    delete proto.getAnimations
    delete proto.animate
  }
}

/**
 * The Popover API and `:focus-visible` (as after a key press), for `fn`:
 * the tooltips run as in a browser driven by the keyboard.
 */
export async function withKeyboardBrowser(fn: () => Promise<void>, cleanup: () => void) {
  const matches = Element.prototype.matches
  Element.prototype.matches = function (this: Element, selector: string) {
    if (selector === ':focus-visible') return this === document.activeElement
    if (selector === ':popover-open') return false
    return matches.call(this, selector)
  } as typeof matches
  try {
    await withPopover(fn, cleanup)
  } finally {
    Element.prototype.matches = matches
  }
}

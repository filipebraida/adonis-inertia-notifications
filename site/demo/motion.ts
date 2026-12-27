const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)'
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Opens room for each row that arrives, and nudges the count of the bell. */
export function animateArrivals(root: HTMLElement): () => void {
  const observer = new MutationObserver((changes) => {
    if (still()) return
    for (const { target, addedNodes } of changes) {
      const element = target instanceof Element ? target : target.parentElement
      element
        ?.closest('[data-inbox-badge]')
        ?.animate(
          [{ transform: 'scale(1)' }, { transform: 'scale(1.4)' }, { transform: 'scale(1)' }],
          {
            id: 'count',
            duration: 420,
            easing: EASE,
          }
        )
      // One row at a time is an arrival; the list drawing itself adds them all.
      const [row] = addedNodes
      if (addedNodes.length !== 1 || !(row instanceof HTMLElement)) continue
      if (!row.matches('[data-inbox-item]') || row !== row.parentElement?.firstElementChild)
        continue
      const height = `${row.offsetHeight}px`
      row.animate(
        [
          { height: '0px', opacity: 0, overflow: 'hidden' },
          { height, opacity: 1, overflow: 'hidden' },
        ],
        { id: 'arrive', duration: 480, easing: EASE }
      )
      row.animate(
        [
          { backgroundColor: 'var(--color-inbox-accent-subtle)' },
          { backgroundColor: 'transparent' },
        ],
        { id: 'arrive', duration: 1600, easing: 'ease-in' }
      )
    }
  })
  observer.observe(root, { childList: true, characterData: true, subtree: true })
  return () => observer.disconnect()
}

import { readonly, ref } from 'vue'

export type Framework = 'react' | 'vue'

const KEY = 'docs-framework'
const framework = ref<Framework>('react')

/** Runs in the head, before the first paint, so the other side never flashes. */
export const FRAMEWORK_SCRIPT = `(() => {
  let choice
  try { choice = localStorage.getItem('${KEY}') } catch {}
  document.documentElement.dataset.framework = choice === 'vue' ? 'vue' : 'react'
})()`

/** The reader's framework, kept in the browser for the whole site. */
export function useFramework() {
  return {
    framework: readonly(framework),
    /** Takes the choice the head script read. Call it once mounted. */
    restore() {
      framework.value = document.documentElement.dataset.framework === 'vue' ? 'vue' : 'react'
    },
    choose(choice: Framework) {
      // The sides differ in height: keep the heading being read where it is.
      const heading = [...document.querySelectorAll('.vp-doc :is(h1, h2, h3, h4)')].find(
        (it) => it.getBoundingClientRect().top > 0
      )
      const before = heading?.getBoundingClientRect().top ?? 0
      framework.value = choice
      document.documentElement.dataset.framework = choice
      if (heading) window.scrollBy(0, heading.getBoundingClientRect().top - before)
      try {
        localStorage.setItem(KEY, choice)
      } catch {
        // Storage is blocked: the choice lasts for this visit.
      }
    },
  }
}

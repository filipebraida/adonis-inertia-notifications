import type { MarkdownRenderer } from 'vitepress'

/** A link that leaves docs/, such as `../examples/vue`, goes to the file on GitHub. */
export function outsideLinks(md: MarkdownRenderer, repo: string): void {
  md.core.ruler.push('outside_links', (state) => {
    for (const block of state.tokens) {
      for (const token of block.children ?? []) {
        const href = token.type === 'link_open' ? token.attrGet('href') : null
        if (href?.startsWith('../')) {
          token.attrSet('href', `https://github.com/${repo}/blob/main/${href.slice(3)}`)
        }
      }
    }
  })
}

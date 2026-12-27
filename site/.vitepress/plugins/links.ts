import type { MarkdownRenderer } from 'vitepress'

/** Where a link of the repository leads on the site. */
function onSite(href: string, repo: string): string {
  if (/^(\.\/|[a-z]+:|[/#])/.test(href)) return href
  // The changelog is written at the root: its links start there, without a `../`.
  const file = href.replace(/^\.\.\//, '')
  if (file === 'CHANGELOG.md') return './changelog.md'
  if (file.startsWith('docs/')) return `./${file.slice('docs/'.length)}`
  return `https://github.com/${repo}/blob/main/${file}`
}

/** A link that leaves docs/, such as `../examples/vue`, goes to the file on GitHub. */
export function outsideLinks(md: MarkdownRenderer, repo: string): void {
  md.core.ruler.push('outside_links', (state) => {
    for (const block of state.tokens) {
      for (const token of block.children ?? []) {
        const href = token.type === 'link_open' ? token.attrGet('href') : null
        if (href) token.attrSet('href', onSite(href, repo))
      }
    }
  })
}

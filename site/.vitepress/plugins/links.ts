import { posix } from 'node:path'

import type { MarkdownRenderer } from 'vitepress'

/**
 * Where a link of a page (its path inside docs/) leads on the site: another
 * page, or the file on GitHub when it is outside docs/.
 */
export function onSite(href: string, page: string, repo: string): string {
  if (/^([a-z]+:|[/#])/.test(href)) return href
  // The changelog is written at the root of the repository: its links start there.
  const folder = page === 'changelog.md' ? '' : posix.dirname(`docs/${page}`)
  const [path, anchor] = href.split('#')
  const file = posix.join(folder, path)
  const inDocs = file === 'CHANGELOG.md' ? 'docs/changelog.md' : file
  if (!inDocs.startsWith('docs/'))
    return `https://github.com/${repo}/blob/main/${href.replace(path, file)}`
  const link = posix.relative(posix.dirname(`docs/${page}`), inDocs)
  return (link.startsWith('.') ? link : `./${link}`) + (anchor ? `#${anchor}` : '')
}

/** The links of the pages, which are written to work on GitHub, on the site. */
export function outsideLinks(md: MarkdownRenderer, repo: string): void {
  md.core.ruler.push('outside_links', (state) => {
    for (const block of state.tokens) {
      for (const token of block.children ?? []) {
        const href = token.type === 'link_open' ? token.attrGet('href') : null
        if (href) token.attrSet('href', onSite(href, state.env.relativePath, repo))
      }
    }
  })
}

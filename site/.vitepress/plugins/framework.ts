import type { MarkdownRenderer } from 'vitepress'

const MARK = /^<!-- (react|vue|\/framework) -->\s*$/
const LABEL: Record<string, string> = { react: '**React**', vue: '**Vue**' }
/** What each mark must follow. */
const AFTER: Record<string, string | null> = { 'react': null, 'vue': 'react', '/framework': 'vue' }

/**
 * Text for one framework, between `<!-- react -->`, `<!-- vue -->` and
 * `<!-- /framework -->`, goes in a block of its own, which the reader's choice
 * shows or hides. The marks are comments, so the page reads well on GitHub too.
 */
export function frameworkBlocks(md: MarkdownRenderer): void {
  md.core.ruler.push('framework_blocks', (state) => {
    const file = state.env.relativePath ?? state.env.path ?? 'markdown'
    const fail = (line: number, message: string): never => {
      throw new Error(`${file}:${line + 1}: ${message}`)
    }
    const wrap = (content: string) => {
      const token = new state.Token('html_block', '', 0)
      token.content = content
      return token
    }

    let open: string | null = null
    let openLine = 0
    const tokens = state.tokens.flatMap((token, index) => {
      const mark = token.type === 'html_block' ? MARK.exec(token.content)?.[1] : undefined
      const line = token.map?.[0] ?? openLine
      if (!mark) {
        if (open && token.type === 'heading_open') {
          fail(line, 'a heading cannot be inside a framework block')
        }
        return [token]
      }

      if (token.level > 0) fail(line, `"${mark}" must be at the top level of the page`)
      if (open !== AFTER[mark]) {
        fail(
          line,
          AFTER[mark] ? `"${mark}" needs "${AFTER[mark]}" before it` : `"${open}" is not closed`
        )
      }
      if (mark === '/framework') {
        open = null
        return [wrap('</div>\n')]
      }

      const [paragraph, inline] = state.tokens.slice(index + 1)
      if (paragraph?.type !== 'paragraph_open' || inline.content !== LABEL[mark]) {
        fail(line, `"${mark}" must start with ${LABEL[mark]}`)
      }
      paragraph.attrJoin('class', 'framework-label')
      const start = `${open ? '</div>\n' : ''}<div data-framework="${mark}">\n`
      open = mark
      openLine = line
      if (state.env.frontmatter) state.env.frontmatter.hasFrameworks = true
      return [wrap(start)]
    })
    if (open) fail(openLine, `"${open}" is not closed`)
    state.tokens = tokens
  })
}

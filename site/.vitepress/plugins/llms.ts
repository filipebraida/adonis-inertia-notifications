import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import type { DefaultTheme, SiteConfig } from 'vitepress'

import { onSite } from './links.ts'

interface Options {
  /** `owner/name` on GitHub, for the links to files that are not pages. */
  repo: string
  /** What an agent should know before it picks a page, in Markdown. */
  notes: string
}

/** Code, blocks and spans, comes first: what looks like a mark or a link there is an example. */
const PARTS = new RegExp(
  [
    /^[ \t]*(?<fence>`{3,})[^\n]*\n[\s\S]*?^[ \t]*\k<fence>`*[ \t]*$/,
    /(?<!`)(?<ticks>`+)(?!`)(?:(?!\n\s*\n)[\s\S])+?(?<!`)\k<ticks>(?!`)/,
    /^[ \t]*(?<mark><!-- (?:mirror: .*|react|vue|\/framework) -->)\n+/,
    /\]\((?<href>[^)\s]+)\)/,
  ]
    .map((part) => part.source)
    .join('|'),
  'gm'
)

/**
 * A page as an agent reads it: both frameworks, no comments of the site, and
 * links that work from anywhere. `alone` is false when the pages share a file,
 * where a link to a heading of the page needs its address too.
 */
export function toMarkdown(source: string, page: string, url: string, repo: string, alone = true) {
  const text = source.replace(/^---\n[\s\S]*?\n---\n/, '').replace(PARTS, (whole, ...rest) => {
    const { mark, href } = rest.at(-1) as Record<string, string | undefined>
    if (mark) return ''
    if (!href) return whole
    if (href.startsWith('#')) return alone ? whole : `](${url}${page}${href})`
    return `](${new URL(onSite(href, page, repo), url + page).href})`
  })
  return text.trim() + '\n'
}

/** Writes `llms.txt`, `llms-full.txt` and a `.md` beside every page, in the order of the menu. */
export async function writeLlms(config: SiteConfig, { repo, notes }: Options): Promise<void> {
  const url = config.sitemap!.hostname
  const groups = config.site.themeConfig.sidebar as DefaultTheme.SidebarItem[]
  const index = [`# ${config.site.title}`, `> ${config.site.description}`, notes.trim()]
  index.push(`Every page in one file: ${url}llms-full.txt`)
  const full: string[] = []

  for (const group of groups) {
    const lines: string[] = []
    for (const { link } of group.items!) {
      const page = `${link!.slice(1)}.md`
      const file = join(config.srcDir, page)
      let source = await readFile(file, 'utf8')
      const field = (name: string) =>
        new RegExp(`^${name}: "?(.+?)"?$`, 'm').exec(source.split('\n---\n')[0])?.[1]
      const [title, description] = [field('title'), field('description')]
      if (!title || !description) throw new Error(`${page} needs a title and a description`)

      const include = /<!--@include: (.+?)-->/.exec(source)
      if (include) {
        const included = await readFile(join(dirname(file), include[1]), 'utf8')
        source = source.replace(include[0], () => included)
      }

      await mkdir(dirname(join(config.outDir, page)), { recursive: true })
      await writeFile(join(config.outDir, page), toMarkdown(source, page, url, repo))
      full.push(`Source: ${url}${page}\n\n${toMarkdown(source, page, url, repo, false)}`)
      lines.push(`- [${title}](${url}${page}): ${description}`)
    }
    index.push(`## ${group.text}`, lines.join('\n'))
  }

  await writeFile(join(config.outDir, 'llms.txt'), index.join('\n\n') + '\n')
  await writeFile(
    join(config.outDir, 'llms-full.txt'),
    `# ${config.site.title}\n\n${full.join('\n---\n\n')}`
  )
}

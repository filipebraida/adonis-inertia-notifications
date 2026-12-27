import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createMarkdownRenderer } from 'vitepress'

import { frameworkBlocks } from '../.vitepress/plugins/framework.ts'

const md = await createMarkdownRenderer('.', { config: frameworkBlocks })
const render = async (lines: string[], env: Record<string, unknown> = {}) =>
  md.render(lines.join('\n'), { path: '/docs/page.md', relativePath: 'page.md', ...env })

const PAIR = [
  'Before.',
  '',
  '<!-- react -->',
  '',
  '**React**',
  '',
  'For React.',
  '',
  '<!-- vue -->',
  '',
  '**Vue**',
  '',
  '- For Vue.',
  '',
  '<!-- /framework -->',
  '',
  'After.',
]

test('each side goes in its own block, and shared text in neither', async () => {
  const html = await render(PAIR)
  const [, react] = /<div data-framework="react">([\s\S]*?)<\/div>/.exec(html)!
  const [, vue] = /<div data-framework="vue">([\s\S]*?)<\/div>/.exec(html)!
  assert.match(
    react,
    /<p class="framework-label"><strong>React<\/strong><\/p>\s*<p>For React\.<\/p>/
  )
  assert.match(vue, /<p class="framework-label"><strong>Vue<\/strong><\/p>[\s\S]*For Vue\./)
  assert.doesNotMatch(react + vue, /Before|After/)
  assert.match(html, /<p>After\.<\/p>/)
  assert.doesNotMatch(html, /<!--/)
})

test('a page says whether it has a pair', () => {
  const frontmatter = (lines: string[]) => {
    const env = { path: '/docs/page.md', relativePath: 'page.md', frontmatter: {} }
    md.render(lines.join('\n'), env)
    return env.frontmatter
  }
  assert.deepEqual(frontmatter(PAIR), { hasFrameworks: true })
  assert.deepEqual(frontmatter(['Text.']), {})
})

const without = (...lines: string[]) => PAIR.filter((line) => !lines.includes(line))

for (const [name, lines, error] of [
  ['no end', without('<!-- /framework -->'), /page\.md:9: "vue" is not closed/],
  ['no React side', without('<!-- react -->'), /page\.md:8: "vue" needs "react" before it/],
  ['no Vue side', without('<!-- vue -->'), /page\.md:14: "\/framework" needs "vue" before it/],
  ['no label', without('**Vue**'), /page\.md:9: "vue" must start with \*\*Vue\*\*/],
  ['a second React side', [...PAIR.slice(0, 7), '', ...PAIR.slice(2)], /page\.md:9: /],
  ['a heading inside', PAIR.with(6, '## For React'), /page\.md:7: a heading/],
  ['marks in a list', PAIR.map((line) => (line ? `- ${line}` : line)), /page\.md:3: .*top level/],
] as const) {
  test(`the build fails on a pair with ${name}`, async () => {
    await assert.rejects(render([...lines]), error)
  })
}

test('other comments are left alone', async () => {
  await render(['<!-- mirror: tests/types/readme/x.ts -->', '', 'Text.'])
})

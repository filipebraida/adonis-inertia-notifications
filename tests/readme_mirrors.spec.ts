import { readdir, readFile } from 'node:fs/promises'

import { test } from '@japa/runner'

import { BASE_URL } from './helpers.js'

/**
 * The README's examples compile (`pnpm typecheck`) through their mirrors in
 * tests/types/readme. Each mirrored block is tagged in the README with
 * `<!-- mirror: tests/types/readme/<file> -->`, and the mirror holds the
 * same code between `// #region readme` and `// #endregion`. Runs of
 * whitespace count as one space (a block nested in a list, or a method
 * inside a class, is indented differently); every other character must
 * match, a space inside a string included, so a README example cannot
 * drift from the code that compiles.
 *
 * A ```vue block mirrors a single-file component of the Vue example app
 * (`<!-- mirror: examples/vue/<file>.vue -->`), between
 * `<!-- #region readme -->` and `<!-- #endregion -->`: the example's
 * `npm run typecheck` (vue-tsc) compiles it, not this package's.
 */

const MIRRORS = 'tests/types/readme/'

const squash = (code: string) => code.replace(/\s+/g, ' ').trim()

async function readmeBlocks() {
  return taggedBlocks(await readFile(new URL('README.md', BASE_URL), 'utf8'))
}

function taggedBlocks(readme: string) {
  const blocks = new Map<string, string>()
  const tag = /<!-- mirror: (\S+) -->\n\n( *)```(?:tsx?|vue)\n([\s\S]*?)\n\2```/g
  for (const match of readme.matchAll(tag)) blocks.set(match[1], match[3])
  // A tag whose block was not found (no blank line, another fence) is a
  // mistake, not a block to skip.
  const tags = [...readme.matchAll(/<!-- mirror: (\S+) -->/g)].map((m) => m[1])
  return { blocks, tags }
}

function region(source: string, file: string): string {
  // A single-file component marks its region with HTML comments, which are
  // allowed at its top level, around the script and the template.
  const [open, close] = file.endsWith('.vue')
    ? ['<!-- #region readme -->', '<!-- #endregion -->']
    : ['// #region readme', '// #endregion']
  const start = source.indexOf(open)
  const end = source.indexOf(close)
  if (start === -1 || end < start) throw new Error(`${file} has no "${open}" region`)
  return source.slice(start + open.length, end)
}

test.group('README mirrors: how blocks and regions are read', () => {
  const vueBlock = [
    '<!-- mirror: examples/vue/inertia/pages/home.vue -->',
    '',
    '```vue',
    '<template><p>Hi</p></template>',
    '```',
  ].join('\n')

  test('a tagged ```vue block is taken', async ({ assert }) => {
    const { blocks, tags } = taggedBlocks(vueBlock)
    assert.deepEqual(tags, ['examples/vue/inertia/pages/home.vue'])
    assert.equal(
      blocks.get('examples/vue/inertia/pages/home.vue'),
      '<template><p>Hi</p></template>'
    )
  })

  test('a .vue mirror without an HTML comment region fails', async ({ assert }) => {
    // A `// #region` is not a region in a .vue file: its template would read it as text.
    const source = '// #region readme\n<template><p>Hi</p></template>\n// #endregion\n'
    assert.throws(() => region(source, 'x.vue'), 'x.vue has no "<!-- #region readme -->" region')
  })

  test('a .vue mirror with the same code in its region passes', async ({ assert }) => {
    const source = [
      '<!-- #region readme -->',
      '<template>',
      '  <p>Hi</p>',
      '</template>',
      '<!-- #endregion -->',
      '<style></style>',
    ].join('\n')
    assert.equal(squash(region(source, 'x.vue')), '<template> <p>Hi</p> </template>')
  })
})

test.group('README mirrors', () => {
  test('every tagged README block equals its mirror, whitespace aside', async ({ assert }) => {
    const { blocks, tags } = await readmeBlocks()
    // Fails if a tag loses its block, or if the tagged blocks are dropped.
    assert.deepEqual([...blocks.keys()].sort(), [...tags].sort())
    assert.isAtLeast(blocks.size, 12)
    for (const [file, block] of blocks) {
      const source = await readFile(new URL(file, BASE_URL), 'utf8')
      // Fails when the README example and the code that compiles differ.
      assert.equal(
        squash(region(source, file)),
        squash(block),
        `${file} differs from its README block`
      )
    }
  })

  test('every mirror file is tagged in the README', async ({ assert }) => {
    const { tags } = await readmeBlocks()
    const names = await readdir(new URL(MIRRORS, BASE_URL))
    const files = names.map((name) => MIRRORS + name)
    // Fails if a mirror is left behind after its README block was removed.
    // (The Vue example's files are tagged too; they hold other code as well.)
    assert.deepEqual(files.sort(), tags.filter((tag) => tag.startsWith(MIRRORS)).sort())
  })
})

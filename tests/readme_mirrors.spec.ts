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
 */

const MIRRORS = 'tests/types/readme/'

const squash = (code: string) => code.replace(/\s+/g, ' ').trim()

async function taggedBlocks() {
  const readme = await readFile(new URL('README.md', BASE_URL), 'utf8')
  const blocks = new Map<string, string>()
  const tag = /<!-- mirror: (\S+) -->\n\n( *)```tsx?\n([\s\S]*?)\n\2```/g
  for (const match of readme.matchAll(tag)) blocks.set(match[1], match[3])
  // A tag whose block was not found (no blank line, another fence) is a
  // mistake, not a block to skip.
  const tags = [...readme.matchAll(/<!-- mirror: (\S+) -->/g)].map((m) => m[1])
  return { blocks, tags }
}

function region(source: string, file: string): string {
  const start = source.indexOf('// #region readme')
  const end = source.indexOf('// #endregion')
  if (start === -1 || end < start) throw new Error(`${file} has no "// #region readme" region`)
  return source.slice(start + '// #region readme'.length, end)
}

test.group('README mirrors', () => {
  test('every tagged README block equals its mirror, whitespace aside', async ({ assert }) => {
    const { blocks, tags } = await taggedBlocks()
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
    const { tags } = await taggedBlocks()
    const names = await readdir(new URL(MIRRORS, BASE_URL))
    const files = names.map((name) => MIRRORS + name)
    // Fails if a mirror is left behind after its README block was removed.
    assert.deepEqual(files.sort(), [...tags].sort())
  })
})

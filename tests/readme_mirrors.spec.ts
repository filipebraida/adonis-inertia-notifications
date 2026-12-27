import { readdir, readFile } from 'node:fs/promises'

import { test } from '@japa/runner'

import { BASE_URL } from './helpers.js'

/**
 * The examples of the README and of the pages in docs/ compile (`pnpm typecheck`) through their mirrors in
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

/** The documentation: the README, the changelog, the skill and the pages of docs/. */
async function documentation() {
  const names = await readdir(new URL('docs/', BASE_URL), { recursive: true })
  const pages = names
    .map((name) => 'docs/' + name.replaceAll('\\', '/'))
    .filter((name) => name.endsWith('.md') && !name.startsWith('docs/superpowers/'))
  const texts = new Map<string, string>()
  const skill = 'skills/adonis-inertia-notifications/SKILL.md'
  for (const file of ['README.md', 'CHANGELOG.md', skill, ...pages.sort()]) {
    texts.set(file, await readFile(new URL(file, BASE_URL), 'utf8'))
  }
  return texts
}

async function readmeBlocks() {
  const texts = await documentation()
  // One mirror tagged on two pages would be read once: the count of tags
  // against the count of blocks below catches it.
  return taggedBlocks([...texts.values()].join('\n\n'))
}

/** GitHub's anchor of a heading. */
function slug(heading: string) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-')
}

/** The text outside fenced blocks (a fence closes with one at least as long). */
function prose(text: string) {
  const kept: string[] = []
  let fence: string | null = null
  for (const line of text.split('\n')) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence === null) {
      if (mark) fence = mark
      else kept.push(line)
    } else if (
      mark &&
      mark[0] === fence[0] &&
      mark.length >= fence.length &&
      /^\s*[`~]+\s*$/.test(line)
    ) {
      fence = null
    }
  }
  // An unclosed fence would swallow the rest of the page, here and on GitHub.
  if (fence !== null) throw new Error('a code fence is not closed')
  return kept.join('\n')
}

function withoutCode(text: string) {
  return prose(text).replace(/`[^`\n]*`/g, '')
}

function anchors(text: string) {
  const seen = new Map<string, number>()
  const found = new Set<string>()
  for (const match of prose(text).matchAll(/^#{1,6} +(.+)$/gm)) {
    const base = slug(match[1])
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    found.add(count === 0 ? base : `${base}-${count}`)
  }
  return found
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

test.group('Documentation links', () => {
  test('slug() follows GitHub', ({ assert }) => {
    assert.equal(slug('`<Toaster>` and `toast`'), 'toaster-and-toast')
    assert.equal(
      slug('Replacing and sending once (`key` and `once`)'),
      'replacing-and-sending-once-key-and-once'
    )
    assert.equal(slug('1. Add the channel'), '1-add-the-channel')
  })

  test('every relative link of the README, the changelog and docs/ reaches a file and a heading', async ({
    assert,
  }) => {
    const texts = await documentation()
    const broken: string[] = []
    for (const [file, text] of texts) {
      for (const match of withoutCode(text).matchAll(/\]\(([^)\s]+)\)/g)) {
        const link = match[1]
        if (/^[a-z][a-z0-9+.-]*:/i.test(link)) continue
        const [path, anchor] = link.split('#')
        const target =
          path === '' ? file : new URL(path, new URL(file, 'file:///')).pathname.slice(1)
        let targetText = texts.get(target)
        if (targetText === undefined) {
          // A file outside the documentation (an example, NOTICE.md): it must exist.
          const exists = await readFile(new URL(target, BASE_URL), 'utf8').then(
            () => true,
            () =>
              readdir(new URL(target, BASE_URL)).then(
                () => true,
                () => false
              )
          )
          if (!exists) broken.push(`${file}: ${link} (no such file)`)
          continue
        }
        if (anchor && !anchors(targetText).has(anchor)) {
          broken.push(`${file}: ${link} (no such heading)`)
        }
      }
    }
    // Fails when a page links a heading that was renamed or moved.
    assert.deepEqual(broken, [])
  })
})

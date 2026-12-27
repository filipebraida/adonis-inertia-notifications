import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { test } from '@japa/runner'

import { BASE_URL } from './helpers.js'

const SKILL = 'skills/adonis-inertia-notifications/SKILL.md'

/** The files `npm publish` would send, as npm itself lists them. */
async function packed() {
  const { stdout } = await promisify(execFile)(
    'npm',
    ['pack', '--dry-run', '--json', '--ignore-scripts'],
    {
      cwd: fileURLToPath(BASE_URL),
      maxBuffer: 32 * 1024 * 1024,
      shell: process.platform === 'win32',
    }
  )
  const [{ files }] = JSON.parse(stdout.slice(stdout.indexOf('['))) as [
    { files: Array<{ path: string }> },
  ]
  return files.map((file) => file.path)
}

test.group('The npm package', (group) => {
  group.each.timeout(60_000)

  test('it ships the skill and the pages the skill names, and nothing else of docs/', async ({
    assert,
  }) => {
    const files = await packed()
    const docs = files.filter((path) => path.startsWith('docs/'))
    assert.include(files, SKILL)
    assert.include(files, 'CHANGELOG.md')
    assert.include(docs, 'docs/start/getting-started.md')
    assert.isAtLeast(docs.length, 48)
    // The working notes, the images and the site's own two pages stay out.
    assert.deepEqual(
      docs.filter((path) => !/^docs\/[a-z]+\/[a-z-]+\.md$/.test(path) || /superpowers/.test(path)),
      []
    )
    assert.isEmpty(files.filter((path) => path.startsWith('site/')))

    const skill = await readFile(new URL(SKILL, BASE_URL), 'utf8')
    const named = [...skill.matchAll(/\]\(\.\.\/\.\.\/(docs\/[^)#]+)/g)].map((match) => match[1])
    assert.isAtLeast(named.length, 20)
    assert.isEmpty(named.filter((path) => !files.includes(path)))
  })

  test('the skill has the name and the description agents pick it by', async ({ assert }) => {
    const skill = await readFile(new URL(SKILL, BASE_URL), 'utf8')
    const [, name, description] = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(skill)!
    assert.equal(name, 'adonis-inertia-notifications')
    assert.isAtMost(description.length, 1024)
  })
})

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { onSite } from '../.vitepress/plugins/links.ts'
import { slug } from '../.vitepress/plugins/slug.ts'

const BASE = '/adonis-inertia-notifications/'
const DIST = fileURLToPath(new URL('../.vitepress/dist/', import.meta.url))
const DOCS = fileURLToPath(new URL('../../docs/', import.meta.url))
const REPO = 'https://github.com/filipebraida/adonis-inertia-notifications'

const files = async () =>
  (await readdir(DIST, { recursive: true })).map((name) => name.replaceAll('\\', '/'))
const page = (name: string) => readFile(DIST + name, 'utf8')
const pages = async () => (await files()).filter((name) => name.endsWith('.html'))
const ids = (html: string) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))

test('every page of docs/ is on the site, and the working notes are not', async () => {
  const docs = (await readdir(DOCS, { recursive: true }))
    .map((name) => name.replaceAll('\\', '/'))
    .filter((name) => name.endsWith('.md') && !name.startsWith('superpowers/'))
  assert.ok(docs.length >= 49)
  for (const name of docs) assert.ok(existsSync(DIST + name.replace(/\.md$/, '.html')), name)
  assert.deepEqual(
    (await files()).filter((name) => name.includes('superpowers')),
    []
  )
  for (const name of await pages()) assert.ok(!(await page(name)).includes('superpowers'), name)
})

test('every internal link reaches a page and a heading', async () => {
  const broken: string[] = []
  let checked = 0
  for (const name of await pages()) {
    if (name === '404.html') continue
    const html = await page(name)
    for (const [, href] of html.matchAll(/<a\s[^>]*?href="([^"]+)"/g)) {
      const url = new URL(href, `https://docs.test${BASE}${name.replace(/(index)?\.html$/, '')}`)
      if (url.origin !== 'https://docs.test') continue
      checked++
      const anchor = url.hash.slice(1)
      const path = url.pathname.replace(BASE, '') || 'index'
      const target = /\.(md|txt)$/.test(path) ? path : `${path}.html`
      if (!existsSync(DIST + target)) broken.push(`${name}: ${href} (no page)`)
      else if (anchor && !ids(await page(target)).has(decodeURIComponent(anchor)))
        broken.push(`${name}: ${href} (no heading)`)
    }
  }
  assert.ok(checked > 200)
  assert.deepEqual(broken, [])
})

test('a link is read from the folder of its page', () => {
  const from = (page: string, href: string) => onSite(href, page, 'me/lib')
  const github = 'https://github.com/me/lib/blob/main/'
  assert.equal(from('sending/messages.md', '../../examples/vue'), github + 'examples/vue')
  assert.equal(from('sending/messages.md', '../interface/bell.md#x'), '../interface/bell.md#x')
  assert.equal(from('sending/messages.md', './toasts.md'), './toasts.md')
  assert.equal(from('sending/messages.md', '../../CHANGELOG.md'), '../changelog.md')
  assert.equal(from('changelog.md', 'docs/sending/messages.md'), './sending/messages.md')
  assert.equal(from('changelog.md', 'README.md'), github + 'README.md')
  for (const href of ['#x', '/x', 'https://a.test/b', 'mailto:a@b.test'])
    assert.equal(from('sending/messages.md', href), href)
})

test('a link to a file outside docs/ goes to GitHub', async () => {
  assert.ok(
    (await page('start/getting-started.html')).includes(`href="${REPO}/blob/main/examples/vue"`)
  )
})

test("headings have GitHub's anchors", async () => {
  assert.equal(slug('1. Add the channel'), '1-add-the-channel')
  assert.equal(slug('`<Toaster>` and `toast`'), 'toaster-and-toast')
  assert.ok(
    ids(await page('interface/components.html')).has('react-props-and-vue-slots-and-events')
  )
})

test('nothing loads from another domain', async () => {
  const outside: string[] = []
  for (const name of await files()) {
    if (name.endsWith('.html')) {
      for (const [tag] of (await page(name)).matchAll(/<(?:link|script|img|iframe)\s[^>]*>/g))
        if (
          /\s(?:src|href)="(?:https?:)?\/\//.test(tag) &&
          !/rel="(canonical|alternate)"/.test(tag)
        )
          outside.push(`${name}: ${tag}`)
    }
    if (name.endsWith('.css'))
      for (const [url] of (await page(name)).matchAll(/url\(["']?(?:https?:)?\/\/[^)]*\)/g))
        outside.push(`${name}: ${url}`)
  }
  assert.deepEqual(outside, [])
})

test('the site has one copy of Vue', async () => {
  const copies: string[] = []
  for (const name of await files())
    if (name.endsWith('.js') && (await page(name)).includes('__VUE_SSR_SETTERS__'))
      copies.push(name)
  assert.equal(copies.length, 1, copies.join(', '))
})

test('the title of the home names the package', async () => {
  assert.match(await page('index.html'), /<title>adonis-inertia-notifications \| [^<]+<\/title>/)
})

test('the changelog is a page of the site', async () => {
  const html = await page('changelog.html')
  const versions = [...html.matchAll(/<h2 id="(\d+)"/g)].map((m) => m[1])
  assert.ok(versions.length >= 16 && versions.includes('0110'))
  assert.match(html, /href="\.\/interface\/error-toasts#show-a-failure-in-the-form-instead"/)
  assert.ok(html.includes(`href="${REPO}/blob/main/README.md"`))
  assert.match(await page('operate/upgrading.html'), /href="(\.\/)?\.\.\/changelog"/)
  for (const name of await pages())
    assert.ok(!(await page(name)).includes('blob/main/CHANGELOG.md'), name)
})

const EDITED = ['start', 'sending', 'interface', 'people', 'delivery', 'operate', 'reference']

test('each page opens with what it is, and has a description', async () => {
  const wrong: string[] = []
  for (const group of EDITED) {
    for (const name of await readdir(DOCS + group)) {
      const text = await readFile(`${DOCS}${group}/${name}`, 'utf8')
      const description = /^---\n(?:.*\n)*?description: (.+)\n(?:.*\n)*?---/.exec(text)?.[1] ?? ''
      const body = text.replace(/^---\n[\s\S]*?\n---\n/, '').replace(/^ *```[\s\S]*?^ *```$/gm, '')
      const at = `${group}/${name}`
      if (description.length < 30 || description.length > 160)
        wrong.push(`${at}: a description of ${description.length} characters`)
      if (body.match(/^# /gm)?.length !== 1) wrong.push(`${at}: not one title`)
      if (!/^\s*# .+\n\n[^#<|\s-]/.test(body)) wrong.push(`${at}: no opening text`)
      if (/^#+ Details and limits$/m.test(body)) wrong.push(`${at}: a "Details and limits"`)
      if (group !== 'reference' && text.split(/\s+/).length > 3100) wrong.push(`${at}: too long`)
    }
  }
  assert.deepEqual(wrong, [])
})

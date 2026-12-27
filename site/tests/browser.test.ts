import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright'

import { serve } from './serve.ts'

const DIST = fileURLToPath(new URL('../.vitepress/dist/', import.meta.url))

let site: Awaited<ReturnType<typeof serve>>
let browser: Browser

before(async () => {
  site = await serve(DIST)
  browser = await chromium.launch()
})
after(async () => {
  await browser?.close()
  site?.close()
})

/** Opens a page in a fresh profile; the test fails on any error it logs. */
async function open(
  path: string,
  options: BrowserContextOptions = {},
  prepare?: (page: Page) => Promise<unknown>
) {
  const context = await browser.newContext(options)
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (entry) => {
    if (entry.type() === 'error' || entry.type() === 'warning') errors.push(entry.text())
  })
  await prepare?.(page)
  await page.goto(site.url + path, { waitUntil: 'networkidle' })
  return {
    page,
    async done(known?: RegExp) {
      await context.close()
      assert.deepEqual(
        errors.filter((error) => !known?.test(error)),
        []
      )
    },
  }
}

const sides = async (page: Page) => ({
  react: await page.locator('.vp-doc [data-framework=react]').first().isVisible(),
  vue: await page.locator('.vp-doc [data-framework=vue]').first().isVisible(),
})
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test('React shows until the reader chooses Vue, for the whole site', async () => {
  const { page, done } = await open('realtime')
  assert.deepEqual(await sides(page), { react: true, vue: false })
  assert.equal(await page.locator('.framework-label').first().isVisible(), false)
  assert.equal(await button(page, 'React').getAttribute('aria-pressed'), 'true')

  await button(page, 'Vue').click()
  assert.deepEqual(await sides(page), { react: false, vue: true })
  assert.equal(await button(page, 'Vue').getAttribute('aria-pressed'), 'true')

  await page.reload({ waitUntil: 'networkidle' })
  assert.deepEqual(await sides(page), { react: false, vue: true })
  assert.equal(await button(page, 'Vue').getAttribute('aria-pressed'), 'true')

  await page.goto(site.url + 'components', { waitUntil: 'networkidle' })
  assert.deepEqual(await sides(page), { react: false, vue: true })
  await done()
})

test('a page without a pair has no switch', async () => {
  const { page, done } = await open('production')
  assert.equal(await button(page, 'Vue').count(), 0)
  await done()
})

test('without JavaScript both sides show, each with its name', async () => {
  const { page, done } = await open('realtime', { javaScriptEnabled: false })
  assert.deepEqual(await sides(page), { react: true, vue: true })
  assert.equal(await page.locator('.framework-label').first().isVisible(), true)
  await done()
})

test('the switch works for the visit when storage is blocked', async () => {
  const { page, done } = await open('realtime', {}, (it) =>
    it.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('blocked', 'SecurityError')
        },
      })
    })
  )
  assert.deepEqual(await sides(page), { react: true, vue: false })
  await button(page, 'Vue').click()
  assert.deepEqual(await sides(page), { react: false, vue: true })
  // VitePress reads the storage for its own dark mode, and logs that it cannot.
  await done(/blocked/)
})

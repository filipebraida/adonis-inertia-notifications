import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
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

const PAGES = (await readdir(DIST))
  .filter((name) => name.endsWith('.html') && name !== '404.html')
  .map((name) => name.replace(/(index)?\.html$/, ''))
const LOOK = {
  light: { page: '#ffffff', text: '#3f4a44', heading: '#18201b', link: '#1e4e25', code: '#eef2ef' },
  dark: { page: '#111613', text: '#c3ccc6', heading: '#eef2ef', link: '#93cda0', code: '#1b241f' },
}

/** Every text on screen whose contrast with what is behind it is below 4.5:1. */
const faintText = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const paint = (colors: string[]) => {
      canvas.clearRect(0, 0, 1, 1)
      for (const color of colors) {
        canvas.fillStyle = color
        canvas.fillRect(0, 0, 1, 1)
      }
      return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3)
    }
    const luminance = (rgb: number[]) => {
      const [r, g, b] = rgb.map((value) => {
        const part = value / 255
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const faint = new Set<string>()
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (texts.nextNode()) {
      const element = texts.currentNode.parentElement!
      if (!texts.currentNode.nodeValue!.trim()) continue
      if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      const behind: string[] = []
      for (let at: Element | null = element; at; at = at.parentElement)
        behind.unshift(getComputedStyle(at).backgroundColor)
      const { color } = getComputedStyle(element)
      const [low, high] = [luminance(paint(behind)), luminance(paint([...behind, color]))].sort(
        (a, b) => a - b
      )
      const ratio = (high + 0.05) / (low + 0.05)
      if (ratio < 4.5)
        faint.add(
          `${ratio.toFixed(2)} ${color} ${element.className}: ${element.textContent!.trim().slice(0, 40)}`
        )
    }
    return [...faint]
  })

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the ${colorScheme} look has its colours and font, and text is easy to read`, async () => {
    const { page, done } = await open('getting-started', { colorScheme })
    const style = (selector: string, property: string) =>
      page
        .locator(selector)
        .first()
        .evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property)
    const rgb = (hex: string) =>
      `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(', ')})`
    const look = LOOK[colorScheme]
    assert.equal(await style('body', 'background-color'), rgb(look.page))
    assert.equal(await style('.vp-doc p', 'color'), rgb(look.text))
    assert.equal(await style('.vp-doc h1', 'color'), rgb(look.heading))
    assert.equal(await style('.vp-doc p a', 'color'), rgb(look.link))
    assert.equal(await style('.vp-doc div[class*=language-]', 'background-color'), rgb(look.code))
    assert.match(await style('.vp-doc p', 'font-family'), /^"Public Sans Variable"/)
    assert.match(await style('.vp-doc pre code', 'font-family'), /^"JetBrains Mono Variable"/)
    assert.ok(await page.evaluate(() => document.fonts.check('16px "Public Sans Variable"')))
    assert.deepEqual(await faintText(page), [])
    for (const path of ['components', 'reference', '']) {
      await page.goto(site.url + path, { waitUntil: 'networkidle' })
      assert.deepEqual(await faintText(page), [], path)
    }
    await done()
  })
}

test('no page scrolls sideways on a phone', async () => {
  const { page, done } = await open('', { viewport: { width: 390, height: 844 } })
  const wide: string[] = []
  for (const path of PAGES) {
    await page.goto(site.url + path, { waitUntil: 'load' })
    const extra = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
    if (extra > 0) wide.push(`${path}: ${extra}px`)
  }
  assert.deepEqual(wide, [])
  await done()
})

test('on a phone, the menus open with the keyboard', async () => {
  const { page, done } = await open('realtime', { viewport: { width: 390, height: 844 } })
  await page.getByRole('button', { name: 'mobile navigation' }).focus()
  await page.keyboard.press('Enter')
  await page.locator('#VPNavScreen').getByRole('link', { name: 'Reference' }).waitFor()
  await page.keyboard.press('Enter')
  await page.locator('#VPNavScreen').waitFor({ state: 'detached' })

  await button(page, 'Menu').focus()
  await page.keyboard.press('Enter')
  const sidebar = page.locator('#VPSidebarNav')
  await sidebar.getByRole('link', { name: 'Realtime' }).waitFor()
  assert.equal(await sidebar.evaluate((nav) => nav.parentElement!.classList.contains('open')), true)
  await done()
})

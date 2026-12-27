import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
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

/** Opens a page in a fresh profile; the test fails on any error it logs, or request it should not make. */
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
  // Only the site's own files: no other domain, and no server behind the demo.
  page.on('request', (request) => {
    const url = request.url()
    if (!url.startsWith(site.url) || url.includes('/_notifications'))
      errors.push(`asked for ${url}`)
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
  const { page, done } = await open('delivery/realtime')
  assert.deepEqual(await sides(page), { react: true, vue: false })
  assert.equal(await page.locator('.framework-label').first().isVisible(), false)
  assert.equal(await button(page, 'React').getAttribute('aria-pressed'), 'true')

  await button(page, 'Vue').click()
  assert.deepEqual(await sides(page), { react: false, vue: true })
  assert.equal(await button(page, 'Vue').getAttribute('aria-pressed'), 'true')

  await page.reload({ waitUntil: 'networkidle' })
  assert.deepEqual(await sides(page), { react: false, vue: true })
  assert.equal(await button(page, 'Vue').getAttribute('aria-pressed'), 'true')

  await page.goto(site.url + 'interface/bell', { waitUntil: 'networkidle' })
  assert.deepEqual(await sides(page), { react: false, vue: true })
  await done()
})

test('a page without a pair has no switch', async () => {
  const { page, done } = await open('operate/production')
  assert.equal(await button(page, 'Vue').count(), 0)
  await done()
})

test('without JavaScript both sides show, each with its name', async () => {
  const { page, done } = await open('delivery/realtime', { javaScriptEnabled: false })
  assert.deepEqual(await sides(page), { react: true, vue: true })
  assert.equal(await page.locator('.framework-label').first().isVisible(), true)
  await done()
})

test('the switch works for the visit when storage is blocked', async () => {
  const { page, done } = await open('delivery/realtime', {}, (it) =>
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

const PAGES = (await readdir(DIST, { recursive: true }))
  .map((name) => name.replaceAll('\\', '/'))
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
    const { page, done } = await open('start/getting-started', { colorScheme })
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
    for (const path of ['interface/bell', 'reference/configuration', 'changelog', '']) {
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
  const { page, done } = await open('delivery/realtime', { viewport: { width: 390, height: 844 } })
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

const LIVE = '[data-demo=live]'
const badge = (page: Page) => page.locator(`${LIVE} [data-inbox-badge]`)

test('"Run it" shows the toast, and the item on top of the list', async () => {
  const { page, done } = await open('')
  await page.locator(`${LIVE} [data-inbox-item]`).nth(1).waitFor()
  assert.equal(await badge(page).innerText(), '1')

  await button(page, 'Run it').click()
  await page.locator('[data-toast-id]', { hasText: 'Invoice 1042 was paid' }).waitFor()
  await page.locator(`${LIVE} [data-inbox-item]`).nth(2).waitFor()
  assert.equal(await badge(page).innerText(), '2')
  const items = page.locator(`${LIVE} [data-inbox-title]`)
  assert.equal(await items.first().innerText(), 'Invoice 1042 was paid')

  const readAll = page.locator(`${LIVE} [data-inbox-read-all]`)
  assert.equal(await readAll.evaluate((it) => getComputedStyle(it).padding), '4px 6px')
  await readAll.click()
  await page
    .locator(`${LIVE} [data-inbox-item] [data-read=false]`)
    .first()
    .waitFor({ state: 'detached' })
  await badge(page).waitFor({ state: 'detached' })
  await done()
})

test('the tabs of the demo leave the address alone', async () => {
  const { page, done } = await open('')
  const address = page.url()
  await page.locator(`${LIVE} [data-inbox-tab=unread]`).click()
  await page.locator(`${LIVE} [data-inbox-tab=unread][aria-current=page]`).waitFor()
  assert.equal(await page.locator(`${LIVE} [data-inbox-item]`).count(), 1)
  assert.equal(page.url(), address)

  await page.locator(`${LIVE} [data-inbox-bell]`).click()
  const panel = page.getByRole('dialog')
  await panel.getByText('Backup finished').waitFor()
  assert.equal(page.url(), address)
  await done()
})

test('the demo works again after leaving the home and coming back', async () => {
  const { page, done } = await open('')
  await page.locator(LIVE).waitFor()
  await page.getByRole('link', { name: 'Get started' }).click()
  await page.getByRole('heading', { level: 1, name: 'Getting started' }).waitFor()
  assert.equal(await page.locator(LIVE).count(), 0)
  await page.locator('.VPNavBarTitle a').click()
  await page.locator(`${LIVE} [data-inbox-item]`).nth(1).waitFor()
  await button(page, 'Run it').click()
  await page.locator(`${LIVE} [data-inbox-item]`).nth(2).waitFor()
  await done()
})

test('the dark theme chosen on a light system reaches the bell and the toast', async () => {
  const { page, done } = await open('', { colorScheme: 'light' })
  await page.locator('.VPNavBarAppearance button').click()
  await button(page, 'Run it').click()
  await page.locator('[data-toast-id]').waitFor()
  const surface = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((it) => {
        const own = (at: Element) => getComputedStyle(at).backgroundColor
        const found = [it, ...it.querySelectorAll('*')].find((at) => own(at) !== 'rgba(0, 0, 0, 0)')
        return own(found!)
      })
  assert.equal(await surface(LIVE), 'rgb(24, 32, 27)')
  assert.equal(await surface('[data-toast-id]'), 'rgb(24, 32, 27)')
  assert.deepEqual(await faintText(page), [])
  await done()
})

for (const width of [1280, 390]) {
  test(`at ${width}px the page shows a still demo first, and does not jump`, async () => {
    const viewport = { width, height: 900 }
    const still = await open('', { viewport, javaScriptEnabled: false })
    const demo = still.page.locator('[data-demo=still]')
    assert.equal(await demo.getByText('Lena assigned you a task').isVisible(), true)
    const before = await demo.evaluate((it) => it.getBoundingClientRect().height)
    await still.done()

    const live = await open('', { viewport })
    await live.page.locator(`${LIVE} [data-inbox-item]`).nth(1).waitFor()
    const after = await live.page.locator(LIVE).evaluate((it) => it.getBoundingClientRect().height)
    assert.ok(Math.abs(after - before) <= 8, `${before}px, then ${after}px`)
    await live.done()
  })
}

test('a click on "Run it" before the demo loads is kept', async () => {
  const { page, done } = await open('', {}, (it) =>
    it.route('**/Live*.js', async (route) => {
      await new Promise((ready) => setTimeout(ready, 1500))
      await route.continue()
    })
  )
  // `open` waits for the demo: load again, and click at once.
  await page.reload({ waitUntil: 'load' })
  await page.waitForTimeout(300)
  await button(page, 'Run it').click()
  assert.equal(await page.locator(LIVE).count(), 0)
  await page.locator(`${LIVE} [data-inbox-item]`).nth(2).waitFor()
  await done()
})

for (const width of [390, 1000, 1280]) {
  test(`at ${width}px the switch stays in reach down the page, and keeps the place`, async () => {
    const { page, done } = await open('interface/texts', { viewport: { width, height: 844 } })
    const heading = page.locator('.vp-doc h2').nth(3)
    await heading.evaluate((it) => window.scrollTo(0, it.getBoundingClientRect().top - 300))
    await page.waitForTimeout(300)
    const top = () => heading.evaluate((it) => it.getBoundingClientRect().top)
    const before = await top()
    const vue = button(page, 'Vue')
    assert.equal(await vue.count(), 1)
    const box = (await vue.boundingBox())!
    assert.ok(box.y >= 0 && box.y < 300, `the switch is at ${box.y}px`)
    const covered = await page.locator('.VPLocalNav button:visible').evaluateAll(
      (all, [left, right]) =>
        all.filter((it) => {
          const own = it.getBoundingClientRect()
          return own.left < right && own.right > left
        }).length,
      [(await button(page, 'React').boundingBox())!.x, box.x + box.width]
    )
    assert.equal(covered, 0)
    await vue.click()
    await page.waitForTimeout(300)
    assert.equal((await sides(page)).vue, true)
    assert.ok(Math.abs((await top()) - before) < 3, `from ${before}px to ${await top()}px`)
    await done()
  })
}

test('what the shared text names shows for Vue too', async () => {
  const { page, done } = await open('delivery/browser-alerts')
  await button(page, 'Vue').click()
  for (const [path, code] of [
    ['delivery/browser-alerts', 'export function applyMuted()'],
    ['interface/notifications-page', "inertia.render('notifications', await inbox.page(ctx))"],
    ['interface/texts', '`number` the count itself'],
  ]) {
    await page.goto(site.url + path, { waitUntil: 'networkidle' })
    const shown = await page
      .locator('.vp-doc pre')
      .evaluateAll((all) => all.filter((it) => it.checkVisibility()).map((it) => it.textContent))
    assert.ok(
      shown.some((text) => text!.includes(code)),
      `${path}: ${code}`
    )
  }
  await done()
})

test('the demo runs on a plain http address, which has no crypto.randomUUID', async () => {
  const { page, done } = await open('', {}, (it) =>
    it.addInitScript(() => Reflect.deleteProperty(Crypto.prototype, 'randomUUID'))
  )
  await button(page, 'Run it').click()
  await page.locator(`${LIVE} [data-inbox-item]`).nth(2).waitFor()
  await done()
})

/** The names of the animations running inside an element, one frame at a time, for a second. */
const motion = (page: Page) =>
  page.evaluate(async () => {
    const seen = new Set<string>()
    const until = performance.now() + 1000
    while (performance.now() < until) {
      for (const animation of document.querySelector('.home')!.getAnimations({ subtree: true }))
        if (animation.id) seen.add(animation.id)
      await new Promise(requestAnimationFrame)
    }
    return [...seen].sort()
  })

test('"Run it" sits beside the page it changes, which scrolls with the rest', async () => {
  const { page, done } = await open('')
  const run = (await button(page, 'Run it').boundingBox())!
  const demo = (await page.locator(LIVE).boundingBox())!
  assert.ok(run.x > demo.x && run.y < demo.y && demo.y - run.y < 100)
  await page.evaluate(() => window.scrollBy(0, 400))
  assert.equal(Math.round((await page.locator(LIVE).boundingBox())!.y), Math.round(demo.y - 400))
  await done()
})

test('a run moves from the code to the page', async () => {
  const { page, done } = await open('')
  await button(page, 'Run it').click()
  assert.deepEqual(await motion(page), ['arrive', 'count', 'line'])
  assert.equal(await page.locator(`${LIVE} [data-inbox-item]`).count(), 3)
  await done()
})

test('with reduced motion a run changes the page and moves nothing', async () => {
  const { page, done } = await open('', { reducedMotion: 'reduce' })
  await button(page, 'Run it').click()
  assert.deepEqual(await motion(page), [])
  assert.equal(await page.locator(`${LIVE} [data-inbox-item]`).count(), 3)
  await done()
})

test('the menu shows every page, with nothing to open', async () => {
  const { page, done } = await open('delivery/realtime')
  const menu = page.locator('#VPSidebarNav')
  const links = menu.getByRole('link')
  assert.ok((await links.count()) >= PAGES.length - 1)
  for (const link of await links.all()) assert.equal(await link.isVisible(), true)
  assert.equal(await menu.locator('.collapsible').count(), 0)
  await done()
})

test('the search box has one frame when it is focused', async () => {
  const { page, done } = await open('delivery/realtime')
  await page.keyboard.press('Control+k')
  const input = page.locator('.VPLocalSearchBox input')
  await input.waitFor()
  assert.equal(await input.evaluate((it) => it === document.activeElement), true)
  assert.equal(await input.evaluate((it) => getComputedStyle(it).outlineStyle), 'none')
  await done()
})

test('the menu shows the line of the page that opens', async () => {
  const { page, done } = await open('reference/database', {
    viewport: { width: 1280, height: 800 },
  })
  const current = page.locator('.VPSidebarItem.is-active', { hasText: 'Database tables' }).last()
  const inSight = async (line: typeof current) => {
    const box = (await line.boundingBox())!
    return box.y >= 64 && box.y + box.height <= 800
  }
  assert.equal(await inSight(current), true)
  assert.equal(await page.evaluate(() => window.scrollY), 0)

  await page.locator('.VPNavBar').getByRole('link', { name: 'Docs', exact: true }).click()
  await page.waitForURL('**/start/getting-started')
  await page.waitForTimeout(300)
  const first = page.locator('.VPSidebarItem.is-active', { hasText: 'Getting started' }).last()
  assert.equal(await inSight(first), true)
  await done()
})

test('a page can be copied and seen as Markdown', async () => {
  const { page, done } = await open('delivery/realtime', {
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  const source = await readFile(`${DIST}delivery/realtime.md`, 'utf8')
  await button(page, 'Copy page as Markdown').click()
  await page.getByRole('status').getByText('Copied').waitFor()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), source)
  const view = page.getByRole('link', { name: 'View as Markdown' })
  assert.match((await view.getAttribute('href'))!, /\/delivery\/realtime\.md$/)
  await done()
})

test('a page that cannot be fetched is not copied', async () => {
  const { page } = await open('delivery/realtime', {
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  await page.evaluate(() => navigator.clipboard.writeText('before'))
  await page.route('**/*.md', (route) => route.fulfill({ status: 404, body: 'Not found' }))
  await button(page, 'Copy page as Markdown').click()
  await page.getByRole('status').getByText('Could not copy').waitFor()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'before')
  await page.context().close()
})

test('the home leads a coding agent to its page', async () => {
  const { page, done } = await open('')
  const section = page.locator('.home-agents')
  assert.match((await section.textContent())!, /SKILL\.md/)
  assert.match(
    (await section.getByRole('link', { name: 'llms.txt' }).getAttribute('href'))!,
    /\/adonis-inertia-notifications\/llms\.txt$/
  )
  await section.getByRole('link', { name: /coding agents/i }).click()
  await page.waitForURL('**/start/coding-agents')
  await done()
})

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { chromium, type Browser, type Page } from 'playwright'

import { serve } from './serve.ts'

// Where the theme places the toasts, which only a browser can tell. The home has the real Toaster and theme.css.
let site: Awaited<ReturnType<typeof serve>>
let browser: Browser

before(async () => {
  site = await serve(fileURLToPath(new URL('../.vitepress/dist/', import.meta.url)))
  browser = await chromium.launch()
})
after(async () => {
  await browser?.close()
  site?.close()
})

const PHONE = { width: 360, height: 640 }
const DESKTOP = { width: 1280, height: 800 }

async function open(viewport: { width: number; height: number }) {
  const page = await browser.newPage({ viewport, reducedMotion: 'reduce' })
  page.setDefaultTimeout(5000)
  await page.goto(site.url, { waitUntil: 'networkidle' })
  return page
}

/** Sets a variable the way an app does: in its own stylesheet, on what the toasts inherit from. */
const css = (page: Page, content: string) => page.addStyleTag({ content })

/**
 * The gap each position leaves at its edge, and its width. The lists sit in a popover inside `parent`, as the
 * Toaster's own do, so they inherit from it.
 */
const places = (page: Page, parent = 'body', offset?: string) =>
  page.evaluate(
    ([within, own]) => {
      const layer = document.createElement('div')
      layer.popover = 'manual'
      document.querySelector(within!)!.append(layer)
      layer.showPopover()
      const found: Record<string, { gap: number; side: number | null; width: number }> = {}
      for (const edge of ['top', 'bottom'])
        for (const side of ['left', 'center', 'right']) {
          const list = document.createElement('ol')
          list.className = 'notifications-toast-list'
          list.dataset.position = `${edge}-${side}`
          if (own) list.style.setProperty('--toast-offset', own)
          layer.append(list)
          const box = list.getBoundingClientRect()
          const { clientWidth, clientHeight } = document.documentElement
          found[`${edge}-${side}`] = {
            gap: Math.round(edge === 'top' ? box.top : clientHeight - box.bottom),
            side:
              side === 'center'
                ? null
                : Math.round(side === 'left' ? box.left : clientWidth - box.right),
            width: Math.round(box.width),
          }
        }
      layer.remove()
      return found
    },
    [parent, offset]
  )

/** What `places` finds with these gaps at the top and at the bottom, and `side` at the sides. */
const expected = (top: number, bottom: number, width: number, side = 16) =>
  Object.fromEntries(
    Object.entries({ top, bottom }).flatMap(([edge, gap]) =>
      ['left', 'center', 'right'].map((at) => [
        `${edge}-${at}`,
        { gap, side: at === 'center' ? null : side, width },
      ])
    )
  )

for (const [name, viewport, width] of [
  ['a phone', PHONE, 328],
  ['a wide screen', DESKTOP, 384],
] as const) {
  test(`on ${name}, --toast-offset-top moves the top toasts and nothing else`, async () => {
    const page = await open(viewport)
    assert.deepEqual(await places(page), expected(16, 16, width))

    await css(page, ':root { --toast-offset-top: 5rem }')
    assert.deepEqual(await places(page), expected(80, 16, width))

    // A change of value applies at once, and `calc()` and other variables work.
    await css(page, ':root { --bar: 40px; --toast-offset-top: calc(var(--bar) + 1rem) }')
    assert.deepEqual(await places(page), expected(56, 16, width))

    await css(page, ':root { --toast-offset-top: initial }')
    assert.deepEqual(await places(page), expected(16, 16, width))
    await page.close()
  })
}

test('the offset of the Toaster keeps every edge but the top one', async () => {
  const page = await open(PHONE)
  assert.deepEqual(await places(page, 'body', '2rem'), expected(32, 32, 296, 32))
  await css(page, ':root { --toast-offset-top: 5rem }')
  assert.deepEqual(await places(page, 'body', '2rem'), expected(80, 32, 296, 32))
  await page.close()
})

test('the safe area is the least the top toasts leave', async () => {
  const page = await open(PHONE)
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34 } })
  assert.deepEqual(await places(page), expected(47, 34, 328))
  await css(page, ':root { --toast-offset-top: 5rem }')
  assert.deepEqual(await places(page), expected(80, 34, 328))
  await css(page, ':root { --toast-offset-top: 1.5rem }')
  assert.deepEqual(await places(page), expected(47, 34, 328))
  await page.close()
})

test('the value can follow the bottom edge of an anchor', async () => {
  const page = await open(PHONE)
  await css(
    page,
    `#bar { position: fixed; inset: 0 0 auto; height: 64px; anchor-name: --bar }
     :root { --toast-offset-top: calc(anchor(--bar bottom, 0px) + 1rem) }`
  )
  assert.deepEqual(await places(page), expected(16, 16, 328))
  await page.evaluate(() => {
    const bar = document.createElement('div')
    bar.id = 'bar'
    document.body.append(bar)
  })
  assert.deepEqual(await places(page), expected(80, 16, 328))
  await css(page, '#bar { height: 129px }')
  assert.deepEqual(await places(page), expected(145, 16, 328))
  await page.close()
})

test('a toast that enters a dialog takes the value of the dialog, and the one of the page after it', async () => {
  const page = await open(PHONE)
  await css(page, ':root { --toast-offset-top: 5rem } .full { --toast-offset-top: initial }')
  await page.getByRole('button', { name: 'Run it', exact: true }).click()
  const list = page.locator('.notifications-toast-list')
  await list.waitFor()
  // The Toaster of the home shows its toasts at the bottom.
  await list.evaluate((it) => (it.dataset.position = 'top-center'))
  const top = () => list.evaluate((it) => Math.round(it.getBoundingClientRect().top))
  assert.equal(await top(), 80)

  for (const [name, gap] of [
    ['full', 16],
    ['', 80],
  ] as const) {
    await page.evaluate((className) => {
      const dialog = document.createElement('dialog')
      dialog.className = className
      document.body.append(dialog)
      dialog.showModal()
    }, name)
    await page.locator('dialog .notifications-toast-list').waitFor()
    assert.equal(await top(), gap)
    await page.evaluate(() => document.querySelector('dialog')!.close())
    await page.locator('dialog .notifications-toast-list').waitFor({ state: 'detached' })
    await page.evaluate(() => document.querySelector('dialog')!.remove())
    assert.equal(await top(), 80)
  }
  await page.close()
})

test('the notification center keeps the value beside the bell, and drops it as a sheet', async () => {
  const page = await open(PHONE)
  await css(page, ':root { --toast-offset-top: 5rem }')
  await page.locator('[data-demo=live] [data-inbox-bell]').click()
  await page.locator('[data-inbox-panel]').waitFor()
  // Both edges: over the sheet the bottom toasts show at the top.
  const atTop = async (parent: string) => {
    const found = await places(page, parent)
    return [found['top-center'].gap, PHONE.height - found['bottom-center'].gap]
  }
  assert.deepEqual(await atTop('[data-inbox-panel]'), [16, 16])
  await page.setViewportSize(DESKTOP)
  assert.deepEqual(await places(page, '[data-inbox-panel]'), expected(80, 16, 384))
  await page.close()
})

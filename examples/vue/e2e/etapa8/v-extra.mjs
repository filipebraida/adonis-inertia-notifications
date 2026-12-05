// Items of the reviews' "only a real browser can settle" lists not covered by V1-V8:
// @item-click.prevent, a middle click on a title, the tooltip on keyboard focus only, sticky
// parts under the app header, the toast's pause on hover.
import { chromium, CHROME, BASE, person, post, log, sleep, resetInbox, vueWarnings, errorsOf, record, summary, hydrated, until, itemsOf, ALICE } from './vlib.mjs'
resetInbox()
const browser = await chromium.launch({ executablePath: CHROME })
const bob = await person(browser, 'Bob')
await post(bob.page, '/e2e/send', { n: 30 })
const a = await person(browser, 'Alice')
const p = a.page
const row = (id) => itemsOf(ALICE).find((r) => r.id === id)
// 1. @item-click.prevent on <NotificationCenter>: the app takes the click, the package does not open
await p.goto(`${BASE}/e2e/dialog`); await hydrated(p)
await p.locator('[data-e2e="prevent-bell"] [data-inbox-bell]').click()
const panel = p.locator('[data-inbox-panel]:popover-open')
const first = panel.locator('li[data-inbox-item]').first()
await first.waitFor()
const id = await first.getAttribute('data-inbox-id')
await first.locator('[data-inbox-link], [data-inbox-title]').first().click()
await sleep(800)
const clicked = await p.locator('[data-e2e="clicked"]').textContent()
record('extra @item-click.prevent (a Vue SFC on the page): the handler gets the item, the package neither visits its url nor marks it read', clicked === id && p.url() === `${BASE}/e2e/dialog` && !row(id)?.read_at, { clicked, url: p.url(), readAt: row(id)?.read_at ?? null })
await p.keyboard.press('Escape')
// 2. middle click on a title link (the header bell): a new tab, and the item marked read
await p.locator('header [data-inbox-bell]').click()
const it2 = panel.locator('li[data-inbox-item]').nth(1)
await it2.waitFor()
const id2 = await it2.getAttribute('data-inbox-id')
const link = it2.locator('a[data-inbox-link]').first()
const hasLink = await link.count()
let popup = null
if (hasLink) {
  const [pg] = await Promise.all([a.ctx.waitForEvent('page', { timeout: 4000 }).catch(() => null), link.click({ button: 'middle' })])
  popup = pg
}
const read2 = await until(() => row(id2)?.read_at, (v) => !!v, 3000)
record('extra a middle click on an item\'s title link: the browser opens a new tab and the item is marked read; this tab stays', hasLink && !!popup && read2.ok && p.url() === `${BASE}/e2e/dialog`, { hasLink, newTab: popup?.url() ?? null, readAt: row(id2)?.read_at ?? null })
if (popup) await popup.close()
// 3. tooltips: shown on keyboard focus of an item control, not on a pointer click
const it3 = panel.locator('li[data-inbox-item]').nth(2)
await it3.focus()
// Tab: the checkbox, the title link, then the first control (Mark as read/unread)
for (let i = 0; i < 3; i++) await p.keyboard.press('Tab')
await sleep(700)
const tipKeyboard = await p.locator('[data-inbox-tooltip]').evaluateAll((t) => t.filter((x) => { try { return x.matches(':popover-open') } catch { return getComputedStyle(x).display !== 'none' } }).map((x) => x.textContent))
await p.mouse.move(5, 700); await sleep(300)
await p.keyboard.press('Escape'); await sleep(200)
record('extra tooltip on keyboard focus of an item control (Tab from the row to its first control), with its shortcut (popover=manual, open)', tipKeyboard.length === 1 && /[UE]$/.test(tipKeyboard[0] ?? ''), { tipKeyboard })
// 4. sticky parts under the app header: scroll the page, the day heading sticks at --inbox-sticky-top
await p.goto(`${BASE}/notifications`); await hydrated(p)
await p.locator('[data-inbox-page] li[data-inbox-item]').first().waitFor()
await p.mouse.wheel(0, 900); await sleep(400)
const geo = await p.evaluate(() => {
  const h = document.querySelector('header')?.getBoundingClientRect()
  const head = document.querySelector('[data-inbox-page] [data-inbox-day] h2')?.getBoundingClientRect()
  const cs = getComputedStyle(document.querySelector('header'))
  return { header: h && [Math.round(h.top), Math.round(h.bottom)], headerPosition: cs.position, dayHeading: head && [Math.round(head.top), Math.round(head.bottom)], stickyTop: getComputedStyle(document.documentElement).getPropertyValue('--inbox-sticky-top') || null, scrollY: Math.round(scrollY) }
})
record('extra sticky day heading while the page scrolls (the example\'s header is not fixed, no --inbox-sticky-top): the heading sticks at the top, in view', geo.dayHeading && geo.dayHeading[0] >= 0 && geo.dayHeading[0] <= 5, geo)
// 5. a toast pauses on hover
await post(bob.page, '/e2e/send', { toast: 'info' })
const tl = p.locator('[data-toast-id]').first()
await tl.waitFor()
await tl.hover()
await sleep(6000)
const stillThere = await tl.count()
await p.mouse.move(5, 5)
const gone = await until(() => p.locator('[data-toast-id]').count(), (n) => n === 0, 9000)
record('extra the arrival toast stays while hovered (6 s) and leaves once the pointer leaves', stillThere === 1 && gone.ok, { stillThereAfter6sHover: stillThere, leftAfterUnhover: gone.ok })
const warns = vueWarnings(p.consoleLines), errs = errorsOf(p.consoleLines)
record('extra no Vue warning or console error', warns.length === 0 && errs.length === 0, { warns, errs })
await browser.close()
process.exit(summary() ? 1 : 0)

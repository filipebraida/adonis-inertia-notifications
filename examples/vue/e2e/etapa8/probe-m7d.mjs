// D-1 variant: a tab click followed at once by Inertia's router.reload() (preserveState, the
// current address), as an app's poll or an action's reload would do. Url and list must agree.
import { chromium, CHROME, BASE, person, post, log, sleep, resetInbox, hydrated, sql } from './vlib.mjs'
const ROUNDS = Number(process.argv[2] ?? 8)
resetInbox()
const browser = await chromium.launch({ executablePath: CHROME })
const bob = await person(browser, 'Bob')
await post(bob.page, '/e2e/send', { n: 25 })
sql("update inbox_notifications set read_at = datetime('now') where id in (select id from inbox_notifications where notifiable_id = '1' order by id desc limit 3)")
const a = await person(browser, 'Alice')
const p = a.page
const state = () => p.evaluate(() => ({ url: location.pathname + location.search, tab: document.querySelector('[data-inbox-page] [data-inbox-tab][aria-current="page"]')?.getAttribute('data-inbox-tab'), readRows: document.querySelectorAll('[data-inbox-page] li[data-inbox-item][data-read="true"]').length }))
let bad = 0
for (let r = 0; r < ROUNDS; r++) {
  await p.goto(`${BASE}/notifications`); await hydrated(p)
  await p.locator('[data-inbox-page] li[data-inbox-item]').first().waitFor(); await sleep(300)
  if (r % 2 === 1) { // odd rounds: a settled round trip first (Unread, then back to All by its tab)
    await p.locator('[data-inbox-page] [data-inbox-tab="unread"]').click(); await p.waitForFunction(() => location.search === '?filter=unread')
    await p.locator('[data-inbox-page] [data-inbox-tab="all"]').click(); await p.waitForFunction(() => location.search === ''); await sleep(300)
  }
  await p.locator('[data-inbox-page] [data-inbox-tab="unread"]').click()
  await p.evaluate(() => window.__e2eRouter.reload())
  await sleep(1500)
  const s = await state()
  const agree = (s.url === '/notifications' && s.tab === 'all') || (s.url === '/notifications?filter=unread' && s.tab === 'unread')
  if (!agree) bad++
  log(agree ? 'agree   ' : 'DISAGREE', r, JSON.stringify(s))
}
log(`router.reload right after a tab click: ${bad}/${ROUNDS} disagree`)
await browser.close()

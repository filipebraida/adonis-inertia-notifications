// Task 6 m7 / Task 5 m2: tab click, then a preserveState visit back to /notifications after a delay.
import { chromium, CHROME, BASE, person, post, log, sleep, resetInbox, hydrated, until, sql } from './vlib.mjs'
const mode = process.argv[2] ?? 'plain'
resetInbox()
const browser = await chromium.launch({ executablePath: CHROME })
const bob = await person(browser, 'Bob')
await post(bob.page, '/e2e/send', { n: 25 })
// the three newest read: All's first page shows read rows, Unread's does not
sql("update inbox_notifications set read_at = datetime('now') where id in (select id from inbox_notifications where notifiable_id = '1' order by id desc limit 3)")
const a = await person(browser, 'Alice')
const p = a.page
const state = () => p.evaluate(() => ({
  url: location.pathname + location.search,
  tab: document.querySelector('[data-inbox-page] [data-inbox-tab][aria-current="page"]')?.getAttribute('data-inbox-tab'),
  rows: document.querySelectorAll('[data-inbox-page] li[data-inbox-item]').length,
  readRows: document.querySelectorAll('[data-inbox-page] li[data-inbox-item][data-read="true"]').length,
  hist: history.state?.page?.url ?? (history.state?.page ? '(encrypted)' : null),
}))
for (const delay of [0, 0, 0, 1, 5, 16, 50, 100, 300]) {
  await p.goto(`${BASE}/notifications`); await hydrated(p)
  await p.locator('[data-inbox-page] li[data-inbox-item]').first().waitFor()
  await sleep(300)
  // click and visit from inside the page, with a controlled delay
  const trace = await p.evaluate(async (delay) => {
    const out = []
    const snap = (w) => out.push([w, location.search, document.querySelector('[data-inbox-page] [data-inbox-tab][aria-current="page"]')?.getAttribute('data-inbox-tab'), history.state?.page?.url ?? (history.state?.page ? 'enc' : null)])
    document.querySelector('[data-inbox-page] [data-inbox-tab="unread"]').click()
    snap('after click')
    if (delay) await new Promise((r) => setTimeout(r, delay))
    snap('before visit')
    window.__e2eRouter.visit('/notifications', { preserveState: true })
    snap('after visit call')
    await new Promise((r) => setTimeout(r, 1500))
    snap('1.5 s later')
    return out
  }, delay)
  const s = await state()
  const ok = s.url === '/notifications' && s.tab === 'all' && s.readRows === 3
  log(ok ? 'OK  ' : 'BAD ', `delay ${delay}ms`, JSON.stringify(s), JSON.stringify(trace))
}
await browser.close()

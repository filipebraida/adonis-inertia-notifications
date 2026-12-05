// D-1 reproduction (Vue list page): after one tab round trip, a tab click followed at once by a
// preserveState visit back to /notifications leaves the list on the clicked tab while the
// address says /notifications; the tab cannot be clicked out of it.
import { chromium, CHROME, BASE, person, post, log, sleep, resetInbox, hydrated, sql } from './vlib.mjs'
const mode = process.argv[2] ?? 'plain'
const ROUNDS = Number(process.argv[3] ?? 5)
resetInbox()
const browser = await chromium.launch({ executablePath: CHROME })
const bob = await person(browser, 'Bob')
await post(bob.page, '/e2e/send', { n: 25 })
sql("update inbox_notifications set read_at = datetime('now') where id in (select id from inbox_notifications where notifiable_id = '1' order by id desc limit 3)")
const a = await person(browser, 'Alice')
const p = a.page
const state = () => p.evaluate(() => ({
  url: location.pathname + location.search,
  tab: document.querySelector('[data-inbox-page] [data-inbox-tab][aria-current="page"]')?.getAttribute('data-inbox-tab'),
  readRows: document.querySelectorAll('[data-inbox-page] li[data-inbox-item][data-read="true"]').length,
  hist: history.state?.page?.url ?? (history.state?.page ? '(encrypted)' : null),
}))
const visitBack = () => p.evaluate(() => window.__e2eRouter.visit('/notifications', { preserveState: true }))
let reproduced = 0
for (let r = 0; r < ROUNDS; r++) {
  await p.goto(`${BASE}/notifications`); await hydrated(p)
  await p.locator('[data-inbox-page] li[data-inbox-item]').first().waitFor(); await sleep(300)
  // 1. a settled round: Unread, wait for the address, visit back (preserveState), wait for All
  await p.locator('[data-inbox-page] [data-inbox-tab="unread"]').click()
  await p.waitForFunction(() => location.search === '?filter=unread')
  await visitBack()
  await p.waitForFunction(() => location.search === '' && document.querySelector('[data-inbox-page] [data-inbox-tab][aria-current="page"]')?.getAttribute('data-inbox-tab') === 'all')
  await sleep(300)
  const s1 = await state()
  // 2. Unread, and the visit back at once
  await p.locator('[data-inbox-page] [data-inbox-tab="unread"]').click()
  await visitBack()
  await sleep(1500)
  const s2 = await state()
  // 3. the user clicks Unread again
  await p.locator('[data-inbox-page] [data-inbox-tab="unread"]').click(); await sleep(800)
  const s3 = await state()
  // 4. then All
  await p.locator('[data-inbox-page] [data-inbox-tab="all"]').click(); await sleep(800)
  const s4 = await state()
  const bad = s2.url === '/notifications' && s2.tab === 'unread'
  if (bad) reproduced++
  log(bad ? 'REPRODUCED' : 'not this time', JSON.stringify({ afterSettledRound: s1, afterQuickRound: s2, unreadClickedAgain: s3, allClicked: s4 }))
}
log(`history ${mode}: reproduced ${reproduced}/${ROUNDS}`)
await browser.close()

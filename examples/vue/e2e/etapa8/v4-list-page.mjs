// V4: /notifications: the url follows tabs and chips, back/forward restore, infinite scroll
// (a real IntersectionObserver), deep links (SSR + hydration), the visit back with preserveState
// (Task 6 m7: Inertia's history write, delayed when history encryption is on), scroll after back.
// Usage: node v4-list-page.mjs [label]   (label = "plain" or "encrypted": how the server was started)
import { chromium, CHROME, BASE, person, post, log, sleep, resetInbox, vueWarnings, errorsOf, record, summary, hydrated, until, itemsOf, sql, ALICE } from './vlib.mjs'
const mode = process.argv[2] ?? 'plain'
const locale = process.argv[3] ?? 'en'
const L = (s) => `V4 [${locale}, history ${mode}] ${s}`
resetInbox()
const browser = await chromium.launch({ executablePath: CHROME })
const bob = await person(browser, 'Bob')
await post(bob.page, '/e2e/send', { n: 30 })
await post(bob.page, '/e2e/send', { n: 5, category: 'mentions' })
// three archived, five read
sql("update inbox_notifications set archived_at = datetime('now') where id in (select id from inbox_notifications where notifiable_id = '1' and category = 'replies' order by id limit 3)")
sql("update inbox_notifications set read_at = datetime('now') where id in (select id from inbox_notifications where notifiable_id = '1' and archived_at is null and category = 'replies' order by id limit 5)")
const a = await person(browser, 'Alice', { locale })
const p = a.page
const state = () => p.evaluate(() => ({
  url: location.pathname + location.search,
  tab: document.querySelector('[data-inbox-page] [data-inbox-tab][aria-current="page"], [data-inbox-page] [data-inbox-tab][aria-selected="true"]')?.getAttribute('data-inbox-tab'),
  chip: document.querySelector('[data-inbox-page] [data-inbox-category][aria-current="page"], [data-inbox-page] [data-inbox-category][aria-pressed="true"]')?.getAttribute('data-inbox-category'),
  rows: [...document.querySelectorAll('[data-inbox-page] li[data-inbox-item]')].map((li) => li.getAttribute('data-inbox-id')),
  unreadRows: document.querySelectorAll('[data-inbox-page] li[data-inbox-item][data-read="false"]').length,
}))
const db = () => itemsOf(ALICE)
const inbox = db().filter((r) => !r.archived_at)
await p.goto(`${BASE}/notifications`); await hydrated(p)
await p.locator('[data-inbox-page] li[data-inbox-item]').first().waitFor()
const s0 = await state()
// tabs and chips write the url
await p.locator('[data-inbox-page] [data-inbox-tab="unread"]').click()
const s1 = (await until(state, (s) => s.url === '/notifications?filter=unread' && s.rows.length > 0 && s.unreadRows === s.rows.length)).v
await p.locator('[data-inbox-page] [data-inbox-category="mentions"]').click()
const s2 = (await until(state, (s) => /category=mentions/.test(s.url) && s.rows.length === 5)).v
record(L('tab Unread then chip Mentions: the url follows (?filter=unread, then &category=mentions), the tab and chip are current, the rows match'),
  s0.url === '/notifications' && s0.tab === 'all' && s1.tab === 'unread' && s1.unreadRows === s1.rows.length && s2.url === '/notifications?filter=unread&category=mentions' && s2.tab === 'unread' && s2.chip === 'mentions' && s2.rows.length === 5,
  { s0: { url: s0.url, tab: s0.tab, chip: s0.chip, rows: s0.rows.length }, s1: { url: s1.url, tab: s1.tab, rows: s1.rows.length }, s2: { url: s2.url, tab: s2.tab, chip: s2.chip, rows: s2.rows.length } })
// back / forward
await p.goBack()
const b1 = (await until(state, (s) => s.url === '/notifications?filter=unread' && s.rows.length === s1.rows.length && s.chip !== 'mentions')).v
await p.goBack()
const b2 = (await until(state, (s) => s.url === '/notifications' && s.tab === 'all' && s.rows.length >= 20)).v
await p.goForward()
const f1 = (await until(state, (s) => s.url === '/notifications?filter=unread' && s.tab === 'unread')).v
await p.goForward()
const f2 = (await until(state, (s) => /category=mentions/.test(s.url) && s.rows.length === 5)).v
record(L('back restores Unread (all categories), back again All; forward Unread, forward Unread+Mentions (scope, url and rows each time)'),
  b1.tab === 'unread' && b1.url === '/notifications?filter=unread' && b2.tab === 'all' && f1.tab === 'unread' && f2.chip === 'mentions' && f2.rows.length === 5,
  { b1: [b1.url, b1.tab, b1.chip, b1.rows.length], b2: [b2.url, b2.tab, b2.chip, b2.rows.length], f1: [f1.url, f1.tab, f1.rows.length], f2: [f2.url, f2.tab, f2.chip, f2.rows.length] })
// the visit back to /notifications with preserveState (m7): the original scope, not the written one
await p.goto(`${BASE}/notifications`); await hydrated(p)
await p.locator('[data-inbox-page] li[data-inbox-item]').first().waitFor()
await p.locator('[data-inbox-page] [data-inbox-tab="unread"]').click()
await until(state, (s) => s.url === '/notifications?filter=unread' && s.tab === 'unread')
const histBefore = await p.evaluate(() => ({ len: history.length, state: typeof history.state?.page, encrypted: !!(history.state?.page && !(history.state.page.url)) }))
await p.evaluate(() => window.__e2eRouter.visit('/notifications', { preserveState: true }))
const pv = await until(state, (s) => s.url === '/notifications' && s.tab === 'all' && s.rows.length >= 20, 5000)
await sleep(400)
const pv2 = await state()
record(L('Unread tab, then an Inertia visit to /notifications with preserveState: the page shows All again (tab, rows), url /notifications'), pv.ok && pv2.tab === 'all' && pv2.url === '/notifications', { history: histBefore, after: { url: pv2.url, tab: pv2.tab, rows: pv2.rows.length, unread: pv2.unreadRows } })
// the same immediately after the tab click (no wait for the history write)
await p.locator('[data-inbox-page] [data-inbox-tab="unread"]').click()
await p.evaluate(() => window.__e2eRouter.visit('/notifications', { preserveState: true }))
const pv3 = await until(state, (s) => s.url === '/notifications' && s.tab === 'all' && s.rows.length >= 20, 5000)
await sleep(600)
const pv4 = await state()
record(L('tab click and, in the same task, the preserveState visit to /notifications: ends on All (url and tab agree)'), pv3.ok && pv4.tab === 'all' && pv4.url === '/notifications', { after: { url: pv4.url, tab: pv4.tab, rows: pv4.rows.length } })
// infinite scroll with the real IntersectionObserver
await p.goto(`${BASE}/notifications`); await hydrated(p)
await p.locator('[data-inbox-page] li[data-inbox-item]').first().waitFor()
const first = (await state()).rows.length
let reqs = 0
p.on('request', (r) => { if (/\/_notifications\?/.test(r.url()) || /\/_notifications$/.test(r.url())) reqs++ })
for (let i = 0; i < 12; i++) { await p.mouse.wheel(0, 1200); await sleep(250) }
const all = (await until(state, (s) => s.rows.length === inbox.length, 6000)).v
const dupes = all.rows.length - new Set(all.rows).size
record(L(`infinite scroll: ${first} rows, then scrolling to the end loads the rest (${inbox.length}, no duplicate) through the IntersectionObserver`), first === 20 && all.rows.length === inbox.length && dupes === 0, { first, final: all.rows.length, expected: inbox.length, listRequests: reqs, dupes })
// scroll position and depth after visiting an item and coming back
await p.mouse.wheel(0, -400); await sleep(400)
const y0 = await p.evaluate(() => Math.round(scrollY))
const target = await p.evaluate(() => { const lis = [...document.querySelectorAll('[data-inbox-page] li[data-inbox-item]')]; const li = lis.find((x) => { const r = x.getBoundingClientRect(); return r.top > 100 && r.bottom < innerHeight - 100 }); return li?.getAttribute('data-inbox-id') })
await p.locator(`[data-inbox-page] li[data-inbox-id="${target}"] a[data-inbox-link]`).first().click()
await p.waitForURL(`${BASE}/`)
await sleep(500)
await p.goBack()
await until(state, (s) => s.url === '/notifications' && s.rows.length > 0)
await sleep(1200)
const back = await state()
const y1 = await p.evaluate(() => Math.round(scrollY))
const targetVisible = await p.evaluate((id) => { const li = document.querySelector(`[data-inbox-page] li[data-inbox-id="${id}"]`); if (!li) return false; const r = li.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight }, target)
record(L('open a row deep in the list (row link to /), then back: scroll position and depth after the return (Inertia restores scroll; recorded)'), null, { scrollBefore: y0, scrollAfter: y1, rowsBefore: all.rows.length, rowsAfter: back.rows.length, clickedRowInView: targetVisible })
// deep links: SSR + hydration, no warning
for (const [q, tab, chip, n] of [['?filter=archived', 'archived', '', 3], ['?category=mentions', 'all', 'mentions', 5], ['?filter=unread&category=replies', 'unread', 'replies', inbox.filter((r) => r.category === 'replies' && !r.read_at).length]]) {
  const html = await (await a.ctx.request.get(`${BASE}/notifications${q}`)).text()
  const ssrRows = (html.match(/<li[^>]*data-inbox-item/g) ?? []).length
  const ssrTab = html.match(/<a[^>]*data-inbox-tab="([^"]*)"[^>]*aria-current="page"/)?.[1] ?? html.match(/<a[^>]*aria-current="page"[^>]*data-inbox-tab="([^"]*)"/)?.[1]
  p.consoleLines.length = 0
  await p.goto(`${BASE}/notifications${q}`); await hydrated(p); await sleep(800)
  const s = await state()
  const w = vueWarnings(p.consoleLines)
  record(L(`deep link /notifications${q}: server HTML has the scope (${n} rows, tab ${tab}), hydrated without warning, same scope live`), ssrRows === Math.min(n, 20) && s.tab === tab && (chip === '' ? !s.chip || s.chip === '' : s.chip === chip) && s.rows.length === Math.min(n, 20) && w.length === 0, { ssrRows, ssrTab, live: [s.url, s.tab, s.chip, s.rows.length], warns: w })
}
const warns = vueWarnings(p.consoleLines), errs = errorsOf(p.consoleLines)
record(L('no Vue warning or console error at the end of V4'), warns.length === 0 && errs.length === 0, { warns, errs })
await browser.close()
process.exit(summary() ? 1 : 0)

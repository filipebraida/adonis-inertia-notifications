// V6: switching the language without a reload (every package text, the open panel included);
// dates in the provider's zone (the page's tz prop), not the browser's.
import { chromium, CHROME, BASE, person, post, log, sleep, resetInbox, vueWarnings, errorsOf, record, summary, hydrated, until, sql } from './vlib.mjs'
resetInbox()
const browser = await chromium.launch({ executablePath: CHROME })
const bob = await person(browser, 'Bob')
await post(bob.page, '/e2e/send', { n: 3 })
// one row 3 days ago at 20:30 UTC: the next day in Tokyo
const d = new Date(Date.now() - 3 * 86400000); const day = d.toISOString().slice(0, 10)
const tokyoDay = new Date(`${day}T20:30:00Z`).toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' })
sql("update inbox_notifications set created_at = ? where id = (select min(id) from inbox_notifications where notifiable_id = '1')", `${day} 20:30:00`)
const a = await person(browser, 'Alice', { locale: 'en', tz: 'UTC' })
const p = a.page
await p.goto(`${BASE}/notifications`); await hydrated(p)
await p.evaluate(() => { window.__e2eNoReload = 1 })
const texts = () => p.evaluate(() => ({
  bell: document.querySelector('header [data-inbox-bell]')?.getAttribute('aria-label'),
  tabs: [...document.querySelectorAll('[data-inbox-page] [data-inbox-tab]')].map((x) => x.childNodes[0]?.textContent?.trim()),
  readAll: document.querySelector('[data-inbox-page] [data-inbox-read-all]')?.textContent,
  times: [...document.querySelectorAll('[data-inbox-page] time')].map((t) => t.textContent),
  dayHeads: [...document.querySelectorAll('[data-inbox-page] [data-inbox-day] h2')].map((h) => h.textContent),
  panelTitle: document.querySelector('[data-inbox-panel]:popover-open h2, [data-inbox-panel]:popover-open [id$="-title"]')?.textContent,
  panelTabs: [...document.querySelectorAll('[data-inbox-panel]:popover-open [data-inbox-tab]')].map((x) => x.childNodes[0]?.textContent?.trim()),
  html: document.documentElement.lang,
  noReload: window.__e2eNoReload === 1,
}))
const en = await texts()
await p.locator('header [data-inbox-bell]').click()
await p.locator('[data-inbox-panel]:popover-open li[data-inbox-item]').first().waitFor()
const enPanel = await texts()
// the switch's button clicked from script: a pointer click outside would light-dismiss the panel
const clickSwitch = (name) => p.evaluate((n) => [...document.querySelectorAll('.locale-switch button')].find((b) => b.textContent.trim() === n).click(), name)
await clickSwitch('PT-BR')
const pt = (await until(texts, (t) => /Notificações/.test(t.bell ?? '') && t.panelTabs[0] === 'Todas')).v
record('V6 EN → PT-BR without a reload: the bell name, the page tabs and button, the relative times, the day headings and the OPEN panel\'s tabs follow',
  pt.noReload && pt.tabs[0] === 'Todas' && pt.bell !== en.bell && pt.readAll !== en.readAll && JSON.stringify(pt.times) !== JSON.stringify(en.times) && JSON.stringify(pt.dayHeads) !== JSON.stringify(en.dayHeads) && enPanel.panelTabs[0] === 'All' && pt.panelTabs[0] === 'Todas',
  { en, enPanelTabs: enPanel.panelTabs, pt })
await clickSwitch('EN')
const en2r = await until(texts, (t) => /^Notifications/.test(t.bell ?? '') && t.tabs[0] === 'All' && t.panelTabs[0] === 'All', 3000)
const cookie = (await a.ctx.cookies()).find((c) => c.name === 'locale')?.value
record('V6 PT-BR → EN without a reload: every text back in English (cookie en)', en2r.ok && cookie === 'en', { after: en2r.v, cookie })
await p.keyboard.press('Escape')
// a toast raised after the switch uses the new language (the global table follows)
await clickSwitch('PT-BR'); await sleep(200)
await post(bob.page, '/e2e/send', { toast: 'success' })
const tt = await until(() => p.evaluate(() => [...document.querySelectorAll('[data-toast-id]')].map((t) => t.textContent)), (v) => v.some((x) => /Sucesso/.test(x)), 4000)
record('V6 after the switch to PT-BR, an arrival toast is in Portuguese (type word "Sucesso")', tt.ok, tt.v)
// the next server render is in Portuguese (cookie), with no hydration warning
p.consoleLines.length = 0
await p.reload(); await hydrated(p); await sleep(800)
const ptLoad = await texts()
record('V6 a reload after the switch renders PT-BR on the server and hydrates without a warning', /Notificações/.test(ptLoad.bell ?? '') && ptLoad.tabs[0] === 'Todas' && vueWarnings(p.consoleLines).length === 0, { bell: ptLoad.bell, tabs: ptLoad.tabs, warns: vueWarnings(p.consoleLines) })
// dates in the provider's zone: the page's tz prop says Asia/Tokyo, the browser is UTC
await a.ctx.addCookies([{ name: 'tz', value: 'Asia/Tokyo', url: BASE }])
p.consoleLines.length = 0
const html = await (await a.ctx.request.get(`${BASE}/notifications`)).text()
const ssrDays = [...html.matchAll(/data-inbox-day="([^"]*)"/g)].map((m) => m[1])
await p.goto(`${BASE}/notifications`); await hydrated(p); await sleep(800)
const liveDays = await p.evaluate(() => [...document.querySelectorAll('[data-inbox-page] [data-inbox-day]')].map((x) => x.getAttribute('data-inbox-day')))
const browserZone = await p.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
record(`V6 the provider's zone (tz prop Asia/Tokyo) rules the days in a UTC browser: the 20:30 UTC row is under ${tokyoDay} (Tokyo), not ${day}, on the server and after hydration, no warning`,
  ssrDays.includes(tokyoDay) && !ssrDays.includes(day) && liveDays.includes(tokyoDay) && !liveDays.includes(day) && browserZone === 'UTC' && vueWarnings(p.consoleLines).length === 0,
  { browserZone, ssrDays, liveDays, warns: vueWarnings(p.consoleLines) })
const warns = vueWarnings(p.consoleLines), errs = errorsOf(p.consoleLines)
record('V6 no Vue warning or console error', warns.length === 0 && errs.length === 0, { warns, errs })
await browser.close()
process.exit(summary() ? 1 : 0)

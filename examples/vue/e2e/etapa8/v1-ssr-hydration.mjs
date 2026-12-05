// V1: server HTML (the bell's count and name; /notifications tabs, chips, first page; settings)
// and hydration on the development build without any Vue hydration warning, in English and pt-BR.
import { sql, chromium, CHROME, BASE, person, send, log, sleep, resetInbox, vueWarnings, errorsOf, record, summary, hydrated } from './vlib.mjs'
resetInbox()
const browser = await chromium.launch({ executablePath: CHROME })
log('browser', browser.version())
const bob = await person(browser, 'Bob')
const cases = [
  { locale: 'en', tz: 'Asia/Tokyo', bell: 'Notifications, 3 new', tabs: ['All', 'Unread', 'Snoozed', 'Archived'], chips: ['All categories', 'Replies', 'Mentions'] },
  { locale: 'pt-BR', tz: 'America/Sao_Paulo', bell: 'Notificações, 3 novas', tabs: ['Todas', 'Não lidas', 'Adiadas', 'Arquivadas'], chips: ['Todas as categorias', 'Replies', 'Mentions'] },
]
const strip = (s) => s.replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|')
for (const c of cases) {
  resetInbox()
  await send(bob.page, 3)
  const a = await person(browser, 'Alice', { locale: c.locale, tz: c.tz })
  // /notifications last: its rows become seen there, and the bell's count drops (as designed)
  for (const path of ['/', '/settings/notifications', '/e2e/dialog', '/notifications']) {
    // the server's HTML, as the browser gets it (cookies of the context)
    const html = await (await a.ctx.request.get(`${BASE}${path}`)).text()
    const bellTag = html.match(/<[^>]*data-inbox-bell[^>]*>/)?.[0] ?? ''
    const ssr = { bellName: bellTag.match(/aria-label="([^"]*)"/)?.[1], badge: /data-inbox-badge[^>]*>3</.test(html) }
    if (path === '/notifications') {
      ssr.page = html.includes('data-inbox-page')
      ssr.tabs = [...html.matchAll(/data-inbox-tab="[^"]*"[^>]*>([^<]*)/g)].map((m) => m[1].trim())
      ssr.chips = [...html.matchAll(/data-inbox-category(?:="[^"]*")?[^>]*>([^<]*)/g)].map((m) => m[1].trim())
      ssr.rows = (html.match(/<li[^>]*data-inbox-item/g) ?? []).length
      ssr.title = /Bob Silva replied to your post/.test(html)
    }
    if (path === '/settings/notifications') ssr.prefs = html.includes('data-inbox-preferences') && html.includes('data-inbox-hours-switch')
    a.consoleLines.length = 0
    await a.page.goto(`${BASE}${path}`)
    await hydrated(a.page)
    const live = await a.page.evaluate(() => ({
      bellName: document.querySelector('header [data-inbox-bell]')?.getAttribute('aria-label'),
      bellTag: document.querySelector('header [data-inbox-bell]')?.tagName,
      tabs: [...document.querySelectorAll('[data-inbox-page] [data-inbox-tab]')].map((x) => x.childNodes[0]?.textContent?.trim()),
      rows: document.querySelectorAll('[data-inbox-page] li[data-inbox-item]').length,
    }))
    await sleep(1500)
    const warns = vueWarnings(a.consoleLines), errs = errorsOf(a.consoleLines)
    const okSsr = ssr.bellName === c.bell && ssr.badge && (path !== '/notifications' || (ssr.page && ssr.rows === 3 && ssr.title && JSON.stringify(ssr.tabs) === JSON.stringify(c.tabs) && ssr.chips.length === 3 && (!c.chips || JSON.stringify(ssr.chips) === JSON.stringify(c.chips)))) && (path !== '/settings/notifications' || ssr.prefs)
    record(`V1 [${c.locale}] ${path}: server HTML (bell count + name${path === '/notifications' ? ', tabs, chips, first page' : ''})`, okSsr, ssr)
    record(`V1 [${c.locale}] ${path}: hydrated on the dev build, no Vue hydration warning, no console error; live bell = server bell`, warns.length === 0 && errs.length === 0 && live.bellName === ssr.bellName && live.bellTag === 'BUTTON', { live, warns, errs })
  }
  // A first page with no tz cookie: the server renders in its own zone, the browser in its own.
  // one row 3 days ago at 01:30 UTC: another day in São Paulo (and another time everywhere)
  const d = new Date(Date.now() - 3 * 86400000); const old = `${d.toISOString().slice(0, 10)} 01:30:00`
  sql("update inbox_notifications set created_at = ? where id = (select min(id) from inbox_notifications where notifiable_id = '1')", old)
  await a.ctx.clearCookies({ name: 'tz' })
  a.consoleLines.length = 0
  const html = await (await a.ctx.request.get(`${BASE}/notifications`)).text()
  const ssrTime = [...html.matchAll(/<time[^>]*>([^<]*)</g)].map((m) => m[1]).concat([...html.matchAll(/data-inbox-day="([^"]*)"/g)].map((m) => m[1]))
  await a.page.goto(`${BASE}/notifications`)
  await hydrated(a.page)
  await sleep(1500)
  const liveTime = await a.page.evaluate(() => [...document.querySelectorAll('[data-inbox-page] time')].map((t) => t.textContent).concat([...document.querySelectorAll('[data-inbox-day]')].map((x) => x.getAttribute('data-inbox-day'))))
  const warns = vueWarnings(a.consoleLines)
  record(`V1 [${c.locale}] /notifications without the tz cookie (server zone ≠ browser zone ${c.tz}): no hydration warning (data-allow-mismatch), the browser's zone shown (pt: the 01:30 UTC row's day heading moves to the previous day in São Paulo)`, warns.length === 0 && (c.locale === 'en' || JSON.stringify(ssrTime) !== JSON.stringify(liveTime)), { ssrTime, liveTime, warns })
  await a.ctx.close()
}
await browser.close()
process.exit(summary() ? 1 : 0)

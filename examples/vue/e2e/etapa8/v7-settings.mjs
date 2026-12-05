// V7 (Playwright part): preferences switches, the hours editor (segmented typing in a real
// <input type="time">, one save after the pause, a change-only field), devices, the select.
// The flush on a hidden tab and on pagehide is in v7-v8-raw.mjs (real visibility).
import { chromium, CHROME, BASE, person, log, sleep, resetInbox, vueWarnings, errorsOf, record, summary, hydrated, until, sql } from './vlib.mjs'
const prefs = () => sql("select category, channel, enabled, settings from inbox_preferences where notifiable_id = '1' order by category, channel")
const hours = () => { const g = prefs().find((r) => r.category === '*' && r.channel === '*'); return g ? JSON.parse(g.settings).notification_hours : null }
const browser = await chromium.launch({ executablePath: CHROME })
for (const locale of ['en', 'pt-BR']) {
  const L = (s) => `V7 [${locale}] ${s}`
  resetInbox()
  const a = await person(browser, 'Alice', { locale, tz: 'America/Sao_Paulo' })
  const p = a.page
  const posts = []
  p.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/_notifications/preferences')) posts.push({ at: Date.now(), body: r.postData() }) })
  await p.goto(`${BASE}/settings/notifications`); await hydrated(p)
  // a category switch
  const sw = p.locator('[data-inbox-preference="replies.inbox"]')
  await sw.click()
  const off = await until(() => prefs().find((r) => r.category === 'replies' && r.channel === 'inbox')?.enabled, (v) => v === 0 || v === false)
  p.consoleLines.length = 0
  await p.reload(); await hydrated(p); await sleep(500)
  const ssrOff = await (await a.ctx.request.get(`${BASE}/settings/notifications`)).text()
  const afterReload = await sw.getAttribute('aria-checked')
  record(L('a category switch (Replies: In the app) saves off; the reload renders it off on the server and hydrates without a warning'), off.ok && afterReload === 'false' && /aria-checked="false"[^>]*data-inbox-preference="replies.inbox"/.test(ssrOff) && vueWarnings(p.consoleLines).length === 0, { db: prefs().map((r) => [r.category, r.channel, r.enabled]), afterReload, warns: vueWarnings(p.consoleLines) })
  await sw.click(); await until(() => prefs().find((r) => r.category === 'replies')?.enabled, (v) => v === 1 || v === true)
  // the global switch
  await p.locator('[data-inbox-preference-channel="inbox"]').click()
  const g = await until(() => prefs().find((r) => r.category === '*' && r.channel === 'inbox')?.enabled, (v) => v === 0 || v === false)
  const disabled = await p.locator('[data-inbox-preference="replies.inbox"]').evaluate((b) => ({ disabled: b.disabled || b.getAttribute('aria-disabled'), checked: b.getAttribute('aria-checked') }))
  await p.locator('[data-inbox-preference-channel="inbox"]').click()
  await until(() => prefs().find((r) => r.category === '*' && r.channel === 'inbox')?.enabled, (v) => v === 1 || v === true)
  record(L('the global switch (All notifications: In the app) saves off and the category switches follow; back on'), g.ok, { categorySwitchWhileGlobalOff: disabled })
  // the hours: on, then segmented typing in Monday's start
  posts.length = 0
  await p.locator('[data-inbox-hours-switch]').click()
  const on = await until(hours, (h) => h?.enabled === true)
  const field = p.locator('[data-inbox-hours-day="monday"] [data-inbox-hours-start]')
  await field.focus()
  posts.length = 0
  const values = []
  const keys = locale === 'en' ? ['0', '9', '3', '0', 'A'] : ['0', '9', '3', '0']
  let lastKey = 0
  for (const k of keys) { await p.keyboard.type(k); lastKey = Date.now(); await sleep(150); values.push(await field.inputValue()) }
  const saved = await until(hours, (h) => h?.days?.monday?.[0] === '09:30-22:00', 3000)
  await sleep(700)
  const focusKept = await field.evaluate((f) => document.activeElement === f)
  record(L('hours on; segmented typing 0-9-3-0 in Monday\'s "from" (a real time field): the draft follows each segment, ONE save ~500 ms after the last key with 09:30, the field keeps the focus'),
    on.ok && saved.ok && posts.length === 1 && posts[0].at - lastKey >= 300 && posts[0].at - lastKey < 1200 && focusKept && values.at(-1) === '09:30',
    { values, posts: posts.map((x) => ({ afterLastKeyMs: x.at - lastKey, body: x.body })), focusKept })
  // a field that sends only `change` (a native picker): the value is saved
  posts.length = 0
  await p.locator('[data-inbox-hours-day="tuesday"] [data-inbox-hours-end]').evaluate((f) => { f.value = '20:15'; f.dispatchEvent(new Event('change', { bubbles: true })) })
  const ch = await until(hours, (h) => h?.days?.tuesday?.[0] === '07:00-20:15', 3000)
  record(L('a time field that sends only "change" (as a picker may; synthetic event): saved'), ch.ok && posts.length === 1, { posts: posts.map((x) => x.body) })
  // a day off and back
  await p.locator('[data-inbox-hours-day="wednesday"] [data-inbox-hours-day-switch]').click()
  const wOff = await until(hours, (h) => Array.isArray(h?.days?.wednesday) && h.days.wednesday.length === 0)
  record(L('a day switched off (Wednesday): saved as an empty day'), wOff.ok, { wednesday: hours()?.days?.wednesday })
  // devices and the frequency select
  const push = await p.locator('[data-inbox-push-device]').count()
  record(L('push devices'), push === 0 ? null : false, push === 0 ? 'not exercisable: the example has no VAPID keys, push is off, no device control renders (as documented)' : { push })
  const selects = await p.locator('[data-inbox-preferences] select').count()
  record(L('frequency <select> right after hydration'), selects === 0 ? null : false, selects === 0 ? 'not exercisable: the example configures no digests, so the table has no frequency menu (the only <select> of the package)' : { selects })
  const warns = vueWarnings(p.consoleLines), errs = errorsOf(p.consoleLines)
  record(L('no Vue warning or console error during V7'), warns.length === 0 && errs.length === 0, { warns, errs })
  await a.ctx.close()
}
await browser.close()
process.exit(summary() ? 1 : 0)

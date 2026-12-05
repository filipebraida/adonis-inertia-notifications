// V8 (hidden tab, real visibility through the DevTools protocol) and V7's flush of the hours
// editor's pending edit when the tab is hidden and on pagehide.
// Alice's tabs run in a full Chromium (new headless) over the raw protocol: a background tab of
// the window is really hidden (document.visibilityState, timers throttled). Bob sends from Playwright.
import { chromium, CHROME, BASE, person, post, log, sleep, resetInbox, record, summary, until, sql } from './vlib.mjs'
import { rawChrome } from './rawlib.mjs'
const PORT = Number(process.env.E2E_RAW_PORT ?? 9341)
const CLOCK_WAIT = Number(process.env.E2E_CLOCK_WAIT ?? 70000)
resetInbox()
const pw = await chromium.launch({ executablePath: CHROME })
const bob = await person(pw, 'Bob')
const alicePw = await person(pw, 'Alice')
const cookies = await alicePw.ctx.cookies()
await alicePw.ctx.close()
const hours = () => { const g = sql("select settings from inbox_preferences where notifiable_id = '1' and category = '*' and channel = '*'")[0]; return g ? JSON.parse(g.settings).notification_hours : null }
const R = await rawChrome(PORT)
log('raw chrome', R.version)
// counters in the page: DOM changes of the times and the bell, the title, timers fired
const SPY = `
  window.__E2E_ALERTS = { titleCount: true };
  window.__spy = { timeChanges: [], bellChanges: [], titles: [], vis: [] };
  document.addEventListener('visibilitychange', () => window.__spy.vis.push([Date.now(), document.visibilityState]));
  addEventListener('DOMContentLoaded', () => {
    new MutationObserver(() => window.__spy.titles.push([Date.now(), document.title])).observe(document.head, { childList: true, subtree: true, characterData: true });
    new MutationObserver((ms) => { for (const m of ms) { const el = m.target.nodeType === 3 ? m.target.parentElement : m.target; if (el?.closest?.('time')) window.__spy.timeChanges.push([Date.now(), el.closest('time').textContent]); if (el?.closest?.('[data-inbox-bell]') || (m.type === 'attributes' && m.target.hasAttribute?.('data-inbox-bell'))) window.__spy.bellChanges.push([Date.now(), document.querySelector('header [data-inbox-bell]')?.getAttribute('aria-label')]) } })
      .observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['aria-label'] })
  })
`
try {
  await R.setCookies(cookies)
  const O = await R.openTab('O', 'data:text/html,<title>Another page</title><h1>another page</h1>')
  // ---- V8a: hidden tab, arrivals
  // on / (no list in view: the rows stay unseen, so the bell keeps its count on return)
  const A = await R.openTab('A', `${BASE}/`, { init: [SPY], network: true })
  await R.activate(A); await sleep(2500)
  const v0 = await R.read(A, 'document.visibilityState')
  await R.activate(O); await sleep(1500)
  const v1 = await R.read(A, 'document.visibilityState')
  const hiddenAt = Date.now()
  const reqMark = A.requests.length
  await post(bob.page, '/e2e/send', {}); await sleep(300); await post(bob.page, '/e2e/send', {})
  await sleep(4000)
  const whileHidden = await R.read(A, '({ title: document.title, bell: document.querySelector("header [data-inbox-bell]")?.getAttribute("aria-label"), vis: document.visibilityState })')
  const hiddenReqs = A.requests.slice(reqMark).map((r) => `${r.method} ${r.url.replace(BASE, '')} +${r.at - hiddenAt}`)
  const retMark = A.requests.length
  await R.activate(A)
  const returnedAt = Date.now()
  await sleep(3000)
  const onReturn = await R.read(A, '({ title: document.title, bell: document.querySelector("header [data-inbox-bell]")?.getAttribute("aria-label"), vis: document.visibilityState, spy: window.__spy })')
  const returnReqs = A.requests.slice(retMark).map((r) => `${r.method} ${r.url.replace(BASE, '')} +${r.at - returnedAt}`)
  record('V8a real hidden tab (another tab in front): two arrivals while hidden update the title ("(2) …") and the bell; on return the count is right; requests while hidden and after return are a handful, no burst',
    v0 === 'visible' && v1 === 'hidden' && whileHidden.vis === 'hidden' && /^\(2\)/.test(whileHidden.title) && /2/.test(onReturn.bell ?? '') && /^\(2\)/.test(onReturn.title) && hiddenReqs.length <= 6 && returnReqs.length <= 4,
    { visibility: [v0, v1, whileHidden.vis, onReturn.vis], whileHidden, onReturn: { title: onReturn.title, bell: onReturn.bell }, hiddenReqs, returnReqs, titles: onReturn.spy.titles.map(([t, s]) => [t - hiddenAt, s]) })
  // ---- V8b: the minute clock while hidden, read on return
  resetInbox()
  await post(bob.page, '/e2e/send', {})
  await R.navigate(A, `${BASE}/notifications`); await sleep(2500)
  const t0 = await R.read(A, '[...document.querySelectorAll("[data-inbox-page] time")].map((t) => t.textContent)')
  await R.read(A, '(window.__spy.timeChanges = [], window.__spy.bellChanges = [], 1)')
  const m2 = A.requests.length
  await R.activate(O)
  const hid = Date.now()
  log(`hidden for ${CLOCK_WAIT} ms (minute clock)`)
  await sleep(CLOCK_WAIT)
  const hiddenText = await R.read(A, '({ times: [...document.querySelectorAll("[data-inbox-page] time")].map((t) => t.textContent), vis: document.visibilityState, changes: window.__spy.timeChanges })')
  await R.activate(A)
  const back = Date.now()
  const after = await until(() => R.read(A, '[...document.querySelectorAll("[data-inbox-page] time")].map((t) => t.textContent)'), (v) => v.some((x) => /minute/.test(x)), 3000, 20)
  const afterMs = Date.now() - back
  await sleep(2000)
  const spy = await R.read(A, 'window.__spy.timeChanges')
  const reqs = A.requests.slice(m2).map((r) => `${r.method} ${r.url.replace(BASE, '')} +${r.at - hid}`)
  record(`V8b the minute clock: a "Just now" row, the tab hidden ${Math.round(CLOCK_WAIT / 1000)} s (the text does not tick while hidden), on return the clock reads the time at once ("1 minute ago" within ~${afterMs} ms), one change, no burst of timers or requests`,
    hiddenText.vis === 'hidden' && t0[0] === 'Just now' && hiddenText.changes.length === 0 && after.ok && afterMs < 1500 && spy.length <= 2 && reqs.length <= 3,
    { before: t0, whileHidden: hiddenText, after: after.v, afterMs, timeChangesAfterReturn: spy.map(([t, s]) => [t - back, s]), requests: reqs })
  // ---- V7: the hours editor's pending edit flushes when the tab is hidden, and on pagehide
  resetInbox()
  const S = await R.openTab('S', `${BASE}/settings/notifications`, { network: true })
  await R.activate(S); await sleep(2500)
  await R.read(S, 'document.querySelector("[data-inbox-hours-switch]").click()')
  await until(hours, (h) => h?.enabled === true)
  await sleep(300)
  const typeInto = async (sel, digits) => {
    await R.read(S, `document.querySelector('${sel}').focus()`)
    // sent back to back (no wait per key), so the typing takes far less than the 500 ms pause
    await Promise.all(digits.map((d) => R.key(S, d, d)))
  }
  const s1 = S.requests.length
  await typeInto('[data-inbox-hours-day="monday"] [data-inbox-hours-end]', ['0', '9', '1', '5', 'P'])
  const typed = Date.now()
  const hideAt = Date.now()
  await R.activate(O)
  const flushed = await until(hours, (h) => h?.days?.monday?.[0] === '07:00-21:15', 3000, 10)
  const flushReq = S.requests.slice(s1).filter((r) => r.method === 'POST').map((r) => ({ afterHideMs: r.at - hideAt, afterTypeMs: r.at - typed }))
  record('V7 a pending hours edit is saved as the tab is hidden (flush, before the 500 ms pause ends)', flushed.ok && flushReq.length === 1 && flushReq[0].afterHideMs >= 0 && flushReq[0].afterHideMs < 300 && flushReq[0].afterTypeMs < 450, { monday: hours()?.days?.monday, posts: flushReq })
  await R.activate(S); await sleep(500)
  const s2 = S.requests.length
  await typeInto('[data-inbox-hours-day="tuesday"] [data-inbox-hours-end]', ['0', '8', '4', '5', 'P'])
  const typed2 = Date.now()
  await R.navigate(S, 'data:text/html,<title>left</title>')
  const left = await until(hours, (h) => h?.days?.tuesday?.[0] === '07:00-20:45', 3000, 10)
  const leftMs = Date.now() - typed2
  const leaveReq = S.requests.slice(s2).filter((r) => r.method === 'POST').map((r) => ({ afterTypeMs: r.at - typed2, url: r.url.replace(BASE, '') }))
  record('V7 a pending hours edit is saved as the page is left (pagehide flush): the server has it', left.ok, { tuesday: hours()?.days?.tuesday, savedWithinMsOfTheLastKey: leftMs, postsSeenByTheProtocol: leaveReq, note: 'the page was gone right after the keys: no 500 ms timer could run' })
  const errs = [...A.console, ...S.console].filter((c) => c.type === 'error' || c.type === 'pageerror' || /\[Vue warn\]/.test(c.text))
  record('V8/V7 raw run: no Vue warning or console error', errs.length === 0, errs)
} finally {
  await R.close()
  await pw.close()
}
process.exit(summary() ? 1 : 0)

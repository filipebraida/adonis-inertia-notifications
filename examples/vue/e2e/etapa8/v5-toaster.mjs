// V5: the Toaster above a modal <dialog>; the error toast of a request that fails; flash toasts.
import { chromium, CHROME, BASE, person, post, log, sleep, resetInbox, vueWarnings, errorsOf, record, summary, hydrated, until, itemsOf, ALICE } from './vlib.mjs'
const browser = await chromium.launch({ executablePath: CHROME })
const toastInfo = (p) => p.evaluate(() => [...document.querySelectorAll('[data-toast-id]')].map((t) => {
  const r = t.getBoundingClientRect()
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
  return { text: t.textContent.trim().slice(0, 80), type: t.getAttribute('data-type'), inDialog: !!t.closest('dialog'), hit: !!hit && t.contains(hit), rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] }
}))
for (const locale of ['en', 'pt-BR']) {
  const L = (s) => `V5 [${locale}] ${s}`
  resetInbox()
  const bob = await person(browser, 'Bob', { locale })
  // flash toast: Bob's real Send form (redirect back with toast.success)
  await bob.page.getByRole('button', { name: 'Send a reply to the other user' }).click()
  const flash = await until(() => toastInfo(bob.page), (t) => t.some((x) => /Sent to Alice Martin/.test(x.text)), 5000)
  record(L('a flash toast from the server (the Send form\'s redirect) shows after the Inertia visit'), flash.ok, flash.v)
  await post(bob.page, '/e2e/send', { n: 2 })
  const a = await person(browser, 'Alice', { locale })
  const p = a.page
  // 1. a toast raised inside an open modal dialog shows above it and is usable
  await p.goto(`${BASE}/e2e/dialog`); await hydrated(p)
  await p.locator('[data-e2e="open"]').click()
  await p.locator('[data-e2e="toast"]').click()
  const t1 = await until(() => toastInfo(p), (t) => t.some((x) => /E2E from the dialog/.test(x.text) && x.hit), 3000)
  const host = await p.evaluate(() => document.querySelector('[data-toaster]')?.closest('dialog') !== null)
  // its dismiss button works (a click inside the top layer)
  const dismiss = p.locator('[data-toast-id] button[aria-label]').last()
  await dismiss.click().catch(() => {})
  const t1b = await until(() => toastInfo(p), (t) => !t.some((x) => /E2E from the dialog/.test(x.text)), 4000)
  record(L('toast raised inside a showModal() dialog: the toaster host moves into the dialog, the toast is drawn above it (hit test) and its dismiss button works'), t1.ok && host && t1b.ok, { toasts: t1.v, hostInDialog: host })
  await p.locator('[data-e2e="close"]').click()
  await sleep(200)
  const back = await p.evaluate(() => document.querySelector('[data-toaster]')?.closest('dialog') === null)
  record(L('dialog closed: the toaster host is back outside the dialog'), back, {})
  // 2. a request that fails (the read answers 500 after 800 ms) while a modal dialog opens: error toast above it, rollback
  await p.goto(`${BASE}/`); await hydrated(p)
  await p.locator('main li button', { hasText: 'Mark as read' }).first().waitFor()
  let failed = 0
  await p.route(/\/_notifications\/[^/]+\/read$/, async (route) => { failed++; await sleep(800); await route.fulfill({ status: 500, body: 'boom' }) })
  const before = itemsOf(ALICE).filter((r) => !r.read_at).length
  await p.locator('main li button', { hasText: 'Mark as read' }).first().click()
  await p.evaluate(() => { const d = document.createElement('dialog'); d.setAttribute('data-e2e', 'late-dialog'); d.innerHTML = '<p>Modal</p><input aria-label="x">'; document.body.append(d); d.showModal() })
  const t2 = await until(() => toastInfo(p), (t) => t.some((x) => x.type === 'error' && x.inDialog && x.hit), 6000)
  const unreadAfter = itemsOf(ALICE).filter((r) => !r.read_at).length
  const summaryText = await p.locator('main').textContent()
  record(L('a read that fails (500) while a modal dialog is open: one error toast, inside the dialog and above it (hit test); the read rolls back'), t2.ok && failed === 1 && unreadAfter === before && t2.v.filter((x) => x.type === 'error').length === 1, { toasts: t2.v, requests: failed, unreadBefore: before, unreadAfter, summary: /2 unread/.test(summaryText) })
  await p.evaluate(() => document.querySelector('[data-e2e="late-dialog"]').close())
  // 3. the same failure from the open panel: the panel's banner tells it, no toast
  await p.locator('header [data-inbox-bell]').click()
  const panel = p.locator('[data-inbox-panel]:popover-open')
  await panel.locator('li[data-inbox-item]').first().waitFor()
  await sleep(4500) // let the first error toast leave
  const nBefore = (await toastInfo(p)).filter((x) => x.type === 'error').length
  const it = panel.locator('li[data-inbox-item]').first()
  await it.hover(); await it.locator('[data-inbox-toggle-read]').click()
  const banner = await until(() => panel.locator('[data-inbox-action-error]').count(), (n) => n === 1, 4000)
  const nAfter = (await toastInfo(p)).filter((x) => x.type === 'error').length
  record(L('the same failure with the panel open: the panel\'s banner says it, no new error toast'), banner.ok && nAfter <= nBefore, { bannerText: banner.ok ? await panel.locator('[data-inbox-action-error]').textContent() : null, errorToastsBefore: nBefore, after: nAfter })
  await p.unroute(/\/_notifications\/[^/]+\/read$/)
  const warns = vueWarnings(p.consoleLines), errs = errorsOf(p.consoleLines).filter((e) => !/status of 500/.test(e.text))
  record(L('no Vue warning; no console error besides the forced 500'), warns.length === 0 && errs.length === 0, { warns, errs })
  await a.ctx.close(); await bob.ctx.close()
}
await browser.close()
process.exit(summary() ? 1 : 0)

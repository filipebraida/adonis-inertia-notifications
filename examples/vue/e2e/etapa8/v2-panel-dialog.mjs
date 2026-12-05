// V2: the panel opens, takes the focus, closes with Escape, follows the bell into a <dialog>
// opened with showModal(); without the Popover API the bell is a link. EN and pt-BR.
import { chromium, CHROME, BASE, person, send, log, sleep, resetInbox, vueWarnings, errorsOf, record, summary, hydrated, focusInfo, until } from './vlib.mjs'
resetInbox()
const browser = await chromium.launch({ executablePath: CHROME })
const bob = await person(browser, 'Bob')
await send(bob.page, 4)
const panelState = (p) => p.evaluate(() => {
  const open = [...document.querySelectorAll('[data-inbox-panel]')].filter((x) => x.matches(':popover-open'))
  const panel = open[0]
  if (!panel) return { open: 0 }
  const r = panel.getBoundingClientRect()
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(40, r.height / 2))
  return { open: open.length, inDialog: !!panel.closest('dialog'), hostParent: panel.parentElement?.parentElement?.tagName, hitInPanel: !!hit && panel.contains(hit), focusInPanel: panel.contains(document.activeElement), rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] }
})
const dialogs = (p) => p.evaluate(() => [...document.querySelectorAll('dialog')].filter((d) => d.open).length)
for (const locale of ['en', 'pt-BR']) {
  const a = await person(browser, 'Alice', { locale })
  const p = a.page
  await p.goto(`${BASE}/e2e/dialog`); await hydrated(p)
  const L = (s) => `V2 [${locale}] ${s}`
  // 1. header bell: opens, focus moves into the panel, Escape closes and returns focus to the bell
  const headerBell = p.locator('header [data-inbox-bell]')
  await headerBell.focus(); await p.keyboard.press('Enter')
  const opened = await until(() => panelState(p), (s) => s.open === 1)
  await p.locator('[data-inbox-panel]:popover-open li[data-inbox-item]').first().waitFor()
  const s1 = await panelState(p)
  await p.keyboard.press('Escape')
  await sleep(200)
  const f1 = await focusInfo(p)
  const s1b = await panelState(p)
  record(L('header bell by keyboard: the panel opens (top layer, hit-testable), focus inside it; Escape closes it and focus returns to the bell'), opened.ok && s1.focusInPanel && s1.hitInPanel && s1b.open === 0 && /data-inbox-bell/.test(f1?.attrs ?? ''), { s1, afterEsc: s1b, focus: f1 })
  // 2. focus leaving the panel (Tab out of the last control) closes it
  await headerBell.click(); await until(() => panelState(p), (s) => s.open === 1)
  await p.locator('[data-inbox-panel]:popover-open li[data-inbox-item]').first().waitFor()
  let tabs = 0, st
  for (; tabs < 60; tabs++) { await p.keyboard.press('Tab'); st = await panelState(p); if (st.open === 0 || !st.focusInPanel) break }
  await sleep(150)
  const s2 = await panelState(p); const f2 = await focusInfo(p)
  record(L('focus held in the panel while tabbing through it; once Tab leaves it the panel closes'), s2.open === 0 && tabs > 3, { tabs, after: s2, focus: f2 })
  // 3. a modal opened while the panel is open closes the panel
  await headerBell.click(); await until(() => panelState(p), (s) => s.open === 1)
  await p.evaluate(() => document.querySelector('[data-e2e="dialog"]').showModal())
  await sleep(200)
  const s3 = await panelState(p)
  record(L('showModal() while the header panel is open: the panel closes'), s3.open === 0 && (await dialogs(p)) === 1, s3)
  // 4. the bell inside the modal dialog: the panel moves into the dialog, above it, Escape closes only the panel
  const dBell = p.locator('[data-e2e="dialog-bell"] [data-inbox-bell]')
  await dBell.click()
  const o4 = await until(() => panelState(p), (s) => s.open === 1 && s.focusInPanel)
  await p.locator('[data-inbox-panel]:popover-open li[data-inbox-item]').first().waitFor({ timeout: 5000 }).catch(() => {})
  const s4 = await panelState(p)
  // an item action works inside (hit test on the first row's read toggle)
  await p.keyboard.press('Escape'); await sleep(200)
  const s4b = await panelState(p), d4b = await dialogs(p), f4 = await focusInfo(p)
  await p.keyboard.press('Escape'); await sleep(200)
  const d4c = await dialogs(p)
  record(L('bell inside a showModal() dialog: the panel is teleported into the dialog and drawn above it (hit test), focus inside; Escape closes only the panel (dialog open, focus on that bell); the next Escape closes the dialog'), o4.ok && s4.inDialog && s4.hitInPanel && s4.focusInPanel && s4b.open === 0 && d4b === 1 && /data-inbox-bell/.test(f4?.attrs ?? '') && d4c === 0, { s4, afterEsc: { panel: s4b, dialogs: d4b, focus: f4 }, afterSecondEsc: d4c })
  // 5. after the dialog closed, the header bell's panel is back on the body (host moved out)
  await headerBell.click(); await until(() => panelState(p), (s) => s.open === 1)
  const s5 = (await until(() => panelState(p), (s) => s.open === 1 && s.focusInPanel)).v
  await p.keyboard.press('Escape')
  record(L('after the dialog closed, the header panel opens in the body again (click: focus moves into the panel on the next frame)'), s5.open === 1 && !s5.inDialog && s5.hitInPanel && s5.focusInPanel, s5)
  // 5b. light dismiss: a click outside closes it
  await sleep(200)
  await headerBell.click(); await until(() => panelState(p), (s) => s.open === 1)
  await p.mouse.click(300, 600); await sleep(200)
  const s5b = await panelState(p)
  record(L('light dismiss: a click on the page outside the panel closes it'), s5b.open === 0, s5b)
  // 5c. narrow screen: the sheet layout
  await p.setViewportSize({ width: 375, height: 700 }); await sleep(200)
  await headerBell.click(); const s5c = (await until(() => panelState(p), (s) => s.open === 1 && s.focusInPanel)).v
  await p.keyboard.press('Escape'); await p.setViewportSize({ width: 1280, height: 800 })
  record(L('narrow screen (375px): the panel is a sheet across the width, inside the viewport'), s5c.open === 1 && s5c.rect[0] >= 0 && s5c.rect[0] + s5c.rect[2] <= 375 && s5c.rect[2] >= 340, s5c)
  const warns = vueWarnings(p.consoleLines), errs = errorsOf(p.consoleLines)
  record(L('no Vue warning or console error during V2'), warns.length === 0 && errs.length === 0, { warns, errs })
  await a.ctx.close()
  // 6. no Popover API (emulated): the bell is a link to /notifications; no hydration warning
  const n = await person(browser, 'Alice', { locale, init: () => { delete HTMLElement.prototype.showPopover; delete HTMLElement.prototype.hidePopover; delete HTMLElement.prototype.togglePopover } })
  n.consoleLines.length = 0
  await n.page.goto(`${BASE}/`); await hydrated(n.page); await sleep(500)
  const link = await n.page.evaluate(() => { const b = document.querySelector('header [data-inbox-bell]'); return { tag: b?.tagName, href: b?.getAttribute('href'), name: b?.getAttribute('aria-label'), panels: document.querySelectorAll('[data-inbox-panel]').length } })
  await n.page.locator('header [data-inbox-bell]').click()
  await n.page.waitForURL(`${BASE}/notifications`, { timeout: 5000 }).catch(() => {})
  record(L('without the Popover API the bell is a link to /notifications (no panel), and it navigates; no Vue warning'), link.tag === 'A' && link.href === '/notifications' && link.panels === 0 && n.page.url() === `${BASE}/notifications` && vueWarnings(n.consoleLines).length === 0, { link, url: n.page.url(), warns: vueWarnings(n.consoleLines) })
  await n.ctx.close()
}
await browser.close()
process.exit(summary() ? 1 : 0)

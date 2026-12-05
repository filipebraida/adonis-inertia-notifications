// Etapa 8 / Task 8 (V9 extras on the kit, React): what Tasks 0-1 moved to the core, checked by hand.
// K1: the D-1 reproduction of the Vue example (tab click + preserveState visit back) on React.
// K2: select two, the selection bar's snooze times, choose one: where the focus lands (panel, page).
// Spawns the throwaway production server (start.sh, :3344). Run on a freshly prepared app_test.
import { chromium, log, record, results, psql, notify, sleep, until, startServer, tab, login } from './lib.mjs'
const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1247/chrome-linux64/chrome`
const BASE = 'http://localhost:3344'
const ADMIN = psql("select id from users where email='admin@repo.com'")
const reset = () => { for (const t of ['inbox_notifications', 'inbox_mutes', 'inbox_digest_items']) psql(`delete from ${t} where notifiable_id='${ADMIN}'`) }
const server = await startServer('start.sh', BASE)
const browser = await chromium.launch({ executablePath: CHROME })
const focusInfo = (p) => p.evaluate(() => { const a = document.activeElement; const li = a?.closest('[data-inbox-item]'); return { tag: a?.tagName, attrs: [...(a?.attributes ?? [])].filter((x) => x.name.startsWith('data-') || x.name === 'aria-label').map((x) => `${x.name}=${x.value}`).join(' ').slice(0, 160), item: li?.getAttribute('data-inbox-id') ?? null, inPanel: !!a?.closest('[data-inbox-panel]'), inPage: !!a?.closest('[data-inbox-page]') } })
try {
  for (const locale of ['en', 'pt']) {
    psql(`update users set locale=${locale === 'pt' ? "'pt'" : 'null'} where email='admin@repo.com'`)
    const ctx = await browser.newContext({ timezoneId: 'UTC', locale: locale === 'pt' ? 'pt-BR' : 'en-US' })
    const p = await tab(ctx, `k8-${locale}`)
    await login(p, BASE, 'admin@repo.com')
    // ---- K1
    reset()
    notify('admin@repo.com', 25, `K1${locale}`)
    psql(`update inbox_notifications set read_at=now() where id in (select id from inbox_notifications where notifiable_id='${ADMIN}' order by created_at desc, id desc limit 3)`)
    const state = () => p.evaluate(() => ({ url: location.pathname + location.search, tab: document.querySelector('[data-inbox-page] [data-inbox-tab][aria-current="page"]')?.getAttribute('data-inbox-tab'), readRows: document.querySelectorAll('[data-inbox-page] li[data-inbox-item][data-read="true"]').length }))
    let bad = 0
    const ends = []
    for (let r = 0; r < 5; r++) {
      await p.goto(`${BASE}/_e2e/page`); await p.waitForFunction(() => !!window.__e2e?.router)
      await p.evaluate(() => window.__e2e.router.visit('/notifications'))
      await p.locator('[data-inbox-page] li[data-inbox-item]').first().waitFor(); await sleep(300)
      await p.locator('[data-inbox-page] [data-inbox-tab="unread"]').click()
      await p.waitForFunction(() => location.search === '?filter=unread')
      await p.evaluate(() => window.__e2e.router.visit('/notifications', { preserveState: true }))
      await p.waitForFunction(() => location.search === '' && document.querySelector('[data-inbox-page] [data-inbox-tab][aria-current="page"]')?.getAttribute('data-inbox-tab') === 'all', null, { timeout: 5000 }).catch(() => {})
      await sleep(300)
      await p.locator('[data-inbox-page] [data-inbox-tab="unread"]').click()
      await p.evaluate(() => window.__e2e.router.visit('/notifications', { preserveState: true }))
      await sleep(1500)
      const s = await state()
      if (s.url === '/notifications' && s.tab === 'unread') bad++
      ends.push(s)
    }
    record(`K1 [${locale}] React list page: tab round trip, then tab click + preserveState visit back to /notifications (5 rounds): url and list agree`, bad === 0, { stuck: bad, ends })
    // ---- K2 in the panel and on the page
    reset()
    notify('admin@repo.com', 6, `K2${locale}`)
    await p.goto(`${BASE}/dashboard`)
    await p.locator('header [data-inbox-bell], [data-inbox-bell]').first().click()
    const panel = p.locator('[data-inbox-panel]:popover-open')
    await panel.locator('li[data-inbox-item]').first().waitFor()
    let ids = await panel.locator('li[data-inbox-item]').evaluateAll((l) => l.map((x) => x.getAttribute('data-inbox-id')))
    for (const id of ids.slice(0, 2)) { const r = panel.locator(`li[data-inbox-id="${id}"]`); await r.hover(); await r.locator('[data-inbox-select]').check() }
    await panel.locator('[data-inbox-selection] [data-inbox-batch="snooze"]').click()
    await panel.locator('[data-inbox-batch-snooze-option]').first().waitFor()
    const fOpen = await focusInfo(p)
    await panel.locator('[data-inbox-batch-snooze-option]').first().click()
    const sn = await until(() => psql(`select count(*) from inbox_notifications where notifiable_id='${ADMIN}' and snoozed_until is not null`), (v) => v === '2', 5000)
    await sleep(400)
    const fAfter = await focusInfo(p)
    const panelOpen = await panel.count()
    record(`K2 [${locale}] panel: select two, the bar's snooze times (focus on the first time), choose one: both snoozed, the panel stays open, the focus lands on a row of the list`, sn.ok && /batch-snooze-option/.test(fOpen.attrs) && panelOpen === 1 && fAfter.inPanel && fAfter.item !== null, { focusOnOpen: fOpen, focusAfter: fAfter })
    await p.keyboard.press('Escape')
    await p.goto(`${BASE}/notifications`)
    await p.locator('[data-inbox-page] li[data-inbox-item]').first().waitFor()
    ids = await p.locator('[data-inbox-page] li[data-inbox-item]').evaluateAll((l) => l.map((x) => x.getAttribute('data-inbox-id')))
    for (const id of ids.slice(0, 2)) { const r = p.locator(`[data-inbox-page] li[data-inbox-id="${id}"]`); await r.hover(); await r.locator('[data-inbox-select]').check() }
    await p.locator('[data-inbox-page] [data-inbox-selection] [data-inbox-batch="snooze"]').click()
    await p.locator('[data-inbox-page] [data-inbox-batch-snooze-option]').first().waitFor()
    const fOpen2 = await focusInfo(p)
    await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter')
    const sn2 = await until(() => psql(`select count(*) from inbox_notifications where notifiable_id='${ADMIN}' and snoozed_until is not null`), (v) => v === '4', 5000)
    await sleep(400)
    const fAfter2 = await focusInfo(p)
    record(`K2 [${locale}] page: the same by keyboard (ArrowDown, Enter): both snoozed, the focus lands on a row of the list`, sn2.ok && /batch-snooze-option/.test(fOpen2.attrs) && fAfter2.inPage && fAfter2.item !== null, { focusOnOpen: fOpen2, focusAfter: fAfter2 })
    await ctx.close()
  }
} finally {
  await browser.close()
  server.kill('SIGTERM'); await server.exited
  psql("update users set locale=null where email='admin@repo.com'")
}
const failed = results.filter((r) => !r.ok).length
log(`SUMMARY ${results.length - failed}/${results.length}`)

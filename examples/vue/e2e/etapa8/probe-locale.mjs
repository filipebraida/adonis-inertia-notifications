import { chromium, CHROME, BASE, person, post, log, sleep, resetInbox, hydrated, vueWarnings } from './vlib.mjs'
resetInbox()
const browser = await chromium.launch({ executablePath: CHROME })
const bob = await person(browser, 'Bob'); await post(bob.page, '/e2e/send', { n: 2 })
const a = await person(browser, 'Alice')
const p = a.page
const T = () => p.evaluate(() => ({ bell: document.querySelector('header [data-inbox-bell]')?.getAttribute('aria-label'), tab: document.querySelector('[data-inbox-page] [data-inbox-tab]')?.childNodes[0]?.textContent, pressed: [...document.querySelectorAll('.locale-switch button')].map((b) => b.textContent.trim() + '=' + b.getAttribute('aria-pressed')), cookie: document.cookie.match(/locale=([^;]*)/)?.[1] }))
for (const path of ['/notifications', '/']) {
  await p.goto(`${BASE}${path}`); await hydrated(p); await sleep(300)
  log(path, 'start', JSON.stringify(await T()))
  for (const b of ['PT-BR', 'EN', 'PT-BR', 'EN']) {
    await p.getByRole('button', { name: b, exact: true }).click(); await sleep(600)
    log(path, 'after', b, JSON.stringify(await T()))
  }
}
log('warns', JSON.stringify(vueWarnings(p.consoleLines)), JSON.stringify(p.consoleLines.filter((l) => l.type !== 'debug')))
await browser.close()

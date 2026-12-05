// Etapa 8 / Task 8: helpers for the Vue example's browser checks (Chromium through Playwright).
// Paths come from the environment, with the Task 8 snapshot worktree as default.
import { createRequire } from 'node:module'
const SCRATCH = process.env.E2E_SCRATCH ?? '/tmp/e2e-scratch'
export const EXAMPLE = process.env.E2E_EXAMPLE ?? `${SCRATCH}/kitwt/adonis-notifications/examples/vue`
const PW = process.env.E2E_PLAYWRIGHT ?? `${SCRATCH}/kitwt/adonisjs-starter-kit/node_modules/.pnpm/playwright@1.64.1/node_modules/playwright/index.mjs`
export const { chromium } = await import(PW)
export const CHROME = process.env.E2E_CHROME ?? `${process.env.HOME}/.cache/ms-playwright/chromium-1247/chrome-linux64/chrome`
export const BASE = process.env.E2E_BASE ?? 'http://localhost:3351'
const require = createRequire(`${EXAMPLE}/package.json`)
const Database = require('better-sqlite3')
export function db() { return new Database(`${EXAMPLE}/tmp/db.sqlite3`) }
export function sql(q, ...args) { const d = db(); try { const s = d.prepare(q); return s.reader ? s.all(...args) : s.run(...args) } finally { d.close() } }

const t0 = Date.now()
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export function log(...a) { console.log(new Date().toISOString().slice(11, 23), ...a) }
export const results = []
export function record(name, ok, detail) {
  results.push({ name, ok: ok === true ? 'PASS' : ok === null ? 'N/A' : 'FAIL', detail })
  log(ok === true ? 'PASS' : ok === null ? 'N/A ' : 'FAIL', name, detail === undefined ? '' : JSON.stringify(detail))
}
export function summary() {
  const p = results.filter((r) => r.ok === 'PASS').length, f = results.filter((r) => r.ok === 'FAIL').length, n = results.filter((r) => r.ok === 'N/A').length
  log(`SUMMARY ${p} passed, ${f} failed, ${n} not exercisable (${results.length})`)
  for (const r of results) if (r.ok !== 'PASS') log('  ', r.ok, r.name)
  return f
}
export async function until(fn, ok = (v) => !!v, ms = 5000, step = 50) {
  const end = Date.now() + ms; let v
  while (Date.now() < end) { try { v = await fn(); if (ok(v)) return { ok: true, v } } catch (e) { v = e.message } await sleep(step) }
  return { ok: false, v }
}

/** A browser context of one person, its language as a cookie, its time zone, its console kept. */
export async function person(browser, who, { locale = 'en', tz = 'UTC', viewport, init } = {}) {
  const ctx = await browser.newContext({ timezoneId: tz, locale: locale === 'pt-BR' ? 'pt-BR' : 'en-US', viewport: viewport ?? { width: 1280, height: 800 } })
  await ctx.addCookies([{ name: 'locale', value: locale, url: BASE }])
  if (init) await ctx.addInitScript(init)
  const page = await ctx.newPage()
  const consoleLines = []
  page.on('console', (m) => consoleLines.push({ type: m.type(), text: m.text() }))
  page.on('pageerror', (e) => consoleLines.push({ type: 'pageerror', text: String(e) }))
  page.consoleLines = consoleLines
  await page.goto(`${BASE}/`)
  await hydrated(page)
  await page.getByRole('button', { name: `Sign in as ${who}` }).click()
  await page.waitForURL(`${BASE}/`)
  await page.getByText(/Signed in as/).waitFor()
  return { ctx, page, consoleLines }
}
export const vueWarnings = (lines) => lines.filter((l) => /\[Vue warn\]|Hydration|hydration/i.test(l.text))
export const errorsOf = (lines) => lines.filter((l) => l.type === 'error' || l.type === 'pageerror')

/** POST with the session's XSRF cookie, from the page (as Inertia's forms do). */
export async function post(page, path, body) {
  return page.evaluate(async ({ path, body }) => {
    const m = document.cookie.match(/XSRF-TOKEN=([^;]+)/)
    const r = await fetch(path, { method: 'POST', headers: { 'X-XSRF-TOKEN': m ? decodeURIComponent(m[1]) : '', 'Content-Type': 'application/json', 'Accept': 'application/json' }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' })
    return r.type === 'opaqueredirect' ? 302 : r.status
  }, { path, body })
}
/** Bob (or Alice) sends a reply to the other one, n times. */
export async function send(page, n = 1) { const s = []; for (let i = 0; i < n; i++) s.push(await post(page, '/send')); return s }

export function resetInbox() {
  const d = db()
  try { for (const t of ['inbox_notifications', 'inbox_mutes', 'inbox_preferences', 'inbox_digest_items', 'inbox_push_subscriptions']) d.prepare(`delete from ${t}`).run() } finally { d.close() }
}
export const ALICE = 1, BOB = 2
export function itemsOf(user) { return sql('select id, category, read_at, archived_at, snoozed_until, group_key, created_at from inbox_notifications where notifiable_id = ? order by id', String(user)) }

export const bell = (page, scope = 'header') => page.locator(`${scope} [data-inbox-bell]`).first()
export const openPanel = (page) => page.locator('[data-inbox-panel]:popover-open')
export async function focusInfo(page) {
  return page.evaluate(() => {
    const a = document.activeElement
    if (!a) return null
    const li = a.closest('[data-inbox-item]')
    return { tag: a.tagName, attrs: [...a.attributes].filter((x) => x.name.startsWith('data-') || x.name === 'aria-label' || x.name === 'role').map((x) => `${x.name}=${x.value}`).join(' '), text: (a.textContent || '').trim().slice(0, 60), item: li?.getAttribute('data-inbox-id') ?? null, inPanel: !!a.closest('[data-inbox-panel]') }
  })
}

/** Waits for Vue to have mounted (hydrated) the Inertia root. */
export async function hydrated(page) {
  await page.waitForFunction(() => !!document.getElementById('app')?.__vue_app__, null, { timeout: 15000 })
}

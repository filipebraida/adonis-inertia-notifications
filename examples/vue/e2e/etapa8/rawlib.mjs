// Etapa 8 / Task 8: a full Chromium (new headless) driven over the raw DevTools protocol, so a
// background tab of a window is really hidden (Playwright keeps its pages "visible").
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { CHROME, sleep } from './vlib.mjs'

export async function rawChrome(port) {
  const dir = mkdtempSync(`${process.env.E2E_PROFILE_DIR ?? tmpdir()}/raw-profile-`)
  const proc = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, '--no-first-run', '--no-sandbox', '--window-size=1280,800', 'about:blank'], { stdio: 'ignore' })
  let version
  for (let i = 0; i < 80 && !version; i++) { try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json() } catch { await sleep(250) } }
  const ws = new WebSocket(version.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let seq = 0
  const pending = new Map()
  const listeners = []
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data)
    if (d.id && pending.has(d.id)) { const { resolve, reject } = pending.get(d.id); pending.delete(d.id); d.error ? reject(new Error(JSON.stringify(d.error))) : resolve(d.result) }
    else if (d.method) for (const l of listeners) l(d)
  }
  const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })) })
  const tabs = {}
  async function openTab(name, url, { init = [], network = false } = {}) {
    const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
    await cdp('Page.enable', {}, sessionId)
    await cdp('Runtime.enable', {}, sessionId)
    for (const source of init) await cdp('Page.addScriptToEvaluateOnNewDocument', { source }, sessionId)
    const t = { targetId, sessionId, name, requests: [], console: [] }
    if (network) await cdp('Network.enable', {}, sessionId)
    listeners.push((d) => {
      if (d.sessionId !== sessionId) return
      if (d.method === 'Network.requestWillBeSent') t.requests.push({ at: Date.now(), method: d.params.request.method, url: d.params.request.url })
      if (d.method === 'Runtime.consoleAPICalled') t.console.push({ type: d.params.type, text: d.params.args.map((a) => a.value ?? a.description ?? '').join(' ') })
      if (d.method === 'Runtime.exceptionThrown') t.console.push({ type: 'pageerror', text: d.params.exceptionDetails?.exception?.description ?? d.params.exceptionDetails?.text })
    })
    await cdp('Page.navigate', { url }, sessionId)
    tabs[name] = t
    return t
  }
  const read = async (t, expr) => JSON.parse((await cdp('Runtime.evaluate', { expression: `(async () => JSON.stringify(${expr}))()`, awaitPromise: true, returnByValue: true, userGesture: false }, t.sessionId)).result.value ?? 'null')
  const activate = async (t) => { await cdp('Target.activateTarget', { targetId: t.targetId }); await sleep(300) }
  const navigate = async (t, url) => cdp('Page.navigate', { url }, t.sessionId)
  const close = async () => { try { ws.close() } catch {} proc.kill('SIGTERM'); await sleep(500); try { proc.kill('SIGKILL') } catch {} rmSync(dir, { recursive: true, force: true }) }
  async function setCookies(cookies) {
    await cdp('Storage.setCookies', { cookies: cookies.map(({ name, value, domain, path, expires, httpOnly, secure, sameSite }) => ({ name, value, domain, path, expires, httpOnly, secure, sameSite })) })
  }
  async function key(t, k, text) {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: k, text, unmodifiedText: text, windowsVirtualKeyCode: text ? text.toUpperCase().charCodeAt(0) : 0 }, t.sessionId)
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, windowsVirtualKeyCode: text ? text.toUpperCase().charCodeAt(0) : 0 }, t.sessionId)
  }
  return { cdp, openTab, read, activate, navigate, close, setCookies, key, version: version.Browser, listeners }
}

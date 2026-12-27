import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname } from 'node:path'

export const BASE = '/adonis-inertia-notifications/'

const TYPES: Record<string, string> = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
}

/** Serves a built site the way GitHub Pages does: `/page` answers with `page.html`. */
export async function serve(dir: string) {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url!, 'http://localhost').pathname)
    const name = path.startsWith(BASE) ? path.slice(BASE.length) || 'index.html' : '404.html'
    for (const [file, status] of [
      [name, 200],
      [`${name}.html`, 200],
      ['404.html', 404],
    ] as const) {
      const body = await readFile(dir + file).catch(() => null)
      if (!body) continue
      res.writeHead(status, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
      res.end(body)
      return
    }
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${BASE}`,
    close: () => {
      server.close()
      server.closeAllConnections()
    },
  }
}

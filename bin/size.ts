// Measures the gzip size a consumer bundles from the client entries.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

import { rolldown } from 'rolldown'

export interface Measure {
  /** What the first screen downloads: the entry and the chunks it imports. */
  total: number
  /** The chunks fetched later, on demand (`import()`). */
  later?: number
  /** The first screen's share of each package or file. */
  byDependency: Record<string, number>
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGE = 'adonis-inertia-notifications'
// tailwind-merge is a peer too: Tailwind apps already bundle it.
const PEERS = /^(react|react-dom|vue|tailwind-merge|@inertiajs\/[^/]+)(\/|$)/

const gzip = (code: string) => gzipSync(code).length

/** The group a bundled module counts under: an npm package or one of the lib's own files. */
function groupOf(id: string): string {
  const path = id.replaceAll('\\', '/')
  const at = path.lastIndexOf('/node_modules/')
  if (at >= 0) {
    const parts = path
      .slice(at + '/node_modules/'.length)
      .replace(/^\.pnpm\/[^/]+\/node_modules\//, '')
      .split('/')
    return parts[0].startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0]
  }
  const build = resolve(root, 'build').replaceAll('\\', '/')
  if (path.startsWith(build + '/')) {
    // Drop the content hash so a rebuild keeps the same group name.
    return `${PACKAGE}/${path.slice(build.length + 1).replace(/-[\w-]{8}\.js$/, '.js')}`
  }
  return 'fixture'
}

export async function measure(entry: string): Promise<Measure> {
  const bundle = await rolldown({
    input: resolve(entry),
    platform: 'browser',
    external: (id) => PEERS.test(id),
    logLevel: 'silent',
  })
  const { output } = await bundle.generate({ format: 'esm', minify: true })
  await bundle.close()

  const chunks = new Map(
    output.flatMap((chunk) => (chunk.type === 'chunk' ? [[chunk.fileName, chunk] as const] : []))
  )
  const initial = new Set<string>()
  const visit = (name: string) => {
    const chunk = chunks.get(name)
    if (!chunk || initial.has(name)) return
    initial.add(name)
    chunk.imports.forEach(visit)
  }
  for (const chunk of chunks.values()) if (chunk.isEntry) visit(chunk.fileName)

  const groups: Record<string, string> = {}
  let all = ''
  let rest = ''
  for (const chunk of chunks.values()) {
    if (!initial.has(chunk.fileName)) {
      rest += chunk.code
      continue
    }
    all += chunk.code
    for (const [id, mod] of Object.entries(chunk.modules)) {
      const key = groupOf(id)
      groups[key] = (groups[key] ?? '') + mod.code
    }
  }
  const byDependency: Record<string, number> = {}
  for (const [key, code] of Object.entries(groups)) {
    if (code) byDependency[key] = gzip(code)
  }
  return { total: gzip(all), ...(rest ? { later: gzip(rest) } : {}), byDependency }
}

const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`
const delta = (bytes: number) => `${bytes < 0 ? '-' : '+'}${kb(Math.abs(bytes))}`

export function compare(
  current: Measure,
  baseline: Measure | undefined,
  limits: { limit: number }
): { ok: boolean; report: string } {
  const ok = current.total <= limits.limit
  const lines = [`total  ${kb(current.total)} (limit ${kb(limits.limit)})${ok ? '' : '  OVER'}`]
  if (current.later) lines.push(`later  ${kb(current.later)} on demand`)
  const names = new Set([
    ...Object.keys(current.byDependency),
    ...Object.keys(baseline?.byDependency ?? {}),
  ])
  for (const name of [...names].sort()) {
    const now = current.byDependency[name] ?? 0
    const before = baseline?.byDependency[name] ?? 0
    const change = baseline && now !== before ? delta(now - before) : kb(now)
    lines.push(`${name}  ${change}`)
  }
  return { ok, report: lines.join('\n') }
}

async function main() {
  const update = process.argv.includes('--update')
  execFileSync('npx', ['tsdown'], { cwd: root, stdio: 'inherit' })

  const limits: Record<string, number> = JSON.parse(
    readFileSync(resolve(root, 'size/limits.json'), 'utf8')
  )
  let baselines: Record<string, Measure> = {}
  try {
    baselines = JSON.parse(readFileSync(resolve(root, 'size/baseline.json'), 'utf8'))
  } catch {
    // No baseline yet.
  }

  const results: Record<string, Measure> = {}
  let ok = true
  for (const name of Object.keys(limits)) {
    const current = await measure(resolve(root, `size/fixtures/${name}.ts`))
    results[name] = current
    const result = compare(current, baselines[name], { limit: limits[name] })
    ok &&= result.ok
    console.log(`\n${name}\n${result.report}`)
  }

  if (update) {
    writeFileSync(resolve(root, 'size/baseline.json'), JSON.stringify(results, null, 2) + '\n')
  }
  process.exit(ok ? 0 : 1)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}

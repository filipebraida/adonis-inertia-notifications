import { fileURLToPath } from 'node:url'

import { normalizePath, type Plugin } from 'vite'

const SITE = normalizePath(fileURLToPath(new URL('../../', import.meta.url)))
const SHARED = /^(vue|@vue\/[^/]+|@inertiajs\/[^/]+|tailwind-merge)(\/|$)/

/**
 * The pages and the linked package live outside site/, where these imports
 * would find no Vue, or a second copy of it. They resolve from site/ instead.
 */
export function fromSite(): Plugin {
  return {
    name: 'docs:from-site',
    enforce: 'pre',
    resolveId(id, importer) {
      if (!importer || importer.startsWith(SITE) || !SHARED.test(id)) return
      return this.resolve(id, SITE + 'package.json', { skipSelf: true })
    },
  }
}

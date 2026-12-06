import { E_INBOX_INVALID_CONFIG } from '../errors.js'

/** What the package uses of luxon. */
export type LuxonModule = typeof import('luxon')

const importLuxon = () => import('luxon')

let importer: () => Promise<LuxonModule> = importLuxon
let loaded: LuxonModule | null = null

export async function loadLuxon(): Promise<LuxonModule> {
  if (loaded !== null) return loaded
  try {
    loaded = await importer()
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code
    if (code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND') {
      throw new E_INBOX_INVALID_CONFIG([
        '"digests" and "notificationHours" need luxon: install luxon ("npm install luxon")',
      ])
    }
    throw new Error('adonis-inertia-notifications: luxon is installed but failed to load', {
      cause: error,
    })
  }
  return loaded
}

/**
 * Luxon, once `loadLuxon()` imported it at boot. Throws before that.
 *
 * @internal
 */
export function luxon(): LuxonModule {
  if (loaded === null) {
    throw new Error('adonis-inertia-notifications: luxon was not loaded at boot')
  }
  return loaded
}

/**
 * Replaces how luxon is imported, for tests that boot without it; `null`
 * restores the real import. Forgets a module already imported.
 *
 * @internal
 */
export function setLuxonImporter(next: (() => Promise<LuxonModule>) | null): void {
  importer = next ?? importLuxon
  loaded = null
}

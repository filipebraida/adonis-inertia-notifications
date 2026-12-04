import { E_INBOX_INVALID_CONFIG } from '../errors.js'

/** What the package uses of luxon. */
export type LuxonModule = typeof import('luxon')

const importLuxon = () => import('luxon')

let importer: () => Promise<LuxonModule> = importLuxon
let loaded: LuxonModule | null = null

/**
 * Imports luxon, an optional peer (decision 10 of Stage 6), once: the
 * provider calls it at boot while digests or notification hours are on,
 * and never otherwise. Without it the boot fails, saying what to install;
 * any other import failure is rethrown with the original as its cause.
 */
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
    // Installed but broken (a bad version, an ESM error): say so, keep the cause.
    throw new Error('adonis-inertia-notifications: luxon is installed but failed to load', {
      cause: error,
    })
  }
  return loaded
}

/**
 * Luxon, once `loadLuxon()` imported it at boot. Throws before that: the
 * time math only runs while digests or notification hours are on, which
 * the boot loaded it for.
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

/**
 * Compile-only mirror of the documentation's rows-to-verify example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import { useNotifications } from 'adonis-inertia-notifications/react'

// #region readme
const { items, verifyFrom, verify } = useNotifications({ view: 'page' })
// The newest row to verify: observe its element, and call verify() when it shows.
const firstToVerify = verifyFrom === null ? undefined : items.find((item) => item.id < verifyFrom)
// #endregion

export { verify, firstToVerify }

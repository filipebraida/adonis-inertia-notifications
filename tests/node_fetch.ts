// Node's own `fetch` (undici) and `AbortController`, kept before the suite's
// DOM (happy-dom, registered by `bin/test.ts`) replaces the globals with its
// own. `bin/test.ts` imports this module first: an ES module's static
// imports are evaluated before its body, so these are Node's.
export const nodeFetch: typeof fetch = globalThis.fetch
export const NodeAbortController: typeof AbortController = globalThis.AbortController

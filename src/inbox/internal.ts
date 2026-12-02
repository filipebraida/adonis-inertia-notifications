/**
 * Keys of the manager's internals that only the package's own tests reach.
 * This module is no entry of the package (see `exports` in package.json
 * and `tsdown.config.ts`), so apps cannot import the symbol, and a method
 * keyed by it is not part of the manager's API.
 */
export const INBOX_TEST_HOOKS: unique symbol = Symbol('adonis-inertia-notifications.testHooks')

/**
 * What `#start/env` gives the documentation's examples (tsconfig.types.json maps
 * it here): an app's `start/env.ts` with the three optional VAPID
 * variables and `APP_URL`. Compile-only.
 */
declare const env: {
  get(key: 'VAPID_PUBLIC_KEY' | 'VAPID_PRIVATE_KEY' | 'VAPID_SUBJECT'): string | undefined
  get(key: 'APP_URL'): string
}
export default env

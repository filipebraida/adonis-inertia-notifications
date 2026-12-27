import type { Plugin } from 'vite'

/**
 * Puts VitePress's reset in a cascade layer. Outside one it wins over every
 * Tailwind class, and takes the padding of the buttons in the demo.
 */
export function baseLayer(): Plugin {
  return {
    name: 'docs:base-layer',
    enforce: 'pre',
    transform(code, id) {
      if (/theme-default\/styles\/base\.css/.test(id)) return `@layer base {\n${code}\n}`
    },
  }
}

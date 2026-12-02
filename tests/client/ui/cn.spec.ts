// Adapted from inertiaui/notifications (js/tailwind.test.ts), MIT, © Protone Media B.V.
import { readFileSync } from 'node:fs'
import { test } from '@japa/runner'

import { cn } from '../../../src/client/ui/cn.ts'

test.group('cn', () => {
  test('drops falsy values and joins the rest', ({ assert }) => {
    assert.equal(cn('a', false, null, undefined, 'b'), 'a b')
  })

  test('resolves a conflict between two colors of our tokens', ({ assert }) => {
    assert.equal(cn('bg-toast-surface', 'bg-toast-border'), 'bg-toast-border')
    assert.equal(cn('text-toast-foreground', 'text-toast-error'), 'text-toast-error')
    assert.equal(cn('border-toast-border', 'border-toast-error'), 'border-toast-error')
  })

  test('replaces the built-in classes a part class conflicts with', ({ assert }) => {
    assert.equal(
      cn('rounded-toast shadow-lg', 'rounded-none shadow-2xl'),
      'rounded-none shadow-2xl'
    )
    assert.equal(cn('bg-toast-surface', 'bg-white'), 'bg-white')
  })

  test('replaces the corners of every radius token of the theme', ({ assert }) => {
    const theme = readFileSync(new URL('../../../theme.css', import.meta.url), 'utf8')
    const radii = [...theme.matchAll(/--radius-([\w-]+):/g)].map(([, name]) => name)
    assert.include(radii, 'toast')
    for (const name of radii) assert.equal(cn(`rounded-${name}`, 'rounded-none'), 'rounded-none')
  })
})

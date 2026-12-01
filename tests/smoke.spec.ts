import { test } from '@japa/runner'
import { stubsRoot } from '../index.js'

test('exports stubsRoot', ({ assert }) => {
  assert.isString(stubsRoot)
})

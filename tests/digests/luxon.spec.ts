import { test } from '@japa/runner'

import { loadLuxon, setLuxonImporter } from '../../src/digests/luxon.ts'

// Task 1 review, M-5: only a missing luxon says "install luxon"; any other
// import failure is rethrown with the original error as its cause.
test.group('digests | loadLuxon', (group) => {
  group.each.teardown(() => setLuxonImporter(null))

  test('a missing module says how to install it', async ({ assert }) => {
    for (const code of ['ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND']) {
      const original = Object.assign(new Error("Cannot find package 'luxon'"), { code })
      setLuxonImporter(async () => {
        throw original
      })
      const error = await loadLuxon().then(
        () => null,
        (reason) => reason
      )
      assert.equal(error?.code, 'E_INBOX_INVALID_CONFIG', code)
      assert.include(error?.message, 'install luxon')
    }
  })

  test('any other failure is rethrown, the original as its cause', async ({ assert }) => {
    const original = new SyntaxError('Unexpected token in luxon')
    setLuxonImporter(async () => {
      throw original
    })
    const error = await loadLuxon().then(
      () => null,
      (reason) => reason
    )
    assert.notInclude(String(error?.message), 'install luxon')
    assert.include(String(error?.message), 'luxon')
    assert.strictEqual(error?.cause, original)
  })
})

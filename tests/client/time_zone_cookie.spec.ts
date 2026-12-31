import { test } from '@japa/runner'

import { rememberTimeZone } from '../../src/client/core/time_zone_cookie.ts'
import { TIME_ZONE_COOKIE } from '../../src/wire.ts'

/** A `document.cookie` that keeps what is written and counts the writes. */
function fakeCookies(initial = '') {
  const jar = new Map(
    initial
      .split('; ')
      .filter(Boolean)
      .map((pair) => pair.split('=') as [string, string])
  )
  const writes: string[] = []
  const doc = {
    get cookie() {
      return [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
    },
    set cookie(line: string) {
      writes.push(line)
      const [pair] = line.split('; ')
      const [k, v] = pair.split('=')
      jar.set(k, v)
    },
  }
  return { doc, writes }
}

test.group('rememberTimeZone', (group) => {
  group.each.setup(() => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'document')
    return () => {
      if (saved) Object.defineProperty(globalThis, 'document', saved)
      else Reflect.deleteProperty(globalThis, 'document')
    }
  })
  const zone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)

  test("writes the browser's zone for a year, for the whole site", ({ assert }) => {
    const { doc, writes } = fakeCookies('other=1')
    Object.defineProperty(globalThis, 'document', { configurable: true, value: doc })
    rememberTimeZone()
    assert.lengthOf(writes, 1)
    assert.match(
      writes[0],
      new RegExp(`^${TIME_ZONE_COOKIE}=${zone}; path=/; max-age=31536000; samesite=lax`)
    )
  })

  test('writes nothing when the cookie already holds the zone', ({ assert }) => {
    const { doc, writes } = fakeCookies(`${TIME_ZONE_COOKIE}=${zone}`)
    Object.defineProperty(globalThis, 'document', { configurable: true, value: doc })
    rememberTimeZone()
    assert.lengthOf(writes, 0)
  })

  test('replaces a zone the browser moved away from', ({ assert }) => {
    const { doc, writes } = fakeCookies(`${TIME_ZONE_COOKIE}=Mars%2FOlympus`)
    Object.defineProperty(globalThis, 'document', { configurable: true, value: doc })
    rememberTimeZone()
    assert.lengthOf(writes, 1)
  })

  test('does nothing when the browser refuses cookies (a sandboxed iframe)', ({ assert }) => {
    const doc = {
      get cookie(): string {
        throw new DOMException('The document is sandboxed.', 'SecurityError')
      },
    }
    Object.defineProperty(globalThis, 'document', { configurable: true, value: doc })
    assert.doesNotThrow(() => rememberTimeZone())
  })

  test('does nothing on the server', ({ assert }) => {
    Reflect.deleteProperty(globalThis, 'document')
    assert.doesNotThrow(() => rememberTimeZone())
  })
})

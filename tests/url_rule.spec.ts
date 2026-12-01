import { test } from '@japa/runner'

import { isRedirectUrl, isSafeUrl } from '../src/url_rule.ts'

test.group('url rule', () => {
  test('links: same-site paths, http(s), mailto and tel', ({ assert }) => {
    for (const url of [
      '/x',
      '/',
      '/a?b=1#c',
      'https://x.y',
      'HTTP://x.y/a',
      'mailto:a@b.c',
      'tel:+5521999999999',
    ]) {
      assert.isTrue(isSafeUrl(url), url)
    }
  })

  test('links: anything else is refused', ({ assert }) => {
    for (const url of [
      null,
      undefined,
      '',
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      'data:text/html,x',
      'vbscript:x',
      'file:///etc/passwd',
      '//evil.com',
      '/\\evil.com',
      '\\\\evil.com',
      '/\t/evil.com',
      ' /x',
      '/a\nb',
      '/a\u0000b',
      '/a\u007fb',
      'invoices/1',
      '?x=1',
      '#top',
    ]) {
      assert.isFalse(isSafeUrl(url), JSON.stringify(url))
    }
  })

  test('redirects: only same-site paths and http(s)', ({ assert }) => {
    for (const url of ['/x', 'https://x.y', 'http://x.y/a']) {
      assert.isTrue(isRedirectUrl(url), url)
    }
    for (const url of ['mailto:a@b.c', 'tel:+1', '//evil.com', 'javascript:x', null, '']) {
      assert.isFalse(isRedirectUrl(url), String(url))
    }
  })
})

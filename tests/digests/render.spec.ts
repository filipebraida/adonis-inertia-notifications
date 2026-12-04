import { test } from '@japa/runner'

import {
  buildDigest,
  digestTime,
  renderDigestMail,
  type DigestSource,
} from '../../src/digests/render.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import type { Translator } from '../../src/i18n.js'
import type { InboxDigest } from '../../src/types.js'

/**
 * The digest's content and its default mail (Task 6 of Stage 6), after the
 * reference's `REF/src/Notifications/NotificationDigest.php` and its views
 * (`REF/resources/views/mail/digest.blade.php`, `digest-text.blade.php`):
 * sections in the order of the config, newest first, absolute links, the
 * times in the owner's zone and locale, every value escaped in the HTML.
 */

const NOW = new Date('2027-01-14T11:00:00.000Z')
const CATEGORIES = {
  billing: { label: 'Billing' },
  team: { label: 'Team' },
  product: { label: 'Product updates' },
}
const LINKS = {
  url: 'https://app.acme.test/sub/',
  inboxUrl: '/notifications',
  preferencesUrl: 'https://other.acme.test/settings',
}

function source(
  id: string,
  category: string | null,
  at: string,
  build: (message: InboxMessage) => InboxMessage = (m) => m
): DigestSource {
  const message = build(InboxMessage.make(`Item ${id}`).type('test'))
  return { id, category, data: message.toData(), row: null, group: null, at: new Date(at) }
}

function digestOf(
  entries: DigestSource[],
  options: { translator?: Translator; locale?: string | null; links?: Partial<typeof LINKS> } = {}
): InboxDigest {
  return buildDigest({
    owner: { type: 'users', id: '1', tenantId: null },
    channel: 'mail',
    entries,
    categories: CATEGORIES,
    links: { ...LINKS, ...options.links },
    translator: options.translator ?? null,
    locale: options.locale ?? null,
    zone: 'America/Sao_Paulo',
    now: NOW,
  })
}

/** A translator with a few messages, formatting `{name}` only (no plurals needed). */
function translator(messages: Record<string, string>): Translator {
  const fill = (text: string, values: Record<string, unknown> = {}) =>
    text.replace(/\{(\w+)\}/g, (m, name: string) => (name in values ? String(values[name]) : m))
  return {
    hasMessage: (key) => Object.hasOwn(messages, key),
    formatMessage: (key, values) => fill(messages[key], values as Record<string, unknown>),
    // Like intl-messageformat on our fallbacks: a plural of `count`.
    formatRawMessage: (text, values) =>
      fill(
        text.replace(
          /\{count, plural, one \{# ([^}]*)\} other \{# ([^}]*)\}\}/,
          (_m, one: string, other: string) =>
            `${(values as { count: number }).count} ${(values as { count: number }).count === 1 ? one : other}`
        ),
        values as Record<string, unknown>
      ),
  }
}

test.group('digest | content', () => {
  // Fails if sections follow the arrival order rather than the config's,
  // a section lists oldest first, or notifications without a category are not last.
  test('sections in the order of the config, newest first, without a category last', ({
    assert,
  }) => {
    const digest = digestOf([
      source('a', 'product', '2027-01-14T09:00:00Z'),
      source('b', null, '2027-01-14T09:30:00Z'),
      source('c', 'billing', '2027-01-14T08:00:00Z'),
      source('d', 'billing', '2027-01-14T10:00:00Z'),
      source('e', 'unknown', '2027-01-14T10:00:00Z'),
    ])
    assert.deepEqual(
      digest.sections.map((s) => [s.category, s.label, s.items.map((i) => i.id)]),
      [
        ['billing', 'Billing', ['d', 'c']],
        ['product', 'Product updates', ['a']],
        ['unknown', 'unknown', ['e']],
        [null, 'Other', ['b']],
      ]
    )
    assert.equal(digest.count, 5)
    assert.equal(digest.subject, 'You have 5 new notifications')
    assert.equal(digest.lead, '2 in Billing, 1 in Product updates, 1 in unknown, and 1 in Other')
    assert.deepEqual(digest.channels, ['mail'])
    assert.equal(digest.timezone, 'America/Sao_Paulo')
  })

  // Fails if the subject is not a plural, or a single section gets a lead.
  test('one notification: the singular subject and no lead', ({ assert }) => {
    const digest = digestOf([source('a', 'billing', '2027-01-14T09:00:00Z')])
    assert.equal(digest.subject, 'You have 1 new notification')
    assert.isNull(digest.lead)
  })

  // Fails if links stay relative, lose the base's path, or an unsafe one is kept.
  test('links are absolute from digests.url, keeping its path', ({ assert }) => {
    const digest = digestOf([
      source('a', 'billing', '2027-01-14T09:00:00Z', (m) =>
        m.url('/invoices/7').actor({ name: 'sophie  van dijk', avatar: '/avatars/s.png' })
      ),
      source('b', 'billing', '2027-01-14T08:00:00Z', (m) =>
        m.url('https://docs.acme.test/x').actor({ name: 'Ana', avatar: 'javascript:alert(1)' })
      ),
      source('c', 'billing', '2027-01-14T07:00:00Z', (m) => m.url('javascript:alert(1)')),
    ])
    const [a, b, c] = digest.sections[0].items
    assert.equal(a.url, 'https://app.acme.test/sub/invoices/7')
    assert.equal(a.avatar, 'https://app.acme.test/sub/avatars/s.png')
    assert.equal(a.initials, 'SV')
    assert.equal(a.actors, 'sophie  van dijk')
    assert.equal(b.url, 'https://docs.acme.test/x')
    assert.isNull(b.avatar)
    assert.equal(b.initials, 'A')
    assert.isNull(c.url)
    assert.isNull(c.actors)
    assert.isNull(c.initials)
    assert.equal(digest.inboxUrl, 'https://app.acme.test/sub/notifications')
    assert.equal(digest.preferencesUrl, 'https://other.acme.test/settings')
  })

  // Fails if a time is written in the server's zone, or not as the mail shows it.
  test('times in the owner zone: today the hour, this week the weekday, older the date', ({
    assert,
  }) => {
    const digest = digestOf([
      source('today', 'billing', '2027-01-14T10:30:00Z'),
      source('week', 'billing', '2027-01-12T18:00:00Z'),
      source('old', 'billing', '2026-12-20T18:00:00Z'),
    ])
    const [today, week, old] = digest.sections[0].items
    assert.equal(today.time, '7:30 AM')
    assert.equal(today.at, '2027-01-14T10:30:00.000Z')
    assert.equal(week.time, 'Tue 3:00 PM')
    assert.equal(old.time, 'Dec 20, 2026')
  })

  // Fails if the locale does not reach the time, or an unknown locale throws.
  test('the time in the locale, and an unusable locale falls back to English', ({ assert }) => {
    const at = new Date('2027-01-14T10:30:00Z')
    assert.equal(
      digestTime(new Date('2027-01-14T18:30:00Z'), NOW, 'America/Sao_Paulo', 'pt-BR'),
      '15:30'
    )
    assert.equal(digestTime(at, NOW, 'Asia/Kolkata', 'en'), '4:00 PM')
    assert.equal(digestTime(at, NOW, 'America/Sao_Paulo', 'not a locale!'), '7:30 AM')
  })

  // Fails if a translated text is not used, or a key reaches the mail untranslated.
  test('texts in the translator language, never a key', ({ assert }) => {
    const pt = translator({
      'inbox.digest_subject': 'Você tem {count} notificações novas',
      'inbox.digest_view_all': 'Ver todas',
      'Billing': 'Cobrança',
    })
    const digest = digestOf(
      [source('a', 'billing', '2027-01-14T09:00:00Z'), source('b', 'team', '2027-01-14T09:00:00Z')],
      { translator: pt, locale: 'pt-BR' }
    )
    assert.equal(digest.subject, 'Você tem 2 notificações novas')
    assert.equal(digest.locale, 'pt-BR')
    assert.equal(digest.sections[0].label, 'Cobrança')
    assert.equal(digest.texts.viewAll, 'Ver todas')
    assert.equal(digest.lead, '1 in Cobrança e 1 in Team')
    for (const tr of [pt, translator({}), null]) {
      const mail = renderDigestMail(
        digestOf([source('a', 'billing', '2027-01-14T09:00:00Z')], { translator: tr })
      )
      assert.notMatch(`${mail.subject}${mail.html}${mail.text}`, /inbox\.digest_/)
    }
  })
})

test.group('digest | the default mail', () => {
  // Task 13 (found in the browser, D1): fails if the default mail leaves out
  // who the entry is about. A collapsed row's title ("New invitations to the
  // team") names nobody; the app shows its actors line, and so must the mail.
  test('each entry says its actors, in the HTML and the text', ({ assert }) => {
    const digest = digestOf([
      source('a', 'billing', '2027-01-14T09:00:00Z', (m) =>
        m.actor({ name: 'Ana <Lima>' }).body('Body a')
      ),
      source('b', 'billing', '2027-01-14T09:05:00Z'),
    ])
    const { html, text } = renderDigestMail(digest)
    assert.include(html, 'Ana &lt;Lima&gt;')
    assert.include(text, 'Ana <Lima>')
    assert.equal(html.split('data-digest-actors').length - 1, 1)
  })

  // Fails if any value reaches the HTML unescaped.
  test('every value is escaped in the HTML', ({ assert }) => {
    const digest = digestOf([
      source('a', 'billing', '2027-01-14T09:00:00Z', (m) =>
        m
          .body('<img src=x onerror=alert(1)> & "quoted"')
          .url('/x?a=1&b="2"')
          .actor({ name: '<b>Eve</b>', avatar: 'https://cdn.acme.test/e.png?x="1"' })
      ),
    ])
    digest.sections[0].items[0].title = '<script>alert(1)</script>'
    const { html, text, subject } = renderDigestMail(digest)
    assert.equal(subject, 'You have 1 new notification')
    assert.notInclude(html, '<script>')
    assert.notInclude(html, '<img src=x')
    assert.notInclude(html, '<b>Eve</b>')
    assert.include(html, '&lt;script&gt;alert(1)&lt;/script&gt;')
    assert.include(html, '&lt;img src=x onerror=alert(1)&gt; &amp; &quot;quoted&quot;')
    assert.include(html, 'href="https://app.acme.test/sub/x?a=1&amp;b=&quot;2&quot;"')
    assert.include(html, 'src="https://cdn.acme.test/e.png?x=&quot;1&quot;"')
    // The text part is plain: nothing to escape there.
    assert.include(text, '<script>alert(1)</script>')
  })

  // Fails if the HTML has no dark mode, or loads an image other than the avatars.
  test('dark mode by prefers-color-scheme, and no image but the avatars', ({ assert }) => {
    const digest = digestOf([
      source('a', 'billing', '2027-01-14T09:00:00Z', (m) =>
        m.actor({ name: 'Ana', avatar: 'https://cdn.acme.test/a.png' })
      ),
      source('b', 'billing', '2027-01-14T08:00:00Z', (m) => m.actor({ name: 'Bia' })),
    ])
    const { html } = renderDigestMail(digest)
    assert.include(html, '@media (prefers-color-scheme: dark)')
    assert.include(html, '<meta name="color-scheme" content="light dark">')
    const images = [...html.matchAll(/<img\b[^>]*src="([^"]*)"/g)].map((m) => m[1])
    assert.deepEqual(images, ['https://cdn.acme.test/a.png'])
    assert.include(html, '>B<')
    assert.notMatch(html, /url\(/)
  })

  // Fails if a button or the footer link shows without its URL.
  test('the inbox button and the preferences link are left out when null', ({ assert }) => {
    const entries = [source('a', 'billing', '2027-01-14T09:00:00Z')]
    const both = renderDigestMail(digestOf(entries))
    assert.include(both.html, 'View all notifications')
    assert.include(both.html, 'href="https://app.acme.test/sub/notifications"')
    assert.include(both.html, 'Manage your preferences')
    assert.include(both.text, 'View all notifications: https://app.acme.test/sub/notifications')
    assert.include(both.text, 'Manage your preferences: https://other.acme.test/settings')

    const none = renderDigestMail(
      digestOf(entries, { links: { inboxUrl: null as never, preferencesUrl: null as never } })
    )
    assert.notInclude(none.html, 'View all notifications')
    assert.notInclude(none.html, 'Manage your preferences')
    assert.notInclude(none.text, 'View all notifications')
    assert.notInclude(none.text, 'Manage your preferences')
    assert.include(none.text, 'You receive this digest because of your notification preferences.')
  })

  // Fails if the text part misses a section, a title, its time, body or link.
  test('the text part lists each section and notification', ({ assert }) => {
    const digest = digestOf([
      source('a', 'billing', '2027-01-14T09:00:00Z', (m) => m.body('Paid in full').url('/i/7')),
      source('b', 'team', '2027-01-14T08:00:00Z'),
    ])
    const { text, html } = renderDigestMail(digest)
    assert.equal(
      text,
      [
        'You have 2 new notifications',
        '1 in Billing and 1 in Team',
        '',
        '',
        'Billing (1)',
        '',
        'Item a (6:00 AM)',
        'Paid in full',
        'https://app.acme.test/sub/i/7',
        '',
        '',
        'Team (1)',
        '',
        'Item b (5:00 AM)',
        '',
        '',
        'View all notifications: https://app.acme.test/sub/notifications',
        '',
        '',
        'You receive this digest because of your notification preferences.',
        'Manage your preferences: https://other.acme.test/settings',
        '',
      ].join('\n')
    )
    assert.include(html, '<html lang="en">')
    assert.include(html, 'Paid in full')
  })
})

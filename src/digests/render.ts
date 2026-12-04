// Adapted from inertiaui/notifications (src/Notifications/NotificationDigest.php,
// resources/views/mail/digest.blade.php, resources/views/mail/digest-text.blade.php),
// MIT, © Protone Media B.V.
import { actorsText, digestText, translate, type Translator } from '../i18n.js'
import type { InboxNotification } from '../inbox/models/inbox_notification.js'
import { serializeItem } from '../inbox/serializer.js'
import type {
  InboxDigest,
  InboxDigestEntry,
  InboxDigestOwner,
  InboxDigestSection,
} from '../types.js'
import type { InboxData } from '../wire.js'

/**
 * One notification of a digest before it is rendered: the inbox row it
 * links to (its data as the inbox has it now), or, without one, the data
 * held with the item (a row that was never stored).
 */
export type DigestSource = {
  /** The row's id, or the send's id without a row. */
  id: string
  category: string | null
  /** The data held with the item: used without a row. */
  data: InboxData
  row: InboxNotification | null
  /** The item's group, without a row. */
  group: string | null
  /** When the newest send of it was held. */
  at: Date
}

/** What the digest's links start from: `digests.url`, `inboxUrl`, `preferencesUrl`. */
export type DigestLinks = {
  url: string
  inboxUrl: string | null
  preferencesUrl: string | null
}

/** A row-shaped object for `serializeItem`, from a held item's own data. */
function heldRow(source: DigestSource): InboxNotification {
  return {
    id: source.id,
    type: '',
    category: source.category,
    groupKey: source.group,
    uniqueKey: null,
    data: source.data,
    collapsed: null,
    readAt: null,
    seenAt: null,
    archivedAt: null,
    result: null,
    snoozedUntil: null,
    createdAt: null,
  } as unknown as InboxNotification
}

/**
 * `value` as an absolute URL: kept when it has a scheme (it went through
 * the inbox's `sanitizeUrl` already), else joined to `base` keeping the
 * base's path (`https://app.test/sub` + `/x` = `https://app.test/sub/x`).
 */
export function absoluteUrl(value: string | null | undefined, base: string): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null
  if (/^[a-z][a-z\d+.-]*:/i.test(value)) return value
  if (value.startsWith('//')) return `${new URL(base).protocol}${value}`
  return `${base.replace(/\/+$/, '')}/${value.replace(/^\/+/, '')}`
}

/** An avatar the mail may load: an absolute `http(s)` URL, else `null`. */
function avatarUrl(value: string | null | undefined, base: string): string | null {
  const url = absoluteUrl(value, base)
  return url !== null && /^https?:\/\//i.test(url) ? url : null
}

/** "Sophie van Dijk" → "SV": the first letters of the first two words. */
export function initialsOf(name: string | null | undefined): string | null {
  if (typeof name !== 'string' || name.trim() === '') return null
  return name
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((word) => (Array.from(word)[0] ?? '').toLocaleUpperCase())
    .join('')
}

/** A `DateTimeFormat` in `locale`, or in English when the locale is unusable. */
function formatter(locale: string, options: Intl.DateTimeFormatOptions) {
  try {
    return new Intl.DateTimeFormat(locale, options)
  } catch {
    return new Intl.DateTimeFormat('en', options)
  }
}

/** The calendar day of `date` in `zone`, as days since the epoch. */
function dayIn(date: Date, zone: string): number {
  const parts = formatter('en', {
    timeZone: zone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(date)
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return Date.UTC(part('year'), part('month') - 1, part('day')) / 86_400_000
}

/**
 * When a notification was sent, as the mail shows it (REF
 * `NotificationDigest::time`): the time alone today, the weekday and time
 * within the past six days, the date before that; in the owner's zone and
 * locale.
 */
export function digestTime(at: Date, now: Date, zone: string, locale: string): string {
  const days = dayIn(now, zone) - dayIn(at, zone)
  const options: Intl.DateTimeFormatOptions =
    days === 0
      ? { hour: 'numeric', minute: '2-digit' }
      : days > 0 && days <= 6
        ? { weekday: 'short', hour: 'numeric', minute: '2-digit' }
        : { year: 'numeric', month: 'short', day: 'numeric' }
  return formatter(locale, { ...options, timeZone: zone }).format(at)
}

/**
 * The digest of one owner through one channel (REF `NotificationDigest`):
 * each notification as the inbox shows it (translated, the actors of a
 * collapsed row named), its links absolute, its time in the owner's zone
 * and locale; sections in the order of the config's categories (an
 * unknown one after them, none last), newest first; the subject, the lead
 * and the texts in the translator's language.
 */
export function buildDigest(input: {
  owner: InboxDigestOwner
  channel: string
  entries: DigestSource[]
  categories: Record<string, { label: string }>
  links: DigestLinks
  translator: Translator
  locale: string | null
  zone: string
  now: Date
}): InboxDigest {
  const { links, translator, zone, now } = input
  const locale = input.locale ?? 'en'
  const order = Object.keys(input.categories)
  const byCategory = new Map<string | null, Array<{ entry: InboxDigestEntry; at: number }>>()
  for (const source of input.entries) {
    const row = source.row ?? heldRow(source)
    const item = serializeItem(row, translator)
    const actor = item.actors[0] ?? null
    const entry: InboxDigestEntry = {
      id: source.id,
      title: item.title,
      source: {
        title: row.data.title,
        titleValues: row.data.titleValues ?? {},
        untranslatedTitle: translator === null ? item.title : serializeItem(row, null).title,
      },
      body: item.body,
      url: absoluteUrl(item.url, links.url),
      actors:
        item.actorCount === 0
          ? null
          : actorsText(
              item.actors.map((a) => a.name),
              item.actorCount,
              translator
            ),
      avatar: avatarUrl(actor?.avatar, links.url),
      initials: initialsOf(actor?.name),
      at: source.at.toISOString(),
      time: digestTime(source.at, now, zone, locale),
    }
    const list = byCategory.get(source.category) ?? []
    list.push({ entry, at: source.at.getTime() })
    byCategory.set(source.category, list)
  }

  const rank = (category: string | null) => {
    if (category === null) return Number.POSITIVE_INFINITY
    const index = order.indexOf(category)
    return index === -1 ? order.length : index
  }
  const sections: InboxDigestSection[] = [...byCategory.entries()]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([category, list]) => ({
      category,
      label:
        category === null
          ? digestText('other', {}, translator)
          : translate(input.categories[category]?.label ?? category, {}, translator),
      items: list
        .sort((a, b) => b.at - a.at || (a.entry.id < b.entry.id ? 1 : -1))
        .map(({ entry }) => entry),
    }))

  const count = sections.reduce((n, section) => n + section.items.length, 0)
  const lead =
    sections.length > 1
      ? listOf(
          sections.map((section) =>
            digestText('lead', { count: section.items.length, category: section.label }, translator)
          ),
          locale
        )
      : null
  return {
    owner: input.owner,
    locale: input.locale,
    timezone: zone,
    channels: [input.channel],
    count,
    subject: digestText('subject', { count }, translator),
    lead,
    sections,
    inboxUrl: absoluteUrl(links.inboxUrl, links.url),
    preferencesUrl: absoluteUrl(links.preferencesUrl, links.url),
    texts: {
      viewAll: digestText('viewAll', {}, translator),
      manage: digestText('manage', {}, translator),
      footer: digestText('footer', {}, translator),
    },
  }
}

/** "a, b, and c" as the locale lists things. */
function listOf(parts: string[], locale: string): string {
  try {
    return new Intl.ListFormat(locale, { type: 'conjunction' }).format(parts)
  } catch {
    return new Intl.ListFormat('en', { type: 'conjunction' }).format(parts)
  }
}

/** Every value that reaches the HTML goes through it. */
function escape(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

const STYLES = `body, table, td, h1, p, a { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }
img { border: 0; outline: none; text-decoration: none; }
@media (max-width: 600px) {
  .digest-outer { padding: 24px 12px !important; }
  .digest-card { padding: 28px 20px !important; }
}
@media (prefers-color-scheme: dark) {
  .digest-page { background-color: #09090b !important; }
  .digest-card { background-color: #18181b !important; border-color: #27272a !important; }
  .digest-strong { color: #fafafa !important; }
  .digest-text { color: #d4d4d8 !important; }
  .digest-muted { color: #a1a1aa !important; }
  .digest-rule { border-color: #3f3f46 !important; }
  .digest-initials { background-color: #27272a !important; color: #d4d4d8 !important; }
  .digest-button { background-color: #fafafa !important; }
  .digest-button-link { color: #18181b !important; }
}`

function entryHtml(entry: InboxDigestEntry, media: boolean, first: boolean): string {
  const picture = !media
    ? ''
    : `<td width="36" valign="top" style="width: 36px; padding: 16px 14px 16px 0;">${
        entry.avatar !== null
          ? `<img src="${escape(entry.avatar)}" alt="" width="36" height="36" style="display: block; width: 36px; height: 36px; border-radius: 18px;">`
          : entry.initials !== null
            ? `<div class="digest-initials" style="width: 36px; height: 36px; border-radius: 18px; background-color: #f4f4f5; color: #52525b; font-size: 13px; line-height: 36px; font-weight: 600; text-align: center;">${escape(entry.initials)}</div>`
            : ''
      }</td>`
  const title =
    entry.url !== null
      ? `<a href="${escape(entry.url)}" class="digest-strong" style="color: #18181b; text-decoration: none;">${escape(entry.title)}</a>`
      : escape(entry.title)
  // Who it is about, as the inbox's actors line: a collapsed row's title
  // ("New invitations to the team") names nobody by itself.
  const actors =
    entry.actors === null
      ? ''
      : `<p class="digest-text" data-digest-actors="" style="margin: 2px 0 0; font-size: 14px; line-height: 22px; color: #3f3f46;">${escape(entry.actors)}</p>`
  const body =
    entry.body === null
      ? ''
      : `<p class="digest-text" style="margin: 4px 0 0; font-size: 14px; line-height: 22px; color: #3f3f46;">${escape(entry.body)}</p>`
  return `<tr>${picture}<td valign="top" class="digest-rule" style="padding: 16px 0;${first ? '' : ' border-top: 1px solid #e9e9ec;'}">
<p class="digest-strong" style="margin: 0; font-size: 15px; line-height: 22px; font-weight: 600; color: #18181b;">${title}</p>${actors}${body}
<p class="digest-muted" style="margin: 4px 0 0; font-size: 13px; line-height: 20px; color: #71717a;">${escape(entry.time)}</p>
</td></tr>`
}

function sectionHtml(section: InboxDigestSection): string {
  const media = section.items.some((entry) => entry.avatar !== null || entry.initials !== null)
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top: 28px;">
<tr><td class="digest-strong digest-rule" style="padding-bottom: 10px; border-bottom: 1px solid #d4d4d8; font-size: 18px; line-height: 26px; font-weight: 600; color: #18181b;">${escape(section.label)}</td>
<td align="right" class="digest-muted digest-rule" style="padding-bottom: 10px; border-bottom: 1px solid #d4d4d8; font-size: 14px; line-height: 26px; color: #71717a;">${section.items.length}</td></tr>
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${section.items.map((entry, index) => entryHtml(entry, media, index === 0)).join('\n')}
</table>`
}

/**
 * The package's digest mail (decision 24): an HTML part (every value
 * escaped, a dark mode by `prefers-color-scheme`, no image but the
 * notifications' own avatars) and a plain text part (REF
 * `digest.blade.php`, `digest-text.blade.php`).
 */
export function renderDigestMail(digest: InboxDigest): {
  subject: string
  html: string
  text: string
} {
  const lang = escape(digest.locale ?? 'en')
  const button =
    digest.inboxUrl === null
      ? ''
      : `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top: 32px;"><tr>
<td class="digest-button" style="border-radius: 8px; background-color: #18181b;"><a href="${escape(digest.inboxUrl)}" class="digest-button-link" style="display: inline-block; padding: 12px 20px; font-size: 15px; font-weight: 600; color: #ffffff; text-decoration: none;">${escape(digest.texts.viewAll)}</a></td>
</tr></table>`
  const manage =
    digest.preferencesUrl === null
      ? ''
      : ` <a href="${escape(digest.preferencesUrl)}" class="digest-muted" style="color: #71717a;">${escape(digest.texts.manage)}</a>`
  const html = `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escape(digest.subject)}</title>
<style>
${STYLES}
</style>
</head>
<body class="digest-page" style="margin: 0; padding: 0; background-color: #f4f4f5;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="digest-page" style="background-color: #f4f4f5;">
<tr><td align="center" class="digest-outer" style="padding: 40px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width: 600px;">
<tr><td class="digest-card" style="padding: 40px; background-color: #ffffff; border: 1px solid #e4e4e7; border-radius: 12px;">
<h1 class="digest-strong" style="margin: 0; font-size: 24px; line-height: 32px; font-weight: 600; color: #18181b;">${escape(digest.subject)}</h1>
${digest.lead === null ? '' : `<p class="digest-text" style="margin: 8px 0 0; font-size: 16px; line-height: 26px; color: #3f3f46;">${escape(digest.lead)}</p>`}
${digest.sections.map(sectionHtml).join('\n')}
${button}
</td></tr>
<tr><td class="digest-muted" style="padding: 24px 4px 0; font-size: 13px; line-height: 20px; color: #71717a;">${escape(digest.texts.footer)}${manage}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
`

  const lines: string[] = [digest.subject]
  if (digest.lead !== null) lines.push(digest.lead)
  for (const section of digest.sections) {
    lines.push('', '', `${section.label} (${section.items.length})`)
    for (const entry of section.items) {
      lines.push('', `${entry.title} (${entry.time})`)
      if (entry.actors !== null) lines.push(entry.actors)
      if (entry.body !== null) lines.push(entry.body)
      if (entry.url !== null) lines.push(entry.url)
    }
  }
  if (digest.inboxUrl !== null) lines.push('', '', `${digest.texts.viewAll}: ${digest.inboxUrl}`)
  lines.push('', '', digest.texts.footer)
  if (digest.preferencesUrl !== null) {
    lines.push(`${digest.texts.manage}: ${digest.preferencesUrl}`)
  }
  return { subject: digest.subject, html, text: `${lines.join('\n')}\n` }
}

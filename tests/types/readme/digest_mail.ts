/**
 * Compile-only mirror of the documentation's branded digest mail example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import type { InboxDigest } from 'adonis-inertia-notifications'

declare function renderBrandedHtml(digest: InboxDigest): string

// #region readme
// app/notifications/digest_notification.ts
import { InboxDigestNotification } from 'adonis-inertia-notifications'

export default class DigestNotification extends InboxDigestNotification {
  // this.digest: the owner, the locale, the zone, the subject, the sections
  // and their items, already translated, links absolute.
  renderMail() {
    const plain = super.renderMail() // the package's own text part
    return { subject: this.digest.subject, html: renderBrandedHtml(this.digest), text: plain.text }
  }
}

// config/inbox.ts, in digests:
// notification: () => import('#notifications/digest_notification'),
// #endregion

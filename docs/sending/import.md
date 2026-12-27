---
title: Import existing notifications
description: Bring notifications sent before the inbox existed into it, with their dates and read state.
---

# Import existing notifications

Use `inbox.import()` once, when you add the inbox to an app that already
sends notifications. It needs the inbox set up as in
[Getting started](../start/getting-started.md). It stores a notification that
was sent before the inbox existed, as it happened:

- dated `sentAt`;
- seen;
- read at `readAt`, or unread without one;
- not announced, not throttled, not muted;
- never collapsed (a `collapse()` message is stored as a plain item);
- in the target's tenant.

This loop reads Facteur's own `notifications` table (the `database`
channel: `id`, `notifiable_id`, `tenant_id`, `type`, `content`, `read_at`,
`created_at`...) and maps its `content` to a message:

<!-- mirror: tests/types/readme/import_loop.ts -->

```ts
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import inbox from 'adonis-inertia-notifications/services/main'
import { InboxMessage } from 'adonis-inertia-notifications'
import type { InboxImportRow, NotifiableRef } from 'adonis-inertia-notifications'

let after = 0
for (;;) {
  const rows = await db.from('notifications').where('id', '>', after).orderBy('id').limit(500)
  if (rows.length === 0) break
  after = rows[rows.length - 1].id

  // importMany() takes one target: group the page by recipient and tenant.
  const byOwner = new Map<string, { target: NotifiableRef; rows: InboxImportRow[] }>()
  for (const row of rows) {
    let content
    try {
      content = typeof row.content === 'string' ? JSON.parse(row.content) : row.content
    } catch (error) {
      // Malformed legacy JSON: log it and go on with the next row.
      logger.warn({ err: error, id: row.id }, 'notification with unreadable content, not imported')
      continue
    }
    if (!content?.title) {
      logger.warn({ id: row.id }, 'notification without a title, not imported')
      continue
    }
    const target = { type: 'users', id: String(row.notifiable_id), tenantId: row.tenant_id ?? null }
    const owner = `${target.id}|${target.tenantId ?? ''}`
    if (!byOwner.has(owner)) byOwner.set(owner, { target, rows: [] })
    byOwner.get(owner)!.rows.push({
      // Your mapping: whatever your toDatabase() stored.
      message: InboxMessage.make(content.title)
        .body(content.body ?? '')
        .type(row.type),
      sourceId: `facteur:${row.id}`,
      sentAt: new Date(row.created_at),
      readAt: row.read_at ? new Date(row.read_at) : null,
    })
  }
  for (const { target, rows: page } of byOwner.values()) {
    try {
      await inbox.importMany(target, page)
    } catch {
      // importMany() checks every row first, so one bad legacy row (a
      // created_at in the future, a read_at before 1970, a type over 255
      // characters) refuses the whole group: import its rows one by one,
      // log the bad ones and go on. Rows already stored are skipped.
      for (const { message, ...source } of page) {
        try {
          await inbox.import(target, message, source)
        } catch (error) {
          logger.warn({ err: error, sourceId: source.sourceId }, 'notification not imported')
        }
      }
    }
  }
}
```

| Method                           | Returns                                           |
| -------------------------------- | ------------------------------------------------- |
| `import(target, message, source)` | the row it stored, or `null` when it skipped it  |
| `importMany(target, rows)`       | how many rows it stored (0 on a re-run)           |

Both check every row first: the type, the field widths and the dates.
`sentAt` and `readAt` must be after 1970 and not in the future. Both use the
messages' transaction (`useTransaction()`) when they have one; for
`importMany()` it is the same transaction for all rows.

## Running it again is safe

- `sourceId` identifies the notification within a source, for that
  recipient. A second import of the same source for the same recipient is
  skipped, and the row stays as the user left it (read, archived,
  completed...).
- Prefix `sourceId` (`facteur:`) when you import from more than one source.
- A broadcast copied to each user may share one `sourceId`, because the id
  also depends on the recipient.
- A `key()` or `once()` the target already has is not imported, and the row
  that holds it is left alone.
- An imported `key()` row is replaced by a later `key()` send, and an
  imported `once()` row holds its key, as if they had been sent.

## What an import does not do

- The item's id is derived from the recipient, its tenant, `sourceId` and
  `sentAt`: a UUID v7 of `sentAt` whose random part is a SHA-256 of the
  other three. The list sorts imports by their original date.
- An id held by another recipient's row (written by other means) throws
  `E_INBOX_IMPORT_ID_TAKEN` instead of being skipped.
- Open tabs are not told. But the inbox's revision (the shared prop's
  `revision`) moves, so they reload the list in the background on their
  next Inertia request.
- `prune()` treats imported items like any other: an item read (or
  archived) more than `pruneAfterDays` ago goes on its next run. So import
  old read notifications only if you want them gone soon. Unread ones stay.

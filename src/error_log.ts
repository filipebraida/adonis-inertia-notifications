/**
 * The driver fields a database error keeps in the logs: codes and names of
 * schema objects, never a value (pg's `detail` and `where`, mysql2's `sql`
 * and knex's message carry the statement or the values, and are left out).
 */
const DATABASE_FIELDS = [
  'code',
  'errno',
  'sqlState',
  'severity',
  'routine',
  'schema',
  'table',
  'column',
  'constraint',
] as const

/** The longest driver reason kept. */
const MAX_REASON = 500

/**
 * Whether `error` comes from the database driver, whose message knex
 * rewrites as `<statement with its bindings> - <reason>`: mysql2 (`sql`,
 * `sqlState`), pg (`severity` and `routine`) and SQLite (`SQLITE_*` codes,
 * `SqliteError`).
 */
function isDatabaseError(error: Record<string, unknown>): boolean {
  return (
    typeof error.sql === 'string' ||
    typeof error.sqlState === 'string' ||
    (typeof error.severity === 'string' && typeof error.routine === 'string') ||
    (typeof error.code === 'string' && error.code.startsWith('SQLITE_')) ||
    error.name === 'SqliteError'
  )
}

/**
 * What a log keeps of `error` (Final re-review I-3). Without `redact`
 * (announcements off), and for any error that is not the database's (an
 * app's resolver, a transport, a bug), the error itself, message and stack,
 * as before Stage 7. A database error with `redact` loses what can carry
 * the statement and its bindings (the stored audiences among them, Final
 * review A, m-13): it keeps its name, its codes and schema names, the
 * driver's reason (mysql2's `sqlMessage`, or what follows knex's last
 * `" - "`, which never holds the statement) and the stack's frames (its
 * first line repeats the message).
 */
export function loggableError(error: unknown, redact: boolean): unknown {
  if (!redact || typeof error !== 'object' || error === null) return error
  const fields = error as Record<string, unknown>
  if (!isDatabaseError(fields)) return error
  const kept: Record<string, unknown> = {
    name: typeof fields.name === 'string' ? fields.name : 'Error',
  }
  for (const field of DATABASE_FIELDS) {
    const value = fields[field]
    if (typeof value === 'string' || typeof value === 'number') kept[field] = value
  }
  const message = typeof fields.message === 'string' ? fields.message : ''
  const separator = message.lastIndexOf(' - ')
  const reason =
    typeof fields.sqlMessage === 'string'
      ? fields.sqlMessage
      : separator === -1
        ? message
        : message.slice(separator + 3)
  if (reason !== '') kept.reason = reason.slice(0, MAX_REASON)
  if (typeof fields.stack === 'string') {
    const frames = fields.stack.split('\n').filter((line) => /^\s+at /.test(line))
    if (frames.length > 0) kept.stack = frames.join('\n')
  }
  return kept
}

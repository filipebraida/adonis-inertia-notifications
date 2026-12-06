// No import: read by the config (before the app boots) and by `inbox:prune`.

/**
 * The most days `prune(days)`, `pruneAfterDays` and `inbox:prune --days`
 * take. The cutoff must stay in year 1000 or later: SQLite and MySQL compare
 * `931-10-07 …` as text, after every `2026-…` row, and would delete everything.
 */
export const MAX_PRUNE_DAYS = 365_000

/** Whether `days` is a day count every prune takes: positive, finite, at most `MAX_PRUNE_DAYS`. */
export function isPruneDays(days: unknown): days is number {
  return typeof days === 'number' && Number.isFinite(days) && days > 0 && days <= MAX_PRUNE_DAYS
}

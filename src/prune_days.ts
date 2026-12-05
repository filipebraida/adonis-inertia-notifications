// No import: read by the config (before the app boots) and by `inbox:prune`.

/**
 * The most days `prune(days)`, `pruneAfterDays` and `inbox:prune --days`
 * take: about 999 years, so the cutoff stays in the year 1000 or later,
 * MySQL's DATETIME floor and the last year written with four digits.
 * Earlier, SQLite and MySQL compared `931-10-07 …` as text, later than
 * every `2026-…` row, and deleted everything (Final re-review I-2).
 */
export const MAX_PRUNE_DAYS = 365_000

/** Whether `days` is a day count every prune takes: positive, finite, at most `MAX_PRUNE_DAYS`. */
export function isPruneDays(days: unknown): days is number {
  return typeof days === 'number' && Number.isFinite(days) && days > 0 && days <= MAX_PRUNE_DAYS
}

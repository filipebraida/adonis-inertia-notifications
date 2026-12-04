// No import: read by the config (before the app boots) and by `inbox:prune`.

/**
 * The most days `prune(days)`, `pruneAfterDays` and `inbox:prune --days`
 * take: more would put the cutoff outside what a `Date` holds (an invalid
 * date, which SQLite compared as text and took as later than every row;
 * Final review A, m-3).
 */
export const MAX_PRUNE_DAYS = 100_000_000

/** Whether `days` is a day count every prune takes: positive, finite, at most `MAX_PRUNE_DAYS`. */
export function isPruneDays(days: unknown): days is number {
  return typeof days === 'number' && Number.isFinite(days) && days > 0 && days <= MAX_PRUNE_DAYS
}

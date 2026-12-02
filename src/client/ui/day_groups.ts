// The day headings of a list page (Today, Yesterday, then the date). The
// reference has none: this is ours. Pure (no DOM), so a server render and
// the browser compute the same groups from the same `now` and time zone.

const keyFormats = new Map<string, Intl.DateTimeFormat>()
const labelFormats = new Map<string, Intl.DateTimeFormat>()

/** A time zone `Intl` accepts, else UTC (a typo in a prop must not throw while rendering). */
function validZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return timeZone
  } catch {
    return 'UTC'
  }
}

function keyFormat(timeZone: string): Intl.DateTimeFormat {
  let format = keyFormats.get(timeZone)
  if (!format) {
    // en-CA writes the date as YYYY-MM-DD.
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone: validZone(timeZone),
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
    keyFormats.set(timeZone, format)
  }
  return format
}

function labelFormat(locale: string | undefined, timeZone: string, year: boolean) {
  const cacheKey = `${locale ?? ''}|${timeZone}|${year}`
  let format = labelFormats.get(cacheKey)
  if (!format) {
    const options: Intl.DateTimeFormatOptions = {
      timeZone: validZone(timeZone),
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      ...(year ? { year: 'numeric' } : {}),
    }
    try {
      format = new Intl.DateTimeFormat(locale, options)
    } catch {
      format = new Intl.DateTimeFormat(undefined, options)
    }
    labelFormats.set(cacheKey, format)
  }
  return format
}

/** The calendar day of a time in a time zone, as `YYYY-MM-DD`; `null` for an unreadable date. */
export function dayKey(value: string | number, timeZone: string): string | null {
  const time = typeof value === 'number' ? value : Date.parse(value)
  if (Number.isNaN(time)) return null
  return keyFormat(timeZone).format(time)
}

/** The day before a `YYYY-MM-DD` day, by the calendar (a 23 or 25 hour day changes nothing). */
function previousDay(key: string): string {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10)
}

export interface DayGroup<T> {
  /** The day, `YYYY-MM-DD` in the time zone: stable for React keys and ids. */
  key: string
  /** "Today", "Yesterday", or the date in the locale. */
  label: string
  entries: T[]
}

export interface DayGroupOptions {
  /** The time "today" is taken from. */
  now: number
  /** The IANA time zone of the days, such as the browser's. */
  timeZone: string
  locale?: string
  labels: { today: string; yesterday: string }
}

/**
 * Splits a list (newest first) into its days, in order: consecutive entries
 * of the same day share a group. An entry with an unreadable date stays in
 * the group before it.
 */
export function groupByDay<T>(
  entries: readonly T[],
  dateOf: (entry: T) => string,
  { now, timeZone, locale, labels }: DayGroupOptions
): DayGroup<T>[] {
  const today = dayKey(now, timeZone) ?? ''
  const yesterday = today === '' ? '' : previousDay(today)
  const groups: DayGroup<T>[] = []
  const days: string[] = []
  const used = new Map<string, number>()
  for (const entry of entries) {
    const day = dayKey(dateOf(entry), timeZone) ?? days.at(-1) ?? today
    const last = groups.at(-1)
    if (last && days.at(-1) === day) {
      last.entries.push(entry)
      continue
    }
    // A day met again out of order (a list not sorted by date) gets a key of its own.
    const seen = used.get(day) ?? 0
    used.set(day, seen + 1)
    const key = seen === 0 ? day : `${day}~${seen}`
    days.push(day)
    let label: string
    if (day === today) label = labels.today
    else if (day === yesterday) label = labels.yesterday
    else {
      const time = Date.parse(dateOf(entry))
      label = Number.isNaN(time)
        ? day
        : labelFormat(locale, timeZone, day.slice(0, 4) !== today.slice(0, 4)).format(time)
    }
    groups.push({ key, label, entries: [entry] })
  }
  return groups
}

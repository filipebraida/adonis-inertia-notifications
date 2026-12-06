// For live regions: announce changes made while the page is open, never the
// state it arrived with.

/** Remembers the last text seen and says which one to announce. */
export interface ChangeAnnouncer {
  /** The text when it changed; `null` for the first state seen, a repeat, or `null` (not remembered). */
  next(text: string | null): string | null
}

export function createChangeAnnouncer(): ChangeAnnouncer {
  let last: string | null = null
  return {
    next(text) {
      if (text === null) return null
      if (last === null) {
        last = text
        return null
      }
      if (last === text) return null
      last = text
      return text
    },
  }
}

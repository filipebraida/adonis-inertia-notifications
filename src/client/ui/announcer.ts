// The rule of a live region that tells a change made while the page is open
// (a pause starting or ending, a push subscription changing), never the
// state the page arrived with: the first state seen is only remembered.

/**
 * Remembers the last text seen and says which one to announce. Not the
 * `Announcer` of `@inertiaui/vanilla` (the toaster's live regions).
 */
export interface ChangeAnnouncer {
  /**
   * The text to announce for this state: `null` for the first one seen, a
   * repeat of the last one, or `null` itself (nothing to say, not
   * remembered); the text when it changed.
   */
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

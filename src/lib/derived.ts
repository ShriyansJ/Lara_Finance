/**
 * Remembers the result of a calculation for as long as the data it came from is
 * unchanged, even after you leave the page that asked for it. Pages are rebuilt
 * every time you switch tabs; without this, every visit to Home would add up
 * thousands of transactions again.
 *
 * Data in the store is never edited in place (changes make a new list), so "the
 * same list" always means "the same answer". Entries disappear with their data.
 * Results are shared between screens: treat them as read-only.
 */
type Entry = { results: Map<string, unknown>; next: WeakMap<object, Entry> }

const root: Entry = { results: new Map(), next: new WeakMap() }
/** Enough for every screen and period; only stops an app left open for days from piling up old hours. */
const MAX_PER_SOURCE = 80

export function derived<T>(sources: readonly object[], key: string, compute: () => T): T {
  let entry = root
  for (const s of sources) {
    let next = entry.next.get(s)
    if (!next) entry.next.set(s, (next = { results: new Map(), next: new WeakMap() }))
    entry = next
  }
  if (entry.results.has(key)) return entry.results.get(key) as T
  const value = compute()
  if (entry.results.size >= MAX_PER_SOURCE) entry.results.clear()
  entry.results.set(key, value)
  return value
}

/** For results that depend on "now": changes every hour, so a remembered "this month" or "today" never goes stale. */
export const hourKey = (now = Date.now()) => String(Math.floor(now / 3_600_000))

// Spots an imported trip that someone already entered. Used by the site and the functions.

interface Stay {
  state: string | null;
  start_date: string; // YYYY-MM-DD
  end_date: string;
}

/** How many days two date ranges have in common, counting both ends. */
export function sharedDays(a: Stay, b: Stay): number {
  const start = a.start_date > b.start_date ? a.start_date : b.start_date;
  const end = a.end_date < b.end_date ? a.end_date : b.end_date;
  return end < start ? 0 : Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
}

/**
 * The person's own trip that this imported one most likely is: same state, and covering at least
 * half of its days. `imported` holds the trips that came from other events in the same source.
 */
export function findExisting<T extends Stay & { id: string }>(item: Stay, trips: T[], imported: Set<string | null>): T | null {
  const length = sharedDays(item, item);
  let best: T | null = null;
  let bestDays = 0;
  for (const t of trips) {
    if (t.state !== item.state || imported.has(t.id)) continue;
    const days = sharedDays(item, t);
    if (days * 2 >= length && days > bestDays) {
      best = t;
      bestDays = days;
    }
  }
  return best;
}

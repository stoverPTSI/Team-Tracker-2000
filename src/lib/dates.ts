/** All trip dates are calendar dates (YYYY-MM-DD) with no time zone. */

export function todayISO(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysISO(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  return todayISO(dt);
}

/** True when [aStart, aEnd] and [bStart, bEnd] share at least one day (inclusive). */
export function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

export function tripsInWindow<T extends { start_date: string; end_date: string }>(trips: T[], from: string, to: string): T[] {
  return trips.filter((t) => rangesOverlap(t.start_date, t.end_date, from, to));
}

const FMT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export function formatDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return FMT.format(new Date(y, m - 1, d));
}

export function formatRange(start: string, end: string): string {
  return start === end ? formatDate(start) : `${formatDate(start)} – ${formatDate(end)}`;
}

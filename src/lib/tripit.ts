import { addDaysISO, rangesOverlap } from './dates';
import type { Trip } from './types';

/** A trip found in the signed-in person's own TripIt calendar. */
export interface TripItItem {
  tripit_id: string;
  name: string;
  place: string;
  address: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  start_date: string;
  end_date: string;
  status: 'new' | 'added' | 'skipped';
  trip_id: string | null;
  missing: boolean;
}

export interface TripItStatus {
  connected: boolean;
  last_synced_at: string | null;
  last_error: string | null;
}

function sharedDays(aStart: string, aEnd: string, bStart: string, bEnd: string): number {
  if (!rangesOverlap(aStart, aEnd, bStart, bEnd)) return 0;
  const end = aEnd < bEnd ? aEnd : bEnd;
  let day = aStart > bStart ? aStart : bStart;
  let n = 1;
  for (; day < end; n++) day = addDaysISO(day, 1);
  return n;
}

/**
 * The trip already typed into Team Tracker that this TripIt trip most likely is: same state, and
 * covering at least half of its days. `trips` should be the person's own trips.
 */
export function findExisting(item: TripItItem, trips: Trip[], items: TripItItem[]): Trip | null {
  const imported = new Set(items.map((i) => i.trip_id).filter(Boolean));
  const length = sharedDays(item.start_date, item.end_date, item.start_date, item.end_date);
  let best: Trip | null = null;
  let bestDays = 0;
  for (const t of trips) {
    if (t.state !== item.state || imported.has(t.id)) continue;
    const days = sharedDays(item.start_date, item.end_date, t.start_date, t.end_date);
    if (days * 2 >= length && days > bestDays) {
      best = t;
      bestDays = days;
    }
  }
  return best;
}

export interface TripItGroups {
  fresh: TripItItem[]; // waiting for Add or Skip
  existing: { item: TripItItem; trip: Trip }[]; // look like trips already typed in
  skipped: TripItItem[]; // skipped, or added and then deleted from Team Tracker
  missing: { item: TripItItem; trip: Trip }[]; // added, but no longer in TripIt
}

/** Sorts current and upcoming TripIt trips into the lists shown on the Trips screen. */
export function groupItems(items: TripItItem[], trips: Trip[], today: string): TripItGroups {
  const groups: TripItGroups = { fresh: [], existing: [], skipped: [], missing: [] };
  const byDate = items.filter((i) => i.end_date >= today).sort((a, b) => a.start_date.localeCompare(b.start_date));
  for (const item of byDate) {
    if (item.status === 'added' && item.trip_id) {
      const trip = trips.find((t) => t.id === item.trip_id);
      if (item.missing && trip) groups.missing.push({ item, trip });
    } else if (item.status !== 'new') {
      if (!item.missing) groups.skipped.push(item);
    } else {
      const trip = findExisting(item, trips, items);
      if (trip) groups.existing.push({ item, trip });
      else groups.fresh.push(item);
    }
  }
  return groups;
}
